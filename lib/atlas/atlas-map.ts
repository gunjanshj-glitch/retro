/**
 * The geometry behind the atlas picker, kept free of React so it can be tested on its own.
 *
 * One continuous world map: every place we plan is a dot at its real position (Robinson, fitted by
 * scripts/build-maps/world.ts), drawn at every zoom. Nothing is grouped into a list or a cluster bubble: dots
 * that sit close together are told apart by zooming (a tap on a crowded spot zooms there) and by the pointer
 * picking the nearest dot, and labels are placed only where they fit.
 */
import { geoRobinson } from "d3-geo-projection";
import type { CoreBundle } from "@retro/core/atlas/schema";
import { containerPlaceIds } from "@retro/core/atlas/engine/bounds";
import { displayName } from "@/lib/display-names";

export type ViewBox = [number, number, number, number];
export type Box = { x0: number; y0: number; x1: number; y1: number };

export type WorldCountries = {
  viewBox: ViewBox;
  projection: { scale: number; translate: [number, number] };
  countries: { iso3: string; name: string; path: string; bbox: [number, number, number, number] }[];
};

export type AtlasPoint = {
  id: string;
  name: string;
  x: number;
  y: number;
  countryId: string;
  countryName: string;
  regionId: string;
  iso3: string | null;
  /** "Kerala" for an Indian place, else the country. */
  context: string;
  /** Our packages that include the place: the busier, the sooner its label shows. */
  packages: string[];
  /** Attractions planned as a day out from here (Universal Studios from Singapore). */
  sights: string[];
};

/** Every pickable place, projected. Whole-country places (Austria as a place) are left to their country. */
export function atlasPoints(core: CoreBundle, projection: WorldCountries["projection"]): AtlasPoint[] {
  const project = geoRobinson().scale(projection.scale).translate(projection.translate);
  const containers = containerPlaceIds(core);
  const country = new Map(core.countries.map((c) => [c.id, c]));
  const state = new Map(core.states.map((s) => [s.id, s.name]));
  const packages = new Map<string, string[]>();
  for (const pkg of core.packages) for (const id of pkg.placeIds) packages.set(id, [...(packages.get(id) ?? []), displayName(pkg.name)]);
  const sights = new Map<string, string[]>();
  for (const s of core.sights ?? []) sights.set(s.hubPlaceId, [...(sights.get(s.hubPlaceId) ?? []), displayName(s.name)]);

  const out: AtlasPoint[] = [];
  for (const p of core.places) {
    if (containers.has(p.id) || p.lat == null || p.lon == null) continue;
    const c = country.get(p.countryId);
    const xy = project([p.lon, p.lat]);
    if (!c || !xy) continue;
    const countryName = displayName(c.name);
    out.push({
      id: p.id,
      name: displayName(p.name),
      x: xy[0],
      y: xy[1],
      countryId: c.id,
      countryName,
      regionId: c.regionId,
      iso3: c.iso3,
      context: (p.stateId && state.get(p.stateId)) || countryName,
      packages: packages.get(p.id) ?? [],
      sights: sights.get(p.id) ?? [],
    });
  }
  return out;
}

export function boxOf(points: { x: number; y: number }[]): Box | null {
  if (!points.length) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of points) {
    x0 = Math.min(x0, p.x);
    y0 = Math.min(y0, p.y);
    x1 = Math.max(x1, p.x);
    y1 = Math.max(y1, p.y);
  }
  return { x0, y0, x1, y1 };
}

/**
 * The map's full extent: everywhere we plan, with a margin, stretched to the frame's shape so a tall phone
 * frame shows more of the map instead of empty bands, and kept inside the world.
 */
export function baseView(points: AtlasPoint[], world: ViewBox, aspect: number, margin = 14): ViewBox {
  const b = boxOf(points) ?? { x0: world[0], y0: world[1], x1: world[0] + world[2], y1: world[1] + world[3] };
  // The world, grown to hold every place: Fiji sits just past the antimeridian edge of the fitted outline.
  const wx = Math.min(world[0], b.x0 - margin), wy = Math.min(world[1], b.y0 - margin);
  const ww = Math.max(world[0] + world[2], b.x1 + margin) - wx, wh = Math.max(world[1] + world[3], b.y1 + margin) - wy;
  let x0 = b.x0 - margin, x1 = b.x1 + margin, y0 = b.y0 - margin, y1 = b.y1 + margin;
  const a = Number.isFinite(aspect) && aspect > 0 ? aspect : ww / wh;
  if ((x1 - x0) / (y1 - y0) < a) {
    const w = (y1 - y0) * a, cx = (x0 + x1) / 2;
    x0 = cx - w / 2;
    x1 = cx + w / 2;
  } else {
    const h = (x1 - x0) / a, cy = (y0 + y1) / 2;
    y0 = cy - h / 2;
    y1 = cy + h / 2;
  }
  // Keep it on the world, sliding rather than squashing where the frame is taller than the map can fill.
  const w = Math.min(x1 - x0, ww), h = Math.min(y1 - y0, wh);
  const cx = Math.min(Math.max((x0 + x1) / 2, wx + w / 2), wx + ww - w / 2);
  const cy = Math.min(Math.max((y0 + y1) / 2, wy + h / 2), wy + wh - h / 2);
  return [cx - w / 2, cy - h / 2, w, h];
}

/**
 * Frames a set of places: never tighter than a small country (18 units is about 6 degrees), so one place still
 * shows its neighbours and the coastline around it.
 */
export function framing(points: { x: number; y: number }[], minSpan = 18): { box: Box; padding: number } | null {
  const b = boxOf(points);
  if (!b) return null;
  const cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2;
  const w = Math.max(b.x1 - b.x0, minSpan), h = Math.max(b.y1 - b.y0, minSpan * 0.6);
  return { box: { x0: cx - w / 2, y0: cy - h / 2, x1: cx + w / 2, y1: cy + h / 2 }, padding: Math.max(w, h) * 0.16 + 1 };
}

/** The dots within `radius` map units of a point, nearest first. */
export function near<P extends { x: number; y: number }>(points: P[], x: number, y: number, radius: number): P[] {
  const r2 = radius * radius;
  return points
    .map((p) => ({ p, d: (p.x - x) ** 2 + (p.y - y) ** 2 }))
    .filter((e) => e.d <= r2)
    .sort((a, b) => a.d - b.d)
    .map((e) => e.p);
}

export type Label = { id: string; text: string; x: number; y: number; anchor: "start" | "end" };

/**
 * Which names fit on screen, in priority order. Each label is tried to the right of its dot, then to the left;
 * one that would overlap a label already placed is left out (the dot stays, and hovering it names it).
 * Positions are in screen pixels.
 */
export function placeLabels(
  candidates: { id: string; text: string; sx: number; sy: number; dotPx: number }[],
  width: number,
  height: number,
  max = 70,
  avoid: { x0: number; y0: number; x1: number; y1: number }[] = [],
): Label[] {
  const placed: { x0: number; y0: number; x1: number; y1: number }[] = [...avoid];
  const out: Label[] = [];
  const CHAR = 6.7, H = 15, GAP = 4;
  for (const c of candidates) {
    if (out.length >= max) break;
    const w = c.text.length * CHAR + 6;
    for (const side of ["start", "end"] as const) {
      const x0 = side === "start" ? c.sx + c.dotPx + GAP : c.sx - c.dotPx - GAP - w;
      const box = { x0, y0: c.sy - H / 2, x1: x0 + w, y1: c.sy + H / 2 };
      if (box.x0 < 2 || box.x1 > width - 2 || box.y0 < 2 || box.y1 > height - 2) continue;
      if (placed.some((p) => box.x0 < p.x1 && box.x1 > p.x0 && box.y0 < p.y1 && box.y1 > p.y0)) continue;
      placed.push(box);
      out.push({ id: c.id, text: c.text, x: side === "start" ? box.x0 + 3 : box.x1 - 3, y: c.sy, anchor: side });
      break;
    }
  }
  return out;
}

/**
 * The opening view: everywhere we plan, filling the frame. In a frame narrower than the map (a phone) that
 * means filling its height and cropping the sides, which the traveller pans to, rather than a thin strip of
 * world between two bands of sea.
 */
export function homeBox(points: { x: number; y: number }[], aspect: number, margin = 10): Box | null {
  const b = boxOf(points);
  if (!b) return null;
  const x0 = b.x0 - margin, x1 = b.x1 + margin, y0 = b.y0 - margin, y1 = b.y1 + margin;
  const w = x1 - x0, h = y1 - y0;
  // A landscape or square frame shows it all (sea above and below is fine); only a portrait one crops.
  if (w / h <= aspect || aspect >= 1) return { x0, y0, x1, y1 };
  // Centre the crop on where most places are, not on the middle of the box.
  const cx = points.reduce((s, p) => s + p.x, 0) / points.length;
  const cw = h * aspect;
  const left = Math.min(Math.max(cx - cw / 2, x0), x1 - cw);
  return { x0: left, y0, x1: left + cw, y1 };
}
