import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { CoreBundle, type DestinationBundle, type Route, type VisaRule } from "@retro/core/atlas/schema";
import { generateQuotation, STYLE_FOR_TRAVELLER } from "@retro/core/atlas/engine";
import { QuoteRequest } from "@retro/core/atlas/engine/types";
import { classifyDayTrips, fitDayTripNights } from "@retro/core/atlas/engine/daytrips";

const DIR = path.join("public", "atlas");
const core = CoreBundle.parse(JSON.parse(readFileSync(path.join(DIR, "core.json"), "utf8")));
const routes = (JSON.parse(readFileSync(path.join(DIR, "routes.json"), "utf8")) as { routes: Route[] }).routes;
const visaRules = (JSON.parse(readFileSync(path.join(DIR, "visa.json"), "utf8")) as { rules: VisaRule[] }).rules;

function bundlesFor(placeIds: string[]) {
  const map = new Map<string, DestinationBundle>();
  for (const id of placeIds) {
    const place = core.places.find((p) => p.id === id);
    if (!place) continue;
    try {
      map.set(id, JSON.parse(readFileSync(path.join(DIR, "destinations", `${place.slug}.json`), "utf8")));
    } catch { /* no bundle */ }
  }
  return map;
}

function quote(overrides: Partial<QuoteRequest> & Pick<QuoteRequest, "placeIds" | "nights">) {
  const req = QuoteRequest.parse({
    startDate: "2026-11-15", adults: 2, childAges: [], travellerType: "couple", tripStyle: STYLE_FOR_TRAVELLER.couple,
    nationality: "IND", departureCity: "DEL", hotelStar: "4 Star", hotelZone: "Central", carrier: "FSC", cabin: "Economy",
    mealPlan: "breakfast", food: "no-preference", pace: "balanced", includeVisa: false, includeInsurance: false, includeFlight: false,
    ...overrides,
  });
  return generateQuotation(req, { core, routes, visaRules, bundles: bundlesFor(req.placeIds) });
}

const pts = new Map([
  ["cairo", { lat: 30.044, lon: 31.236 }],
  ["alexandria", { lat: 31.2, lon: 29.918 }],
  ["luxor", { lat: 25.687, lon: 32.64 }],
]);
const classify = (placeIds: string[], stayModes: Record<string, "auto" | "overnight" | "daytrip"> = {}) =>
  classifyDayTrips({
    placeIds, stayModes, nightOverrides: {}, points: pts,
    priority: (id) => ({ cairo: 10, luxor: 5, alexandria: 3 })[id] ?? 0,
    leg: (a, b) => ({ km: a === "cairo" && b === "alexandria" ? 180 : 500, oneWayMinutes: a === "cairo" && b === "alexandria" ? 140 : 600 }),
  });

describe("classifyDayTrips", () => {
  it("makes a stop near the hub a day trip by default", () => {
    const d = classify(["cairo", "alexandria"]);
    expect(d.dayTrips.get("alexandria")).toBe("cairo");
  });
  it("keeps the arrival hub as a base even when it was picked second", () => {
    const d = classify(["alexandria", "cairo"]);
    expect(d.dayTrips.get("alexandria")).toBe("cairo");
    expect(d.dayTrips.has("cairo")).toBe(false);
  });
  it("lets the traveller force an overnight stay", () => {
    const d = classify(["cairo", "alexandria"], { alexandria: "overnight" });
    expect(d.dayTrips.size).toBe(0);
    expect(d.eligible.has("alexandria")).toBe(true);
  });
  it("never makes a far stop a day trip and does not offer the choice", () => {
    const d = classify(["cairo", "luxor"], { luxor: "daytrip" });
    expect(d.dayTrips.size).toBe(0);
    expect(d.eligible.has("luxor")).toBe(false);
    expect(d.blocked.get("luxor")).toMatch(/200 km/);
  });
  it("rejects a day trip whose round trip is longer than six hours", () => {
    const d = classifyDayTrips({
      placeIds: ["cairo", "alexandria"], stayModes: {}, nightOverrides: {}, points: pts,
      priority: (id) => (id === "cairo" ? 2 : 1), leg: () => ({ km: 190, oneWayMinutes: 200 }),
    });
    expect(d.dayTrips.size).toBe(0);
  });
});

describe("fitDayTripNights", () => {
  it("gives a base a free day for each day trip", () => {
    const fit = fitDayTripNights(["cairo", "luxor"], new Map([["cairo", 1], ["luxor", 3]]), new Map([["alexandria", "cairo"]]), () => 100);
    expect(fit.nights.get("cairo")).toBe(2);
    expect(fit.nights.get("luxor")).toBe(2);
  });
  it("turns the farthest day trip back into an overnight when no night can be spared", () => {
    const fit = fitDayTripNights(["cairo"], new Map([["cairo", 1]]), new Map([["alexandria", "cairo"]]), () => 100);
    expect(fit.demoted).toEqual(["alexandria"]);
  });
});

describe("Cairo and Alexandria quote", () => {
  const q = quote({ placeIds: ["cairo", "alexandria"], nights: 4 });

  it("has a hotel in Cairo only, with every night there", () => {
    expect(q.stays.map((s) => s.placeId)).toEqual(["cairo"]);
    expect(q.stays[0].nights).toBe(4);
    expect(q.days.filter((d) => d.hotelPlaceId === "alexandria")).toHaveLength(0);
  });

  it("spends one of the days in Alexandria and sleeps in Cairo that night", () => {
    const trip = q.days.filter((d) => d.dayTrip?.tripPlaceId === "alexandria");
    expect(trip).toHaveLength(1);
    expect(trip[0].hotelPlaceId).toBe("cairo");
    expect(trip[0].activities.length).toBeGreaterThan(0);
    expect(q.days).toHaveLength(5);
  });

  it("uses the fastest road or rail time, about 5 hours there and back, and leaves at least 4 hours on site", () => {
    const day = q.days.find((d) => d.dayTrip?.tripPlaceId === "alexandria")!;
    expect(day.dayTrip!.roundTripMinutes).toBeLessThanOrEqual(300);
    expect(day.budgetHours).toBeGreaterThanOrEqual(4);
  });

  it("bills no Alexandria hotel but does bill the road to it", () => {
    const hotels = q.lineItems.filter((l) => l.component === "hotel");
    expect(hotels.every((l) => !/alexandria/i.test(l.label))).toBe(true);
    expect(q.lineItems.some((l) => /Day trip/i.test(l.label))).toBe(true);
  });

  it("offers the overnight choice on Alexandria only", () => {
    const alex = q.stayChoices?.find((c) => c.placeId === "alexandria");
    const cairo = q.stayChoices?.find((c) => c.placeId === "cairo");
    expect(alex).toMatchObject({ mode: "daytrip", canToggle: true, baseId: "cairo" });
    expect(cairo?.canToggle).toBe(false);
  });

  it("gives Alexandria a hotel when asked to", () => {
    const o = quote({ placeIds: ["cairo", "alexandria"], nights: 4, stayModes: { alexandria: "overnight" } });
    expect([...new Set(o.stays.map((s) => s.placeId))].sort()).toEqual(["alexandria", "cairo"]);
    expect(o.days.some((d) => d.dayTrip)).toBe(false);
  });

  it("keeps a far stop as an overnight and visits Alexandria from Cairo", () => {
    const f = quote({ placeIds: ["luxor", "alexandria", "cairo"], nights: 6 });
    expect(f.stays.map((s) => s.placeId).sort()).toEqual(["cairo", "luxor"]);
    const trip = f.days.find((d) => d.dayTrip?.tripPlaceId === "alexandria");
    expect(trip?.placeId).toBe("cairo");
  });
});
