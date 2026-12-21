import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CoreBundle, type DestinationBundle } from "@retro/core/atlas/schema";
import { hoursLabel, placeProfile, regionGroups, regionSummaries } from "../../mobile/src/features/destinations/browse";

const DIR = path.join(process.cwd(), "public", "atlas");
const core = CoreBundle.parse(JSON.parse(readFileSync(path.join(DIR, "core.json"), "utf8")));
const bundle = (id: string) => JSON.parse(readFileSync(path.join(DIR, "destinations", `${id}.json`), "utf8")) as DestinationBundle;

describe("phone destination browsing", () => {
  it("lists every region that has places, and every place sits in exactly one group", () => {
    const regions = regionSummaries(core);
    expect(regions.length).toBe(10);
    const listed = regions.flatMap((r) => regionGroups(core, r.id).flatMap((g) => g.places.map((p) => p.id)));
    expect(new Set(listed).size).toBe(listed.length);
    expect(listed.length).toBe(core.places.length);
  });

  it("India is grouped by state, with Kerala's hill stations under Kerala", () => {
    const groups = regionGroups(core, "india");
    expect(groups.length).toBeGreaterThan(10);
    const kerala = groups.find((g) => g.name === "Kerala");
    expect(kerala?.places.map((p) => p.id)).toEqual(expect.arrayContaining(["cochin", "munnar", "thekkady"]));
  });

  it("Europe is grouped by country", () => {
    const names = regionGroups(core, "europe").map((g) => g.name);
    expect(names).toContain("France");
    expect(names).not.toContain("Europe");
  });

  it("a place's profile has where, outings without day trips, and the packages visiting it", () => {
    const patna = core.places.find((p) => p.id === "patna")!;
    const prof = placeProfile(core, patna, bundle("patna"));
    expect(prof.where).toBe("Bihar, India");
    expect(prof.outings.length).toBeGreaterThan(0);
    expect(prof.outings.every((o) => o.hours > 0)).toBe(true);
    expect(prof.bestMonths.length).toBeLessThanOrEqual(4);
    for (const p of prof.packages) expect(p.placeIds).toContain("patna");
  });

  it("a place without a bundle still opens", () => {
    const p = core.places[0];
    const prof = placeProfile(core, p, null);
    expect(prof.outings).toEqual([]);
    expect(prof.summary).toBeNull();
  });

  it("labels outing lengths", () => {
    expect([hoursLabel(8), hoursLabel(6), hoursLabel(4), hoursLabel(1), hoursLabel(2.5)]).toEqual(["Full day", "Most of a day", "Half day", "1 hour", "2.5 hours"]);
  });
});
