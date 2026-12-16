/**
 * Search and "goes well with" suggestions for the map picker.
 *
 * Everything here works from the catalogue alone (the core bundle), so the
 * search can only ever offer somewhere the planner can actually quote: a typed
 * string never becomes a destination, only a pick from these results does.
 */
import type { CoreBundle } from "@retro/core/atlas/schema";
import { containerPlaceIds } from "@retro/core/atlas/engine/bounds";
import { displayName } from "@/lib/display-names";

type Place = CoreBundle["places"][number];

export type SearchHit =
  | {
      kind: "place";
      placeId: string;
      name: string;
      /** "Thailand · South East Asia" */
      context: string;
      countryId: string;
      regionId: string | null;
      /** Names of our packages this place is part of. */
      packages: string[];
      /** Set when the match was one of the place's sights: "Universal Studios" finds Singapore. */
      via?: string;
    }
  | {
      kind: "country";
      countryId: string;
      name: string;
      context: string;
      regionId: string;
      /** Pickable places in the country. */
      placeCount: number;
    };

export type SearchIndex = {
  /** Each term carries a weight: 1 for the entry's own name, less for the state or country it sits in. */
  entries: { hit: SearchHit; terms: [string, number][] }[];
  /** The places most often found in our packages, for an empty search box. */
  popular: SearchHit[];
};

/** Lower-case, accents stripped, punctuation folded to spaces: "Île-aux-Cerfs" -> "ile aux cerfs". */
export function normalise(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/**
 * Other spellings people type for a place whose catalogue name is spelt one way (the agency's master says
 * "Bangaon"; the town is as often written "Bongaon"). Keyed by place id; each spelling finds the place
 * as if it were its own name.
 */
const ALT_SPELLINGS: Record<string, string[]> = {
  bangaon: ["Bongaon"],
  "faridabad-surajkund": ["Surajkund"],
  "udaipur-tripura-sundari-temple": ["Tripura Sundari", "Matabari"],
  "neermahal-melaghar": ["Neermahal", "Nirmahal", "Melaghar"],
  "bodh-gaya": ["Bodhgaya"],
  "morni-hills": ["Morni"],
  howrah: ["Haora"],
  bolpur: ["Santiniketan", "Shantiniketan"],
  chandannagore: ["Chandannagar", "Chandernagore"],
  mandarmani: ["Mandarani", "Mandermani", "Mandarmoni"],
};

export function buildSearchIndex(core: CoreBundle): SearchIndex {
  const containers = containerPlaceIds(core);
  const country = new Map(core.countries.map((c) => [c.id, c]));
  const region = new Map(core.regions.map((r) => [r.id, r]));
  const state = new Map(core.states.map((s) => [s.id, s]));
  const packagesOf = new Map<string, string[]>();
  for (const pkg of core.packages)
    for (const id of pkg.placeIds) packagesOf.set(id, [...(packagesOf.get(id) ?? []), displayName(pkg.name)]);

  const entries: SearchIndex["entries"] = [];
  const placesIn = new Map<string, number>();

  for (const p of core.places) {
    // A whole-country place is never pickable on its own: the country result stands in for it.
    if (containers.has(p.id)) continue;
    const c = country.get(p.countryId);
    if (!c) continue;
    const name = displayName(p.name);
    const countryName = displayName(c.name);
    placesIn.set(c.id, (placesIn.get(c.id) ?? 0) + 1);
    const st = p.stateId ? state.get(p.stateId) : undefined;
    const hit: SearchHit = {
      kind: "place",
      placeId: p.id,
      name,
      // "Goa · India" for Indian places, "Thailand · South East Asia" elsewhere: never "India · India".
      context: [...new Set([st?.name, c.isCluster ? null : countryName, region.get(c.regionId)?.name].filter((x): x is string => Boolean(x)))]
        .slice(0, 2)
        .join(" · "),
      countryId: c.id,
      regionId: c.regionId ?? null,
      packages: packagesOf.get(p.id) ?? [],
    };
    entries.push({
      hit,
      terms: [
        [normalise(name), 1],
        [normalise(p.slug.replace(/-/g, " ")), 1],
        ...(ALT_SPELLINGS[p.id] ?? []).map((alt) => [normalise(alt), 0.95] as [string, number]),
        // "Kashmir" finds Srinagar and Gulmarg; "Thailand" lists its towns under the country itself.
        ...(st ? [[normalise(st.name), 0.6] as [string, number]] : []),
        ...(c.isCluster ? [] : [[normalise(countryName), 0.45] as [string, number]]),
      ],
    });
  }

  // An attraction is never a destination, but people search for it: "Universal Studios" or "Jungfraujoch"
  // finds the place it is a day out from, saying why.
  const hubHit = new Map(entries.map((e) => [e.hit.kind === "place" ? e.hit.placeId : "", e.hit]));
  for (const sight of core.sights ?? []) {
    const hub = hubHit.get(sight.hubPlaceId);
    if (!hub || hub.kind !== "place") continue;
    entries.push({
      hit: { ...hub, via: sight.name, context: `${sight.name} is a day out from here` },
      terms: [[normalise(sight.name), 0.95]],
    });
  }

  for (const c of core.countries) {
    // Marketing clusters ("Europen Cluster 1") are not somewhere a traveller would type.
    if (c.isCluster || !placesIn.get(c.id)) continue;
    const hit: SearchHit = {
      kind: "country",
      countryId: c.id,
      name: displayName(c.name),
      context: region.get(c.regionId)?.name ?? "",
      regionId: c.regionId,
      placeCount: placesIn.get(c.id) ?? 0,
    };
    entries.push({ hit, terms: [[normalise(displayName(c.name)), 1], [normalise(c.name), 1]] });
  }

  const popular = entries
    .filter((e) => e.hit.kind === "place" && !e.hit.via && e.hit.packages.length > 0)
    .map((e) => e.hit)
    // One per country keeps the starter list varied rather than six Moroccan towns.
    .filter((h, i, all) => all.findIndex((x) => x.kind === "place" && h.kind === "place" && x.countryId === h.countryId) === i)
    .slice(0, 6);

  return { entries, popular };
}

/**
 * Ranks every entry against what has been typed. A whole-name prefix beats a
 * word prefix beats a match anywhere; countries edge out places on a tie so
 * "thai" offers Thailand before Thai-something towns.
 */
export function searchPlaces(index: SearchIndex, query: string, limit = 8): SearchHit[] {
  const q = normalise(query);
  if (!q) return index.popular.slice(0, limit);
  const scored: { hit: SearchHit; score: number }[] = [];
  for (const { hit, terms } of index.entries) {
    let best = 0;
    for (const [t, weight] of terms) {
      let s = 0;
      if (t === q) s = 100;
      else if (t.startsWith(q)) s = 80 - Math.min(20, t.length - q.length) / 2;
      else if (t.split(" ").some((w) => w.startsWith(q))) s = 65;
      else if (q.length >= 3 && t.includes(q)) s = 40;
      best = Math.max(best, s * weight);
    }
    if (!best) continue;
    if (hit.kind === "country") best += 5;
    else if (hit.packages.length) best += 2;
    scored.push({ hit, score: best });
  }
  const seen = new Set<string>();
  return scored
    .sort((a, b) => b.score - a.score || a.hit.name.localeCompare(b.hit.name))
    // A place found both by its own name and through a sight is offered once, at its best match.
    .filter(({ hit }) => {
      const key = hit.kind === "place" ? `p:${hit.placeId}` : `c:${hit.countryId}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, limit)
    .map((s) => s.hit);
}

export type Companion = {
  placeId: string;
  name: string;
  /** Why it is suggested, in a few words: "In our Mystic Egypt package" or "2h away". */
  why: string;
  source: "package" | "nearby";
};

/** Great-circle distance in km. */
function km(a: Place, b: Place): number | null {
  if (a.lat == null || a.lon == null || b.lat == null || b.lon == null) return null;
  const r = Math.PI / 180;
  const h =
    Math.sin(((b.lat - a.lat) * r) / 2) ** 2 +
    Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((b.lon - a.lon) * r) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

/**
 * The places worth adding next to what is already picked: first those our own
 * packages put on the same itinerary (proof the combination works), then the
 * nearest places in the same countries. Only places the traveller can still
 * pick are offered, so a suggestion is never a dead end.
 */
export function companionsFor(
  core: CoreBundle,
  selected: string[],
  isAllowed: (placeId: string) => boolean,
  limit = 8,
): Companion[] {
  if (!selected.length) return [];
  const chosen = new Set(selected);
  const containers = containerPlaceIds(core);
  const byId = new Map(core.places.map((p) => [p.id, p]));
  const out: Companion[] = [];
  const taken = new Set<string>();
  const ok = (id: string) => !chosen.has(id) && !taken.has(id) && !containers.has(id) && byId.has(id) && isAllowed(id);

  // Packages that share the most places with the selection come first.
  const packages = core.packages
    .map((pkg) => ({ pkg, overlap: pkg.placeIds.filter((id) => chosen.has(id)).length }))
    .filter((x) => x.overlap > 0)
    .sort((a, b) => b.overlap - a.overlap);
  for (const { pkg } of packages)
    for (const id of pkg.placeIds) {
      if (!ok(id)) continue;
      taken.add(id);
      out.push({ placeId: id, name: displayName(byId.get(id)!.name), why: `In our ${displayName(pkg.name)} package`, source: "package" });
    }

  const anchors = selected.map((id) => byId.get(id)).filter((p): p is Place => Boolean(p));
  const countries = new Set(anchors.map((p) => p.countryId));
  const nearby = core.places
    .filter((p) => countries.has(p.countryId) && ok(p.id))
    .map((p) => ({ p, d: Math.min(...anchors.map((a) => km(a, p) ?? Infinity)) }))
    .filter((x) => Number.isFinite(x.d) && x.d <= 600)
    .sort((a, b) => a.d - b.d);
  for (const { p, d } of nearby) {
    if (out.length >= limit) break;
    taken.add(p.id);
    out.push({ placeId: p.id, name: displayName(p.name), why: d < 40 ? "Close by" : `About ${Math.round(d / 10) * 10} km away`, source: "nearby" });
  }

  // A one-place country (Singapore, Bhutan's neighbours) still deserves a next step: the closest places across
  // the border, a short flight or drive away.
  if (out.length < 3) {
    const countryName = new Map(core.countries.map((c) => [c.id, displayName(c.name)]));
    const abroad = core.places
      .filter((p) => !countries.has(p.countryId) && ok(p.id))
      .map((p) => ({ p, d: Math.min(...anchors.map((a) => km(a, p) ?? Infinity)) }))
      .filter((x) => Number.isFinite(x.d) && x.d <= 1600)
      .sort((a, b) => a.d - b.d);
    for (const { p, d } of abroad) {
      if (out.length >= Math.min(limit, 5)) break;
      taken.add(p.id);
      out.push({ placeId: p.id, name: displayName(p.name), why: `${countryName.get(p.countryId)}, about ${Math.round(d / 10) * 10} km away`, source: "nearby" });
    }
  }

  return out.slice(0, limit);
}

/** The package whose route best matches the selection, with the places it would still add. */
export function bestPackageFor(
  core: CoreBundle,
  selected: string[],
  isAllowed: (placeId: string) => boolean,
): { name: string; slug: string; placeIds: string[]; nights: number } | null {
  if (!selected.length) return null;
  const chosen = new Set(selected);
  let best: { name: string; slug: string; placeIds: string[]; nights: number; overlap: number } | null = null;
  const containers = containerPlaceIds(core);
  for (const pkg of core.packages) {
    const overlap = pkg.placeIds.filter((id) => chosen.has(id)).length;
    if (!overlap) continue;
    const toAdd = pkg.placeIds.filter((id) => !chosen.has(id) && !containers.has(id) && isAllowed(id));
    if (!toAdd.length) continue;
    if (!best || overlap > best.overlap)
      best = { name: displayName(pkg.name), slug: pkg.slug, placeIds: toAdd, nights: pkg.nights, overlap };
  }
  return best && { name: best.name, slug: best.slug, placeIds: best.placeIds, nights: best.nights };
}
