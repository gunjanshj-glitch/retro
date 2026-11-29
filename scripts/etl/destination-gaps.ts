/**
 * Which places a traveller can pick but the planner has little or nothing to plan with, written to
 * docs/missing-destination-data.md so the list can be worked through and re-checked after each batch of files.
 *
 *   npm run build-atlas && npm run destination-gaps
 *
 * A place is in one of four states:
 *   - complete:          a destination file (input_files/Destination Files markdown) and priced outings.
 *   - file, no prices:   the file plans the days, but its outings are charged at an estimate (build.ts).
 *   - prices, no file:   outings are priced, but there are no season scores, style ratings or nights guidance.
 *   - empty:             neither. Every day there is a free day, and this is what this report is for.
 *
 * Empty places are then sorted by what to do about them: some are not somewhere anyone stays (a theme park,
 * a mountain pass, a camp on a pilgrimage trail) and belong inside another place as an outing, not in a file
 * of their own. The rest are ranked by how often an Indian agency would actually sell them.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { CoreBundle, DestinationBundle } from "@retro/core/atlas/schema";
import { tourClusters } from "@retro/core/atlas/engine/dmc";

const OUT = "docs/missing-destination-data.md";
const core = JSON.parse(readFileSync(path.join("public", "atlas", "core.json"), "utf8")) as CoreBundle;

/** Not a stay: an attraction, a pass, a trail camp or a hotel. The value is the stop it belongs to. */
const NOT_A_STAY: Record<string, string> = {
  "universal-studios": "Singapore (outing)",
  "garden-by-bay": "Singapore (outing)",
  "marina-bay-sands": "Singapore (outing, or a hotel choice)",
  "night-safari": "Singapore (outing)",
  "river-safari": "Singapore (outing)",
  "vallee-de-mai": "Praslin Island (outing)",
  "anse-lazio": "Praslin Island (outing)",
  "beau-vallon": "Mahe Island (beach area, hotel zone)",
  chamouny: "South Islands, Mauritius (outing)",
  suncity: "Pilanesberg (resort inside it)",
  "garden-route": "A road trip through Knysna and Oudtshoorn, not a stop",
  kerung: "Kailash Mansarovar yatra (route night)",
  saga: "Kailash Mansarovar yatra (route night)",
  darchen: "Kailash Mansarovar yatra (base camp)",
  dirapuk: "Kailash Mansarovar yatra (kora camp)",
  "dolma-la-pass": "Kailash Mansarovar yatra (kora pass)",
  zuthulphuk: "Kailash Mansarovar yatra (kora camp)",
  panjtarni: "Amarnath yatra (trail camp)",
  "khardong-la-pass": "Leh to Nubra drive (stop on the way)",
  "sinthan-top": "Pahalgam or Daksum (day drive)",
  "kuari-pass": "Auli (trek)",
  "garhwal-range": "A region, not a place",
  "mt-nebo": "Amman or Madaba (outing)",
  "baptism-site": "Dead Sea (outing)",
  jerash: "Amman (day trip)",
  ajloun: "Amman (day trip)",
  byzantium: "Istanbul (historic name for the same city)",
  golgulsa: "Gyeongju (temple outing)",
  "kawasan-waterfalls": "Cebu (day trip)",
  "banteay-srey": "Siem Reap / Angkor (outing)",
  "qasr-al-sarab": "Abu Dhabi (desert resort: a hotel choice)",
  "babal-shams": "Dubai (desert resort: a hotel choice)",
  palawan: "A province: the stays are Puerto Princesa and El Nido",
  "absheron-peninsula": "Baku (day trip)",
  "ross-island": "Port Blair (outing)",
  clonmacnoise: "Dublin (day trip)",
  "philip-island": "Melbourne (day trip)",
  "dudhsagar-falls": "South Goa (day trip)",
  "old-goa": "Panaji (outing)",
  mawlynnong: "Shillong or Cherrapunji (day trip)",
  dawki: "Shillong (day trip)",
  howrah: "Kolkata (same city)",
  "thane-and-navi-mumbai": "Mumbai (suburb)",
  "pimpri-chinchwad": "Pune (suburb)",
  "lalab-valley": "Duplicate of Lolab Valley (spelling drift)",
};

/** Sells often: these are the files worth writing first. */
const HIGH = new Set([
  "north-goa", "south-goa", "udaipur", "gulmarg", "sonmarg", "pangong-lake", "hunder", "cherrapunji",
  "khajuraho", "chhatrapati-sambhajinagar", "ajmer-and-pushkar", "mount-abu", "bikaner", "dhordo", "bhuj",
  "auli", "ujjain", "bhubaneswar", "rotorua", "christchurch", "gold-coast", "cairns", "brisbane", "nadi",
  "luang-prabang", "vang-vieng", "antalya", "pamukkale", "dead-sea", "sharjah", "ras-al-khaimah", "xian",
  "puerto-princesa", "wahiba-sands", "nizwa-and-misfah-village", "aswan", "hurghada", "knysna", "inverness",
  "sicily", "kazan", "irkutsk", "madaba", "panaji",
]);

/** Business, industrial or transit towns: little leisure demand. A short file, or leave them off the map. */
const LOW = new Set([
  "vijayawada", "guntur", "nellore", "kurnool", "warangal", "nizamabad", "karimnagar", "kanpur", "nagpur",
  "amravati", "akola", "jalgaon-and-dhule", "surat", "vadodara", "rajkot", "gandhinagar", "bhilai", "bilaspur",
  "korba", "raigarh", "ambikapur", "cuttack", "rourkela", "berhampur", "sambalpur", "balasore", "durgapur",
  "bardhaman", "malda", "haldia", "kharagpur", "midnapore", "bangaon", "singtam", "rangpo", "dharchula",
  "novosibirsk", "krasnoyarsk", "chita", "khabarovsk", "yekaterinburg", "ulan-ude", "lautoka", "nausori",
  "barka", "aberdeen", "dundee", "kota", "siliguri", "hazaribagh",
]);

/** The marker files the map draws pins from: a place without one cannot be clicked on the map. */
const onMap = new Set<string>();
for (const f of ["africa", "east-asia", "eurasia-cis", "europe", "india", "middle-east", "oceania", "russia", "south-asia", "south-east-asia"]) {
  const file = path.join("public", "maps", `${f}.markers.json`);
  if (!existsSync(file)) continue;
  for (const m of (JSON.parse(readFileSync(file, "utf8")) as { markers: { name: string }[] }).markers) onMap.add(m.name.toLowerCase());
}

const country = new Map(core.countries.map((c) => [c.id, c]));
const region = new Map(core.regions.map((r) => [r.id, r.name]));
const state = new Map(core.states.map((s) => [s.id, s.name]));

type Row = { id: string; name: string; where: string; region: string; onMap: boolean; outings: number };
const empty: Row[] = [];
const fileNoPrices: Row[] = [];
const pricesNoFile: Row[] = [];

for (const p of core.places) {
  const file = path.join("public", "atlas", "destinations", `${p.slug}.json`);
  const bundle = existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as DestinationBundle) : null;
  const tours = tourClusters(p.id).length;
  const outings = (bundle?.clusters.length ?? 0) + tours;
  const c = country.get(p.countryId);
  const row: Row = {
    id: p.id,
    name: p.name,
    where: [p.stateId ? state.get(p.stateId) : null, c?.name].filter(Boolean).join(", "),
    region: region.get(c?.regionId ?? "") ?? "Other",
    onMap: onMap.has(p.name.toLowerCase()),
    outings,
  };
  if (!p.hasContent && outings === 0) empty.push(row);
  else if (!p.hasContent) pricesNoFile.push(row);
  else if (!tours && bundle && bundle.activityRates.length && bundle.activityRates.every((r) => r.source === "estimated" && r.unit === "per person")) fileNoPrices.push(row);
}

const fold = empty.filter((r) => NOT_A_STAY[r.id]);
const stays = empty.filter((r) => !NOT_A_STAY[r.id]);
const priority = (r: Row) => (HIGH.has(r.id) ? "High" : LOW.has(r.id) ? "Low" : "Medium");
const byRegion = (rows: Row[]) => {
  const out = new Map<string, Row[]>();
  for (const r of [...rows].sort((a, b) => a.region.localeCompare(b.region) || a.where.localeCompare(b.where) || a.name.localeCompare(b.name))) {
    out.set(r.region, [...(out.get(r.region) ?? []), r]);
  }
  return out;
};

const lines: string[] = [];
const push = (...l: string[]) => lines.push(...l);
const counts = { High: 0, Medium: 0, Low: 0 } as Record<string, number>;
for (const r of stays) counts[priority(r)]++;

push(
  "# Places with missing destination data",
  "",
  `Generated by \`npm run destination-gaps\` on ${new Date().toISOString().slice(0, 10)} from the built atlas. Do not edit by hand: add the files, rebuild, and run it again.`,
  "",
  "| State | Places | What the traveller sees |",
  "| --- | ---: | --- |",
  `| Complete | ${core.places.length - empty.length - pricesNoFile.length - fileNoPrices.length} | A planned day for every night, priced. |`,
  `| Empty: a real stay | ${stays.length} | Every day at the stop is a red "free day". **Needs a destination file and prices.** |`,
  `| Empty: not a stay | ${fold.length} | Same, but a file is the wrong fix: make it an outing of the stop it belongs to. |`,
  `| Prices, no file | ${pricesNoFile.length} | Days are planned from the price list, but there is no season hint, "Best for" or nights guidance. |`,
  `| File, no prices | ${fileNoPrices.length} | Days are planned; outings are charged at the country's typical ticket, marked as estimated. |`,
  "",
  `Of the empty stays: ${counts.High} high priority, ${counts.Medium} medium, ${counts.Low} low. "On map" means the place is a clickable pin today.`,
  "",
  "## 1. Empty: real stays that need a destination file",
  "",
  "File name: the place name exactly as in the Name column (spelling matters: it is how the file is matched), saved anywhere under `input_files/Destination Files markdown/<Region>/...`. Template: `docs/templates/destination-file-template.md`.",
  "",
);
for (const [reg, rows] of byRegion(stays)) {
  push(`### ${reg} (${rows.length})`, "", "| Priority | Name | Where | On map |", "| --- | --- | --- | --- |");
  for (const r of [...rows].sort((a, b) => ["High", "Medium", "Low"].indexOf(priority(a)) - ["High", "Medium", "Low"].indexOf(priority(b)) || a.name.localeCompare(b.name))) {
    push(`| ${priority(r)} | ${r.name} | ${r.where} | ${r.onMap ? "yes" : "no"} |`);
  }
  push("");
}
push(
  "## 2. Empty: not somewhere people stay",
  "",
  "These should not get a file. The right fix is to list them as an attraction inside the stop they belong to (section 27 of that stop's file, or a tour in `content/dmc/tours/research.json`) and drop them from the master place list so they stop appearing as pins.",
  "",
  "| Name | Where | Belongs to |",
  "| --- | --- | --- |",
);
for (const r of [...fold].sort((a, b) => a.where.localeCompare(b.where) || a.name.localeCompare(b.name))) push(`| ${r.name} | ${r.where} | ${NOT_A_STAY[r.id]} |`);
push(
  "",
  "## 3. Priced outings but no destination file",
  "",
  "Quotes work; the planner cannot show a season hint, \"Best for\" chips or an agent's nights range. Lower priority than section 1.",
  "",
  "| Name | Where | Outings |",
  "| --- | --- | ---: |",
);
for (const r of pricesNoFile) push(`| ${r.name} | ${r.where} | ${r.outings} |`);
push(
  "",
  "## 4. Destination file but no price list",
  "",
  "Outings are charged at an estimate until real rates are added (a sheet in `input_files/DMC_Rate_Sheet.xlsx`, or tours in `content/dmc/tours/research.json`).",
  "",
  "| Name | Where | Outings |",
  "| --- | --- | ---: |",
);
for (const r of fileNoPrices) push(`| ${r.name} | ${r.where} | ${r.outings} |`);
push("");

writeFileSync(OUT, lines.join("\n"));
console.log(`${OUT}: ${stays.length} empty stays (${counts.High} high), ${fold.length} not stays, ${pricesNoFile.length} prices-no-file, ${fileNoPrices.length} file-no-prices`);
