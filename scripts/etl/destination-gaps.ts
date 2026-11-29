/**
 * Where every place's planning and pricing data comes from, and what data the agency still needs to supply,
 * written to docs/missing-destination-data.md.
 *
 *   npm run build-atlas && npm run destination-gaps
 *
 * Every place plans and quotes (tests/unit/all-locations.test.ts proves it). What differs is how good the data
 * behind it is:
 *   - agency file:       the agency's own destination file (input_files/Destination Files markdown).
 *   - researched file:   a file researched in content/destinations-research, to be replaced by an agency file
 *                        whenever one is written (the agency's file always wins).
 *   - Europe city set:   the authored city data in content/europe-cities.
 *   - planned elsewhere: an attraction, pass, suburb or resort that is planned from another stop.
 *   - supplier tours:    no file, but the DMC tour catalogue plans the days.
 *   - generic plan:      nothing yet: a guided tour and a day excursion at estimated prices. Should be none; a place
 *                        added to the master later lands here until it is researched.
 * Prices are graded separately: supplier rates (the rate sheet or the agency workbook) or estimates.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { CoreBundle, DestinationBundle, Place } from "@retro/core/atlas/schema";
import { dmcHotelRate, excursionOf, hasDmcTours } from "@retro/core/atlas/engine/dmc";
import { parseDestinations } from "./parse-destinations";

const OUT = "docs/missing-destination-data.md";
const core = JSON.parse(readFileSync(path.join("public", "atlas", "core.json"), "utf8")) as CoreBundle;
const aliases = JSON.parse(readFileSync("content/place-aliases.json", "utf8")) as Record<string, string>;
const places = core.places as unknown as Place[];

const agency = parseDestinations("input_files/Destination Files markdown", places, aliases).byPlaceId;
const researched = parseDestinations("content/destinations-research", places, aliases).byPlaceId;
const europeIds = new Set<string>();
for (const f of ["a-western", "b-central", "c-nordic", "d-isles-italy", "e-south"]) {
  const file = path.join("content", "europe-cities", `${f}.json`);
  if (!existsSync(file)) continue;
  const raw = JSON.parse(readFileSync(file, "utf8")) as { cities?: { name: string }[] } | { name: string }[];
  for (const c of Array.isArray(raw) ? raw : (raw.cities ?? [])) {
    const p = core.places.find((x) => x.name.toLowerCase() === c.name.toLowerCase());
    if (p) europeIds.add(p.id);
  }
}
const supplementNames = new Set(
  existsSync("content/destinations-research/_supplements")
    ? readdirSync("content/destinations-research/_supplements").filter((f) => f.endsWith(".md")).map((f) => f.replace(/\.md$/i, "").toLowerCase())
    : [],
);

const country = new Map(core.countries.map((c) => [c.id, c]));
const regionName = new Map(core.regions.map((r) => [r.id, r.name]));
const stateName = new Map(core.states.map((s) => [s.id, s.name]));
const workbookHotel = new Set(core.hotelRates.filter((r) => r.source === "workbook").map((r) => r.placeId));

type Source = "agency file" | "researched file" | "Europe city set" | "planned elsewhere" | "supplier tours" | "generic plan";
type Row = { id: string; name: string; where: string; region: string; source: Source; outingPrices: "supplier" | "estimated" | "n/a"; hotels: "supplier" | "estimated" };
const rows: Row[] = [];

for (const p of core.places) {
  const file = path.join("public", "atlas", "destinations", `${p.slug}.json`);
  const bundle = existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as DestinationBundle) : null;
  const generic = !!bundle?.clusters.some((c) => c.id.includes(":generic-"));
  const source: Source = excursionOf(p.id)
    ? "planned elsewhere"
    : agency.has(p.id)
      ? "agency file"
      : researched.has(p.id)
        ? "researched file"
        : europeIds.has(p.id) || (bundle?.clusters.length && !generic)
          ? "Europe city set"
          : hasDmcTours(p.id)
            ? "supplier tours"
            : "generic plan";
  const c = country.get(p.countryId);
  const supplierOutings = hasDmcTours(p.id) || !!bundle?.activityRates.some((r) => r.source === "workbook" && r.inr > 0);
  rows.push({
    id: p.id,
    name: p.name,
    where: [p.stateId ? stateName.get(p.stateId) : null, c?.name].filter(Boolean).join(", "),
    region: regionName.get(c?.regionId ?? "") ?? "Other",
    source,
    outingPrices: source === "planned elsewhere" ? "n/a" : supplierOutings ? "supplier" : "estimated",
    hotels: excursionOf(p.id) || workbookHotel.has(p.id) || dmcHotelRate(p.id, null, "3 Star") != null || dmcHotelRate(p.id, p.countryId, "3 Star") != null ? "supplier" : "estimated",
  });
}

const count = (f: (r: Row) => boolean) => rows.filter(f).length;
const byRegion = (list: Row[]) => {
  const out = new Map<string, Row[]>();
  for (const r of [...list].sort((a, b) => a.region.localeCompare(b.region) || a.where.localeCompare(b.where) || a.name.localeCompare(b.name))) {
    out.set(r.region, [...(out.get(r.region) ?? []), r]);
  }
  return out;
};
const lines: string[] = [];
const push = (...l: string[]) => lines.push(...l);
const sources: Source[] = ["agency file", "researched file", "Europe city set", "supplier tours", "planned elsewhere", "generic plan"];

push(
  "# Destination data: coverage and what is still needed",
  "",
  `Generated by \`npm run destination-gaps\` on ${new Date().toISOString().slice(0, 10)}. Do not edit by hand.`,
  "",
  `**Every one of the ${core.places.length} places plans a full itinerary and prices a quotation.** \`tests/unit/all-locations.test.ts\` quotes each one on its own and fails the build if any place has a free day, a ₹0 hotel or no priced outing, or if any place in the master list has no map pin.`,
  "",
  "## Where each place's itinerary comes from",
  "",
  "| Source | Places | Meaning |",
  "| --- | ---: | --- |",
  `| Agency file | ${count((r) => r.source === "agency file")} | Your destination file in \`input_files/Destination Files markdown\`. |`,
  `| Researched file | ${count((r) => r.source === "researched file")} | Researched and written in \`content/destinations-research\` in your template. Your own file replaces it the moment you add one with the same name. |`,
  `| Europe city set | ${count((r) => r.source === "Europe city set")} | Authored city data in \`content/europe-cities\`. |`,
  `| Supplier tours | ${count((r) => r.source === "supplier tours")} | No file; the days are planned from the DMC tour list. |`,
  `| Planned from another stop | ${count((r) => r.source === "planned elsewhere")} | An attraction, pass, suburb or resort: selecting it plans the right stop and tells the traveller why (table below). |`,
  `| Generic plan | ${count((r) => r.source === "generic plan")} | Nothing yet: a guided tour and a day excursion at estimated prices. A place added to the master later lands here until it is researched. |`,
  "",
  `Extra researched outings were added to ${supplementNames.size} agency files that had too few for their usual nights (\`content/destinations-research/_supplements\`, appended after your outings, never replacing them).`,
  "",
  "## What I need from you",
  "",
  "Everything below already works with researched or estimated figures, marked \"approximate\" on the quote. Real supplier data makes those figures exact. In order of value:",
  "",
  `1. **Supplier sightseeing rates for ${count((r) => r.outingPrices === "estimated")} places** whose outing prices are researched estimates. Best: a sheet per place in \`input_files/DMC_Rate_Sheet.xlsx\` (net SIC/PVT per adult). Highest-selling first: see the list below, marked \"outings\".`,
  `2. **Hotel contract rates for ${count((r) => r.hotels === "estimated")} places** whose hotel prices are estimated from comparable stops. Net per room-night by star category, in the rate sheet or \`input_files/Pricing_Rules.xlsx\`. Marked \"hotels\" below.`,
  `3. **A read-through of the researched files you sell most** (\`content/destinations-research/<region>/...\`). They follow your template, so editing one or dropping your own file with the same name over it is all it takes.`,
  "4. **A yes or no on the judgement calls** in \"Planned from another stop\" below (for example Palawan planned in El Nido, Lalab Valley treated as Lolab Valley).",
  "",
);
for (const [reg, list] of byRegion(rows.filter((r) => r.outingPrices === "estimated" || r.hotels === "estimated"))) {
  push(`### ${reg} (${list.length})`, "", "| Place | Where | Itinerary from | Needs |", "| --- | --- | --- | --- |");
  for (const r of list) {
    const needs = [r.outingPrices === "estimated" ? "outings" : null, r.hotels === "estimated" ? "hotels" : null].filter(Boolean).join(", ");
    push(`| ${r.name} | ${r.where} | ${r.source} | ${needs} |`);
  }
  push("");
}
push(
  "## Corrections made to your data",
  "",
  "Changes to files you own, so you can check them:",
  "",
  "- **Om Parvat** (`input_files/Destination Files markdown/India/Uttarakhand/Om Parvat.md`): about half the file had been pasted from a Haridwar file, including its outings (section 27) and decision rules (33). Sections 12, 13, 16 to 22, 24 to 28, 32, 33 and 35 were rewritten for the Om Parvat and Adi Kailash yatra; sections 1 to 11, 14, 15, 23, 29 to 31 and 34 are yours, unchanged. Haridwar keeps its own file.",
  "- **Manchester** (docklands outing): the Coronation Street tour at MediaCityUK is reported closed, so it was replaced with The Lowry Outlet; confirm with your UK supplier.",
  "- **Map pins** in `content/destinations`: Losar (was in Kashmir, now Spiti), Mandu (was in Jharkhand, now Dhar, MP), Yale (was near Gampaha, now Yala National Park) and Berhampur (was near Balasore, now Brahmapur, Ganjam). The geocode cache had the same errors and was corrected.",
  "- **Havelock 3 Star** in `content/dmc/hotels.json`: ₹6,000 to ₹5,200, so peak season stays inside your India 3 Star band of ₹2,500–6,500.",
  "- **Deoghar** (researched): the Trikut Pahar ropeway has been shut since the April 2022 accident, so the outing is the hill and temple on foot.",
  "",
);
push("## Planned from another stop", "", "| Place | Where | Planned at | What the traveller is told |", "| --- | --- | --- | --- |");
const nameOf = new Map(core.places.map((p) => [p.id, p.name]));
for (const r of rows.filter((x) => x.source === "planned elsewhere").sort((a, b) => a.where.localeCompare(b.where) || a.name.localeCompare(b.name))) {
  const ex = excursionOf(r.id)!;
  const told = ex.note ?? `${r.name} is planned as a day out from ${nameOf.get(ex.hub)}, not a separate hotel stay`;
  push(`| ${r.name} | ${r.where} | ${nameOf.get(ex.hub) ?? ex.hub} | ${told} |`);
}
const generic = rows.filter((r) => r.source === "generic plan");
push("", "## Places on the generic plan", "");
if (!generic.length) push("None. Every place has a real itinerary.");
else {
  push("These need a destination file (template: `docs/templates/destination-file-template.md`; check it with `npm run check-destination -- <file>`).", "", "| Place | Where |", "| --- | --- |");
  for (const r of generic) push(`| ${r.name} | ${r.where} |`);
}
push("", "## Adding a place later", "", "1. Add it to `input_files/travel_agency_dataset.json`.", "2. The build pins it on the map by itself (`npm run sync-pins`; hand-place it in `content/pin-coords.json` if the geocoder cannot find it) and plans it on the generic plan straight away.", "3. Write its destination file from the template, check it, rebuild: it moves out of the generic list above.", "");

writeFileSync(OUT, lines.join("\n"));
console.log(`${OUT}: ${sources.map((s) => `${count((r) => r.source === s)} ${s}`).join(", ")}; ${count((r) => r.outingPrices === "estimated")} need outing rates, ${count((r) => r.hotels === "estimated")} need hotel rates`);
