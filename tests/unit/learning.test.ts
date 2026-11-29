/**
 * The learning loop: the agency corrects a quote, sends it, and the next quote for the same or an
 * overlapping trip moves towards what the agency did, without ever learning flights or hotels, without
 * learning from lines the agency left alone, and without overriding what an admin sets on the new quote.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { CoreBundle, type DestinationBundle, type Route, type VisaRule } from "@retro/core/atlas/schema";
import { generateQuotation, STYLE_FOR_TRAVELLER } from "@retro/core/atlas/engine";
import { QuoteRequest, type Quotation } from "@retro/core/atlas/engine/types";
import {
  aggregateLearning, extractLearning, lineLearningKey, scaleNights, type LearnedGuidance, type LearningRecord,
} from "@retro/core/atlas/engine/learning";

const DIR = path.join("public", "atlas");
const core = CoreBundle.parse(JSON.parse(readFileSync(path.join(DIR, "core.json"), "utf8")));
const routes = (JSON.parse(readFileSync(path.join(DIR, "routes.json"), "utf8")) as { routes: Route[] }).routes;
const visaRules = (JSON.parse(readFileSync(path.join(DIR, "visa.json"), "utf8")) as { rules: VisaRule[] }).rules;

function bundlesFor(placeIds: string[]): Map<string, DestinationBundle> {
  const map = new Map<string, DestinationBundle>();
  for (const id of placeIds) {
    const place = core.places.find((p) => p.id === id);
    if (!place) continue;
    try {
      map.set(id, JSON.parse(readFileSync(path.join(DIR, "destinations", `${place.slug}.json`), "utf8")));
    } catch {
      /* none */
    }
  }
  return map;
}

const TRIP = ["bangkok", "pattaya", "phuket"];

function request(overrides: Partial<QuoteRequest> = {}): QuoteRequest {
  return QuoteRequest.parse({
    placeIds: TRIP, nights: 7, startDate: "2027-01-12", adults: 2, childAges: [], travellerType: "couple",
    tripStyle: STYLE_FOR_TRAVELLER.couple, nationality: "IND", departureCity: "CCU", hotelStar: "4 Star",
    hotelZone: "Central", carrier: "LCC", cabin: "Economy", mealPlan: "breakfast", food: "no-preference",
    pace: "balanced", includeVisa: true, includeInsurance: false, includeFlight: true, ...overrides,
  });
}

const quote = (req: QuoteRequest, learned?: LearnedGuidance | null): Quotation =>
  generateQuotation(req, { core, routes, visaRules, bundles: bundlesFor(req.placeIds), ignorePackageFloor: true, learned });

const line = (q: Quotation, pred: (l: Quotation["lineItems"][number]) => boolean) => q.lineItems.find(pred);

/** What an agency would do to this trip: a route of its own, then a real airport rate, a tour dropped, a ferry added. */
function agencyEdit(): { req: QuoteRequest; q: Quotation } {
  const replanned = request({ placeOrder: ["phuket", "pattaya", "bangkok"], nightOverrides: { phuket: 3, pattaya: 2, bangkok: 2 } });
  const first = quote(replanned);
  const airport = line(first, (l) => l.component === "airport-transfer")!;
  const tour = line(first, (l) => l.component === "sightseeing")!;
  const hotel = line(first, (l) => l.component === "hotel")!;
  const req = {
    ...replanned,
    lineOverrides: {
      [airport.key]: { unitPriceInr: airport.unitPriceInr + 700 },
      // A hotel the agency got cheaper this time: must never be learned.
      [hotel.key]: { unitPriceInr: Math.round(hotel.unitPriceInr * 0.5) },
    },
    excludedLineKeys: [tour.key],
    customLines: [{ id: "ferry", component: "intercity-transport" as const, label: "Speedboat to Phi Phi pier", quantity: 2, unitPriceInr: 900 }],
  };
  return { req, q: quote(req) };
}

function recordFrom(edit: { req: QuoteRequest; q: Quotation }, packageInr?: number, at = "2026-11-20T10:00:00Z"): LearningRecord {
  return extractLearning(edit.req, edit.q, packageInr ?? edit.q.totals.total, at);
}

describe("what is learned from a sent quote", () => {
  const base = quote(request());
  const edit = agencyEdit();
  const rec = recordFrom(edit);

  it("keeps the rates the agency typed over, but never a hotel or a flight", () => {
    expect(rec.lines.map((l) => l.component)).toEqual(["airport-transfer"]);
    expect(rec.lines[0].adminUnitInr - rec.lines[0].engineUnitInr).toBe(700);
  });

  it("keeps the lines it switched off, the charges it added and the way it planned the trip", () => {
    expect(rec.excludedKeys.length).toBe(1);
    expect(rec.customLines).toEqual([{ component: "intercity-transport", label: "Speedboat to Phi Phi pier", unitPriceInr: 900, quantityPerPax: 1 }]);
    expect(rec.structure.order).toEqual(["phuket", "pattaya", "bangkok"]);
    expect(rec.structure.nights).toEqual({ phuket: 3, pattaya: 2, bangkok: 2 });
  });

  it("learns nothing from a line the agency left alone", () => {
    const untouched = recordFrom({ req: request(), q: base });
    expect(untouched.lines).toHaveLength(0);
    expect(untouched.excludedKeys).toHaveLength(0);
    expect(untouched.landFactor).toBeCloseTo(1, 2);
  });

  it("reads a pinned package price as a land factor, leaving flights and hotels out of it", () => {
    const pinned = recordFrom({ req: request(), q: base }, base.totals.total + 10000);
    expect(pinned.landFactor).toBeGreaterThan(1.05);
  });

  it("strips day numbers from a line's identity", () => {
    expect(lineLearningKey({ component: "local-transport", label: "Sightseeing transfers — Bangkok, day 3" }))
      .toBe(lineLearningKey({ component: "local-transport", label: "Sightseeing transfers — Bangkok, day 5" }));
  });
});

describe("the next quote for the same trip", () => {
  const base = quote(request());
  const edit = agencyEdit();
  const guidance = aggregateLearning([recordFrom(edit)], TRIP, new Date("2026-11-29T00:00:00Z"));
  const next = quote(request(), guidance);

  it("moves the agency-controlled rates most of the way to the agency's figure", () => {
    const was = line(quote(request(), { ...guidance, rates: {}, excludeKeys: {}, customLines: [], landFactor: 1 }), (l) => l.component === "airport-transfer")!;
    const now = line(next, (l) => l.key === was.key)!;
    expect(now.learned?.kind).toBe("rate");
    expect(now.unitPriceInr).toBeGreaterThan(was.unitPriceInr + 400);
    expect(now.unitPriceInr).toBeLessThanOrEqual(was.unitPriceInr + 700);
  });

  it("switches off what the agency switched off, and adds the charge it added", () => {
    expect(next.excludedLineItems?.some((l) => l.learned?.kind === "excluded")).toBe(true);
    expect(line(next, (l) => l.label === "Speedboat to Phi Phi pier")?.totalInr).toBe(1800);
  });

  it("plans the trip the way the agency did", () => {
    expect(next.stays.map((s) => s.placeId)).toEqual(["phuket", "pattaya", "bangkok"]);
    expect(next.learning?.structureFrom).toBe("2026-11-20T10:00:00Z");
  });

  it("never touches hotels or flights", () => {
    for (const l of next.lineItems.filter((x) => x.component === "hotel" || x.component === "flight")) {
      expect(l.learned).toBeUndefined();
    }
  });

  it("scales the agency's night split to a longer trip", () => {
    expect(scaleNights({ phuket: 3, pattaya: 2, bangkok: 2 }, TRIP, 10)).toEqual({ phuket: 4, pattaya: 3, bangkok: 3 });
  });

  it("lets the admin's own figure win over what was learned", () => {
    const airport = line(next, (l) => l.component === "airport-transfer")!;
    const own = quote(request({ lineOverrides: { [airport.key]: { unitPriceInr: 1234 } } }), guidance);
    expect(line(own, (l) => l.key === airport.key)!.unitPriceInr).toBe(1234);
  });

  it("can be ignored line by line, or for the whole quote", () => {
    const airport = line(quote(request(), { ...guidance, rates: {}, excludeKeys: {}, customLines: [], landFactor: 1 }), (l) => l.component === "airport-transfer")!;
    const optOut = quote(request({ learningOptOutKeys: [lineLearningKey(airport)] }), guidance);
    expect(line(optOut, (l) => l.key === airport.key)!.unitPriceInr).toBe(airport.unitPriceInr);
    const off = quote(request({ useLearning: false }), guidance);
    expect(off.totals.total).toBe(base.totals.total);
    expect(off.learning).toBeUndefined();
  });

  it("does not compound: a learned quote the agency accepts as is teaches nothing new", () => {
    const accepted = extractLearning(request(), next, next.totals.total, "2026-11-28T10:00:00Z");
    expect(accepted.lines).toHaveLength(0);
  });

  it("uses a trip through the same place for its line rates, even with other stops", () => {
    const other = aggregateLearning([recordFrom(edit)], ["bangkok", "pattaya"], new Date("2026-11-29T00:00:00Z"));
    // The airport line is named after Phuket in the agency's edit, so a Bangkok-Pattaya trip only shares
    // lines with matching labels; it never takes the Phuket trip's route or charges.
    expect(other.structure).toBeNull();
    expect(other.customLines).toHaveLength(0);
  });

  it("weights recent decisions above old ones", () => {
    const old = { ...recordFrom(edit, undefined, "2024-01-01T00:00:00Z"), lines: recordFrom(edit).lines.map((l) => ({ ...l, adminUnitInr: l.engineUnitInr + 5000 })) };
    const recent = recordFrom(edit, undefined, "2026-11-25T00:00:00Z");
    const g = aggregateLearning([old, recent], TRIP, new Date("2026-11-29T00:00:00Z"));
    const rate = Object.values(g.rates)[0];
    const recentFigure = recent.lines[0].adminUnitInr;
    expect(Math.abs(rate.unitInr! - recentFigure)).toBeLessThan(5000 / 2);
  });
});

describe("outings the agency adds by hand", () => {
  it("plans and prices an outing that is not in the catalogue, on the day asked", () => {
    const q = quote(request({
      includeFlight: false,
      customOutings: [{ id: "cook", placeId: "bangkok", title: "Thai cooking class with market visit", hours: 4, pricePerPersonInr: 2600, day: 3 }],
    }));
    const day = q.days.find((d) => d.activities.some((a) => a.clusterId === "custom:cook"))!;
    expect(day.dayNumber).toBe(3);
    const l = line(q, (x) => x.label.startsWith("Thai cooking class"))!;
    expect(l.unitPriceInr).toBe(2600);
  });
});
