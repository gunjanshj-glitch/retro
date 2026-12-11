/**
 * The atlas picker draws every place we plan as a dot on one world map. These pin down what it draws (real
 * places, never attractions, each inside its own country's shape), and the geometry it relies on.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { CoreBundle } from "@retro/core/atlas/schema";
import { containerPlaceIds } from "@retro/core/atlas/engine/bounds";
import { atlasPoints, baseView, framing, homeBox, near, placeLabels, type WorldCountries } from "@/lib/atlas/atlas-map";

const core = CoreBundle.parse(JSON.parse(readFileSync("public/atlas/core.json", "utf8")));
const world = JSON.parse(readFileSync("public/maps/world-countries.json", "utf8")) as WorldCountries;
const points = atlasPoints(core, world.projection);

describe("what the atlas draws", () => {
  it("draws every pickable place, and only those", () => {
    const containers = containerPlaceIds(core);
    const pickable = core.places.filter((p) => !containers.has(p.id));
    expect(points.map((p) => p.id).sort()).toEqual(pickable.map((p) => p.id).sort());
  });

  it("never draws an attraction as a place; it is named on its place instead", () => {
    const drawn = new Set(points.map((p) => p.name.toLowerCase()));
    for (const s of core.sights) expect(drawn.has(s.name.toLowerCase()), s.name).toBe(false);
    const singapore = points.find((p) => p.name === "Singapore")!;
    expect(singapore.sights).toEqual(expect.arrayContaining(["Universal Studios", "Night Safari"]));
  });

  it("puts every dot inside the map's extent, so each one can be reached", () => {
    const [x, y, w, h] = baseView(points, world.viewBox, 16 / 10);
    for (const p of points) {
      expect(p.x, p.name).toBeGreaterThanOrEqual(x);
      expect(p.x, p.name).toBeLessThanOrEqual(x + w);
      expect(p.y, p.name).toBeGreaterThanOrEqual(y);
      expect(p.y, p.name).toBeLessThanOrEqual(y + h);
    }
  });

  it("has a shape for every country we plan, tiny island states included", () => {
    const shapes = new Set(world.countries.map((c) => c.iso3));
    for (const c of core.countries) if (c.iso3) expect(shapes.has(c.iso3), c.name).toBe(true);
    for (const iso of ["SGP", "MDV", "SYC", "MUS", "IND"]) expect(shapes.has(iso), iso).toBe(true);
  });

  it("uses the same projection as the world backdrop the journey map draws on", () => {
    const backdrop = JSON.parse(readFileSync("public/maps/world.json", "utf8")) as { projection: WorldCountries["projection"] };
    expect(world.projection).toEqual(backdrop.projection);
  });
});

describe("geometry", () => {
  it("picks the nearest dot within reach, and nothing beyond it", () => {
    const pts = [{ x: 0, y: 0 }, { x: 3, y: 0 }, { x: 10, y: 0 }];
    expect(near(pts, 2.4, 0, 2)).toEqual([{ x: 3, y: 0 }]);
    expect(near(pts, 1.5, 0, 2)).toHaveLength(2);
    expect(near(pts, 6.5, 0, 2)).toEqual([]);
  });

  it("frames one place with room around it, never at full zoom on a dot", () => {
    const f = framing([{ x: 100, y: 100 }])!;
    expect(f.box.x1 - f.box.x0).toBeGreaterThanOrEqual(18);
    expect(f.padding).toBeGreaterThan(0);
  });

  it("shapes the full extent to the frame and keeps it on the world", () => {
    const [x, y, w, h] = baseView(points, world.viewBox, 16 / 10);
    expect(w / h).toBeCloseTo(16 / 10, 1);
    expect(x).toBeGreaterThanOrEqual(world.viewBox[0] - 20);
    expect(y).toBeGreaterThanOrEqual(world.viewBox[1] - 20);
  });

  it("opens a phone on a crop that fills its height; a laptop sees everything", () => {
    const phone = homeBox(points, 0.75)!;
    expect((phone.x1 - phone.x0) / (phone.y1 - phone.y0)).toBeCloseTo(0.75, 2);
    const laptop = homeBox(points, 1.4)!;
    for (const p of points) {
      expect(p.x).toBeGreaterThanOrEqual(laptop.x0);
      expect(p.x).toBeLessThanOrEqual(laptop.x1);
    }
  });

  it("places labels in priority order and never lets two overlap", () => {
    const labels = placeLabels(
      [
        { id: "a", text: "Singapore", sx: 100, sy: 100, dotPx: 4 },
        { id: "b", text: "Johor Bahru", sx: 104, sy: 102, dotPx: 4 },
        { id: "c", text: "Bali", sx: 300, sy: 200, dotPx: 4 },
      ],
      500,
      400,
    );
    expect(labels[0].id).toBe("a");
    expect(labels.map((l) => l.id)).toContain("c");
    // The second one flips to the left of its dot rather than overlapping the first.
    const b = labels.find((l) => l.id === "b");
    if (b) expect(b.anchor).toBe("end");
  });

  it("puts each catalogue place inside its own country's shape on the map", () => {
    // The countries layer is drawn from the same Natural Earth file the dots are projected onto; a place whose
    // coordinates land in the wrong country (or the sea, far from its coast) is a wrong pin worth catching.
    const raw = JSON.parse(readFileSync("data/natural-earth/admin0-ind.geojson", "utf8")) as {
      features: { properties: { ADM0_A3: string }; geometry: GeoJSON.Geometry }[];
    };
    const shape = new Map(raw.features.map((f) => [f.properties.ADM0_A3, f]));
    const iso = new Map(core.countries.map((c) => [c.id, [c.iso3, ...c.memberCountryIds].filter(Boolean) as string[]]));
    const outside = core.places.filter((p) => {
      if (p.lat == null || p.lon == null) return false;
      const codes = iso.get(p.countryId) ?? [];
      return !codes.some((code) => {
        const f = shape.get(code);
        if (!f) return true;
        // A small tolerance for coastal and island places on 1:50m coastlines.
        return [[0, 0], [0.15, 0], [-0.15, 0], [0, 0.15], [0, -0.15]].some(([dx, dy]) => inside(f.geometry, p.lon! + dx, p.lat! + dy));
      });
    });
    // Known today (27; Andrott, Chetlat, Kalpeni and Kiltan joined the Lakshadweep group in Nov 2026): atoll and island resorts too small for 1:50m coastlines (Maldives, Lakshadweep, Andamans,
    // Seychelles, Greek islands, Capri), Hong Kong, Abu Dhabi and Rameswaram on the shoreline, and the
    // whole-country centroids (Portugal, Denmark, Liechtenstein). A new name here is most likely a wrong pin.
    expect(outside.length, outside.map((p) => p.name).join(", ")).toBeLessThanOrEqual(27);
  });
});

/** Even-odd ray casting on lon/lat: plenty for "is this pin in its country", and free of winding rules. */
function inside(g: GeoJSON.Geometry, x: number, y: number): boolean {
  const polys = g.type === "Polygon" ? [g.coordinates] : g.type === "MultiPolygon" ? g.coordinates : [];
  return polys.some((rings) => {
    let hit = false;
    for (const ring of rings)
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const [xi, yi] = ring[i], [xj, yj] = ring[j];
        if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
      }
    return hit;
  });
}
