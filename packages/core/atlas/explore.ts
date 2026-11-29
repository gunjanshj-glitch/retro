/**
 * "I want to explore" — which places to suggest, and in what order.
 *
 * Two situations, and a good agent treats them differently:
 *
 *  1. **Nothing chosen yet.** Rank the whole catalogue on the kind of trip, the month
 *     and the budget. Over the whole world the best matches are lopsided — India alone
 *     is 208 places — so the list is diversified: no country takes the whole first screen.
 *
 *  2. **Something chosen.** The first pick decides everything after it. Someone who has
 *     picked Srinagar is not choosing between Srinagar and New Zealand; they are choosing
 *     what to *add* to Kashmir. So the list collapses to places that can sensibly share a
 *     trip with the picks (the same rule the map uses, so the two never disagree), is
 *     ordered by how close each is to the nearest pick, and is nudged by what the agency's
 *     real packages combine. Places that cannot be combined are not shown greyed out —
 *     they are left out, and counted, because an unreachable option is only noise.
 *
 * Pure and synchronous: given the same catalogue and choices it returns the same list, so
 * it is cheap to re-run on every click and easy to test.
 */
import type { CoreBundle } from "./schema";
import { containerPlaceIds, evaluatePlaceSelectability } from "./engine/bounds";
import { dmcNights } from "./engine/dmc";
import { haversineKm } from "./engine/geo";
import {
  THEME_BY_ID, combinedFit, matchedThemes, scoreContext, seasonFor, themeFit,
  type Season, type ThemeId, type TripTheme,
} from "./themes";

export type Budget = "value" | "mid" | "premium";

export type ExploreInput = {
  core: CoreBundle;
  themeIds: ThemeId[];
  /** 1–12. */
  month: number;
  budget: Budget;
  /** A region id, or "any". */
  regionId: string;
  /** Place ids already chosen, in the order they were picked. */
  selected: string[];
};

export type ExploreItem = {
  place: CoreBundle["places"][number];
  countryName: string;
  regionId: string;
  /** How well it suits the chosen themes, 0–100. */
  fit: number;
  /** The chosen themes it genuinely suits, so a card can say why. */
  matched: TripTheme[];
  season: Season;
  /** 1 = lean, 2 = mid-range, 3 = premium, from the cost of a night there. */
  priceLevel: 1 | 2 | 3;
  /** Usual nights for a first visit, when known. */
  nights: number | null;
  /** Kilometres to the nearest chosen place, when something is chosen. */
  distanceKm: number | null;
  nearestName: string | null;
  /** How many of the agency's published packages combine it with a chosen place. */
  pairedPackages: number;
  selected: boolean;
  score: number;
};

export type GroupKey = "picked" | "near" | "reach" | "far" | "top";

export type ExploreGroup = {
  key: GroupKey;
  title: string;
  subtitle: string | null;
  items: ExploreItem[];
};

export type ExploreResult = {
  /** True once at least one place is chosen. */
  anchored: boolean;
  anchorNames: string[];
  /** The region the chosen places sit in, to default the filter to. */
  anchorRegionId: string | null;
  groups: ExploreGroup[];
  /** Places left out because they cannot sensibly share a trip with the picks. */
  hiddenUnrealistic: number;
};

/** Distance bands, in km from the nearest chosen place. */
export const NEAR_KM = 450;
export const REACH_KM = 1300;
export const FAR_KM = 2800;

/** How much each price level suits each budget, 0–100. */
const BUDGET_FIT: Record<Budget, [number, number, number]> = {
  value: [100, 62, 28],
  mid: [78, 100, 70],
  premium: [58, 84, 100],
};

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

/** Splits places into thirds by what a night costs, so "lean / mid / premium" means something here. */
function priceBands(core: CoreBundle): { p33: number; p66: number; nightly: Map<string, number> } {
  const nightly = new Map<string, number>();
  for (const rate of core.hotelRates) {
    if (rate.star === "3 Star" && rate.zone === "Outskirts") nightly.set(rate.placeId, rate.inr);
  }
  const prices = [...nightly.values()].sort((a, b) => a - b);
  return {
    nightly,
    p33: prices[Math.floor(prices.length * 0.33)] ?? 0,
    p66: prices[Math.floor(prices.length * 0.66)] ?? Infinity,
  };
}

/** Pairs of places the agency's own packages put together, `a|b` -> package count. */
function packagePairs(core: CoreBundle): Map<string, number> {
  const out = new Map<string, number>();
  for (const pkg of core.packages) {
    const ids = [...new Set(pkg.placeIds)];
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        const key = ids[i] < ids[j] ? `${ids[i]}|${ids[j]}` : `${ids[j]}|${ids[i]}`;
        out.set(key, (out.get(key) ?? 0) + 1);
      }
    }
  }
  return out;
}

export function exploreRegionOf(core: CoreBundle, placeId: string): string | null {
  const place = core.places.find((p) => p.id === placeId);
  if (!place) return null;
  return core.countries.find((c) => c.id === place.countryId)?.regionId ?? null;
}

export function rankExplore(input: ExploreInput): ExploreResult {
  const { core, month, budget, regionId, selected } = input;
  const themes = input.themeIds.map((id) => THEME_BY_ID.get(id)).filter((t): t is TripTheme => Boolean(t));

  const countryById = new Map(core.countries.map((c) => [c.id, c]));
  const placeById = new Map(core.places.map((p) => [p.id, p]));
  const summaryById = new Map(core.placeSummaries.map((s) => [s.placeId, s]));
  const containers = containerPlaceIds(core);
  const bands = priceBands(core);
  const pairs = packagePairs(core);
  const scores = scoreContext(core);

  const anchors = selected.map((id) => placeById.get(id)).filter((p): p is NonNullable<typeof p> => Boolean(p));
  const anchored = anchors.length > 0;
  const selectability = anchored ? evaluatePlaceSelectability(core, selected) : null;
  const selectedSet = new Set(selected);

  /** A place with nothing chosen is ranked on general quality; with themes, on the themes. */
  const generalFit = (placeId: string): number => {
    const row = scores.scoresFor(placeId);
    const vals = row ? Object.values(row) : [];
    return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : 50;
  };

  let hiddenUnrealistic = 0;
  const items: ExploreItem[] = [];

  for (const place of core.places) {
    if (!place.hasContent || containers.has(place.id)) continue;
    const country = countryById.get(place.countryId);
    if (!country) continue;
    const isSelected = selectedSet.has(place.id);

    if (!isSelected) {
      if (regionId !== "any" && country.regionId !== regionId) continue;
      if (selectability && selectability.get(place.id)?.allowed === false) {
        hiddenUnrealistic += 1;
        continue;
      }
    }

    const fit = themes.length ? combinedFit(core, themes, place.id) : generalFit(place.id);
    // A theme the place plainly does not suit is not a "weaker match" — it is the wrong answer.
    // Shortlist themes demand a real entry; scored themes only need to be respectable.
    if (!isSelected && themes.length) {
      const suits = themes.some((t) => themeFit(core, t, place.id) >= (t.kind === "shortlist" ? 66 : 62));
      if (!suits) continue;
    }

    const summary = summaryById.get(place.id);
    const season = seasonFor(summary, month);

    const night = bands.nightly.get(place.id);
    const priceLevel: 1 | 2 | 3 = night === undefined ? 2 : night <= bands.p33 ? 1 : night <= bands.p66 ? 2 : 3;
    const budgetFit = BUDGET_FIT[budget][priceLevel - 1];

    let distanceKm: number | null = null;
    let nearestName: string | null = null;
    let pairedPackages = 0;
    if (anchored) {
      for (const a of anchors) {
        if (a.id === place.id) continue;
        if (a.lat != null && a.lon != null && place.lat != null && place.lon != null) {
          const d = haversineKm({ lat: a.lat, lon: a.lon }, { lat: place.lat, lon: place.lon });
          if (distanceKm === null || d < distanceKm) {
            distanceKm = d;
            nearestName = a.name;
          }
        }
        const key = a.id < place.id ? `${a.id}|${place.id}` : `${place.id}|${a.id}`;
        pairedPackages += pairs.get(key) ?? 0;
      }
    }

    const seasonScore = season.score ?? 62;
    let score: number;
    if (anchored && !isSelected) {
      // Near beats everything once there is a trip to extend: 100 at the doorstep, fading over ~700 km.
      const proximity = distanceKm === null ? 15 : 100 * Math.exp(-distanceKm / 700);
      const pairing = Math.min(1, pairedPackages / 2) * 100;
      score = 0.42 * fit + 0.28 * proximity + 0.14 * seasonScore + 0.08 * budgetFit + 0.08 * pairing;
    } else {
      score = 0.62 * fit + 0.2 * seasonScore + 0.18 * budgetFit;
    }

    items.push({
      place,
      countryName: country.name,
      regionId: country.regionId,
      fit: Math.round(fit),
      matched: matchedThemes(core, themes, place.id),
      season,
      priceLevel,
      nights: dmcNights(place.id)?.[1] ?? summary?.idealNights ?? null,
      distanceKm: distanceKm === null ? null : Math.round(distanceKm),
      nearestName,
      pairedPackages,
      selected: isSelected,
      score: round1(score),
    });
  }

  const byScore = (a: ExploreItem, b: ExploreItem) => b.score - a.score || a.place.name.localeCompare(b.place.name);
  const picked = items.filter((i) => i.selected).sort((a, b) => selected.indexOf(a.place.id) - selected.indexOf(b.place.id));
  const rest = items.filter((i) => !i.selected);

  const anchorNames = anchors.map((a) => a.name);
  const anchorRegionId = anchored ? exploreRegionOf(core, anchors[0].id) : null;
  const groups: ExploreGroup[] = [];
  if (picked.length) groups.push({ key: "picked", title: "Your trip so far", subtitle: null, items: picked });

  if (anchored) {
    const label = anchorNames.length === 1 ? anchorNames[0] : "your picks";
    const sameCountry = new Set(anchors.map((a) => a.countryId));
    const near: ExploreItem[] = [];
    const reach: ExploreItem[] = [];
    const far: ExploreItem[] = [];
    for (const item of rest.sort(byScore)) {
      const d = item.distanceKm;
      if (d === null) (sameCountry.has(item.place.countryId) ? reach : far).push(item);
      else if (d <= NEAR_KM) near.push(item);
      else if (d <= REACH_KM) reach.push(item);
      else if (d <= FAR_KM) far.push(item);
    }
    if (near.length) groups.push({ key: "near", title: `Close to ${label}`, subtitle: "Easy to add — a short drive or hop away", items: near });
    if (reach.length) groups.push({ key: "reach", title: "Within reach", subtitle: "Worth a longer leg or a short flight", items: reach });
    if (far.length) groups.push({ key: "far", title: "Further afield", subtitle: "Possible, but a big stretch for one trip", items: far });
  } else {
    const sorted = rest.sort(byScore);
    groups.push({
      key: "top",
      title: "Best matches",
      subtitle: null,
      items: regionId === "any" ? diversify(sorted) : sorted,
    });
  }

  return { anchored, anchorNames, anchorRegionId, groups, hiddenUnrealistic };
}

/**
 * Reorders a best-first list so no country fills the screen: each place already taken
 * from a country costs the next one from it a few points. A strong country still shows
 * several places; a weak one still shows its best; none shows twenty in a row.
 */
export function diversify(sorted: ExploreItem[], penalty = 7): ExploreItem[] {
  const remaining = [...sorted];
  const taken = new Map<string, number>();
  const out: ExploreItem[] = [];
  while (remaining.length) {
    let bestIdx = 0;
    let bestScore = -Infinity;
    for (let i = 0; i < remaining.length; i++) {
      const adjusted = remaining[i].score - penalty * (taken.get(remaining[i].place.countryId) ?? 0);
      if (adjusted > bestScore) {
        bestScore = adjusted;
        bestIdx = i;
      }
    }
    const [next] = remaining.splice(bestIdx, 1);
    taken.set(next.place.countryId, (taken.get(next.place.countryId) ?? 0) + 1);
    out.push(next);
  }
  return out;
}
