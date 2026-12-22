import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { CoreBundle, type Route, type VisaRule } from "@retro/core/atlas/schema";
import { generateQuotation, STYLE_FOR_TRAVELLER } from "@retro/core/atlas/engine";
import { QuoteRequest } from "@retro/core/atlas/engine/types";
import { buildRouteLookup, sequencePlaces } from "@retro/core/atlas/engine/itinerary";

const DIR = path.join("public", "atlas");
const read = (f: string) => JSON.parse(readFileSync(path.join(DIR, f), "utf8"));
const core = CoreBundle.parse(read("core.json"));
const routes = (read("routes.json") as { routes: Route[] }).routes;
const visaRules = (read("visa.json") as { rules: VisaRule[] }).rules;
const lookup = buildRouteLookup(routes, core.places, core.countries);

function stays(packageName: string): string[] {
  const pkg = core.packages.find((p) => p.name === packageName)!;
  return staysOf(pkg.placeIds, pkg.nights, pkg.priceIncludesFlight);
}

function staysOf(placeIds: string[], nights: number, includeFlight = false): string[] {
  return quoteOf(placeIds, nights, includeFlight).stays.map((s) => s.placeId);
}

function quoteOf(placeIds: string[], nights: number, includeFlight = false) {
  const pkg = { priceIncludesFlight: includeFlight };
  const request = QuoteRequest.parse({
    placeIds, nights, startDate: "2026-11-05", adults: 2, childAges: [],
    travellerType: "couple", tripStyle: STYLE_FOR_TRAVELLER.couple, nationality: "IND", departureCity: "DEL",
    hotelStar: "3 Star", hotelZone: "Outskirts", carrier: "LCC", cabin: "Economy", mealPlan: "breakfast",
    food: "no-preference", pace: "balanced", includeVisa: true, includeInsurance: false, includeFlight: pkg.priceIncludesFlight,
  });
  return generateQuotation(request, { core, routes, visaRules, bundles: new Map(), ignorePackageFloor: true });
}

describe("India routes follow the published-itinerary pattern", () => {
  it("never re-enters the airport city for a stay within a normal first-day drive", () => {
    // Kerala used to read Cochin > Alleppey > Cochin, Punjab Chandigarh > Patiala > Chandigarh.
    for (const name of ["Kerala", "Punjab", "Tamil Nadu", "Madhya Pradesh"]) {
      const ids = stays(name);
      expect(new Set(ids).size, `${name}: ${ids.join(" > ")}`).toBe(ids.length);
    }
  });

  it("starts Kerala and Punjab at the gateway city", () => {
    expect(stays("Kerala")[0]).toBe("cochin");
    expect(stays("Punjab")[0]).toBe("chandigarh");
  });

  it("puts the port city at the stated end even when the middle is cheaper", () => {
    // A line a - b - c - d: the cheapest open path is a..d, but with b anchored it must start or end at b.
    const ids = ["a", "b", "c", "d"];
    const km: Record<string, number> = { "a|b": 100, "b|c": 100, "c|d": 100 };
    const fake = {
      best: () => ({ priceInr: 0, minutes: 0 }),
      distanceKm: (x: string, y: string) => km[`${x}|${y}`] ?? km[`${y}|${x}`] ?? 300,
    } as unknown as Parameters<typeof sequencePlaces>[1];
    const free = sequencePlaces(ids, fake);
    expect(["a", "d"]).toContain(free[0]);
    // Added for a long road home: not negotiable, so b must take the stated end.
    const atEnd = sequencePlaces(ids, fake, null, new Map(), true, undefined, "b", "end");
    expect(atEnd[atEnd.length - 1]).toBe("b");
    const atStart = sequencePlaces(ids, fake, null, new Map(), true, undefined, "b", "start");
    expect(atStart[0]).toBe("b");
  });

  it("still returns through the port when a stay is too far to drive to on the last morning", () => {
    const ids = stays("Arunachal Pradesh");
    expect(ids[ids.length - 1]).toBe("guwahati");
  });

  it("runs Kerala the way the published circuits do: hills, then Alleppey, then the south coast", () => {
    expect(stays("Kerala")).toEqual(["cochin", "munnar", "thekkady", "alleppey", "trivandrum", "kanyakumari"]);
  });

  it("keeps the Chhattisgarh package inside Chhattisgarh", () => {
    const pkg = core.packages.find((p) => p.name === "Chhattisgarh")!;
    for (const id of ["patiala", "chandigarh", "anandpur-sahib"]) expect(pkg.placeIds).not.toContain(id);
    const ids = stays("Chhattisgarh");
    expect(ids).toHaveLength(7);
    expect(ids).toContain("raipur");
  });

  it("puts the airport night after a long drive back at the end, not the start", () => {
    // The Kumaon circuit the Uttarakhand Pilgrimage package was built on (the package itself now adds Joshimath).
    const ids = staysOf(["adi-kailash", "om-parvat", "haridwar"], 7);
    expect(ids[ids.length - 1]).toBe("nainital");
    expect(ids[0]).not.toBe("nainital");
  });
});

describe("the port city is a soft start, not a rule", () => {
  it("does not make Uttar Pradesh jump back 500 km because Lucknow, its port, sits mid-line", () => {
    const ids = stays("Uttar Pradesh");
    // Varanasi - Ayodhya - Lucknow - Kanpur - Agra is one line; Lucknow must stay in the middle of it (the package
    // now adds Prayagraj, Mathura and Meerut around that line).
    const line = ["varanasi", "ayodhya", "lucknow", "kanpur", "agra"];
    const onLine = ids.filter((id) => line.includes(id));
    // Either direction: it now starts near Delhi and ends at Varanasi, going home from there.
    expect([line.join(">"), [...line].reverse().join(">")]).toContain(onLine.join(">"));
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("runs Ladakh the way published circuits do: Leh, Nubra, Pangong, Hanle, Tso Moriri, back to Leh", () => {
    const ids = stays("Ladakh");
    const at = (id: string) => ids.indexOf(id);
    expect(ids[0]).toBe("leh");
    expect(ids[ids.length - 1]).toBe("leh");
    expect(at("pangong-lake")).toBeLessThan(at("hanle"));
    expect(at("hanle")).toBeLessThan(at("tso-moriri"));
  });
});

describe("orders taken from published circuits", () => {
  const before = (ids: string[], a: string, b: string) => expect(ids.indexOf(a), `${a} before ${b}: ${ids.join(" > ")}`).toBeLessThan(ids.indexOf(b));

  it("Andaman: Port Blair, then Havelock, then Neil; Ross Island and Baratang are day trips from Port Blair", () => {
    // Nobody stays on Ross Island (uninhabited) or at Baratang (a day trip by convoy and speedboat): both are
    // tours from Port Blair in content/dmc, so neither is a stop of its own.
    const ids = stays("Andaman Island");
    expect(ids[0]).toBe("port-blair");
    expect(ids).not.toContain("ross-island");
    expect(ids).not.toContain("baratang-island");
    before(ids, "havelock-island", "neil-island");
  });

  it("Kashmir Delights: Katra, then Pahalgam, Panjtarni and Amarnath, then Srinagar and Gulmarg", () => {
    const ids = stays("Kashmir Delights");
    expect(ids[0]).toBe("katra-vaishno-devi");
    before(ids, "pahalgam", "panjtarni");
    before(ids, "panjtarni", "amarnath");
    before(ids, "amarnath", "srinagar");
    before(ids, "srinagar", "gulmarg");
  });

  it("Madhya Pradesh: Bhopal, Sanchi, Pachmarhi, then Jabalpur and Kanha; Indore, Ujjain, Omkareshwar, Mandu", () => {
    const ids = stays("Madhya Pradesh");
    before(ids, "bhopal", "sanchi");
    before(ids, "sanchi", "pachmarhi");
    before(ids, "pachmarhi", "jabalpur");
    before(ids, "jabalpur", "bandhavgarh-and-kanha");
    before(ids, "indore", "ujjain");
    before(ids, "ujjain", "omkareshwar");
    before(ids, "omkareshwar", "mandu");
  });

  it("Himachal Delights runs Shimla side, Kinnaur, Spiti, then out through Manali", () => {
    const ids = stays("Himachal Delights");
    before(ids, "narkanda", "sangla");
    before(ids, "sangla", "kinnaur-and-kalpa");
    before(ids, "kinnaur-and-kalpa", "tabo");
    before(ids, "tabo", "kaza");
    before(ids, "kaza", "losar");
    before(ids, "losar", "manali");
  });

  it("Gujarat and Odisha follow their circuits", () => {
    const g = stays("Gujarat");
    before(g, "vadodara", "rajkot");
    before(g, "rajkot", "bhuj");
    before(g, "bhuj", "dhordo");
    const o = stays("Odisha");
    before(o, "bhubaneswar", "puri");
    before(o, "puri", "bhitarkanika");
    before(o, "bhitarkanika", "similipal");
    before(o, "similipal", "daringbadi");
  });
});

describe("going home from the terminal nearest the end (agency rule: over six hours back, use the nearer one)", () => {
  it("Uttarakhand Pilgrimage: in at Haridwar, home from Kumaon with the last night in Nainital", () => {
    const ids = stays("Uttarakhand Pilgrimage");
    expect(ids[0]).toBe("haridwar");
    expect(ids[ids.length - 1]).toBe("nainital");
    expect(ids.filter((id) => id === "haridwar")).toHaveLength(1);
  });

  it("Uttar Pradesh: no 17-hour drive back to Delhi; the trip goes home from Varanasi", () => {
    const pkg = core.packages.find((p) => p.name === "Uttar Pradesh")!;
    const q = quoteOf(pkg.placeIds, pkg.nights);
    expect(q.warnings.some((w) => /Home from .*Lal Bahadur Shastri/.test(w.message))).toBe(true);
    expect(q.warnings.some((w) => /17h/.test(w.message) && /Book it for the next day/.test(w.message))).toBe(false);
  });
});
