import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseDecisionRules } from "@retro/core/atlas/engine/rules";

// The Nov 2026 India batch ships its decision rules in the engine's machine form (see scripts/etl/import-agency-narratives.ts).
// If the converter or the parser drifts, new places silently lose every rule, so pin one file per kind of rule.
function rulesOf(file: string, placeId: string) {
  const md = readFileSync(`input_files/Destination Files markdown/India/${file}`, "utf8");
  const body = /^# 33\.[^\n]*\n([\s\S]*?)(?=^# \d+\.|$(?![\s\S]))/m.exec(md)?.[1] ?? "";
  return parseDecisionRules(body, placeId);
}

describe("agency import: decision rules", () => {
  it("parses stay-length, traveller, month and weather rules for a new place", () => {
    const rules = rulesOf("Manipur/Imphal.md", "imphal");
    expect(rules.length).toBeGreaterThanOrEqual(8);
    const vars = new Set(rules.flatMap((r) => r.conditions.map((c) => c.variable)));
    for (const v of ["trip_length", "traveler_type", "travel_month", "weather"]) expect(vars.has(v)).toBe(true);
  });

  it("keeps a year-wrapping month range as OR, not AND", () => {
    const wrapped = rulesOf("Lakshadweep/Kalpeni.md", "kalpeni").find((r) => r.conditions.some((c) => c.variable === "travel_month" && c.operator === ">=" && c.number === 10));
    expect(wrapped?.conditions.map((c) => c.joiner)).toEqual([null, "OR"]);
  });
});
