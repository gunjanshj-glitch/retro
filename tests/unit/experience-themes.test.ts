import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import themesFile from "@/content/experience-themes.json";
import { bestTripsByMonth, loadThemes, tripCards } from "@/lib/experiences";

describe("experience themes", () => {
  it("lists only packages that exist and have a photo", () => {
    const cards = tripCards();
    const missing = themesFile.themes.flatMap((t) => t.packages.filter((id) => !cards.has(id)).map((id) => `${t.slug}: ${id}`));
    expect(missing).toEqual([]);
  });

  it("gives every theme a cover that exists, all different, and at least six trips", () => {
    const covers = loadThemes().map((t) => t.cover);
    expect(new Set(covers).size).toBe(covers.length);
    for (const t of loadThemes()) {
      expect(t.cover, t.slug).toBeTruthy();
      expect(existsSync(`public${t.cover}`), t.cover!).toBe(true);
      expect(t.trips.length, t.slug).toBeGreaterThanOrEqual(6);
    }
  });

  it("picks trips for every month from the places' own scores, varied by region", () => {
    const months = bestTripsByMonth();
    expect(months).toHaveLength(12);
    for (const list of months) {
      expect(list.length).toBeGreaterThanOrEqual(6);
      const india = list.filter((c) => c.regionId === "india").length;
      expect(india).toBeLessThanOrEqual(4);
    }
    // Seasons differ: December's best trips are not simply June's.
    const dec = months[11].map((c) => c.id).join();
    const jun = months[5].map((c) => c.id).join();
    expect(dec).not.toEqual(jun);
  });
});
