import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { generateQuotation } from "@retro/core/atlas/engine";
import { completeRequest, defaultRequest } from "../../mobile/src/features/planner/request";

/**
 * The phone planner's request must be priceable as it is: the app's own starting request used to lack fields the
 * engine reads (placeOrder, clusterDays...), so every quote on the phone failed with "Could not price this trip".
 */
const DIR = path.join("public", "atlas");
const read = (p: string) => JSON.parse(readFileSync(path.join(DIR, p), "utf8"));
const core = read("core.json");
const routes = read("routes.json").routes;
const visaRules = read("visa.json").rules;
const bundles = new Map([["jaipur", read("destinations/jaipur.json")]]);

describe("phone planner request", () => {
  it("prices a trip from the app's starting request with one place picked", () => {
    const q = generateQuotation({ ...defaultRequest(), placeIds: ["jaipur"] }, { core, routes, visaRules, bundles });
    expect(q.totals.total).toBeGreaterThan(0);
    expect(q.days).toHaveLength(7);
  });

  it("starts with no places, and still carries every field the engine reads", () => {
    const r = defaultRequest();
    expect(r.placeIds).toEqual([]);
    expect(r.placeOrder).toEqual([]);
    expect(r.clusterDays).toEqual({});
  });

  it("repairs a draft saved by an older version, which lacks the newer fields", () => {
    const old = { placeIds: ["jaipur"], nights: 4, startDate: "2027-02-03", adults: 2, childAges: [], travellerType: "couple", tripStyle: "romantic",
      nationality: "IND", departureCity: "DEL", hotelStar: "4 Star", hotelZone: "Central", carrier: "FSC", cabin: "Economy",
      mealPlan: "breakfast", food: "no-preference", pace: "balanced", includeVisa: false, includeInsurance: false, includeFlight: false } as const;
    const q = generateQuotation(completeRequest(old as never), { core, routes, visaRules, bundles });
    expect(q.stays[0]).toMatchObject({ placeId: "jaipur", nights: 4 });
  });
});
