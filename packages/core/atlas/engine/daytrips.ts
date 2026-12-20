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
import type { CoreBundle, Route } from "../schema";
import { haversineKm } from "./geo";
import { driveMinutesFor } from "./roadcar";

type Place = CoreBundle["places"][number];

type PairRule = { from: string; to: string; minutes?: number; deny?: boolean; note?: string };
type DayTripConfig = { hillStates: string[]; hillCountries: string[]; hillPlaces: string[]; pairs: PairRule[] };
const CONFIG = config as DayTripConfig;

const HILL_STATES = new Set(CONFIG.hillStates);
const HILL_COUNTRIES = new Set(CONFIG.hillCountries);
const HILL_PLACES = new Set(CONFIG.hillPlaces);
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
  return HILL_PLACES.has(place.id) || (!!place.stateId && HILL_STATES.has(place.stateId)) || HILL_COUNTRIES.has(place.countryId);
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
