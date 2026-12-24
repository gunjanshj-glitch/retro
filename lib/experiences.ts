/**
 * Server-only data for the homepage's marketing sections and the /experiences pages.
 *
 * Themes are our own editorial picks (content/experience-themes.json). Trip cards come from the built
 * public/atlas/package-cards.json, and "where to go this month" from each package's places' own monthly scores
 * (weather, crowds and price folded into `overall`, from the destination research). Nothing here is invented:
 * no booking counts, no ratings, no deadlines.
 */
import fs from "node:fs";
import path from "node:path";
import themesFile from "@/content/experience-themes.json";

export type TripCard = {
  id: string;
  name: string;
  href: string;
  cover: string;
  days: number;
  nights: number;
  priceFromInr: number | null;
  priceIncludesFlight: boolean;
  places: string;
  regionId: string;
};

export type Theme = {
  slug: string;
  title: string;
  short: string;
  line: string;
  feel: string;
  cover: string | null;
  trips: TripCard[];
};

type RawCard = {
  id: string;
  name: string;
  slug: string;
  destinationSlug: string;
  regionId: string;
  nights: number;
  days: number;
  priceFromInr: number | null;
  priceIncludesFlight: boolean;
  tagline: string;
  coverImage?: string;
};

const ATLAS = path.join(process.cwd(), "public", "atlas");

let cardsCache: Map<string, TripCard> | null = null;

/** Every package that has a cover photo, by package id. */
export function tripCards(): Map<string, TripCard> {
  if (cardsCache) return cardsCache;
  const raw = JSON.parse(fs.readFileSync(path.join(ATLAS, "package-cards.json"), "utf8")) as RawCard[];
  cardsCache = new Map(
    raw
      .filter((c) => c.coverImage)
      .map((c) => [
        c.id,
        {
          id: c.id,
          name: c.name,
          href: `/destinations/${c.destinationSlug}/packages/${c.slug}`,
          cover: c.coverImage!,
          days: c.days,
          nights: c.nights,
          priceFromInr: c.priceFromInr ?? null,
          priceIncludesFlight: Boolean(c.priceIncludesFlight),
          // "9 Nights, 10 Days · Cochin, Munnar, …" → the places part.
          places: c.tagline.includes("·") ? c.tagline.split("·").slice(1).join("·").trim() : c.tagline,
          regionId: c.regionId,
        },
      ]),
  );
  return cardsCache;
}

export function loadThemes(): Theme[] {
  const cards = tripCards();
  return themesFile.themes.map((t) => {
    const trips = t.packages.map((id) => cards.get(id)).filter((c): c is TripCard => Boolean(c));
    return { slug: t.slug, title: t.title, short: t.short, line: t.line, feel: t.feel, cover: ("cover" in t && typeof t.cover === "string" ? t.cover : trips[0]?.cover) ?? null, trips };
  });
}

export function loadTheme(slug: string): Theme | undefined {
  return loadThemes().find((t) => t.slug === slug);
}

type CorePackage = { id: string; placeIds: string[] };
type PlaceMonths = { months?: { month: number; overall: number }[] };

/**
 * For each month (index 0 = January), the trips whose places score best that month, best first.
 * A trip's score is the average `overall` of its places that have research; trips with none are left out.
 */
export function bestTripsByMonth(perMonth = 8): TripCard[][] {
  const cards = tripCards();
  const core = JSON.parse(fs.readFileSync(path.join(ATLAS, "core.json"), "utf8")) as { packages: CorePackage[] };
  const placeCache = new Map<string, PlaceMonths | null>();
  const placeMonths = (id: string) => {
    if (!placeCache.has(id)) {
      const f = path.join(ATLAS, "destinations", `${id}.json`);
      placeCache.set(id, fs.existsSync(f) ? (JSON.parse(fs.readFileSync(f, "utf8")) as PlaceMonths) : null);
    }
    return placeCache.get(id)!;
  };

  const scored = core.packages
    .filter((p) => cards.has(p.id))
    .map((p) => {
      const byMonth = Array.from({ length: 12 }, (_, m) => {
        const vals = p.placeIds
          .map((id) => placeMonths(id)?.months?.find((x) => x.month === m + 1)?.overall)
          .filter((v): v is number => typeof v === "number");
        return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
      });
      return { card: cards.get(p.id)!, byMonth };
    });

  return Array.from({ length: 12 }, (_, m) => {
    const ranked = scored
      .filter((s) => s.byMonth[m] !== null)
      .sort((a, b) => b.byMonth[m]! - a.byMonth[m]! || a.card.name.localeCompare(b.card.name));
    // Keep the month's list varied: at most four India trips (most travellers are domestic) and two per other region.
    const out: TripCard[] = [];
    const perRegion = new Map<string, number>();
    for (const s of ranked) {
      const n = perRegion.get(s.card.regionId) ?? 0;
      if (n >= (s.card.regionId === "india" ? 4 : 2)) continue;
      perRegion.set(s.card.regionId, n + 1);
      out.push(s.card);
      if (out.length === perMonth) break;
    }
    return out;
  });
}

/** Real catalogue sizes for the homepage: trips with a photo, and places with our own research behind them. */
export function catalogueCounts(): { trips: number; places: number } {
  const places = fs.readdirSync(path.join(ATLAS, "destinations")).filter((f) => f.endsWith(".json")).length;
  // Round down to the hundred so the "+" is always true.
  return { trips: tripCards().size, places: Math.floor(places / 100) * 100 };
}
