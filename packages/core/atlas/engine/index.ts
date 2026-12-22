/**
 * The quotation engine.
 *
 * Pure, deterministic and synchronous: the same request against the same
 * compiled data always yields the same quotation. No model, no network — live
 * rates, when present, are supplied by the caller as plain data.
 */
import policy from "../../../../content/quote-policy.json";
import cruiseStays from "../../../../content/cruise-stays.json";
import type {
  Cluster,
  CoreBundle,
  DestinationBundle,
  PlaceSummary,
  RateSource,
  Route,
  TravellerType,
  TripStyle,
  VisaRule,
} from "../schema";
import { allocateNights, buildRouteLookup, buildStays, matchReferencePackage, styleScore } from "./itinerary";
import { planningNotes, seasonalityWarnings, suitabilityWarnings } from "./advisories";
import { clusterBias, fireRules, type RuleEvaluation, type RuleFacts } from "./rules";
import type {
  AppliedRule,
  PlannedActivity,
  PortOfEntryInfo,
  Quotation,
  QuoteRequest,
  QuoteWarning,
  LineItem,
  StayIdea,
} from "./types";
import { planDays, type GroupProfile } from "./dayplan";
import { applyLiveFx, type FxAdjustment, type FxRates } from "./fx";
import { airfareCost, indiaGroundApplies, indiaRoadFirst, isDomesticTrip, priceQuotation, resolvePax, type LiveRate } from "./pricing";
import { normaliseKey, formatDuration } from "./text";
import { filterRealisticSelection } from "./bounds";
import { dayTripClusters, dayTripNeighbours, workbookRoadMinutesCached } from "./daytrips";
export { dayTripPlaceIds } from "./daytrips";
import { estimateCarTrip } from "./roadcar";
import { dailyVehicle, type DayTripCar } from "./pricing";
import { haversineKm } from "./geo";
import { airportDistanceKm, chooseAirport, type GatewayInfo } from "./gateway";
import { buildDomesticPlanInput, buildRoutePlanInput, describeRoutePlan } from "./routeplan-engine";
import { OBJECTIVE_HOUR_VALUE_INR } from "./routeplan";
import { choosePortOfEntry, clock, entryOptions, groundEntryOptions, GROUND_ONLY_KM, isHillPlace, pickEntry, portOfStop, roadLeg, type Hub } from "./entry";
import { scaleNights, type LearnedGuidance } from "./learning";
import { airportTransfer, intercityTransfer, excursionOf, hasDmcTours, isAdultZone, readableAreaName, tourClustersForTrip, resolveBasis, tourClusterId, tourClusters, tourForCluster, tourPricePp, tourSource } from "./dmc";

/** Default trip style for each traveller type; the planner lets it be changed. */
export const STYLE_FOR_TRAVELLER: Record<TravellerType, TripStyle> = {
  family: "family",
  couple: "romantic",
  friends: "adventure",
  stags: "adventure",
  business: "luxury",
  pilgrimage: "pilgrimage",
  solo: "culture",
};

export type EngineData = {
  core: CoreBundle;
  routes: Route[];
  visaRules: VisaRule[];
  /** Only the destinations referenced by the request need to be loaded. */
  bundles: Map<string, DestinationBundle>;
  liveRates?: Map<string, LiveRate>;
  /** Today's exchange rates, to keep rates quoted in USD/EUR in step with the rupee. */
  fxRates?: FxRates;
  /**
   * Disables the published-package price floor. Used by the calibration
   * harness, which must see the engine's own unassisted number — with the
   * floor on, every package would trivially match its own published price.
   */
  ignorePackageFloor?: boolean;
  /** What earlier agency quotes teach (learning.ts `aggregateLearning`), fetched by the caller. */
  learned?: LearnedGuidance | null;
};

/**
 * Matches a cluster to a priced activity code.
 *
 * The workbook's activity codes are `{DEST}_A_{AREA}` where the area name comes
 * from the same source as the cluster names, so a normalised comparison joins
 * them. Where nothing matches, the cluster is planned but not charged for.
 */
/** Paid tickets one half-day cluster can carry. */
const MAX_TICKETS_PER_CLUSTER = 2;

export function buildActivityPricer(bundles: Map<string, DestinationBundle>) {
  const byPlace = new Map<string, { key: string; code: string; inr: number; source: RateSource }[]>();

  for (const [placeId, bundle] of bundles) {
    const rows = bundle.activityRates.map((rate) => ({
      key: normaliseKey(rate.code.replace(/^[A-Z0-9]+_A_/i, "")),
      code: rate.code,
      inr: rate.inr,
      source: rate.source,
    }));
    byPlace.set(placeId, rows);
  }

  // A paid rate is charged to one cluster only. Two clusters that both mention
  // "Grand World" must not each bill its ticket.
  const claimed = new Map<string, string>();
  const cache = new Map<string, { code: string | null; price: number; source: RateSource }>();

  /**
   * Rates the cluster's own attractions name, summed.
   *
   * Cluster titles are area names ("NORTH ISLAND / VINPEARL") while the rate
   * card is priced per ticket (VINWONDERS, SAFARI_PARK, GRAND_WORLD), so a
   * title-only match found nothing and Vietnam's headline paid attractions were
   * quoted at zero. The attraction lines inside the cluster do name them
   * ("Vin-Wonders Theme Park + Water Park"), so match against those too.
   */
  const byAttractions = (
    placeId: string,
    rows: { key: string; code: string; inr: number; source: RateSource }[],
    cluster: Cluster,
  ) => {
    const text = normaliseKey([cluster.name, ...(cluster.attractions ?? [])].join(" "));
    if (!text) return [];
    const compact = text.replace(/ /g, "");
    const tokens = new Set(text.split(" "));
    return rows.filter((row) => {
      if (row.inr <= 0) return false;
      const owner = claimed.get(`${placeId}|${row.code}`);
      if (owner && owner !== cluster.id) return false;
      const words = row.key.split(" ").filter((w) => w.length >= 4);
      const rowCompact = row.key.replace(/ /g, "");
      if (rowCompact.length >= 6 && compact.includes(rowCompact)) return true;
      if (!words.length) return false;
      const hit = words.filter((w) => tokens.has(w) || tokens.has(`${w}s`));
      if (hit.length === words.length) return true;
      // Compound rate names ("DOTONBORI + GLICO_SIGN + RIVER_CRUISE") are only partly
      // echoed by the attraction text: three of five words, the longest among them, is the same item.
      if (words.length >= 4 && hit.length / words.length >= 0.6 && hit.includes(words.reduce((a, b) => (b.length > a.length ? b : a)))) return true;
      // "SAFARI PARK" is "Vinpearl Safari Zoo": all but one word, and the one that
      // names the thing (the longest) is among those present.
      const longest = words.reduce((a, b) => (b.length > a.length ? b : a));
      // At least six letters: "hills" alone must not turn "5 hills, caves, pagodas" into the Ba Na Hills cable-car ticket.
      return words.length >= 2 && longest.length >= 6 && hit.length >= words.length - 1 && hit.includes(longest);
    });
  };

  return (placeId: string, cluster: Cluster): { code: string | null; price: number; source: RateSource } => {
    const cached = cache.get(cluster.id);
    if (cached) return cached;
    const result = price(placeId, cluster);
    cache.set(cluster.id, result);
    return result;
  };

  function price(placeId: string, cluster: Cluster): { code: string | null; price: number; source: RateSource } {
    const rows = byPlace.get(placeId) ?? [];
    if (!rows.length) return { code: null, price: 0, source: "estimated" };

    const target = normaliseKey(cluster.name);
    const exact = rows.find((r) => r.key === target);
    if (exact) return { code: exact.code, price: exact.inr, source: exact.source };

    // A half-day cluster buys at most MAX_TICKETS paid tickets. Dubai's downtown
    // cluster names eight attractions that match five overlapping bundle prices,
    // which summed to ₹49,000 a head for one morning.
    const named = byAttractions(placeId, rows, cluster).sort((a, b) => b.inr - a.inr).slice(0, MAX_TICKETS_PER_CLUSTER);
    if (named.length) {
      for (const row of named) claimed.set(`${placeId}|${row.code}`, cluster.id);
      const top = named.reduce((a, b) => (b.inr > a.inr ? b : a));
      return {
        code: top.code,
        price: Math.round(named.reduce((sum, r) => sum + r.inr, 0)),
        source: named.every((r) => r.source === "workbook") ? "workbook" : "estimated",
      };
    }

    // Cluster names and area names overlap but are rarely identical
    // ("GIZA PYRAMIDS AND SPHINX" vs "GIZA_PYRAMIDS"); score on shared words.
    const words = target.split(" ").filter((w) => w.length > 3);
    let best: { row: (typeof rows)[number]; hits: number } | null = null;
    for (const row of rows) {
      const hits = words.filter((w) => row.key.includes(w)).length;
      if (hits && (!best || hits > best.hits)) best = { row, hits };
    }
    if (best) return { code: best.row.code, price: best.row.inr, source: best.row.source };

    // Otherwise charge the place's median activity rate — the cluster is real
    // sightseeing even if we cannot tie it to a specific priced line.
    const sorted = rows.map((r) => r.inr).sort((a, b) => a - b);
    const median = sorted[sorted.length >> 1] ?? 0;
    return { code: null, price: median, source: "estimated" };
  }
}

function groupProfile(request: QuoteRequest): GroupProfile {
  return {
    hasYoungChildren: request.childAges.some((a) => a <= 7),
    hasSeniors: request.travellerType === "pilgrimage",
    paxTotal: request.adults + request.childAges.length,
  };
}

/**
 * Road distance from the port beyond which a domestic stay is a "satellite": the trip returns
 * through the port city instead of driving the whole way to the airport on the last morning.
 *
 * 120 km, not 40. Published India itineraries drive straight from the arrival airport to the
 * first stay up to about this far and never re-enter the airport city: Chandigarh to Shimla is
 * 117 km on the HPTDC circuit, and Kochi to Munnar or Alleppey is 55-130 km on the Kerala
 * circuits (travelcoffee.in Himachal route, incredibleindia.gov.in Kerala trip, pickyourtrail
 * Kerala and Rajasthan plans). At 40 km the rule made Kerala read Cochin > Alleppey > Cochin and
 * Punjab read Chandigarh > Patiala > Chandigarh, a revisit no planner books. A late arrival or
 * a road home over six hours still adds a port night (see addPortNight), so nothing is lost.
 */
const DOMESTIC_SATELLITE_ROAD_KM = 120;

/** Longest airport-to-hotel run billed at the stop's DMC airport transfer rate; beyond it the route's own options apply. */
export const DMC_AIRPORT_LINK_MAX_KM = 60;

/** The order the quotation actually travels, and the earlier stop it returns to at the end, if any. */
function shapeOf(stays: { placeId: string }[], input: { stops: { id: string }[] }) {
  const order = stays.map((s) => s.placeId).filter((id, i, a) => a.indexOf(id) === i && input.stops.some((x) => x.id === id));
  const last = stays[stays.length - 1]?.placeId;
  const returnVia = order.length > 1 && order.indexOf(last) < order.length - 1 ? last : null;
  return { order, returnVia };
}

function routePlanOf(
  input: ReturnType<typeof buildRoutePlanInput>,
  request: QuoteRequest,
  names: Map<string, string>,
  stays: { placeId: string }[],
  manual: boolean,
) {
  return describeRoutePlan(input, request, names, shapeOf(stays, input), manual);
}

/**
 * `literal` marks a plan whose order is followed exactly, as a hand-set order is: no airport-city bookends, no
 * sequencing. The domestic planner uses it, because it has already chosen both ends.
 */
type ForcedPlan = { order: string[]; returnVia: string | null; literal?: boolean };

function generateOnce(requested: QuoteRequest, data: EngineData, forcedPlan: ForcedPlan | null): Quotation {
  const warnings: QuoteWarning[] = [];
  const { core, bundles: fxBundles, applied: fxApplied } = applyLiveFx(data.core, data.bundles, data.fxRates);

  // --- 0. the DMC view of the selection -------------------------------------
  // Some catalogue "places" are one attraction beside a city (Universal Studios, Gardens by the Bay, Batu
  // Caves, Ile aux Cerfs). Nobody books a hotel at a theme park: the stop becomes its hub city and the
  // attraction a pinned outing there.
  // A saved trip may still hold an attraction's id from before attractions left the place list.
  const request = foldExcursions(requested, warnings, new Map([...data.core.places, ...(data.core.sights ?? [])].map((p) => [p.id, p.name])));
  // The agency's own outings (anything not in the catalogue) are planned first on their stop.
  const customOutings = (request.customOutings ?? []).filter((o) => request.placeIds.includes(o.placeId));
  const pinnedTours = [...request.pinnedClusterIds, ...customOutings.map((o) => `custom:${o.id}`)];
  const clusterDaysAll = { ...request.clusterDays };
  for (const o of customOutings) if (o.day && clusterDaysAll[`custom:${o.id}`] == null) clusterDaysAll[`custom:${o.id}`] = o.day;

  // A stop with a tour catalogue is planned from its tours. Anywhere else keeps its destination file's
  // areas, minus the red-light streets those files list, which no agent puts in front of a family or a
  // couple unless they asked for nightlife.
  const nightlife = request.interests.some((i) => /nightlife|party|bar/i.test(i));
  const bundles = new Map<string, DestinationBundle>();
  const tripTours = tourClustersForTrip(request.placeIds);
  for (const [id, bundle] of fxBundles) {
    const tours = tripTours.get(id);
    const kept = (nightlife ? bundle.clusters : bundle.clusters.filter((c) => !isAdultZone(c))).map((c) => ({ ...c, name: readableAreaName(c.name) }));
    if (tours) {
      // The tours are planned; the destination file's areas follow as add-ons only (rank 950: never planned
      // unasked, so a quote's plan and price are what the tours make them). Without them a long stay whose tours
      // run out (Hanoi has three) shows free days with nothing to offer. Areas a tour already visits are left out.
      // Only where the tours cannot fill a usual stay (three full days): Phuket's dozens of tours need no help.
      const tourHours = tours.reduce((h, t) => h + t.durationHours, 0);
      bundles.set(id, { ...bundle, clusters: tourHours < 24 ? [...tours, ...areaAddOns(kept, tours)] : tours });
    } else bundles.set(id, { ...bundle, clusters: kept });
  }
  for (const id of request.placeIds) {
    // A stop with tours but no destination file at all still gets a day plan.
    if (!bundles.has(id) && hasDmcTours(id)) {
      const place = core.places.find((p) => p.id === id);
      if (place) bundles.set(id, emptyBundle(place, tripTours.get(id) ?? tourClusters(id)));
    }
  }
  for (const o of customOutings) {
    const bundle = bundles.get(o.placeId) ?? (() => {
      const place = core.places.find((p) => p.id === o.placeId);
      return place ? emptyBundle(place, []) : undefined;
    })();
    if (!bundle) continue;
    const cluster: Cluster = {
      id: `custom:${o.id}`, placeId: o.placeId, name: o.title, attractions: [],
      recommendedDuration: o.hours >= 7 ? "Full day" : "Half day", durationHours: o.hours, walkingIntensity: "LOW_MEDIUM",
      // Ranked like a tour, ahead of everything: the agency put it there on purpose.
      rank: 0, tags: o.hours <= 3 ? ["evening"] : [],
    };
    bundles.set(o.placeId, { ...bundle, clusters: [cluster, ...bundle.clusters] });
  }
  const outingById = new Map(customOutings.map((o) => [`custom:${o.id}`, o]));
  const paxTotal = request.adults + request.childAges.length;
  const basis = resolveBasis(request.transferBasis, request.hotelStar, request.tripStyle, paxTotal);

  const summaries = new Map<string, PlaceSummary>(core.placeSummaries.map((s) => [s.placeId, s]));
  const names = new Map(core.places.map((p) => [p.id, p.name]));

  // --- validate and trim the selection -------------------------------------
  const known = new Set(core.places.map((p) => p.id));
  let placeIds = request.placeIds.filter((id) => known.has(id));
  if (placeIds.length !== request.placeIds.length) {
    warnings.push({ level: "warning", audience: "traveller", message: "Some selected places are not in the catalogue and were dropped." });
  }

  // Backstop against an unrealistic combination reaching the engine by any
  // path other than the two live pickers (a future UI, a stale link, a
  // direct request) — the same region/country/place caps and pairwise
  // compatibility graph the pickers already enforce live, applied here too
  // so a quote can never be silently generated for a trip no agency would
  // actually sell. Processes in selection order and drops only what
  // breaches a rule, rather than truncating the whole list at a fixed count.
  const filtered = filterRealisticSelection(core, placeIds);
  placeIds = filtered.kept;
  if (filtered.dropped.length) {
    const placeName = new Map(core.places.map((p) => [p.id, p.name]));
    const byReason = new Map<string, string[]>();
    for (const d of filtered.dropped) {
      const name = placeName.get(d.placeId) ?? d.placeId;
      const list = byReason.get(d.reason);
      if (list) list.push(name);
      else byReason.set(d.reason, [name]);
    }
    for (const [reason, names] of byReason) {
      warnings.push({
        level: "warning",
        audience: "traveller",
        message: `${names.join(", ")} dropped — ${reason}.`,
      });
    }
  }
  if (!placeIds.length) throw new Error("No valid places selected");

  // Nights must at least cover one per place.
  let nights = request.nights;
  if (nights < placeIds.length) {
    nights = placeIds.length;
    warnings.push({
      level: "info",
      audience: "traveller",
      message: `Extended to ${nights} nights so each destination gets at least one night.`,
    });
  }

  // No cap on places: past 15 days the traveller is told it is a long trip, and decides.
  const longTripDays = (policy.guardrails as { longTripWarningDays?: number }).longTripWarningDays ?? 15;
  if (nights + 1 > longTripDays) {
    warnings.push({
      level: "warning",
      audience: "traveller",
      message: `This trip runs ${nights + 1} days, longer than ${longTripDays}. Long trips are tiring and harder to book as one package; you can go ahead, or drop a place or two to shorten it.`,
    });
  }

  for (const id of placeIds) {
    const place = core.places.find((p) => p.id === id);
    if (place && !place.hasContent) {
      warnings.push({
        level: "info",
        audience: "internal",
        message: `${place.name} has no destination file yet, so its days follow a generic plan.`,
      });
    }
  }

  // --- 1-2. allocate and sequence ------------------------------------------
  const routeLookup = buildRouteLookup(data.routes, core.places, core.countries, core.placeAirports);

  // The order places are visited in depends on where the traveller enters and
  // leaves the trip, not just on the hops between them.
  const gatewayCity = (core.departureCities ?? []).find((c) => c.code === request.departureCity);  const gateway =
    gatewayCity?.lat != null && gatewayCity.lon != null
      ? { lat: gatewayCity.lat, lon: gatewayCity.lon }
      : null;
  const placePoints = new Map<string, { lat: number; lon: number }>();
  for (const p of core.places) {
    if (p.lat != null && p.lon != null) placePoints.set(p.id, { lat: p.lat, lon: p.lon });
  }

  // A trip that flies in from abroad starts and ends at the airport city where
  // it can (Bangkok, Pattaya, Bangkok), rather than ending at a satellite town
  // two hours from the airport on the morning of the flight.
  const international = !isDomesticTrip(core, placeIds, request.nationality);

  // A trip inside the traveller's own country is built around a port of entry
  // (Guwahati for Arunachal, Bagdogra/NJP for Sikkim): the route starts at the
  // place nearest it, works outward and comes back through it.
  const classicPort = international ? null : choosePortOfEntry(core, placeIds);
  // An order fixed by hand (or by the domestic planner) is entered and left through the airports of its own first
  // and last stop, which may be different ones: in at Srinagar, home from Kullu. A planner-ordered trip that
  // returns through one port keeps the single port below.
  const literalOrder = (request.placeOrder.length ? request.placeOrder : forcedPlan?.literal ? forcedPlan.order : [])
    .filter((id, i, a) => placeIds.includes(id) && a.indexOf(id) === i);
  const endPorts = !international && literalOrder.length >= 2
    ? { entry: portOfStop(core, literalOrder[0]), exit: portOfStop(core, literalOrder[literalOrder.length - 1]) }
    : null;
  const port = endPorts?.entry ?? classicPort;
  let exitPort = endPorts?.exit ?? port;
  const portPoint = port ? { lat: port.airport.lat, lon: port.airport.lon } : null;
  // Rule: two cities within 200 km share an arrival airport (land at the
  // airport city, visit the other, come back through it). Farther places are
  // destinations in their own right and are not folded into the port's city.
  const nearPort = (id: string) => {
    const p = core.places.find((x) => x.id === id);
    return !!port && !!p && p.lat != null && p.lon != null &&
      haversineKm({ lat: p.lat, lon: p.lon }, port.airport) <= 200;
  };
  const bookendCore: CoreBundle | null = port
    ? ({
        ...core,
        placeAirports: {
          ...core.placeAirports,
          ...Object.fromEntries(
            placeIds.filter(nearPort).map((id) => [
              id,
              { iata: port.airport.code, name: port.airport.name, lat: port.airport.lat, lon: port.airport.lon, source: "primary" },
            ]),
          ),
        },
      } as CoreBundle)
    : international
      ? core
      : null;
  const roadKmToPort = new Map<string, number>();
  if (port) {
    for (const id of placeIds) {
      const km = roadLeg(core, port.airport, id).km;
      if (km != null) roadKmToPort.set(id, km);
    }
  }
  const homeCityForEntry = (core.departureCities ?? []).find((c) => c.code === request.departureCity);
  const homePointForEntry =
    homeCityForEntry?.lat != null && homeCityForEntry.lon != null ? { lat: homeCityForEntry.lat, lon: homeCityForEntry.lon } : null;
  const liveEntryFare = port
    ? data.liveRates?.get(`flight:${request.departureCity}:port-${port.airport.code.toLowerCase()}:${request.carrier}`)
    : undefined;
  // Google Flights could not answer (SerpApi exhausted): the Travelpayouts monthly fare to the port stands in.
  const entryFallbackFare =
    liveEntryFare?.provider === "travelpayouts" && Date.now() - Date.parse(liveEntryFare.fetchedAt) <= policy.liveRates.maxAgeHours * 3_600_000
      ? liveEntryFare.inr
      : undefined;

  // The airport city as a place a traveller can sleep in: the catalogue place nearest the port, within 40 km.
  const cityNextTo = (hub: { lat: number; lon: number } | null | undefined, maxKm = 40): string | null => {
    if (!hub) return null;
    let best: { id: string; km: number } | null = null;
    for (const p of core.places) {
      if (p.lat == null || p.lon == null) continue;
      const km = haversineKm({ lat: p.lat, lon: p.lon }, hub);
      if (km <= maxKm && (!best || km < best.km)) best = { id: p.id, km };
    }
    return best?.id ?? null;
  };
  const portCityId = cityNextTo(port?.airport);
  let portNight: { place: string | null; why: string } | null = null;
  // Where the added port night sits: before the drive out (late arrival) or after the drive back (long last road).
  let portNightSide: "start" | "end" | "either" = "either";
  const addPortNight = (why: string, side: "start" | "end", cityId: string | null = portCityId): boolean => {
    if (portNight) return false;
    portNightSide = side;
    if (cityId && !placeIds.includes(cityId)) {
      placeIds = [...placeIds, cityId];
      nights += 1;
      portNight = { place: names.get(cityId) ?? cityId, why };
      warnings.push({
        level: "info",
        audience: "traveller",
        message: `${why} A night in ${names.get(cityId)} near the ${side === "end" ? "station or airport home" : "airport"} is added (the trip is ${nights} nights), so ${side === "end" ? "the journey home is not a race" : "the drive starts in the morning"}.`,
      });
      return true;
    }
    if (!cityId) {
      portNight = { place: null, why };
      warnings.push({
        level: "warning",
        audience: "traveller",
        message: `${why} There is no hotel city next to ${port!.airport.name} in the catalogue to price a night in, so book a night near the airport yourself; it is not in this quote.`,
      });
    }
    return false;
  };
  // Decide before sequencing: if no way of arriving reaches the nearest stay in time, the
  // first night is spent at the airport city rather than on a late or night drive.
  if (port && homePointForEntry && placeIds.length) {
    const near = placeIds
      .map((id) => ({ id, leg: roadLeg(core, port.airport, id) }))
      .filter((x) => x.leg.minutes != null)
      .sort((x, y) => x.leg.minutes! - y.leg.minutes!)[0];
    // A traveller who lives next to the port never flies to it, so there is no late flight to spend a night over.
    const homeIsAtPort = haversineKm(homePointForEntry, port.airport) < GROUND_ONLY_KM;
    const opts = homeIsAtPort ? [] : entryOptions(homePointForEntry, port, {
      roadMinutes: near?.leg.minutes ?? null,
      hill: near ? isHillPlace(core, near.id) : false,
      offers: liveEntryFare?.offers,
      fallbackRoundTripInr: entryFallbackFare,
    });
    const pre = pickEntry(opts, request.transportPreference, request.entryMode);
    if (pre && !pre.inTime && portCityId && !placeIds.includes(portCityId)) {
      addPortNight(
        `${pre.live ? "Every listed flight" : "The best way"} from ${homeCityForEntry?.label ?? request.departureCity} arrives about ${clock(pre.arrivesAtMin)}, ` +
          `too late to reach ${names.get(near!.id) ?? "the first stay"} (${formatDuration(near?.leg.minutes ?? 0)} by road) before dark.`,
        "start",
      );
    }
  }
  const placeById = new Map(core.places.map((p) => [p.id, p]));
  const isHubReturnPlace = (id: string) => Boolean(placeById.get(id)?.island) || isHillPlace(core, id);
  // An order set by hand, kept to the places actually in the trip. A place the engine added
  // (the airport-city night) is not in it, so it goes where the engine wanted it.
  const manualOrder = () => {
    const wanted = request.placeOrder.length ? request.placeOrder : forcedPlan?.literal ? forcedPlan.order : [];
    if (!wanted.length) return null;
    const listed = wanted.filter((id) => placeIds.includes(id));
    const added = placeIds.filter((id) => !listed.includes(id));
    return portNightSide === "start" ? [...added, ...listed] : [...listed, ...added];
  };
  // The route planner picks the order, and where the trip ends, by price, time or both. It only steers an
  // international trip with a flight to cost; a hand-set order or `routeMode: "classic"` bypasses it.
  const planNights = allocateNights(placeIds, nights, summaries, request.tripStyle, request.nightOverrides);
  // At home the engine may add a night in the airport city; that is not a stop the traveller chose, so it is not
  // the planner's to move.
  const planStops = placeIds
    .filter((id) => (planNights.get(id) ?? 0) > 0 && (international || request.placeIds.includes(id)))
    .map((id) => ({ id, nights: planNights.get(id) ?? 0 }));
  // At home the same planner runs on road geography (see `buildDomesticPlanInput`), around the airports of the stops.
  const planInput = planStops.length >= 2
    ? international
      ? buildRoutePlanInput(core, request, planStops, routeLookup, names)
      : port
        ? buildDomesticPlanInput(core, request, planStops, routeLookup, names, paxTotal)
        : null
    : null;
  const suggestedPlan = forcedPlan?.literal ? null : forcedPlan;
  const stayArgs = () => [
    placeIds, nights, summaries, request.tripStyle, routeLookup, names, request.nightOverrides,
    portPoint ?? gateway, placePoints, bookendCore,
    port
      ? {
          // A place is a satellite of the port unless it is the port's own city.
          satellite: (id: string) => nearPort(id) && (roadKmToPort.get(id) ?? Infinity) > DOMESTIC_SATELLITE_ROAD_KM,
          roadKm: roadKmToPort,
          anchorId: portCityId && placeIds.includes(portCityId) ? portCityId : null,
          anchorSide: portNightSide,
          // A satellite may not end the route (the trip would re-enter the port city), except where
          // the way back is the only way home: islands (Havelock, Neil) and hill places (Hanle, Tso
          // Moriri). Published Andaman and Ladakh circuits all return to Port Blair or Leh first.
          blockedEnd: (id: string) =>
            nearPort(id) &&
            (roadKmToPort.get(id) ?? Infinity) > DOMESTIC_SATELLITE_ROAD_KM &&
            !isHubReturnPlace(id),
        }
      : null,
    manualOrder(),
    suggestedPlan,
  ] as const;
  let stays = buildStays(...stayArgs());
  // The last road home is too long for a flight or train the same day: spend the last night near the port.
  // The trip's last night goes near the terminal home when the last road there is too long for a same-day
  // train or flight. Appended, not re-planned: the route already runs toward that terminal, and re-planning around
  // a new end city reshuffles it as if that city were the arrival.
  const nightNearExit = (exit: NonNullable<typeof port>): void => {
    const last = stays[stays.length - 1];
    const leg = roadLeg(core, exit.airport, last.placeId);
    if (leg.minutes == null || leg.minutes <= 360 || portNight) return;
    // The hotel town nearest the terminal, a little farther than the arrival rule allows (Nainital, 45 km from Pantnagar).
    const exitCity = cityNextTo(exit.airport, 70);
    if (!exitCity || placeIds.includes(exitCity)) return;
    const why = `The road from ${last.placeName} to ${exit.rail ? `${exit.rail.name} or ` : ""}${exit.airport.name} is ${formatDuration(leg.minutes)}, too long to connect to a flight or train the same day.`;
    placeIds = [...placeIds, exitCity];
    nights += 1;
    portNight = { place: names.get(exitCity) ?? exitCity, why };
    stays = [...stays, { placeId: exitCity, placeName: names.get(exitCity) ?? exitCity, nights: 1, position: stays.length }];
    warnings.push({ level: "info", audience: "traveller", message: `${why} The last night is in ${names.get(exitCity)}, near it (the trip is ${nights} nights).` });
  };
  if (port && stays.length && (exitPort ?? port).airport.code === port.airport.code) {
    const last = stays[stays.length - 1];
    const lastLeg = roadLeg(core, port.airport, last.placeId);
    // The agency's rule: when the arrival station or airport is over six hours from where the trip ends, go home from
    // the one nearest the end instead (in at Haridwar, home from Kumaon's), a one-way trip rather than a long drive back.
    const nearest = lastLeg.minutes != null && lastLeg.minutes > 360 ? portOfStop(core, last.placeId) : null;
    const nearestLeg = nearest && nearest.airport.code !== port.airport.code ? roadLeg(core, nearest.airport, last.placeId) : null;
    if (nearest && nearestLeg?.minutes != null && nearestLeg.minutes < lastLeg.minutes!) {
      exitPort = nearest;
      warnings.push({
        level: "info",
        audience: "traveller",
        message: `Home from ${nearest.rail ? `${nearest.rail.name} or ` : ""}${nearest.airport.name} rather than back to ${port.rail ? `${port.rail.name} or ` : ""}${port.airport.name}: the trip ends ${formatDuration(nearestLeg.minutes)} from there, against ${formatDuration(lastLeg.minutes!)} back.`,
      });
      // Still too far for the same day: the last night is near it (Nainital for Kathgodam and Pantnagar).
      nightNearExit(nearest);
    } else if (lastLeg.minutes != null && lastLeg.minutes > 360 && portCityId && !placeIds.includes(portCityId)) {
      if (addPortNight(`The road from ${stays[stays.length - 1].placeName} back to ${(exitPort ?? port).airport.name} is ${formatDuration(lastLeg.minutes)}, too long to connect to a flight or train the same day.`, "end")) {
        stays = buildStays(...stayArgs());
      }
    }
  }
  // Going home from another terminal than the arrival one, however that was decided: still too far, sleep near it.
  if (port && exitPort && stays.length && exitPort.airport.code !== port.airport.code) nightNearExit(exitPort);
  // An island trip ends where the airport is. Port Blair > Havelock > Neil used to fly home from Neil, with
  // the 40 km of sea back to the airport billed as a road. Published Andaman circuits all spend the last
  // night back in Port Blair, so the port city's nights are split around the islands (or, with one night
  // there, the longest island stay gives one up).
  if (port && portCityId && stays.length > 1 && !request.placeOrder.length && !forcedPlan?.literal) {
    const last = stays[stays.length - 1];
    const islandOf = (id: string) => placeById.get(id)?.island ?? null;
    const portIsland = islandOf(portCityId);
    const lastIsland = islandOf(last.placeId);
    const portStay = stays.find((s) => s.placeId === portCityId);
    if (portStay && last.placeId !== portCityId && lastIsland && lastIsland !== portIsland) {
      const donor = portStay.nights >= 2
        ? portStay
        : [...stays].filter((s) => s.placeId !== portCityId && s.nights >= 2).sort((a, b) => b.nights - a.nights)[0];
      if (donor) {
        donor.nights -= 1;
        stays = [...stays, { placeId: portCityId, placeName: portStay.placeName, nights: 1, position: stays.length, visit: 1 }];
      }
    }
  }
  if (stays.length > placeIds.length) {
    const first = stays[0];
    const last = stays[stays.length - 1];
    const returned = [...new Set(stays.filter((s) => (s.visit ?? 0) > 0).map((s) => s.placeId))];
    for (const id of returned) {
      const city = names.get(id) ?? id;
      const where = [first, last].filter((s) => s.placeId === id).length === 2 ? "at both ends" : "at the end";
      warnings.push({
        level: "info",
        audience: "traveller",
        message:
          `The trip lands and departs from ${city}, which has the ${port ? "port of entry" : "international airport"}. The nights there are split ` +
          `${where} of the trip, so the flight home starts from a hotel near the airport rather than from a long road transfer.`,
      });
    }
  }

  // --- 3. plan the days ----------------------------------------------------
  const pricer = buildActivityPricer(bundles);
  const activityPrices = new Map<string, { code: string | null; price: number; source: RateSource; car?: DayTripCar }>();

  // Evaluate each destination's own decision rules against this trip. Only the
  // rules that decisively apply fire; the rest are either not applicable or
  // rest on something the planner never asked, and are reported to the agent
  // rather than guessed at.
  const startMonth = new Date(`${request.startDate}T00:00:00Z`).getUTCMonth() + 1;
  const firedByPlace = new Map<string, RuleEvaluation[]>();
  const skippedRuleCount = new Map<string, number>();

  for (const stay of stays) {
    const rules = bundles.get(stay.placeId)?.decisionRules ?? [];
    if (!rules.length) continue;
    const summary = summaries.get(stay.placeId);
    const facts: RuleFacts = {
      // The rules are a destination's own, so `trip_length` is how long the
      // traveller is *there*, not how long they are away from home.
      nights: stay.nights,
      travellerType: request.travellerType,
      tripStyle: request.tripStyle,
      childAges: request.childAges,
      month: startMonth,
      monthWeather: summary?.monthWeather?.[String(startMonth)] ?? null,
      interests: request.interests,
      firstTimeVisitor: request.firstTimeVisitor,
    };
    const { fired, skipped } = fireRules(rules, facts);
    if (fired.length) firedByPlace.set(stay.placeId, fired);
    if (skipped.length) skippedRuleCount.set(stay.placeId, skipped.length);
  }

  // The airport each end of the trip uses: the place's listed airport, or the
  // cheapest of its metro's airports when a live fare says so.
  const gatewayFor = (placeId: string): GatewayInfo | null => {
    const countryId = core.places.find((p) => p.id === placeId)?.countryId;
    const fare = data.liveRates?.get(`flight:${request.departureCity}:${countryId}:${request.carrier}`);
    const chosen = chooseAirport(core, placeId, fare?.provider === "google-flights" ? fare.airportIata : undefined);
    if (!chosen) return null;
    return {
      iata: chosen.airport.iata,
      name: chosen.airport.name,
      placeId,
      placeName: names.get(placeId) ?? placeId,
      distanceKm: airportDistanceKm(core, placeId),
      alternatives: chosen.alternatives,
      basis: chosen.basis,
    };
  };
  const arrivalGateway = international && stays.length ? gatewayFor(stays[0].placeId) : null;
  let departureGateway = international && stays.length ? gatewayFor(stays[stays.length - 1].placeId) : null;
  // A round trip flies home from the airport it landed at when that airport also serves the last stay.
  if (arrivalGateway && departureGateway && departureGateway.iata !== arrivalGateway.iata) {
    const sameCountry =
      core.places.find((p) => p.id === stays[0].placeId)?.countryId ===
      core.places.find((p) => p.id === stays[stays.length - 1].placeId)?.countryId;
    const shared = departureGateway.alternatives.find((a) => a.iata === arrivalGateway.iata);
    if (sameCountry && shared) {
      departureGateway = { ...departureGateway, iata: shared.iata, name: shared.name, basis: arrivalGateway.basis };
    }
  }
  // A domestic trip: how the traveller reaches the port from home, the clock time
  // they get there, and the road from the port to the first and last stay.
  let portInfo: PortOfEntryInfo | undefined;
  let entryForPricing: Parameters<typeof priceQuotation>[0]["entry"] = null;
  let homeNearPortForPricing = false;
  let domesticGateways: Parameters<typeof planDays>[0]["gateways"] = null;
  if (port && stays.length) {
    const homeCity = (core.departureCities ?? []).find((c) => c.code === request.departureCity);
    const homePoint = homeCity?.lat != null && homeCity.lon != null ? { lat: homeCity.lat, lon: homeCity.lon } : null;
    const firstStay = stays[0];
    const lastStay = stays[stays.length - 1];
    const stayPoint = (placeId: string) => {
      const p = core.places.find((x) => x.id === placeId);
      return p && p.lat != null && p.lon != null ? { id: placeId, name: p.name, lat: p.lat, lon: p.lon } : null;
    };
    // Home is next to the port airport (Kolkata to Digha, Delhi to Agra): the way there is a drive, a train or a coach
    // to the first stay itself, never a flight.
    const homeNearPort = Boolean(homePoint && haversineKm(homePoint, port.airport) < GROUND_ONLY_KM);
    const firstPoint = stayPoint(firstStay.placeId);
    const options = homePoint && homeNearPort
      ? (firstPoint ? groundEntryOptions(homePoint, firstPoint, { hill: isHillPlace(core, firstStay.placeId), airport: port.airport }) : [])
      : homePoint
      ? entryOptions(homePoint, port, {
          roadMinutes: roadLeg(core, port.airport, firstStay.placeId).minutes,
          hill: isHillPlace(core, firstStay.placeId),
          offers: liveEntryFare?.offers,
          fallbackRoundTripInr: entryFallbackFare,
        })
      : [];
    const chosen = pickEntry(options, request.transportPreference, request.entryMode);
    const hub: Hub = chosen?.hub ?? port.airport;
    // A train or coach that ends at the stay's own door has no road transfer behind it.
    const inbound = chosen?.door ? { km: chosen.km, minutes: 0 as number | null, via: undefined as string | undefined } : roadLeg(core, hub, firstStay.placeId);
    // Flying home from a different airport than the one landed at: the exit has its own hub, in the same mode where
    // that port offers it, and its own road to the last stay.
    // Even a traveller who lives next to the arrival port goes home from the far end when the trip finishes there
    // (Delhi to Meerut by road, home from Varanasi by train or plane).
    const openJaw = Boolean(exitPort && exitPort.airport.code !== port.airport.code);
    const exitOptions = openJaw && homePoint
      ? entryOptions(homePoint, exitPort!, { roadMinutes: roadLeg(core, exitPort!.airport, lastStay.placeId).minutes, hill: isHillPlace(core, lastStay.placeId) })
      : [];
    const exitChosen = openJaw ? (exitOptions.find((o) => o.mode === chosen?.mode) ?? exitOptions.find((o) => o.mode === "flight") ?? exitOptions[0] ?? null) : null;
    const lastPoint = stayPoint(lastStay.placeId);
    const exitHub: Hub = chosen?.door && !openJaw && lastPoint
      ? { code: lastPoint.id.replace(/[^a-z0-9]/gi, "").slice(0, 8).toUpperCase(), kind: "rail", name: lastPoint.name, lat: lastPoint.lat, lon: lastPoint.lon }
      : exitChosen?.hub ?? (openJaw ? exitPort!.airport : hub);
    const outbound = chosen?.door && !openJaw ? { km: null as number | null, minutes: 0 as number | null, via: undefined as string | undefined } : roadLeg(core, exitHub, lastStay.placeId);
    const homeLabel = homeCity ? `${homeCity.label} (${homeCity.code})` : request.departureCity;
    domesticGateways = {
      arrival: { iata: hub.code, name: hub.name, kind: hub.kind },
      arrivalMinutes: inbound.minutes,
      arrivalVia: inbound.via,
      departure: { iata: exitHub.code, name: exitHub.name, kind: exitHub.kind },
      departureMinutes: outbound.minutes,
      departureVia: outbound.via,
      arrivalClockMin: chosen?.arrivesAtMin ?? null,
      daysEnRoute: chosen?.daysEnRoute ?? 0,
    };
    homeNearPortForPricing = homeNearPort;
    if (chosen && chosen.mode !== "car") {
      entryForPricing = {
        mode: chosen.mode, homeLabel: homeCity?.label ?? request.departureCity, hubName: hub.name, hubCode: hub.code,
        minutes: chosen.minutes, oneWayFareInr: chosen.fareInr,
        ...(chosen.live ? { live: true as const, airline: chosen.airline } : {}),
        ...(chosen.fallbackFare ? { fallbackFare: true as const } : {}),
        ...(openJaw && exitChosen
          ? { exit: { mode: exitChosen.mode, hubName: exitHub.name, hubCode: exitHub.code, minutes: exitChosen.minutes, oneWayFareInr: exitChosen.fareInr } }
          : {}),
      };
    }
    const alt = hub.code === port.airport.code ? port.rail : port.airport;
    portInfo = {
      code: hub.code,
      airportCode: port.airport.code,
      ...(portNight ? { portNight } : {}),
      name: hub.name,
      kind: hub.kind,
      serves: port.servesPlaceIds.map((id) => names.get(id) ?? id),
      entry: chosen
        ? {
            mode: chosen.mode,
            from: homeLabel,
            minutes: chosen.mode === "car" ? chosen.minutes + (inbound.minutes ?? 0) : chosen.minutes,
            fareInr: chosen.fareInr * 2,
            arrivesAt: clock(chosen.arrivesAtMin),
            daysEnRoute: chosen.daysEnRoute,
            userChosen: Boolean(request.entryMode && request.entryMode === chosen.mode),
            ...(chosen.live ? { live: true, ...(chosen.airline ? { airline: chosen.airline } : {}) } : {}),
            options: options.map((o) => ({
              mode: o.mode, hub: o.hub.name, minutes: o.mode === "car" ? o.minutes + (inbound.minutes ?? 0) : o.minutes, roundTripFareInr: o.fareInr * 2, arrivesAt: clock(o.arrivesAtMin), ...(o.live ? { live: true } : {}),
            })),
          }
        : null,
      ...(openJaw
        ? { exit: { code: exitHub.code, name: exitHub.name, kind: exitHub.kind, mode: exitChosen?.mode ?? "flight", fareInr: exitChosen?.fareInr ?? 0, minutes: exitChosen?.minutes ?? 0 } }
        : {}),
      firstStay: { place: firstStay.placeName, ...inbound },
      lastStay: { place: lastStay.placeName, ...outbound },
      alternativeHub: alt ? { code: alt.code, name: alt.name, kind: alt.kind } : null,
    };
    if (outbound.minutes != null && outbound.minutes > 360 && !portNight) {
      warnings.push({
        level: "warning",
        audience: "traveller",
        message:
          `The last day is a ${formatDuration(outbound.minutes)} drive from ${lastStay.placeName} back to ${exitHub.name}, ` +
          "so a flight or train home the same day is not realistic. Book it for the next day, or add a night near the port.",
      });
    }
  }

  // By road from the airport at about 50 km/h on a 1.3x winding path, never under 45 minutes.
  const roadMinutes = (g: GatewayInfo | null) =>
    g?.distanceKm != null ? Math.max(45, Math.round(((g.distanceKm * 1.3) / 50) * 60)) : null;

  // --- day trips -------------------------------------------------------------
  // Nearby places worth a day out from each stop, offered as add-ons (see daytrips.ts). A place near two stops
  // is offered once, from the stop with the shorter drive. Only places whose file the caller loaded can be
  // offered, since the outing comes from there.
  const dayTripsByStay = new Map<string, Cluster[]>();
  {
    const workbook = workbookRoadMinutesCached(data.routes);
    const tripPlaceIds = new Set(stays.map((s) => s.placeId));
    const youngChildren = request.childAges.some((age) => age < 6);
    const best = new Map<string, Cluster>();
    for (const placeId of tripPlaceIds) {
      const host = core.places.find((p) => p.id === placeId);
      if (!host) continue;
      const neighbours = dayTripNeighbours(core, workbook, host, { pace: request.pace, youngChildren, tripPlaceIds });
      const clusters = dayTripClusters(host, bundles.get(placeId)?.clusters ?? [], neighbours, bundles, {
        dayHours: policy.dayPlanning.maxSightseeingHoursPerDay,
        minVisitHours: policy.dayPlanning.minPartialVisitHours,
      });
      for (const c of clusters) {
        const cur = best.get(c.dayTrip!.placeId);
        if (!cur || c.dayTrip!.driveMinutes < cur.dayTrip!.driveMinutes) best.set(c.dayTrip!.placeId, c);
      }
    }
    for (const c of best.values()) dayTripsByStay.set(c.placeId, [...(dayTripsByStay.get(c.placeId) ?? []), c]);
  }
  // A trip with the agency's car and driver by the day already pays for the drive; anywhere else the day trip
  // brings its own car, priced for the round trip.
  const dayCar = dailyVehicle(core, stays.map((s) => s.placeId), paxTotal);
  const regionOfPlace = (placeId: string) =>
    core.countries.find((c) => c.id === core.places.find((p) => p.id === placeId)?.countryId)?.regionId ?? "";

  const plan = planDays({
    dayTripsFor: (placeId) => dayTripsByStay.get(placeId) ?? [],
    clusterDays: clusterDaysAll,
    gateways:
      domesticGateways ??
      (arrivalGateway && departureGateway
        ? {
            arrival: { iata: arrivalGateway.iata, name: arrivalGateway.name },
            arrivalMinutes: roadMinutes(arrivalGateway),
            departure: { iata: departureGateway.iata, name: departureGateway.name },
            departureMinutes: roadMinutes(departureGateway),
          }
        : null),
    stays,
    startDate: request.startDate,
    style: request.tripStyle,
    pace: request.pace,
    group: groupProfile(request),
    bundles,
    routes: routeLookup,
    mealPlan: policy.meals.plans[request.mealPlan],
    excludedClusterIds: new Set(request.excludedClusterIds),
    pinnedClusterIds: new Set(pinnedTours),
    sightseeingMode: request.sightseeingMode,
    transportPreference: request.transportPreference,
    legModes: request.legModes,
    roadFirst: indiaGroundApplies(core, stays.map((s) => s.placeId)) ? indiaRoadFirst() : null,
    clusterBiasFor: (placeId) => clusterBias(firedByPlace.get(placeId) ?? []),
    priceLookup: (placeId, cluster) => {
      const trip = cluster.dayTrip;
      if (trip) {
        const at = bundles.get(trip.placeId)?.clusters.find((c) => c.id === trip.outingClusterId);
        const seen = at ? pricer(trip.placeId, at) : { code: null, price: 0, source: "estimated" as RateSource };
        const car = dayCar ? null : estimateCarTrip(trip.distanceKm * 2, paxTotal, regionOfPlace(placeId));
        activityPrices.set(cluster.id, {
          ...seen,
          ...(car ? { car: { vehicles: car.vehicles, perVehicleInr: car.perVehicleInr, className: car.className } } : {}),
        });
        const carPerPersonInr = car ? car.perPersonInr : 0;
        return { code: seen.code, price: seen.price + carPerPersonInr, carPerPersonInr, carIncluded: !car };
      }
      const outing = outingById.get(cluster.id);
      if (outing) {
        const priced = { code: cluster.id, price: outing.pricePerPersonInr, source: "manual" as RateSource };
        activityPrices.set(cluster.id, priced);
        return { code: priced.code, price: priced.price };
      }
      const tour = tourForCluster(cluster.id);
      if (tour) {
        const priced = { code: tour.id, price: tourPricePp(tour, paxTotal, basis), source: tourSource(tour) };
        activityPrices.set(cluster.id, priced);
        return { code: priced.code, price: priced.price };
      }
      const priced = pricer(placeId, cluster);
      activityPrices.set(cluster.id, priced);
      return { code: priced.code, price: priced.price };
    },
  });

  // The leg cards show what the bill charges. Where the agency has its own transfer between two stops, or
  // a DMC airport rate at the hotel end of a flight, that is what is billed (pricing.ts), so the leg shows it
  // too instead of the route table's bus or train fare.
  for (const day of plan.days) {
    const leg = day.transfer;
    if (!leg || !day.isTransferDay) continue;
    const fromId = stays.find((st) => st.placeName === leg.from)?.placeId;
    const perHead = (t: { quantity: number; unit: string; unitInr: number } | null) =>
      t ? Math.round((t.unitInr * t.quantity) / Math.max(1, paxTotal)) : null;
    const sic = fromId ? intercityTransfer(fromId, day.placeId, paxTotal, "SIC") : null;
    const pvt = fromId ? intercityTransfer(fromId, day.placeId, paxTotal, "PVT") : null;
    const road = ["bus", "private_vehicle", "shared_vehicle", "transfer"];
    if (sic && pvt && road.includes(leg.mode)) {
      // Both of the agency's options are offered; the trip's basis picks one unless the traveller pinned a mode.
      const options = [
        { mode: "shared_vehicle" as const, minutes: sic.minutes, priceInr: perHead(sic)!, estimated: false },
        { mode: "private_vehicle" as const, minutes: pvt.minutes, priceInr: perHead(pvt)!, estimated: false },
      ];
      const pinned = leg.userChosen ? options.find((o) => o.mode === leg.mode || (leg.mode === "bus" && o.mode === "shared_vehicle")) : undefined;
      const chosen = pinned ?? (basis === "SIC" ? options[0] : options[1]);
      leg.mode = chosen.mode;
      leg.priceInr = chosen.priceInr;
      leg.durationMinutes = chosen.minutes;
      leg.estimated = false;
      leg.car = undefined;
      leg.alternatives = [...options, ...leg.alternatives.filter((a) => !road.includes(a.mode))];
    }
    for (const link of leg.airportLinks ?? []) {
      // A city's airport transfer rate covers the usual run into town, not Zurich airport to Interlaken.
      if (link.userChosen || link.distanceKm > DMC_AIRPORT_LINK_MAX_KM) continue;
      const placeId = link.direction === "to-airport" ? fromId : day.placeId;
      const rate = placeId ? airportTransfer(placeId, core.places.find((p) => p.id === placeId)?.countryId, paxTotal, basis) : null;
      const price = perHead(rate);
      if (price == null) continue;
      const mode = basis === "SIC" ? "shared_vehicle" : "private_vehicle";
      link.mode = mode;
      link.priceInr = price;
      link.car = undefined;
      link.alternatives = [
        { mode, minutes: link.minutes, priceInr: price, estimated: false },
        ...link.alternatives.filter((a) => a.mode !== mode && a.mode !== "private_vehicle" && a.mode !== "shared_vehicle"),
      ];
    }
  }

  // Nights booked at a place beyond what there is to see become empty days —
  // no traveller wants "free day at leisure" as a surprise, only as something
  // they explicitly chose. Warn plainly and point at the fix, rather than
  // letting the day cards quietly carry the news on their own.
  const freeDays = plan.days.filter((d) => d.isFreeDay);
  if (freeDays.length) {
    const byPlace = new Map<string, number>();
    for (const d of freeDays) byPlace.set(d.placeName, (byPlace.get(d.placeName) ?? 0) + 1);
    const placeList = [...byPlace.entries()].map(([name, count]) => `${count} in ${name}`).join(", ");
    const hasSuggestions = plan.suggestions.length > 0;
    const hasDayTrips = plan.suggestions.some((s) => s.dayTrip);
    warnings.push({
      level: "warning",
      audience: "traveller",
      message:
        `${freeDays.length} free day${freeDays.length === 1 ? "" : "s"} at leisure (${placeList}) — the trip is booked with more nights ` +
        "than there is planned to fill at this pace. " +
        (hasDayTrips
          ? `Fill ${freeDays.length === 1 ? "it" : "them"} with a day trip to somewhere nearby, or shorten the stay.`
          : hasSuggestions
          ? "Add one of the suggested extras below, or shorten the stay."
          : "Shorten the stay, or pick a more packed pace, to make use of the time."),
    });
  }

  // A transfer whose real journey time does not fit inside the nights booked
  // at the destination it arrives at (a slow overland mode across a long
  // distance, say) is a scheduling problem for the traveller to resolve, not
  // something the day plan should quietly absorb into one under-priced,
  // under-timed arrival day.
  for (const overflow of plan.transitOverflows) {
    warnings.push({
      level: "warning",
      audience: "traveller",
      message:
        `${overflow.mode.replace(/_/g, " ")} from ${overflow.from} to ${overflow.to} takes about ` +
        `${formatDuration(overflow.durationMinutes)} — that needs ${overflow.daysRequired} day(s) of travel, ` +
        `more than the ${overflow.daysAvailable} available at ${overflow.to}. Add nights, or choose a faster ` +
        "mode for this leg.",
    });
  }

  for (const u of plan.unplacedDayChoices) {
    warnings.push({
      level: "warning",
      audience: "traveller",
      message:
        u.reason === "wrong-place"
          ? `${u.title} cannot go on day ${u.day}: you are not at its destination that day.`
          : u.reason === "not-a-full-day"
          ? `${u.title} needs a whole day, and day ${u.day} is spent arriving, travelling or leaving. Pick another day.`
          : `${u.title} did not fit on day ${u.day} without going over the ${policy.dayPlanning.maxSightseeingHoursPerDay}-hour daily sightseeing limit.`,
    });
  }

  // A pinned cluster that still did not land on a day could not be fitted
  // without breaching the daily sightseeing cap. Say so plainly rather than
  // silently ignoring the request or quietly overfilling the day.
  if (request.pinnedClusterIds.length) {
    const placed = new Set<string>();
    for (const day of plan.days) {
      for (const activity of day.activities) {
        if (activity.clusterId) placed.add(activity.clusterId);
      }
    }
    const unplaced = plan.suggestions.filter(
      (s) => s.clusterId && request.pinnedClusterIds.includes(s.clusterId) && !placed.has(s.clusterId),
    );
    if (unplaced.length) {
      warnings.push({
        level: "warning",
        audience: "traveller",
        message:
          `No room for ${unplaced.map((s) => s.title).join(", ")} without going over the ` +
          `${policy.dayPlanning.maxSightseeingHoursPerDay}-hour daily sightseeing limit. ` +
          `Add a night, or drop something else, to fit ${unplaced.length > 1 ? "them" : "it"} in.`,
      });
    }
  }

  // Deselected activities stay in the plan but stop being charged.
  const excludedCodes = new Set(request.excludedActivityCodes);
  for (const [clusterId, priced] of activityPrices) {
    if (priced.code && excludedCodes.has(priced.code)) {
      activityPrices.set(clusterId, { ...priced, price: 0 });
    }
  }

  // The transport data has no real rate for these legs at any scope, so they
  // priced off geography or a chain of real hops (see `RouteLookup.best`)
  // rather than being silently dropped. The agent should still confirm it.
  const estimatedLegs = plan.days.filter((d) => d.isTransferDay && d.transfer?.estimated);
  if (estimatedLegs.length) {
    warnings.push({
      level: "warning",
      audience: "internal",
      message:
        `${estimatedLegs.length} intercity leg(s) have no contracted route rate and were priced from ` +
        `measured distance or a composed connection: ${estimatedLegs
          .map((d) => `${d.transfer!.from} to ${d.transfer!.to}`)
          .join(", ")}.`,
    });
  }

  // A leg the traveller has to make in two or more hops because no direct
  // service exists is a real constraint on their day, so say so.
  for (const day of plan.days) {
    const via = day.transfer?.via;
    if (!via?.length) continue;
    warnings.push({
      level: "info",
      audience: "traveller",
      message:
        `No direct service from ${day.transfer!.from} to ${day.transfer!.to} — routed via ` +
        `${via.map((id) => names.get(id) ?? id).join(", ")}.`,
    });
  }

  // Finally, the destination knowledge that should shape the trip rather than
  // just price it: travelling in a month the destination itself rates poorly,
  // and places documented as a bad fit for this kind of trip.
  // One entry per place: a place visited twice is still one place to warn about.
  const stayPerPlace = stays.filter((s) => !s.visit);
  warnings.push(...seasonalityWarnings(stayPerPlace, plan.days, bundles));
  warnings.push(
    ...suitabilityWarnings(stayPerPlace, bundles, request.tripStyle, request.travellerType, request.childAges),
  );

  // --- 4. price -------------------------------------------------------------
  const referencePackage = matchReferencePackage(placeIds, core.packages);
  const pax = resolvePax(request.adults, request.childAges, request.rooms);
  const { lineItems, excludedLineItems, totals } = priceQuotation({
    request,
    pax,
    stays,
    days: plan.days,
    core,
    summaries,
    visaRules: data.visaRules,
    liveRates: data.liveRates ?? new Map(),
    activityPrices,
    referencePackageId: referencePackage?.id ?? null,
    gateways: arrivalGateway && departureGateway ? { arrival: arrivalGateway, departure: departureGateway } : null,
    entry: entryForPricing,
    homeNearPort: homeNearPortForPricing,
    serviceBasis: basis,
    learned: data.learned ?? null,
  });

  // --- 5. reconcile against the published package --------------------------
  // The floor protects against under-quoting an *engine* price. Once an admin has
  // switched lines off, replaced a rate or added a charge, the figure is theirs:
  // raising it back to the published "from" price would silently undo their edit.
  // An override that changes nothing (an empty one, or one for a line this trip no longer has) is not an edit.
  const pricedKeys = new Set([...lineItems, ...excludedLineItems].map((i) => i.key));
  const handEdited =
    request.excludedLineKeys.length > 0 ||
    Object.entries(request.lineOverrides).some(([key, o]) => pricedKeys.has(key) && (o.unitPriceInr != null || o.quantity != null)) ||
    request.customLines.length > 0 ||
    request.marginPct != null ||
    Object.keys(request.componentMarginPct).length > 0;
  if (handEdited && referencePackage) {
    warnings.push({
      level: "info",
      audience: "internal",
      message: `Price lines or the margin were edited by hand, so the published "from" price for ${referencePackage.name} is not applied as a floor.`,
    });
  }
  if (
    policy.guardrails.enforcePackageFloor &&
    !data.ignorePackageFloor &&
    !handEdited &&
    referencePackage &&
    // Only floor when the quote genuinely covers that package's scope; a
    // two-night taster of a fourteen-night package should not inherit its price.
    referencePackage.matchRatio >= 0.8
  ) {
    const pkg = core.packages.find((p) => p.id === referencePackage.id);
    const scale = pkg && pkg.nights > 0 ? Math.min(1, nights / pkg.nights) : 1;
    const floorPerPerson = referencePackage.priceFromInr * scale * (1 - policy.guardrails.packageFloorTolerance);

    // The published "from" price covers the land package only unless the
    // package says otherwise, so the comparison has to be like-for-like:
    // measure the quote's *land* share against it, not the all-in total that
    // also carries an ex-India airfare. The airfare is billed at the fare on
    // sale with no GST, so its share of the total is its own cost plus any
    // margin an admin put on it (and the tax on that margin), not its share of
    // the direct cost.
    const fees = policy.markup.paymentGatewayFee + policy.markup.fxBuffer;
    const airShare = (items: LineItem[], t: Quotation["totals"]) =>
      pkg?.priceIncludesFlight
        ? 0
        : Math.min(t.total, airfareCost(items) + (t.marginByComponent?.flight ?? 0) * (1 + policy.markup.salesVat) * (1 + fees));
    // Visa and insurance are the traveller's own choice (a traveller who already holds the visa unticks it), so they
    // sit on top of the package price like the flight. Inside it, a floored quote swallowed them: unticking the visa
    // left the total where it was.
    const OUTSIDE_PACKAGE = new Set(["visa", "insurance"]);
    const extrasShare = (items: LineItem[], t: Quotation["totals"]) =>
      [...OUTSIDE_PACKAGE].reduce(
        (a, c) => a + (items.filter((i) => i.component === c).reduce((x, i) => x + i.totalInr, 0) + (t.marginByComponent?.[c] ?? 0)) * (1 + policy.markup.salesVat) * (1 + fees),
        0,
      );
    const outsideShare = (items: LineItem[], t: Quotation["totals"]) => Math.min(t.total, airShare(items, t) + extrasShare(items, t));
    const flightDirect = airfareCost(lineItems);
    const flightTotal = outsideShare(lineItems, totals);
    const landPerPerson = (totals.total - flightTotal) / Math.max(1, pax.total);

    // The published "from" price is the package at its standard hotel class (3 Star). At any other class the
    // floor is that price plus what the class really changes: the gap between the published price and our own
    // standard-class quote is the package's (transport, guiding, the agency's mark-up) and is the same whatever the
    // hotels, so it is carried over unchanged. Comparing a 3 Star "from" price with a 4 Star quote raised the
    // cheaper class to almost the dearer one (Meghalaya: 3 Star floored to within 2% of 4 Star).
    const standardStar = policy.guardrails.packageFloorStar ?? "3 Star";
    let standardLand = landPerPerson;
    if (request.hotelStar !== standardStar) {
      const standard = generateOnce({ ...requested, hotelStar: standardStar as QuoteRequest["hotelStar"] }, { ...data, ignorePackageFloor: true }, forcedPlan);
      standardLand = (standard.totals.total - outsideShare(standard.lineItems, standard.totals)) / Math.max(1, standard.pax.total);
    }
    const classFloor = (floor: number) => (request.hotelStar === standardStar ? floor : landPerPerson + Math.max(0, floor - standardLand));

    // A "from" price several times the bottom-up quote is a data error, not a
    // marketing floor (Maharashtra is listed at Rs 5,00,000 against a quote
    // near Rs 46,000). Flooring to it would charge every Maharashtra traveller
    // ten times the trip; say so internally instead.
    const maxOver = policy.guardrails.maxFloorOverQuote ?? Infinity;
    if (standardLand > 0 && floorPerPerson > standardLand * maxOver) {
      warnings.push({
        level: "warning",
        audience: "internal",
        message:
          `Published "from" price for ${referencePackage.name} (₹${referencePackage.priceFromInr.toLocaleString("en-IN")}) is more than ` +
          `${maxOver}x the quoted land price (₹${Math.round(standardLand).toLocaleString("en-IN")} per person at ${standardStar}); treated as a data error and not applied as a floor.`,
      });
    } else if (landPerPerson < classFloor(floorPerPerson) - 0.5) {
      const flooredLandTotal = classFloor(floorPerPerson) * pax.total;
      const newTotal = Math.round(flooredLandTotal + flightTotal);
      warnings.push({
        level: "info",
        audience: "internal",
        message:
          `Raised to the published "from" price for ${referencePackage.name}. ` +
          `Land component rates came to ₹${Math.round(landPerPerson).toLocaleString("en-IN")} per person ` +
          `against a published land-only "from" of ₹${referencePackage.priceFromInr.toLocaleString("en-IN")} at ${standardStar}` +
          (request.hotelStar === standardStar
            ? "."
            : ` (₹${Math.round(standardLand).toLocaleString("en-IN")} by our rates at ${standardStar}; the same gap is added at ${request.hotelStar}).`),
      });
      // The uplift is the agency's, not a tax: book it as margin and re-derive
      // GST so direct cost + contingency + margin + GST + fees still adds up to
      // the total. Leaving the gap unallocated made the traveller's "Taxes &
      // fees" row swallow it.
      const uplift = newTotal - totals.total;
      const markup = policy.markup;
      // Every rupee of uplift is margin on taxable lines, so it carries GST and fees.
      const preTax = uplift / ((1 + markup.salesVat) * (1 + markup.paymentGatewayFee + markup.fxBuffer));
      totals.agentMarkup = Math.round(totals.agentMarkup + preTax);
      // Keep the per-category margins summing to the margin: the uplift is
      // spread over categories in proportion to cost, the remainder (rounding)
      // lands on the largest. The floor is a land-package figure, so when the
      // package does not include the flight the uplift stays off the airfare
      // line: that line is the fare as read, with nothing added to it.
      if (totals.marginByComponent && totals.directCost > 0) {
        const byCost = new Map<string, number>();
        for (const i of lineItems) {
          if (i.component === "flight" && !pkg?.priceIncludesFlight) continue;
          if (OUTSIDE_PACKAGE.has(i.component)) continue;
          byCost.set(i.component, (byCost.get(i.component) ?? 0) + i.totalInr);
        }
        const spread = [...byCost.values()].reduce((a, b) => a + b, 0);
        const next: Record<string, number> = { ...totals.marginByComponent };
        if (spread > 0) {
          for (const [c, amt] of byCost) next[c] = Math.round((next[c] ?? 0) + (preTax * amt) / spread);
        }
        const largest = [...byCost.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
        const gap = totals.agentMarkup - Object.values(next).reduce((a, b) => a + b, 0);
        if (largest) next[largest] = (next[largest] ?? 0) + gap;
        totals.marginByComponent = next;
      }
      const afterMarkup = totals.costBeforeMarkup + totals.agentMarkup;
      totals.paymentAndFx = Math.max(
        0,
        Math.round(Math.max(0, afterMarkup - flightDirect) * (1 + markup.salesVat) * (markup.paymentGatewayFee + markup.fxBuffer)),
      );
      // GST takes up the rounding, so the parts add up to the total exactly.
      totals.salesVat = newTotal - afterMarkup - totals.paymentAndFx;
      totals.total = newTotal;
      totals.perPerson = Math.round(newTotal / Math.max(1, pax.total));
      totals.flooredToPackage = referencePackage.name;
    }
  }

  // --- 6. suggestions -------------------------------------------------------
  // Leftover outings, fullest first and at most eight; then the day trips, closest first, which are few by design
  // and would otherwise be crowded out by a long leftover list.
  const suggestions: PlannedActivity[] = [
    ...plan.suggestions
      .filter((s) => !s.dayTrip)
      .sort((a, b) => b.attractions.length - a.attractions.length)
      .slice(0, 8),
    ...plan.suggestions.filter((s) => s.dayTrip).sort((a, b) => a.dayTrip!.driveMinutes - b.dayTrip!.driveMinutes),
  ];

  if (!lineItems.some((i) => i.component === "flight") && request.includeFlight) {
    warnings.push({ level: "warning", audience: "traveller", message: "No airfare band for this destination; flights quoted separately." });
  }
  const flightLines = lineItems.filter((i) => i.component === "flight");
  if (flightLines.length) {
    // Airlines reprice minute to minute, so the quote says plainly which kind of
    // figure the airfare is and that it can move before the ticket is issued.
    const google = flightLines.every((i) => i.source === "live" && i.fareProvider === "google-flights");
    const monthly = !google && flightLines.every((i) => i.source === "live");
    warnings.push({
      level: "info",
      audience: "traveller",
      message: google
        ? "Airfare is the lowest live fare for your route, dates and cabin as seen on Google Flights when this quote was prepared. The actual price will be confirmed on the final quotation, as airlines change fares until the ticket is issued."
        : monthly
          ? "Airfare is the lowest fare listed this month for your route, not a live price for your exact dates. The actual price will be confirmed on the final quotation, as airlines change fares until the ticket is issued."
          : "Airfare is a typical fare for this route, not a live price for your dates. The actual price will be confirmed on the final quotation, as airlines change fares until the ticket is issued.",
    });
  }
  if (!request.includeFlight) {
    warnings.push({
      level: "info",
      audience: "traveller",
      message:
        "This is a land-only price — airfare is not included. Tick return flights in the trip options to have them quoted.",
    });
  }
  if (!request.includeInsurance) {
    warnings.push({
      level: "info",
      audience: "traveller",
      message: "Travel insurance is excluded from this quote — add it back any time from the trip options.",
    });
  }
  const estimatedCount = lineItems.filter((i) => i.source === "estimated").length;
  if (estimatedCount) {
    warnings.push({
      level: "info",
      audience: "internal",
      message: `${estimatedCount} line item(s) use estimated rates pending the agency's contracted card.`,
    });
  }

  // --- 7. decision rules ----------------------------------------------------
  const appliedRules: AppliedRule[] = [];
  for (const [placeId, fired] of firedByPlace) {
    const placeName = names.get(placeId) ?? placeId;
    for (const { rule } of fired) {
      appliedRules.push({
        placeId,
        placeName,
        ruleId: rule.id,
        conditions: rule.conditions.map(
          (c) => `${c.joiner ? `${c.joiner} ` : ""}${c.variable} ${c.operator} ${c.value}`,
        ),
        action: rule.action,
        reason: rule.reason,
        applied: rule.effects.length > 0,
      });
    }
  }

  // Rules resting on something the planner never asks — the traveller's route
  // preference, their hotel priority, the visibility on the day. Surfaced to
  // the agent so the coverage gap is visible rather than silently absorbed.
  const totalSkipped = [...skippedRuleCount.values()].reduce((a, b) => a + b, 0);
  if (totalSkipped) {
    warnings.push({
      level: "info",
      audience: "internal",
      message:
        `${totalSkipped} destination rule(s) could not be evaluated because they depend on inputs ` +
        "the planner does not collect; they were skipped rather than guessed at.",
    });
  }
  if (appliedRules.length) {
    warnings.push({
      level: "info",
      audience: "internal",
      message:
        `${appliedRules.length} destination decision rule(s) fired for this trip, ` +
        `${appliedRules.filter((r) => r.applied).length} of which the planner acted on directly.`,
    });
  }

  return {
    // A trip inside the traveller's own country needs no visa, so it is never
    // shown as "visa support included".
    request: request.includeVisa && isDomesticTrip(core, placeIds, request.nationality)
      ? { ...request, includeVisa: false }
      : request,
    referencePackage,
    serviceBasis: basis,
    ...learningSummary(data.learned, request, lineItems, excludedLineItems),
    stays,
    days: plan.days,
    lineItems,
    excludedLineItems,
    totals,
    pax: {
      adults: pax.adults, children: pax.children, infants: pax.infants,
      total: pax.total, rooms: pax.rooms,
    },
    warnings,
    suggestions,
    ...stayIdeasFor(core, placeIds),
    sightseeingOptions: plan.options,
    fx: fxApplied.length ? fxApplied : undefined,
    planningNotes: planningNotes(
      stayPerPlace, bundles, request.tripStyle, request.travellerType, request.childAges,
    ),
    appliedRules,
    ...(portInfo ? { portOfEntry: portInfo } : {}),
    ...(planInput && stays.length >= 2 ? { routePlan: routePlanOf(planInput, request, names, stays, request.placeOrder.length > 0) } : {}),
    ...(arrivalGateway && departureGateway
      ? {
          gateways: {
            home: {
              code: request.departureCity,
              label: (core.departureCities ?? []).find((c) => c.code === request.departureCity)?.label ?? request.departureCity,
            },
            arrival: arrivalGateway,
            departure: departureGateway,
          },
        }
      : {}),
  };
}

/** How many of the planner's best plans are priced in full before one is chosen. */
const VERIFY_PLANS = 4;

/**
 * Prices the trip. For a trip abroad the route planner first ranks every order and every airport pair by a quick
 * model of flights and hops. That model cannot see everything the full engine bills (a stop visited twice is
 * booked and planned twice), so the leading plans are priced in full and the quotation keeps the one that is
 * best for the traveller's objective: price, journey time, or a balance (`transportPreference`). The sequencer's
 * own order is always among them and wins ties, so the planner only changes a route for a real saving.
 */
/**
 * Journeys that sleep on board (content/cruise-stays.json) worth offering: the trip has one of its ends, not the
 * journey itself. A Cairo, Aswan and Luxor trip without the Nile cruise is the classic Egypt itinerary with its
 * centrepiece missing, and nothing in the outing list could add it: the cruise is a stay, not a day out.
 */
function stayIdeasFor(core: CoreBundle, placeIds: string[]): { stayIdeas?: StayIdea[] } {
  const inTrip = new Set(placeIds);
  const name = (id: string) => core.places.find((p) => p.id === id)?.name ?? id;
  const ideas = cruiseStays.cruises
    .filter((c) => !inTrip.has(c.placeId) && c.between.some((id) => inTrip.has(id)) && core.places.some((p) => p.id === c.placeId))
    .map((c) => ({ placeId: c.placeId, title: c.title, detail: c.detail, nights: c.nights, between: c.between.map(name) }));
  return ideas.length ? { stayIdeas: ideas } : {};
}

export function generateQuotation(requested: QuoteRequest, data: EngineData): Quotation {
  // The way the agency planned this exact trip before, where the traveller has not decided otherwise.
  const request = applyLearnedStructure(requested, data.learned);
  if (request !== requested) {
    // Planned from the learned order: the planner's own suggestion is worked out without it, once.
    data = { ...data, learned: data.learned ? { ...data.learned, structure: null, structureUsed: data.learned.structure } as LearnedGuidance : data.learned };
  }
  const base = generateOnce(request, data, null);
  const info = base.routePlan;
  if (!info || request.routeMode !== "auto" || !request.includeFlight) return base;

  const suggestionOf = (q: Quotation) => {
    const p = q.routePlan!;
    const c = p.candidates.find((x) => x.id === p.currentId);
    return c ? { id: c.id, order: c.order, names: c.names, returnVia: c.returnVia, totalInr: q.totals.total } : undefined;
  };
  if (request.placeOrder.length) {
    // Set by hand: kept as given, and compared with what the planner would have suggested.
    const suggested = generateQuotation({ ...request, placeOrder: [] }, data);
    const suggestion = suggested.routePlan ? suggestionOf(suggested) : undefined;
    return suggestion ? { ...base, routePlan: { ...info, suggestion } } : base;
  }

  const rate = OBJECTIVE_HOUR_VALUE_INR[request.transportPreference];
  const minutesOf = (q: Quotation, id: string | null) => q.routePlan?.candidates.find((c) => c.id === id)?.groundMinutes ?? 0;
  // Routes compete like for like on sightseeing. One that fits fewer outings (one-night stops at the high lakes
  // after a detour south) bills less sightseeing and would look cheaper for it, so each route is charged for the
  // outings it leaves out, at the trip's average outing price, before the cheapest wins.
  const outingsOf = (q: Quotation) => q.days.reduce((n, d) => n + d.activities.filter((a) => a.clusterId).length, 0);
  const sightseeingOf = (q: Quotation) => q.lineItems.filter((l) => l.component === "sightseeing").reduce((a, l) => a + l.totalInr, 0);
  const plans: Quotation[] = [base];
  // Routes are compared on the nights the traveller asked for. A last night the planner adds near the terminal home
  // (Chandigarh after Manali) follows from where a route ends; counting its hotel against the route made Ladakh
  // prefer a cheaper loop that doubles back from Manali to Tso Moriri. It stays in the quote's price.
  const addedEndNight = (q: Quotation) => {
    const added = q.portOfEntry?.portNight?.place;
    const last = q.stays[q.stays.length - 1];
    return Boolean(added && last && last.placeName === added);
  };
  const tripNights = (q: Quotation) => q.stays.reduce((n, st) => n + st.nights, 0);
  // Price per night of the trip, times the nights asked for: an average night's hotel, meals and car come off.
  const comparablePrice = (q: Quotation) =>
    addedEndNight(q) && tripNights(q) > 1 ? (q.totals.total * (tripNights(q) - 1)) / tripNights(q) : q.totals.total;
  const scoreOf = (q: Quotation) =>
    comparablePrice(q) + (minutesOf(q, q.routePlan?.currentId ?? null) / 60) * rate * q.pax.total;

  const priced = new Map<string, number>();
  let best = base;
  let bestScore = scoreOf(base);
  priced.set(info.currentId ?? "", base.totals.total);
  const tried = new Set<string>([info.currentId ?? ""]);
  for (const cand of info.candidates) {
    if (tried.size > VERIFY_PLANS) break;
    if (tried.has(cand.id)) continue;
    tried.add(cand.id);
    // At home the planner has already chosen both ends, so its order is followed exactly.
    const q = generateOnce(request, data, { order: cand.order, returnVia: cand.returnVia, literal: Boolean(base.portOfEntry) });
    // The engine may have shaped the stays differently from the plan (a night it could not give); judge what it built.
    const built = q.routePlan?.currentId ?? cand.id;
    priced.set(built, q.totals.total);
    plans.push(q);
  }
  const most = Math.max(...plans.map(outingsOf));
  const perOuting = Math.max(...plans.map((q) => (outingsOf(q) ? sightseeingOf(q) / outingsOf(q) : 0)));
  const fairScore = (q: Quotation) => scoreOf(q) + (most - outingsOf(q)) * perOuting;
  bestScore = fairScore(base);
  for (const q of plans.slice(1)) {
    const score = fairScore(q);
    if (score < bestScore - 1) {
      best = q;
      bestScore = score;
    }
  }
  if (!best.routePlan) return best;
  return {
    ...best,
    routePlan: {
      ...best.routePlan,
      suggestion: suggestionOf(best),
      suggestedId: best.routePlan.currentId,
      candidates: best.routePlan.candidates.map((c) => (priced.has(c.id) ? { ...c, quoteTotalInr: priced.get(c.id) } : c)),
    },
  };
}

export { styleScore };
export type { FxAdjustment, FxRates };
export type { Quotation, QuoteRequest } from "./types";

/**
 * Replaces attraction-places with their hub city and pins the matching tour. Order is kept: the hub takes
 * the attraction's position the first time it appears.
 */
function foldExcursions(request: QuoteRequest, warnings: QuoteWarning[], names: Map<string, string>): QuoteRequest {
  const placeIds: string[] = [];
  const pins = [...request.pinnedClusterIds];
  const outings = [...(request.customOutings ?? [])];
  const folded: string[] = [];
  for (const id of request.placeIds) {
    const ex = excursionOf(id);
    const target = ex ? ex.hub : id;
    if (ex) {
      folded.push(ex.note ?? `${names.get(id) ?? id} is planned as a day out from ${names.get(ex.hub) ?? ex.hub}, not a separate hotel stay`);
      const pin = ex.tour ? tourClusterId(ex.tour) : ex.cluster;
      if (pin && !pins.includes(pin)) pins.push(pin);
      // No tour and no outing in the hub's file covers it: add it at the hub as an outing of its own.
      // Keyed by title, so Mawlynnong and Dawki (one day out from Shillong) add the outing once.
      const outingId = `fold-${(ex.outing?.title ?? id).toLowerCase().replace(/[^a-z0-9]+/g, "-")}`.slice(0, 40).replace(/-+$/, "");
      if (!pin && ex.outing && !outings.some((o) => o.id === outingId)) outings.push({ id: outingId, placeId: ex.hub, ...ex.outing });
    }
    if (!placeIds.includes(target)) placeIds.push(target);
  }
  if (!folded.length) return request;
  warnings.push({ level: "info", audience: "traveller", message: `${[...new Set(folded)].join(". ")}.` });
  const nightOverrides = Object.fromEntries(Object.entries(request.nightOverrides).filter(([k]) => placeIds.includes(k)));
  return { ...request, placeIds, pinnedClusterIds: pins, customOutings: outings, nightOverrides, placeOrder: request.placeOrder.filter((p) => placeIds.includes(p)) };
}

function emptyBundle(place: CoreBundle["places"][number], clusters: Cluster[]): DestinationBundle {
  return {
    place, destination: null, suitability: [], tags: [], months: [], areas: [], attractions: [], activities: [],
    activityRates: [], purposeActivities: [], clusters, guidance: [], decisionRules: [],
  } as unknown as DestinationBundle;
}

/**
 * Uses the agency's last plan for this exact set of stops: its order, its night split (scaled to the nights
 * asked for), the outings it switched off, pinned or added, and the transport it chose. Only fields the
 * request leaves at their defaults are filled, so the traveller's and the admin's own choices always win.
 */
function applyLearnedStructure(request: QuoteRequest, learned: LearnedGuidance | null | undefined): QuoteRequest {
  const st = learned?.structure;
  if (!st || request.useLearning === false || (request.learningOptOutKeys ?? []).includes("structure")) return request;
  const unique = [...new Set(request.placeIds)];
  if (st.order.length < 2 && unique.length < 2 && !st.customOutings.length && !st.excludedClusterIds.length) return request;
  const orderOk = [...new Set(st.order)].length === unique.length && st.order.every((p) => unique.includes(p));
  if (!orderOk) return request;
  const patch: Partial<QuoteRequest> = {};
  if (!request.placeOrder.length && unique.length > 1) patch.placeOrder = st.order;
  if (!Object.keys(request.nightOverrides).length) {
    const split = scaleNights(st.nights, unique, request.nights);
    if (split) patch.nightOverrides = split;
  }
  if (!request.excludedClusterIds.length && st.excludedClusterIds.length) patch.excludedClusterIds = st.excludedClusterIds;
  const pins = [...new Set([...request.pinnedClusterIds, ...st.pinnedClusterIds])];
  if (pins.length !== request.pinnedClusterIds.length) patch.pinnedClusterIds = pins;
  const legs = { ...st.legModes, ...request.legModes } as QuoteRequest["legModes"];
  if (Object.keys(legs).length !== Object.keys(request.legModes).length) patch.legModes = legs;
  if (!(request.customOutings ?? []).length && st.customOutings.length) patch.customOutings = st.customOutings;
  return Object.keys(patch).length ? { ...request, ...patch } : request;
}

function learningSummary(
  learned: LearnedGuidance | null | undefined,
  request: QuoteRequest,
  lines: LineItem[],
  excluded: LineItem[],
): { learning?: Quotation["learning"] } {
  if (!learned || request.useLearning === false || !learned.matched.records) return {};
  const all = [...lines, ...excluded];
  const used = (learned as LearnedGuidance & { structureUsed?: LearnedGuidance["structure"] }).structureUsed ?? null;
  return {
    learning: {
      landFactor: lines.some((l) => l.learned?.kind === "land") ? learned.landFactor : 1,
      rateLines: all.filter((l) => l.learned?.kind === "rate").length,
      excludedLines: excluded.filter((l) => l.learned?.kind === "excluded").length,
      customLines: all.filter((l) => l.learned?.kind === "charge").length,
      structureFrom: used?.createdAt ?? null,
      matched: learned.matched,
    },
  };
}

/** Words of five letters or more, for telling whether a tour already visits an area. */
const sightWords = (text: string) => new Set(text.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").match(/[a-z]{5,}/g) ?? []);
const GENERIC = new Set(["temple", "museum", "market", "street", "river", "beach", "garden", "gardens", "night", "world", "island", "islands", "palace", "village", "centre", "center", "valley", "views", "viewpoint", "lake", "national", "quarter", "district", "tour", "cruise", "walk", "half", "full", "local", "visit", "including", "with", "trip", "private", "shared", "transfer", "lunch", "dinner", "hotel"]);

/**
 * A tour stop's own areas, offered after its tours as add-ons only. An area is left out when a tour already
 * names most of its sights (two-thirds of the distinctive words in its name and attractions).
 */
export function areaAddOns(areas: Cluster[], tours: Cluster[]): Cluster[] {
  const toured = new Set(tours.flatMap((t) => [...sightWords(`${t.name} ${t.attractions.join(" ")}`)]));
  return areas
    .filter((a) => !a.dayTrip)
    .filter((a) => {
      const words = [...sightWords(`${a.name} ${a.attractions.join(" ")}`)].filter((w) => !GENERIC.has(w));
      if (!words.length) return true;
      return words.filter((w) => toured.has(w)).length / words.length < 2 / 3;
    })
    .map((a) => ({ ...a, rank: 950 }));
}
