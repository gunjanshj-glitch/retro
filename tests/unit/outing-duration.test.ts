import { describe, expect, it } from "vitest";
import { durationToHours } from "../../scripts/etl/parse-destinations";

/**
 * How long an outing in a destination file takes. The files write it many ways; a full day read as the 4-hour
 * default packs two full-day outings into one day and leaves later days empty (Cameron Highlands: "1 day").
 */
describe("outing duration", () => {
  it.each([
    ["Full day", 8],
    ["Full-day", 8],
    ["Full-day (1 day)", 8],
    ["1 day", 8],
    ["1 day (Guided excursions via 4WD or chartered transit)", 8],
    ["1 to 2 days", 8],
    ["2–3 days", 8],
    ["Multi-day (4 to 7+ days)", 8],
    ["1.5 days", 8],
    ["Half day", 4],
    ["Half-day", 4],
    ["0.5 day", 4],
    ["0.5–1 day", 6],
    ["Half day to 1 day", 6],
    ["Half day to full day", 6],
    ["2 to 3 hours", 2.5],
    ["3 hours", 3],
    ["Evening", 3],
    [null, 4],
  ] as const)("reads %j as %d hours", (text, hours) => {
    expect(durationToHours(text)).toBe(hours);
  });
});
