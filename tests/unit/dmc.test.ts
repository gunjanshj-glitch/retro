/**
 * The DMC layer: land is priced the way a destination management company sells it.
 *
 * These pin the behaviour that turned the quotation from a placeholder rate card into a DMC quote: tours
 * from the catalogue (not area walks), transfers at net per seat or per vehicle, no sightseeing car on a day
 * whose tours include the pickup, no excursion booked twice, attraction-places folded into their city, and
 * none of it run through the calibration fitted to the old card.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { CoreBundle, type DestinationBundle, type Route, type VisaRule } from "@retro/core/atlas/schema";
import { generateQuotation, STYLE_FOR_TRAVELLER } from "@retro/core/atlas/engine";
import { QuoteRequest } from "@retro/core/atlas/engine/types";
import { computeNightsBounds } from "@retro/core/atlas/engine/bounds";
import {
  airportTransfer, dmcTours, excursionOf, isAdultZone, tourTitle, readableAreaName, resolveBasis, tourPricePp, tourVariantKey,
} from "@retro/core/atlas/engine/dmc";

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
      /* no bundle */
    }
  }
  return map;
}

function quote(overrides: Partial<QuoteRequest> & Pick<QuoteRequest, "placeIds" | "nights">) {
  const req = QuoteRequest.parse({
    startDate: "2027-01-12", adults: 2, childAges: [], travellerType: "couple", tripStyle: STYLE_FOR_TRAVELLER.couple,
    nationality: "IND", departureCity: "CCU", hotelStar: "3 Star", hotelZone: "Central", carrier: "LCC", cabin: "Economy",
    mealPlan: "breakfast", food: "no-preference", pace: "balanced", includeVisa: true, includeInsurance: false,
    includeFlight: false, ...overrides,
  });
  return generateQuotation(req, { core, routes, visaRules, bundles: bundlesFor(req.placeIds), ignorePackageFloor: true });
}

const THAILAND = ["bangkok", "pattaya", "phuket"];

describe("tours, not area walks", () => {
  it("plans named DMC tours at a stop with a catalogue", () => {
    const q = quote({ placeIds: THAILAND, nights: 7 });
    const outings = q.days.flatMap((d) => d.activities);
    expect(outings.length).toBeGreaterThan(3);
    expect(outings.every((a) => a.clusterId?.startsWith("dmc:"))).toBe(true);
    expect(outings.map((a) => a.title).join(" | ")).toMatch(/Phi Phi|Coral Island|City Tour/i);
  });

  it("books each excursion once, whichever boat or stop it is sold from", () => {
    const q = quote({ placeIds: ["krabi", "phuket", "koh-samui"], nights: 9 });
    const keys = q.days.flatMap((d) => d.activities).map((a) => tourVariantKey(a.title));
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("plans one daytime tour a day on a balanced pace, at most one evening show, and none on the way home", () => {
    const q = quote({ placeIds: THAILAND, nights: 7 });
    for (const d of q.days) {
      const evening = d.activities.filter((a) => /show|cruise|dinner|cabaret/i.test(a.title)).length;
      expect(evening).toBeLessThanOrEqual(1);
      expect(d.activities.length).toBeLessThanOrEqual(2);
    }
    expect(q.days[q.days.length - 1].activities).toHaveLength(0);
  });

  it("never plans an add-on-only item (a helicopter or the Cappadocia balloon) by itself", () => {
    const q = quote({ placeIds: ["istanbul", "cappadocia"], nights: 5, hotelStar: "4 Star" });
    expect(q.days.flatMap((d) => d.activities).some((a) => /balloon|helicopter/i.test(a.title))).toBe(false);
  });

  it("bills a tour at the catalogue's net price, uncalibrated", () => {
    const q = quote({ placeIds: ["sentosa-island"], nights: 3 });
    for (const line of q.lineItems.filter((l) => l.component === "sightseeing")) {
      const tour = dmcTours("sentosa-island").find((t) => line.label.startsWith(`${tourTitle(t).title} — `));
      expect(tour, line.label).toBeDefined();
      expect(line.unitPriceInr).toBe(tourPricePp(tour!, 2, "SIC"));
    }
  });
});

describe("transfers at DMC net", () => {
  it("charges no sightseeing car on a day whose tours include the hotel pickup", () => {
    const q = quote({ placeIds: THAILAND, nights: 7 });
    expect(q.lineItems.filter((l) => l.component === "local-transport")).toHaveLength(0);
  });

  it("prices a shared airport transfer per seat, and a private one per vehicle", () => {
    expect(airportTransfer("dubai", "middle-east-and-gulf-uae", 2, "SIC")).toMatchObject({ unit: "person", quantity: 2 });
    const pvt = airportTransfer("dubai", "middle-east-and-gulf-uae", 2, "PVT")!;
    expect(pvt).toMatchObject({ unit: "vehicle", quantity: 1 });
    // A Dubai sedan is about AED 130, not the old card's INR 9,876 x1.5.
    expect(pvt.unitInr).toBeLessThan(4500);
  });

  it("keeps a couple's Thailand land transport a small share of the quote", () => {
    const q = quote({ placeIds: THAILAND, nights: 7 });
    const land = q.lineItems
      .filter((l) => ["airport-transfer", "local-transport"].includes(l.component))
      .reduce((a, l) => a + l.totalInr, 0);
    expect(land / q.totals.directCost).toBeLessThan(0.08);
  });

  it("uses the agency's Bangkok-Pattaya transfer, hotel to hotel", () => {
    const q = quote({ placeIds: ["bangkok", "pattaya"], nights: 4 });
    const leg = q.lineItems.find((l) => l.component === "intercity-transport" && /Bangkok to Pattaya|Pattaya to Bangkok/.test(l.label));
    expect(leg?.detail).toMatch(/hotel to hotel/);
  });

  it("shows on the leg card exactly what the bill charges for an agency transfer", () => {
    const q = quote({ placeIds: ["bangkok", "pattaya"], nights: 4 });
    const day = q.days.find((d) => d.isTransferDay && d.transfer && /Pattaya|Bangkok/.test(d.transfer.to))!;
    const line = q.lineItems.find((l) => l.label === `${day.transfer!.from} to ${day.transfer!.to}`)!;
    expect(day.transfer!.priceInr).toBe(Math.round(line.totalInr / q.pax.total));
    expect(day.transfer!.alternatives.map((a) => a.mode)).toEqual(expect.arrayContaining(["shared_vehicle", "private_vehicle"]));
  });

  it("goes private at 5 star, on honeymoon and for a party of five", () => {
    expect(resolveBasis("auto", "3 Star", "romantic", 2)).toBe("SIC");
    expect(resolveBasis("auto", "5 Star", "romantic", 2)).toBe("PVT");
    expect(resolveBasis("auto", "4 Star", "honeymoon", 2)).toBe("PVT");
    expect(resolveBasis("auto", "3 Star", "family", 5)).toBe("PVT");
    expect(resolveBasis("SIC", "5 Star", "luxury", 2)).toBe("SIC");
  });
});

describe("what a stop really is", () => {
  it("plans Universal Studios as a day at Singapore, not a hotel stay", () => {
    expect(excursionOf("universal-studios")?.hub).toBe("sentosa-island");
    const q = quote({ placeIds: ["universal-studios", "garden-by-bay"], nights: 3 });
    expect(q.stays.map((s) => s.placeId)).toEqual(["sentosa-island"]);
    const titles = q.days.flatMap((d) => d.activities.map((a) => a.title)).join(" | ");
    expect(titles).toMatch(/Universal Studios/);
    expect(titles).toMatch(/Gardens by the Bay/);
  });

  it("gives an attraction-place no nights of its own in the recommendation", () => {
    const a = computeNightsBounds(core, ["sentosa-island"]);
    const b = computeNightsBounds(core, ["sentosa-island", "universal-studios", "night-safari"]);
    expect(b.recommended).toBe(a.recommended);
  });

  it("recommends the nights an agent sells, not a slow-travel fortnight", () => {
    const b = computeNightsBounds(core, ["bangkok", "phuket", "sentosa-island"]);
    expect(b.recommended).toBeGreaterThanOrEqual(7);
    expect(b.recommended).toBeLessThanOrEqual(9);
  });

  it("files Samarkand under Uzbekistan", () => {
    expect(core.places.find((p) => p.id === "samarkand")?.countryId).toBe("eurasia-cis-uzbekistan");
  });
});

describe("customer-facing text", () => {
  it("keeps red-light streets out of a couple's day plan", () => {
    expect(isAdultZone({ name: "Lower Sukhumvit", attractions: ["Nana Plaza night zone", "Soi Cowboy"] })).toBe(true);
    expect(isAdultZone({ name: "Rattanakosin Island", attractions: ["Grand Palace"] })).toBe(false);
  });

  it("splits a tour's highlights out of its title", () => {
    expect(tourTitle({ name: "Hanoi city tour — Ho Chi Minh Mausoleum, Temple of Literature" }))
      .toEqual({ title: "Hanoi city tour", highlights: ["Ho Chi Minh Mausoleum", "Temple of Literature"] });
    expect(tourTitle({ name: "Safari Park + Marine Park + Lunch" }).title).toBe("Safari Park + Marine Park + Lunch");
  });

  it("turns an internal area code into a readable name", () => {
    expect(readableAreaName("WASKADUWA BEACH CORE")).toBe("Waskaduwa Beach");
    expect(readableAreaName("Railay Peninsula & Tonsai")).toBe("Railay Peninsula & Tonsai");
  });

  it("never times a Phuket to Singapore bus at four hours", () => {
    const q = quote({ placeIds: ["phuket", "sentosa-island"], nights: 6 });
    const leg = q.days.find((d) => d.transfer && d.transfer.from === "Phuket")?.transfer;
    for (const alt of leg?.alternatives ?? []) {
      if (alt.mode === "bus") expect(alt.minutes).toBeGreaterThan(15 * 60);
    }
  });
});

describe("government levies", () => {
  it("charges Bhutan's Sustainable Development Fee per person per night for Indian nationals", () => {
    const q = quote({ placeIds: ["paro", "thimphu"], nights: 4 });
    const sdf = q.lineItems.find((l) => /Sustainable Development Fee/.test(l.label));
    expect(sdf).toMatchObject({ quantity: 8, unitPriceInr: 1200 });
  });
});
