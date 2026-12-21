import { describe, expect, it } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { CoreBundle, type DestinationBundle, type Route, type VisaRule } from "@retro/core/atlas/schema";
import { generateQuotation, STYLE_FOR_TRAVELLER } from "@retro/core/atlas/engine";
import { QuoteRequest } from "@retro/core/atlas/engine/types";

/**
 * Stops priced from a ground handler's tour list (Vietnam, Malaysia, Sri Lanka, Thailand...). The tours are what
 * gets planned; where they cannot fill a usual stay, the destination file's own areas are offered as add-ons, and an
 * add-on-only outing the traveller picks is planned.
 */
const DIR = path.join("public", "atlas");
const core = CoreBundle.parse(JSON.parse(readFileSync(path.join(DIR, "core.json"), "utf8")));
const routes = (JSON.parse(readFileSync(path.join(DIR, "routes.json"), "utf8")) as { routes: Route[] }).routes;
const visaRules = (JSON.parse(readFileSync(path.join(DIR, "visa.json"), "utf8")) as { rules: VisaRule[] }).rules;

/** `loaded` is every destination file the browser has fetched: the stops, and the neighbours worth a day out. */
function quote(placeIds: string[], nights: number, loaded: string[], extra: Partial<QuoteRequest> = {}) {
  const bundles = new Map<string, DestinationBundle>();
  for (const id of new Set([...placeIds, ...loaded])) {
    const file = path.join(DIR, "destinations", `${id}.json`);
    if (existsSync(file)) bundles.set(id, JSON.parse(readFileSync(file, "utf8")));
  }
  const request = QuoteRequest.parse({
    startDate: "2027-01-05", adults: 2, childAges: [], travellerType: "couple", tripStyle: STYLE_FOR_TRAVELLER.couple,
    nationality: "IND", departureCity: "DEL", hotelStar: "3 Star", hotelZone: "Outskirts", carrier: "FSC", cabin: "Economy",
    mealPlan: "breakfast", food: "no-preference", pace: "balanced", includeVisa: false, includeInsurance: false, includeFlight: true,
    placeIds, nights, ...extra,
  });
  return generateQuotation(request, { core, routes, visaRules, bundles, ignorePackageFloor: true });
}
import { tourClusters } from "@retro/core/atlas/engine/dmc";

describe("tour stops", () => {
  it("Hanoi's free day has the city's areas to offer, without planning them unasked", () => {
    const q = quote(["ha-noi"], 4, []);
    expect(q.days.some((d) => d.isFreeDay)).toBe(true);
    const areas = q.suggestions.filter((s) => !s.clusterId?.startsWith("dmc:"));
    expect(areas.length).toBeGreaterThan(3);
    expect(q.days.flatMap((d) => d.activities).every((a) => a.clusterId?.startsWith("dmc:"))).toBe(true);
  });

  it("a picked area is planned and billed: its tickets and a car for the day", () => {
    const q = quote(["ha-noi"], 4, []);
    const area = q.suggestions.find((s) => !s.clusterId?.startsWith("dmc:"))!;
    const p = quote(["ha-noi"], 4, [], { pinnedClusterIds: [area.clusterId!] });
    expect(p.days.some((d) => d.activities.some((a) => a.clusterId === area.clusterId))).toBe(true);
    expect(p.totals.total).toBeGreaterThan(q.totals.total);
    expect(p.lineItems.some((l) => l.component === "local-transport")).toBe(true);
  });

  it("a stop with plenty of tours is unchanged: no areas added", () => {
    const q = quote(["phuket"], 4, []);
    expect(q.suggestions.every((s) => s.clusterId?.startsWith("dmc:") || s.dayTrip)).toBe(true);
  });

  it("an add-on-only tour the traveller picks is planned (it used to be dropped silently)", () => {
    const premium = tourClusters("dubai").find((c) => (c.rank ?? 0) >= 900)!;
    const base = quote(["dubai"], 4, []);
    const p = quote(["dubai"], 4, [], { pinnedClusterIds: [premium.id] });
    expect(p.days.some((d) => d.activities.some((a) => a.clusterId === premium.id))).toBe(true);
    expect(p.totals.total).toBeGreaterThan(base.totals.total);
    expect(base.days.some((d) => d.activities.some((a) => a.clusterId === premium.id))).toBe(false);
  });
});

describe("long trips", () => {
  const MP = ["indore", "bhopal", "jabalpur", "gwalior", "ujjain", "khajuraho", "panna-national-park", "sanchi", "pachmarhi", "satpura-national-park", "pench-national-park", "mandu", "bandhavgarh-and-kanha", "omkareshwar"];
  const long = (q: ReturnType<typeof quote>) => q.warnings.find((w) => /longer than 15/.test(w.message));

  it("keeps every place of the agency's 14-place Madhya Pradesh package", () => {
    const q = quote(MP, 26, []);
    expect(new Set(q.stays.map((s) => s.placeId))).toEqual(new Set(MP));
  });

  it("warns past 15 days, and only then", () => {
    expect(long(quote(MP, 26, []))?.message).toMatch(/27 days/);
    expect(long(quote(["ha-noi"], 14, []))).toBeUndefined(); // 15 days
    expect(long(quote(["ha-noi"], 15, []))).toBeDefined(); // 16 days
  });
});
