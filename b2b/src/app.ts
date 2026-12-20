/**
 * The B2B API as a plain `fetch` handler over its dependencies (store, catalogue, clock), so the same code runs in
 * the Worker (worker.ts, D1 and the site's assets) and in tests (memory store, catalogue from disk).
 * Every endpoint is one line in ROUTES; see b2b/docs/DESIGN.md and b2b/openapi.yaml.
 */
import { json, Problem, problem, readJson, sha256Hex } from "./http";
import { getPlace, listPackages, listPlaces, listRegions, placesGeoJson } from "./places";
import { createBooking, createQuote, getBooking, getQuote } from "./quotes";
import type { ApiKey, Deps, Scope } from "./types";

type Ctx = { request: Request; url: URL; key: ApiKey; params: string[]; deps: Deps; now: Date };
type Route = { method: string; pattern: RegExp; scope: Scope | null; quote?: boolean; handle: (c: Ctx) => Promise<unknown> };

const ID = "([A-Za-z0-9_-]{1,80})";

const ROUTES: Route[] = [
  { method: "GET", pattern: /^\/regions$/, scope: "catalogue:read", handle: (c) => listRegions(c.deps.catalogue, c.key.partner) },
  { method: "GET", pattern: /^\/places$/, scope: "catalogue:read", handle: (c) => listPlaces(c.deps.catalogue, c.key.partner, c.url) },
  { method: "GET", pattern: /^\/places\.geojson$/, scope: "catalogue:read", handle: (c) => placesGeoJson(c.deps.catalogue, c.key.partner, c.url) },
  { method: "GET", pattern: new RegExp(`^/places/${ID}$`), scope: "catalogue:read", handle: (c) => getPlace(c.deps.catalogue, c.key.partner, c.params[0]) },
  { method: "GET", pattern: /^\/packages$/, scope: "catalogue:read", handle: (c) => listPackages(c.deps.catalogue, c.key.partner, c.url) },
  {
    method: "POST", pattern: /^\/quotes$/, scope: "quotes:write", quote: true,
    handle: async (c) => createQuote(await readJson(c.request), c.deps, c.key.partner, c.now),
  },
  { method: "GET", pattern: new RegExp(`^/quotes/${ID}$`), scope: "quotes:write", handle: (c) => getQuote(c.deps.store, c.key.partner, c.params[0]) },
  {
    method: "POST", pattern: new RegExp(`^/quotes/${ID}/booking-requests$`), scope: "bookings:write",
    handle: async (c) => createBooking(await readJson(c.request), c.deps, c.key.partner, c.params[0], c.now),
  },
  { method: "GET", pattern: new RegExp(`^/booking-requests/${ID}$`), scope: "bookings:write", handle: (c) => getBooking(c.deps.store, c.key.partner, c.params[0]) },
];

const CREATED = new Set(["/quotes"]);

/** The partner behind a request, or a 401/403. */
async function authenticate(request: Request, deps: Deps): Promise<ApiKey> {
  const header = request.headers.get("authorization") ?? "";
  const token = /^Bearer\s+(rh_(?:live|test)_[A-Za-z0-9]+_[A-Za-z0-9]+)$/.exec(header.trim())?.[1];
  if (!token) throw new Problem(401, "unauthenticated", "Missing or malformed API key", 'Send "Authorization: Bearer rh_live_...".', undefined, { "www-authenticate": "Bearer" });
  const key = await deps.store.findKey(await sha256Hex(token));
  if (!key) throw new Problem(401, "unauthenticated", "Unknown or revoked API key", undefined, undefined, { "www-authenticate": "Bearer" });
  if (key.partner.status !== "active") throw new Problem(403, "partner-suspended", "This account is suspended", "Contact Retro Holidays.");
  return key;
}

function corsFor(request: Request, key: ApiKey | null): Record<string, string> {
  const origin = request.headers.get("origin");
  if (!origin || !key?.partner.allowedOrigins.includes(origin)) return {};
  return {
    "access-control-allow-origin": origin,
    "access-control-allow-headers": "authorization, content-type, idempotency-key",
    "access-control-allow-methods": "GET, POST",
    vary: "origin",
  };
}

export function createApp(deps: Deps) {
  return async function fetch(request: Request): Promise<Response> {
    const now = deps.now?.() ?? new Date();
    const requestId = crypto.randomUUID();
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "").replace(/^\/v1(?=\/|$)/, "") || "/";
    let key: ApiKey | null = null;
    const base: Record<string, string> = { "x-request-id": requestId };
    try {
      if (!url.pathname.startsWith("/v1/") && url.pathname !== "/v1") throw new Problem(404, "not-found", "Not found", "Every endpoint is under /v1.");
      if (path === "/health") {
        const core = await deps.catalogue.core().catch(() => null);
        return json({ ok: Boolean(core), catalogueVersion: core?.generatedAt ?? null, time: now.toISOString() }, core ? 200 : 503, base);
      }
      // A browser's preflight carries no key: it is answered for any origin some partner allowed, after the real call checks.
      if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: base });

      key = await authenticate(request, deps);
      const route = ROUTES.find((r) => r.method === request.method && r.pattern.test(path));
      if (!route) {
        const known = ROUTES.some((r) => r.pattern.test(path));
        throw known ? new Problem(405, "method-not-allowed", "Method not allowed") : new Problem(404, "not-found", "Not found", "See https://api.retroholidays.in/v1/docs.");
      }
      if (route.scope && !key.scopes.includes(route.scope)) throw new Problem(403, "missing-scope", "This key cannot do that", `It needs the "${route.scope}" scope.`);

      const minute = Math.floor(now.getTime() / 60_000);
      const day = now.toISOString().slice(0, 10);
      const used = await deps.store.hit(key.keyId, minute, day, Boolean(route.quote));
      const limits = { "x-ratelimit-limit": String(key.partner.ratePerMinute), "x-ratelimit-remaining": String(Math.max(0, key.partner.ratePerMinute - used.minute)) };
      Object.assign(base, limits);
      if (used.minute > key.partner.ratePerMinute) {
        throw new Problem(429, "rate-limited", "Too many requests", `At most ${key.partner.ratePerMinute} a minute.`, undefined, { "retry-after": String(60 - now.getUTCSeconds()) });
      }
      if (route.quote && used.dayQuotes > key.partner.quotaPerDay) {
        throw new Problem(429, "quota-exceeded", "Daily quote quota reached", `At most ${key.partner.quotaPerDay} quotes a day; it resets at 00:00 UTC.`);
      }

      // A retried POST with the same Idempotency-Key gets the first answer, not a second quote.
      const idem = request.method === "POST" ? request.headers.get("idempotency-key") : null;
      if (idem) {
        const seen = await deps.store.getIdempotent(key.partner.id, `${path}:${idem}`);
        if (seen) return new Response(seen.body, { status: seen.status, headers: { "content-type": "application/json; charset=utf-8", "idempotent-replay": "true", ...base, ...corsFor(request, key) } });
      }
      const match = route.pattern.exec(path)!;
      const body = await route.handle({ request, url, key, params: match.slice(1), deps, now });
      const status = request.method === "POST" ? (CREATED.has(path) || path.endsWith("/booking-requests") ? 201 : 200) : 200;
      const text = JSON.stringify(body);
      if (idem) await deps.store.putIdempotent(key.partner.id, `${path}:${idem}`, status, text);
      return new Response(text, { status, headers: { "content-type": "application/json; charset=utf-8", ...base, ...corsFor(request, key) } });
    } catch (e) {
      const p = e instanceof Problem ? e : new Problem(500, "internal", "Something went wrong", "Quote the request id to Retro Holidays.");
      if (!(e instanceof Problem)) console.error(requestId, e);
      const res = problem(p, requestId);
      for (const [k, v] of Object.entries({ ...base, ...p.headers, ...corsFor(request, key) })) res.headers.set(k, v);
      return res;
    }
  };
}
