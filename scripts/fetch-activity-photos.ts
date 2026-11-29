/**
 * Finds a real photo for every outing the planner can put in a day (a destination cluster or a DMC tour) and for
 * every stop, so the itinerary can show travellers where they are going when they hover over a line.
 *
 * Run by hand, not at build time: `npm run fetch-activity-photos`. It writes content/activity-photos.json, keyed by
 * cluster id (and `place:<id>` for a stop), with a Wikimedia thumbnail URL, the article it came from, and the
 * photographer and licence. Re-running keeps what it already has and only fills the gaps.
 *
 * Why URLs and not files: there are about 2,500 outings. Stored at 500px they would add 50-70 MB to the
 * repository and to every deploy, for pictures most visitors never hover over. Wikimedia serves its thumbnails from
 * a CDN and permits linking to them. The place photos (one per stop, seen by everyone) stay self-hosted.
 *
 * How a match is trusted: the search is restricted with CirrusSearch's `nearcoord:` to articles whose own
 * coordinates lie within RADIUS_KM of our pin for the stop, so "Golden Temple" near Bangkok can never resolve to
 * Amritsar. Only freely licensed lead images are returned (PageImages' default), and the credit is stored and shown.
 */
// The Wikipedia API answers in loosely shaped JSON; it is read field by field with fallbacks.
/* eslint-disable @typescript-eslint/no-explicit-any */
import { readFileSync, readdirSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";
import { tourClusters } from "../packages/core/atlas/engine/dmc";

const ATLAS = path.join(process.cwd(), "public", "atlas");
const OUT = process.env.OUT ?? path.join(process.cwd(), "content", "activity-photos.json");
const UA = "RetroHolidaysSite/1.0 (activity photo build script; info@retroholidays.in)";
const API = "https://en.wikipedia.org/w/api.php";
const RADIUS_KM = 45;
const THUMB = 500;
const CONCURRENCY = 3;
const PAUSE_MS = 250;
/** Search terms tried per outing, best attraction first, before giving up on it. */
const MAX_TERMS = 4;

export type ActivityPhoto = {
  /** Wikimedia thumbnail URL, about 500px wide. */
  src: string;
  /** The Wikipedia article the photo leads. */
  title: string;
  credit: string;
  license: string;
};

type Job = { key: string; lat: number; lon: number; terms: string[]; avoid?: string };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function api(params: Record<string, string>): Promise<any> {
  const url = `${API}?${new URLSearchParams({ format: "json", formatversion: "2", origin: "*", ...params })}`;
  for (let attempt = 0; attempt < 4; attempt++) {
    const res = await fetch(url, { headers: { "User-Agent": UA } });
    if (res.status === 429 || res.status >= 500) {
      await sleep(2000 * (attempt + 1));
      continue;
    }
    if (!res.ok) throw new Error(`${res.status} ${url}`);
    return res.json();
  }
  throw new Error(`gave up on ${url}`);
}

/** "Grand Palace & Wat Phra Kaew (Temple of the Emerald Buddha) royal complex tour." -> "Grand Palace Wat Phra Kaew" */
function clean(term: string): string {
  return term
    .replace(/\([^)]*\)/g, " ")
    .replace(/\b(tour|visit|guided|half[- ]day|full[- ]day|with|lunch|dinner|transfers?|sic|pvt|private|shared|entry|tickets?|guide)\b/gi, " ")
    .replace(/[&+/,.:;—–-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const termCache = new Map<string, { title: string; thumb: string; file: string } | null>();

async function search(term: string, lat: number, lon: number, avoid?: string) {
  const q = clean(term);
  if (q.length < 3) return null;
  const cacheKey = `${q}|${lat.toFixed(1)}|${lon.toFixed(1)}|${avoid ?? ""}`;
  if (termCache.has(cacheKey)) return termCache.get(cacheKey)!;
  const data = await api({
    action: "query",
    generator: "search",
    gsrsearch: `nearcoord:${RADIUS_KM}km,${lat},${lon} ${q}`,
    gsrlimit: "3",
    prop: "pageimages",
    piprop: "thumbnail|name",
    pithumbsize: String(THUMB),
  });
  const pages: any[] = (data?.query?.pages ?? []).sort((a: any, b: any) => (a.index ?? 0) - (b.index ?? 0));
  const hit = pages.find(
    (p) =>
      p.thumbnail?.source && p.pageimage && !/\.svg$/i.test(p.pageimage) && !/map|locator|flag|logo|coat_of_arms/i.test(p.pageimage) &&
      // A hotel's article is an advert for somewhere else to stay, and the town's own article says nothing about the outing.
      !/\b(hotel|resort|hostel|W [A-Z]|Marriott|Hilton|Hyatt|Sheraton)\b/.test(p.title) && p.title !== avoid &&
      // Places nobody goes to see that happen to sit near the stop.
      !/\b(Airport|Airfield|Air Base|Aerodrome|School|College|Hospital|Constituency|Cemetery|Prison|Power Station|Railway station|Metro station|Bus station)\b/i.test(p.title),
  );
  const out = hit ? { title: hit.title as string, thumb: hit.thumbnail.source as string, file: hit.pageimage as string } : null;
  termCache.set(cacheKey, out);
  return out;
}

const strip = (html: string) => html.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();

/** Photographer and licence for up to 50 Commons files at a time. */
async function credits(files: string[]): Promise<Map<string, { credit: string; license: string }>> {
  const out = new Map<string, { credit: string; license: string }>();
  for (let i = 0; i < files.length; i += 50) {
    const chunk = files.slice(i, i + 50);
    const data = await api({
      action: "query",
      titles: chunk.map((f) => `File:${f}`).join("|"),
      prop: "imageinfo",
      iiprop: "extmetadata",
      iiextmetadatafilter: "Artist|LicenseShortName",
    });
    const norm = new Map<string, string>((data?.query?.normalized ?? []).map((n: any) => [n.to, n.from]));
    for (const p of data?.query?.pages ?? []) {
      const meta = p.imageinfo?.[0]?.extmetadata;
      if (!meta) continue;
      const from = (norm.get(p.title) ?? p.title).replace(/^File:/, "");
      out.set(from.replace(/ /g, "_"), {
        credit: strip(meta.Artist?.value ?? "Wikimedia Commons").slice(0, 120) || "Wikimedia Commons",
        license: strip(meta.LicenseShortName?.value ?? ""),
      });
    }
    await sleep(PAUSE_MS);
  }
  return out;
}

function jobs(): Job[] {
  const core = JSON.parse(readFileSync(path.join(ATLAS, "core.json"), "utf8"));
  const list: Job[] = [];
  const countryNames = new Set<string>(core.countries.map((c: any) => String(c.name).toLowerCase()));
  for (const f of readdirSync(path.join(ATLAS, "destinations"))) {
    const bundle = JSON.parse(readFileSync(path.join(ATLAS, "destinations", f), "utf8"));
    const place = core.places.find((p: any) => p.id === bundle.place?.id);
    if (!place || place.lat == null) continue;
    const at = { lat: place.lat, lon: place.lon };
    list.push({ key: `place:${place.id}`, ...at, terms: [place.name] });
    // A whole-country stop is pinned at the country's middle, so a radius search around it finds the wrong town
    // (Zermatt's outing matched a station in central Switzerland). Its outings get no photo rather than a wrong one.
    if (countryNames.has(String(place.name).toLowerCase())) continue;
    const clusters = [...(bundle.clusters ?? []), ...tourClusters(place.id)];
    for (const c of clusters) {
      const terms = [...(c.attractions ?? []), c.name].filter(Boolean).slice(0, MAX_TERMS);
      list.push({ key: c.id, ...at, terms, avoid: place.name });
    }
  }
  return list;
}

async function main() {
  const existing: Record<string, ActivityPhoto | null> = existsSync(OUT) ? JSON.parse(readFileSync(OUT, "utf8")).photos ?? {} : {};
  const todo = jobs().filter((j) => !(j.key in existing)).slice(0, Number(process.env.LIMIT) || undefined);
  console.log(`${todo.length} to look up (${Object.keys(existing).length} already done)`);
  const found = new Map<string, { title: string; thumb: string; file: string } | null>();
  let next = 0;
  let done = 0;
  async function worker() {
    while (next < todo.length) {
      const job = todo[next++];
      let hit = null;
      for (const term of job.terms) {
        try {
          hit = await search(term, job.lat, job.lon, job.avoid);
        } catch (e) {
          console.warn(String(e));
        }
        await sleep(PAUSE_MS);
        if (hit) break;
      }
      found.set(job.key, hit);
      if (++done % 100 === 0) console.log(`${done}/${todo.length}`);
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));

  const files = [...new Set([...found.values()].filter(Boolean).map((h) => h!.file))];
  const credit = await credits(files);
  const photos: Record<string, ActivityPhoto | null> = { ...existing };
  for (const [key, hit] of found) {
    const c = hit ? credit.get(hit.file.replace(/ /g, "_")) : undefined;
    // No licence on record means we cannot credit it properly: leave it out.
    photos[key] = hit && c?.license ? { src: hit.thumb, title: hit.title, credit: c.credit, license: c.license } : null;
  }
  const sorted = Object.fromEntries(Object.entries(photos).sort(([a], [b]) => a.localeCompare(b)));
  writeFileSync(
    OUT,
    JSON.stringify({ _about: "Built by scripts/fetch-activity-photos.ts. Wikimedia thumbnails, matched within 45 km of the stop. null = no confident match.", photos: sorted }, null, 0) + "\n",
  );
  const hits = Object.values(sorted).filter(Boolean).length;
  console.log(`wrote ${hits} photos of ${Object.keys(sorted).length}`);
}

main();
