/**
 * Four agency reports, each traced to its cause:
 *  - Bali accommodation 8-10k high: the month price score was read upside down for most places;
 *  - Meghalaya 3 Star dearer than it should be next to 4 Star: the 3 Star "from" price floored every class alike;
 *  - Switzerland: arrival and departure through Innsbruck, and rooms about twice the market;
 *  - Egypt: no Nile cruise to add to a Cairo, Aswan and Luxor trip.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { CoreBundle, type DestinationBundle, type MonthlyScore, type Route, type VisaRule } from "@retro/core/atlas/schema";
import { generateQuotation, STYLE_FOR_TRAVELLER } from "@retro/core/atlas/engine";
import { QuoteRequest } from "@retro/core/atlas/engine/types";
import { asPriceLevel, priceOrientation } from "../../scripts/etl/month-price";

const DIR = path.join("public", "atlas");
const core = CoreBundle.parse(JSON.parse(readFileSync(path.join(DIR, "core.json"), "utf8")));
const routes = (JSON.parse(readFileSync(path.join(DIR, "routes.json"), "utf8")) as { routes: Route[] }).routes;
const visaRules = (JSON.parse(readFileSync(path.join(DIR, "visa.json"), "utf8")) as { rules: VisaRule[] }).rules;

function bundlesFor(ids: string[]) {
  const map = new Map<string, DestinationBundle>();
  for (const id of ids) {
    const place = core.places.find((p) => p.id === id);
    if (place) map.set(id, JSON.parse(readFileSync(path.join(DIR, "destinations", `${place.slug}.json`), "utf8")));
  }
  return map;
}

function quote(overrides: Partial<QuoteRequest> & Pick<QuoteRequest, "placeIds" | "nights">) {
  const req = QuoteRequest.parse({
    startDate: "2027-01-15", adults: 2, childAges: [], travellerType: "couple", tripStyle: STYLE_FOR_TRAVELLER.couple,
    nationality: "IND", departureCity: "DEL", hotelStar: "4 Star", hotelZone: "Central", carrier: "FSC", cabin: "Economy",
    mealPlan: "breakfast", food: "no-preference", pace: "balanced", includeVisa: true, includeInsurance: true, includeFlight: true,
    // These tests price a hotel at each stop; day trips are covered in day-trips.test.ts.
    stayModes: Object.fromEntries(overrides.placeIds.map((id) => [id, "overnight"])),
    ...overrides,
  });
  return generateQuotation(req, { core, routes, visaRules, bundles: bundlesFor(req.placeIds) });
}

const hotelNight = (q: ReturnType<typeof quote>, placeName: string) =>
  q.lineItems.find((l) => l.component === "hotel" && l.label.startsWith(placeName))!.unitPriceInr;

describe("the month price score has one meaning", () => {
  const months = (rows: [number, number, string][]): MonthlyScore[] =>
    rows.map(([weather, price, recommendation], i) => ({ placeId: "x", month: i + 1, weather, crowd: null, price, overall: null, recommendation }));

  it("reads a file that scores value (higher is cheaper) by its own words, and turns it into a level", () => {
    const bali = months([
      [65, 90, "Fair; wet season, good for budget travel"], [68, 95, "Good for budget travelers"], [75, 90, "Good"],
      [88, 85, "Excellent"], [95, 90, "Excellent; good value"], [96, 80, "Excellent"], [98, 55, "Busy and more expensive"],
      [99, 50, "Peak crowds and prices"], [97, 85, "Good value"], [88, 85, "Excellent"], [75, 90, "Good for budget travelers"],
      [68, 55, "Holiday crowds and higher prices"],
    ]);
    expect(priceOrientation("x", bali)).toEqual({ orientation: "value", basis: "words" });
    const level = asPriceLevel(bali, "value");
    expect(level[7].price).toBeGreaterThan(level[0].price!); // August dearer than January
  });

  it("keeps a file that scores the level as written", () => {
    const cairo = months([
      [88, 80, "Excellent"], [92, 82, "Excellent"], [86, 75, "Very good"], [80, 70, "Good"], [72, 62, "Fair; lower prices improve value"],
      [74, 60, "Fair; useful for budget travel"], [70, 58, "Fair; budget-conscious travelers"], [72, 60, "Better accommodation value"],
      [78, 70, "Good"], [84, 78, "Very good"], [86, 80, "Very good"], [90, 92, "Ideal weather, but the busiest and most expensive period"],
    ]);
    expect(priceOrientation("x", cairo)).toEqual({ orientation: "level", basis: "words" });
  });

  it("prices Bali's dry-season peak above its rainy January, and January near the agency's figure", () => {
    const jan = quote({ placeIds: ["bali"], nights: 5, startDate: "2027-01-15" });
    const aug = quote({ placeIds: ["bali"], nights: 5, startDate: "2027-08-10" });
    expect(hotelNight(aug, "Bali")).toBeGreaterThan(hotelNight(jan, "Bali") * 1.15);
    // The agency puts five 4 Star nights at about INR 35,000; it was quoting about 45,000.
    const rooms = jan.lineItems.filter((l) => l.component === "hotel").reduce((a, l) => a + l.totalInr, 0);
    expect(rooms).toBeLessThan(33_000);
  });
});

describe("the published package price at each hotel class", () => {
  const meghalaya = { placeIds: ["shillong", "cherrapunji", "mawsynram", "jowai"], nights: 6 };

  it("keeps every class apart by what its hotels cost, instead of flooring 3 Star to 4 Star money", () => {
    const [three, four, five] = (["3 Star", "4 Star", "5 Star"] as const).map((hotelStar) => quote({ ...meghalaya, hotelStar }));
    expect(three.totals.flooredToPackage).toBe("Meghalaya");
    const hotels = (q: typeof three) => q.lineItems.filter((l) => l.component === "hotel").reduce((a, l) => a + l.totalInr, 0);
    // The gap between two classes is at least what their hotels differ by: the package's own uplift is the same for both.
    expect(four.totals.total - three.totals.total).toBeGreaterThanOrEqual(hotels(four) - hotels(three));
    expect(five.totals.total - four.totals.total).toBeGreaterThanOrEqual(hotels(five) - hotels(four));
  });
});

describe("Switzerland", () => {
  it("flies in and out of Zurich or Geneva even when the trip takes in Innsbruck", () => {
    const q = quote({ placeIds: ["zurich", "lucerne", "interlaken", "innsbruck", "zermatt"], nights: 9 });
    const flights = q.lineItems.filter((l) => l.component === "flight").map((l) => l.detail).join(" ");
    expect(flights).not.toMatch(/\(INN\)/);
    expect(flights).toMatch(/\(ZRH\)|\(GVA\)/);
  });

  it("prices a 4 Star room near the market, not at twice it", () => {
    const q = quote({ placeIds: ["zurich", "lucerne", "interlaken"], nights: 9 });
    for (const place of ["Zurich", "Lucerne", "Interlaken"]) expect(hotelNight(q, place)).toBeLessThan(35_000);
  });
});

describe("Egypt", () => {
  it("prices a 4 Star room near the market, not at the template times 1.5", () => {
    const q = quote({ placeIds: ["cairo", "luxor", "aswan"], nights: 6 });
    for (const place of ["Cairo", "Luxor", "Aswan"]) expect(hotelNight(q, place)).toBeLessThan(12_000);
  });

  it("offers the Nile cruise to a trip with Aswan and Luxor, and stops offering it once added", () => {
    const without = quote({ placeIds: ["cairo", "alexandria", "aswan", "luxor"], nights: 8 });
    expect(without.stayIdeas?.map((s) => s.placeId)).toEqual(["nile"]);
    expect(without.stayIdeas?.[0].between).toEqual(["Aswan", "Luxor"]);

    const withCruise = quote({ placeIds: ["cairo", "alexandria", "aswan", "luxor", "nile"], nights: 11 });
    expect(withCruise.stayIdeas).toBeUndefined();
    // Sailed between its two ends, not tacked on elsewhere.
    const order = withCruise.stays.map((s) => s.placeId);
    const at = order.indexOf("nile");
    expect([order[at - 1], order[at + 1]].sort()).toEqual(["aswan", "luxor"]);
  });

  it("sails the cruise once, and charges no excursions, boat transfers or meals on top of its fare", () => {
    for (const placeIds of [["aswan", "nile", "luxor"], ["cairo", "aswan", "nile", "luxor"]]) {
      const q = quote({ placeIds, nights: 11 });
      const order = q.stays.map((s) => s.placeId);
      expect(order.filter((id) => id === "nile")).toHaveLength(1);
      const at = order.indexOf("nile");
      expect([order[at - 1], order[at + 1]].sort()).toEqual(["aswan", "luxor"]);
      const extra = q.lineItems.filter((l) => l.component !== "hotel" && l.component !== "city-tax"
        && (l.placeId === "nile" || / to Nile|Nile to /.test(l.label)));
      expect(extra.map((l) => l.label)).toEqual([]);
      // The temples the cruise visits are not sold again at Aswan or Luxor.
      expect(q.lineItems.filter((l) => l.component === "sightseeing" && /philae|felucca|east bank|west bank|karnak/i.test(l.label))).toEqual([]);
    }
  });
});

describe("Kailash, Laos: priced from the agency's own breakdown and market rooms", () => {
  const kailash = ["kathmandu", "syabrubesi", "kerung", "saga", "lake-mansarovar", "darchen", "dirapuk", "zuthulphuk"];

  it("charges the Tibet group visa once, one overland jeep, and Tibet meals as the agency's figure", () => {
    const q = quote({ placeIds: kailash, nights: 13, hotelStar: "3 Star" });
    const labels = q.lineItems.map((l) => l.label);
    expect(labels.some((l) => /Visa support — China/.test(l))).toBe(false);
    expect(labels.filter((l) => /Tibet permits/.test(l))).toHaveLength(1);
    expect(q.lineItems.filter((l) => l.component === "intercity-transport").map((l) => l.label))
      .toEqual(["Jeep / bus Kathmandu to Mansarovar and back"]);
    expect(q.lineItems.some((l) => l.component === "local-transport")).toBe(false);
    for (const place of ["Darchen", "Dirapuk", "Saga"]) expect(hotelNight(q, place)).toBeLessThan(7_000);
  });

  it("prices Laos rooms near Vietnam's, and leaves the sunrise balloon as an add-on", () => {
    const q = quote({ placeIds: ["luang-prabang", "vang-vieng", "vientiane"], nights: 5, hotelStar: "3 Star" });
    for (const place of ["Luang Prabang", "Vang Vieng", "Vientiane"]) expect(hotelNight(q, place)).toBeLessThan(5_000);
    expect(q.lineItems.some((l) => /balloon/i.test(l.label))).toBe(false);
  });
});

describe("Sri Lanka", () => {
  it("plans the 7-night circuit as 7 overnight stops, with the Yala safari and a Kataragama evening from Yala", () => {
    const q = quote({ placeIds: ["dambulla", "kandy", "nuwaraeliya", "kataragama", "mirissa", "waskaduwa", "yale", "bentota", "colombo"], nights: 7, hotelStar: "3 Star" });
    expect(q.stays.map((s) => s.placeId)).not.toContain("kataragama");
    expect(q.stays.map((s) => s.placeId)).not.toContain("waskaduwa");
    expect(q.stays.reduce((n, s) => n + s.nights, 0)).toBe(7);
    const yala = q.lineItems.filter((l) => l.component === "sightseeing" && l.label.endsWith("— Yala")).map((l) => l.label);
    expect(yala.some((l) => /safari/i.test(l))).toBe(true);
    expect(yala.some((l) => /Kataragama/.test(l))).toBe(true);
  });

  it("sells Mirissa whale watching only in its November to April season", () => {
    const whales = (startDate: string) => quote({ placeIds: ["mirissa", "bentota"], nights: 4, startDate })
      .lineItems.some((l) => /whale/i.test(l.label));
    expect(whales("2027-01-10")).toBe(true);
    expect(whales("2027-06-10")).toBe(false);
  });

  it("plans and offers aurora hunts only September to March, and Mara river crossings only July to October", () => {
    const offered = (placeId: string, startDate: string, pattern: RegExp) => {
      const q = quote({ placeIds: [placeId], nights: 3, startDate });
      return [...q.lineItems.map((l) => l.label), ...(q.sightseeingOptions ?? []).map((o) => o.title)].some((t) => pattern.test(t));
    };
    expect(offered("troms", "2027-01-10", /aurora/i)).toBe(true);
    expect(offered("troms", "2027-07-10", /aurora/i)).toBe(false);
    expect(offered("masaimara", "2027-08-10", /mara river/i)).toBe(true);
    expect(offered("masaimara", "2027-01-10", /mara river/i)).toBe(false);
  });
});

