import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { generateQuotation } from "@retro/core/atlas/engine";
import type { StaffRequestDetail } from "@retro/api-client";
import { finalPrice, quoteBody, sendProblems, startingAdjustments, startingRequest, startingValidity, toggleLine } from "../../mobile/src/features/staff/editor";

/**
 * The phone's staff quote editor (S3): it starts from the draft or the traveller's request, prices on the phone,
 * shows the server's send refusals before Send is tapped, and sends the body the Worker reads.
 */
const DIR = path.join("public", "atlas");
const read = (p: string) => JSON.parse(readFileSync(path.join(DIR, p), "utf8"));
const data = { core: read("core.json"), routes: read("routes.json").routes, visaRules: read("visa.json").rules, bundles: new Map([["jaipur", read("destinations/jaipur.json")]]) };

const detail = (over: Partial<StaffRequestDetail> = {}): StaffRequestDetail => ({
  id: "REQ-1", status: "in_review", destinationSummary: "Jaipur", nights: 4, startDate: "2027-02-03", totalInr: 50000, perPersonInr: 25000,
  contact: { name: "A", email: "a@example.com", phone: null, note: null }, events: [], quote: null, acceptance: null,
  payment: {} as never, snapshot: { request: { placeIds: ["jaipur"], nights: 4, startDate: "2027-02-03", adults: 2 } }, workingCopy: null, ...over,
});
const TODAY = new Date("2026-12-21T06:00:00Z");

describe("staff quote editor", () => {
  it("starts from the traveller's request when there is no draft, complete enough to price", () => {
    const req = startingRequest(detail());
    expect(req.placeIds).toEqual(["jaipur"]);
    expect(req.excludedLineKeys).toEqual([]);
    expect(generateQuotation(req, data).totals.total).toBeGreaterThan(0);
    expect(startingAdjustments(detail())).toEqual({ fixedPackageInr: null, lines: [], depositInr: null });
    expect(startingValidity(detail(), TODAY)).toBe("2026-12-28");
  });

  it("starts from the saved draft when there is one, keeping its prices, date and stamp", () => {
    const d = detail({ workingCopy: { kind: "draft", version: 2, updatedAt: "t1", savedBy: "x", request: { placeIds: ["jaipur"], nights: 5, startDate: "2027-02-03" },
      adjustments: { fixedPackageInr: 90000, lines: [], depositInr: 20000 }, validUntil: "2027-01-10", note: "Hi" } });
    expect(startingRequest(d).nights).toBe(5);
    expect(startingAdjustments(d).fixedPackageInr).toBe(90000);
    expect(startingValidity(d, TODAY)).toBe("2027-01-10");
  });

  it("prices the pinned package and extra lines the way the traveller will see them", () => {
    const q = generateQuotation(startingRequest(detail()), data);
    const p = finalPrice(q, { fixedPackageInr: 80000, lines: [{ id: "a", label: "Guide", amountInr: 5000, optional: false }, { id: "b", label: "Spa", amountInr: 3000, optional: true }], depositInr: 20000 });
    expect(p).toMatchObject({ packageInr: 80000, totalInr: 85000, dueNowInr: 20000 });
    expect(p.engineInr).toBe(Math.round(q.totals.total));
  });

  it("refuses what the server would refuse, before Send is tapped", () => {
    const q = generateQuotation(startingRequest(detail()), data);
    const ok = { fixedPackageInr: null, lines: [], depositInr: null };
    expect(sendProblems(q, ok, "2027-01-05", TODAY)).toEqual([]);
    expect(sendProblems(q, ok, "2026-12-01", TODAY)).toEqual(["The quote's validity date is in the past."]);
    expect(sendProblems(q, ok, "2027-06-01", TODAY)[0]).toMatch(/more than 120 days/);
    expect(sendProblems(q, { ...ok, depositInr: 10_000_000 }, "2027-01-05", TODAY)[0]).toMatch(/deposit must be less/);
    expect(sendProblems(q, { ...ok, lines: [{ id: "a", label: "", amountInr: 100, optional: false }] }, "2027-01-05", TODAY)[0]).toMatch(/needs a description/);
    expect(sendProblems(q, { ...ok, lines: [{ id: "a", label: "Spa", amountInr: -100, optional: true }] }, "2027-01-05", TODAY)[0]).toMatch(/cannot be a discount/);
    expect(sendProblems(null, ok, "2027-01-05", TODAY)).toEqual(["The quote is still being priced."]);
  });

  it("switches a line of the price split off and on, and the total follows", () => {
    const req = startingRequest(detail());
    const q = generateQuotation(req, data);
    const line = q.lineItems.find((l) => !l.locked && l.totalInr > 0)!;
    const off = toggleLine(req, line.key);
    expect(off.excludedLineKeys).toEqual([line.key]);
    expect(generateQuotation(off, data).totals.total).toBeLessThan(q.totals.total);
    expect(toggleLine(off, line.key).excludedLineKeys).toEqual([]);
  });

  it("builds the body the Worker reads, with the lock stamp", () => {
    const req = startingRequest(detail());
    const q = generateQuotation(req, data);
    const b = quoteBody(req, q, { fixedPackageInr: null, lines: [], depositInr: null }, "2027-01-05", "  See you soon ", "t1");
    expect(b).toMatchObject({ validUntil: "2027-01-05", note: "See you soon", baseUpdatedAt: "t1" });
    expect((b.quotation as { totals: { total: number } }).totals.total).toBe(q.totals.total);
  });
});
