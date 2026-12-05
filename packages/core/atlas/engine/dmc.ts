/**
 * The DMC layer: how a destination management company actually prices land.
 *
 * A DMC quote is built from a product catalogue, not from geography: named,
 * bookable tours (seat-in-coach or private, hotel pickup included), airport
 * transfers per person (SIC) or per vehicle (PVT), and private intercity
 * transfers between the usual stops. This module reads that catalogue from
 * content/dmc/ and answers the engine's questions about it:
 *
 *  - which tours a stop offers (they replace the destination file's area
 *    clusters in the day plan, so a day reads "Phi Phi Island by speedboat with
 *    lunch", not "Kata, Karon & Promthep Cape");
 *  - what a tour, an airport transfer, a sightseeing day or an intercity
 *    transfer costs for this party on this basis;
 *  - how many nights an agent would normally give a stop;
 *  - which catalogue "places" are really one attraction beside a hub city
 *    (Universal Studios is a day at Singapore, not a hotel stay).
 *
 * Every figure is agency net cost in INR. None of it is calibrated: these are
 * the real rates, and the calibration factors were fitted to the placeholder
 * workbook they replace.
 */
import ratesheet from "../../../../content/dmc/tours/ratesheet.json";
import research from "../../../../content/dmc/tours/research.json";
import transfers from "../../../../content/dmc/transfers.json";
import nightsTable from "../../../../content/dmc/nights.json";
import hotelTable from "../../../../content/dmc/hotels.json";
import type { Cluster, RateSource } from "../schema";

export type TransferBasis = "SIC" | "PVT";

export type DmcTour = {
  id: string;
  name: string;
  hours: number;
  tags: string[];
  /** SIC/PVT: hotel pickup included. TKT: entry or activity only. */
  basis: "SIC" | "PVT" | "TKT";
  sicPpInr: number;
  pvtPpInr: number;
  /** A private vehicle for 2-4 people, priced per vehicle (Kuala Lumpur rate sheet). */
  vehicleInr?: number;
  childPpInr?: number;
  rank: number;
  autoPlan?: boolean;
  operates?: string;
  /** Months (1-12) the tour runs; absent means all year. Out of season it is never planned or sold. */
  months?: number[];
  source: "ratesheet" | "research";
};

type PlaceTours = Record<string, { tours: DmcTour[] }>;

const TOURS = new Map<string, DmcTour[]>();
for (const file of [ratesheet.places as unknown as PlaceTours, research.places as unknown as PlaceTours]) {
  for (const [placeId, entry] of Object.entries(file)) {
    const list = TOURS.get(placeId) ?? [];
    list.push(...entry.tours);
    TOURS.set(placeId, list);
  }
}
const TOUR_BY_ID = new Map<string, DmcTour>();
for (const list of TOURS.values()) for (const t of list) TOUR_BY_ID.set(t.id, t);

type VehicleClass = { key: string; maxPax: number; label: string; scale: number };
type AirportRate = { sedan: number; sicPp: number };
type CountryRates = { airport: AirportRate; sightseeingSicPp?: number; note?: string; perPersonOnly?: boolean };
type Intercity = { from: string; to: string; sedan: number; sicPp: number; minutes: number; note?: string };

const T = transfers as unknown as {
  vehicleClasses: VehicleClass[];
  disposal: { halfDay: number; fullDay: number; halfDayMaxHours: number };
  countries: Record<string, CountryRates>;
  places: Record<string, Partial<CountryRates>>;
  intercity: Intercity[];
  excursionPlaces: Record<string, ExcursionRow>;
};
/**
 * hub: the stop it is planned from. tourMatch: text that finds the hub's DMC tour to pin. cluster: a destination-file
 * outing id at the hub to pin when there is no tour. note: what the traveller is told, when "a day out from" is the
 * wrong words (a suburb, a resort, a trail pass).
 */
type ExcursionRow = { hub: string; tourMatch: string | null; cluster?: string; note?: string; outing?: ExcursionOuting };
/** An outing added at the hub when neither a tour nor a destination-file outing covers the attraction. */
export type ExcursionOuting = { title: string; hours: number; pricePerPersonInr: number };
const NIGHTS = (nightsTable as unknown as { nights: Record<string, [number, number, number]> }).nights;

export const DMC_TOUR_PREFIX = "dmc:";

/** True when this stop has a tour catalogue. */
export function hasDmcTours(placeId: string): boolean {
  return (TOURS.get(placeId)?.length ?? 0) > 0;
}

export function dmcTours(placeId: string): DmcTour[] {
  return TOURS.get(placeId) ?? [];
}

/** A cluster id that the day plan carries for a tour. */
export function tourClusterId(tour: DmcTour): string {
  return `${DMC_TOUR_PREFIX}${tour.id}`;
}

export function tourForCluster(clusterId: string | null | undefined): DmcTour | undefined {
  if (!clusterId?.startsWith(DMC_TOUR_PREFIX)) return undefined;
  return TOUR_BY_ID.get(clusterId.slice(DMC_TOUR_PREFIX.length));
}

/** How the day plan sees a tour. Rank decides the order a first-time visitor is offered them in. */
/**
 * A tour's display title and its highlights. "Hanoi city tour — Mausoleum, Temple of Literature" reads as
 * the title "Hanoi city tour" over the list; "Bangkok City Tour (Golden Buddha + Marble Temple)" likewise.
 */
export function tourTitle(tour: Pick<DmcTour, "name">): { title: string; highlights: string[] } {
  const dash = tour.name.split(" — ");
  if (dash.length > 1 && dash[1].includes(",")) {
    return { title: dash[0].trim(), highlights: dash.slice(1).join(" — ").split(/,\s*/).map((h) => h.trim()).filter(Boolean) };
  }
  const paren = tour.name.match(/^(.*?)\s*\(([^)]*\+[^)]*)\)\s*(.*)$/);
  if (paren) {
    const title = `${paren[1]} ${paren[3]}`.replace(/\s+/g, " ").trim();
    return { title, highlights: paren[2].split(/\s*\+\s*/).map((h) => h.trim()).filter(Boolean) };
  }
  return { title: tour.name, highlights: [] };
}

export function tourClusters(placeId: string): Cluster[] {
  return dmcTours(placeId).map((t) => ({
    id: tourClusterId(t),
    placeId,
    name: tourTitle(t).title,
    attractions: tourTitle(t).highlights,
    recommendedDuration: t.hours >= 7 ? "Full day" : t.hours >= 4 ? "Half day" : "2-3 hours",
    durationHours: t.hours,
    walkingIntensity: "LOW_MEDIUM",
    rank: t.autoPlan === false ? 900 : t.rank,
    tags: t.tags,
  }));
}

/** The vehicle a party of this size needs, and how many of them. */
export function vehicleFor(pax: number): { label: string; scale: number; count: number } {
  const classes = T.vehicleClasses;
  const cls = classes.find((c) => pax <= c.maxPax) ?? classes[classes.length - 1];
  return { label: cls.label, scale: cls.scale, count: Math.max(1, Math.ceil(pax / cls.maxPax)) };
}

/**
 * Per-adult price of a tour for this party.
 *
 * SIC is the seat price. PVT is the rate sheet's private price for four; two or
 * three people share the car between fewer heads (x1.2), one person pays for it
 * alone (x1.8). A rate quoted per vehicle is split across the party.
 */
export function tourPricePp(tour: DmcTour, pax: number, basis: TransferBasis): number {
  if (tour.vehicleInr) {
    const v = vehicleFor(pax);
    return Math.round((tour.vehicleInr * v.scale * v.count) / Math.max(1, pax));
  }
  if (tour.basis === "TKT" || basis === "SIC") return tour.sicPpInr || tour.pvtPpInr;
  const four = tour.pvtPpInr || tour.sicPpInr;
  const share = pax >= 4 ? 1 : pax >= 2 ? 1.2 : 1.8;
  return Math.round(four * share);
}

export function tourSource(tour: DmcTour): RateSource {
  return tour.source === "ratesheet" ? "workbook" : "estimated";
}

/** True when the tour price already pays for getting there and back. */
export function tourIncludesTransport(tour: DmcTour): boolean {
  return tour.basis !== "TKT";
}

function ratesFor(placeId: string, countryId: string | null | undefined): CountryRates | null {
  const country = countryId ? T.countries[countryId] : undefined;
  const place = T.places[placeId];
  if (!country && !place?.airport) return null;
  return {
    airport: place?.airport ?? country!.airport,
    sightseeingSicPp: place?.sightseeingSicPp ?? country?.sightseeingSicPp ?? 0,
    note: place?.note ?? country?.note,
    perPersonOnly: place?.perPersonOnly ?? country?.perPersonOnly ?? false,
  };
}

export type PricedTransfer = { quantity: number; unit: "person" | "vehicle"; unitInr: number; detail: string; source: RateSource };

/** One airport transfer (one way) at this stop. */
export function airportTransfer(
  placeId: string,
  countryId: string | null | undefined,
  pax: number,
  basis: TransferBasis,
): PricedTransfer | null {
  const r = ratesFor(placeId, countryId);
  if (!r) return null;
  if (basis === "SIC" || r.perPersonOnly) {
    return { quantity: pax, unit: "person", unitInr: r.airport.sicPp, detail: r.perPersonOnly ? "per person" : "shared (seat-in-coach)", source: "estimated" };
  }
  const v = vehicleFor(pax);
  return { quantity: v.count, unit: "vehicle", unitInr: Math.round(r.airport.sedan * v.scale), detail: `private ${v.label}`, source: "estimated" };
}

/**
 * Getting to sightseeing that no tour price covers (a ticket-only entry, or a
 * stop with no catalogue). Private: a car and driver for a half or full day.
 * Shared: the city's day transport per person (SIC city transfer, metro/hop-on pass).
 */
export function sightseeingTransport(
  placeId: string,
  countryId: string | null | undefined,
  pax: number,
  basis: TransferBasis,
  hours: number,
): PricedTransfer | null {
  const r = ratesFor(placeId, countryId);
  if (!r || hours <= 0) return null;
  if (basis === "SIC" || r.perPersonOnly) {
    if (!r.sightseeingSicPp) return null;
    return { quantity: pax, unit: "person", unitInr: r.sightseeingSicPp, detail: "shared sightseeing transfers / day pass", source: "estimated" };
  }
  const v = vehicleFor(pax);
  const half = hours <= T.disposal.halfDayMaxHours;
  const factor = half ? T.disposal.halfDay : T.disposal.fullDay;
  return {
    quantity: v.count,
    unit: "vehicle",
    unitInr: Math.round(r.airport.sedan * v.scale * factor),
    detail: `private ${v.label} with driver, ${half ? "half day" : "full day"}`,
    source: "estimated",
  };
}

/** An agency private/shared transfer between two stops, in either direction. */
export function intercityTransfer(
  fromId: string,
  toId: string,
  pax: number,
  basis: TransferBasis,
): (PricedTransfer & { minutes: number }) | null {
  const row = T.intercity.find((r) => (r.from === fromId && r.to === toId) || (r.from === toId && r.to === fromId));
  if (!row) return null;
  if (basis === "SIC") {
    return { quantity: pax, unit: "person", unitInr: row.sicPp, detail: "shared transfer (coach / minivan)", source: "estimated", minutes: row.minutes };
  }
  const v = vehicleFor(pax);
  return { quantity: v.count, unit: "vehicle", unitInr: Math.round(row.sedan * v.scale), detail: `private ${v.label}`, source: "estimated", minutes: row.minutes };
}

/** [minimum, typical, maximum] nights an agent gives this stop, when known. */
export function dmcNights(placeId: string): [number, number, number] | null {
  return NIGHTS[placeId] ?? null;
}

/**
 * A catalogue place that is really one attraction beside a hub city. Selecting
 * it means "include this outing", not "book a hotel there".
 */
export function excursionOf(placeId: string): { hub: string; tour: DmcTour | null; cluster: string | null; note: string | null; outing: ExcursionOuting | null } | null {
  const row = T.excursionPlaces[placeId];
  if (!row) return null;
  const match = row.tourMatch?.toLowerCase();
  const tour = match ? (dmcTours(row.hub).find((t) => t.name.toLowerCase().includes(match)) ?? null) : null;
  return { hub: row.hub, tour, cluster: row.cluster ?? null, note: row.note ?? null, outing: row.outing ?? null };
}

/** Every place that is planned from another stop, for coverage checks. */
export function excursionPlaceIds(): string[] {
  return Object.keys(T.excursionPlaces);
}

/**
 * The transfer basis when the traveller left it to us. Shared transfers are
 * how DMCs sell 3 and 4 star holidays to couples and small families; private
 * is standard at 5 star, on honeymoon and luxury trips, and for groups of five
 * or more, where one van costs less than five seats.
 */
export function resolveBasis(
  requested: "auto" | TransferBasis | undefined,
  hotelStar: string,
  tripStyle: string,
  pax: number,
): TransferBasis {
  if (requested === "SIC" || requested === "PVT") return requested;
  if (hotelStar === "5 Star" || hotelStar === "Luxury 5 Star") return "PVT";
  if (tripStyle === "honeymoon" || tripStyle === "luxury") return "PVT";
  if (pax >= 5) return "PVT";
  return "SIC";
}

/**
 * Areas a destination file lists that an agency would never put in a family's
 * or a couple's itinerary unprompted: red-light streets, go-go bars and casinos (no entry under 21 in Goa).
 */
const ADULT_ZONE = /nana plaza|soi cowboy|patpong|red[- ]light|go-?go|walking street|bangla road|night zone|ladyboy|strip club|soi 6\b|adult entertainment|casino/i;
export function isAdultZone(cluster: Pick<Cluster, "name" | "attractions">): boolean {
  return ADULT_ZONE.test(`${cluster.name} ${cluster.attractions.join(" ")}`);
}

/** A cluster that is only shopping malls or a business district: real, but never a day's headline. */
const SHOPPING_ONLY = /\b(mall|shopping|commercial core|financial district|business district|retail)\b/i;
export function isShoppingOnly(cluster: Pick<Cluster, "name">): boolean {
  return SHOPPING_ONLY.test(cluster.name);
}

/** True when the DMC table covers this stop at all (every country in the catalogue is). */
export function hasCountryTransferRates(placeId: string, countryId: string): boolean {
  return ratesFor(placeId, countryId) != null;
}

/**
 * The excursion a tour is a variant of, so one trip never books it twice: Phi Phi by speedboat and by big
 * boat, Ang Thong twice, a show with and without dinner, Phi Phi from Krabi and again from Phuket.
 */
export function tourVariantKey(name: string): string {
  const words = name
    .toLowerCase()
    .replace(/\([^)]*\)/g, " ")
    .replace(/\b(full|half) day\b|\bfrom [a-z]+\b|\bprogram [a-z]\b/g, " ")
    .replace(/\b(by|speed ?boat|speedboat|longtail|big|normal|boat|with|without|lunch|dinner|bbq|ex|npf|sea|angel|seat|regular|tour|tours|sightseeing|included|inc|only|ticket|the|and|of|private|sic|one|two|park|day)\b/g, " ")
    .replace(/[^a-z ]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
  return words.slice(0, 3).join(" ");
}

/**
 * Tour clusters for every selected stop, each excursion kept once: at the stop that ranks it best (ties go
 * to the stop chosen first). The other variants stay on offer as add-ons (rank 900).
 */
export function tourClustersForTrip(placeIds: string[]): Map<string, Cluster[]> {
  const best = new Map<string, { placeId: string; rank: number; id: string }>();
  for (const placeId of placeIds) {
    for (const c of tourClusters(placeId)) {
      if ((c.rank ?? 900) >= 900) continue;
      const key = tourVariantKey(c.name);
      if (!key) continue;
      const cur = best.get(key);
      if (!cur || c.rank! < cur.rank) best.set(key, { placeId, rank: c.rank!, id: c.id });
    }
  }
  const out = new Map<string, Cluster[]>();
  for (const placeId of placeIds) {
    const list = tourClusters(placeId).map((c) => {
      const key = tourVariantKey(c.name);
      const keeper = key ? best.get(key) : undefined;
      return keeper && keeper.id !== c.id ? { ...c, rank: 900 } : c;
    });
    if (list.length) out.set(placeId, list);
  }
  return out;
}

const HOTELS = (hotelTable as unknown as { rates: Record<string, Partial<Record<string, number>>> }).rates;

/** DMC net room rate (per room-night, with breakfast) for this stop and category, when the table has one. */
export function dmcHotelRate(placeId: string, countryId: string | null | undefined, star: string): number | null {
  return HOTELS[placeId]?.[star] ?? (countryId ? HOTELS[countryId]?.[star] : undefined) ?? null;
}

/**
 * Turns a destination file's internal area code into something a customer can read:
 * "WASKADUWA BEACH CORE" becomes "Waskaduwa Beach".
 */
export function readableAreaName(name: string): string {
  let out = name.replace(/\s+(CORE|ZONE|CLUSTER)\s*$/i, "").trim();
  if (out === out.toUpperCase() && /[A-Z]/.test(out)) {
    out = out.toLowerCase().replace(/(^|[\s(/-])([a-z])/g, (_m, a, b) => a + b.toUpperCase());
  }
  return out;
}
