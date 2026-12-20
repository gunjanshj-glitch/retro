import { describe, expect, it } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { createApp } from "../../b2b/src/app";
import { MemoryStore } from "../../b2b/src/memory-store";
import { sha256Hex } from "../../b2b/src/http";
import type { Catalogue, Partner, Scope } from "../../b2b/src/types";

/**
 * The B2B API end to end over the real engine and catalogue, with an in-memory store and a fixed clock: keys,
 * scopes, limits, the catalogue endpoints a partner draws a map from, quotes, idempotency and booking requests.
 */
const DIR = path.join("public", "atlas");
const read = (p: string) => JSON.parse(readFileSync(path.join(DIR, p), "utf8"));
const catalogue: Catalogue = {
  core: async () => read("core.json"),
  routes: async () => read("routes.json").routes,
  visaRules: async () => read("visa.json").rules,
  destination: async (slug) => (existsSync(path.join(DIR, "destinations", `${slug}.json`)) ? read(`destinations/${slug}.json`) : null),
};

const NOW = new Date("2026-12-21T10:00:30Z");
const KEY = "rh_test_k1_secretsecret";
const partner = (over: Partial<Partner> = {}): Partner => ({
  id: "p1", name: "Acme Travel", status: "active", tradeMarginPct: 0.08, allowedRegions: [], ratePerMinute: 60,
  quotaPerDay: 100, allowedOrigins: [], ...over,
});

async function setup(over: Partial<Partner> = {}, scopes: Scope[] = ["catalogue:read", "quotes:write", "bookings:write"]) {
  const store = new MemoryStore();
  store.keys.set(await sha256Hex(KEY), { keyId: "k1", partner: partner(over), scopes, live: false });
  const app = createApp({ store, catalogue, now: () => NOW });
  const call = (method: string, p: string, body?: unknown, headers: Record<string, string> = {}) =>
    app(new Request(`https://api.test/v1${p}`, {
      method,
      headers: { authorization: `Bearer ${KEY}`, "content-type": "application/json", ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    }));
  return { store, app, call };
}

const TRIP = { places: ["jaipur", "udaipur"], nights: 6, startDate: "2027-02-03", travellers: { adults: 2 }, reference: "ACME-1" };

describe("B2B API: access", () => {
  it("refuses a missing, malformed or unknown key with a problem document", async () => {
    const { app } = await setup();
    const none = await app(new Request("https://api.test/v1/places"));
    expect(none.status).toBe(401);
    expect(none.headers.get("content-type")).toBe("application/problem+json");
    expect((await none.json()).type).toMatch(/unauthenticated$/);
    const wrong = await app(new Request("https://api.test/v1/places", { headers: { authorization: "Bearer rh_test_k1_nottheone" } }));
    expect(wrong.status).toBe(401);
  });

  it("answers health without a key, with the catalogue version", async () => {
    const { app } = await setup();
    const res = await app(new Request("https://api.test/v1/health"));
    expect(res.status).toBe(200);
    expect((await res.json()).catalogueVersion).toBeTruthy();
  });

  it("enforces scopes, suspension and the per-minute limit", async () => {
    const catalogueOnly = await setup({}, ["catalogue:read"]);
    expect((await catalogueOnly.call("POST", "/quotes", TRIP)).status).toBe(403);
    const suspended = await setup({ status: "suspended" });
    expect((await suspended.call("GET", "/regions")).status).toBe(403);
    const limited = await setup({ ratePerMinute: 2 });
    expect((await limited.call("GET", "/regions")).status).toBe(200);
    expect((await limited.call("GET", "/regions")).status).toBe(200);
    const third = await limited.call("GET", "/regions");
    expect(third.status).toBe(429);
    expect(third.headers.get("retry-after")).toBe("30");
  });
});

describe("B2B API: catalogue", () => {
  it("lists regions and places, filtered and paged, with coordinates for a map", async () => {
    const { call } = await setup();
    const regions = await (await call("GET", "/regions")).json();
    expect(regions.regions.some((r: { id: string }) => r.id === "india")).toBe(true);
    const first = await (await call("GET", "/places?country=india-india&limit=50")).json();
    expect(first.places).toHaveLength(50);
    expect(first.places[0]).toMatchObject({ lat: expect.any(Number), lon: expect.any(Number), country: { id: "india-india" } });
    expect(first.total).toBeGreaterThan(50);
    const second = await (await call("GET", `/places?country=india-india&limit=50&cursor=${first.nextCursor}`)).json();
    expect(second.places[0].id).not.toBe(first.places[0].id);
    const kerala = await (await call("GET", "/places?q=munnar")).json();
    expect(kerala.places.map((p: { id: string }) => p.id)).toContain("munnar");
  });

  it("serves GeoJSON and one place in detail, and only the regions a partner is allowed", async () => {
    const { call } = await setup();
    const geo = await (await call("GET", "/places.geojson?region=india")).json();
    expect(geo.type).toBe("FeatureCollection");
    expect(geo.features[0].geometry.type).toBe("Point");
    const jaipur = await (await call("GET", "/places/jaipur")).json();
    expect(jaipur.outings.length).toBeGreaterThan(0);
    expect(jaipur.nights.ideal).toBeGreaterThan(0);
    expect((await call("GET", "/places/atlantis")).status).toBe(404);

    const indiaOnly = await setup({ allowedRegions: ["india"] });
    const places = await (await indiaOnly.call("GET", "/places?limit=500")).json();
    expect(places.places.every((p: { region: string }) => p.region === "india")).toBe(true);
    expect((await indiaOnly.call("GET", "/places/bali")).status).toBe(404);
  });
});

describe("B2B API: quotes", () => {
  it("prices a trip with trade and retail prices and a full day-by-day plan, and stores it", async () => {
    const { call } = await setup();
    const res = await call("POST", "/quotes", TRIP);
    expect(res.status).toBe(201);
    const q = await res.json();
    expect(q.id).toMatch(/^q_/);
    expect(q.reference).toBe("ACME-1");
    expect(q.price.tradePrice).toBeGreaterThan(0);
    expect(q.price.tradePrice).toBeLessThan(q.price.suggestedRetail);
    expect(q.days).toHaveLength(7);
    expect(q.days.filter((d: { free: boolean }) => d.free)).toHaveLength(0);
    expect(q.lineItems.some((l: { component: string }) => l.component === "hotel")).toBe(true);
    expect(JSON.stringify(q.notices)).not.toMatch(/floor/i);
    const again = await (await call("GET", `/quotes/${q.id}`)).json();
    expect(again).toEqual(q);
  });

  it("prices one place as fully as two, and offers day trips where there are any", async () => {
    const { call } = await setup();
    const q = await (await call("POST", "/quotes", { places: ["panaji"], nights: 5, startDate: "2027-02-03", travellers: { adults: 2 } })).json();
    expect(q.days).toHaveLength(6);
    expect(q.addOns.dayTrips.map((d: { placeId: string }) => d.placeId)).toContain("north-goa");
    // Pinning the offered day trip puts it on a day.
    const pinned = await (await call("POST", "/quotes", { places: ["panaji"], nights: 5, startDate: "2027-02-03", travellers: { adults: 2 }, dayTrips: [q.addOns.dayTrips[0].id] })).json();
    expect(pinned.days.some((d: { activities: { dayTrip?: unknown }[] }) => d.activities.some((a) => a.dayTrip))).toBe(true);
  });

  it("names every wrong field and unknown place", async () => {
    const { call } = await setup();
    const bad = await (await call("POST", "/quotes", { places: [], nights: 0, startDate: "soon" })).json();
    expect(bad.status).toBe(422);
    expect(bad.errors.map((e: { field: string }) => e.field)).toEqual(expect.arrayContaining(["places", "nights", "startDate", "travellers"]));
    const unknown = await (await call("POST", "/quotes", { ...TRIP, places: ["jaipur", "atlantis"] })).json();
    expect(unknown.type).toMatch(/unknown-places$/);
    expect(unknown.errors[0].message).toMatch(/atlantis/);
  });

  it("returns the first answer to a retried POST with the same Idempotency-Key", async () => {
    const { call, store } = await setup();
    const a = await (await call("POST", "/quotes", TRIP, { "idempotency-key": "abc" })).json();
    const replay = await call("POST", "/quotes", TRIP, { "idempotency-key": "abc" });
    expect(replay.headers.get("idempotent-replay")).toBe("true");
    expect((await replay.json()).id).toBe(a.id);
    expect(store.quotes.size).toBe(1);
  });

  it("keeps one partner's quotes from another, and enforces the daily quote quota", async () => {
    const { call, store, app } = await setup({ quotaPerDay: 1 });
    const q = await (await call("POST", "/quotes", TRIP)).json();
    expect((await call("POST", "/quotes", TRIP)).status).toBe(429);
    const OTHER = "rh_test_k2_othersecret";
    store.keys.set(await sha256Hex(OTHER), { keyId: "k2", partner: partner({ id: "p2" }), scopes: ["quotes:write"], live: false });
    const theirs = await app(new Request(`https://api.test/v1/quotes/${q.id}`, { headers: { authorization: `Bearer ${OTHER}` } }));
    expect(theirs.status).toBe(404);
  });
});

describe("B2B API: booking requests", () => {
  it("hands a quote to the team and reports its status", async () => {
    const { call } = await setup();
    const q = await (await call("POST", "/quotes", TRIP)).json();
    const res = await call("POST", `/quotes/${q.id}/booking-requests`, { lead: { name: "R. Sharma", email: "r.sharma@example.com" } });
    expect(res.status).toBe(201);
    const b = await res.json();
    expect(b).toMatchObject({ quoteId: q.id, status: "received" });
    expect(await (await call("GET", `/booking-requests/${b.id}`)).json()).toMatchObject({ id: b.id, status: "received" });
    expect((await call("POST", `/quotes/${q.id}/booking-requests`, { lead: { name: "x", email: "not-an-email" } })).status).toBe(422);
  });
});
