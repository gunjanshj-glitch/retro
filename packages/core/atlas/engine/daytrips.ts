/**
 * Day trips: how long the drive from a stop to a nearby place really is, and whether that is short enough to
 * go there and back in a day. See docs/superpowers/specs/2026-12-20-single-stop-addons-day-trips.md.
 *
 * A day trip is only worth offering if it can actually be done, so the drive time is taken from the most
 * trustworthy source there is, and an estimate is held to a stricter limit than a confirmed time:
 *
 *  1. The agency's own word (content/day-trips.json `pairs`): a confirmed time, or "never offer this".
 *  2. A road time from the rate workbook (routes.json, `durationSource: "workbook"`).
 *  3. Hill country with neither of those: not offered. Straight-line estimates there are hours out
 *     (Munnar to Kodaikanal reads 86 minutes; the road takes most of a day).
 *  4. Otherwise the straight-line road estimate, which runs fast on real roads, so its limit is cut by
 *     `ESTIMATE_SAFETY`.
 *
 * Deliberately local: the hill lists here do not change transfer or arrival times anywhere else.
 */
import config from "../../../../content/day-trips.json";
import type { Cluster, CoreBundle, DestinationBundle, Route } from "../schema";
import { containerPlaceIds } from "./bounds";
import { haversineKm } from "./geo";
import { driveMinutesFor } from "./roadcar";

type Place = CoreBundle["places"][number];

type PairRule = { from: string; to: string; minutes?: number; deny?: boolean; note?: string };
type DayTripConfig = { hillStates: string[]; hillCountries: string[]; hillPlaces: string[]; pairs: PairRule[] };
// Read on every use, never copied at load: an installed app replaces these values in place with the synced
// copy (runtime-policy.ts), arrays included, so a copy taken here would go stale.
const CONFIG = config as DayTripConfig;
const ROAD_MODES = new Set(["private_vehicle", "shared_vehicle", "bus"]);

/** Longest drive each way, in minutes, on a confirmed time. */
export const DAY_TRIP_MAX_DRIVE = { relaxed: 90, balanced: 150, packed: 180 } as const;

/**
 * An estimated drive is allowed this share of the limit. Straight-line estimates run roughly a third fast on
 * Indian state roads, so 150 confirmed minutes is about 105 estimated.
 */
export const ESTIMATE_SAFETY = 0.7;

export type DayTripDriveSource = "agency" | "workbook" | "estimate";
export type DayTripDrive = { minutes: number; source: DayTripDriveSource };

/** Hill country for day-trip purposes: by place, by state or by whole country. */
export function isDayTripHill(place: Pick<Place, "id" | "stateId" | "countryId">): boolean {
  return (
    CONFIG.hillPlaces.includes(place.id) ||
    (!!place.stateId && CONFIG.hillStates.includes(place.stateId)) ||
    CONFIG.hillCountries.includes(place.countryId)
  );
}

function pairRule(a: string, b: string): PairRule | undefined {
  return CONFIG.pairs.find((p) => (p.from === a && p.to === b) || (p.from === b && p.to === a));
}

/** Index of the workbook's own road times, both directions, fastest road mode kept. */
export function workbookRoadMinutes(routes: Route[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const r of routes) {
    if (!r.originPlaceId || !r.destPlaceId) continue;
    for (const o of r.options) {
      if (!o.enabled || !ROAD_MODES.has(o.mode) || o.durationSource !== "workbook" || o.durationMinutes == null) continue;
      for (const key of [`${r.originPlaceId}|${r.destPlaceId}`, `${r.destPlaceId}|${r.originPlaceId}`]) {
        const cur = out.get(key);
        if (cur == null || o.durationMinutes < cur) out.set(key, o.durationMinutes);
      }
    }
  }
  return out;
}

/**
 * The one-way drive from `from` to `to`, and where the figure came from; null when the pair must not be
 * offered at all (the agency said no, they are in different countries or on different islands, or it is hill
 * country with no confirmed time).
 */
export function dayTripDrive(from: Place, to: Place, workbook: Map<string, number>): DayTripDrive | null {
  if (from.id === to.id) return null;
  const rule = pairRule(from.id, to.id);
  if (rule?.deny) return null;
  if (rule?.minutes != null) return { minutes: rule.minutes, source: "agency" };
  if (from.countryId !== to.countryId) return null;
  // Same island or both on the mainland: no ferry inside a day trip.
  if ((from.island ?? null) !== (to.island ?? null)) return null;
  const booked = workbook.get(`${from.id}|${to.id}`);
  if (booked != null) return { minutes: booked, source: "workbook" };
  if (isDayTripHill(from) || isDayTripHill(to)) return null;
  if (from.lat == null || from.lon == null || to.lat == null || to.lon == null) return null;
  return { minutes: driveMinutesFor(haversineKm({ lat: from.lat, lon: from.lon }, { lat: to.lat, lon: to.lon })), source: "estimate" };
}

/**
 * The longest one-way drive allowed for this pace and source. Young children (under six) are held to the
 * relaxed limit whatever the pace.
 */
export function dayTripDriveLimit(
  pace: keyof typeof DAY_TRIP_MAX_DRIVE,
  source: DayTripDriveSource,
  youngChildren = false,
): number {
  const base = youngChildren ? DAY_TRIP_MAX_DRIVE.relaxed : DAY_TRIP_MAX_DRIVE[pace];
  return source === "estimate" ? Math.round(base * ESTIMATE_SAFETY) : base;
}

/** True when the drive is short enough for a day out at this pace. */
export function withinDayTripReach(
  drive: DayTripDrive | null,
  pace: keyof typeof DAY_TRIP_MAX_DRIVE,
  youngChildren = false,
): drive is DayTripDrive {
  return !!drive && drive.minutes <= dayTripDriveLimit(pace, drive.source, youngChildren);
}

/** At most this many day trips are offered from one stop. */
export const DAY_TRIPS_PER_STOP = 3;
/**
 * Nearby places looked at per stop, before dropping those the stop's own outings already visit. Wider than what
 * is offered, so a stop whose closest neighbours are its own outings (Patna: Nalanda, Rajgir) still reaches the
 * next ones (Vaishali, Bodh Gaya).
 */
export const DAY_TRIP_CANDIDATES_PER_STOP = 6;

/** Lower-case letters only, for "does this outing already go there?". */
const fold = (text: string) => text.toLowerCase().normalize("NFD").replace(/[^a-z]+/g, " ").trim();

/**
 * The nearby places worth a day out from `host`, closest first: same country and island, with content of
 * their own, not already a stop on the trip, within reach at this pace. Works from the catalogue alone, so a
 * caller can fetch only these places' files before quoting.
 */
export function dayTripNeighbours(
  core: CoreBundle,
  workbook: Map<string, number>,
  host: Place,
  opts: { pace: keyof typeof DAY_TRIP_MAX_DRIVE; youngChildren: boolean; tripPlaceIds: ReadonlySet<string>; limit?: number },
): { place: Place; drive: DayTripDrive }[] {
  const out: { place: Place; drive: DayTripDrive }[] = [];
  // A whole-region container ("Goa") is never a place to drive to.
  const containers = containerPlaceIds(core);
  for (const p of core.places) {
    if (p.countryId !== host.countryId || !p.hasContent || opts.tripPlaceIds.has(p.id) || containers.has(p.id)) continue;
    const drive = dayTripDrive(host, p, workbook);
    if (withinDayTripReach(drive, opts.pace, opts.youngChildren)) out.push({ place: p, drive });
  }
  return out
    .sort((a, b) => a.drive.minutes - b.drive.minutes || a.place.name.localeCompare(b.place.name))
    .slice(0, opts.limit ?? DAY_TRIP_CANDIDATES_PER_STOP);
}

/** Outings that are themselves "go somewhere else" lists make no sense as the reason to drive there. */
const ONWARD = /\b(extension|extensions|day[- ]?trips?|excursions?)\b/i;

/**
 * One "Day trip to X" outing per neighbour, built on X's first outing that fits the day around the drive
 * (destination files list their core outing first). If none fits, the first is cut short, never below
 * `minVisitHours`. A neighbour the host's own outings already visit (Patna's "Nalanda and Rajgir") is
 * skipped: it is already on offer.
 */
export function dayTripClusters(
  host: Place,
  hostClusters: Cluster[],
  neighbours: { place: Place; drive: DayTripDrive }[],
  bundles: Map<string, DestinationBundle>,
  limits: { dayHours: number; minVisitHours: number },
): Cluster[] {
  const hostText = ` ${fold(hostClusters.map((c) => [c.name, ...c.attractions].join(" ")).join(" "))} `;
  const out: Cluster[] = [];
  for (const { place, drive } of neighbours) {
    if (hostText.includes(` ${fold(place.name)} `)) continue;
    const outings = (bundles.get(place.id)?.clusters ?? []).filter((c) => !ONWARD.test(c.name) && !c.dayTrip);
    if (!outings.length) continue;
    const roadHours = (2 * drive.minutes) / 60;
    const room = Math.floor((limits.dayHours - roadHours) * 2) / 2;
    if (room < limits.minVisitHours) continue;
    const fits = outings.find((c) => c.durationHours <= room);
    const outing = fits ?? outings[0];
    const outingHours = fits ? outing.durationHours : room;
    const km = haversineKm({ lat: host.lat ?? 0, lon: host.lon ?? 0 }, { lat: place.lat ?? 0, lon: place.lon ?? 0 });
    out.push({
      id: `daytrip:${host.id}:${outing.id}`,
      placeId: host.id,
      name: `Day trip to ${place.name}`,
      attractions: outing.attractions,
      recommendedDuration: "Full day",
      durationHours: Math.round((roadHours + outingHours) * 2) / 2,
      walkingIntensity: outing.walkingIntensity,
      dayTrip: {
        placeId: place.id,
        placeName: place.name,
        driveMinutes: drive.minutes,
        driveSource: drive.source,
        distanceKm: Math.round(km),
        outingClusterId: outing.id,
        outingHours,
        shortVisit: !fits,
      },
    });
  }
  return out.slice(0, DAY_TRIPS_PER_STOP);
}

const workbookCache = new WeakMap<Route[], Map<string, number>>();
/** `workbookRoadMinutes`, built once per routes table. */
export function workbookRoadMinutesCached(routes: Route[]): Map<string, number> {
  let hit = workbookCache.get(routes);
  if (!hit) workbookCache.set(routes, (hit = workbookRoadMinutes(routes)));
  return hit;
}

/**
 * The places whose destination files a caller should load so the quote can offer day trips from `stopIds`
 * (the stops as quoted, which can include one the engine added). Catalogue-only, so it runs before the
 * neighbours' files exist; the engine then offers what it finds in them.
 */
export function dayTripPlaceIds(
  core: CoreBundle,
  routes: Route[],
  request: { pace: keyof typeof DAY_TRIP_MAX_DRIVE; childAges: number[] },
  stopIds: string[],
): string[] {
  const workbook = workbookRoadMinutesCached(routes);
  const tripPlaceIds = new Set(stopIds);
  const youngChildren = request.childAges.some((age) => age < 6);
  const out = new Set<string>();
  for (const id of tripPlaceIds) {
    const host = core.places.find((p) => p.id === id);
    if (!host) continue;
    for (const n of dayTripNeighbours(core, workbook, host, { pace: request.pace, youngChildren, tripPlaceIds })) out.add(n.place.id);
  }
  return [...out];
}
