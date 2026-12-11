/**
 * Copies every hot-linked photo in content/activity-photos.json onto our own server.
 *
 * Why: the photos were links to Wikimedia / Openverse. Visitors whose network cannot reach those hosts saw empty
 * boxes. After this script every `src` is a file under public/photos/, served from the same place as the site.
 *
 * Run on a GitHub runner (see .github/workflows/localize-photos.yml): `npx tsx scripts/localize-photos.ts`.
 * It downloads each distinct image once, resizes it to WIDTH px wide as webp, and rewrites `src` to
 * `/photos/<hash>.webp`. The credit, licence and source stay in the JSON. Re-running only handles the entries
 * that are still links, and a download that fails keeps its link (and is retried next run) rather than being lost.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";

const JSON_PATH = process.env.OUT ?? path.join(process.cwd(), "content", "activity-photos.json");
const DIR = path.join(process.cwd(), "public", "photos");
const UA = "RetroHolidaysSite/1.0 (photo build script; info@retroholidays.in)";
const WIDTH = Number(process.env.WIDTH) || 480;
const CONCURRENCY = Number(process.env.CONCURRENCY) || 4;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export const localName = (url: string) => `${createHash("sha1").update(url).digest("hex").slice(0, 16)}.webp`;
export const isLink = (src: string | undefined) => !!src && /^https?:\/\//i.test(src);

async function download(url: string): Promise<Buffer | null> {
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      const res = await fetch(url, { headers: { "User-Agent": UA, Accept: "image/*" } });
      if (res.ok) return Buffer.from(await res.arrayBuffer());
      if (res.status === 429 || res.status >= 500) {
        const wait = Math.min(Number(res.headers.get("retry-after")) || 0, 90) * 1000 || 2000 * 2 ** attempt;
        await sleep(wait);
        continue;
      }
      return null; // 403/404: gone for good
    } catch {
      await sleep(1500 * (attempt + 1));
    }
  }
  return null;
}

async function main() {
  const doc = JSON.parse(readFileSync(JSON_PATH, "utf8"));
  const photos: Record<string, { src: string } | null> = doc.photos;
  mkdirSync(DIR, { recursive: true });

  const urls = [...new Set(Object.values(photos).filter((p) => p && isLink(p.src)).map((p) => p!.src))];
  console.log(`${urls.length} distinct linked photos to copy (${Object.values(photos).filter(Boolean).length} entries in all)`);

  const done = new Map<string, string>();
  let next = 0, ok = 0, failed = 0;
  async function worker() {
    while (next < urls.length) {
      const url = urls[next++];
      const name = localName(url);
      const file = path.join(DIR, name);
      if (!existsSync(file)) {
        const buf = await download(url);
        if (!buf) { failed++; continue; }
        try {
          await sharp(buf).rotate().resize({ width: WIDTH, withoutEnlargement: true }).webp({ quality: 58 }).toFile(file);
        } catch (e) {
          console.warn(`  cannot decode ${url}: ${(e as Error).message}`);
          failed++;
          continue;
        }
        await sleep(120);
      }
      done.set(url, `/photos/${name}`);
      if (++ok % 200 === 0) console.log(`  ${ok}/${urls.length}`);
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));

  for (const p of Object.values(photos)) if (p && done.has(p.src)) p.src = done.get(p.src)!;
  writeFileSync(JSON_PATH, JSON.stringify(doc) + "\n");
  const left = Object.values(photos).filter((p) => p && isLink(p.src)).length;
  console.log(`copied ${ok}, failed ${failed}; entries still linking out: ${left}`);
}

if (process.argv[1]?.endsWith("localize-photos.ts")) main();
