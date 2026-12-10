/**
 * Day trips: a stop near an overnight base is visited as a day out from that base's hotel instead of
 * getting a hotel of its own. Cairo (hotel) and Alexandria (a day out, back to the Cairo hotel).
 *
 * The engine decides this by default; the traveller or the admin can force a stop to stay overnight
 * (`stayModes[id] = "overnight"`) or to be a day trip (`"daytrip"`). Overnight means a hotel.
 */
import { haversineKm } from "./geo";

/** A stop farther than this from every overnight base always gets its own hotel. */
export const DAY_TRIP_MAX_KM = 200;
/** Round-trip travel (there and back) a day trip may take when the engine chooses it. The rest of the day is spent on site. */
export const DAY_TRIP_MAX_ROUND_TRIP_MINUTES = 300;
/** The most a traveller or admin may ask for by marking a stop "day trip". */
export const DAY_TRIP_MAX_ROUND_TRIP_ASKED_MINUTES = 360;
/** Hours on site below which a day trip is not worth the journey. */
export const DAY_TRIP_MIN_ON_SITE_HOURS = 4;

export type StayMode = "auto" | "overnight" | "daytrip";

export type DayTripLeg = {
  /** Straight-line distance between the base and the stop. */
  km: number;
  /** One way, by the fastest ground mode (never a flight). Null when unknown. */
  oneWayMinutes: number | null;
};

export type DayTripInput = {
  placeIds: string[];
  stayModes: Record<string, StayMode | undefined>;
  /** Nights the traveller fixed by hand; a stop with nights above zero is an overnight stay. */
  nightOverrides: Record<string, number>;
  points: Map<string, { lat: number; lon: number }>;
  /** Higher is more of a hub: the first overnight base is the highest-priority stop. */
  priority: (placeId: string) => number;
  /** The ground leg between two stops, or null when they are not connected by land. */
  leg: (baseId: string, placeId: string) => DayTripLeg | null;
  /**
   * Whether a stop may be a day trip by default. A beach resort, an island or a hill stop is a holiday of its
   * own, so it keeps a hotel unless the traveller asks otherwise ("daytrip" is honoured wherever feasible).
   */
  canBeDayTrip?: (placeId: string) => boolean;
  /** True where the agency sells these two as a hotel-to-hotel pair (a curated transfer): both keep a hotel by default. */
  soldAsStayPair?: (baseId: string, placeId: string) => boolean;
  maxKm?: number;
  maxRoundTripMinutes?: number;
  /** Day trips one base can host by default, so a hub is not asked to be every stop's hotel. */
  maxPerBase?: number;
};

export type DayTripDecision = {
  /** Day-trip stop -> the overnight base it is visited from. */
  dayTrips: Map<string, string>;
  /** Stops that could be a day trip (near a base and feasible), so the UI can offer the toggle. */
  eligible: Map<string, { baseId: string; km: number; roundTripMinutes: number | null }>;
  /** Stops pushed to an overnight although a day trip was asked for or would have been the default. */
  blocked: Map<string, string>;
};

/** Round-trip minutes for a leg, falling back to a winding-road estimate when no route is on record. */
export function roundTripMinutes(leg: DayTripLeg): number {
  const oneWay = leg.oneWayMinutes ?? Math.round(((leg.km * 1.3) / 50) * 60);
  return oneWay * 2;
}

export function classifyDayTrips(input: DayTripInput): DayTripDecision {
  const maxKm = input.maxKm ?? DAY_TRIP_MAX_KM;
  const maxRound = input.maxRoundTripMinutes ?? DAY_TRIP_MAX_ROUND_TRIP_MINUTES;
  const dayTrips = new Map<string, string>();
  const eligible: DayTripDecision["eligible"] = new Map();
  const blocked = new Map<string, string>();

  const ids = [...new Set(input.placeIds)];
  if (ids.length < 2) return { dayTrips, eligible, blocked };

  const forcedOvernight = (id: string) => input.stayModes[id] === "overnight" || (input.nightOverrides[id] ?? 0) > 0;
  const order = [...ids].sort((a, b) => input.priority(b) - input.priority(a) || ids.indexOf(a) - ids.indexOf(b));
  const bases: string[] = [];
  const maxPerBase = input.maxPerBase ?? 2;
  // At most half the stops can be day trips: a trip of several stops stays a trip between places.
  const maxTotal = Math.floor(ids.length / 2);

  for (const id of order) {
    if (!bases.length) {
      bases.push(id); // the arrival hub always sleeps somewhere
      continue;
    }
    const here = input.points.get(id);
    let best: { baseId: string; km: number; round: number | null } | null = null;
    let tooLong = false;
    for (const baseId of bases) {
      const there = input.points.get(baseId);
      const leg = input.leg(baseId, id);
      const km = leg?.km ?? (here && there ? Math.round(haversineKm(here, there)) : null);
      if (km == null || km > maxKm) continue;
      if (input.stayModes[id] !== "daytrip" && input.soldAsStayPair?.(baseId, id)) continue;
      const round = leg ? roundTripMinutes(leg) : null;
      const limit = input.stayModes[id] === "daytrip" ? Math.max(maxRound, DAY_TRIP_MAX_ROUND_TRIP_ASKED_MINUTES) : maxRound;
      if (round != null && round > limit) {
        tooLong = true;
        continue;
      }
      if (!best || km < best.km) best = { baseId, km, round };
    }
    if (!best) {
      if (tooLong && input.stayModes[id] === "daytrip") blocked.set(id, "the round trip is too long for one day");
      else if (input.stayModes[id] === "daytrip") blocked.set(id, `it is more than ${maxKm} km from any overnight stop`);
      bases.push(id);
      continue;
    }
    const asked = input.stayModes[id] === "daytrip";
    if (!asked && input.canBeDayTrip && !input.canBeDayTrip(id)) {
      bases.push(id);
      continue;
    }
    eligible.set(id, { baseId: best.baseId, km: best.km, roundTripMinutes: best.round });
    if (forcedOvernight(id) || input.stayModes[id] === "overnight") {
      bases.push(id);
      continue;
    }
    const hosted = [...dayTrips.values()].filter((b) => b === best!.baseId).length;
    if (!asked && (hosted >= maxPerBase || dayTrips.size >= maxTotal)) {
      bases.push(id);
      continue;
    }
    dayTrips.set(id, best.baseId);
  }
  return { dayTrips, eligible, blocked };
}

/**
 * Nights for every overnight stop once day-trip stops are removed. Every base must have a free day for
 * each of its day trips (its arrival day and, on the last stay, departure day do not count), so a base
 * short of days takes nights from the stop with the most to spare. Where no stop can give one, the
 * farthest day trip goes back to an overnight stay instead. Returns the final day trips and nights.
 */
export function fitDayTripNights(
  bases: string[],
  nights: Map<string, number>,
  dayTrips: Map<string, string>,
  km: (baseId: string, placeId: string) => number,
): { nights: Map<string, number>; dayTrips: Map<string, string>; demoted: string[] } {
  const out = new Map(nights);
  const trips = new Map(dayTrips);
  const demoted: string[] = [];
  const need = (base: string) => [...trips.values()].filter((b) => b === base).length + 1;
  for (let guard = 0; guard < 50; guard++) {
    const short = bases.find((b) => (out.get(b) ?? 0) < need(b));
    if (!short) break;
    const donor = bases
      .filter((b) => b !== short && (out.get(b) ?? 0) > Math.max(1, need(b)))
      .sort((a, b) => (out.get(b) ?? 0) - need(b) - ((out.get(a) ?? 0) - need(a)))[0];
    if (donor) {
      out.set(donor, (out.get(donor) ?? 0) - 1);
      out.set(short, (out.get(short) ?? 0) + 1);
      continue;
    }
    const farthest = [...trips.entries()]
      .filter(([, b]) => b === short)
      .sort(([a], [b]) => km(short, b) - km(short, a))[0];
    if (!farthest) break;
    trips.delete(farthest[0]);
    demoted.push(farthest[0]);
  }
  return { nights: out, dayTrips: trips, demoted };
}
