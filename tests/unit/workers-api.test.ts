import { afterEach, describe, expect, it, beforeEach, vi } from "vitest";
import worker from "@/workers/api/src/index";
import type { Env } from "@/workers/api/src/http";
import { cheapestOffer, isSerpExhausted, occupanciesFor, partyFromQuery } from "@/workers/api/src/live-rates";

/**
 * A stand-in for D1 that records what was bound, so the handlers can be tested
 * without a database. Only the surface the Worker actually uses is modelled.
 */
type Executed = { sql: string; values: unknown[] };

function fakeDb(rows: Record<string, unknown>[] = []) {
  const executed: Executed[] = [];

  const database = {
    prepare(sql: string) {
      let bound: unknown[] = [];
      const statement = {
        bind(...values: unknown[]) {
          bound = values;
          return statement;
        },
        async run() {
          executed.push({ sql, values: bound });
          return { results: [], success: true, meta: {} };
        },
        async first() {
          executed.push({ sql, values: bound });
          return rows.length ? rows[0] : null;
        },
        async all() {
          executed.push({ sql, values: bound });
          return { results: rows, success: true, meta: {} };
        },
      };
      return statement;
    },
  };

  return { database: database as unknown as D1Database, executed };
}

const ctx: ExecutionContext = {
  waitUntil() {},
  passThroughOnException() {},
};

function env(over: Partial<Env> = {}): Env {
  return { DB: fakeDb().database, ENVIRONMENT: "test", ...over };
}

function post(path: string, body: unknown, headers: Record<string, string> = {}) {
  const payload = JSON.stringify(body);
  return new Request(`https://example.com${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: payload,
  });
}

describe("backend worker routing", () => {
  it("answers health without touching the database", async () => {
    const res = await worker.fetch(new Request("https://example.com/api/health"), env(), ctx);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; environment: string };
    expect(body.ok).toBe(true);
    expect(body.environment).toBe("test");
  });

  it("serves the same routes with and without the /api prefix", async () => {
    // The frontend forwards the full path over the service binding; on its own
    // workers.dev URL the Worker is mounted at the root.
    const withPrefix = await worker.fetch(new Request("https://x.dev/api/health"), env(), ctx);
    const without = await worker.fetch(new Request("https://x.dev/health"), env(), ctx);
    expect(withPrefix.status).toBe(200);
    expect(without.status).toBe(200);
  });

  it("404s an unknown route", async () => {
    const res = await worker.fetch(new Request("https://example.com/api/nope"), env(), ctx);
    expect(res.status).toBe(404);
  });

  it("rejects a write on the wrong method", async () => {
    const res = await worker.fetch(new Request("https://example.com/api/enquiries"), env(), ctx);
    expect(res.status).toBe(405);
    expect(((await res.json()) as { code: string }).code).toBe("METHOD_NOT_ALLOWED");
  });
});

describe("enquiries", () => {
  let db: ReturnType<typeof fakeDb>;

  beforeEach(() => {
    db = fakeDb();
  });

  it("stores a valid enquiry", async () => {
    const res = await worker.fetch(
      post("/api/enquiries", { name: "Asha", email: "asha@example.com", notes: "Kerala in March" }),
      env({ DB: db.database }),
      ctx,
    );
    expect(res.status).toBe(201);
    const body = (await res.json()) as { ok: boolean; id: string };
    expect(body.ok).toBe(true);
    expect(body.id).toBeTruthy();

    // The lead is written once; the staff push that follows only reads devices.
    const writes = db.executed.filter((q) => q.sql.includes("INSERT INTO enquiry"));
    expect(writes).toHaveLength(1);
    expect(writes[0].values).toContain("Asha");
  });

  it("requires a name", async () => {
    const res = await worker.fetch(
      post("/api/enquiries", { email: "a@b.com" }),
      env({ DB: db.database }),
      ctx,
    );
    expect(res.status).toBe(400);
    expect(db.executed).toHaveLength(0);
  });

  it("requires some way to reply", async () => {
    // A lead with neither an email nor a phone number cannot be followed up,
    // so it is worse than no lead — it looks like one.
    const res = await worker.fetch(
      post("/api/enquiries", { name: "Asha" }),
      env({ DB: db.database }),
      ctx,
    );
    expect(res.status).toBe(400);
    expect(db.executed).toHaveLength(0);
  });

  it("silently drops anything that fills the honeypot", async () => {
    const res = await worker.fetch(
      post("/api/enquiries", { name: "Bot", email: "b@b.com", company: "Acme" }),
      env({ DB: db.database }),
      ctx,
    );
    // 202 rather than an error, so a bot learns nothing from the response.
    expect(res.status).toBe(202);
    expect(db.executed).toHaveLength(0);
  });

  it("does not trust a caller-supplied source", async () => {
    await worker.fetch(
      post("/api/enquiries", { name: "Asha", phone: "+91", source: "'; DROP TABLE enquiry; --" }),
      env({ DB: db.database }),
      ctx,
    );
    expect(db.executed[0].values).toContain("contact-form");
  });

  it("binds values rather than interpolating them", async () => {
    await worker.fetch(
      post("/api/enquiries", { name: "Robert'); DROP TABLE enquiry;--", phone: "+91" }),
      env({ DB: db.database }),
      ctx,
    );
    // The name reaches the database as a bound parameter, never as SQL.
    expect(db.executed[0].sql).not.toContain("DROP TABLE");
    expect(db.executed[0].values).toContain("Robert'); DROP TABLE enquiry;--");
  });

  it("rejects an oversized body", async () => {
    const res = await worker.fetch(
      post("/api/enquiries", { name: "Asha", phone: "+91", notes: "x".repeat(200_000) }),
      env({ DB: db.database }),
      ctx,
    );
    expect(res.status).toBe(400);
    expect(db.executed).toHaveLength(0);
  });
});

describe("quotes", () => {
  it("saves a quote request and returns its id", async () => {
    const db = fakeDb();
    const res = await worker.fetch(
      post("/api/quotes", {
        request: { placeIds: ["cairo"], nights: 4, startDate: "2026-11-05" },
        totals: { total: 200000, perPerson: 100000 },
        datasetVersion: "2026-09-18T00:00:00.000Z",
      }),
      env({ DB: db.database }),
      ctx,
    );
    expect(res.status).toBe(201);
    expect(db.executed[0].sql).toContain("INSERT INTO quote");
    expect(db.executed[0].values).toContain("cairo");
  });

  it("refuses a quote with no itinerary", async () => {
    const db = fakeDb();
    const res = await worker.fetch(
      post("/api/quotes", { request: { nights: 4 }, totals: { total: 1, perPerson: 1 } }),
      env({ DB: db.database }),
      ctx,
    );
    expect(res.status).toBe(400);
    expect(db.executed).toHaveLength(0);
  });

  it("reopens a saved quote", async () => {
    const db = fakeDb([
      {
        id: "abc",
        created_at: "2026-09-18T00:00:00.000Z",
        request: JSON.stringify({ placeIds: ["cairo"], nights: 4 }),
        total_inr: 200000,
        per_person_inr: 100000,
        dataset_version: "v1",
      },
    ]);
    const res = await worker.fetch(
      new Request("https://example.com/api/quotes/abc"),
      env({ DB: db.database }),
      ctx,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { request: { placeIds: string[] } };
    expect(body.request.placeIds).toEqual(["cairo"]);
  });

  it("404s an unknown quote id", async () => {
    const res = await worker.fetch(
      new Request("https://example.com/api/quotes/missing"),
      env({ DB: fakeDb([]).database }),
      ctx,
    );
    expect(res.status).toBe(404);
  });
});

describe("live rates degrade without keys", () => {
  it("returns an empty result rather than failing", async () => {
    // The whole layer is optional: with no upstream keys the quotation falls
    // back to the compiled card, so this must never error.
    const res = await worker.fetch(
      new Request("https://example.com/api/live-rates?origin=DEL"),
      env(),
      ctx,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { rates: unknown[] };
    expect(body.rates).toEqual([]);
  });
});

describe("hotel search party", () => {
  it("puts three adults in one room when asked", () => {
    expect(occupanciesFor({ adults: 3, childAges: [], rooms: 1 })).toEqual([{ adults: 3 }]);
  });

  it("keeps two adults and a child together in one room", () => {
    expect(occupanciesFor({ adults: 2, childAges: [9], rooms: 1 })).toEqual([
      { adults: 2, children: [9] },
    ]);
  });

  it("gives every room an adult and never more rooms than adults", () => {
    const rooms = occupanciesFor({ adults: 2, childAges: [4, 6], rooms: 5 });
    expect(rooms).toHaveLength(2);
    expect(rooms.every((r) => r.adults >= 1)).toBe(true);
  });

  it("defaults to a couple in a room, and reads the party from the query", () => {
    expect(partyFromQuery(new URLSearchParams())).toEqual({ adults: 2, childAges: [], rooms: 1 });
    expect(partyFromQuery(new URLSearchParams("adults=4&childAges=7,2&rooms=3"))).toEqual({
      adults: 4, childAges: [7, 2], rooms: 3,
    });
  });
});

describe("cors", () => {
  it("does not echo an origin that was not allow-listed", async () => {
    const res = await worker.fetch(
      new Request("https://example.com/api/health", { headers: { Origin: "https://evil.example" } }),
      env({ ALLOWED_ORIGINS: "https://good.example" }),
      ctx,
    );
    expect(res.headers.get("Access-Control-Allow-Origin")).toBeNull();
  });

  it("echoes an allow-listed origin", async () => {
    const res = await worker.fetch(
      new Request("https://example.com/api/health", { headers: { Origin: "https://good.example" } }),
      env({ ALLOWED_ORIGINS: "https://good.example,http://localhost:3000" }),
      ctx,
    );
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("https://good.example");
  });

  it("never allows a wildcard, since these endpoints write", async () => {
    const res = await worker.fetch(
      new Request("https://example.com/api/health", { headers: { Origin: "https://x.example" } }),
      env({ ALLOWED_ORIGINS: "*" }),
      ctx,
    );
    expect(res.headers.get("Access-Control-Allow-Origin")).not.toBe("*");
  });
});

describe("hotel live-rate wiring", () => {
  it("covers every country the catalogue prices", async () => {
    const core = JSON.parse(
      (await import("node:fs")).readFileSync("public/atlas/core.json", "utf8"),
    ) as { countries: { iso3: string | null }[] };
    const { ISO3_TO_ISO2 } = await import("@retro/core/atlas/iso");
    for (const c of core.countries) if (c.iso3) expect(ISO3_TO_ISO2[c.iso3]).toMatch(/^[A-Z]{2}$/);
  });
});

describe("live airfare from Google Flights", () => {
  const day = 86_400_000;
  const iso = (offsetDays: number) => new Date(Date.now() + offsetDays * day).toISOString().slice(0, 10);
  const query = (extra: Record<string, string> = {}) => {
    const outbound = iso(40);
    return new URLSearchParams({
      origin: "CCU", destinationIata: "BKK", month: outbound.slice(0, 7), carrier: "FSC",
      fareKey: "south-east-asia-thailand", outbound, inbound: iso(47), cabin: "Business", ...extra,
    });
  };
  const offers = {
    best_flights: [
      { price: 31000, flights: [{ flight_number: "TG 314" }] },
      { price: 26000, flights: [{ flight_number: "6E 1089" }] },
    ],
    other_flights: [{ price: 29500, flights: [{ flight_number: "AI 332" }, { flight_number: "AI 111" }] }],
  };

  afterEach(() => vi.unstubAllGlobals());

  it("picks the cheapest fare Google Flights lists, whatever the airline", () => {
    const all = [...offers.best_flights, ...offers.other_flights];
    // The 6E fare is on screen, so it is the price: a full-service traveller is not quoted the 29,500 above it.
    expect(cheapestOffer(all)).toEqual({ price: 26000, lowCost: true });
    expect(cheapestOffer([{ price: 40000, flights: [{ flight_number: "TG 1" }] }])).toEqual({ price: 40000, lowCost: false });
    // A mixed itinerary is low-cost only if every leg is (XJ is Thai AirAsia X).
    expect(cheapestOffer([{ price: 1, flights: [{ flight_number: "FD 121" }, { flight_number: "XJ 606" }] }])).toEqual({ price: 1, lowCost: true });
    expect(cheapestOffer([{ price: 1, flights: [{ flight_number: "6E 1" }, { flight_number: "TG 2" }] }])?.lowCost).toBe(false);
    expect(cheapestOffer([{ price: 0 }, { price: undefined }])).toBeNull();
    expect(cheapestOffer([])).toBeNull();
  });

  it("searches the exact dates and cabin and tags the fare as live from Google Flights", async () => {
    const fetchMock = vi.fn(async (_url: string) => new Response(JSON.stringify(offers), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const q = query();
    const res = await worker.fetch(new Request(`https://example.com/api/live-rates?${q}`), env({ SERP_API: "key" }), ctx);
    const body = (await res.json()) as { rates: { key: string; inr: number; provider: string; lowCost?: boolean }[] };

    expect(body.rates).toHaveLength(1);
    expect(body.rates[0]).toMatchObject({ key: "CCU:south-east-asia-thailand:FSC", inr: 26000, provider: "google-flights", lowCost: true });
    const called = new URL(fetchMock.mock.calls[0][0]);
    expect(called.hostname).toBe("serpapi.com");
    expect(called.searchParams.get("outbound_date")).toBe(q.get("outbound"));
    expect(called.searchParams.get("return_date")).toBe(q.get("inbound"));
    expect(called.searchParams.get("travel_class")).toBe("3");
    expect(called.searchParams.get("adults")).toBe("1");
    expect(called.searchParams.get("currency")).toBe("INR");
  });

  describe("a metro with two airports", () => {
    const leg = (flight_number: string, arrival: string) => ({ flight_number, arrival_airport: { id: arrival } });
    const metroOffers = {
      best_flights: [{ price: 35067, flights: [leg("FD 121", "DMK")] }],
      other_flights: [
        { price: 26650, flights: [leg("VZ 771", "BKK")] },
        { price: 43652, flights: [leg("6E 6138", "HYD"), leg("6E 1509", "BKK")] },
      ],
    };

    it("reports where the cheapest offer lands, from the last leg of the journey", () => {
      expect(cheapestOffer([...metroOffers.best_flights, ...metroOffers.other_flights])).toMatchObject({ price: 26650, airport: "BKK" });
      expect(cheapestOffer([{ price: 43652, flights: metroOffers.other_flights[1].flights }])?.airport).toBe("BKK");
      expect(cheapestOffer([{ price: 5, flights: [{ flight_number: "TG 1" }] }])?.airport).toBeUndefined();
    });

    it("searches both airports in one billed call and names the airport of the cheapest fare", async () => {
      const fetchMock = vi.fn(async (_url: string) => new Response(JSON.stringify(metroOffers), { status: 200 }));
      vi.stubGlobal("fetch", fetchMock);
      const res = await worker.fetch(new Request(`https://example.com/api/live-rates?${query({ destinationIata: "BKK,DMK", cabin: "Economy" })}`), env({ SERP_API: "key" }), ctx);
      const body = (await res.json()) as { rates: { inr: number; airportIata?: string }[] };
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(new URL(fetchMock.mock.calls[0][0]).searchParams.get("arrival_id")).toBe("BKK,DMK");
      expect(body.rates[0]).toMatchObject({ inr: 26650, airportIata: "BKK" });
    });

    it("lets the cheaper airport win when it is the other one", async () => {
      const dmkCheaper = { best_flights: [{ price: 18000, flights: [leg("FD 121", "DMK")] }], other_flights: metroOffers.other_flights };
      vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(dmkCheaper), { status: 200 })));
      const res = await worker.fetch(new Request(`https://example.com/api/live-rates?${query({ destinationIata: "BKK,DMK", cabin: "Economy" })}`), env({ SERP_API: "key" }), ctx);
      expect(((await res.json()) as { rates: { airportIata?: string }[] }).rates[0].airportIata).toBe("DMK");
    });

    it("never reports an airport that was not searched", async () => {
      const stray = { best_flights: [{ price: 9000, flights: [leg("XX 1", "UTP")] }] };
      vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(stray), { status: 200 })));
      const res = await worker.fetch(new Request(`https://example.com/api/live-rates?${query({ destinationIata: "BKK,DMK", cabin: "Economy" })}`), env({ SERP_API: "key" }), ctx);
      const rate = ((await res.json()) as { rates: { inr: number; airportIata?: string }[] }).rates[0];
      expect(rate.inr).toBe(9000);
      expect(rate.airportIata).toBeUndefined();
    });

    it("rejects a malformed or oversized airport list before any billed search", async () => {
      const fetchMock = vi.fn(async () => new Response(JSON.stringify(metroOffers), { status: 200 }));
      vi.stubGlobal("fetch", fetchMock);
      for (const destinationIata of ["BKK,DM", "bkk,dmk", "BKK,,DMK", "AAA,BBB,CCC,DDD,EEE", "BKK;DMK"]) {
        const res = await worker.fetch(new Request(`https://example.com/api/live-rates?${query({ destinationIata })}`), env({ SERP_API: "key" }), ctx);
        expect(((await res.json()) as { rates: unknown[] }).rates).toEqual([]);
      }
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  it("falls back to no rate, not an error, when SerpApi fails", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("nope", { status: 500 })));
    const res = await worker.fetch(new Request(`https://example.com/api/live-rates?${query()}`), env({ SERP_API: "key" }), ctx);
    expect(res.status).toBe(200);
    expect(((await res.json()) as { rates: unknown[] }).rates).toEqual([]);
  });

  it("never answers a premium or business search with the Economy monthly fare", async () => {
    const calls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      calls.push(new URL(url).hostname);
      return url.includes("travelpayouts")
        ? new Response(JSON.stringify({ data: [{ price: 18000, airline: "AI" }] }), { status: 200 })
        : new Response("nope", { status: 500 }); // SerpApi has nothing for these dates
    }));
    const ask = async (cabin: string) => {
      calls.length = 0;
      const res = await worker.fetch(new Request(`https://example.com/api/live-rates?${query({ cabin })}`), env({ SERP_API: "key", TRAVELPAYOUTS_TOKEN: "t" }), ctx);
      return ((await res.json()) as { rates: { inr: number }[] }).rates;
    };

    expect(await ask("Business")).toEqual([]);
    expect(await ask("Premium Economy")).toEqual([]);
    expect(calls).not.toContain("api.travelpayouts.com");
    // Economy is the class that data describes, so it may still stand in.
    expect((await ask("Economy")).map((r) => r.inr)).not.toEqual([]);
  });

  it("does not spend a billed search on dates that cannot be booked", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(offers), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    for (const bad of [
      { outbound: iso(-3), inbound: iso(4), month: iso(-3).slice(0, 7) }, // in the past
      { outbound: iso(500), inbound: iso(507), month: iso(500).slice(0, 7) }, // beyond what is on sale
      { outbound: iso(40), inbound: iso(39) }, // returns before it leaves
      { cabin: "First" },
    ] as Record<string, string>[]) {
      const res = await worker.fetch(new Request(`https://example.com/api/live-rates?${query(bad)}`), env({ SERP_API: "key" }), ctx);
      expect(((await res.json()) as { rates: unknown[] }).rates).toEqual([]);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("does not let a failed search stick to the route for hours", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("nope", { status: 500 })));
    const res = await worker.fetch(new Request(`https://example.com/api/live-rates?${query()}`), env({ SERP_API: "key" }), ctx);
    const maxAge = Number(/max-age=(\d+)/.exec(res.headers.get("Cache-Control") ?? "")?.[1]);
    expect(maxAge).toBeGreaterThan(0);
    expect(maxAge).toBeLessThanOrEqual(600);
  });

  it("prices a trip that leaves today", async () => {
    const fetchMock = vi.fn(async (_url: string) => new Response(JSON.stringify(offers), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const res = await worker.fetch(
      new Request(`https://example.com/api/live-rates?${query({ outbound: iso(0), inbound: iso(7), month: iso(0).slice(0, 7) })}`),
      env({ SERP_API: "key" }),
      ctx,
    );
    expect(((await res.json()) as { rates: unknown[] }).rates).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("stops billing searches once the daily budget is spent", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(offers), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    // The counter reports 6 searches today against a limit of 5.
    const spent = { DB: fakeDb([{ n: 6 }]).database, ENVIRONMENT: "test", SERP_API: "key", SERP_DAILY_LIMIT: "5" } as Env;
    const res = await worker.fetch(new Request(`https://example.com/api/live-rates?${query()}`), spent, ctx);
    expect(res.status).toBe(200);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  describe("SerpApi first, Travelpayouts when it is exhausted", () => {
    const economy = (extra: Record<string, string> = {}) => query({ cabin: "Economy", ...extra });
    const fakeKv = () => {
      const store = new Map<string, string>();
      const kv = {
        async get(key: string, type?: string) {
          const v = store.get(key);
          return v == null ? null : type === "json" ? JSON.parse(v) : v;
        },
        async put(key: string, value: string) {
          store.set(key, value);
        },
      };
      return { kv: kv as unknown as KVNamespace, store };
    };
    const travelpayouts = { data: [{ price: 24000, airline: "TG" }, { price: 19000, airline: "6E" }] };

    it("detects an out-of-searches answer from SerpApi", () => {
      expect(isSerpExhausted(429)).toBe(true);
      expect(isSerpExhausted(200, "Your account has run out of searches.")).toBe(true);
      expect(isSerpExhausted(200, "Google Flights hasn't returned any results for this query.")).toBe(false);
      expect(isSerpExhausted(500)).toBe(false);
    });

    it("answers with the Travelpayouts fare when SerpApi is out of searches, and skips SerpApi for a while", async () => {
      const hosts: string[] = [];
      vi.stubGlobal("fetch", vi.fn(async (url: string) => {
        hosts.push(new URL(url).hostname);
        return url.includes("serpapi")
          ? new Response(JSON.stringify({ error: "Your account has run out of searches." }), { status: 429 })
          : new Response(JSON.stringify(travelpayouts), { status: 200 });
      }));
      const { kv, store } = fakeKv();
      const keys = env({ SERP_API: "key", TRAVELPAYOUTS_TOKEN: "t", RATE_CACHE: kv });

      const first = await worker.fetch(new Request(`https://example.com/api/live-rates?${economy()}`), keys, ctx);
      const rate = ((await first.json()) as { rates: { inr: number; provider: string }[] }).rates[0];
      expect(rate).toMatchObject({ inr: 19000, provider: "travelpayouts" });
      expect(hosts).toEqual(["serpapi.com", "api.travelpayouts.com"]);
      expect(store.has("serp:exhausted")).toBe(true);

      // Another route: SerpApi is not asked again while it is marked exhausted.
      hosts.length = 0;
      await worker.fetch(new Request(`https://example.com/api/live-rates?${economy({ destinationIata: "SIN", fareKey: "south-east-asia-singapore" })}`), keys, ctx);
      expect(hosts).toEqual(["api.travelpayouts.com"]);
    });

    it("does not mark SerpApi exhausted for an ordinary failure", async () => {
      vi.stubGlobal("fetch", vi.fn(async (url: string) =>
        url.includes("serpapi")
          ? new Response(JSON.stringify({ error: "Google Flights hasn't returned any results for this query." }), { status: 200 })
          : new Response(JSON.stringify(travelpayouts), { status: 200 })));
      const { kv, store } = fakeKv();
      await worker.fetch(new Request(`https://example.com/api/live-rates?${economy()}`), env({ SERP_API: "key", TRAVELPAYOUTS_TOKEN: "t", RATE_CACHE: kv }), ctx);
      expect(store.has("serp:exhausted")).toBe(false);
    });

    it("takes the cheapest fallback fare whoever flies it, as Google Flights would", async () => {
      vi.stubGlobal("fetch", vi.fn(async (url: string) =>
        url.includes("serpapi")
          ? new Response("nope", { status: 500 })
          : new Response(JSON.stringify(travelpayouts), { status: 200 })));
      // A full-service traveller is still quoted the cheaper low-cost fare that is on sale.
      const res = await worker.fetch(new Request(`https://example.com/api/live-rates?${economy({ carrier: "FSC" })}`), env({ SERP_API: "key", TRAVELPAYOUTS_TOKEN: "t" }), ctx);
      const rate = ((await res.json()) as { rates: { inr: number; lowCost?: boolean; key: string }[] }).rates[0];
      expect(rate).toMatchObject({ inr: 19000, lowCost: true, key: "CCU:south-east-asia-thailand:FSC" });
    });
  });

  it("keeps the browser copy of a live fare short", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(offers), { status: 200 })));
    const res = await worker.fetch(new Request(`https://example.com/api/live-rates?${query()}`), env({ SERP_API: "key" }), ctx);
    const maxAge = Number(/max-age=(\d+)/.exec(res.headers.get("Cache-Control") ?? "")?.[1]);
    expect(maxAge).toBeLessThanOrEqual(600);
  });
  describe("fli first for Economy, SerpApi for everything else", () => {
    const economy = (extra: Record<string, string> = {}) => query({ cabin: "Economy", ...extra });
    const fliOffers = { offers: [{ price: 21000, flights: [{ flight_number: "6E 1089", airline: "IndiGo", arrival_airport: { id: "BKK", time: "2027-01-20 19:00" } }] }] };
    const cfg = (over: Partial<Env> = {}) => env({ FLI_URL: "https://fli.example.com", FLI_TOKEN: "tok", SERP_API: "key", ...over });
    const fakeKv = () => {
      const store = new Map<string, string>();
      const kv = {
        async get(key: string, type?: string) {
          const v = store.get(key);
          return v == null ? null : type === "json" ? JSON.parse(v) : v;
        },
        async put(key: string, value: string) {
          store.set(key, value);
        },
      };
      return { kv: kv as unknown as KVNamespace, store };
    };
    const call = (q: URLSearchParams, e: Env) => worker.fetch(new Request(`https://example.com/api/live-rates?${q}`), e, ctx);
    const rateOf = async (res: Response) =>
      ((await res.json()) as { rates: { inr: number; provider: string; via?: string; lowCost?: boolean }[] }).rates[0];

    afterEach(() => vi.unstubAllGlobals());

    it("answers an Economy round trip from fli, with the token, and never bills SerpApi", async () => {
      const seen: { host: string; auth: string | null; params: URLSearchParams }[] = [];
      vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
        const u = new URL(url);
        seen.push({ host: u.hostname, auth: new Headers(init?.headers).get("Authorization"), params: u.searchParams });
        return new Response(JSON.stringify(fliOffers), { status: 200 });
      }));
      const rate = await rateOf(await call(economy(), cfg()));
      expect(rate).toMatchObject({ inr: 21000, provider: "google-flights", via: "fli", lowCost: true });
      expect(seen.map((s) => s.host)).toEqual(["fli.example.com"]);
      expect(seen[0].auth).toBe("Bearer tok");
      expect(Object.fromEntries(seen[0].params)).toMatchObject({ origin: "CCU", destination: "BKK", cabin: "economy", adults: "1" });
    });

    it("falls back to SerpApi when fli errors, wakes it, and leaves it alone for a while", async () => {
      const hosts: string[] = [];
      const paths: string[] = [];
      vi.stubGlobal("fetch", vi.fn(async (url: string) => {
        const host = new URL(url).hostname;
        hosts.push(host);
        paths.push(new URL(url).pathname);
        return host === "fli.example.com" ? new Response("boom", { status: 502 }) : new Response(JSON.stringify(offers), { status: 200 });
      }));
      const { kv, store } = fakeKv();
      const e = cfg({ RATE_CACHE: kv });
      const rate = await rateOf(await call(economy(), e));
      expect(rate).toMatchObject({ inr: 26000, provider: "google-flights", via: "serpapi" });
      // The failed search, a wake-up ping for a host that may have been asleep, then SerpApi.
      expect(hosts).toEqual(["fli.example.com", "fli.example.com", "serpapi.com"]);
      expect(paths.slice(0, 2)).toEqual(["/search", "/health"]);
      expect(store.has("fli:down")).toBe(true);
      // Another route: fli is marked down, so it is not asked again.
      hosts.length = 0;
      await call(economy({ destinationIata: "SIN", fareKey: "south-east-asia-singapore" }), e);
      expect(hosts).toEqual(["serpapi.com"]);
    });

    it("falls back to SerpApi when fli cannot be reached at all", async () => {
      vi.stubGlobal("fetch", vi.fn(async (url: string) => {
        if (new URL(url).hostname === "fli.example.com") throw new TypeError("fetch failed");
        return new Response(JSON.stringify(offers), { status: 200 });
      }));
      expect(await rateOf(await call(economy(), cfg()))).toMatchObject({ via: "serpapi" });
    });

    it("asks SerpApi when fli has no flights, without marking fli down", async () => {
      const hosts: string[] = [];
      vi.stubGlobal("fetch", vi.fn(async (url: string) => {
        const host = new URL(url).hostname;
        hosts.push(host);
        return host === "fli.example.com" ? new Response("no priced flights", { status: 404 }) : new Response(JSON.stringify(offers), { status: 200 });
      }));
      const { kv, store } = fakeKv();
      expect(await rateOf(await call(economy(), cfg({ RATE_CACHE: kv })))).toMatchObject({ via: "serpapi" });
      expect(hosts).toEqual(["fli.example.com", "serpapi.com"]);
      expect(store.has("fli:down")).toBe(false);
    });

    it.each(["Business", "Premium Economy"])("never sends a %s search to fli", async (cabin) => {
      const hosts: string[] = [];
      vi.stubGlobal("fetch", vi.fn(async (url: string) => {
        hosts.push(new URL(url).hostname);
        return new Response(JSON.stringify(offers), { status: 200 });
      }));
      expect(await rateOf(await call(query({ cabin }), cfg()))).toMatchObject({ inr: 26000, via: "serpapi" });
      expect(hosts).toEqual(["serpapi.com"]);
    });

    it("sends an open-jaw (multi-city) search to SerpApi only", async () => {
      const hosts: string[] = [];
      vi.stubGlobal("fetch", vi.fn(async (url: string) => {
        hosts.push(new URL(url).hostname);
        return new Response(JSON.stringify(offers), { status: 200 });
      }));
      await call(economy({ returnFrom: "SIN" }), cfg());
      expect(hosts).toEqual(["serpapi.com"]);
    });

    it("behaves exactly as before when fli is not configured", async () => {
      const hosts: string[] = [];
      vi.stubGlobal("fetch", vi.fn(async (url: string) => {
        hosts.push(new URL(url).hostname);
        return new Response(JSON.stringify(offers), { status: 200 });
      }));
      await call(economy(), env({ SERP_API: "key" }));
      expect(hosts).toEqual(["serpapi.com"]);
    });
  });
});
