/**
 * Every place a traveller can pick plans and quotes.
 *
 * Each place in the atlas is quoted on its own for its usual length of stay, for a couple. A place
 * passes when the quote has no "free day" (a day with nothing planned), prices a hotel and at least one outing above
 * zero, and totals above zero. Places that are really an outing of another stop (Jerash, Universal Studios) are
 * planned at that stop and must say so.
 *
 * And every place in the master list (input_files/travel_agency_dataset.json) has a clickable pin on its region map.
 */
import { describe, expect, it } from "vitest";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { CoreBundle, type DestinationBundle, type Route, type VisaRule } from "@retro/core/atlas/schema";
import { generateQuotation, STYLE_FOR_TRAVELLER } from "@retro/core/atlas/engine";
import { QuoteRequest } from "@retro/core/atlas/engine/types";
import { dmcNights, excursionOf } from "@retro/core/atlas/engine/dmc";
import { stayName } from "@retro/core/atlas/sights";

const DIR = path.join("public", "atlas");
const core = CoreBundle.parse(JSON.parse(readFileSync(path.join(DIR, "core.json"), "utf8")));
const routes = (JSON.parse(readFileSync(path.join(DIR, "routes.json"), "utf8")) as { routes: Route[] }).routes;
const visaRules = (JSON.parse(readFileSync(path.join(DIR, "visa.json"), "utf8")) as { rules: VisaRule[] }).rules;
const slugOf = new Map(core.places.map((p) => [p.id, p.slug]));
const summary = new Map(core.placeSummaries.map((s) => [s.placeId, s]));

function bundle(id: string): DestinationBundle | null {
  const file = path.join(DIR, "destinations", `${slugOf.get(id)}.json`);
  return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as DestinationBundle) : null;
}

/**
 * As the planner loads them (lib/atlas/use-quotation.ts): the chosen place and the hub it is planned from, then a
 * second pass with every stop the engine itself added (a gateway night before the flight home).
 */
function quote(placeId: string, nights: number) {
  const req = QuoteRequest.parse({
    placeIds: [placeId], nights, startDate: "2027-02-10", adults: 2, childAges: [], travellerType: "couple",
    tripStyle: STYLE_FOR_TRAVELLER.couple, nationality: "IND", departureCity: "DEL", hotelStar: "3 Star",
    hotelZone: "Central", carrier: "LCC", cabin: "Economy", mealPlan: "breakfast", food: "no-preference",
    pace: "balanced", includeVisa: true, includeInsurance: false, includeFlight: false,
  });
  const bundles = new Map<string, DestinationBundle>();
  const load = (ids: string[]) => ids.forEach((id) => { const b = !bundles.has(id) && bundle(id); if (b) bundles.set(id, b); });
  load([placeId, excursionOf(placeId)?.hub].filter((x): x is string => !!x));
  const run = () => generateQuotation(req, { core, routes, visaRules, bundles, ignorePackageFloor: true });
  const first = run();
  load(first.stays.map((s) => s.placeId));
  return { q: run(), bundles };
}

describe("every location plans and quotes", () => {
  for (const place of core.places) {
    it(place.name, () => {
      // The stop's own usual length (what agents sell, else its file's ideal), not the trip-wide minimum: a trip
      // that is longer than its stops can fill is the planner's "add another stop" prompt, not a broken stop.
      const hub = excursionOf(place.id)?.hub ?? place.id;
      // At least two nights, so there is one full day: on one night alone the airport runs are the whole stay.
      const nights = Math.max(2, dmcNights(hub)?.[1] ?? summary.get(hub)?.idealNights ?? 2);
      const { q, bundles } = quote(place.id, nights);
      const free = q.days.filter((d) => d.isFreeDay).map((d) => d.dayNumber);
      expect(free, `free days at ${place.name} (${nights} nights)`).toEqual([]);
      const total = (c: string) => q.lineItems.filter((l) => l.component === c).reduce((s, l) => s + l.totalInr, 0);
      expect(total("hotel"), "hotel").toBeGreaterThan(0);
      const outings = q.days.flatMap((d) => d.activities).filter((a) => a.clusterId);
      expect(outings.length, "planned outings").toBeGreaterThan(0);
      // A rate card can price a sight at zero on purpose (a walk through a Venice district, Thingvellir, whose
      // entry is free; the trip's car is billed on its own line). Anything else must cost something.
      const freeSights = bundles.get(hub)?.activityRates.some((r) => r.inr === 0);
      if (!freeSights) expect(total("sightseeing"), "sightseeing").toBeGreaterThan(0);
      expect(q.totals.total).toBeGreaterThan(0);
      if (excursionOf(place.id)) expect(q.warnings.some((w) => w.audience === "traveller" && w.level === "info")).toBe(true);
    });
  }
});

describe("every master place has a map pin", () => {
  const master = JSON.parse(readFileSync("input_files/travel_agency_dataset.json", "utf8")) as {
    regions: { countries: { places: string[] }[]; packages?: { places?: string[] }[] }[];
  };
  const names = new Set(master.regions.flatMap((r) => [...r.countries.flatMap((c) => c.places), ...(r.packages ?? []).flatMap((p) => p.places ?? [])]));
  const sameAs = (JSON.parse(readFileSync("content/pin-coords.json", "utf8")) as { sameAs: Record<string, string> }).sameAs;
  const pins = new Set<string>();
  for (const f of readdirSync(path.join("public", "maps")).filter((f) => f.endsWith(".markers.json"))) {
    for (const m of (JSON.parse(readFileSync(path.join("public", "maps", f), "utf8")) as { markers: { name: string; level: number }[] }).markers) {
      pins.add(m.name.toLowerCase()); // a country that is itself a place ("France") is its level-0 pin
    }
  }
  // The master counts some attractions among the places (Universal Studios, Mount Titlis). Those are sights of a
  // real place: planned as a day out from it, pinned and picked as that place, never as a place of their own.
  const sightByName = new Map(core.sights.map((s) => [s.name.toLowerCase(), s]));
  const placeName = new Map(core.places.map((p) => [p.id, p.name]));
  const pinName = (n: string) => {
    const sight = sightByName.get(n.toLowerCase());
    return sight ? placeName.get(sight.hubPlaceId) ?? n : stayName(n);
  };
  it("pins all of them (an attraction through the place it is a day out from)", () => {
    const missing = [...names].filter((n) => !pins.has(pinName(n).toLowerCase()) && !pins.has((sameAs[n] ?? "").toLowerCase()));
    expect(missing).toEqual([]);
  });
  it("matches every master name to a plannable place, or to a sight of one", () => {
    const known = new Set(core.places.map((p) => p.name.toLowerCase()));
    expect([...names].filter((n) => !known.has(stayName(n).toLowerCase()) && !sightByName.has(n.toLowerCase()))).toEqual([]);
    for (const s of core.sights) expect(placeName.has(s.hubPlaceId), `${s.name}'s hub`).toBe(true);
  });
  it("never pins or lists an attraction as a place", () => {
    const sightNames = new Set(core.sights.map((s) => s.name.toLowerCase()));
    expect(core.places.filter((p) => sightNames.has(p.name.toLowerCase())).map((p) => p.name)).toEqual([]);
    expect([...pins].filter((n) => sightNames.has(n))).toEqual([]);
    for (const pkg of core.packages) for (const id of pkg.placeIds) expect(placeName.has(id), `${pkg.name}: ${id}`).toBe(true);
  });
});
