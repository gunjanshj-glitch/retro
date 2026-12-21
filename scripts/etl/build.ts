/**
 * Atlas ETL entry point.
 *
 * Compiles the four source inputs into the relational bundles the quotation
 * engine reads, plus a SQLite schema/seed pair for a future D1 migration and a
 * review workbook listing everything that had to be estimated.
 *
 *   npm run build-atlas            # incremental, uses the cached visa matrix
 *   npm run build-atlas -- --refresh   # re-fetch vendored datasets
 *   npm run build-atlas -- --geocode   # also look up places missing a coordinate
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  CoreBundle,
  type DestinationBundle,
  type DestinationGuidance,
  type Place,
  type Sight,
  type Cluster,
} from "@retro/core/atlas/schema";
import { parseMaster, parseTransport } from "./parse-master";
import { parsePricing } from "./parse-pricing";
import { applySupplements, parseDestinations, type DestinationContent } from "./parse-destinations";
import { asPriceLevel, priceOrientation } from "./month-price";
import {
  estimateInsuranceAndTax,
  estimatePlaceRates,
  reconcilePackagePrices,
  type Estimate,
} from "./estimate";
import { DEPARTURE_CITIES, deriveFlightBands, fetchLiveFlights } from "./enrich";
import { fetchAirports, haversineKm, parseAirports } from "./vendor-airports";
import { buildVisaRules, fetchVisaMatrix, SUPPORTED_NATIONALITIES } from "./vendor-visa";
import { emitSchemaSql, emitSeedSql } from "./emit-sql";
import { writeWorkbook, type SheetSpec } from "./xlsx-write";
import { normalise } from "./normalise";
import { buildCountryCompatibility, defaultNightsFor } from "./compatibility";
import { resolvePlaceCoords } from "./place-coords";
import { deriveTransport } from "./transport-derive";
import transportPatch from "../../content/transport-patch.json";
import manualActivityRates from "../../content/activity-rates.json";
import { buildSupplement } from "./europe-cities";
import { excursionOf, excursionPlaceIds, hasDmcTours } from "@retro/core/atlas/engine/dmc";
import { HUB_NAMES } from "@retro/core/atlas/sights";


const IN = {
  master: "input_files/travel_agency_dataset.json",
  pricing: "input_files/Pricing_Rules.xlsx",
  transport: "input_files/transport_json_regions",
  destinations: "input_files/Destination Files markdown",
  /** Researched files for places the agency has not written yet; the agency's own file always wins. */
  researchedDestinations: "content/destinations-research",
  aliases: "content/place-aliases.json",
  placeCountries: "content/place-countries.json",
  europeCities: "content/europe-cities",
};

/**
 * Guidance sections the engine reasons with directly, and so ships inside the
 * destination bundle rather than only in the lazily-loaded guidance file:
 * §12 airport transfer logic and §33 destination decision rules. Everything
 * carrying an explicit audience (§18-23 and the per-audience blocks elsewhere)
 * is included too, wherever it appears.
 */
const ENGINE_GUIDANCE_SECTIONS = new Set([12, 33]);

const OUT = {
  // Bundles are fetched by the browser, so they ship as static assets.
  data: "public/atlas",
  destinations: "public/atlas/destinations",
  // Planner guidance is bulky and only needed once a place is actually being
  // planned, so it is fetched separately from the destination bundle.
  guidance: "public/atlas/guidance",
  // The SQL mirror and the review workbook are build artefacts, not web assets.
  sql: "data/atlas/sql",
  review: "data/atlas/Atlas_Rate_Review.xlsx",
};

/**
 * Destinations outside Europe that stand on their own island, with no road or
 * rail link to the mainland. Without this the router offered a train from Ho Chi
 * Minh City to Phu Quoc. Two places sharing a value connect by road. (Bridged
 * islands such as Phuket and Penang are deliberately absent: you can drive there.)
 */
const ASIA_ISLANDS: Record<string, string> = {
  "phu-quoc": "Phu Quoc",
  langkawi: "Langkawi",
  bali: "Bali",
  boracay: "Boracay",
  bohol: "Bohol",
  cebu: "Cebu",
  palawan: "Palawan",
  male: "Maldives",
  "port-blair": "South Andaman",
  "havelock-island": "Havelock",
  "neil-island": "Neil",
  "koh-samui": "Samui",
  // Lakshadweep, the Maldives and Seychelles: every island is reached by boat, seaplane or helicopter.
  kavaratti: "Kavaratti",
  agatti: "Agatti",
  bangaram: "Bangaram",
  kadmat: "Kadmat",
  minicoy: "Minicoy",
  maafushi: "Maafushi",
  "addu-city": "Addu",
  hithadoo: "Addu",
  naifaru: "Naifaru",
  "mahe-island": "Mahe",
  "praslin-island": "Praslin",
  "la-digue-island": "La Digue",
  "el-nido": "Palawan",
  "puerto-princesa": "Palawan",
};

const refresh = process.argv.includes("--refresh");
const geocode = process.argv.includes("--geocode");

function writeJson(file: string, value: unknown): number {
  mkdirSync(path.dirname(file), { recursive: true });
  const body = JSON.stringify(value);
  writeFileSync(file, body);
  return Buffer.byteLength(body);
}

function kb(bytes: number): string {
  return `${(bytes / 1024).toFixed(1)} KB`;
}

async function main() {
  const started = Date.now();
  console.log("Atlas ETL");

  // Hand-maintained overrides win over any fuzzy match.
  const aliasOverrides: Record<string, string> = existsSync(IN.aliases)
    ? JSON.parse(readFileSync(IN.aliases, "utf8"))
    : {};
  const countryOverrides: Record<string, string> = existsSync(IN.placeCountries)
    ? JSON.parse(readFileSync(IN.placeCountries, "utf8"))
    : {};

  // --- 1. master catalogue ------------------------------------------------
  const geo = parseMaster(IN.master, countryOverrides);
  console.log(
    `  master      ${geo.regions.length} regions, ${geo.countries.length} countries, ` +
      `${geo.subregions.length} subregions, ${geo.states.length} states, ` +
      `${geo.places.length} places, ${geo.packages.length} packages`,
  );
  if (geo.overriddenPlaces.length) {
    console.log(`              ${geo.overriddenPlaces.length} place(s) re-assigned by content/place-countries.json`);
  }
  if (geo.ambiguousPlaces.length) {
    console.log(`              ${geo.ambiguousPlaces.length} place(s) with an ambiguous country — see the review workbook`);
  }

  // Cities the agency supports inside countries the master models as one place.
  const supplement = buildSupplement(IN.europeCities, geo.places, geo.countries, aliasOverrides);
  geo.places.push(...supplement.newPlaces);
  for (const p of supplement.newPlaces) geo.placeByName.set(normalise(p.name), p);
  console.log(`  cities      ${supplement.newPlaces.length} new Europe place(s), ${supplement.cities.length - supplement.newPlaces.length} existing supplemented`);

  // Indian places the master names only inside a package carry no state; content/place-states.json supplies it, so
  // browsing by state and the hill-country rules (day trips) see them.
  const placeStates = JSON.parse(readFileSync("content/place-states.json", "utf8")) as Record<string, string>;
  for (const [placeId, stateName] of Object.entries(placeStates)) {
    if (placeId.startsWith("_")) continue;
    const place = geo.places.find((p) => p.id === placeId);
    const state = geo.states.find((st) => st.name === stateName && (!place || st.countryId === place.countryId));
    if (!place || !state) throw new Error(`content/place-states.json: unknown ${!place ? `place "${placeId}"` : `state "${stateName}"`}`);
    if (!place.stateId) place.stateId = state.id;
  }
  const stateless = geo.places.filter((p) => !p.stateId && geo.states.some((st) => st.countryId === p.countryId));
  if (stateless.length) console.warn(`  ! ${stateless.length} place(s) in a country with states but no state: ${stateless.map((p) => p.id).join(", ")} (add to content/place-states.json)`);

  // --- 2. pricing workbook ------------------------------------------------
  const pricing = parsePricing(IN.pricing, geo.places, aliasOverrides);
  // Hand-entered rates fill a code the workbook does not price; they never override it.
  {
    const have = new Set(pricing.activityRates.map((r) => r.code));
    let added = 0;
    for (const r of manualActivityRates.rates) {
      if (have.has(r.code)) continue;
      pricing.activityRates.push({ placeId: r.placeId, code: r.code, unit: r.unit, inr: r.inr, baseline: null, baselineCurrency: null, source: "manual" });
      added++;
    }
    if (added) console.log(`  pricing     ${added} hand-entered activity rate(s) from content/activity-rates.json`);
  }
  console.log(
    `  pricing     ${pricing.hotelRates.length} hotel, ${pricing.transferRates.length} transfer, ` +
      `${pricing.mealRates.length} meal, ${pricing.activityRates.length} activity rates ` +
      `across ${pricing.pricedPlaceIds.size} places`,
  );

  // --- 3. destination content --------------------------------------------
  const content = parseDestinations([IN.destinations, IN.researchedDestinations], geo.places, aliasOverrides);
  console.log(`  content     ${content.byPlaceId.size} destination files matched`);
  const suppContent = supplement.applyContent(content.byPlaceId);
  const suppRates = supplement.applyPricing(pricing);
  console.log(`  cities+     ${suppContent} destination(s) and ${suppRates} activity rate set(s) authored`);
  const unmatchedSupplements = applySupplements(content.byPlaceId, content.supplements);
  console.log(
    `  supplements ${content.supplements.length - unmatchedSupplements.length} researched outing set(s) applied` +
      (unmatchedSupplements.length ? `; no content to add to for ${unmatchedSupplements.join(", ")}` : ""),
  );
  // One meaning for the monthly price score before anything reads it: a level, higher is dearer.
  {
    const rows = ["placeId,orientation,basis"];
    const tally: Record<string, number> = {};
    for (const [placeId, c] of content.byPlaceId) {
      if (!c.months.length) continue;
      const { orientation, basis } = priceOrientation(placeId, c.months);
      c.months = asPriceLevel(c.months, orientation);
      rows.push(`${placeId},${orientation},${basis}`);
      tally[`${orientation} (${basis})`] = (tally[`${orientation} (${basis})`] ?? 0) + 1;
    }
    writeFileSync(path.join("data", "atlas", "month-price-orientation.csv"), rows.sort().join("\n") + "\n");
    console.log(`  months      price score read as: ${Object.entries(tally).map(([k, v]) => `${v} ${k}`).join(", ")}`);
  }
  const floored = addFloorContent(content.byPlaceId, geo.places, new Set(pricing.activityRates.map((r) => r.placeId)));
  console.log(
    `  floor       ${floored.length} place(s) with no file, rates or tours planned with a generic guided tour` +
      (floored.length ? `: ${floored.join(", ")} (write a destination file: npm run destination-gaps)` : ""),
  );

  // --- 4. transport network -----------------------------------------------
  const transport = parseTransport(IN.transport, geo, aliasOverrides);
  console.log(`  transport   ${transport.routes.length} routes`);

  // --- 5. fill the gaps ----------------------------------------------------
  const costLevels = new Map<string, string | null>();
  for (const [placeId, c] of content.byPlaceId) costLevels.set(placeId, c.destination.overallCostLevel);

  // Airport coordinates turn each place's IATA code into a point on the globe,
  // which is what lets airfare be derived from real distance.
  const airports = parseAirports(await fetchAirports(refresh));
  const airportsByPlace = new Map<string, string[]>();
  for (const [placeId, c] of content.byPlaceId) {
    const codes = c.destination.primaryAirports.filter((code) => airports.has(code));
    if (codes.length) airportsByPlace.set(placeId, codes);
  }
  console.log(
    `  airports    ${airports.size} served airports vendored; ` +
      `${airportsByPlace.size}/${geo.places.length} places resolved to one`,
  );

  // A coordinate per place is what lets the router reason about how *long* a
  // leg takes, not just what it costs.
  const placeCoords = await resolvePlaceCoords(
    geo.places, geo.countries, airportsByPlace, airports, geocode,
  );
  supplement.applyCoords(placeCoords.points);
  const bySource = (s: string) => [...placeCoords.source.values()].filter((v) => v === s).length;
  console.log(
    `  coords      ${placeCoords.points.size}/${geo.places.length} places located ` +
      `(${bySource("marker")} marker, ${bySource("airport")} airport, ${bySource("geocode")} geocoded)` +
      (placeCoords.pendingGeocode
        ? `; ${placeCoords.pendingGeocode} awaiting a --geocode pass`
        : ""),
  );

  // The airport each place is actually reached through. Flight legs land
  // there, so the road/rail link from that airport to the place is a real part
  // of the journey (Interlaken's airport is Zurich, 130 km away).
  const placeAirports: CoreBundle["placeAirports"] = {};
  const NEAREST_AIRPORT_MAX_KM = 250;
  // The workbook names a serving airport for most places, and a number of those
  // are simply wrong: Danang was listed against Hanoi's Noi Bai (628 km away,
  // so a Hanoi -> Danang flight grew a 17,701 "airport link" that no traveller
  // would ever take), Phuket and Krabi against Bangkok, Penang against Kuala
  // Lumpur. A listed airport is trusted only while it is plausibly *serving*
  // the place; beyond this distance, a clearly nearer airport takes over.
  // Interlaken -> Zurich (130 km), Sapa -> Hanoi (238 km) and Petra -> Amman
  // (190 km) are real-world cases this must keep, so the bar is set above them
  // and the replacement must be in the same country as the one it replaces
  // (unless the listing is absurd: Himachal villages were listed against Juba).
  // Country-level pseudo-places ("France", "Spain") sit at a centroid, not a
  // town, so their listed hub is always right and is never second-guessed.
  const PRIMARY_AIRPORT_TRUST_KM = 300;
  const ABSURD_AIRPORT_KM = 1000;
  const COUNTRY_LEVEL_PLACES = new Set(["norway", "sweden", "finland", "denmark"]);
  const countryNameById = new Map(geo.countries.map((c) => [c.id, c.name.trim().toLowerCase()]));
  for (const place of geo.places) {
    const primary = airportsByPlace.get(place.id)?.[0];
    const own = primary ? airports.get(primary) : undefined;
    const point = placeCoords.points.get(place.id);
    const ownKm = own && point ? haversineKm(point, own) : 0;
    // "Norway" is filed under the Scandinavia country, so the name match alone misses it.
    const countryLevel =
      countryNameById.get(place.countryId) === place.name.trim().toLowerCase() || COUNTRY_LEVEL_PLACES.has(place.id);
    if (own && !(point && !countryLevel && ownKm > PRIMARY_AIRPORT_TRUST_KM)) {
      placeAirports[place.id] = { iata: own.iata, name: own.name, lat: own.lat, lon: own.lon, source: "primary" };
      continue;
    }
    if (!point) continue;
    let best: { a: ReturnType<typeof airports.get>; km: number } | null = null;
    for (const a of airports.values()) {
      if (a.size === "small") continue;
      const km = haversineKm(point, a);
      if (km > NEAREST_AIRPORT_MAX_KM || (best && km >= best.km)) continue;
      // Keep a replacement inside the listed airport's own country, unless that
      // listing is nonsense to begin with.
      if (own && a.country !== own.country && ownKm <= ABSURD_AIRPORT_KM) continue;
      best = { a, km };
    }
    // The listed airport was too far and nothing real is nearer: keep it
    // rather than leave the place with no airport at all.
    if (own && (!best || best.km >= ownKm)) {
      placeAirports[place.id] = { iata: own.iata, name: own.name, lat: own.lat, lon: own.lon, source: "primary" };
      continue;
    }
    if (best?.a) {
      placeAirports[place.id] = {
        iata: best.a.iata, name: best.a.name, lat: best.a.lat, lon: best.a.lon, source: "nearest",
      };
    }
  }
  console.log(`  airports    ${Object.keys(placeAirports).length}/${geo.places.length} places have a serving airport`);

  // The source data prices most legs but times almost none of them, which
  // made every mode look the same length and handed 84% of routes to a bus.
  const placeCountry = new Map(geo.places.map((p) => [p.id, p.countryId]));
  const countryRegion = new Map(geo.countries.map((c) => [c.id, c.regionId]));
  const hillStates = new Set<string>(transportPatch.hillStates);
  const hillPlaces = new Set(geo.places.filter((p) => p.stateId && hillStates.has(p.stateId)).map((p) => p.id));
  const derivedTransport = deriveTransport(
    transport.routes, placeCoords.points, placeCountry, countryRegion, hillPlaces,
  );
  transport.routes = derivedTransport.routes;
  console.log(
    `  transport+  ${derivedTransport.stats.distancesResolved} legs measured; ` +
      `${derivedTransport.stats.durationsDerived} duration(s) and ` +
      `${derivedTransport.stats.faresDerived} fare(s) derived from distance` +
      (derivedTransport.stats.durationsStillMissing
        ? `; ${derivedTransport.stats.durationsStillMissing} still untimed`
        : ""),
  );

  const gaps = estimatePlaceRates({
    places: geo.places,
    countries: geo.countries,
    hotelRates: pricing.hotelRates,
    transferRates: pricing.transferRates,
    mealRates: pricing.mealRates,
    costLevels,
  });
  console.log(
    `  estimated   ${gaps.hotelRates.length} hotel, ${gaps.transferRates.length} transfer, ` +
      `${gaps.mealRates.length} meal rates for unpriced places ` +
      `(${gaps.unresolved.length} still unresolved)`,
  );

  const flights = deriveFlightBands(
    geo.countries, geo.regions, geo.places, airportsByPlace, airports,
  );
  const distanceDerived = flights.workings.filter((w) => w.method === "distance").length;
  console.log(
    `  flights     ${flights.bands.length} bands; ${distanceDerived}/${flights.workings.length} ` +
      `routes priced from real distance, the rest from a regional fallback`,
  );

  // Live fares upgrade the derived bands where credentials are configured.
  const liveMonth = new Date(Date.now() + 60 * 86_400_000).toISOString().slice(0, 7);
  const livePairs = flights.workings
    .filter((w) => w.method === "distance" && w.fromCity === "DEL" && w.airport)
    .map((w) => ({ origin: "DEL", destination: w.airport!.slice(0, 3), month: liveMonth }));
  const liveFlights = await fetchLiveFlights(
    livePairs, process.env.TRAVELPAYOUTS_TOKEN, console.log,
  );
  for (const sample of liveFlights) {
    for (const band of flights.bands) {
      if (band.originCity !== sample.origin || band.carrier !== sample.carrier) continue;
      const dest = flights.workings.find(
        (w) => w.country === geo.countries.find((c) => c.id === band.destCountryId)?.name,
      );
      if (!dest?.airport?.startsWith(sample.destination)) continue;
      const factor = band.cabin === "Economy" ? 1 : band.cabin === "Premium Economy" ? 1.7 : 3.2;
      band.priceLow = Math.round(sample.inr * factor * 0.9);
      band.priceHigh = Math.round(sample.inr * factor * 1.3);
      band.source = "live";
    }
  }

  const cover = estimateInsuranceAndTax(geo.regions, geo.places, geo.countries);

  const visaCsv = await fetchVisaMatrix(refresh);
  const visaRules = buildVisaRules(visaCsv, geo.countries);
  console.log(
    `  visa        ${visaRules.length} rules across ${SUPPORTED_NATIONALITIES.length} nationalities`,
  );

  // --- 6. merge and flag ---------------------------------------------------
  const hotelRates = [...pricing.hotelRates, ...gaps.hotelRates];
  const transferRates = [...pricing.transferRates, ...gaps.transferRates];
  const mealRates = [...pricing.mealRates, ...gaps.mealRates];

  const ratedPlaces = new Set(hotelRates.map((r) => r.placeId));
  const located: Place[] = geo.places.map((p) => {
    const point = placeCoords.points.get(p.id);
    return {
      ...p,
      // Ids and slugs stay as they were (saved trips and links hold them); only the name a traveller sees changes.
      name: HUB_NAMES[p.id] ?? p.name,
      hasRates: ratedPlaces.has(p.id),
      hasContent: content.byPlaceId.has(p.id),
      // Carried into the bundle so the engine can measure any pair of places,
      // not just the ~1.4% that share an authored route.
      lat: point?.lat ?? null,
      lon: point?.lon ?? null,
      island: supplement.islandOf.get(p.id) ?? ASIA_ISLANDS[p.id] ?? null,
      parentPlaceId: supplement.parentOf.get(p.id) ?? null,
    };
  });

  // --- 6b. attractions are not places ----------------------------------------
  // The master lists some attractions as a country's places (Singapore's six "places" are Universal Studios,
  // Gardens by the Bay, Night Safari...). They are kept out of `places` altogether, so nothing can offer one as
  // somewhere to stay, and become sights of the place they are visited from. Packages stay at the hub instead.
  const sightIds = new Set(excursionPlaceIds());
  const places = located.filter((p) => !sightIds.has(p.id));
  const placeIds = new Set(places.map((p) => p.id));
  const sights: Sight[] = located
    .filter((p) => sightIds.has(p.id))
    .map((p) => {
      const hub = excursionOf(p.id)!.hub;
      if (!placeIds.has(hub)) throw new Error(`Sight ${p.name} names hub "${hub}", which is not a place`);
      return { id: p.id, name: p.name, slug: p.slug, countryId: p.countryId, hubPlaceId: hub, lat: p.lat, lon: p.lon };
    });
  for (const id of sightIds)
    if (!located.some((p) => p.id === id)) console.warn(`  sights      ${id} is listed as an excursion but is not in the catalogue`);
  const hubOfSight = new Map(sights.map((s) => [s.id, s.hubPlaceId]));
  const packages = geo.packages.map((pkg) => ({
    ...pkg,
    placeIds: [...new Set(pkg.placeIds.map((id) => hubOfSight.get(id) ?? id))],
    sightIds: pkg.placeIds.filter((id) => hubOfSight.has(id)),
  }));
  console.log(`  sights      ${sights.length} attractions kept out of places, planned from ${new Set(hubOfSight.values()).size} hubs`);

  // --- 7. per-place summaries used by the allocator ------------------------
  const activityRatesByPlace = new Map<string, typeof pricing.activityRates>();
  // An activity code is `<IATA>_A_<ATTRACTION>`. The workbook's Ha Long Bay tab is a
  // copy of Danang's (DAD_A_BANA_HILLS, DAD_A_MARBLE_MOUNTAINS ...), which charged a
  // cruise for Da Nang's cable car. A code whose prefix is *another* place's airport
  // and not this place's own is a copy, so it is dropped rather than priced.
  const airportOf = new Map(Object.entries(placeAirports).map(([id, a]) => [id, a.iata]));
  const placesWithCode = new Map<string, string[]>();
  for (const r of pricing.activityRates) {
    const list = placesWithCode.get(r.code);
    if (list) list.push(r.placeId);
    else placesWithCode.set(r.code, [r.placeId]);
  }
  let foreignRates = 0;
  for (const r of pricing.activityRates) {
    const prefix = r.code.split("_A_")[0]?.toUpperCase() ?? "";
    const sharers = placesWithCode.get(r.code) ?? [];
    // Only a real copy: the identical code sits under two places, and the *other* one is the airport's own.
    if (
      /^[A-Z]{3}$/.test(prefix) &&
      sharers.length > 1 &&
      airportOf.get(r.placeId) !== prefix &&
      sharers.some((id) => id !== r.placeId && airportOf.get(id) === prefix)
    ) {
      foreignRates++;
      continue;
    }
    const list = activityRatesByPlace.get(r.placeId);
    if (list) list.push(r);
    else activityRatesByPlace.set(r.placeId, [r]);
  }

  if (foreignRates) console.log(`  activity    ${foreignRates} rate(s) dropped: their code names another place's airport`);

  const placeSummaries: CoreBundle["placeSummaries"] = places.map((p) => {
    const c = content.byPlaceId.get(p.id);
    const styleScores: Record<string, number> = {};
    for (const s of c?.suitability ?? []) styleScores[normalise(s.category)] = s.score;
    const monthPrice: Record<string, number> = {};
    const monthWeather: Record<string, number> = {};
    const monthOverall: Record<string, number> = {};
    for (const m of c?.months ?? []) {
      if (m.price != null) monthPrice[String(m.month)] = m.price;
      if (m.weather != null) monthWeather[String(m.month)] = m.weather;
      if (m.overall != null) monthOverall[String(m.month)] = m.overall;
    }
    const clusterCount = c?.clusters.length ?? 0;
    const activityCount = activityRatesByPlace.get(p.id)?.length ?? 0;
    // Roughly half the catalogue has no destination write-up with its own
    // minimum/ideal/maximum nights — fall back to a content-driven estimate
    // rather than leaving the field null, so the nights slider always has a
    // sane bound to show.
    const fallback = defaultNightsFor(clusterCount, activityCount);
    return {
      placeId: p.id,
      minNights: c?.destination.minNights ?? fallback.minNights,
      idealNights: c?.destination.idealNights ?? fallback.idealNights,
      maxNights: c?.destination.maxNights ?? fallback.maxNights,
      clusterCount,
      activityCount,
      styleScores,
      monthPrice,
      monthWeather,
      monthOverall,
    };
  });

  const countryCompatibility = buildCountryCompatibility(geo.countries, transport.routes, geo.packages);
  console.log(
    `  compat      ${Object.keys(countryCompatibility).length} countries with at least one combinable partner`,
  );

  // --- 8. emit bundles -----------------------------------------------------
  rmSync(OUT.destinations, { recursive: true, force: true });

  const core: CoreBundle = {
    version: "1.0",
    generatedAt: new Date().toISOString(),
    regions: geo.regions,
    countries: geo.countries,
    subregions: geo.subregions,
    states: geo.states,
    places,
    sights,
    packages,
    hotelRates,
    transferRates,
    mealRates,
    markupRules: pricing.markupRules,
    flightBands: flights.bands,
    insuranceRates: cover.insurance,
    cityTaxes: cover.cityTax,
    departureCities: DEPARTURE_CITIES.map((c) => {
      const airport = airports.get(c.iata);
      return {
        code: c.iata,
        label: c.label,
        lat: airport?.lat ?? null,
        lon: airport?.lon ?? null,
      };
    }),
    countryCompatibility,
    placeAirports,
    placeSummaries,
  };
  CoreBundle.parse(core);

  const coreBytes = writeJson(path.join(OUT.data, "core.json"), core);
  const routeBytes = writeJson(path.join(OUT.data, "routes.json"), { routes: transport.routes });
  const visaBytes = writeJson(path.join(OUT.data, "visa.json"), { rules: visaRules });

  const destinationBundles: DestinationBundle[] = [];
  let destBytes = 0;
  let guidanceBytes = 0;
  let guidanceRows = 0;
  /** Every guidance block, for the SQL mirror — which is the complete model. */
  const everyGuidanceRow: DestinationGuidance[] = [];
  rmSync(OUT.guidance, { recursive: true, force: true });

  /** Median paid activity rate per country, for places whose own rate card is all zeros. */
const typicalPaidRate = new Map<string, number>();
{
  const byCountry = new Map<string, number[]>();
  for (const place of places) {
    for (const r of activityRatesByPlace.get(place.id) ?? []) {
      if (r.inr > 0) byCountry.set(place.countryId, [...(byCountry.get(place.countryId) ?? []), r.inr]);
    }
  }
  for (const [country, values] of byCountry) {
    values.sort((a, b) => a - b);
    typicalPaidRate.set(country, Math.round(values[values.length >> 1]));
  }
}
/** The same median by region, and across everything, for a country with no paid rates of its own. */
const regionOfCountry = new Map(geo.countries.map((c) => [c.id, c.regionId]));
const typicalByRegion = new Map<string, number>();
let typicalAnywhere = 0;
{
  const median = (v: number[]) => Math.round([...v].sort((a, b) => a - b)[v.length >> 1]);
  const byRegion = new Map<string, number[]>();
  const all: number[] = [];
  for (const place of places) {
    for (const r of activityRatesByPlace.get(place.id) ?? []) {
      if (r.inr <= 0) continue;
      const region = regionOfCountry.get(place.countryId) ?? "";
      byRegion.set(region, [...(byRegion.get(region) ?? []), r.inr]);
      all.push(r.inr);
    }
  }
  for (const [region, values] of byRegion) typicalByRegion.set(region, median(values));
  typicalAnywhere = all.length ? median(all) : 0;
}
const estimatedOutingPlaces: string[] = [];

/**
 * A place with priced activities but no authored day-plan content would
 * otherwise quote no sightseeing at all (Kandy, Muscat, the Nile, Nuwara Eliya
 * and a dozen more). Each priced activity becomes its own cluster, named as the
 * rate card names it so it prices exactly. The authored clusters win wherever
 * they exist; this is only the floor under them.
 */
function clustersFromActivities(placeId: string, activities: { name: string }[]): Cluster[] {
  return activities
    .filter((a) => a.name?.trim())
    .map((a) => ({
      id: `${placeId}:cluster:${a.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}`,
      placeId,
      name: a.name.trim(),
      attractions: a.name.split(/\s*\+\s*/).map((x) => x.trim()).filter(Boolean),
      recommendedDuration: "Half day",
      durationHours: 4,
      walkingIntensity: null,
    }));
}

for (const place of places) {
    const c = content.byPlaceId.get(place.id);
    let rates = activityRatesByPlace.get(place.id) ?? [];
    if (!c && !rates.length) continue;
    if (rates.length && rates.every((r) => r.inr <= 0)) {
      // An entire rate card of zeros (Hong Kong, most of the Philippines) is a
      // missing price list, not free sightseeing. Price each activity at its
      // country's typical paid attraction, marked as estimated.
      const typical = typicalPaidRate.get(place.countryId);
      if (typical) rates = rates.map((r) => ({ ...r, inr: typical, source: "estimated" as const }));
    }

    // Activity identity comes from the workbook where it exists (it carries the
    // priced codes) and falls back to section 15 of the destination file.
    const activities = rates.some((r) => r.source !== "manual")
      ? pricing.activities.filter((a) => a.placeId === place.id)
      : (c?.activities ?? []);

    if (!rates.length && c?.clusters?.length && !hasDmcTours(place.id)) {
      // A destination file with no price list (London, Mumbai, Kaziranga) used to quote every outing at zero:
      // a Kaziranga jeep safari for free. Until real rates arrive, each of its outings is charged the typical
      // paid attraction in its country (or its region, or anywhere), marked as estimated so the quote says so.
      // A researched or agency file can carry its own per-outing cost (price_per_person_inr in section 27); that
      // beats the country median, but it is still not a supplier rate, so it stays marked as estimated.
      const typical = typicalPaidRate.get(place.countryId) ?? typicalByRegion.get(regionOfCountry.get(place.countryId) ?? "") ?? typicalAnywhere;
      const prefix = place.slug.toUpperCase().replace(/[^A-Z0-9]+/g, "_");
      rates = c.clusters.map((cl) => ({
        placeId: place.id,
        code: `${prefix}_A_${cl.name.toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_|_$/g, "")}`,
        unit: "per person",
        inr: c.clusterPrices?.[cl.id] ?? typical,
        baseline: null,
        baselineCurrency: null,
        source: "estimated" as const,
      }));
      if (!c.clusters.some((cl) => c.clusterPrices?.[cl.id])) estimatedOutingPlaces.push(place.name);
    } else if (c && rates.length && Object.keys(c.clusterPrices ?? {}).length) {
      // Researched outings added to a place that has a rate card (a supplement): the card prices its own
      // outings, the researched figure prices the rest. Each gets a rate row named after its outing so it joins.
      const prefix = place.slug.toUpperCase().replace(/[^A-Z0-9]+/g, "_");
      const have = new Set(rates.map((r) => r.code));
      for (const cl of c.clusters) {
        const inr = c.clusterPrices[cl.id];
        const code = `${prefix}_A_${cl.name.toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_|_$/g, "")}`;
        if (inr && !have.has(code)) rates = [...rates, { placeId: place.id, code, unit: "per person", inr, baseline: null, baselineCurrency: null, source: "estimated" as const }];
      }
    }

    // Guidance is the bulkiest thing these files carry — ~48KB per place once
    // all 21 previously-skipped sections are captured, which would triple the
    // lazily-loaded destination bundle. So it ships in two tiers: the blocks
    // the engine actually reasons about travel with the bundle, and the
    // complete, lossless set in its own file for the destination page and the
    // agent to draw on.
    const allGuidance = c?.guidance ?? [];
    const forEngine = allGuidance.filter(
      (g) => g.audience != null || ENGINE_GUIDANCE_SECTIONS.has(g.section),
    );
    if (allGuidance.length) {
      guidanceRows += allGuidance.length;
        everyGuidanceRow.push(...allGuidance);
        guidanceBytes += writeJson(path.join(OUT.guidance, `${place.slug}.json`), {
          placeId: place.id,
          guidance: allGuidance,
        });
      }

    const bundle: DestinationBundle = {
      place,
      destination: c?.destination ?? null,
      suitability: c?.suitability ?? [],
      tags: c?.tags ?? [],
      months: c?.months ?? [],
      areas: c?.areas ?? [],
      attractions: c?.attractions ?? [],
      activities,
      activityRates: rates,
      purposeActivities: c?.purposeActivities ?? [],
      clusters: c?.clusters?.length ? c.clusters : clustersFromActivities(place.id, activities),
      guidance: forEngine,
      decisionRules: c?.decisionRules ?? [],
    };
    destinationBundles.push(bundle);
    destBytes += writeJson(path.join(OUT.destinations, `${place.slug}.json`), bundle);
  }

  console.log(
    `  bundles     core ${kb(coreBytes)}, routes ${kb(routeBytes)}, visa ${kb(visaBytes)}, ` +
      `${destinationBundles.length} destinations ${kb(destBytes)}`,
  );
  console.log(
    `  outings     ${estimatedOutingPlaces.length} place(s) with a destination file but no price list, outings estimated` +
      (estimatedOutingPlaces.length ? `: ${estimatedOutingPlaces.join(", ")}` : ""),
  );
  console.log(
    `  guidance    ${guidanceRows} blocks from the 21 previously-unread sections ` +
      `(${kb(guidanceBytes)}, lazily loaded)`,
  );

  // --- 9. SQLite mirror ----------------------------------------------------
  mkdirSync(OUT.sql, { recursive: true });
  writeFileSync(path.join(OUT.sql, "schema.sql"), emitSchemaSql());
  const seed = emitSeedSql(core, destinationBundles, transport.routes, visaRules, everyGuidanceRow);
  writeFileSync(path.join(OUT.sql, "seed.sql"), seed);
  console.log(`  sql         schema.sql + seed.sql (${kb(Buffer.byteLength(seed))})`);


  // --- 10. review workbook -------------------------------------------------
  // Two sections: what we filled in ourselves, and what only the agency can
  // supply. Every "missing" row names the exact file and section to update.
  const estimates: Estimate[] = [...gaps.estimates, ...cover.estimates];
  const countryName = new Map(geo.countries.map((c) => [c.id, c.name]));
  const stateName = new Map(geo.states.map((s) => [s.id, s.name]));
  const regionName = new Map(geo.regions.map((r) => [r.id, r.name]));
  const regionOfPlace = (placeId: string) => {
    const countryId = places.find((p) => p.id === placeId)?.countryId;
    const country = geo.countries.find((c) => c.id === countryId);
    return country ? (regionName.get(country.regionId) ?? "") : "";
  };

  // Minimum land cost per person, used to show how far each published package
  // price is from what its own components imply.
  const landCost = new Map<string, number>();
  const rate = <T extends { placeId: string }>(rows: T[], placeId: string) =>
    rows.filter((r) => r.placeId === placeId);
  for (const pkg of geo.packages) {
    const nights = pkg.nights || 1;
    const per = nights / Math.max(1, pkg.placeIds.length);
    let total = 0;
    for (const placeId of pkg.placeIds) {
      const hotel = rate(hotelRates, placeId).find((h) => h.star === "3 Star" && h.zone === "Outskirts");
      if (hotel) total += (hotel.inr * per) / 2; // twin share
      const sightseeing = rate(transferRates, placeId).find((t) => t.service === "Hotel→Sightseeing");
      if (sightseeing) total += (sightseeing.inr * per) / 2;
      for (const a of activityRatesByPlace.get(placeId) ?? []) total += a.inr;
    }
    const first = pkg.placeIds[0];
    const arrive = rate(transferRates, first).find((t) => t.service === "Airport→Hotel");
    const depart = rate(transferRates, first).find((t) => t.service === "Hotel→Airport");
    total += ((arrive?.inr ?? 0) + (depart?.inr ?? 0)) / 2;
    landCost.set(pkg.id, total);
  }

  const markupChain = (() => {
    const get = (rule: string) => pricing.markupRules.find((m) => m.rule === rule)?.value ?? 0;
    const contingency = 0.03;
    return (
      (1 + contingency) *
      (1 + get("Base Agent Markup")) *
      (1 + get("Sales / VAT")) *
      (1 + get("Payment Gateway Fee") + get("FX / Currency Buffer"))
    );
  })();

  const reconciliation = reconcilePackagePrices(
    geo.packages, landCost, markupChain, flights.bands,
  );

  const missingRateSheet = places.filter((p) => !pricing.pricedPlaceIds.has(p.id));
  const missingContent = places.filter((p) => !content.byPlaceId.has(p.id));
  const noClusters = places.filter((p) => !(content.byPlaceId.get(p.id)?.clusters.length));
  const noActivities = places.filter((p) => !(activityRatesByPlace.get(p.id)?.length));
  const overPriced = reconciliation.filter((r) => r.headroom < 0);
  const liveCount = flights.bands.filter((b) => b.source === "live").length;

  const inconsistencies: [string, string, string][] = [
    ["Published price below component cost",
      `${overPriced.length} of ${reconciliation.length} packages`,
      "Priced from its own rate card at 3-star/breakfast-only/twin-share, the land cost plus markup already exceeds the published land-only 'from' price (airfare is quoted on top and is not part of this comparison). See Package Reconciliation. Either the published prices or the rate card needs revising."],
    ["Country repeats its package's place list",
      "All multi-country packages",
      "France, Switzerland, Luxembourg and Belgium each list all four as their places. We resolve ownership by name match, but the source would be cleaner if each country listed only its own cities."],
    ["Country appears in two regions", "Nepal (South Asia and East Asia)",
      "Deduplicated to a single country row owned by South Asia; the Kailash package references it across regions."],
    ["Pseudo-country still present", "Scandinivia",
      "Holds Denmark, Norway, Sweden, Finland and Iceland as places rather than being five countries. Flagged isCluster."],
    ["Country listed but no city breakdown",
      `${geo.countries.filter((c) => places.filter((p) => p.countryId === c.id).length <= 1).length} countries`,
      "France, Germany, Spain and others have no cities of their own, so the whole country is treated as one place and cannot be day-planned at city level."],
    ["Spelling drift from standard names",
      "Hungery, Linchestine, Czech, Scandinivia, Edinburg, Phillipines, Kyrgisthan, Nathrang, Seol",
      "Handled by content/place-aliases.json for joins, but display names should be corrected at source."],
    ["State without a subregion", stateName.get(geo.states.find((s) => !s.subregionId)?.id ?? "") ?? "none",
      "Every other Indian state is tagged North/South/West. This one has no subregion, so it sorts outside the hierarchy."],
    ["No East India subregion", "India has North, South and West only",
      "West Bengal, Odisha, Sikkim and Jharkhand are filed under North India or nothing."],
    ["Places named only inside a package", "Nile, Byzantium",
      "They appear in a package's places but in no country's list, so their country is inherited from the package."],
    ["Cross-border route filed under one country",
      `${geo.ambiguousPlaces.length} place(s) still ambiguous, ${geo.overriddenPlaces.length} corrected`,
      "A package spanning countries lists its whole route under each member country, so a place can end up owned by the country the traveller merely started in. This mis-prices visas and border transport. Corrections live in content/place-countries.json — see the Place Ownership sheet."],
  ];

  /**
   * Section 2. Each row names the file and the section within it, so a gap can
   * be closed without having to work out where the data belongs.
   */
  const missingData: (string | number)[][] = [
    ["Flight fares",
      liveCount ? "Partly live" : "Estimated from distance",
      "input_files/Pricing_Rules.xlsx",
      "New sheet: Flight_Rules (its INDEX1 lists it, but the sheet is absent)",
      `${flights.bands.length} bands across ${geo.countries.length} countries x ${DEPARTURE_CITIES.length} departure cities`,
      "Columns: Origin IATA, Destination country, Carrier (LCC/FSC), Cabin, Trip type, Low INR, High INR",
      liveCount
        ? `${liveCount} band(s) are live from Travelpayouts; the rest are derived from great-circle distance. Your contracted fares would replace both.`
        : "Currently derived from great-circle distance between each Indian metro and the destination airport. Set TRAVELPAYOUTS_TOKEN to pull live fares, or supply contracted fares.",
    ],
    ["Visa fees",
      "Estimated (requirement is real)",
      "input_files/Pricing_Rules.xlsx",
      "New sheet: Other_Costs",
      `${geo.countries.filter((c) => c.iso3).length} countries x ${SUPPORTED_NATIONALITIES.length} nationalities`,
      "Columns: Nationality ISO3, Destination country, Government fee INR, Your handling fee INR, Processing days",
      "The requirement (visa-free / e-visa / on-arrival / required) is auto-updated from an open dataset and is correct. Only the fee is invented — no free source publishes it.",
    ],
    ["Travel insurance rates", "Estimated",
      "input_files/Pricing_Rules.xlsx", "New sheet: Other_Costs",
      `${geo.regions.length} regions, or one row per policy band`,
      "Columns: Zone, Per person per day INR, Cover level, Insurer",
      "Currently a typical retail day rate per region. Your insurer's actual card is required.",
    ],
    ["City / tourism tax", "Estimated",
      "input_files/Pricing_Rules.xlsx", "New sheet: Other_Costs",
      "Per destination, per person per night",
      "Columns: Destination, Per person per night INR, Applies to star categories",
      "Currently a regional average. These are statutory and vary by city and hotel class.",
    ],
    ["Guide day rates", "Not priced separately",
      "input_files/Pricing_Rules.xlsx", "Destination sheets, Transport block",
      "Per destination, per language",
      "Add rows: Category=Transport, Parameter=Guide Full Day / Guide Half Day",
      "Guide cost is currently folded into activity rates, so it cannot be shown or removed as its own line.",
    ],
    ["Hotel modifiers", "Policy defaults",
      "input_files/Pricing_Rules.xlsx", "New sheet: Hotel_Modifiers",
      "Single supplement, extra bed, child sharing, upgrades",
      "Columns: Modifier, Applies to star category, Percent or flat INR",
      "Currently defaults in content/quote-policy.json (extra bed = 35% of room). Your contracted modifiers should replace them.",
    ],
    ["Contracted hotel, transfer and meal rates", "Estimated from peers",
      "input_files/Pricing_Rules.xlsx", `One new destination sheet per place (${missingRateSheet.length} needed)`,
      `${missingRateSheet.length} places`,
      "Copy an existing destination sheet's layout: Hotel / Transport / Meals blocks, then the Activities block",
      "See the 'Our Estimates' sheet for every inferred value and what it was inferred from.",
    ],
    ["Attraction entry tickets", "Missing",
      "input_files/Pricing_Rules.xlsx", "Destination sheets, Activities block",
      `${noActivities.length} places have no priced activity`,
      "Rows: Category=Activities, Activities_ID={DEST}_A_{AREA}, Unit, Baseline, Local Currency INR",
      "No free API publishes entry-ticket prices; we checked Wikidata (23 priced items in all of India) and OpenStreetMap (effectively unpopulated). These must be curated.",
    ],
    ["Destination knowledge files", "Missing",
      "input_files/Destination Files markdown/", `One .md per place (${missingContent.length} needed)`,
      `${missingContent.length} places`,
      "Follow the existing 36-section template. Sections 6, 8, 14, 15, 16, 17 and 27 are the ones the engine reads.",
      "Without these a place gets a generic day plan: no attractions, no clusters, no suitability scores, no seasonality.",
    ],
    ["Missing Indian states", "Not in the catalogue",
      "input_files/travel_agency_dataset.json", "regions[] where region = 'India', countries[]",
      "Assam and Meghalaya",
      "Add a country node with subregion (e.g. 'East India') and its places",
      "You have destination files for Kaziranga, Shillong and Guwahati with nowhere to file them.",
    ],
    ["Places with data but no catalogue entry", "Orphaned",
      "input_files/travel_agency_dataset.json", "The relevant region's countries[].places[]",
      "Nabadwip, Wuhan, Romania, Tahiti",
      "Add the place to its country, or tell us the destination is discontinued",
      "Rates and/or destination files exist for these but the master does not list them, so they cannot be sold.",
    ],
    ["East India subregion", "Missing",
      "input_files/travel_agency_dataset.json", "regions[] where region = 'India', countries[].subregion",
      "West Bengal, Odisha, Sikkim, Jharkhand",
      "Set subregion = 'East India'",
      "Only North, South and West India exist, so eastern states are filed under North India or left unassigned.",
    ],
    ["City breakdown for whole-country destinations", "Coarse",
      "input_files/travel_agency_dataset.json", "regions[] > countries[].places[]",
      `${geo.countries.filter((c) => places.filter((p) => p.countryId === c.id).length <= 1).length} countries`,
      "Replace the single country-as-place with its actual cities",
      "France, Germany and Spain are each one 'place', so they cannot be day-planned or priced at city level.",
    ],
    ["Domestic Indian airfare", "Over-stated",
      "input_files/Pricing_Rules.xlsx", "New sheet: Flight_Rules, rows where destination is India",
      "27 Indian packages",
      "Columns: Origin IATA, Destination IATA, Carrier, Low INR, High INR",
      "Fares are derived per country, and India resolves to a single destination airport, so a Delhi-Jaipur trip is priced off a long domestic hop. Sector-level domestic fares would fix this.",
    ],
    ["Published package prices", "Contradictory",
      "input_files/travel_agency_dataset.json", "regions[] > packages[].price",
      `${overPriced.length} of ${reconciliation.length} packages`,
      "Confirm the published price, or the rate card behind it",
      "For these, land cost plus markup at 3-star/breakfast-only already exceeds the published land-only price (airfare is quoted on top and excluded from this comparison). See 'Package Reconciliation'.",
    ],
  ];

  const sheets: SheetSpec[] = [
    {
      name: "READ ME",
      header: ["Section", "Sheet", "What it holds"],
      rows: [
        ["", "READ ME", "This page"],
        ["1. OUR ESTIMATES", "Our Estimates", `${estimates.length} rates we inferred, each with its method and a blank column for your value`],
        ["1. OUR ESTIMATES", "Flight Fares (derived)", `${flights.bands.length} fare bands derived from real great-circle distance${liveCount ? `, ${liveCount} upgraded to live fares` : ""}`],
        ["1. OUR ESTIMATES", "Visa Requirements", "Auto-updated from an open dataset — the requirement is real, only the fee is estimated"],
        ["2. MISSING DATA", "Missing Data", `${missingData.length} categories, each naming the file and section to update`],
        ["2. MISSING DATA", "Missing Files", `${missingRateSheet.length} rate sheets and ${missingContent.length} destination files, listed per place`],
        ["2. MISSING DATA", "Inconsistencies", `${inconsistencies.length} contradictions between the sources`],
        ["2. MISSING DATA", "Package Reconciliation", "Published price vs what each package's own components cost"],
        ["2. MISSING DATA", "Place Ownership", `${geo.overriddenPlaces.length} corrected, ${geo.ambiguousPlaces.length} still ambiguous`],
        ["2. MISSING DATA", "Unmatched Names", "Source data that matches no place in the catalogue"],
        ["2. MISSING DATA", "Content Gaps", `${noClusters.length} places with no day-planning clusters`],
      ],
      widths: [20, 26, 84],
    },

    // --- Section 1: our estimates ------------------------------------------
    {
      name: "Our Estimates",
      header: ["Table", "Key", "Field", "Our Estimate (INR)", "Your Value (INR)", "How we worked it out", "Confidence"],
      rows: estimates.map((e) => [e.table, e.key, e.field, e.value, null, e.basis, e.confidence]),
      widths: [16, 52, 20, 18, 18, 50, 12],
    },
    {
      name: "Flight Fares (derived)",
      header: ["Destination Country", "Destination Airport", "From", "Distance km", "Mid return fare INR", "Method", "Your fare INR"],
      rows: flights.workings.map((w) => [
        w.country, w.airport ?? "no airport resolved", w.fromCity,
        w.distanceKm, w.midFareInr,
        w.method === "distance" ? "great-circle distance" : "regional fallback",
        null,
      ]),
      widths: [26, 40, 10, 14, 20, 24, 16],
    },
    {
      name: "Visa Requirements",
      header: ["Destination Country", "ISO3", "Indian passport requirement", "Source", "Fee incl. handling (INR)", "Your Fee (INR)"],
      rows: geo.countries
        .filter((c) => c.iso3)
        .map((c) => {
          const rule = visaRules.find((v) => v.nationality === "IND" && v.destCountryId === c.id);
          return [
            c.name, c.iso3, rule?.requirement ?? "unknown",
            "passport-index open dataset (real)", rule?.feeInr ?? 0, null,
          ];
        }),
      widths: [28, 10, 26, 32, 24, 18],
    },

    // --- Section 2: missing data -------------------------------------------
    {
      name: "Missing Data",
      header: ["What", "Status now", "File to update", "Section within that file", "Scope", "Expected shape", "Why it matters"],
      rows: missingData,
      widths: [34, 26, 40, 52, 42, 72, 96],
    },
    {
      name: "Missing Files",
      header: ["What is required", "For", "Region", "Country", "State", "Impact today"],
      rows: [
        ...missingRateSheet.map((p) => [
          "Sheet in Pricing_Rules.xlsx", p.name, regionOfPlace(p.id),
          countryName.get(p.countryId) ?? "", p.stateId ? (stateName.get(p.stateId) ?? "") : "",
          ratedPlaces.has(p.id) ? "Estimated from peers" : "Cannot be quoted",
        ]),
        ...missingContent.map((p) => [
          "Destination knowledge file (.md)", p.name, regionOfPlace(p.id),
          countryName.get(p.countryId) ?? "", p.stateId ? (stateName.get(p.stateId) ?? "") : "",
          "Generic day plan, no attractions",
        ]),
      ],
      widths: [32, 30, 20, 22, 20, 30],
    },
    {
      name: "Inconsistencies",
      header: ["Issue", "Where", "Detail"],
      rows: inconsistencies.map((r) => [...r]),
      widths: [38, 46, 96],
    },
    {
      name: "Package Reconciliation",
      header: ["Package", "Published land-only (INR pp)", "Land cost (INR pp)", "Land sell price (INR pp)", "Headroom", "Airfare quoted on top", "Verdict"],
      rows: reconciliation.map((r) => [
        r.name, r.published, r.land, r.landSellPrice, r.headroom, r.flightOnTop,
        r.headroom < 0 ? "Land cost plus markup exceeds the published price" : "Consistent",
      ]),
      widths: [44, 26, 18, 24, 14, 22, 46],
    },
    {
      name: "Place Ownership",
      header: ["Place", "Currently assigned to", "Status", "Package", "Possible countries", "Correct country (fill in)"],
      rows: [
        ...geo.overriddenPlaces.map((o) => {
          const place = places.find((p) => p.name === o.place);
          return [
            o.place, o.country, "Corrected by us — please confirm",
            place ? (geo.packages.find((pk) => pk.placeIds.includes(place.id))?.name ?? "") : "",
            "", null,
          ];
        }),
        ...geo.ambiguousPlaces.map((a) => [
          a.place, a.assignedTo, "AMBIGUOUS — needs your decision",
          a.packageName, a.candidates.join(" / "), null,
        ]),
      ],
      widths: [26, 24, 32, 34, 40, 26],
    },
    {
      name: "Unmatched Names",
      header: ["Source", "Name", "Note"],
      rows: [
        ...pricing.orphanSheets.map((s) => ["Pricing_Rules.xlsx sheet", s, "no place in the master catalogue"]),
        ...content.orphanFiles.map((s) => ["destination markdown file", s, "no place in the master catalogue"]),
        ...[...new Set(transport.unresolved.map((u) => u.name))].map((s) => ["transport route endpoint", s, "no place in the master catalogue"]),
        ...geo.unresolvedPackageCountries.map((u) => ["package country", u.country, `named by package "${u.packageName}" but not declared as a country`]),
      ],
      widths: [30, 40, 60],
    },
    {
      name: "Content Gaps",
      header: ["Place", "Region", "Country", "Destination file?", "Day-plan clusters", "Priced activities"],
      rows: noClusters.map((p) => {
        const c = content.byPlaceId.get(p.id);
        return [
          p.name, regionOfPlace(p.id), countryName.get(p.countryId) ?? "",
          c ? "yes" : "no", c?.clusters.length ?? 0,
          activityRatesByPlace.get(p.id)?.length ?? 0,
        ];
      }),
      widths: [32, 20, 26, 18, 18, 18],
    },
  ];

  writeWorkbook(OUT.review, sheets);
  console.log(
    `  review      ${OUT.review}\n` +
      `              section 1: ${estimates.length} estimated rates + ${flights.bands.length} derived fares\n` +
      `              section 2: ${missingData.length} missing categories, ${missingRateSheet.length + missingContent.length} missing files`,
  );

  // --- 11. summary ---------------------------------------------------------
  const quotable = places.filter((p) => p.hasRates).length;
  const withContent = places.filter((p) => p.hasContent).length;
  console.log(
    `\n  ${quotable}/${places.length} places quotable, ${withContent} with content, ` +
      `${DEPARTURE_CITIES.length} departure cities, done in ${((Date.now() - started) / 1000).toFixed(1)}s`,
  );

  if (gaps.unresolved.length) {
    console.log(`  WARNING: ${gaps.unresolved.length} places have no rates at all and cannot be quoted.`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

/**
 * The floor under a place nobody has written up yet (a place newly added to the master): a guided half-day tour
 * and a full-day excursion, priced at the country's typical outing and marked estimated. Without it every day there
 * is an empty "free day" and nothing is quoted. It is a stopgap, not content: the cluster ids carry ":generic-" so
 * the gap report lists the place until a real file replaces it.
 */
function addFloorContent(byPlaceId: Map<string, DestinationContent>, places: Place[], priced: Set<string>): string[] {
  const folded = new Set(excursionPlaceIds());
  const out: string[] = [];
  for (const place of places) {
    if (byPlaceId.has(place.id) || priced.has(place.id) || folded.has(place.id) || hasDmcTours(place.id)) continue;
    const cluster = (slug: string, name: string, hours: number, walking: "LOW_MEDIUM" | "MEDIUM"): Cluster => ({
      id: `${place.id}:cluster:generic-${slug}`,
      placeId: place.id,
      name,
      attractions: [name],
      recommendedDuration: hours >= 8 ? "Full day" : "Half day",
      durationHours: hours,
      walkingIntensity: walking,
    });
    byPlaceId.set(place.id, {
      destination: {
        placeId: place.id, destinationCode: null, shortDescription: null, agentSummary: null, destinationTypes: [],
        currency: null, timezone: null, minNights: 1, idealNights: 2, maxNights: 3, gettingAround: [],
        primaryAirports: [], overallCostLevel: null,
      },
      suitability: [], tags: [], months: [], areas: [], attractions: [], activities: [], purposeActivities: [],
      clusters: [
        cluster("city-tour", `Guided sightseeing tour of ${place.name}`, 4, "LOW_MEDIUM"),
        cluster("day-excursion", `Full-day excursion around ${place.name}`, 8, "MEDIUM"),
      ],
      clusterPrices: {},
      guidance: [],
      decisionRules: [],
    });
    out.push(place.name);
  }
  return out;
}
