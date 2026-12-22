import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { CoreBundle, type DestinationBundle, type Route, type VisaRule } from "@retro/core/atlas/schema";
import { generateQuotation, STYLE_FOR_TRAVELLER } from "@retro/core/atlas/engine";
import { QuoteRequest } from "@retro/core/atlas/engine/types";

/**
 * A trip inside India is planned like a trip abroad: every order and every pair of airports is scored, and the trip
 * may fly in at one end of the country and home from the other. The case that prompted it: Ladakh with Srinagar,
 * which the sequencer used to run as Leh-out-and-back-to-Leh through one port.
 */
const DIR = path.join("public", "atlas");
const core = CoreBundle.parse(JSON.parse(readFileSync(path.join(DIR, "core.json"), "utf8")));
const routes = (JSON.parse(readFileSync(path.join(DIR, "routes.json"), "utf8")) as { routes: Route[] }).routes;
const visaRules = (JSON.parse(readFileSync(path.join(DIR, "visa.json"), "utf8")) as { rules: VisaRule[] }).rules;

const LADAKH = ["leh", "pangong-lake", "hanle", "tso-moriri", "manali", "jispa", "srinagar", "kargil"];

function quote(placeIds: string[], nights: number, extra: Partial<QuoteRequest> = {}) {
  const bundles = new Map<string, DestinationBundle>();
  for (const id of placeIds) {
    try { bundles.set(id, JSON.parse(readFileSync(path.join(DIR, "destinations", `${id}.json`), "utf8"))); } catch { /* none */ }
  }
  const request = QuoteRequest.parse({
    startDate: "2027-01-15", adults: 2, childAges: [], travellerType: "couple", tripStyle: STYLE_FOR_TRAVELLER.couple,
    nationality: "IND", departureCity: "DEL", hotelStar: "4 Star", hotelZone: "Central", carrier: "FSC", cabin: "Economy",
    mealPlan: "breakfast", food: "no-preference", pace: "balanced", includeVisa: false, includeInsurance: false, includeFlight: true,
    placeIds, nights, ...extra,
  });
  return generateQuotation(request, { core, routes, visaRules, bundles, ignorePackageFloor: true });
}

describe("domestic route planning: Ladakh with Srinagar", () => {
  const q = quote(LADAKH, 16);
  // The loop the sequencer used to build: in and out of Leh, finishing Srinagar and Kargil then driving back.
  const loop = quote(LADAKH, 16, { placeOrder: ["leh", "pangong-lake", "hanle", "tso-moriri", "manali", "jispa", "srinagar", "kargil", "leh"] });
  const ids = q.stays.map((s) => s.placeId);

  it("offers the route board: the quotation carries a route plan with ranked candidates", () => {
    expect(q.routePlan).toBeDefined();
    expect(q.routePlan!.candidates.length).toBeGreaterThan(1);
  });

  it("travels one way through the region instead of returning to Leh", () => {
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids[0]).toBe("srinagar");
    expect(ids[ids.length - 1]).not.toBe("leh");
  });

  it("flies in at one airport and home from another, and says so", () => {
    expect(q.portOfEntry?.exit).toBeDefined();
    expect(q.portOfEntry!.exit!.code).not.toBe(q.portOfEntry!.code);
    expect(q.routePlan!.candidates.find((c) => c.id === q.routePlan!.currentId)!.openJaw).toBe(true);
  });

  it("bills two one-way tickets named for both airports", () => {
    const fare = q.lineItems.find((l) => /home from/.test(l.label));
    expect(fare).toBeDefined();
    expect(fare!.label).toMatch(/Delhi to .*home from/);
  });

  it("goes up the way published circuits do: Srinagar, Kargil, Leh, and Leh before the high lakes", () => {
    const at = (id: string) => ids.indexOf(id);
    expect(at("srinagar")).toBeLessThan(at("kargil"));
    expect(at("kargil")).toBeLessThan(at("leh"));
    expect(at("leh")).toBeLessThan(at("pangong-lake"));
    expect(at("leh")).toBeLessThan(at("tso-moriri"));
    expect(at("jispa")).toBeLessThan(at("manali"));
  });

  it("is cheaper per night than the old one-port loop", () => {
    expect(loop.portOfEntry?.exit).toBeUndefined();
    // The one-way trip ends 8 hours from Chandigarh, so it carries one more night near the airport (agency rule).
    const perNight = (x: typeof q) => x.totals.total / x.stays.reduce((n, st) => n + st.nights, 0);
    expect(perNight(q)).toBeLessThan(perNight(loop));
    expect(q.stays[q.stays.length - 1].placeId).toBe("chandigarh");
  });

  it("keeps a hand-set order and flies in and out of that order's own ends", () => {
    const manual = quote(LADAKH, 16, { placeOrder: ["leh", "pangong-lake", "hanle", "tso-moriri", "jispa", "manali", "kargil", "srinagar"] });
    expect(manual.stays.map((s) => s.placeId)).toEqual(["leh", "pangong-lake", "hanle", "tso-moriri", "jispa", "manali", "kargil", "srinagar"]);
    expect(manual.portOfEntry?.code).toBe("IXL");
    expect(manual.portOfEntry?.exit?.code).toBe("SXR");
  });
});

describe("domestic route planning leaves port-and-spoke trips alone", () => {
  it("still builds Arunachal around Guwahati, in and out of the same airport", () => {
    const q = quote(["tawang", "guwahati", "dirang"], 7, { startDate: "2026-12-05" });
    expect(q.portOfEntry?.code).toBe("GAU");
    expect(q.portOfEntry?.exit).toBeUndefined();
    expect(q.stays[0].placeId).toBe("guwahati");
    expect(q.stays[q.stays.length - 1].placeId).toBe("guwahati");
  });
});
