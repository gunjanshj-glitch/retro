/**
 * The "I want to explore" planner: what each trip theme returns, and how the list follows the first pick.
 *
 * Runs against the compiled catalogue (public/atlas/core.json, built by `npm run build-atlas`), so these are
 * checks on the real 654 places, not on fixtures.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { CoreBundle, TripStyle } from "@retro/core/atlas/schema";
import { containerPlaceIds, evaluatePlaceSelectability, hotelStarForStyle } from "@retro/core/atlas/engine/bounds";
import { NEAR_KM, diversify, rankExplore, type ExploreResult } from "@retro/core/atlas/explore";
import { THEMES, bestMonths, shortlistedIds, themeFit, THEME_BY_ID, type ThemeId } from "@retro/core/atlas/themes";
import policy from "../../content/quote-policy.json";

const core = CoreBundle.parse(JSON.parse(readFileSync(path.join("public", "atlas", "core.json"), "utf8")));
const placeById = new Map(core.places.map((p) => [p.id, p]));
const countryById = new Map(core.countries.map((c) => [c.id, c]));

const run = (themeIds: ThemeId[], selected: string[] = [], regionId = "any", month = 11): ExploreResult =>
  rankExplore({ core, themeIds, month, budget: "mid", regionId, selected });

const all = (r: ExploreResult) => r.groups.flatMap((g) => g.items);
const countryName = (id: string) => countryById.get(placeById.get(id)!.countryId)!.name;

describe("shortlists", () => {
  it("name only places the planner can actually offer", () => {
    const containers = containerPlaceIds(core);
    const bad = shortlistedIds().filter((id) => {
      const p = placeById.get(id);
      return !p || !p.hasContent || containers.has(id);
    });
    expect(bad).toEqual([]);
  });
});

describe("every theme", () => {
  for (const theme of THEMES) {
    it(`${theme.label} has real matches in every month`, () => {
      for (const month of [1, 4, 7, 10]) {
        const items = all(run([theme.id], [], "any", month));
        expect(items.length).toBeGreaterThanOrEqual(8);
        expect(items[0].fit).toBeGreaterThanOrEqual(80);
      }
    });
  }

  it("each plans as a real engine trip style", () => {
    for (const theme of THEMES) expect(TripStyle.options).toContain(theme.style);
  });
});

describe("pilgrimage", () => {
  it("is India's temples and tirths, not whatever scores well on 'culture'", () => {
    const top = all(run(["pilgrimage"])).slice(0, 12);
    const names = top.map((i) => i.place.name);
    expect(names).toEqual(expect.arrayContaining(["Haridwar", "Amritsar"]));
    // Every result is on the agent's shortlist, so a Russian or New Zealand city can never appear.
    for (const i of all(run(["pilgrimage"]))) expect(themeFit(core, THEME_BY_ID.get("pilgrimage")!, i.place.id)).toBeGreaterThanOrEqual(66);
    const countries = new Set(top.map((i) => i.countryName));
    expect(countries.has("India")).toBe(true);
    expect(countries.has("New Zealand")).toBe(false);
    expect(countries.has("Russia")).toBe(false);
  });
});

describe("wellness and wildlife", () => {
  it("suggest retreats and parks", () => {
    const wellness = all(run(["wellness"])).slice(0, 15).map((i) => i.place.id);
    expect(wellness).toEqual(expect.arrayContaining(["coorg"]));
    const wildlife = all(run(["wildlife"])).slice(0, 15).map((i) => i.place.id);
    expect(wildlife.some((id) => ["ranthambore", "corbett", "kaziranga", "bandhavgarh-and-kanha"].includes(id))).toBe(true);
  });

  it("two themes favour places that are both", () => {
    const both = all(run(["wellness", "mountains"])).slice(0, 10).map((i) => i.place.id);
    // Himalayan retreats, not Bali or the Maldives.
    expect(both.some((id) => ["binsar", "kausani", "dharamshala", "pelling", "paro", "punakha"].includes(id))).toBe(true);
  });
});

describe("with nothing chosen", () => {
  it("does not let one country fill the first screen", () => {
    const first = all(run(["culture"])).slice(0, 18);
    const perCountry = new Map<string, number>();
    for (const i of first) perCountry.set(i.countryName, (perCountry.get(i.countryName) ?? 0) + 1);
    expect(perCountry.size).toBeGreaterThanOrEqual(6);
    expect(Math.max(...perCountry.values())).toBeLessThanOrEqual(5);
  });

  it("diversify keeps the best place of each country in front", () => {
    const items = all(run(["beach"]));
    const out = diversify([...items].sort((a, b) => b.score - a.score));
    expect(out).toHaveLength(items.length);
    expect(out[0].place.id).toBe([...items].sort((a, b) => b.score - a.score)[0].place.id);
  });
});

describe("once a place is chosen", () => {
  const r = run(["culture"], ["srinagar"], "india");

  it("is anchored on the pick and its region", () => {
    expect(r.anchored).toBe(true);
    expect(r.anchorNames).toEqual(["Srinagar"]);
    expect(r.anchorRegionId).toBe("india");
    expect(r.groups[0].key).toBe("picked");
  });

  it("only offers places that can share a trip with it — never New Zealand", () => {
    const selectability = evaluatePlaceSelectability(core, ["srinagar"]);
    for (const i of all(r)) {
      if (i.selected) continue;
      expect(selectability.get(i.place.id)?.allowed).toBe(true);
      expect(i.countryName).toBe("India");
    }
    // ...and offers them even if the traveller has widened the filter to "anywhere".
    const anywhere = all(run(["culture"], ["srinagar"], "any")).filter((i) => !i.selected);
    expect(anywhere.some((i) => i.countryName === "New Zealand")).toBe(false);
    expect(anywhere.some((i) => i.countryName === "Russia")).toBe(false);
  });

  it("puts what is close first, and says how far", () => {
    const near = r.groups.find((g) => g.key === "near")!;
    expect(near.items.length).toBeGreaterThan(5);
    for (const i of near.items) {
      expect(i.distanceKm).not.toBeNull();
      expect(i.distanceKm!).toBeLessThanOrEqual(NEAR_KM);
      expect(i.nearestName).toBe("Srinagar");
    }
    const names = near.items.map((i) => i.place.name);
    expect(names).toEqual(expect.arrayContaining(["Pahalgam", "Amritsar"]));
    // Kanyakumari is 2,800 km away — it must not be offered beside Pahalgam.
    expect(names).not.toContain("Kanyakumari");
    const order = r.groups.map((g) => g.key);
    expect(order.indexOf("near")).toBeLessThan(order.indexOf("reach"));
  });

  it("re-ranks as the trip grows", () => {
    const after = run(["culture"], ["srinagar", "leh"], "india");
    expect(after.anchorNames).toEqual(["Srinagar", "Leh"]);
    const near = after.groups.find((g) => g.key === "near")!.items.map((i) => i.place.name);
    expect(near).toContain("Kargil");
    expect(all(after).filter((i) => i.selected).map((i) => i.place.id)).toEqual(["srinagar", "leh"]);
  });

  it("counts what it left out", () => {
    const wide = run(["culture"], ["srinagar"], "any");
    expect(wide.hiddenUnrealistic).toBeGreaterThan(100);
  });

  it("works across borders where the catalogue says places combine", () => {
    const z = run(["romance"], ["zurich"], "europe");
    const near = z.groups.find((g) => g.key === "near")!.items.map((i) => i.place.name);
    expect(near).toEqual(expect.arrayContaining(["Lucerne", "Interlaken"]));
    expect(z.groups.find((g) => g.key === "near")!.items.every((i) => i.distanceKm! <= NEAR_KM)).toBe(true);
    expect(countryName("lucerne")).toBe("Switzerland");
  });
});

describe("seasons", () => {
  it("reads a wrap-around best season as one run", () => {
    const overall = Object.fromEntries(
      [90, 92, 88, 60, 50, 45, 40, 42, 55, 70, 87, 91].map((v, i) => [String(i + 1), v]),
    );
    expect(bestMonths(overall)).toBe("Nov–Mar");
    expect(bestMonths(Object.fromEntries(Array.from({ length: 12 }, (_, i) => [String(i + 1), 80])))).toBe("Year round");
    expect(bestMonths({})).toBeNull();
  });
});

describe("new trip styles", () => {
  it("have a hotel category and a length factor in the quote policy, so none falls to a silent default", () => {
    for (const style of TripStyle.options) {
      expect(policy.travellerProfiles.hotelStarByStyle).toHaveProperty(style);
      expect(policy.travellerProfiles.byStyle).toHaveProperty(style);
      expect(hotelStarForStyle(style)).toBeTruthy();
    }
  });
});
