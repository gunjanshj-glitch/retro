import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { fireEvent, render, screen } from "@testing-library/react";
import { CoreBundle } from "@retro/core/atlas/schema";
import { evaluatePlaceSelectability } from "@retro/core/atlas/engine/bounds";
import { bestPackageFor, buildSearchIndex, companionsFor, searchPlaces, searchPlacesDetailed } from "@/lib/atlas/place-search";
import { PlaceSearch } from "@/components/plan/PlaceSearch";

/**
 * The map picker's search: only places and countries the planner can quote are ever offered, and picking one
 * brings the places our packages pair it with.
 */
const core = CoreBundle.parse(JSON.parse(readFileSync("public/atlas/core.json", "utf8")));
const index = buildSearchIndex(core);
const placeIds = new Set(core.places.map((p) => p.id));

describe("searching destinations", () => {
  it("offers only catalogue places and countries, never the typed text itself", () => {
    for (const q of ["ba", "par", "thai", "is", "x"])
      for (const h of searchPlaces(index, q, 20)) {
        if (h.kind === "place") expect(placeIds.has(h.placeId)).toBe(true);
        else expect(core.countries.some((c) => c.id === h.countryId && !c.isCluster)).toBe(true);
      }
    expect(searchPlaces(index, "zzqq")).toEqual([]);
  });

  it("puts the country first and then its towns when a country is typed", () => {
    const hits = searchPlaces(index, "thai");
    expect(hits[0]).toMatchObject({ kind: "country", name: "Thailand" });
    expect(hits.slice(1).some((h) => h.kind === "place" && h.name === "Bangkok")).toBe(true);
  });

  it("finds places by their state and ignores accents", () => {
    expect(searchPlaces(index, "kashmir").some((h) => h.kind === "place" && h.name === "Gulmarg")).toBe(true);
    expect(searchPlaces(index, "cesky")[0]).toMatchObject({ kind: "place", name: "Český Krumlov" });
    // An attraction is a day out from a place, never a destination of its own.
    expect(searchPlaces(index, "universal studios").some((h) => h.kind === "place" && h.name === "Universal Studios")).toBe(false);
    // ...but searching for one finds the place it is a day out from.
    expect(searchPlaces(index, "universal studios")[0]).toMatchObject({ kind: "place", name: "Singapore", via: "Universal Studios" });
    expect(searchPlaces(index, "jungfrau")[0]).toMatchObject({ kind: "place", name: "Interlaken" });
  });

  it("ignores case and spaces, and knows the old names of renamed cities", () => {
    const first = (q: string) => searchPlaces(index, q)[0];
    for (const q of ["bengaluru", "BENGALURU", "  Bengaluru ", "bangalore", "Bangalore"])
      expect(first(q)).toMatchObject({ kind: "place", name: "Bengaluru" });
    expect(first("kochi")).toMatchObject({ kind: "place", name: "Cochin" });
    expect(first("mysore")).toMatchObject({ kind: "place", name: "Mysuru" });
    expect(first("bombay")).toMatchObject({ kind: "place", name: "Mumbai" });
    expect(first("newdelhi")).toMatchObject({ kind: "place", name: "New Delhi" });
    expect(first("portblair")).toMatchObject({ kind: "place", name: "Port Blair" });
  });

  it("offers the closest places when a name is misspelt, and says so", () => {
    const names = (q: string) => searchPlaces(index, q).map((h) => h.name);
    expect(names("munar")[0]).toBe("Munnar");
    expect(names("thekkaddy")[0]).toBe("Thekkady");
    expect(names("darjiling")[0]).toBe("Darjeeling");
    expect(names("bankok")[0]).toBe("Bangkok");
    expect(names("kasmir")).toContain("Gulmarg");
    expect(searchPlacesDetailed(index, "munar").approximate).toBe(true);
    // A correct search is never padded with guesses.
    expect(searchPlacesDetailed(index, "munnar")).toMatchObject({ approximate: false, hits: [{ name: "Munnar" }] });
  });

  it("lists a state's places however the state is spelt", () => {
    for (const q of ["kerala", "Kerala", "kerela", "kerla"]) {
      const names = searchPlaces(index, q).map((h) => h.name);
      for (const town of ["Cochin", "Munnar", "Thekkady", "Alleppey"]) expect(names).toContain(town);
    }
  });

  it("never offers a whole-country place, which cannot be picked on its own", () => {
    const parents = new Set(core.places.map((p) => p.parentPlaceId).filter(Boolean));
    for (const e of index.entries) if (e.hit.kind === "place") expect(parents.has(e.hit.placeId)).toBe(false);
  });

  it("starts an empty box on places from our packages", () => {
    expect(index.popular.length).toBeGreaterThan(0);
    expect(index.popular.every((h) => h.kind === "place" && h.packages.length > 0)).toBe(true);
  });
});

describe("what goes well with the trip", () => {
  it("suggests a package's other places first, and the whole package route", () => {
    const sel = evaluatePlaceSelectability(core, ["cairo"]);
    const allowed = (id: string) => sel.get(id)?.allowed !== false;
    const companions = companionsFor(core, ["cairo"], allowed);
    expect(companions[0]).toMatchObject({ source: "package", placeId: "luxor" });
    expect(companions.every((c) => c.placeId !== "cairo" && allowed(c.placeId))).toBe(true);
    expect(bestPackageFor(core, ["cairo"], allowed)).toMatchObject({ name: "Mystic Egypt" });
  });

  it("falls back to nearby places in the same country", () => {
    const companions = companionsFor(core, ["paris"], () => true);
    expect(companions.length).toBeGreaterThan(0);
    const france = core.places.find((p) => p.id === "paris")!.countryId;
    expect(companions.every((c) => core.places.find((p) => p.id === c.placeId)!.countryId === france)).toBe(true);
  });
});

describe("the search box", () => {
  const setup = (selected: string[] = []) => {
    const onPickPlace = vi.fn();
    const onPickCountry = vi.fn();
    render(
      <PlaceSearch
        index={index}
        selected={new Set(selected)}
        selectability={evaluatePlaceSelectability(core, selected)}
        onPickPlace={onPickPlace}
        onPickCountry={onPickCountry}
      />,
    );
    return { onPickPlace, onPickCountry, box: screen.getByRole("combobox") };
  };

  it("picks the highlighted suggestion with the keyboard", () => {
    const { box, onPickPlace } = setup();
    fireEvent.change(box, { target: { value: "bali" } });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(onPickPlace).toHaveBeenCalledWith("bali");
    expect((box as HTMLInputElement).value).toBe("");
  });

  it("moves through suggestions with the arrows and picks a country", () => {
    const { box, onPickCountry, onPickPlace } = setup();
    fireEvent.change(box, { target: { value: "egy" } });
    fireEvent.keyDown(box, { key: "ArrowDown" });
    fireEvent.keyDown(box, { key: "ArrowUp" });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(onPickCountry).toHaveBeenCalledWith(expect.stringMatching(/egypt/));
    expect(onPickPlace).not.toHaveBeenCalled();
  });

  it("will not pick a place that cannot combine with the trip so far", () => {
    const { box, onPickPlace } = setup(["bali"]);
    fireEvent.change(box, { target: { value: "gulmarg" } });
    const option = screen.getByRole("option", { name: /Gulmarg/ });
    expect(option).toHaveAttribute("aria-disabled", "true");
    fireEvent.pointerDown(option);
    expect(onPickPlace).not.toHaveBeenCalled();
  });

  it("says plainly when nothing matches", () => {
    const { box } = setup();
    fireEvent.change(box, { target: { value: "atlantis" } });
    expect(screen.getByRole("status").textContent).toMatch(/don.t plan trips to/i);
  });
});
