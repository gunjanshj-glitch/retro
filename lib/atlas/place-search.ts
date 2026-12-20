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
  // Renamed cities and the old or local names people still type. A typo is caught by the fuzzy pass in
  // searchPlaces; these are too far from the catalogue spelling for that ("Bangalore" -> "Bengaluru").
  bengaluru: ["Bangalore", "Banglore"],
  cochin: ["Kochi", "Ernakulam", "Fort Kochi"],
  mysuru: ["Mysore"],
  mumbai: ["Bombay"],
  kolkata: ["Calcutta"],
  shimla: ["Simla"],
  trivandrum: ["Thiruvananthapuram", "Thiruvanantapuram"],
  alleppey: ["Alappuzha"],
  thekkady: ["Periyar", "Kumily"],
  ooty: ["Udhagamandalam", "Ootacamund"],
  varanasi: ["Banaras", "Benares", "Kashi"],
  gurugram: ["Gurgaon"],
  visakhapatnam: ["Vizag", "Vishakhapatnam"],
  vadodara: ["Baroda"],
  panaji: ["Panjim"],
  coorg: ["Kodagu", "Madikeri"],
  kanyakumari: ["Cape Comorin"],
  "new-delhi": ["Delhi"],
  hochiminh: ["Saigon"],
  beijing: ["Peking"],
};

/** Other spellings of a state, keyed by its catalogue name: "Kerela" is how half the country writes Kerala. */
const STATE_ALT_SPELLINGS: Record<string, string[]> = {
  Kerala: ["Kerela"],
  Odisha: ["Orissa"],
  Puducherry: ["Pondicherry"],
  Uttarakhand: ["Uttaranchal"],
  Telangana: ["Telengana"],
  Chhattisgarh: ["Chattisgarh"],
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
        ...(st ? (STATE_ALT_SPELLINGS[st.name] ?? []).map((alt) => [normalise(alt), 0.58] as [string, number]) : []),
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

/** How many typos a query of this length may carry and still find a place: none under four letters. */
function typoAllowance(length: number): number {
  return length < 4 ? 0 : length < 6 ? 1 : 2;
}

/**
 * Optimal-string-alignment distance (insertions, deletions, substitutions and swapped neighbours),
 * giving up as soon as it is sure to exceed `max`.
 */
function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev2: number[] = [];
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prev2[j - 2] + 1);
      row.push(v);
      rowMin = Math.min(rowMin, v);
    }
    if (rowMin > max) return max + 1;
    prev2 = prev;
    prev = row;
  }
  return prev[b.length];
}

/** Spaces dropped: "newdelhi" and "new delhi", "port blair" and "portblair" are the same search. */
const compact = (text: string) => text.replace(/ /g, "");

/** An exact score: the typed text, spaces or not, is the name, starts it, starts a word of it, or sits inside it. */
function exactScore(t: string, q: string): number {
  const ct = compact(t);
  const cq = compact(q);
  if (t === q || ct === cq) return 100;
  if (t.startsWith(q) || ct.startsWith(cq)) return 80 - Math.min(20, ct.length - cq.length) / 2;
  if (t.split(" ").some((w) => w.startsWith(q))) return 65;
  if (cq.length >= 3 && ct.includes(cq)) return 40;
  return 0;
}

/**
 * A misspelt score: the typed text is within a typo or two of the name, of one of its words, or of
 * the start of either (the traveller may still be typing). Always below every exact score.
 */
function fuzzyScore(t: string, q: string): number {
  const cq = compact(q);
  const max = typoAllowance(cq.length);
  if (!max) return 0;
  const candidates = new Set<string>([compact(t), ...t.split(" ")]);
  let best = max + 1;
  for (const c of candidates) {
    best = Math.min(best, editDistance(cq, c, max));
    // Only as a prefix when the name is clearly longer than what was typed.
    if (c.length > cq.length + 1) best = Math.min(best, editDistance(cq, c.slice(0, cq.length), max));
    if (best === 1) break;
  }
  return best <= max ? 34 - 10 * best : 0;
}

export type SearchResult = {
  hits: SearchHit[];
  /** True when nothing matched as typed and these are the closest spellings instead. */
  approximate: boolean;
};

/**
 * Ranks every entry against what has been typed, ignoring case, accents and spaces. A whole-name
 * prefix beats a word prefix beats a match anywhere; countries edge out places on a tie so "thai"
 * offers Thailand before Thai-something towns. Only when nothing matches as typed does it look for
 * near spellings ("Kerela", "Darjiling", "Munar"), so a correct search is never padded with guesses.
 */
export function searchPlacesDetailed(index: SearchIndex, query: string, limit = 8): SearchResult {
  const q = normalise(query);
  if (!q) return { hits: index.popular.slice(0, limit), approximate: false };
  const exact = rank(index, (t) => exactScore(t, q), (s, weight) => s * weight, limit);
  if (exact.length) return { hits: exact, approximate: false };
  // Among near spellings the fewest typos wins; whether it was a town's name or its state's only breaks ties.
  const fuzzy = rank(index, (t) => fuzzyScore(t, q), (s, weight) => s * (0.8 + 0.2 * weight), limit);
  return { hits: fuzzy, approximate: true };
}

export function searchPlaces(index: SearchIndex, query: string, limit = 8): SearchHit[] {
  return searchPlacesDetailed(index, query, limit).hits;
}

function rank(
  index: SearchIndex,
  score: (term: string) => number,
  weigh: (score: number, weight: number) => number,
  limit: number,
): SearchHit[] {
  const scored: { hit: SearchHit; score: number }[] = [];
  for (const { hit, terms } of index.entries) {
    let best = 0;
    for (const [t, weight] of terms) best = Math.max(best, weigh(score(t), weight));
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
