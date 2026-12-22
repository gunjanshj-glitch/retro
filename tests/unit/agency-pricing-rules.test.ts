/**
 * The agency's own figures for two real test trips (a 4-adult + 1-child Rajasthan loop and a 3-adult
 * Vietnam circuit), written down as assertions so the engine cannot drift away from them again.
 *
 * The same engine and the same content files price the website and the phone app, so this is the one
 * place those figures are checked for both.
 */
import { excursionOf } from "@retro/core/atlas/engine/dmc";
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { CoreBundle, type DestinationBundle, type Route, type VisaRule } from "@retro/core/atlas/schema";
import { generateQuotation } from "@retro/core/atlas/engine";
import { QuoteRequest } from "@retro/core/atlas/engine/types";
import { indiaGroundApplies, indiaVehicle, longLegMultiple } from "@retro/core/atlas/engine/pricing";
import { componentBreakdown } from "@retro/core/quote-pricing";

const DIR = path.join("public", "atlas");
const core = CoreBundle.parse(JSON.parse(readFileSync(path.join(DIR, "core.json"), "utf8")));
const routes = (JSON.parse(readFileSync(path.join(DIR, "routes.json"), "utf8")) as { routes: Route[] }).routes;
const visaRules = (JSON.parse(readFileSync(path.join(DIR, "visa.json"), "utf8")) as { rules: VisaRule[] }).rules;

function quote(over: Partial<QuoteRequest> & Pick<QuoteRequest, "placeIds" | "nights">) {
  const req = QuoteRequest.parse({
    startDate: "2026-12-20", adults: 2, childAges: [], travellerType: "family", tripStyle: "family",
    nationality: "IND", departureCity: "CCU", hotelStar: "3 Star", hotelZone: "Central", carrier: "LCC",
    cabin: "Economy", mealPlan: "breakfast", food: "no-preference", pace: "balanced",
    includeVisa: false, includeInsurance: false, includeFlight: false, ...over,
  });
  const bundles = new Map<string, DestinationBundle>();
  for (const id of req.placeIds) {
    const place = core.places.find((p) => p.id === id)!;
    try { bundles.set(id, JSON.parse(readFileSync(path.join(DIR, "destinations", `${place.slug}.json`), "utf8"))); } catch { /* no content file */ }
  }
  return generateQuotation(req, { core, routes, visaRules, bundles });
}
const sum = (q: ReturnType<typeof quote>, component: string) =>
  q.lineItems.filter((l) => l.component === component).reduce((a, l) => a + l.totalInr, 0);

const RAJASTHAN = { placeIds: ["jaipur", "bikaner", "jaisalmer", "jodhpur"], nights: 7, adults: 4, childAges: [8] };

describe("India: one all-in vehicle per day", () => {
  it("picks the class by party size at the agency's day rates", () => {
    expect(indiaVehicle(2)).toMatchObject({ label: "Sedan", dayRateInr: 4500, count: 1 });
    expect(indiaVehicle(5)).toMatchObject({ label: expect.stringContaining("SUV"), dayRateInr: 5500, count: 1 });
    expect(indiaVehicle(10)).toMatchObject({ label: expect.stringContaining("Tempo"), dayRateInr: 7500, count: 1 });
    expect(indiaVehicle(30)).toMatchObject({ label: expect.stringContaining("Bus"), dayRateInr: 9000, count: 1 });
    expect(indiaVehicle(50)).toMatchObject({ dayRateInr: 9000, count: 2 });
  });

  it("follows the agency's table: 2-3 Sedan, 4-7 SUV, 8-24 Tempo Traveller, 25-40 Bus", () => {
    const at = (n: number) => indiaVehicle(n)!;
    expect([at(3).label, at(4).label, at(7).label]).toEqual(["Sedan", expect.stringContaining("SUV"), expect.stringContaining("SUV")]);
    expect(at(8).label).toContain("Tempo");
    expect(at(24)).toMatchObject({ count: 1, dayRateInr: 7500 });
    expect(at(25).label).toContain("Bus");
    expect(at(40)).toMatchObject({ count: 1, dayRateInr: 9000 });
  });

  it("Gujarat 15 nights for a group of 10 lands on the brochure's 65,000 a head, a couple pays more", () => {
    const gujarat = ["ahmedabad", "surat", "vadodara", "rajkot", "bhavnagar", "gandhinagar", "bhuj", "dhordo"];
    const group = quote({ placeIds: gujarat, nights: 15, adults: 10, travellerType: "friends", hotelZone: "Outskirts" });
    const couple = quote({ placeIds: gujarat, nights: 15, adults: 2, travellerType: "couple", hotelZone: "Outskirts" });
    expect(group.totals.perPerson).toBeGreaterThan(62_000);
    expect(group.totals.perPerson).toBeLessThan(71_500);
    // The group sits on the brochure floor, so a couple's premium is smaller than at the old 40,000 brochure.
    expect(couple.totals.perPerson).toBeGreaterThan(group.totals.perPerson * 1.15);
  });

  it("charges 5 travellers an SUV for each of the 8 days, and nothing else for road transport", () => {
    const q = quote({ ...RAJASTHAN, mealPlan: "half-board" });
    const vehicle = q.lineItems.filter((l) => l.component === "ground-transport");
    expect(vehicle).toHaveLength(1);
    expect(vehicle[0]).toMatchObject({ quantity: 8, unitPriceInr: 5500, totalInr: 44000 });
    // Airport runs, sightseeing and the drives between cities are all inside that one line.
    for (const c of ["airport-transfer", "local-transport", "intercity-transport"]) expect(sum(q, c)).toBe(0);
  });

  it("makes the road the default between Indian cities and shows it as included", () => {
    const q = quote(RAJASTHAN);
    const legs = q.days.filter((d) => d.isTransferDay && d.transfer && d.transfer.mode !== "transfer").map((d) => d.transfer!);
    expect(legs.length).toBe(3);
    for (const leg of legs) {
      expect(leg.mode).toBe("private_vehicle");
      expect(leg.includedInVehicle).toBe(true);
      expect(leg.priceInr).toBe(0);
    }
  });

  it("still bills a leg the traveller moves to a train, on top of the vehicle", () => {
    const base = quote(RAJASTHAN);
    const second = base.days.find((d) => d.isTransferDay && d.transfer?.alternatives.some((a) => a.mode === "train"))!;
    const q = quote({ ...RAJASTHAN, legModes: { [second.placeId]: "train" } });
    expect(sum(q, "intercity-transport")).toBeGreaterThan(0);
    expect(sum(q, "ground-transport")).toBe(44000);
  });

  it("doubles and triples the day for a drive that swallows the day", () => {
    expect(longLegMultiple(5 * 60)).toBe(1);
    expect(longLegMultiple(8 * 60)).toBe(1);
    expect(longLegMultiple(9 * 60)).toBe(2);
    expect(longLegMultiple(15 * 60)).toBe(3);
    expect(longLegMultiple(null)).toBe(1);
  });

  it("applies only when every stop is in India", () => {
    expect(indiaGroundApplies(core, ["jaipur", "jodhpur"])).toBe(true);
    expect(indiaGroundApplies(core, ["jaipur", "kathmandu"])).toBe(false);
    expect(indiaGroundApplies(core, ["ha-noi"])).toBe(false);
    expect(indiaGroundApplies(core, [])).toBe(false);
    const abroad = quote({ placeIds: ["ha-noi", "danang"], nights: 5 });
    expect(sum(abroad, "ground-transport")).toBe(0);
    expect(sum(abroad, "airport-transfer")).toBeGreaterThan(0);
  });
});

describe("India: meals at the agency's per-meal price", () => {
  it("prices 7 dinners for 4 adults and a child inside the agency's 17,500-28,000", () => {
    const q = quote({ ...RAJASTHAN, mealPlan: "half-board" });
    const meals = sum(q, "meals");
    expect(meals).toBeGreaterThanOrEqual(17500);
    expect(meals).toBeLessThanOrEqual(28000);
    // Not the 1,09,344 the workbook template produced.
    expect(meals).toBeLessThan(40000);
  });

  it("uses INR 650 a head at 3 Star and scales up with the hotel class", () => {
    const at = (hotelStar: "3 Star" | "4 Star" | "5 Star") =>
      quote({ ...RAJASTHAN, hotelStar, mealPlan: "half-board" }).lineItems.find((l) => l.component === "meals")!.unitPriceInr;
    expect(at("3 Star")).toBe(650);
    expect(at("4 Star")).toBeGreaterThan(650);
    expect(at("5 Star")).toBeGreaterThan(at("4 Star"));
  });

  it("charges nothing for meals on a breakfast-only plan", () => {
    expect(sum(quote(RAJASTHAN), "meals")).toBe(0);
  });
});

describe("Vietnam: Ha Noi, Danang, Hochiminh, Phu Quoc", () => {
  const VIETNAM = {
    placeIds: ["ha-noi", "danang", "hochiminh", "phu-quoc"], nights: 10, startDate: "2027-04-17", adults: 3,
    hotelStar: "4 Star" as const, includeFlight: true, includeVisa: true,
  };

  it("serves Danang from its own airport, so no 628 km link to Hanoi is billed", () => {
    expect(core.placeAirports["danang"].iata).toBe("DAD");
    expect(core.placeAirports["phuket"].iata).toBe("HKT");
    const q = quote(VIETNAM);
    expect(q.lineItems.some((l) => /Noi Bai/.test(l.label) && /Danang/.test(l.label))).toBe(false);
    const links = q.days.flatMap((d) => d.transfer?.airportLinks ?? []);
    for (const link of links) expect(link.distanceKm).toBeLessThan(100);
  });

  it("keeps airports that really are far from the town they serve", () => {
    expect(core.placeAirports["interlaken"]?.iata).toBe("ZRH");
  });

  it("offers no train or road across the sea to Phu Quoc", () => {
    const q = quote(VIETNAM);
    const leg = q.days.find((d) => d.isTransferDay && d.transfer?.to === "Phu Quoc")!.transfer!;
    expect(leg.alternatives.map((a) => a.mode)).toEqual(["flight"]);
  });

  it("prices 4 Star rooms for the whole trip at about 1.5 lakh or less", () => {
    const q = quote(VIETNAM);
    const accommodation = componentBreakdown(q, q.totals.total).find((r) => r.key === "hotel")!.amountInr;
    // The rooms themselves are about 1.1 lakh; the rest is the share of the Vietnam package's published price the
    // quote is raised to (now without the visa counting towards it), spread over the bill.
    expect(accommodation).toBeLessThanOrEqual(160000);
    expect(accommodation).toBeGreaterThan(100000);
  });

  it("charges the Vietnam visa at INR 3,360 a head", () => {
    const visa = quote(VIETNAM).lineItems.find((l) => l.component === "visa")!;
    expect(visa.unitPriceInr).toBe(3360);
    expect(visa.totalInr).toBe(10080);
  });

  it("charges for Phu Quoc's paid attractions instead of quoting the whole island at zero", () => {
    const q = quote(VIETNAM);
    // Phu Quoc is planned from the DMC tour catalogue: the VinWonders & Safari combo is its headline paid day.
    const phuQuoc = q.lineItems.filter((l) => l.component === "sightseeing" && l.placeId === "phu-quoc");
    expect(phuQuoc.length).toBeGreaterThan(0);
    expect(Math.max(...phuQuoc.map((l) => l.unitPriceInr))).toBeGreaterThan(2000);
    expect(sum(q, "sightseeing")).toBeGreaterThan(25000);
  });

  it("brings the air total to the agency's retrieved figure, within about 10%", () => {
    const q = quote(VIETNAM);
    const air = sum(q, "flight") + q.lineItems
      .filter((l) => l.component === "intercity-transport" && /flight/.test(l.detail))
      .reduce((a, l) => a + l.totalInr, 0);
    // 59,000 a head for CCU-HAN-DAD-PQC-SGN-BKK-CCU, three travellers, before margin.
    expect(air / 3).toBeGreaterThan(59000 / 1.13 * 0.9);
    expect(air / 3).toBeLessThan(59000 / 1.13 * 1.1);
  });
});

describe("India 3 Star hotels", () => {
  // A place planned from another stop (Thane from Mumbai) is priced at that stop's hotels, so it is that stop's test.
  const india = core.places.filter((p) => p.countryId === "india-india" && p.hasRates && p.id !== "india" && !excursionOf(p.id));

  it("prices a 3 Star room between 2,500 and 6,500 in every Indian place in every season (Mumbai excepted)", () => {
    const rooms: { id: string; rate: number }[] = [];
    for (const place of india) {
      for (const month of ["01", "04", "07", "10", "12"]) {
        const q = quote({ placeIds: [place.id], nights: 3, startDate: `2027-${month}-10`, travellerType: "couple", tripStyle: "culture" });
        const hotel = q.lineItems.find((l) => l.component === "hotel" && l.label.endsWith("3 Star"));
        if (hotel) rooms.push({ id: place.id, rate: hotel.unitPriceInr });
      }
    }
    expect(rooms.length).toBeGreaterThan(india.length * 4);
    // Omkareshwar's rate is genuinely authored and cheap (its own test below), so its trough month dips under 2,500.
    const outside = rooms.filter((r) => r.id !== "mumbai" && r.id !== "omkareshwar" && (r.rate < 2500 || r.rate > 6500));
    expect(outside).toEqual([]);
    // Mumbai's own authored rate is dearer, and should stay so: it is a real city rate, not the template.
    expect(Math.max(...rooms.filter((r) => r.id === "mumbai").map((r) => r.rate))).toBeLessThan(11500);
    // ~1,000 quotes: slower than the 5s default on a shared CI runner.
  }, 120_000);

  it("centres on the agency's INR 4,000-5,000 range", () => {
    // October is a shoulder month in Jaipur: neither the winter peak nor the summer trough.
    const q = quote({ placeIds: ["jaipur"], nights: 3, startDate: "2027-10-10" });
    const rate = q.lineItems.find((l) => l.component === "hotel")!.unitPriceInr;
    expect(rate).toBeGreaterThanOrEqual(4000);
    expect(rate).toBeLessThanOrEqual(5000);
  });

  it("charges Jaipur's winter peak more than its monsoon trough", () => {
    // Jaipur's file scores price as value (December 48, "very high seasonal demand"; July 92, "quiet and
    // inexpensive"). Read the other way round, December came out the cheapest month of the year.
    const rate = (month: string) =>
      quote({ placeIds: ["jaipur"], nights: 3, startDate: `2027-${month}-10` }).lineItems.find((l) => l.component === "hotel")!.unitPriceInr;
    expect(rate("12")).toBeGreaterThan(rate("07") * 1.2);
  });

  it("does not shrink a genuinely authored cheap rate a second time (Omkareshwar)", () => {
    const q = quote({ placeIds: ["omkareshwar"], nights: 2, startDate: "2027-03-10" });
    expect(q.lineItems.find((l) => l.component === "hotel")!.unitPriceInr).toBeGreaterThan(2000);
  });

  it("bills a child's extra bed at about a third of the room and rooms by party size", () => {
    const q = quote({ ...RAJASTHAN, nights: 3, placeIds: ["jaipur"] });
    expect(q.pax.rooms).toBe(2);
    const room = q.lineItems.find((l) => l.label === "Jaipur — 3 Star")!;
    const bed = q.lineItems.find((l) => l.label === "Jaipur — extra bed")!;
    expect(bed.unitPriceInr / room.unitPriceInr).toBeCloseTo(0.35, 1);
  });
});

describe("Other locations", () => {
  it("brings Southeast Asia's shared hotel template down to the level the agency measured in Vietnam", () => {
    for (const place of ["bangkok", "bali", "kuala-lumpur", "phuket"]) {
      if (!core.places.some((p) => p.id === place)) continue;
      const q = quote({ placeIds: [place], nights: 3, hotelStar: "4 Star", startDate: "2027-03-10" });
      const rate = q.lineItems.find((l) => l.component === "hotel")!.unitPriceInr;
      expect(rate, place).toBeGreaterThan(4500);
      // The template is INR 13,607; the published package prices pull Malaysia and Thailand back up a little from the Vietnam level.
      expect(rate, place).toBeLessThan(11500);
    }
  });

  it("leaves Singapore's real city rates alone", () => {
    const q = quote({ placeIds: ["marina-bay-sands"], nights: 3, hotelStar: "4 Star", startDate: "2027-03-10" });
    expect(q.lineItems.find((l) => l.component === "hotel")!.unitPriceInr).toBeGreaterThan(11000);
  });

  it("does not hand Ha Long Bay Danang's activity prices", () => {
    const bundle = JSON.parse(readFileSync(path.join(DIR, "destinations", "ha-long-bay.json"), "utf8")) as DestinationBundle;
    expect(bundle.activityRates.some((r) => r.code.startsWith("DAD_A_"))).toBe(false);
  });

  it("charges Osaka's compound-named attractions", () => {
    const q = quote({ placeIds: ["osaka"], nights: 4, startDate: "2027-03-10", travellerType: "couple", tripStyle: "culture" });
    expect(q.lineItems.some((l) => l.component === "sightseeing" && l.totalInr > 0)).toBe(true);
  });
});

describe("Sightseeing coverage and defaults", () => {
  const sightseeing = (q: ReturnType<typeof quote>) => sum(q, "sightseeing");

  it("plans and prices sightseeing in places that had priced attractions but no day-plan content", () => {
    for (const place of ["kandy", "muscat", "nuwaraeliya", "nile", "mekong-delta", "tawang"]) {
      if (!core.places.some((p) => p.id === place)) continue;
      const q = quote({ placeIds: [place], nights: 3, startDate: "2027-03-10" });
      const planned = q.days.flatMap((d) => d.activities ?? []);
      expect(planned.length, place).toBeGreaterThan(0);
    }
    expect(sightseeing(quote({ placeIds: ["kandy"], nights: 3, startDate: "2027-03-10" }))).toBeGreaterThan(0);
  });

  it("does not quote Hong Kong and the Philippines at zero sightseeing because their rate cards are blank", () => {
    expect(sightseeing(quote({ placeIds: ["hong-kong"], nights: 3, startDate: "2027-03-10" }))).toBeGreaterThan(0);
    expect(sightseeing(quote({ placeIds: ["boracay"], nights: 3, startDate: "2027-03-10" }))).toBeGreaterThan(0);
  });

  it("charges a half-day cluster for at most two tickets", () => {
    const q = quote({ placeIds: ["dubai"], nights: 3, startDate: "2027-03-10", adults: 2 });
    const rates = JSON.parse(readFileSync(path.join(DIR, "destinations", "dubai.json"), "utf8")).activityRates as { inr: number }[];
    const top2 = rates.map((r) => r.inr).sort((a, b) => b - a).slice(0, 2).reduce((a, b) => a + b, 0);
    for (const l of q.lineItems.filter((x) => x.component === "sightseeing")) {
      // calibration scales the sum, never the count of tickets
      expect(l.unitPriceInr).toBeLessThanOrEqual(top2 * 1.6);
    }
  });
});

describe("Island hops and bad published prices", () => {
  it("moves between Andaman islands by ferry, not a Rs 5,750 flight", () => {
    const q = quote({ placeIds: ["port-blair", "havelock-island", "neil-island"], nights: 6, adults: 4, startDate: "2027-03-10" });
    const legs = q.days.filter((d) => d.isTransferDay && d.transfer && d.transfer.mode !== "transfer").map((d) => d.transfer!);
    expect(legs.length).toBeGreaterThan(0);
    for (const leg of legs) {
      expect(leg.mode).toBe("ferry");
      expect(leg.priceInr).toBeLessThan(1500);
    }
  });

  it("Maharashtra (11 nights) is the agency's confirmed Rs 75,000, once mis-keyed as Rs 5,00,000", () => {
    const pkg = core.packages.find((p) => p.name === "Maharashtra")!;
    const q = quote({ placeIds: pkg.placeIds, nights: pkg.nights, adults: 2, startDate: "2027-03-10" });
    expect(pkg.priceFromInr).toBe(75000);
    expect(q.totals.perPerson).toBeGreaterThan(50000);
    expect(q.totals.perPerson).toBeLessThan(95000);
  });

  it("Great Uttarakhand Outdoors is the agency's 6-night trek, no longer 'flexible'", () => {
    const pkg = core.packages.find((p) => p.name === "Great Uttarakhand Outdoors")!;
    expect(pkg.nights).toBe(6);
    expect(pkg.days).toBe(7);
    expect(pkg.flexibleDuration).toBe(false);
  });
});

describe("Kailash Mansarovar", () => {
  const pkg = () => core.packages.find((p) => p.name === "Kailash Mansarovar Tour")!;

  it("is recorded as including the flight, per the agency", () => {
    expect(pkg().priceIncludesFlight).toBe(true);
  });

  it("charges the agency's Tibet permit and guide (Rs 73,500 a head) on any trip to Mansarovar", () => {
    const q = quote({ placeIds: pkg().placeIds, nights: pkg().nights, adults: 2, startDate: "2027-06-10" });
    const permit = q.lineItems.find((l) => l.label.includes("Tibet permits"));
    expect(permit).toBeDefined();
    expect(permit!.unitPriceInr).toBe(73500);
    expect(permit!.quantity).toBe(2);
  });

  it("does not charge it on a trip that never reaches Tibet", () => {
    const q = quote({ placeIds: ["kathmandu"], nights: 3, adults: 2, startDate: "2027-06-10" });
    expect(q.lineItems.some((l) => l.label.includes("Tibet permits"))).toBe(false);
  });
});

describe("Airfare from Kolkata follows the agency's typical tickets", () => {
  const fare = (country: string, place: string) => {
    const q = quote({ placeIds: [place], nights: 4, adults: 2, includeFlight: true, carrier: "FSC", departureCity: "CCU", startDate: "2027-02-10" });
    const f = q.lineItems.find((l) => l.component === "flight");
    expect(f, country).toBeDefined();
    return f!.unitPriceInr;
  };
  const place = (countryId: string) => core.places.find((p) => p.countryId === countryId)!.id;

  it.each([
    ["south-east-asia-thailand", 30000],
    ["south-east-asia-singapore", 45000],
    ["middle-east-and-gulf-uae", 50000],
    ["east-asia-japan", 65000],
    ["europe-united-kingdom", 80000],
    ["south-asia-sri-lanka", 30000],
  ])("%s full-service economy from Kolkata is Rs %i a head", (country, expected) => {
    expect(fare(country, place(country))).toBe(expected);
  });

  it("a low-cost carrier stays cheaper than the full-service fare", () => {
    const q = quote({ placeIds: [place("south-east-asia-thailand")], nights: 4, adults: 2, includeFlight: true, carrier: "LCC", departureCity: "CCU", startDate: "2027-02-10" });
    const lcc = q.lineItems.find((l) => l.component === "flight")!.unitPriceInr;
    expect(lcc).toBeLessThan(30000);
  });
});
