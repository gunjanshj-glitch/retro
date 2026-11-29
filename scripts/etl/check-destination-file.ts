/**
 * Checks destination files against what the planner needs, using the real parser, so a file is known to plan and
 * price before the full atlas build.
 *
 *   npx tsx scripts/etl/check-destination-file.ts <file.md> [more files or folders]
 *
 * Files under a `_supplements` folder are checked as supplements: outings only, each timed and priced.
 *
 * A file passes when it gives the planner everything a quote needs: a summary, nights, all twelve months, style
 * ratings, an airport, a hotel area, first-visit priorities, and enough outings to fill the nights it allows, each
 * with a price. Problems are printed per file; the exit code is the number of failing files.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { parseFile } from "./parse-destinations";

/** A supplement (content/destinations-research/_supplements) only adds outings: each needs attractions and a price. */
export function checkSupplement(raw: string): string[] {
  const c = parseFile(raw, "check");
  const problems: string[] = [];
  if (!c.clusters.length) problems.push("section 27: no clusters with attractions");
  const unpriced = c.clusters.filter((cl) => !c.clusterPrices[cl.id]);
  if (unpriced.length) problems.push(`section 27: no price_per_person_inr for ${unpriced.map((u) => u.name).join(", ")}`);
  const untimed = c.clusters.filter((cl) => !cl.recommendedDuration);
  if (untimed.length) problems.push(`section 27: no recommended_duration for ${untimed.map((u) => u.name).join(", ")}`);
  return problems;
}

export function checkDestination(raw: string): string[] {
  const c = parseFile(raw, "check");
  const d = c.destination;
  const problems: string[] = [];
  if (!d.shortDescription || d.shortDescription.length < 60) problems.push("section 1: short_description missing or too short");
  if (!d.agentSummary || d.agentSummary.length < 60) problems.push("section 1: travel_agent_summary missing or too short");
  if (d.minNights == null || d.idealNights == null || d.maxNights == null) problems.push("section 6: minimum, ideal and maximum nights all needed");
  else if (!(d.minNights <= d.idealNights && d.idealNights <= d.maxNights)) problems.push("section 6: nights must run minimum <= ideal <= maximum");
  const scored = c.months.filter((m) => m.weather != null && m.overall != null);
  if (scored.length !== 12) problems.push(`section 8: ${scored.length} of 12 months have weather and overall scores`);
  if (c.suitability.length < 10) problems.push(`section 2: only ${c.suitability.length} suitability rows parsed`);
  if (!d.primaryAirports.length) problems.push("section 11: no IATA code found (write it as (IATA: XXX))");
  if (!c.areas.length) problems.push("section 14: no area");
  if (!c.attractions.length && !c.clusters.length) problems.push("sections 15/16: no attractions");
  if (!c.purposeActivities.length) problems.push("section 17: no activities by purpose");
  const hours = c.clusters.reduce((s, cl) => s + cl.durationHours, 0);
  const needed = Math.max(1, (d.maxNights ?? 1) - 1) * 6;
  if (!c.clusters.length) problems.push("section 27: no clusters (every day would be a free day)");
  else if (hours < needed) problems.push(`section 27: ${hours}h of outings for up to ${d.maxNights} nights; add clusters (about ${needed}h)`);
  const unpriced = c.clusters.filter((cl) => !c.clusterPrices[cl.id]);
  if (unpriced.length) problems.push(`section 27: no price_per_person_inr for ${unpriced.map((u) => u.name).join(", ")}`);
  return problems;
}

function files(p: string): string[] {
  if (statSync(p).isDirectory()) return readdirSync(p).flatMap((e) => files(path.join(p, e)));
  return /\.md$/i.test(p) ? [p] : [];
}

if (process.argv[1]?.endsWith("check-destination-file.ts")) {
  let failed = 0;
  const all = process.argv.slice(2).flatMap(files);
  for (const f of all) {
    const raw = readFileSync(f, "utf8");
    const problems = f.split(path.sep).includes("_supplements") ? checkSupplement(raw) : checkDestination(raw);
    if (problems.length) {
      failed++;
      console.log(`FAIL ${f}\n  - ${problems.join("\n  - ")}`);
    }
  }
  console.log(`${all.length - failed}/${all.length} files pass`);
  process.exit(Math.min(failed, 100));
}
