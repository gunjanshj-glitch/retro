/* eslint-disable @typescript-eslint/no-explicit-any -- response bodies are untyped JSON in these tests */
/**
 * Contract: the body the phone's staff editor builds (mobile/src/features/staff/editor.ts) is accepted by the Worker's
 * draft and send endpoints, and the phone's lock handling (next base = savedAt) matches what the server enforces.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import worker from "@/workers/api/src/index";
import type { Env } from "@/workers/api/src/http";
import { createTestDb } from "../helpers/d1";
import { fakeQuotation } from "../helpers/quotation";
import { quoteBody, sendProblems, startingAdjustments, startingRequest, startingValidity } from "../../mobile/src/features/staff/editor";

const ctx: ExecutionContext = { waitUntil() {}, passThroughOnException() {} };

function setup() {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 202 })));
  const { db, database } = createTestDb();
  const now = new Date().toISOString();
  const later = new Date(Date.now() + 86400_000).toISOString();
  db.prepare(`INSERT INTO user (id, created_at, name, email) VALUES ('u1', ?, 'Asha Rao', 'asha@example.com')`).run(now);
  db.prepare(`INSERT INTO user (id, created_at, name, email, auth_provider, provider_id) VALUES ('a1', ?, 'Admin', 'info@retroholidays.in', 'google', 'g-1')`).run(now);
  db.prepare(`INSERT INTO user (id, created_at, name, email, auth_provider, provider_id) VALUES ('a2', ?, 'Admin Two', 'two@retroholidays.in', 'google', 'g-2')`).run(now);
  for (const [tok, uid] of [["asha", "u1"], ["admin", "a1"], ["admin2", "a2"]]) {
    db.prepare(`INSERT INTO session (id, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)`).run(tok, uid, now, later);
  }
  const env = { DB: database, ENVIRONMENT: "test", PUBLIC_SITE_URL: "https://retroholidays.in", ADMIN_EMAILS: "info@retroholidays.in,two@retroholidays.in" } as Env;
  return async (as: string, method: string, path: string, body?: unknown) => {
    const res = await worker.fetch(
      new Request(`https://example.com/api${path}`, { method, headers: { "Content-Type": "application/json", Authorization: `Bearer ${as}` }, body: body === undefined ? undefined : JSON.stringify(body) }),
      env,
      ctx,
    );
    return { status: res.status, json: (await res.json().catch(() => null)) as any };
  };
}

beforeEach(() => vi.unstubAllGlobals());

describe("phone staff editor ↔ Worker contract", () => {
  it("opens a request, autosaves, is refused on a stale base, and sends", async () => {
    const call = setup();
    const created = await call("asha", "POST", "/requests", {
      request: { placeIds: ["paris", "rome"], nights: 5, startDate: "2030-01-10", adults: 2 },
      quotation: fakeQuotation(),
      destinationSummary: "Paris, Rome",
      totals: { total: 100_000, perPerson: 50_000 },
      contact: { email: "asha.work@example.com" },
    });
    expect(created.status).toBe(201);
    const id = created.json.id as string;

    const detail = (await call("admin", "GET", `/admin/requests/${id}`)).json;
    const request = startingRequest(detail);
    expect(request.placeIds).toEqual(["paris", "rome"]);
    const adj = { ...startingAdjustments(detail), lines: [{ id: "l-1", label: "Airport lounge", amountInr: 4_000, optional: false }] };
    const validUntil = startingValidity(detail);
    const quote = fakeQuotation();
    expect(sendProblems(quote, adj, validUntil)).toEqual([]);

    let base: string | null = detail.workingCopy?.updatedAt ?? null;
    const saved = await call("admin", "POST", `/admin/requests/${id}/draft`, quoteBody(request, quote, adj, validUntil, "  first pass  ", base));
    expect(saved.status).toBe(200);
    base = saved.json.savedAt;

    // A colleague saves on top; the phone, still on its old base, gets DRAFT_CHANGED with their copy.
    const theirs = await call("admin2", "POST", `/admin/requests/${id}/draft`, quoteBody(request, quote, adj, validUntil, "colleague", base));
    expect(theirs.status).toBe(200);
    const stale = await call("admin", "POST", `/admin/requests/${id}/draft`, quoteBody(request, quote, adj, validUntil, "mine", base));
    expect(stale.status).toBe(409);
    expect(stale.json.code).toBe("DRAFT_CHANGED");

    // "Keep mine" retries on the stamp the 409 carried; then send on the latest stamp.
    const kept = await call("admin", "POST", `/admin/requests/${id}/draft`, quoteBody(request, quote, adj, validUntil, "mine", stale.json.draft.updatedAt));
    expect(kept.status).toBe(200);
    const sent = await call("admin", "POST", `/admin/requests/${id}/send`, quoteBody(request, quote, adj, validUntil, "mine", kept.json.savedAt));
    expect(sent.status).toBe(200);
    expect(sent.json.version).toBe(1);

    const after = (await call("admin", "GET", `/admin/requests/${id}`)).json;
    expect(startingRequest(after).placeIds).toEqual(["paris", "rome"]);
  });
});
