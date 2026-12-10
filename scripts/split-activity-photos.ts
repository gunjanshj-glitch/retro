/**
 * Splits content/activity-photos.json into one small file per stop, public/atlas/photos/<placeId>.json, so the
 * planner downloads photos only for the stops in the trip on screen. Run after fetch-activity-photos.
 */
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { tourClusters } from "../packages/core/atlas/engine/dmc";

const ATLAS = path.join(process.cwd(), "public", "atlas");
const OUT = path.join(ATLAS, "photos");
const photos: Record<string, unknown> = JSON.parse(readFileSync(path.join(process.cwd(), "content", "activity-photos.json"), "utf8")).photos;

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
let files = 0;
let entries = 0;
for (const f of readdirSync(path.join(ATLAS, "destinations"))) {
  const bundle = JSON.parse(readFileSync(path.join(ATLAS, "destinations", f), "utf8"));
  const id: string | undefined = bundle.place?.id;
  if (!id) continue;
  const out: Record<string, unknown> = {};
  if (photos[`place:${id}`]) out.place = photos[`place:${id}`];
  // An outing with no photo of its own shows its stop's, so no tile is ever empty once the stop has one.
  const stop = photos[`place:${id}`] as Record<string, unknown> | undefined;
  for (const c of [...(bundle.clusters ?? []), ...tourClusters(id)]) {
    if (photos[c.id]) out[c.id] = photos[c.id];
    else if (stop) out[c.id] = { ...stop, fallback: true };
  }
  if (!Object.keys(out).length) continue;
  writeFileSync(path.join(OUT, `${id}.json`), JSON.stringify(out));
  files++;
  entries += Object.keys(out).length;
}
console.log(`wrote ${entries} photos into ${files} files`);
