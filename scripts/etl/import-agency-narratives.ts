/**
 * Imports the agency's narrative destination files (the "Drive" batch: 13 fixed sections per place, headed by
 * ARRIVAL INFORMATION and ending in DESTINATION DECISION RULES) into the structured template the ETL parser reads.
 *
 *   npx tsx scripts/etl/import-agency-narratives.ts <folder-with-the-md-files> [--dry]
 *
 * Why a converter and not a plain copy: the parser (parse-destinations.ts) is driven by leading section NUMBERS and
 * labelled fields (suitability table, monthly table, nights, `(IATA: XXX)`, `attractions:` bullets). The narrative
 * files carry none of those, so copied as-is they parse to nothing and the place would plan as a generic guided tour.
 *
 * Two cases:
 *
 *  - NEW place (no file in the repo): a complete structured file is written. Everything the narrative states is
 *    carried over faithfully (arrival, transfers, attractions, clusters, food, shopping, nightlife, itineraries,
 *    insights, decision rules). Everything the narrative does NOT state (suitability scores, monthly scores, nights,
 *    areas, tags, purposes) is DERIVED here from keywords and a regional climate profile, and the file says so in
 *    section 36 (DATA QUALITY) so nobody mistakes a derived 72 for an agency score.
 *
 *  - EXISTING place (a structured file is already in input_files or content/destinations-research): that file's
 *    front matter, clusters, activity codes and decision rules stay untouched (they join the rate card and were
 *    calibrated), and the richer narrative sections are layered on top: transfer logic, food, shopping, nightlife,
 *    itinerary patterns, the three itineraries, insights, plus any attraction the file did not already list.
 *
 * Prices are never invented: clusters carry no `price_per_person_inr`, so build.ts estimates them at the country's
 * typical paid attraction and marks them "estimated".
 *
 * The source tags ([web:12], [file:3]) cannot be traced and are stripped. The source README marks Nagaland,
 * Manipur, Mizoram and Arunachal permit / security / festival-date facts as unverified; that is carried into each
 * affected file's data-quality section.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseMaster } from "./parse-master";
import { Matcher, normalise } from "./normalise";

// ---------------------------------------------------------------------------
// Paths
// ---------------------------------------------------------------------------
const AGENCY_ROOT = "input_files/Destination Files markdown";
const RESEARCH_ROOT = "content/destinations-research";
const INDIA_DIR = path.join(AGENCY_ROOT, "India");

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------
type Sec = { number: number | null; title: string; body: string };

function walk(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir)) {
    const p = path.join(dir, e);
    statSync(p).isDirectory() ? walk(p, out) : out.push(p);
  }
  return out;
}

/** Remove the untraceable source tags and the lines that are nothing but tags. */
function clean(text: string): string {
  return text
    .replace(/\r/g, "")
    .replace(/^\s*(Source support|Source grounding|Source basis)\s*:.*$/gim, (m) => (/\[(web|file):/.test(m) ? "" : m))
    .replace(/\s*\[(?:web|file):[^\]]*\]/gi, "")
    .replace(/[ \t]+([.,;:])/g, "$1")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n");
}

function splitTop(md: string): Sec[] {
  const out: Sec[] = [];
  let cur: Sec | null = null;
  for (const line of md.replace(/\r/g, "").split("\n")) {
    const h = /^#\s+(?:(\d+)\s*\.\s*)?(.+?)\s*$/.exec(line);
    if (h && !line.startsWith("##")) {
      if (cur) out.push(cur);
      cur = { number: h[1] ? Number(h[1]) : null, title: h[2].trim(), body: "" };
    } else if (cur) cur.body += line + "\n";
  }
  if (cur) out.push(cur);
  return out;
}

function subs(body: string): { title: string; body: string }[] {
  const out: { title: string; body: string }[] = [];
  let cur: { title: string; body: string } | null = null;
  for (const line of body.split("\n")) {
    const h = /^#{2,4}\s+(.+?)\s*$/.exec(line);
    if (h) {
      if (cur) out.push(cur);
      cur = { title: h[1].replace(/\*+/g, "").trim(), body: "" };
    } else if (cur) cur.body += line + "\n";
  }
  if (cur) out.push(cur);
  return out;
}

const titleCase = (s: string) =>
  s.toLowerCase().replace(/(^|[\s(/-])([a-z])/g, (_, a, b) => a + b.toUpperCase());

const paras = (s: string) =>
  s.split(/\n\s*\n/).map((p) => p.trim()).filter((p) => p && !/^[-—]{3,}$/.test(p));

function field(body: string, key: string): string | null {
  const m = new RegExp(`^(?:${key})\\s*:\\s*(.+)$`, "im").exec(body);
  return m ? m[1].trim() : null;
}

/** Three-letter codes in the arrival text that are airports, not permits ("ILP") or currencies. */
const NOT_AIRPORTS = new Set(["INR", "ILP", "RAP", "PAP", "TBC", "LTC", "USD", "GST", "ATM", "PNR", "NOC", "SIC", "AMS", "NHM"]);
const AIRPORT_CODE = { test: (c: string) => !NOT_AIRPORTS.has(c) };

const upperId = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_|_$/g, "");

// ---------------------------------------------------------------------------
// Parsing a narrative file
// ---------------------------------------------------------------------------
type Attr = { id: string; tier: string; name: string; note: string };
type DriveCluster = { name: string; attractions: string[]; time: string; effort: string; rule: string };
type Drive = {
  header: string;
  arrival: Sec | null;
  transfer: Sec | null;
  attractions: Attr[];
  attractionsRaw: string;
  food: Sec | null;
  shopping: Sec | null;
  nightlife: Sec | null;
  clusters: DriveCluster[];
  patterns: Sec | null;
  honeymoon: Sec | null;
  family: Sec | null;
  luxury: Sec | null;
  insights: Sec | null;
  rules: Sec | null;
  role: string;
  base: string;
  season: string;
  gateway: string;
  iata: string[];
};

function byTitle(secs: Sec[], re: RegExp): Sec | null {
  return secs.find((s) => re.test(s.title)) ?? null;
}

export function parseDrive(raw: string): Drive {
  const text = clean(raw);
  const secs = splitTop(text);
  const header = (/^#\s+(.+)$/m.exec(text)?.[1] ?? "").trim();

  const arrival = byTitle(secs, /^ARRIVAL/i);
  const transfer = byTitle(secs, /AIRPORT TRANSFER|ARRIVAL TRANSFER/i);
  const attrSec = byTitle(secs, /MAJOR ATTRACTIONS/i);

  const attractions: Attr[] = [];
  for (const line of (attrSec?.body ?? "").split("\n")) {
    const t = line.trim();
    if (!t.startsWith("|") || /^\|[\s:|-]+\|?$/.test(t)) continue;
    const cells = t.replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());
    if (cells.length < 3 || /^(attraction\s+)?id$|^code$/i.test(cells[0]) || /^attraction$/i.test(cells[1])) continue;
    const m = /_A?_?([A-Z])_?\d+$/.exec(cells[0]) ?? /_([A-Z])_\d+$/.exec(cells[0]);
    attractions.push({ id: cells[0], tier: m?.[1] ?? "A", name: cells[1], note: cells[2] });
  }

  // Clusters: "## Cluster N: Name" blocks of labelled lines.
  const clusters: DriveCluster[] = [];
  const clusterSec = byTitle(secs, /GEOGRAPHICAL CLUSTERS/i);
  for (const s of subs(clusterSec?.body ?? "")) {
    const name = s.title.replace(/^cluster\s*\d+\s*[:—–-]\s*/i, "").trim();
    const attrLine = field(s.body, "Attractions(?:\\s*/\\s*(?:experiences|logistics))?");
    if (!name || !attrLine) continue;
    const logistics = /^Attractions\s*\/\s*logistics/im.test(s.body);
    // Names can contain commas ("Fort, Palace and Museum"), so match the known attraction names first.
    const known = attractions.map((a) => a.name).sort((a, b) => b.length - a.length);
    let rest = attrLine.replace(/\.$/, "");
    const found: string[] = [];
    for (const k of known) {
      const i = rest.toLowerCase().indexOf(k.toLowerCase());
      if (i >= 0) {
        found.push(k);
        rest = rest.slice(0, i) + "\u0000" + rest.slice(i + k.length);
      }
    }
    const extras = rest.split(/\u0000|,\s*(?:and\s+)?|\s+and\s+/).map((x) => x.replace(/^and\s+/i, "").trim()).filter((x) => x.length > 2);
    // "Attractions / logistics" lines describe what the block is for, not named sights: use the block itself.
    const order = logistics && !found.length ? [name] : [...found, ...extras];
    clusters.push({
      name,
      attractions: [...new Set(order)],
      time: field(s.body, "Suggested (?:time|allocation)|Recommended duration|Duration") ?? "",
      effort: field(s.body, "Walking\\s*/\\s*effort|Walking intensity|Walking|Effort\\s*/\\s*access|Effort") ?? "",
      rule: field(s.body, "Planning rule|Rule") ?? "",
    });
  }

  const arrBody = arrival?.body ?? "";
  const arrSubs = subs(arrBody);
  const pick = (re: RegExp) => paras(arrSubs.find((s) => re.test(s.title))?.body ?? "").join(" ");
  const role = pick(/^(role|gateway and destination role)/i);
  const base = pick(/^(recommended base|overnight base|base)/i) || (/Recommended stay logic:\s*(.+)/i.exec(arrBody)?.[1] ?? "");
  const season = pick(/^season/i);
  const gateway = pick(/^gateway$/i) || (/Primary flight gateway:\s*(.+)/i.exec(arrBody)?.[1] ?? "");
  const iata = [...new Set([...arrBody.matchAll(/\(([A-Z]{3})\)/g)].map((m) => m[1]))].filter((c) => AIRPORT_CODE.test(c));

  return {
    header,
    arrival,
    transfer,
    attractions,
    attractionsRaw: attrSec?.body ?? "",
    food: byTitle(secs, /^FOOD/i),
    shopping: byTitle(secs, /^SHOPPING/i),
    nightlife: byTitle(secs, /^NIGHTLIFE/i),
    clusters,
    patterns: byTitle(secs, /SAMPLE ITINERARY PATTERNS/i),
    honeymoon: byTitle(secs, /HONEYMOON ITINERARY/i),
    family: byTitle(secs, /FAMILY ITINERARY/i),
    luxury: byTitle(secs, /LUXURY ITINERARY/i),
    insights: byTitle(secs, /TRAVEL AGENT INSIGHTS/i),
    rules: byTitle(secs, /DECISION RULES/i),
    role,
    base,
    season,
    gateway,
    iata,
  };
}

// ---------------------------------------------------------------------------
// Derived values (new places only)
// ---------------------------------------------------------------------------
type Features = Record<string, number>;

const KEYWORDS: Record<string, RegExp> = {
  nature: /\b(lake|falls?|waterfall|park|sanctuary|hill|valley|peak|forest|river|view(point)?|island|mountain|garden|wetland|reserve|jungle|cave|gorge|pass|trail|lagoon|reef|canyon)\b/gi,
  culture: /\b(temple|monastery|museum|market|bazaar|bazar|church|cathedral|mosque|festival|village|heritage|craft|handloom|tribal|shrine|gurdwara|math|ashram|cultural)\b/gi,
  history: /\b(fort|palace|memorial|tomb|ruins?|war|colonial|independence|cemetery|historic|ancient|dynasty|battle)\b/gi,
  adventure: /\b(trek|trekking|rafting|paraglid\w*|dive|diving|snorkel\w*|scuba|zip-?line|camp(ing)?|safari|kayak\w*|climb\w*|expedition|bike|biking|rapids|cave)\b/gi,
  beach: /\b(beach|sea|coral|lagoon|island|snorkel\w*|scuba|reef|backwater)\b/gi,
  wildlife: /\b(wildlife|national park|sanctuary|tiger|elephant|birds?|birding|sangai|rhino|deer|dolphin|turtle|safari|mangrove)\b/gi,
  religious: /\b(temple|monastery|church|mosque|gurdwara|shrine|pilgrim\w*|ashram|math|dargah|cathedral)\b/gi,
  shopping: /\b(market|bazaar|bazar|emporium|handloom|handicraft|shopping|craft)\b/gi,
  luxury: /\b(resort|luxury|heritage hotel|premium|five-star|boutique|spa)\b/gi,
  remote: /\b(remote|permit|inner line|restricted|protected area|border|no atm|limited (network|connectivity|lodging)|security|conditional|ferry|boat only|helicopter|landslide|verify|unverified)\b/gi,
  altitude: /\b(altitude|acclimati[sz]\w*|high pass|mountain sickness|oxygen|snow|3,?\d{3}\s*m|4,?\d{3}\s*m|5,?\d{3}\s*m|ams)\b/gi,
  hard: /\b(trek|steep|steps|strenuous|climb\w*|demanding|rough road|difficult|boat only)\b/gi,
  family: /\b(zoo|garden|park|museum|lake|boating|aquarium|toy train|amusement|children|kids)\b/gi,
  city: /\b(city|capital|metro|mall|satellite|corridor|airport)\b/gi,
  scenic: /\b(sunset|sunrise|view(point)?|lake|beach|valley|peak|falls?|hill|mist|boat)\b/gi,
};

function features(text: string): Features {
  const f: Features = {};
  for (const [k, re] of Object.entries(KEYWORDS)) f[k] = (text.match(re) ?? []).length;
  return f;
}

const clamp = (n: number, lo = 10, hi = 95) => Math.max(lo, Math.min(hi, Math.round(n)));
const cap = (n: number, hi: number) => Math.min(n, hi);

type StateProfile = { climate: keyof typeof CLIMATES; hills: boolean; islands: boolean };
const CLIMATES = {
  // Jan..Dec overall scores
  ne: [84, 86, 84, 76, 66, 50, 44, 46, 58, 82, 90, 88],
  islands: [88, 90, 88, 78, 58, 46, 44, 46, 52, 68, 84, 90],
  plains: [84, 86, 76, 56, 42, 40, 52, 56, 62, 78, 90, 90],
  hills: [55, 62, 80, 90, 88, 72, 60, 60, 78, 90, 84, 62],
  high: [20, 25, 35, 60, 86, 92, 92, 90, 84, 60, 28, 20],
  west: [82, 84, 78, 62, 52, 48, 60, 62, 66, 78, 88, 88],
  south: [88, 90, 84, 72, 64, 60, 62, 62, 68, 76, 84, 88],
} as const;

const STATE_CLIMATE: Record<string, keyof typeof CLIMATES> = {
  Nagaland: "ne", Manipur: "ne", Mizoram: "ne", "Arunachal Pradesh": "ne", Meghalaya: "ne", Assam: "ne", Sikkim: "ne",
  Lakshadweep: "islands", "Andaman & Nicobar Islands": "islands",
  Ladakh: "high", Uttarakhand: "hills", "Himachal Pradesh": "hills", Kashmir: "hills",
  Maharashtra: "west", Gujarat: "west", Goa: "south", Karnataka: "south", Kerala: "south", "Tamil Nadu": "south",
  "Andhra Pradesh": "plains", Telangana: "plains", Odisha: "plains", "West Bengal (Paschimbanga)": "plains",
  "Madhya Pradesh": "plains", Chhattisgarh: "plains", Rajasthan: "plains", Punjab: "plains", "Uttar Pradesh": "plains",
  Jharkhand: "plains",
};

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const MON_IDX: Record<string, number> = Object.fromEntries(MONTHS.map((m, i) => [m.toLowerCase(), i]));
for (const [k, i] of Object.entries({ jan: 0, feb: 1, mar: 2, apr: 3, jun: 5, jul: 6, aug: 7, sep: 8, sept: 8, oct: 9, nov: 10, dec: 11 })) MON_IDX[k] = i;

function monthRange(a: string, b: string): number[] {
  const x = MON_IDX[a.toLowerCase()], y = MON_IDX[b.toLowerCase()];
  if (x == null || y == null) return [];
  const out: number[] = [];
  for (let i = x; ; i = (i + 1) % 12) {
    out.push(i);
    if (i === y) break;
    if (out.length > 12) break;
  }
  return out;
}

/** Month-by-month overall score: the regional profile, overlaid with any window the season note states. */
function monthlyOverall(state: string, season: string, text: string, altitudeHeavy: boolean): number[] {
  let key: keyof typeof CLIMATES = STATE_CLIMATE[state] ?? "plains";
  if (state === "Ladakh" && !altitudeHeavy) key = "hills";
  const base: number[] = [...CLIMATES[key]];
  const MN = "(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)";
  const re = new RegExp(`([^.]*?)${MN}\\s+(?:to|through|-|–)\\s+(?:mid-?\\s*)?${MN}([^.]*)`, "gi");
  for (const m of season.matchAll(re)) {
    const months = monthRange(m[2], m[3]);
    const ctx = `${m[1]} ${m[4]}`.toLowerCase();
    if (/window|best|ideal|comfortable|usual|good|pleasant|peak|suits?|calm|clear/.test(ctx) && !/avoid|wet|rain|closed/.test(ctx)) {
      for (const i of months) base[i] = Math.max(base[i], 80);
    } else if (/monsoon|wet|heavy rain|landslide|avoid|closed|snow|cold|hot|cyclone/.test(ctx) || /monsoon|wet|rain/.test(m[1].toLowerCase())) {
      for (const i of months) base[i] = Math.min(base[i], 52);
    }
  }
  return base;
}

function recommendationFor(overall: number, state: string, i: number): string {
  if (overall >= 82) return "Best window: settled, clear conditions; book early for festivals and school holidays.";
  if (overall >= 68) return "Good: comfortable overall, with some chance of showers, heat or haze.";
  if (overall >= 52) return "Shoulder: workable, but weather can disrupt outings; keep a buffer day.";
  const monsoon = i >= 5 && i <= 8;
  return monsoon
    ? `Poor: monsoon rain, landslide and road-closure risk across ${state}; only for travellers who accept delays.`
    : "Poor: extreme heat or cold, or seasonal closures; confirm roads and services before selling.";
}

// ---------------------------------------------------------------------------
// Emitting the structured template
// ---------------------------------------------------------------------------
function gradeNote(score: number, label: string, name: string): string {
  const t = score >= 80 ? "Strong" : score >= 65 ? "Good" : score >= 50 ? "Fair" : "Limited";
  return `${t} fit for ${label} in ${name} (derived).`;
}

type Derived = {
  suit: [string, number][];
  types: string[];
  best: string[];
  notIdeal: string[];
  primary: string[];
  secondary: string[];
  min: number;
  ideal: number;
  max: number;
  overall: number[];
};

const DURATION_NORMAL: [RegExp, string][] = [
  [/half\s*(day)?\s*(to|-|–)\s*(full|1)\s*day|half to full/i, "Half day to full day"],
  [/evening/i, "Evening, 3 hours"],
  [/(\d+)\s*(?:to|-|–)\s*(\d+)\s*hours?/i, ""],
  [/(\d+)\s*hours?/i, ""],
  [/half\s*day/i, "Half day"],
  [/full day|1 day|one day|1 full day|1 long day|dedicated|separate|extra day|whole day|two days|2 days|1[–-]2 days|2\+ days|3[–-]4 days|3 days|night|trip|island/i, "Full day"],
];

function normaliseTime(t: string): string | null {
  const s = t.trim().replace(/\.$/, "");
  if (!s) return "Half day";
  if (/transfer day|end of tour|festival week/i.test(s)) return null;
  for (const [re, out] of DURATION_NORMAL) {
    const m = re.exec(s);
    if (m) return out === "" ? s : out;
  }
  return "Half day";
}

function walkingFrom(effort: string, text: string): string {
  const t = `${effort} ${text}`.toLowerCase();
  if (/medium[\s-]*high|moderate to (steep|hard|strenuous)/.test(t)) return "MEDIUM_HIGH";
  if (/trek|steep|strenuous|demanding|high[- ]altitude|long drive|rough|difficult|hard/.test(t)) return "HIGH";
  if (/moderate|medium|some walking|uneven|steps/.test(t)) return "MEDIUM";
  if (/easy|short|level|gentle|boat|drive-?up|minimal/.test(t)) return /moderate|some/.test(t) ? "LOW_MEDIUM" : "LOW";
  return "LOW_MEDIUM";
}

function derive(d: Drive, state: string, name: string): Derived {
  const attrText = d.attractions.map((a) => `${a.name} ${a.note}`).join(" ");
  const all = `${attrText} ${d.role} ${d.base}`;
  const f = features(all);
  const rem = features(`${d.arrival?.body ?? ""} ${d.nightlife?.body ?? ""}`);
  const core = d.attractions.filter((a) => a.tier === "A").length || d.attractions.length;
  const remote = f.remote + rem.remote > 6 || /island|pass|lake$/i.test(name) ? 1 : 0;
  const altitude = Number(f.altitude + rem.altitude >= 4 || state === "Ladakh");
  const metro = f.city >= 3 || /thane|navi|pimpri|howrah|bongaon|bangaon|krishnanagar|chandannagore|berhampur|baharampore|jalgaon|aizawl|imphal|dimapur|kohima/i.test(name);
  const islandy = state === "Lakshadweep" || state === "Andaman & Nicobar Islands";
  const hardFlag = Math.min(f.hard, 4);
  const nightlifeWords = (d.nightlife?.body ?? "").toLowerCase();
  const quiet = /quiet|no nightlife|do not promise|early|limited|not a nightlife/.test(nightlifeWords);

  const nature = clamp(48 + cap(f.nature, 8) * 5 + (islandy ? 12 : 0));
  const culture = clamp(42 + cap(f.culture, 8) * 5 + cap(f.religious, 4) * 2);
  const history = clamp(32 + cap(f.history, 6) * 8);
  const adventure = clamp(38 + cap(f.adventure, 6) * 8 + altitude * 10 + (islandy ? 12 : 0));
  const beach = islandy ? 85 : cap(f.beach, 4) * 6;
  const relaxation = clamp(46 + beach * 0.3 + cap(f.scenic, 6) * 3 - cap(f.adventure, 4) * 2 + (metro ? -8 : 6));
  const photography = clamp(52 + cap(f.nature, 8) * 4 + cap(f.culture, 4) * 2 + altitude * 6);
  const romantic = clamp(36 + cap(f.scenic, 8) * 4 + (islandy ? 18 : 0) - (metro ? 10 : 0));
  const honeymoon = clamp(romantic - 2 + (islandy ? 4 : 0));
  const family = clamp(52 + cap(f.family, 6) * 4 - remote * 8 - hardFlag * 3 - altitude * 6);
  const young = clamp(family - 10 - hardFlag * 3 - altitude * 8 - (islandy ? 6 : 0));
  const luxury = clamp(30 + cap(f.luxury, 4) * 8 + (metro ? 8 : 0) + (islandy ? 8 : 0));
  const budget = clamp(70 - (islandy ? 12 : 0) - (luxury > 55 ? 8 : 0));
  const food = clamp(52 + (metro ? 8 : 0));
  const shopping = clamp(34 + cap(f.shopping, 6) * 6 + (metro ? 10 : 0));
  const nightlife = clamp(quiet ? 18 : 28 + (metro ? 8 : 0));
  const solo = clamp(58 - remote * 6 + (metro ? 4 : 0));
  const senior = clamp(66 - hardFlag * 6 - remote * 8 - altitude * 14);
  const first = clamp(50 + cap(core, 6) * 4 - remote * 4);
  const repeat = clamp(48 + cap(f.adventure, 4) * 2);
  const access = clamp(56 - hardFlag * 6 - remote * 10 - altitude * 12);

  const suit: [string, number][] = [
    ["Family", family], ["Family with young children", young], ["Honeymoon", honeymoon], ["Romantic", romantic],
    ["Luxury", luxury], ["Budget", budget], ["Adventure", adventure], ["Culture", culture], ["History", history],
    ["Food", food], ["Shopping", shopping], ["Nightlife", nightlife], ["Relaxation", relaxation], ["Nature", nature],
    ["Photography", photography], ["Solo travel", solo], ["Senior travelers", senior], ["First-time travelers", first],
    ["Repeat travelers", repeat], ["Accessibility", access],
  ];

  const types: string[] = [];
  if (nature >= 65) types.push("NATURE_DESTINATION");
  if (/lake|wetland/i.test(all) && f.nature >= 2) types.push("LAKE_DESTINATION");
  if (/falls?|waterfall/i.test(all)) types.push("WATERFALL_DESTINATION");
  if (state !== "Ladakh" && altitude === 0 && (/hill station|hill town|hill resort|ridge town/i.test(all) || /\bhills?\b|hill$/i.test(name))) types.push("HILL_STATION");
  if (altitude) types.push("MOUNTAIN_DESTINATION");
  if (culture >= 62 || f.religious >= 3) types.push("CULTURAL_DESTINATION");
  if (history >= 55) types.push("HERITAGE_DESTINATION");
  if (f.religious >= 4) types.push("PILGRIMAGE_DESTINATION");
  if (adventure >= 62) types.push("ADVENTURE_DESTINATION");
  if (islandy) types.push("ISLAND_DESTINATION", "BEACH_DESTINATION");
  else if (f.beach >= 4 && /beach|coast|sea/i.test(all)) types.push("BEACH_DESTINATION");
  if (f.wildlife >= 3) types.push("WILDLIFE_DESTINATION");
  if (metro) types.push("CITY_DESTINATION");
  if (!types.length) types.push("CULTURAL_DESTINATION");

  const best: string[] = [];
  if (nature >= 65) best.push("NATURE_LOVERS");
  if (culture >= 62) best.push("CULTURE_SEEKERS");
  if (adventure >= 62) best.push("ADVENTURE_TRAVELLERS");
  if (islandy) best.push("BEACH_AND_WATER_ACTIVITIES");
  if (f.wildlife >= 3) best.push("WILDLIFE_AND_BIRDING");
  if (photography >= 70) best.push("PHOTOGRAPHY");
  for (const a of d.attractions.filter((a) => a.tier === "A").slice(0, 3)) best.push(upperId(a.name).slice(0, 48));
  if (metro) best.push("SHORT_STAY_NEAR_A_GATEWAY_CITY");

  const notIdeal: string[] = [];
  if (nightlife < 30) notIdeal.push("NIGHTLIFE");
  if (luxury < 45) notIdeal.push("LUXURY_TRAVEL");
  if (shopping < 40) notIdeal.push("SHOPPING_TRIPS");
  if (hardFlag >= 2 || altitude || remote) notIdeal.push("YOUNG_CHILDREN_FOR_LONG_DRIVES_AND_TREKS");
  if (hardFlag >= 2 || altitude || remote) notIdeal.push("TRAVELLERS_WITH_LIMITED_MOBILITY");
  if (altitude) notIdeal.push("SENIOR_TRAVELLERS_WITHOUT_ACCLIMATISATION");

  const primary: string[] = [];
  const secondary: string[] = [];
  const rank: [string, number][] = [
    ["NATURE", nature], ["CULTURE", culture], ["ADVENTURE", adventure], ["RELAXATION", relaxation],
    ["HONEYMOON", honeymoon], ["FAMILY", family], ["HISTORY", history],
  ];
  if (islandy) rank.push(["BEACH", 88]);
  if (f.wildlife >= 3) rank.push(["WILDLIFE", 70]);
  if (f.religious >= 4) rank.push(["PILGRIMAGE", 68]);
  rank.sort((a, b) => b[1] - a[1]);
  for (const [i, [k]] of rank.slice(0, 5).entries()) (i < 2 ? primary : secondary).push(k);
  secondary.push("PHOTOGRAPHY");

  // Nights from the day-planning hours: roughly a full day of outings per night, one night on top for arrival.
  const usable = d.clusters.filter((c) => c.attractions.length && normaliseTime(c.time));
  const hours = usable.reduce((s, c) => s + hoursOf(normaliseTime(c.time)!), 0) || core * 2.5;
  const ideal = Math.max(1, Math.min(4, Math.ceil(hours / 8)));
  const min = altitude ? Math.min(2, ideal) : 1;
  // The planner fills (max nights - 1) days of ~6 hours each, so never allow more nights than the clusters can fill.
  const max = Math.max(ideal, Math.min(6, ideal + 1 + (hours > 24 ? 1 : 0), Math.floor(hours / 6) + 1));

  const overall = monthlyOverall(state, d.season, all, altitude > 0);
  return { suit, types, best, notIdeal, primary, secondary, min, ideal, max, overall };
}

function hoursOf(t: string): number {
  const range = /(\d+)\s*(?:to|-|–)\s*(\d+)\s*hours?/i.exec(t);
  if (range) return (Number(range[1]) + Number(range[2])) / 2;
  const h = /(\d+(?:\.\d+)?)\s*hours?/i.exec(t);
  if (h) return Number(h[1]);
  if (/half day to full/i.test(t)) return 6;
  if (/full\s*day/i.test(t)) return 8;
  if (/half\s*day/i.test(t)) return 4;
  return 4;
}

function purposeBullets(d: Drive): Record<string, string[]> {
  const tests: Record<string, RegExp> = {
    Family: /park|garden|museum|lake|zoo|boat|beach|falls?|cave|village|museum|ropeway|toy/i,
    Honeymoon: /sunset|sunrise|view|lake|beach|valley|resort|boat|falls?|ridge|island|hill/i,
    Culture: /temple|monastery|museum|market|church|mosque|festival|village|heritage|craft|handloom|shrine|tribal|cultural|memorial/i,
    Adventure: /trek|raft|paraglid|dive|snorkel|scuba|zip|camp|safari|kayak|climb|cave|boat|pass|peak|bike/i,
    Budget: /market|bazaar|bazar|local|park|walk|viewpoint|falls?|lake|village/i,
    Luxury: /resort|spa|heritage|premium|private|sunset|island/i,
  };
  const out: Record<string, string[]> = {};
  for (const [purpose, re] of Object.entries(tests)) {
    const hits = d.attractions.filter((a) => re.test(`${a.name} ${a.note}`)).slice(0, purpose === "Luxury" ? 3 : 4);
    out[purpose] = hits.map((a) => `${a.name} — ${a.note.replace(/\.$/, "").slice(0, 110)}`);
  }
  return out;
}

/** Narrative paragraphs -> a compact front-matter-safe sentence pair (no pipes, no heading markers). */
function oneLine(s: string, max = 520): string {
  const t = s.replace(/\s+/g, " ").replace(/[|#*]/g, "").trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max);
  const stop = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("; "));
  return (stop > 60 ? cut.slice(0, stop + 1) : cut.replace(/\s+\S*$/, "")).trim();
}

function section(n: number, title: string, body: string): string {
  return `# ${n}. ${title}\n\n${body.trim()}\n\n---\n\n`;
}

// ---------------------------------------------------------------------------
// Decision rules
// ---------------------------------------------------------------------------
// The narrative writes rules as `IF DURATION = THREE_DAYS` / `THEN ...` / `Reason: ...`. The engine
// (packages/core/atlas/engine/rules.ts) only evaluates the machine form: `IF:` + a backticked
// `variable operator value` line, `THEN:`, `Reason:`. Rules whose condition maps cleanly onto something the
// planner knows (stay length, traveller type, stated interest, travel month, weather) are rewritten; every
// other rule (source, flight, permit, site closed, ...) stays as prose, ahead of the machine rules, because
// the engine cannot answer it.

const RULE_MONTHS = ["JANUARY", "FEBRUARY", "MARCH", "APRIL", "MAY", "JUNE", "JULY", "AUGUST", "SEPTEMBER", "OCTOBER", "NOVEMBER", "DECEMBER"];
const TRAVELLER_VALUES: Record<string, string> = {
  HONEYMOON: "HONEYMOON",
  FAMILY: "FAMILY",
  LUXURY: "LUXURY",
  BUDGET: "BUDGET",
  FIRST_TIME_VISITOR: "FIRST_TIME_VISITOR",
  FRIENDS: "FRIENDS",
  SOLO: "SOLO",
  SENIOR_OR_LIMITED_MOBILITY: "SENIOR OR LIMITED_MOBILITY",
  SENIOR_OR_NONWALKER: "SENIOR OR NONWALKER",
};

/** Machine-form condition lines for one `IF KEY = VALUE`, or null when the engine cannot evaluate it. */
export function machineConditions(key: string, rawValue: string): string[] | null {
  const k = key.toUpperCase().replace(/[^A-Z_]/g, "");
  const v = rawValue.trim().toUpperCase().replace(/[^A-Z_]/g, "");
  if (k === "DURATION") {
    if (v === "ONE_LOCAL_DAY") return ["trip_length <= 1 nights"];
    if (v === "THREE_DAYS" || v === "THREE_DESTINATION_DAYS") return ["trip_length == 2 nights"];
    if (v === "SIX_DAYS_FIVE_NIGHTS") return ["trip_length >= 5 nights"];
    return null;
  }
  if (k === "TRAVELLER" || k === "TRAVELLER_TYPE" || k === "TRAVELLERTYPE" || k === "TRIPTYPE") {
    const mapped = TRAVELLER_VALUES[v];
    return mapped ? [`traveler_type == ${mapped}`] : null;
  }
  if (k === "INTEREST") {
    if (v === "FOOD_OR_SHOPPING") return ["traveler_interest == FOOD OR SHOPPING"];
    if (v === "NIGHTLIFE") return ["traveler_interest == NIGHTLIFE"];
    return null;
  }
  if (k === "MONTH") {
    const m = /^([A-Z]+)_TO_([A-Z]+)$/.exec(v);
    const a = m ? RULE_MONTHS.indexOf(m[1]) + 1 : 0;
    const b = m ? RULE_MONTHS.indexOf(m[2]) + 1 : 0;
    if (!a || !b) return null;
    // A range that wraps the year (NOVEMBER_TO_FEBRUARY) is an OR of two bounds, otherwise an AND.
    return a <= b ? [`travel_month >= ${a}`, `AND:travel_month <= ${b}`] : [`travel_month >= ${a}`, `OR:travel_month <= ${b}`];
  }
  if (k === "WEATHER") {
    return /RAIN|SNOW|HEAT|FOG|STORM|CYCLONE|COLD|WIND/.test(v) ? [`weather == ${v}`] : null;
  }
  return null;
}

/** Rewrites a narrative decision-rules section into the machine form the engine parses. */
export function convertRules(body: string): string {
  const text = body.replace(/\r/g, "");
  const blocks = text.split(/^##\s+Rule\b[^\n]*\n/im);
  const intro = blocks.shift()?.trim() ?? "";
  const prose: string[] = [];
  const machine: string[] = [];
  for (const blk of blocks) {
    const m = /^\s*IF\s+([A-Za-z_]+)\s*=\s*([^\n]+)\n+\s*THEN\s+([\s\S]*?)(?:\n\s*Reason:\s*([\s\S]*?))?\s*$/i.exec(blk);
    const conds = m ? machineConditions(m[1], m[2]) : null;
    if (!m || !conds) {
      if (blk.trim()) prose.push(`## Rule (guidance, not machine-evaluated)\n${blk.trim()}`);
      continue;
    }
    const lines = conds.map((c, i) => (i === 0 ? `\`${c}\`` : `\n${c.replace(/^(AND|OR):/, "$1:\n\`")}\``));
    const action = m[3].replace(/\s*\n\s*/g, " ").trim();
    const reason = (m[4] ?? "").replace(/\s*\n\s*/g, " ").trim();
    machine.push(`IF:\n${lines.join("\n")}\n\nTHEN:\n${action}\n${reason ? `\nReason:\n${reason}\n` : ""}`);
  }
  return [intro, prose.join("\n\n"), machine.join("\n---\n\n")].filter(Boolean).join("\n\n").trim();
}

function subBlock(sec: Sec | null): string {
  if (!sec) return "";
  return clean(sec.body).replace(/^#{3,4}\s/gm, "## ").trim();
}

/** The honeymoon/family/luxury 6D5N sections become 29/30/31. */
function itinerary(sec: Sec | null, n: number, fallback: string): string {
  if (!sec) return "";
  return section(n, sec.title.replace(/^\d+\.\s*/, "").toUpperCase() || fallback, subBlock(sec));
}

function newFile(d: Drive, name: string, state: string, stateLabel: string, dv: Derived, verifyNote: string): string {
  const code = `${upperId(name)}_${d.iata[0] ?? GATEWAY_BY_STATE[state] ?? "NA"}`;
  const attrs = d.attractions;
  const core = attrs.filter((a) => a.tier === "A");
  const prefix = upperId(name);

  const gate = d.arrival ? clean(d.arrival.body) : "";
  let arrival = gate
    .replace(/\(([A-Z]{3})\)/g, (m, c) => (AIRPORT_CODE.test(c) ? `(IATA: ${c})` : m))
    .replace(/^#{2,4}\s+(.+)$/gm, "$1:")
    .trim();
  const gatewayCode = d.iata[0] ?? GATEWAY_BY_STATE[state];
  if (!/\(IATA: [A-Z]{3}\)/.test(arrival) && gatewayCode) arrival = `Gateway airport (IATA: ${gatewayCode})\n\n${arrival}`;
  const arrivalSection = `Primary airport:\n\n${arrival}`;

  const summarySrc = d.role || `${name} is a ${state} stop`;
  const topNames = core.slice(0, 4).map((a) => a.name.replace(/\s*\(.*?\)/g, "")).join(", ");
  const shortDescription = oneLine(`${summarySrc}${topNames && !summarySrc.includes(core[0]?.name ?? "\u0000") ? ` Main stops: ${topNames}.` : ""}`, 420);
  const agentSummary = oneLine(
    `${d.base || `Plan ${name} as part of a wider ${state} routing.`} ${d.season ? d.season.replace(/\(verify[^)]*\)/gi, "") : ""}`,
    620,
  );

  const rows = dv.suit
    .map(([cat, s]) => `| ${cat} | ${s} | ${gradeNote(s, cat.toLowerCase(), name)} |`)
    .join("\n");
  const monthRows = dv.overall
    .map((o, i) => {
      const weather = clamp(o + (i % 2 ? -2 : 2), 10, 95);
      const crowd = clamp(100 - (o - 40) * 0.6, 35, 90);
      const price = clamp(100 - (o - 40) * 0.55, 35, 90);
      return `| ${MONTHS[i]} | ${weather} | ${crowd} | ${price} | ${o} | ${recommendationFor(o, state, i)} |`;
    })
    .join("\n");

  const baseTown = /use ([A-Z][A-Za-z' -]{2,30}?) (?:as|for)/.exec(d.base)?.[1];
  const areaName = baseTown && normalise(baseTown) !== normalise(name) ? `${baseTown} (recommended base)` : `${name} town centre`;

  const codes = attrs.map((a) => `${prefix}_A_${upperId(a.name)}`).join("\n\n");
  const p1 = core.slice(0, 2).map((a) => `* ${a.name}`).join("\n");
  const p2 = core.slice(2, 5).map((a) => `* ${a.name}`).join("\n");
  const p3 = [...core.slice(5), ...attrs.filter((a) => a.tier !== "A")].map((a) => `* ${a.name}`).join("\n");

  const pb = purposeBullets(d);
  const purposes = Object.entries(pb)
    .filter(([, v]) => v.length)
    .map(([k, v]) => `## ${k}\n\n${v.map((x) => `* ${x}`).join("\n")}`)
    .join("\n\n");

  let n = 0;
  const clusters = d.clusters
    .map((c) => {
      const time = normaliseTime(c.time);
      if (!time || !c.attractions.length) return "";
      n++;
      const walk = walkingFrom(c.effort, c.attractions.join(" "));
      const name2 = titleCase(c.name).replace(/\b(And|Of|The|To|In|At|On|For)\b/g, (w) => w.toLowerCase()).replace(/^./, (x) => x.toUpperCase());
      return (
        `## CLUSTER ${n} — ${name2.toUpperCase()}\n\ntype:\n\n${time.toUpperCase()}\n\nattractions:\n\n` +
        `${c.attractions.map((a) => `* ${a}`).join("\n")}\n\nrecommended_duration:\n\n${time}\n\nwalking_intensity:\n\n${walk}\n\n` +
        `${[c.effort && `Effort: ${c.effort}`, c.rule && `Rule: ${c.rule}`].filter(Boolean).join(" ")}\n\n---\n\n`
      );
    })
    .join("");
  // A place whose narrative has no usable cluster: group its attractions by three.
  const fallbackClusters = () => {
    let out = "";
    const list = attrs.map((a) => a.name);
    for (let i = 0; i < list.length; i += 3) {
      const grp = list.slice(i, i + 3);
      out += `## CLUSTER ${i / 3 + 1} — ${grp[0].toUpperCase()}\n\ntype:\n\nHALF DAY\n\nattractions:\n\n${grp.map((a) => `* ${a}`).join("\n")}\n\nrecommended_duration:\n\nHalf day\n\nwalking_intensity:\n\nLOW_MEDIUM\n\n---\n\n`;
    }
    return out;
  };

  const dq = [
    "This file was converted from the agency's narrative destination file (Nov 2026 batch).",
    "- CARRIED OVER as written (source tags removed): arrival, airport transfers, major attractions, clusters, food, shopping, nightlife, itineraries, agent insights and decision rules.",
    "- DERIVED by the importer, not stated by the agency: suitability scores (section 2), best-for / not-ideal-for / purposes (3-5), nights (6), monthly scores (8: regional climate pattern overlaid with the season note), areas (14), destination type, and the activities-by-purpose list (17).",
    "- NOT PROVIDED: cluster prices. Outings are quoted at the country's typical paid attraction and marked estimated until the agency supplies rates.",
    verifyNote,
  ]
    .filter(Boolean)
    .join("\n");

  return (
    `# DESTINATION KNOWLEDGE FILE\n\n# ${name.toUpperCase()}, INDIA - ${stateLabel.toUpperCase()}\n\n` +
    `destination_id: ${code}\ndestination_name: ${name}\ncountry: India\nstate: ${stateLabel}\ncontinent: Asia\nregion: South Asia\n\n` +
    `destination_type:\n${dv.types.map((t) => `* ${t}`).join("\n")}\n\ncurrency: Indian Rupee (INR)\n\ntimezone: Indian Standard Time (IST)\n\n---\n\n` +
    section(1, "DESTINATION SUMMARY", `short_description:\n\n${shortDescription}\n\ntravel_agent_summary:\n\n${agentSummary}`) +
    section(2, "DESTINATION SUITABILITY", `| Category | Score | Notes |\n| --- | ---: | --- |\n${rows}`) +
    section(3, "BEST FOR", dv.best.map((b) => `* ${b}`).join("\n")) +
    section(4, "NOT IDEAL FOR", dv.notIdeal.map((b) => `* ${b}`).join("\n") || "* NONE_SPECIFIC") +
    section(5, "BEST TRIP PURPOSES", `primary_purposes:\n\n${dv.primary.map((x) => `* ${x}`).join("\n")}\n\nsecondary_purposes:\n\n${dv.secondary.map((x) => `* ${x}`).join("\n")}`) +
    section(6, "IDEAL TRIP LENGTH", `minimum_nights:\n\n${dv.min}\n\nideal_nights:\n\n${dv.ideal}\n\nmaximum_recommended_nights_for_first_visit:\n\n${dv.max}`) +
    section(8, "MONTHLY DESTINATION SCORE", `| Month | Weather | Crowd | Price | Overall | Recommendation |\n| --- | ---: | ---: | ---: | ---: | --- |\n${monthRows}`) +
    section(9, "BUDGET POSITIONING", `Overall cost level:\n\n${dv.suit.find(([k]) => k === "Luxury")![1] >= 55 ? "MEDIUM → HIGH" : "LOW → MEDIUM"}`) +
    section(11, "ARRIVAL INFORMATION", arrivalSection) +
    (d.transfer ? section(12, "AIRPORT TRANSFER LOGIC", subBlock(d.transfer)) : "") +
    section(13, "GETTING AROUND", `Primary modes:\n\n* PRIVATE_CARS\n* LOCAL_TAXIS\n${/boat|ferry/i.test(d.arrival?.body ?? "") ? "* BOATS_AND_FERRIES\n" : ""}${/walk|trek/i.test(d.attractionsRaw) ? "* WALKING\n" : ""}`) +
    section(14, "IMPORTANT AREAS", `## ${areaName.toUpperCase()}\n\nbest_for:\n\n${dv.best.slice(0, 3).map((b) => `* ${b}`).join("\n")}\n\nprice_level:\n\nLOW → MEDIUM\n\ntransport_convenience:\n\n60\n\nadvantages:\n\n* ${oneLine(d.base || "Recommended base in the agency's narrative.", 200)}\n\ndisadvantages:\n\n* Check hotel standard and road status before quoting\n\nrecommended_for:\n\n* Couples\n* Families\n* Groups`) +
    section(15, "MAJOR ATTRACTIONS", codes) +
    section(16, "FIRST-TIME VISITOR PRIORITY", `Priority 90–100:\n\n${p1}\n\nPriority 75–89:\n\n${p2 || p1}\n\nOptional based on interests:\n\n${p3 || "* Local market and food walk"}`) +
    section(17, "ACTIVITIES BY PURPOSE", purposes) +
    (d.food ? section(24, "FOOD", subBlock(d.food)) : "") +
    (d.shopping ? section(25, "SHOPPING", subBlock(d.shopping)) : "") +
    (d.nightlife ? section(26, "NIGHTLIFE", subBlock(d.nightlife)) : "") +
    `# 27. GEOGRAPHICAL CLUSTERS\n\n${clusters || fallbackClusters()}` +
    (d.patterns ? section(28, "SAMPLE ITINERARY PATTERNS", subBlock(d.patterns)) : "") +
    itinerary(d.honeymoon, 29, "6 DAYS & 5 NIGHTS HONEYMOON ITINERARY") +
    itinerary(d.family, 30, "6 DAYS & 5 NIGHTS FAMILY ITINERARY") +
    itinerary(d.luxury, 31, "6 DAYS & 5 NIGHTS LUXURY ITINERARY") +
    (d.insights ? section(32, "TRAVEL AGENT INSIGHTS", subBlock(d.insights)) : "") +
    (d.rules ? section(33, "DESTINATION DECISION RULES", convertRules(subBlock(d.rules))) : "") +
    section(36, "DATA QUALITY", dq) +
    (d.attractionsRaw ? section(37, "ATTRACTION NOTES (PLANNING INTERPRETATION)", attrs.map((a) => `* ${a.name}: ${a.note}`).join("\n")) : "") +

    "# END\n"
  );
}

// ---------------------------------------------------------------------------
// Merge into an existing structured file
// ---------------------------------------------------------------------------
const LAYERED: [number, string, (d: Drive) => Sec | null][] = [
  [24, "FOOD", (d) => d.food],
  [25, "SHOPPING", (d) => d.shopping],
  [26, "NIGHTLIFE", (d) => d.nightlife],
  [28, "SAMPLE ITINERARY PATTERNS", (d) => d.patterns],
  [29, "6 DAYS & 5 NIGHTS HONEYMOON ITINERARY", (d) => d.honeymoon],
  [30, "6 DAYS & 5 NIGHTS FAMILY ITINERARY", (d) => d.family],
  [31, "6 DAYS & 5 NIGHTS LUXURY ITINERARY", (d) => d.luxury],
  [32, "TRAVEL AGENT INSIGHTS", (d) => d.insights],
];

function mergeExisting(existing: string, d: Drive, verifyNote: string): string {
  const parts = existing.replace(/\r/g, "").split(/^(?=# (?:\d+\.|END))/m);
  const head = parts[0];
  const secs = parts.slice(1);
  const num = (s: string) => Number(/^# (\d+)\./.exec(s)?.[1] ?? NaN);
  const have = new Map(secs.map((s) => [num(s), s]));
  const keep = (n: number) => have.has(n);

  const out: [number, string][] = [];
  for (const s of secs) {
    const n = num(s);
    if (Number.isNaN(n)) continue;
    out.push([n, s.replace(/\n*(?:---\s*)?\n*$/, "\n\n---\n\n")]);
  }
  const set = (n: number, body: string) => {
    const i = out.findIndex(([k]) => k === n);
    const entry: [number, string] = [n, body];
    if (i >= 0) out[i] = entry;
    else out.push(entry);
  };

  // Layer the narrative sections: Drive's text replaces the thinner existing text (same section numbers).
  for (const [n, title, pick] of LAYERED) {
    const sec = pick(d);
    if (!sec) continue;
    set(n, section(n, title, subBlock(sec)));
  }
  // Transfers: the narrative's family / honeymoon / luxury / budget transfer logic replaces the earlier text.
  if (d.transfer) set(12, section(12, "AIRPORT TRANSFER LOGIC", subBlock(d.transfer)));
  // Attractions the existing priority list does not mention are added as optional.
  const existing16 = have.get(16) ?? "";
  // All of them, not a capped few: a cap would add a different batch on every re-run.
  const missing = d.attractions.filter((a) => !normalise(existing16).includes(normalise(a.name)));
  if (missing.length && keep(16)) {
    set(16, existing16.replace(/\n*(?:---\s*)?\n*$/, "") + `\n\n${/Optional based on interests/i.test(existing16) ? "" : "Optional based on interests:\n\n"}${missing.map((a) => `* ${a.name}`).join("\n")}\n\n---\n\n`);
  }
  // Gaps in the existing file are filled from the narrative; nothing already present is overwritten.
  const sec1 = have.get(1) ?? "";
  const sd = /short_description:\s*\n+([\s\S]*?)(?:\n\s*\n(?:travel_agent_summary|#)|$)/.exec(sec1)?.[1]?.trim() ?? "";
  const ts = /travel_agent_summary:\s*\n+([\s\S]*?)(?:\n\s*\n---|$)/.exec(sec1)?.[1]?.trim() ?? "";
  if (sd.length < 60 || ts.length < 60) {
    const role = d.role || d.attractions.slice(0, 4).map((a) => a.name).join(", ");
    const shortD = sd.length >= 60 ? sd : oneLine(role || "Destination covered by the agency narrative.", 420);
    const agentS = ts.length >= 60 ? ts : oneLine(`${d.base} ${d.season}`.trim() || shortD, 620);
    set(1, section(1, "DESTINATION SUMMARY", `short_description:\n\n${shortD}\n\ntravel_agent_summary:\n\n${agentS}`));
  }
  if (!/\(IATA: [A-Z]{3}\)/.test(have.get(11) ?? "") && d.arrival) {
    const body = clean(d.arrival.body).replace(/\(([A-Z]{3})\)/g, (m, c) => (AIRPORT_CODE.test(c) ? `(IATA: ${c})` : m)).replace(/^#{2,4}\s+(.+)$/gm, "$1:").trim();
    if (/\(IATA: [A-Z]{3}\)/.test(body)) set(11, section(11, "ARRIVAL INFORMATION", `Primary airport:\n\n${body}`));
  }
  // Section 17 (activities by purpose) is deliberately NOT back-filled for an existing file: it ranks the day-plan
  // clusters, so adding derived lines would shift plans the agency's rates were calibrated against.
  // Decision rules: keep the existing ones; if there are none, take the narrative's.
  if (d.rules && !keep(33)) set(33, section(33, "DESTINATION DECISION RULES", convertRules(subBlock(d.rules))));
  // Planning interpretation of each attraction, kept as guidance under a number no template section uses.
  if (d.attractionsRaw && d.attractions.length) {
    set(37, section(37, "ATTRACTION NOTES (PLANNING INTERPRETATION)", d.attractions.map((a) => `* ${a.name}: ${a.note}`).join("\n")));
  }
  const dq = [
    "Agency narrative file (Nov 2026) layered onto this file: arrival transfer notes, attractions (as optional priorities and attraction notes), food, shopping, nightlife, itinerary patterns, the three 6D5N itineraries and agent insights now come from the narrative.",
    "Suitability, monthly scores, nights, areas, clusters, activity codes and decision rules are unchanged from the earlier file.",
    verifyNote,
  ]
    .filter(Boolean)
    .join("\n");
  const prior = (have.get(36) ?? "")
    .replace(/^# 36\.[^\n]*\n+/, "")
    .replace(/\n*(?:---\s*)?\n*$/, "")
    // A re-run replaces its own earlier note instead of stacking another one.
    .replace(/Agency narrative file \(Nov 2026\) layered onto this file[\s\S]*$/, "")
    .trim();
  set(36, section(36, "DATA QUALITY", `${prior ? prior + "\n\n" : ""}${dq}`));

  out.sort((a, b) => a[0] - b[0]);
  return head.trimEnd() + "\n\n" + out.map(([, s]) => s.trimEnd() + "\n").join("\n") + "\n# END\n";
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------
/** Only used when the narrative names no airport code at all. */
const GATEWAY_BY_STATE: Record<string, string> = { "Andaman & Nicobar Islands": "IXZ", Lakshadweep: "AGX" };

const FOLDER_SPELLING: Record<string, string> = { Telangana: "Telengana", Chhattisgarh: "Chattisgarh", Kerala: "Kerela" };

const GENERATED_MARK = "This file was converted from the agency's narrative destination file";

const UNVERIFIED_STATES = new Set(["Nagaland", "Manipur", "Mizoram", "Arunachal Pradesh"]);
const STATE_FOLDER: Record<string, string> = {
  "Andaman & Nicobar Islands": "Andaman & Nicobar Islands",
  "West Bengal (Paschimbanga)": "West Bengal",
  // The agency's own folder spellings, kept so new files sit beside the existing ones.
  Chhattisgarh: "Chattisgarh",
  Telangana: "Telengana",
  Kerala: "Kerela",
};

function main() {
  const root = process.argv[2];
  const dry = process.argv.includes("--dry");
  if (!root) throw new Error("usage: import-agency-narratives.ts <folder> [--dry]");

  const overrides = JSON.parse(readFileSync("content/place-countries.json", "utf8"));
  const aliases = JSON.parse(readFileSync("content/place-aliases.json", "utf8"));
  const geo = parseMaster("input_files/travel_agency_dataset.json", overrides);
  const matcher = new Matcher(geo.places.map((p) => ({ name: p.name, value: p })), aliases);
  const stateName = new Map(geo.states.map((s) => [s.id, s.name]));

  // Existing structured files, keyed by the place they match.
  const existing = new Map<string, string>();
  for (const base of [AGENCY_ROOT, RESEARCH_ROOT]) {
    if (!existsSync(base)) continue;
    for (const f of walk(base).filter((f) => f.endsWith(".md") && !f.includes("_supplements"))) {
      const hit = matcher.match(path.basename(f).replace(/\.md$/i, ""));
      if (!hit || existing.has(hit.value.id)) continue;
      // A file this importer wrote earlier is regenerated from the narrative, not merged with itself.
      if (readFileSync(f, "utf8").includes(GENERATED_MARK)) continue;
      existing.set(hit.value.id, f);
    }
  }

  const files = walk(root).filter((f) => f.endsWith(".md") && !/README/i.test(f)).sort();
  const report: string[] = [];
  const seen = new Set<string>();
  let created = 0, merged = 0, skipped = 0;

  for (const f of files) {
    const base = path.basename(f).replace(/\.md$/i, "");
    const hit = matcher.match(base);
    if (!hit) { report.push(`UNMATCHED ${f}`); skipped++; continue; }
    const place = hit.value;
    if (seen.has(place.id)) { report.push(`DUPLICATE ${f} -> ${place.name}`); skipped++; continue; }
    seen.add(place.id);

    const state = (place.stateId && stateName.get(place.stateId)) || "India";
    const stateLabel = state.replace(/\s*\(.*\)$/, "");
    const d = parseDrive(readFileSync(f, "utf8"));
    if (!d.attractions.length) report.push(`NO-ATTRACTIONS ${f}`);
    if (!d.clusters.length) report.push(`NO-CLUSTERS ${f}`);

    const verifyNote = UNVERIFIED_STATES.has(state)
      ? `UNVERIFIED: the source README marks ${state} permit, security, festival-date and distance facts as unverified. Confirm the Inner Line Permit / Protected Area rules, the current security advisory and festival dates before quoting.`
      : "";

    const prior = existing.get(place.id);
    let text: string;
    let target: string;
    if (prior) {
      text = mergeExisting(readFileSync(prior, "utf8"), d, verifyNote);
      // A few research files sit in a catch-all "India" folder; those go under the state folder the narrative came from.
      const priorDir = path.basename(path.dirname(prior)) === "India" ? path.relative(root, f).split(path.sep)[0].replace(/\(.*\)/, "").trim() : path.basename(path.dirname(prior));
      // The agency folder wins over the research folder; an agency file is rewritten in place.
      target = prior.startsWith(AGENCY_ROOT)
        ? prior
        : path.join(INDIA_DIR, FOLDER_SPELLING[priorDir] ?? priorDir, path.basename(prior));
      merged++;
    } else {
      const dv = derive(d, state, place.name);
      text = newFile(d, place.name, state, stateLabel, dv, verifyNote);
      target = path.join(INDIA_DIR, state === "India" ? path.relative(root, f).split(path.sep)[0].replace(/\(.*\)/, "").trim() : STATE_FOLDER[state] ?? stateLabel, `${place.name.replace(/[\\/:*?"<>|&]/g, " ").replace(/\s+/g, " ").trim()}.md`);
      created++;
    }
    report.push(`${prior ? "MERGE " : "CREATE"} ${place.name.padEnd(28)} ${state.padEnd(26)} -> ${target}`);
    if (!dry) {
      mkdirSync(path.dirname(target), { recursive: true });
      writeFileSync(target, text);
    }
  }
  console.log(report.join("\n"));
  console.log(`\n${created} created, ${merged} merged into existing files, ${skipped} skipped${dry ? " (dry run)" : ""}`);
}

if (process.argv[1]?.endsWith("import-agency-narratives.ts")) main();
