/**
 * Every place in input_files/travel_agency_dataset.json gets a map pin.
 *
 *   npm run sync-pins            # adds missing pins to content/destinations/<region>.json
 *   npm run sync-pins -- --check # fails (exit 1) if any place has no pin, changes nothing
 *
 * Runs first in `prebuild`, so a place added to the master later is pinned on the next build without anyone
 * hand-editing the marker files. Coordinates come from, in order:
 *   1. content/pin-coords.json (hand-placed: regions, twin parks, trail camps a geocoder gets wrong);
 *   2. the committed geocode cache, data/vendor/geocode.json;
 *   3. a live geocoder lookup (OpenStreetMap Nominatim), cached for next time.
 * A place none of these can place stops the build with the name to add to pin-coords.json: a pin in the wrong
 * spot mis-prices every transfer touching it, so it is never guessed.
 *
 * The new pin joins the package group that lists the place (and that group's state label), so it clusters with
 * its neighbours when the map is zoomed out.
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { geocodePlaces } from "./vendor-geocode";
import { isSightName, stayName } from "@retro/core/atlas/sights";

const MASTER = "input_files/travel_agency_dataset.json";
const PINS = "content/pin-coords.json";
const FILE_BY_REGION: Record<string, string> = {
  Africa: "africa",
  "East Asia": "east-asia",
  "Eurasia CIS": "eurasia-cis",
  Europe: "europe",
  India: "india",
  "Middle East & Gulf": "middle-east",
  Oceania: "oceania",
  Russia: "russia",
  "South Asia": "south-asia",
  "South East Asia": "south-east-asia",
};

type Marker = { name: string; lat: number; lng: number; type: string; group?: number; country?: string };
type DestFile = { groups: { id: number; places: string[] }[]; map: { markers: Marker[] } };
type MasterRegion = {
  region: string;
  countries: { country: string; places: string[] }[];
  packages?: { countries?: string[]; places?: string[] }[];
};

const check = process.argv.includes("--check");
const master = JSON.parse(readFileSync(MASTER, "utf8")) as { regions: MasterRegion[] };
const pins = JSON.parse(readFileSync(PINS, "utf8")) as {
  coords: Record<string, { lat: number; lng: number }>;
  sameAs: Record<string, string>;
};

/**
 * Every master place once, with its region and the country (or Indian state) it is listed under. The master
 * counts some attractions among the places (Universal Studios, Mount Titlis); those are days out from a real
 * place (content/dmc/transfers.json, excursionPlaces) and never get a pin of their own. A hub the master names
 * after one of its sights is pinned under its real name ("Sentosa Island" is Singapore).
 */
const wanted = new Map<string, { region: string; country: string }>();
const want = (raw: string, w: { region: string; country: string }) => {
  if (isSightName(raw)) return;
  const name = stayName(raw);
  if (!wanted.has(name)) wanted.set(name, w);
};
for (const r of master.regions) {
  for (const c of r.countries) for (const p of c.places) want(p, { region: r.region, country: c.country });
  for (const pk of r.packages ?? []) for (const p of pk.places ?? []) want(p, { region: r.region, country: pk.countries?.[0] ?? r.region });
}

const files = new Map<string, DestFile>();
const fileFor = (slug: string) => {
  if (!files.has(slug)) files.set(slug, JSON.parse(readFileSync(path.join("content", "destinations", `${slug}.json`), "utf8")));
  return files.get(slug)!;
};
const pinned = new Set<string>();
for (const slug of Object.values(FILE_BY_REGION)) for (const m of fileFor(slug).map.markers) pinned.add(m.name.toLowerCase());

const missing = [...wanted].filter(([name]) => !pinned.has(name.toLowerCase()) && !pinned.has((pins.sameAs[name] ?? "").toLowerCase()));

async function main() {
  if (!missing.length) {
    console.log(`  pins        all ${wanted.size} master places have a map pin`);
    return;
  }
  if (check) {
    console.error(`  pins        ${missing.length} master place(s) have no map pin: ${missing.map(([n]) => n).join(", ")}. Run npm run sync-pins.`);
    process.exit(1);
  }
  // Geocode only what the hand-placed list does not cover. India's cache keys use the country, not the state.
  const needGeo = missing.filter(([name]) => !pins.coords[name]);
  const geo = needGeo.length
    ? await geocodePlaces(
        needGeo.map(([name, w]) => ({ placeId: name, name, country: w.region === "India" ? "India" : w.country })),
        true,
      )
    : { points: new Map<string, { lat: number; lon: number }>() };

  const unplaced: string[] = [];
  for (const [name, w] of missing) {
    const slug = FILE_BY_REGION[w.region];
    const point = pins.coords[name] ?? (geo.points.get(name) ? { lat: geo.points.get(name)!.lat, lng: geo.points.get(name)!.lon } : null);
    if (!slug || !point) {
      unplaced.push(name);
      continue;
    }
    const dest = fileFor(slug);
    const group = dest.groups.find((g) => g.places.some((p) => stayName(p).toLowerCase() === name.toLowerCase()))?.id;
    const sibling = group != null ? dest.map.markers.find((m) => m.group === group) : undefined;
    const marker: Marker = { name, lat: Math.round(point.lat * 1000) / 1000, lng: Math.round(point.lng * 1000) / 1000, type: "city" };
    if (group != null) marker.group = group;
    const label = sibling ? sibling.country : w.region === "India" ? w.country : undefined;
    if (label) marker.country = label;
    dest.map.markers.push(marker);
    console.log(`  pins        + ${name} (${slug}, ${marker.lat}, ${marker.lng})`);
  }
  for (const [slug, dest] of files) writeFileSync(path.join("content", "destinations", `${slug}.json`), JSON.stringify(dest, null, 2) + "\n");
  if (unplaced.length) {
    console.error(`  pins        cannot place ${unplaced.join(", ")}: add lat/lng for each to ${PINS}`);
    process.exit(1);
  }
}

void main();
