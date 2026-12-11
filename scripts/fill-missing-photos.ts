/**
 * Gives every stop and every outing a photo, so the planner never shows an empty placeholder.
 *
 * Run by hand, from a machine whose IP is not rate-limited by Wikimedia:
 *   npm run build-atlas && npm run fill-missing-photos
 * It fills every key of content/activity-photos.json that is absent or null (`place:<id>` for a stop, the cluster
 * id for an outing), then rebuilds the per-stop files the planner loads. Re-running only retries what is still
 * missing, and progress is saved every CHECKPOINT jobs, so it can be stopped and resumed.
 *
 * Each job walks a ladder of free sources, best match first, and stops at the first usable photo:
 *   1. Wikipedia lead image, articles within 45 km of our pin (what fetch-activity-photos already does)
 *   2. the same search within 150 km, which catches villages and parks whose pin is a little off
 *   3. Wikimedia Commons file search for "<term> <country>"
 *   4. Openverse (CC-licensed photographs from Flickr and others)
 *   5. places only: the same three searches for the country, so even an obscure stop gets a photo of where it is
 * An outing that finds nothing at all is shown its stop's photo by scripts/split-activity-photos.ts, so after
 * this script no tile is empty as long as every stop has a photo (the script reports any that still do not).
 *
 * Only freely licensed images are kept, and each stores its photographer, licence, source and landing page,
 * which the planner shows as the credit. Set OPENVERSE_TOKEN (free) to lift Openverse's anonymous limit.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { tourClusters } from "../packages/core/atlas/engine/dmc";

export type FilledPhoto = {
  src: string;
  title: string;
  credit: string;
  license: string;
  /** Where it came from, shown in the credit line. Absent on photos from the older Wikipedia-only script. */
  source?: "Wikipedia" | "Wikimedia Commons" | "Openverse";
  /** Landing page for attribution. */
  page?: string;
};

const ATLAS = path.join(process.cwd(), "public", "atlas");
const OUT = process.env.OUT ?? path.join(process.cwd(), "content", "activity-photos.json");
const UA = "RetroHolidaysSite/1.0 (photo build script; info@retroholidays.in)";
const THUMB = 500;
const CONCURRENCY = Number(process.env.CONCURRENCY) || 2;
const PAUSE_MS = Number(process.env.PAUSE_MS) || 300;
const CHECKPOINT = 50;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------- pure helpers (unit tested)

/** "Grand Palace & Wat Phra Kaew (Temple of the Emerald Buddha) royal complex tour." -> "Grand Palace Wat Phra Kaew" */
export function clean(term: string): string {
  return term
    .replace(/\([^)]*\)/g, " ")
    .replace(/\b(tour|visit|guided|half[- ]day|full[- ]day|with|lunch|dinner|transfers?|sic|pvt|private|shared|entry|tickets?|guide)\b/gi, " ")
    .replace(/[&+/,.:;—–-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const strip = (html: string) => html.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
const FREE = /^(CC|Public domain|PD|CC0)/i;
const NOT_A_PHOTO = /map|locator|flag|logo|coat[_ ]of[_ ]arms|seal|emblem|diagram|plan\b|\.svg|\.pdf|\.tiff?$|stamp|poster|painting/i;
const NOT_A_SIGHT = /\b(hotel|resort|hostel|Marriott|Hilton|Hyatt|Sheraton|Airport|Airfield|Air Base|School|College|Hospital|Constituency|Cemetery|Prison|Power Station|Railway station|Metro station|Bus station)\b/i;

/** The first usable Commons file out of a `generator=search` + `prop=imageinfo` answer. */
export function pickCommons(data: any, term: string): FilledPhoto | null {
  const pages: any[] = (data?.query?.pages ?? []).sort((a: any, b: any) => (a.index ?? 0) - (b.index ?? 0));
  const words = clean(term).toLowerCase().split(" ").filter((w) => w.length > 3);
  for (const p of pages) {
    const info = p.imageinfo?.[0];
    const meta = info?.extmetadata;
    const file: string = p.title ?? "";
    const thumb: string | undefined = info?.thumburl;
    if (!thumb || !/\.jpe?g$/i.test(file) || NOT_A_PHOTO.test(file) || NOT_A_SIGHT.test(file)) continue;
    const license = strip(meta?.LicenseShortName?.value ?? "");
    if (!FREE.test(license)) continue;
    // The file name must mention the thing we searched for, or a "Cairo" search returns any picture taken there.
    if (words.length && !words.some((w) => file.toLowerCase().includes(w))) continue;
    return {
      src: thumb,
      title: file.replace(/^File:/, "").replace(/\.[a-z]+$/i, "").replace(/_/g, " ").slice(0, 90),
      credit: strip(meta?.Artist?.value ?? "Wikimedia Commons").slice(0, 120) || "Wikimedia Commons",
      license,
      source: "Wikimedia Commons",
      page: info.descriptionurl,
    };
  }
  return null;
}

/** The first usable Openverse result (they are all openly licensed; we still skip no-derivative ones). */
export function pickOpenverse(data: any): FilledPhoto | null {
  for (const r of data?.results ?? []) {
    const src: string | undefined = r.thumbnail ?? r.url;
    if (!src || !r.license || /nd/i.test(String(r.license)) || NOT_A_SIGHT.test(r.title ?? "")) continue;
    const license = `CC ${String(r.license).toUpperCase()}${r.license_version ? ` ${r.license_version}` : ""}`.replace("CC CC0", "CC0");
    return {
      src,
      title: String(r.title || "Photo").slice(0, 90),
      credit: String(r.creator || "Unknown").slice(0, 120),
      license,
      source: "Openverse",
      page: r.foreign_landing_url,
    };
  }
  return null;
}

// ---------------------------------------------------------------- network

/** GET with the patience Wikimedia and Openverse ask for: honour Retry-After on 429, back off on 5xx. */
async function getJson(url: string, headers: Record<string, string> = {}): Promise<any> {
  for (let attempt = 0; attempt < 8; attempt++) {
    const res = await fetch(url, { headers: { "User-Agent": UA, Accept: "application/json", ...headers } });
    if (res.ok) return res.json();
    if (res.status === 429 || res.status >= 500) {
      const wait = Math.min(Number(res.headers.get("retry-after")) || 0, 120) * 1000 || 3000 * 2 ** Math.min(attempt, 4);
      console.warn(`  ${res.status} from ${new URL(url).host}, waiting ${Math.round(wait / 1000)}s`);
      await sleep(wait);
      continue;
    }
    return null; // 400/403/404: this query will never work
  }
  return null;
}

type Wiki = { title: string; thumb: string; file: string };

async function wikipedia(term: string, lat: number, lon: number, radiusKm: number, avoid?: string): Promise<Wiki | null> {
  const q = clean(term);
  if (q.length < 3) return null;
  const params = new URLSearchParams({
    format: "json", formatversion: "2", origin: "*", action: "query", generator: "search",
    gsrsearch: `nearcoord:${radiusKm}km,${lat},${lon} ${q}`, gsrlimit: "3", prop: "pageimages", piprop: "thumbnail|name", pithumbsize: String(THUMB),
  });
  const data = await getJson(`https://en.wikipedia.org/w/api.php?${params}`);
  const pages: any[] = (data?.query?.pages ?? []).sort((a: any, b: any) => (a.index ?? 0) - (b.index ?? 0));
  const hit = pages.find(
    (p) => p.thumbnail?.source && p.pageimage && !NOT_A_PHOTO.test(p.pageimage) && !NOT_A_SIGHT.test(p.title) && p.title !== avoid,
  );
  return hit ? { title: hit.title, thumb: hit.thumbnail.source, file: hit.pageimage } : null;
}

/** Photographer and licence for Commons files, 50 at a time. */
async function licences(files: string[]): Promise<Map<string, { credit: string; license: string }>> {
  const out = new Map<string, { credit: string; license: string }>();
  for (let i = 0; i < files.length; i += 50) {
    const params = new URLSearchParams({
      format: "json", formatversion: "2", origin: "*", action: "query", prop: "imageinfo", iiprop: "extmetadata",
      iiextmetadatafilter: "Artist|LicenseShortName", titles: files.slice(i, i + 50).map((f) => `File:${f}`).join("|"),
    });
    const data = await getJson(`https://commons.wikimedia.org/w/api.php?${params}`);
    const norm = new Map<string, string>((data?.query?.normalized ?? []).map((n: any) => [n.to, n.from]));
    for (const p of data?.query?.pages ?? []) {
      const meta = p.imageinfo?.[0]?.extmetadata;
      if (!meta) continue;
      const from = (norm.get(p.title) ?? p.title).replace(/^File:/, "").replace(/ /g, "_");
      out.set(from, { credit: strip(meta.Artist?.value ?? "Wikimedia Commons").slice(0, 120) || "Wikimedia Commons", license: strip(meta.LicenseShortName?.value ?? "") });
    }
    await sleep(PAUSE_MS);
  }
  return out;
}

async function commons(term: string): Promise<FilledPhoto | null> {
  const q = clean(term);
  if (q.length < 3) return null;
  const params = new URLSearchParams({
    format: "json", formatversion: "2", origin: "*", action: "query", generator: "search", gsrnamespace: "6",
    gsrsearch: `${q} filetype:bitmap`, gsrlimit: "8", prop: "imageinfo", iiprop: "url|extmetadata", iiurlwidth: String(THUMB),
    iiextmetadatafilter: "Artist|LicenseShortName",
  });
  return pickCommons(await getJson(`https://commons.wikimedia.org/w/api.php?${params}`), term);
}

async function openverse(term: string): Promise<FilledPhoto | null> {
  const q = clean(term);
  if (q.length < 3) return null;
  const params = new URLSearchParams({ q, license_type: "commercial", category: "photograph", page_size: "8", mature: "false" });
  const token = process.env.OPENVERSE_TOKEN;
  return pickOpenverse(await getJson(`https://api.openverse.org/v1/images/?${params}`, token ? { Authorization: `Bearer ${token}` } : {}));
}

// ---------------------------------------------------------------- jobs

type Job = { key: string; lat: number; lon: number; terms: string[]; country: string; avoid?: string; isPlace: boolean; placeName: string };

function jobs(): Job[] {
  const core = JSON.parse(readFileSync(path.join(ATLAS, "core.json"), "utf8"));
  const countries = new Map<string, string>(core.countries.map((c: any) => [c.id, c.name]));
  const countryNames = new Set<string>([...countries.values()].map((n) => n.toLowerCase()));
  const byId = new Map<string, any>(core.places.map((p: any) => [p.id, p]));
  const list: Job[] = [];
  const seenPlace = new Set<string>();
  // Every stop gets a job, whether or not it has a destination bundle.
  for (const place of core.places) {
    if (place.lat == null) continue;
    const country = countries.get(place.countryId) ?? "";
    seenPlace.add(place.id);
    list.push({ key: `place:${place.id}`, lat: place.lat, lon: place.lon, terms: [place.name, `${place.name} ${country}`], country, isPlace: true, placeName: place.name });
  }
  for (const f of readdirSync(path.join(ATLAS, "destinations"))) {
    const bundle = JSON.parse(readFileSync(path.join(ATLAS, "destinations", f), "utf8"));
    const place = byId.get(bundle.place?.id);
    if (!place || place.lat == null) continue;
    const country = countries.get(place.countryId) ?? "";
    // A whole-country stop is pinned at the country's middle: a radius search there finds the wrong town.
    if (countryNames.has(String(place.name).toLowerCase())) continue;
    for (const c of [...(bundle.clusters ?? []), ...tourClusters(place.id)]) {
      const attractions = (c.attractions ?? []).filter(Boolean).slice(0, 4);
      const terms = [...attractions, c.name, ...(c.name ? [`${c.name} ${place.name}`] : [])].filter(Boolean);
      list.push({ key: c.id, lat: place.lat, lon: place.lon, terms, country, avoid: place.name, isPlace: false, placeName: place.name });
    }
  }
  return list;
}

async function resolve(job: Job): Promise<FilledPhoto | null> {
  const wikiToPhoto = async (w: Wiki | null): Promise<FilledPhoto | null> => {
    if (!w) return null;
    const lic = (await licences([w.file])).get(w.file.replace(/ /g, "_"));
    return lic?.license && FREE.test(lic.license)
      ? { src: w.thumb, title: w.title, credit: lic.credit, license: lic.license, source: "Wikipedia", page: `https://en.wikipedia.org/wiki/${encodeURIComponent(w.title.replace(/ /g, "_"))}` }
      : null;
  };
  for (const radius of [45, 150]) {
    for (const term of job.terms) {
      const p = await wikiToPhoto(await wikipedia(term, job.lat, job.lon, radius, job.avoid));
      await sleep(PAUSE_MS);
      if (p) return p;
    }
  }
  for (const term of job.terms) {
    // Outings are searched with their stop's name so "Old Town" cannot match another country's old town.
    const q = job.isPlace ? term : `${term} ${job.placeName}`;
    const c = (await commons(q)) ?? (await openverse(q));
    await sleep(PAUSE_MS);
    if (c) return c;
  }
  if (job.isPlace && job.country) {
    for (const q of [`${job.placeName} ${job.country} landscape`, `${job.country} landscape`, `${job.country} landmark`]) {
      const c = (await commons(q)) ?? (await openverse(q));
      await sleep(PAUSE_MS);
      if (c) return c;
    }
  }
  return null;
}

async function main() {
  const existing: Record<string, FilledPhoto | null> = existsSync(OUT) ? JSON.parse(readFileSync(OUT, "utf8")).photos ?? {} : {};
  const todo = jobs().filter((j) => !existing[j.key]).slice(0, Number(process.env.LIMIT) || undefined);
  // Stops first: every outing can borrow its stop's photo, so stops are the ones that must never be empty.
  todo.sort((a, b) => Number(b.isPlace) - Number(a.isPlace));
  console.log(`${todo.length} to fill (${Object.values(existing).filter(Boolean).length} photos already)`);

  const photos = { ...existing };
  const save = () => {
    const sorted = Object.fromEntries(Object.entries(photos).sort(([a], [b]) => a.localeCompare(b)));
    writeFileSync(OUT, JSON.stringify({ _about: "Built by scripts/fetch-activity-photos.ts and scripts/fill-missing-photos.ts. Hot-linked free-licence thumbnails. null = nothing found.", photos: sorted }) + "\n");
  };
  let next = 0, done = 0, found = 0;
  async function worker() {
    while (next < todo.length) {
      const job = todo[next++];
      try {
        const p = await resolve(job);
        photos[job.key] = p;
        if (p) found++;
      } catch (e) {
        console.warn(`${job.key}: ${(e as Error).message}`);
      }
      if (++done % CHECKPOINT === 0) {
        save();
        console.log(`${done}/${todo.length} (${found} found)`);
      }
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  save();

  const stillEmpty = jobs().filter((j) => j.isPlace && !photos[j.key]);
  console.log(`filled ${found} of ${todo.length}. Stops still without a photo: ${stillEmpty.length}`);
  for (const j of stillEmpty) console.log(`  ${j.key}`);
  console.log("Next: npm run build-trip-photos && npm run build-place-photo-index");
}

if (process.argv[1]?.endsWith("fill-missing-photos.ts")) main();
