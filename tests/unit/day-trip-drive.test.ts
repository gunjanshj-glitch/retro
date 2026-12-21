import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { CoreBundle, type Route } from "@retro/core/atlas/schema";
import {
  dayTripDrive,
  dayTripPlaceIds,
  dayTripDriveLimit,
  isDayTripHill,
  withinDayTripReach,
  workbookRoadMinutes,
} from "@retro/core/atlas/engine/daytrips";
import config from "../../content/day-trips.json";
import { applyRuntimePolicy } from "@retro/core/atlas/engine/runtime-policy";

/**
 * A day trip is only offered when it can be done in a day. These pairs are the acceptance table from the
 * day-trips spec: the drive estimate is fast on real roads and hours out in the hills, so the rules must
 * keep the true day outs and drop the ones that only look close on a map.
 */
const DIR = path.join("public", "atlas");
const core = CoreBundle.parse(JSON.parse(readFileSync(path.join(DIR, "core.json"), "utf8")));
const routes = (JSON.parse(readFileSync(path.join(DIR, "routes.json"), "utf8")) as { routes: Route[] }).routes;
const workbook = workbookRoadMinutes(routes);
const place = (id: string) => {
  const p = core.places.find((x) => x.id === id);
  if (!p) throw new Error(`no place ${id}`);
  return p;
};
const reachable = (a: string, b: string, pace: "relaxed" | "balanced" | "packed" = "balanced") =>
  withinDayTripReach(dayTripDrive(place(a), place(b), workbook), pace);

describe("day-trip drive times", () => {
  it.each([
    ["patna", "vaishali"],
    ["patna", "nalanda"],
    ["rajgir", "nalanda"],
    ["north-goa", "panaji"],
    ["dubai", "sharjah"],
  ])("offers %s to %s as a day trip", (a, b) => {
    expect(reachable(a, b)).toBe(true);
    expect(reachable(b, a)).toBe(true);
  });

  it.each([
    ["munnar", "kodaikanal"], // hill roads: most of a day, not 86 minutes
    ["leh", "hunder"], // over Khardung La
    ["munnar", "cochin"], // about four hours down the ghats
    ["patna", "gaya"], // about three hours each way
  ])("does not offer %s to %s", (a, b) => {
    expect(reachable(a, b)).toBe(false);
  });

  it("never offers hill country on an estimated time, only on a confirmed one", () => {
    expect(isDayTripHill(place("munnar"))).toBe(true); // a hill station in a plains state
    expect(isDayTripHill(place("gulmarg"))).toBe(true); // Kashmir
    expect(isDayTripHill(place("patna"))).toBe(false);
    // No confirmed time for this pair (one leg had no source), so it is never offered.
    expect(dayTripDrive(place("pahalgam"), place("yusmarg"), workbook)).toBeNull();
    // A researched time is used: Pahalgam to Daksum is about three hours.
    expect(dayTripDrive(place("pahalgam"), place("daksum"), workbook)).toMatchObject({ source: "agency", minutes: 180 });
    // A confirmed time is used as given: Munnar to Thekkady is about four hours, too far for a day out.
    expect(dayTripDrive(place("munnar"), place("thekkady"), workbook)).toMatchObject({ source: "agency" });
  });

  it("holds an estimated drive to a stricter limit than a confirmed one", () => {
    expect(dayTripDriveLimit("balanced", "agency")).toBe(150);
    expect(dayTripDriveLimit("balanced", "estimate")).toBe(105);
    expect(dayTripDriveLimit("packed", "workbook")).toBe(180);
    // Young children are held to the relaxed limit whatever the pace.
    expect(dayTripDriveLimit("packed", "agency", true)).toBe(90);
    // Patna to Nalanda reads about 100 estimated minutes: a day trip at a balanced pace, not at a relaxed one.
    expect(reachable("patna", "nalanda", "relaxed")).toBe(false);
  });

  it("never crosses a border or leaves the island", () => {
    const abroad = core.places.find((p) => p.countryId !== place("patna").countryId && p.lat != null)!;
    expect(dayTripDrive(place("patna"), abroad, workbook)).toBeNull();
    expect(dayTripDrive(place("port-blair"), place("havelock-island"), workbook)).toBeNull();
  });

  it("only lists places and states that exist, so a typo in the agency file cannot silently do nothing", () => {
    const ids = new Set(core.places.map((p) => p.id));
    const states = new Set(core.states.map((s) => s.id));
    const countries = new Set(core.countries.map((c) => c.id));
    for (const id of config.hillPlaces) expect(ids, id).toContain(id);
    for (const id of config.hillStates) expect(states, id).toContain(id);
    for (const id of config.hillCountries) expect(countries, id).toContain(id);
    for (const p of config.pairs as { from: string; to: string }[]) {
      expect(ids, p.from).toContain(p.from);
      expect(ids, p.to).toContain(p.to);
    }
  });

  it("names the nearby places a caller must load, a few a stop and never a stop itself", () => {
    const panaji = dayTripPlaceIds(core, routes, { pace: "balanced", childAges: [] }, ["panaji"]);
    expect(panaji).toEqual(expect.arrayContaining(["north-goa", "south-goa"]));
    expect(panaji.length).toBeLessThanOrEqual(6);
    expect(dayTripPlaceIds(core, routes, { pace: "balanced", childAges: [] }, ["panaji", "north-goa"])).not.toContain("north-goa");
    // Hill country offers nothing until the agency confirms a drive time.
    expect(dayTripPlaceIds(core, routes, { pace: "balanced", childAges: [] }, ["munnar"])).toEqual([]);
  });

  it("takes the agency's corrections from the synced catalogue, without an app release", () => {
    const original = structuredClone(config) as unknown as Record<string, unknown>;
    const ask = () => dayTripPlaceIds(core, routes, { pace: "balanced", childAges: [] }, ["panaji"]);
    expect(ask()).toContain("north-goa");
    try {
      // What an installed app does with the catalogue's copy of content/day-trips.json.
      applyRuntimePolicy({ dayTrips: { ...original, pairs: [{ from: "panaji", to: "north-goa", deny: true }], hillPlaces: [...config.hillPlaces, "south-goa"] } });
      expect(ask()).not.toContain("north-goa");
      expect(ask()).not.toContain("south-goa");
    } finally {
      applyRuntimePolicy({ dayTrips: original });
    }
    expect(ask()).toEqual(expect.arrayContaining(["north-goa", "south-goa"]));
  });
});
