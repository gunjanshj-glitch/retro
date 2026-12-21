/**
 * Day-trip coverage: how many single-stop trips are left with free days and nothing to fill them, and what
 * the agency can do about it. See docs/superpowers/specs/2026-12-20-single-stop-addons-day-trips.md.
 *
 * `npm run daytrip-coverage`                  the table, and the top 25 of each to-do list
 * `npm run daytrip-coverage -- --list 100`    longer lists
 *
 * Prints:
 *  1. Per trip length, single-stop trips with no add-ons and with free days and nothing to add, before day trips
 *     (a stop's own leftover outings only) and now.
 *  2. Places still left with free days and nothing to add, most-sold first: the destination files worth writing
 *     more outings for.
 *  3. Hill-country pairs close enough on the map to be a day trip, which are never offered until the agency
 *     confirms the drive in content/day-trips.json `pairs`.
 */
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { generateQuotation, STYLE_FOR_TRAVELLER } from "@retro/core/atlas/engine";
import { QuoteRequest } from "@retro/core/atlas/engine/types";
import { containerPlaceIds } from "@retro/core/atlas/engine/bounds";
import { dayTripDrive, DAY_TRIP_MAX_DRIVE, isDayTripHill, workbookRoadMinutes } from "@retro/core/atlas/engine/daytrips";
import { haversineKm } from "@retro/core/atlas/engine/geo";
import { driveMinutesFor } from "@retro/core/atlas/engine/roadcar";
import type { CoreBundle, DestinationBundle, Route, VisaRule } from "@retro/core/atlas/schema";

const OUT = path.join("public", "atlas");
const listArg = process.argv.indexOf("--list");
const LIST = listArg > 0 ? Number(process.argv[listArg + 1]) || 25 : 25;
const NIGHTS = [3, 4, 5];

const core = JSON.parse(readFileSync(path.join(OUT, "core.json"), "utf8")) as CoreBundle;
const routes = (JSON.parse(readFileSync(path.join(OUT, "routes.json"), "utf8")) as { routes: Route[] }).routes;
const visaRules = (JSON.parse(readFileSync(path.join(OUT, "visa.json"), "utf8")) as { rules: VisaRule[] }).rules;
// Every destination file, as if the browser had fetched every neighbour: the engine offers what is in reach.
const bundles = new Map<string, DestinationBundle>();
for (const file of readdirSync(path.join(OUT, "destinations"))) {
  const b = JSON.parse(readFileSync(path.join(OUT, "destinations", file), "utf8")) as DestinationBundle;
  bundles.set(b.place.id, b);
}
const placeById = new Map(core.places.map((p) => [p.id, p]));
const soldIn = new Map<string, number>();
for (const pkg of core.packages) for (const id of pkg.placeIds) soldIn.set(id, (soldIn.get(id) ?? 0) + 1);

const request = (placeId: string, nights: number) =>
  QuoteRequest.parse({
    placeIds: [placeId], nights, startDate: "2027-01-05", adults: 2, childAges: [], travellerType: "couple",
    tripStyle: STYLE_FOR_TRAVELLER.couple, nationality: "IND", departureCity: "DEL", hotelStar: "3 Star",
    hotelZone: "Outskirts", carrier: "FSC", cabin: "Economy", mealPlan: "breakfast", food: "no-preference",
    pace: "balanced", includeVisa: false, includeInsurance: false, includeFlight: false, transportPreference: "balanced",
  });

// --- 1. the table -----------------------------------------------------------
type Row = { nights: number; trips: number; noneBefore: number; noneNow: number; stuckBefore: number; stuckNow: number; offered: number };
const rows: Row[] = [];
/** Free days at 4 nights and nothing to add, by place: the to-do list in section 2. */
const stuck = new Map<string, number>();
for (const nights of NIGHTS) {
  const row: Row = { nights, trips: 0, noneBefore: 0, noneNow: 0, stuckBefore: 0, stuckNow: 0, offered: 0 };
  for (const id of bundles.keys()) {
    let q;
    try {
      q = generateQuotation(request(id, nights), { core, routes, visaRules, bundles, ignorePackageFloor: true });
    } catch {
      continue; // not quotable on its own (a container, an attraction folded into a hub)
    }
    row.trips++;
    const free = q.days.filter((d) => d.isFreeDay).length;
    const own = q.suggestions.filter((s) => !s.dayTrip).length;
    if (q.suggestions.length > own) row.offered++;
    if (!own) row.noneBefore++;
    if (!q.suggestions.length) row.noneNow++;
    if (free && !own) row.stuckBefore++;
    if (free && !q.suggestions.length) {
      row.stuckNow++;
      if (nights === 4) stuck.set(id, free);
    }
  }
  rows.push(row);
}

console.log("Single-stop trips, couple, balanced pace, every neighbour's file loaded\n");
console.log("nights  trips  no add-ons (before -> now)  free days + nothing to add (before -> now)  offered a day trip");
for (const r of rows) {
  console.log(
    `${String(r.nights).padStart(6)}  ${String(r.trips).padStart(5)}  ${`${r.noneBefore} -> ${r.noneNow}`.padStart(26)}  ` +
      `${`${r.stuckBefore} -> ${r.stuckNow}`.padStart(42)}  ${String(r.offered).padStart(18)}`,
  );
}

// --- 2. places still stuck -------------------------------------------------
// A place whose own file says nobody stays 4 nights (maxNights under 4) is not a gap: the planner warns about the
// length instead. Only places that should hold 4 nights are the to-do list.
const maxNights = (id: string) => bundles.get(id)?.destination?.maxNights ?? null;
const sorted = [...stuck].sort((a, b) => (soldIn.get(b[0]) ?? 0) - (soldIn.get(a[0]) ?? 0) || b[1] - a[1] || a[0].localeCompare(b[0]));
const stuckList = sorted.filter(([id]) => (maxNights(id) ?? 99) >= 4);
const overStay = sorted.length - stuckList.length;
console.log(`\nStill free days and nothing to add at 4 nights: ${stuckList.length} places that should hold 4 nights` +
  ` (plus ${overStay} whose own file puts the stay under 4 nights, so 4 is longer than anyone goes). Most-sold first (write more outings for these):`);
console.log("packages  free days  place");
for (const [id, free] of stuckList.slice(0, LIST)) {
  console.log(`${String(soldIn.get(id) ?? 0).padStart(8)}  ${String(free).padStart(9)}  ${placeById.get(id)?.name ?? id}`);
}
if (stuckList.length > LIST) console.log(`... and ${stuckList.length - LIST} more (--list ${stuckList.length})`);

// --- 3. hill pairs waiting for the agency -----------------------------------
const workbook = workbookRoadMinutes(routes);
const containers = containerPlaceIds(core);
const quotable = core.places.filter((p) => p.hasContent && p.lat != null && p.lon != null && !containers.has(p.id));
const pairs: { a: string; b: string; estimate: number; sold: number }[] = [];
for (let i = 0; i < quotable.length; i++) {
  for (let j = i + 1; j < quotable.length; j++) {
    const a = quotable[i];
    const b = quotable[j];
    if (a.countryId !== b.countryId || (a.island ?? null) !== (b.island ?? null)) continue;
    if (!isDayTripHill(a) && !isDayTripHill(b)) continue;
    if (dayTripDrive(a, b, workbook)) continue; // already confirmed, or timed by the workbook
    const estimate = driveMinutesFor(haversineKm({ lat: a.lat!, lon: a.lon! }, { lat: b.lat!, lon: b.lon! }));
    // Close on the map; whether the road agrees is for the agency to say.
    if (estimate > DAY_TRIP_MAX_DRIVE.balanced) continue;
    pairs.push({ a: `${a.name} (${a.id})`, b: `${b.name} (${b.id})`, estimate, sold: (soldIn.get(a.id) ?? 0) + (soldIn.get(b.id) ?? 0) });
  }
}
pairs.sort((x, y) => y.sold - x.sold || x.estimate - y.estimate);
console.log(
  `\nHill-country pairs never offered until the agency confirms the drive: ${pairs.length}. Most-sold first.\n` +
    'Add { "from": "<id>", "to": "<id>", "minutes": <real drive> } or "deny": true to content/day-trips.json "pairs".',
);
console.log("packages  map estimate  pair");
for (const p of pairs.slice(0, LIST)) {
  console.log(`${String(p.sold).padStart(8)}  ${`${p.estimate} min`.padStart(12)}  ${p.a} - ${p.b}`);
}
if (pairs.length > LIST) console.log(`... and ${pairs.length - LIST} more (--list ${pairs.length})`);
