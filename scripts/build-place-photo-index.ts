/**
 * Writes `public/atlas/place-photos.json`: place id -> its photo and the credit line it must carry.
 *
 * `content/place-photos.json` (built by hand with `npm run fetch-place-photos`) is keyed by "<folder>/<id>"
 * and carries a long description per photo — 170 KB the planner does not need. The explore planner puts a
 * photo on every suggestion, so it loads only this small index instead of guessing a folder per place
 * (a few places sit in a neighbour's folder: Kathmandu is under east-asia).
 */
import { mkdirSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";
import photos from "../content/place-photos.json";
import activity from "../content/activity-photos.json";

type Entry = { src: string; credit?: string; license?: string };

const ROOT = process.cwd();
const out: Record<string, { s: string; c: string }> = {};

for (const [key, entry] of Object.entries(photos as Record<string, Entry>)) {
  const id = key.split("/").pop();
  if (!id || !entry.src) continue;
  // Only photos that are actually on disk: a dead image link on a card is worse than no photo.
  if (!existsSync(path.join(ROOT, "public", entry.src))) continue;
  out[id] = { s: entry.src, c: [entry.credit, entry.license].filter(Boolean).join(" · ") };
}

// Stops with no self-hosted photo use their hot-linked one (Wikipedia, Commons or Openverse), with its credit.
let linked = 0;
for (const [key, p] of Object.entries(activity.photos as Record<string, { src: string; credit: string; license: string } | null>)) {
  const id = key.startsWith("place:") ? key.slice(6) : null;
  if (!id || !p || out[id]) continue;
  out[id] = { s: p.src, c: [p.credit, p.license].filter(Boolean).join(" · ") };
  linked++;
}
console.log(`place-photos: ${linked} stops use a hot-linked photo`);

mkdirSync(path.join(ROOT, "public", "atlas"), { recursive: true });
writeFileSync(path.join(ROOT, "public", "atlas", "place-photos.json"), JSON.stringify(out));
console.log(`place-photos: ${Object.keys(out).length} photos indexed`);
