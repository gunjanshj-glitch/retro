import { describe, expect, it } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { CoreBundle, type DestinationBundle, type Route, type VisaRule } from "@retro/core/atlas/schema";
import { generateQuotation, STYLE_FOR_TRAVELLER } from "@retro/core/atlas/engine";
import { QuoteRequest } from "@retro/core/atlas/engine/types";

/**
 * Day trips in the quote (spec: docs/superpowers/specs/2026-12-20-single-stop-addons-day-trips.md). A stop
 * offers a day out to a nearby place as an add-on, never planned unasked; once pinned it takes a whole full day,
 * the hotel stays put, and the bill shows what is seen and the car that gets them there.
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
const dayTripTo = (q: ReturnType<typeof quote>, placeId: string) => q.suggestions.find((s) => s.dayTrip?.placeId === placeId);
const GOA = ["north-goa", "south-goa"];

describe("day trips from a single stop", () => {
  it("offers nearby places as add-ons on a stay with free days, without planning them unasked", () => {
    const q = quote(["panaji"], 5, GOA);
    expect(q.days.some((d) => d.isFreeDay)).toBe(true);
    const north = dayTripTo(q, "north-goa");
    expect(north).toMatchObject({ title: "Day trip to North Goa" });
    expect(north!.attractions.length).toBeGreaterThan(0);
    expect(q.days.flatMap((d) => d.activities).some((a) => a.dayTrip)).toBe(false);
    // The free-day warning points at the day trips rather than at shortening the stay.
    expect(q.warnings.some((w) => /free day/.test(w.message) && /day trip/.test(w.message))).toBe(true);
  });

  it("runs in the trip's car and driver by the day where there is one, so the car adds nothing", () => {
    const north = dayTripTo(quote(["panaji"], 5, GOA), "north-goa")!;
    expect(north.dayTrip).toMatchObject({ carIncluded: true, carPerPersonInr: 0 });
  });

  it("takes a whole full day once pinned, with the hotel kept at the stop", () => {
    const offer = dayTripTo(quote(["panaji"], 5, GOA), "north-goa")!;
    const q = quote(["panaji"], 5, GOA, { pinnedClusterIds: [offer.clusterId!], clusterDays: { [offer.clusterId!]: 3 } });
    const day = q.days.find((d) => d.dayNumber === 3)!;
    expect(day.activities.map((a) => a.title)).toEqual(["Day trip to North Goa"]);
    expect(day.hotelPlaceId).toBe("panaji");
    expect(day.notes.join(" ")).toMatch(/each way, back in Panaji for the night/);
    expect(dayTripTo(q, "north-goa")).toBeUndefined();
  });

  it("never goes on an arrival day, and says why", () => {
    const offer = dayTripTo(quote(["panaji"], 5, GOA), "north-goa")!;
    const q = quote(["panaji"], 5, GOA, { pinnedClusterIds: [offer.clusterId!], clusterDays: { [offer.clusterId!]: 1 } });
    expect(q.days[0].activities.some((a) => a.dayTrip)).toBe(false);
    expect(q.warnings.some((w) => /needs a whole day, and day 1/.test(w.message))).toBe(true);
  });

  it("brings and bills its own car where the trip has no car by the day", () => {
    const offer = dayTripTo(quote(["dubai"], 4, ["sharjah"]), "sharjah")!;
    expect(offer.dayTrip!.carIncluded).toBe(false);
    expect(offer.dayTrip!.carPerPersonInr).toBeGreaterThan(0);
    expect(offer.pricePerPersonInr).toBeGreaterThanOrEqual(offer.dayTrip!.carPerPersonInr);

    const without = quote(["dubai"], 4, ["sharjah"]);
    const pinned = quote(["dubai"], 4, ["sharjah"], { pinnedClusterIds: [offer.clusterId!] });
    const car = pinned.lineItems.find((l) => l.label === "Day trip to Sharjah — car & driver");
    expect(car).toMatchObject({ source: "estimated" });
    expect(pinned.totals.total).toBeGreaterThan(without.totals.total);
  });

  it("offers nothing it cannot plan: a neighbour whose file is not loaded, or one that is already a stop", () => {
    expect(quote(["panaji"], 5, []).suggestions.some((s) => s.dayTrip)).toBe(false);
    expect(dayTripTo(quote(["panaji", "north-goa"], 6, GOA), "north-goa")).toBeUndefined();
  });

  it("does not offer a place the stop's own outings already go to, but still reaches the ones beyond", () => {
    // Patna's own "Nalanda and Rajgir" outing already visits both; Vaishali and Bodh Gaya are further out.
    const loaded = ["vaishali", "nalanda", "rajgir", "bodh-gaya"];
    const balanced = quote(["patna"], 5, loaded).suggestions.filter((s) => s.dayTrip).map((s) => s.dayTrip!.placeId);
    expect(balanced).toEqual(["vaishali"]);
    // Bodh Gaya is three hours each way: only on a packed pace.
    const packed = quote(["patna"], 5, loaded, { pace: "packed" }).suggestions.filter((s) => s.dayTrip).map((s) => s.dayTrip!.placeId);
    expect(packed).toEqual(["vaishali", "bodh-gaya"]);
  });
});
