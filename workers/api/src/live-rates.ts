/**
 * Live-rate proxy — the second-level check over the compiled rate card.
 *
 * Moved here from `functions/api/live-rates.ts` when the deployment split into
 * a frontend and a backend Worker; the logic is unchanged. It runs server-side
 * so API keys stay off the client, and both upstreams stay optional: with no
 * keys configured this returns an empty result and the quotation falls back to
 * the compiled baseline, so the site works identically without any integration.
 *
 * Responses are cached (KV when bound) because both providers ask callers to
 * cache rather than hammer them, and because it keeps the free tiers
 * comfortable.
 */
import type { Env } from "./http";
import { json } from "./http";
import { limitByIp, overLimit } from "./rate-limit";

export type LiveRate = {
  component: "flight" | "hotel";
  key: string;
  inr: number;
  fetchedAt: string;
  /** `google-flights` is exact for the traveller's dates and cabin; `travelpayouts` is a cached monthly minimum. */
  provider?: "google-flights" | "travelpayouts";
  /** Google Flights fares only: which source read it. `fli` is the free Python service, `serpapi` the billed API. */
  via?: "fli" | "serpapi";
  /** Whether the cheapest fare is on low-cost airlines, so the quote can name it truthfully. */
  lowCost?: boolean;
  /** Google Flights only: the airport the cheapest fare lands at, which matters when a metro's airports were searched together. */
  airportIata?: string;
  /** Domestic port searches only: the flights behind the fare, so the planner can pick one that lands in time. */
  offers?: FlightOffer[];
};

/** A listed flight to the searched airport; clock times in minutes after midnight. `inr` is the round-trip fare for one adult. */
export type FlightOffer = {
  inr: number;
  departsMin: number;
  arrivesMin: number;
  arrivesDayOffset: number;
  airline?: string;
  stops: number;
};

const CACHE_SECONDS = 6 * 60 * 60;
/** An empty answer is remembered briefly, so a route with no data does not hit the paid upstream on every keystroke. */
const EMPTY_CACHE_SECONDS = 15 * 60;
const UPSTREAM_TIMEOUT_MS = 8000;
/** A flight is worth waiting for: Google Flights searches routinely take 5 to 10 seconds. */
const FLIGHT_TIMEOUT_MS = 20_000;
/**
 * Fares move through the day and a SerpApi search is billed, so a fare is
 * reused for a couple of hours: fresh enough to be what anyone sees, cheap
 * enough that the same route does not cost a search per visitor.
 */
const FLIGHT_CACHE_SECONDS = 2 * 60 * 60;
/** The monthly Travelpayouts fare stands in when Google Flights gave nothing: keep it only briefly. */
const FALLBACK_FLIGHT_CACHE_SECONDS = 15 * 60;
const FLIGHT_BROWSER_SECONDS = 10 * 60;
const EMPTY_BROWSER_SECONDS = 5 * 60;
/** Google Flights sells about eleven months ahead. */
const MAX_DAYS_AHEAD = 330;

/** Google Flights searches the Worker may bill per day, across all visitors. `SERP_DAILY_LIMIT` overrides it. */
const DEFAULT_SERP_DAILY_LIMIT = 300;
function serpDailyLimit(env: Env): number {
  const n = Number(env.SERP_DAILY_LIMIT);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : DEFAULT_SERP_DAILY_LIMIT;
}

/**
 * SerpApi says the account is out of searches (HTTP 429, or an error naming the quota). Remembered for this
 * long so every following quote goes straight to the Travelpayouts fallback instead of waiting on a search
 * that cannot succeed; after it, SerpApi is asked again in case the plan renewed or was topped up.
 */
const SERP_EXHAUSTED_SECONDS = 60 * 60;
const SERP_EXHAUSTED_KEY = "serp:exhausted";

/** Thrown when SerpApi refuses a search for want of credit, so the caller can mark it exhausted. */
export class SerpExhaustedError extends Error {}

export function isSerpExhausted(status: number, error?: string): boolean {
  if (status === 429) return true;
  return typeof error === "string" && /run out of searches|out of searches|searches? (?:limit|quota)|plan.*(?:limit|exceeded)/i.test(error);
}

async function serpMarkedExhausted(env: Env): Promise<boolean> {
  if (!env.RATE_CACHE) return false;
  try {
    return (await env.RATE_CACHE.get(SERP_EXHAUSTED_KEY)) != null;
  } catch {
    return false;
  }
}

async function markSerpExhausted(env: Env): Promise<void> {
  if (!env.RATE_CACHE) return;
  try {
    await env.RATE_CACHE.put(SERP_EXHAUSTED_KEY, new Date().toISOString(), { expirationTtl: SERP_EXHAUSTED_SECONDS });
  } catch {
    /* best effort: without the flag each search simply asks SerpApi first */
  }
}

/** Carriers that price as low-cost, so the engine can honour the LCC/FSC choice. */
const LCC_CARRIERS = new Set([
  "6E", "SG", "QP", "IX", "G8", "AK", "D7", "FD", "TR", "JT", "QZ", "VJ",
  "5J", "Z2", "PQ", "U2", "FR", "W6", "VY", "PC", "XY", "J9", "G9", "3L",
  "XJ", "FZ", "I5", "3K", "JQ", "FY", "VZ", "XQ", "TO", "HV",
]);

async function fromCache(env: Env, key: string): Promise<LiveRate[] | null> {
  if (env.RATE_CACHE) {
    const hit = await env.RATE_CACHE.get(key, "json");
    return (hit as LiveRate[] | null) ?? null;
  }
  return null;
}

/**
 * How long an answer may be reused. A real Google Flights fare keeps for a couple
 * of hours; nothing, or only the approximate monthly fare, is retried soon, so a
 * transient SerpApi failure does not pin a route to the static or monthly price.
 */
function ttlSeconds(rates: LiveRate[]): number {
  if (!rates.length) return EMPTY_CACHE_SECONDS;
  const flights = rates.filter((r) => r.component === "flight");
  if (flights.some((r) => r.provider === "google-flights")) return FLIGHT_CACHE_SECONDS;
  return flights.length ? FALLBACK_FLIGHT_CACHE_SECONDS : CACHE_SECONDS;
}

/** The browser and edge copy is kept short: the Worker's own cache already absorbs repeat searches. */
function browserCacheSeconds(rates: LiveRate[]): number {
  if (!rates.length) return EMPTY_BROWSER_SECONDS;
  return rates.some((r) => r.component === "flight") ? FLIGHT_BROWSER_SECONDS : CACHE_SECONDS;
}

async function toCache(env: Env, key: string, rates: LiveRate[]): Promise<void> {
  if (env.RATE_CACHE) {
    await env.RATE_CACHE.put(key, JSON.stringify(rates), { expirationTtl: ttlSeconds(rates) });
  }
}

export type Cabin = "Economy" | "Premium Economy" | "Business";
/** Google Flights `travel_class`: 1 economy, 2 premium economy, 3 business. */
const TRAVEL_CLASS: Record<Cabin, number> = { Economy: 1, "Premium Economy": 2, Business: 3 };

type SerpLeg = {
  flight_number?: string;
  airline?: string;
  departure_airport?: { id?: string; time?: string };
  arrival_airport?: { id?: string; time?: string };
};
type SerpOffer = { price?: number; flights?: SerpLeg[] };

const clockOf = (t?: string): { min: number; day: string } | null => {
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}):(\d{2})/.exec(t ?? "");
  return m ? { min: Number(m[2]) * 60 + Number(m[3]), day: m[1] } : null;
};

/**
 * Every priced flight with its clock times, cheapest first, one per fare and
 * arrival time. A leg whose times are missing is skipped rather than guessed.
 */
export function flightOffers(offers: SerpOffer[], limit = 15): FlightOffer[] {
  const seen = new Set<string>();
  const out: FlightOffer[] = [];
  for (const o of offers) {
    const legs = o.flights ?? [];
    if (typeof o.price !== "number" || !(o.price > 0) || !legs.length) continue;
    const dep = clockOf(legs[0].departure_airport?.time);
    const arr = clockOf(legs[legs.length - 1].arrival_airport?.time);
    if (!dep || !arr) continue;
    const offset = Math.round((Date.parse(`${arr.day}T00:00:00Z`) - Date.parse(`${dep.day}T00:00:00Z`)) / 86_400_000);
    const key = `${o.price}:${arr.min}:${offset}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      inr: o.price, departsMin: dep.min, arrivesMin: arr.min, arrivesDayOffset: Math.max(0, offset),
      ...(legs[0].airline ? { airline: legs[0].airline } : {}), stops: legs.length - 1,
    });
  }
  return out.sort((a, b) => a.inr - b.inr).slice(0, limit);
}

/**
 * The cheapest offer Google Flights lists, whatever airline sells it. This is
 * the price a person sees first on the site, and the quote is meant to match
 * it. The traveller's low-cost or full-service preference used to filter the
 * offers here, which priced a full-service traveller above the fare on screen
 * whenever a low-cost airline was cheaper (Delhi to Singapore: 22% over).
 * `lowCost` records whether every leg of that cheapest offer is low-cost (the
 * IATA code leads the flight number), so the quote can say which it is.
 */
export function cheapestOffer(offers: SerpOffer[]): { price: number; lowCost: boolean; airport?: string } | null {
  let best: SerpOffer | null = null;
  for (const o of offers) {
    if (typeof o.price !== "number" || !(o.price > 0)) continue;
    if (!best || o.price < best.price!) best = o;
  }
  if (!best) return null;
  const legs = best.flights ?? [];
  const lowCost = legs.length > 0 && legs.every((l) => LCC_CARRIERS.has((l.flight_number ?? "").split(" ")[0].toUpperCase()));
  // The last leg of the outbound journey lands at the destination airport.
  const airport = legs.length ? legs[legs.length - 1].arrival_airport?.id?.toUpperCase() : undefined;
  return { price: best.price!, lowCost, ...(airport && /^[A-Z]{3}$/.test(airport) ? { airport } : {}) };
}

/** Google Flights searches the `fli` service may be asked per day, across all visitors. `FLI_DAILY_LIMIT` overrides it. */
const DEFAULT_FLI_DAILY_LIMIT = 3000;
function fliDailyLimit(env: Env): number {
  const n = Number(env.FLI_DAILY_LIMIT);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : DEFAULT_FLI_DAILY_LIMIT;
}

/**
 * After the fli service errors or times out it is not asked again for this long, so a service that is down
 * costs one slow request per window rather than one per visitor. Kept short on purpose: free hosts put an idle
 * service to sleep and wake it on the first request (seconds on some, about a minute on others), which looks
 * exactly like an outage once. The same failure sends a wake-up ping (below), so the next window finds it awake.
 */
const FLI_DOWN_SECONDS = 2 * 60;
const FLI_DOWN_KEY = "fli:down";
const FLI_TIMEOUT_MS = 12_000;

async function fliMarkedDown(env: Env): Promise<boolean> {
  if (!env.RATE_CACHE) return false;
  try {
    return (await env.RATE_CACHE.get(FLI_DOWN_KEY)) != null;
  } catch {
    return false;
  }
}

/** Wakes a sleeping service without waiting on it: a request that outlives the search it was sent for still wakes the host. */
async function wakeFli(env: Env): Promise<void> {
  if (!env.FLI_URL) return;
  try {
    await fetch(new URL("/health", env.FLI_URL).toString(), { signal: AbortSignal.timeout(90_000) });
  } catch {
    /* best effort */
  }
}

async function markFliDown(env: Env): Promise<void> {
  if (!env.RATE_CACHE) return;
  try {
    await env.RATE_CACHE.put(FLI_DOWN_KEY, new Date().toISOString(), { expirationTtl: FLI_DOWN_SECONDS });
  } catch {
    /* best effort */
  }
}

/** Thrown when the fli service is unreachable or erroring (not when it merely has no flights), so the caller can mark it down. */
export class FliDownError extends Error {}

/**
 * The same fare, for one adult in Economy, from the free `fli` service (services/flights-fli). It answers in
 * SerpApi's shape, so the offers go through the same code. Economy, round trip or one way, only: for business
 * and premium cabins this source returned wrong or missing prices in testing, so those never come here.
 * Returns null when the service has nothing to say; throws FliDownError when it could not be reached.
 */
async function fetchFliFlight(
  env: Env,
  origin: string,
  destination: string,
  outbound: string,
  inbound: string,
  carrier: "LCC" | "FSC",
  fareKey: string,
): Promise<LiveRate | null> {
  if (!env.FLI_URL || !env.FLI_TOKEN) return null;
  const url = new URL("/search", env.FLI_URL);
  url.searchParams.set("origin", origin);
  url.searchParams.set("destination", destination);
  url.searchParams.set("outbound", outbound);
  url.searchParams.set("inbound", inbound);
  url.searchParams.set("cabin", "economy");
  url.searchParams.set("adults", "1");

  let res: Response;
  try {
    res = await fetch(url.toString(), {
      headers: { Authorization: `Bearer ${env.FLI_TOKEN}` },
      signal: AbortSignal.timeout(FLI_TIMEOUT_MS),
    });
  } catch (error) {
    throw new FliDownError(error instanceof Error ? error.message : "request failed");
  }
  // 400, 404 and 422 are answers about this search (not priceable here, no flights, unknown airport).
  if (res.status === 400 || res.status === 404 || res.status === 422) return null;
  if (!res.ok) throw new FliDownError(`HTTP ${res.status}`);

  const body = (await res.json().catch(() => null)) as { offers?: SerpOffer[] } | null;
  if (!body?.offers?.length) return null;
  return googleFlightRate(body.offers, origin, destination, carrier, fareKey, "fli");
}

/**
 * The fare Google Flights shows for this route on these dates, via SerpApi.
 * One adult is searched: `price` is the total for everyone searched, and the
 * engine scales a per-person fare to the party (children and infants pay less).
 */
async function fetchGoogleFlight(
  env: Env,
  origin: string,
  destination: string,
  outbound: string,
  inbound: string,
  cabin: Cabin,
  carrier: "LCC" | "FSC",
  fareKey: string,
  returnFrom?: string,
): Promise<LiveRate | null> {
  if (!env.SERP_API) return null;

  const url = new URL("https://serpapi.com/search.json");
  url.searchParams.set("engine", "google_flights");
  if (returnFrom) {
    // An open-jaw ticket (in to one city, home from another): Google Flights' multi-city search prices
    // both legs together, which is what the traveller pays, rather than half of two round trips.
    url.searchParams.set("type", "3");
    url.searchParams.set(
      "multi_city_json",
      JSON.stringify([
        { departure_id: origin, arrival_id: destination, date: outbound },
        { departure_id: returnFrom, arrival_id: origin, date: inbound },
      ]),
    );
  } else {
    url.searchParams.set("departure_id", origin);
    url.searchParams.set("arrival_id", destination);
    url.searchParams.set("outbound_date", outbound);
    url.searchParams.set("return_date", inbound);
    url.searchParams.set("type", "1"); // round trip
  }
  url.searchParams.set("travel_class", String(TRAVEL_CLASS[cabin]));
  url.searchParams.set("adults", "1");
  url.searchParams.set("currency", "INR");
  url.searchParams.set("gl", "in");
  url.searchParams.set("hl", "en");
  url.searchParams.set("api_key", env.SERP_API);

  const res = await fetch(url.toString(), { signal: AbortSignal.timeout(FLIGHT_TIMEOUT_MS) });
  if (!res.ok) {
    let error: string | undefined;
    try {
      error = ((await res.json()) as { error?: string }).error;
    } catch {
      /* not JSON */
    }
    if (isSerpExhausted(res.status, error)) throw new SerpExhaustedError(error ?? `HTTP ${res.status}`);
    return null;
  }
  const body = (await res.json()) as { error?: string; best_flights?: SerpOffer[]; other_flights?: SerpOffer[] };
  if (body.error) {
    if (isSerpExhausted(res.status, body.error)) throw new SerpExhaustedError(body.error);
    return null;
  }

  const all = [...(body.best_flights ?? []), ...(body.other_flights ?? [])];
  return googleFlightRate(all, origin, destination, carrier, fareKey, "serpapi");
}

/** A Google Flights fare from a list of SerpApi-shaped offers, whichever source listed them. */
function googleFlightRate(
  all: SerpOffer[],
  origin: string,
  destination: string,
  carrier: "LCC" | "FSC",
  fareKey: string,
  via: "fli" | "serpapi",
): LiveRate | null {
  const cheapest = cheapestOffer(all);
  if (cheapest == null) return null;
  const offers = fareKey.startsWith("port-") ? flightOffers(all) : [];

  return {
    component: "flight",
    key: `${origin}:${fareKey}:${carrier}`,
    inr: cheapest.price,
    fetchedAt: new Date().toISOString(),
    provider: "google-flights",
    via,
    lowCost: cheapest.lowCost,
    // Only an airport that was asked for: a stray code from upstream is not shown as the landing airport.
    ...(cheapest.airport && destination.split(",").includes(cheapest.airport) ? { airportIata: cheapest.airport } : {}),
    ...(offers.length ? { offers } : {}),
  };
}

/**
 * Cheapest cached round-trip fare for a month. Travelpayouts returns prices
 * already converted when `currency=inr` is passed.
 */
async function fetchFlight(
  env: Env,
  origin: string,
  destination: string,
  month: string,
  carrier: "LCC" | "FSC",
  fareKey: string,
): Promise<LiveRate | null> {
  if (!env.TRAVELPAYOUTS_TOKEN) return null;

  const url = new URL("https://api.travelpayouts.com/aviasales/v3/prices_for_dates");
  url.searchParams.set("origin", origin);
  url.searchParams.set("destination", destination);
  url.searchParams.set("departure_at", month);
  url.searchParams.set("one_way", "false");
  url.searchParams.set("currency", "inr");
  url.searchParams.set("sorting", "price");
  url.searchParams.set("limit", "30");

  const res = await fetch(url.toString(), {
    headers: { "X-Access-Token": env.TRAVELPAYOUTS_TOKEN },
    signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
  });
  if (!res.ok) return null;

  const body = (await res.json()) as {
    data?: { price?: number; airline?: string }[];
  };
  const offers = (body.data ?? []).filter((o) => typeof o.price === "number" && o.price > 0);
  if (!offers.length) return null;

  // The cheapest fare on sale whoever flies it, as on the Google Flights path: filtering by the traveller's
  // low-cost or full-service preference priced them above the fare anyone can buy.
  const best = offers.reduce((a, o) => (o.price! < a.price! ? o : a));
  const cheapest = best.price!;
  const lowCost = LCC_CARRIERS.has((best.airline ?? "").toUpperCase());

  return {
    component: "flight",
    // The engine looks a fare up by the destination country's id, which the
    // caller passes as `fareKey`; the airport code only drives the search.
    key: `${origin}:${fareKey}:${carrier}`,
    inr: cheapest,
    fetchedAt: new Date().toISOString(),
    provider: "travelpayouts",
    lowCost,
  };
}

/** Currencies the rate card quotes in. Anything else has no rows to rescale. */
const FX_CURRENCIES = ["USD", "EUR"] as const;

export type FxResult = { rates: Record<string, number>; fetchedAt: string };

/**
 * Rupees per unit of each card currency, from the ECB's reference rates via
 * Frankfurter (free, no key), with a second public provider as the fallback.
 * Both are daily rates, so a six-hour cache loses nothing.
 */
async function fetchFx(): Promise<FxResult | null> {
  const rates: Record<string, number> = {};
  await Promise.all(
    FX_CURRENCIES.map(async (ccy) => {
      try {
        const res = await fetch(`https://api.frankfurter.dev/v1/latest?base=${ccy}&symbols=INR`, { signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS) });
        if (!res.ok) return;
        const inr = ((await res.json()) as { rates?: { INR?: number } }).rates?.INR;
        if (typeof inr === "number" && inr > 0) rates[ccy] = inr;
      } catch {
        /* try the fallback below */
      }
    }),
  );
  if (Object.keys(rates).length < FX_CURRENCIES.length) {
    try {
      const res = await fetch("https://open.er-api.com/v6/latest/USD", { signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS) });
      if (res.ok) {
        const body = (await res.json()) as { rates?: Record<string, number> };
        const usdInr = body.rates?.INR;
        const eur = body.rates?.EUR;
        if (usdInr && usdInr > 0) rates.USD ??= usdInr;
        if (usdInr && eur && eur > 0) rates.EUR ??= usdInr / eur;
      }
    } catch {
      /* no rate is better than a bad one */
    }
  }
  return Object.keys(rates).length ? { rates, fetchedAt: new Date().toISOString() } : null;
}

async function handleFx(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const headers = { "Cache-Control": `public, max-age=${CACHE_SECONDS}` };
  const key = "fx:inr";
  if (env.RATE_CACHE) {
    const hit = (await env.RATE_CACHE.get(key, "json")) as FxResult | null;
    if (hit) return json({ rates: [], fx: hit, cached: true }, { headers });
  }
  // Only a cache miss reaches the upstream, so only a miss counts against the caller.
  if (await limitByIp(request, env, "live-fx", 30, 600)) return json({ rates: [], fx: null, cached: false }, { headers: { "Cache-Control": "public, max-age=300" } });
  const fx = await fetchFx();
  if (fx && env.RATE_CACHE) ctx.waitUntil(env.RATE_CACHE.put(key, JSON.stringify(fx), { expirationTtl: CACHE_SECONDS }));
  return json({ rates: [], fx, cached: false }, { headers: fx ? headers : { "Cache-Control": "public, max-age=300" } });
}

export type Party = { adults: number; childAges: number[]; rooms: number };

type Occupancy = { adults: number; children?: number[] };

/**
 * Spreads the party over the rooms the traveller asked for, one adult in every
 * room first (a child cannot hold a room alone), then the rest round-robin.
 * Rooms are clamped to what the party can fill, so a bad query degrades to a
 * sensible search rather than an upstream error.
 */
export function occupanciesFor({ adults, childAges, rooms }: Party): Occupancy[] {
  const count = Math.max(1, Math.min(Math.floor(rooms) || 1, adults));
  const out: { adults: number; children: number[] }[] = Array.from({ length: count }, () => ({
    adults: 1,
    children: [],
  }));
  for (let i = count; i < adults; i++) out[i % count].adults++;
  childAges.forEach((age, i) => out[i % count].children.push(age));
  return out.map((o) => (o.children.length ? o : { adults: o.adults }));
}

/** Reads the party from the query, defaulting to a couple in one room. */
export function partyFromQuery(params: URLSearchParams): Party {
  const adults = Math.max(1, Math.min(40, parseInt(params.get("adults") ?? "", 10) || 2));
  const childAges = (params.get("childAges") ?? "")
    .split(",")
    .map((a) => parseInt(a, 10))
    .filter((a) => Number.isFinite(a) && a >= 0 && a <= 17)
    .slice(0, 10);
  const requested = parseInt(params.get("rooms") ?? "", 10);
  const rooms = Number.isFinite(requested) && requested > 0 ? requested : Math.ceil(adults / 2);
  return { adults, childAges, rooms: Math.min(rooms, adults) };
}

/**
 * Median per-room, per-night rate for a city, used to sanity-check the
 * compiled hotel card. Searched for the traveller's actual party and rooms.
 */
async function fetchHotel(
  env: Env,
  cityName: string,
  countryCode: string,
  checkin: string,
  checkout: string,
  party: Party,
  key: string,
  stars: number | null,
): Promise<LiveRate | null> {
  if (!env.LITEAPI_KEY) return null;

  const nights = Math.round((Date.parse(checkout) - Date.parse(checkin)) / 86_400_000);
  if (!Number.isFinite(nights) || nights < 1) return null;
  const occupancies = occupanciesFor(party);

  const res = await fetch("https://api.liteapi.travel/v3.0/hotels/rates", {
    method: "POST",
    headers: {
      "X-API-Key": env.LITEAPI_KEY,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      cityName,
      countryCode,
      checkin,
      checkout,
      occupancies,
      currency: "INR",
      guestNationality: "IN",
      // Needed to know each hotel's category so the median can be taken over
      // the star rating the traveller chose.
      includeHotelData: true,
      limit: 25,
    }),
    signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
  });
  if (!res.ok) return null;

  const body = (await res.json()) as {
    hotels?: { id?: string; starRating?: number }[];
    data?: {
      hotelId?: string;
      roomTypes?: { rates?: { retailRate?: { total?: { amount?: number }[] } }[] }[];
    }[];
  };

  // Restrict to the chosen category where the response says what each hotel
  // is. If it carries no ratings, or none match, searching all categories is
  // better than no live figure at all — the engine clamps the result anyway.
  const starOf = new Map((body.hotels ?? []).map((h) => [h.id, h.starRating]));
  const all = body.data ?? [];
  const inCategory =
    stars == null
      ? all
      : all.filter((h) => {
          const rating = starOf.get(h.hotelId);
          return typeof rating === "number" && Math.round(rating) === stars;
        });

  const amounts: number[] = [];
  for (const hotel of inCategory.length ? inCategory : all) {
    for (const room of hotel.roomTypes ?? []) {
      for (const rate of room.rates ?? []) {
        for (const total of rate.retailRate?.total ?? []) {
          if (typeof total.amount === "number" && total.amount > 0) amounts.push(total.amount);
        }
      }
    }
  }
  if (!amounts.length) return null;

  // Median rather than minimum: the cheapest listing is rarely comparable to a
  // contracted category rate. Upstream totals cover every room for the whole
  // stay; the engine prices a room-night, so normalise to that.
  amounts.sort((a, b) => a - b);
  const median = amounts[amounts.length >> 1] / (nights * occupancies.length);

  return {
    component: "hotel",
    key,
    inr: median,
    fetchedAt: new Date().toISOString(),
  };
}

export async function handleLiveRates(
  request: Request,
  env: Env,
  ctx: ExecutionContext,
): Promise<Response> {
  const url = new URL(request.url);
  if (url.searchParams.get("fx") === "1") return handleFx(request, env, ctx);
  const origin = url.searchParams.get("origin") ?? "";
  const fareKey = url.searchParams.get("fareKey") ?? "";
  const destinationIata = url.searchParams.get("destinationIata") ?? "";
  const month = url.searchParams.get("month") ?? "";
  const carrier = (url.searchParams.get("carrier") ?? "FSC") as "LCC" | "FSC";
  const outbound = url.searchParams.get("outbound") ?? "";
  const inbound = url.searchParams.get("inbound") ?? "";
  const cabin = (url.searchParams.get("cabin") ?? "Economy") as Cabin;
  const returnFrom = url.searchParams.get("returnFrom") ?? "";
  const cityName = url.searchParams.get("cityName") ?? "";
  const countryCode = url.searchParams.get("countryCode") ?? "";
  const checkin = url.searchParams.get("checkin") ?? "";
  const checkout = url.searchParams.get("checkout") ?? "";
  const party = partyFromQuery(url.searchParams);
  // The engine looks hotel rates up as `${placeId}:${star}`, so echo the pair
  // back as the key; the star number filters the search.
  const placeId = url.searchParams.get("placeId") ?? "";
  const star = url.searchParams.get("star") ?? "";
  const stars = parseInt(star.match(/\d/)?.[0] ?? "", 10);
  const hotelStars = Number.isFinite(stars) && stars >= 1 && stars <= 5 ? stars : null;

  // This is public and every distinct query is a billable upstream call plus a cache row, so anything
  // that is not the shape of a real query gets the same answer as "no data": an empty result.
  const none = () => json({ rates: [], cached: false }, { headers: { "Cache-Control": "public, max-age=300" } });
  const wantsFlight = Boolean(origin && destinationIata && month);
  const wantsHotel = Boolean(cityName && countryCode && checkin && checkout);
  if (wantsFlight && fareKey && !/^[a-z0-9-]{1,60}$/.test(fareKey)) return none();
  // One airport, or up to four serving the same metro (BKK,DMK) searched together for the cheapest.
  if (wantsFlight && !(/^[A-Z]{3}$/.test(origin) && /^[A-Z]{3}(,[A-Z]{3}){0,3}$/.test(destinationIata) && /^\d{4}-\d{2}$/.test(month) && (carrier === "LCC" || carrier === "FSC"))) return none();
  // An open-jaw fare only exists as an exact-date multi-city search; there is no monthly equivalent.
  if (returnFrom && !(wantsFlight && /^[A-Z]{3}(,[A-Z]{3}){0,3}$/.test(returnFrom) && outbound && inbound)) return none();
  // Exact dates are optional (the month search still works without them), but when given they must be a real, bookable trip.
  const wantsExact = wantsFlight && Boolean(outbound && inbound);
  if (wantsExact) {
    // A date string parses to midnight UTC, so measure from the start of today (UTC) rather than from
    // this instant, or a trip leaving today is rejected for every hour after midnight.
    const startOfToday = Math.floor(Date.now() / 86_400_000) * 86_400_000;
    const ahead = (Date.parse(outbound) - startOfToday) / 86_400_000;
    const length = (Date.parse(inbound) - Date.parse(outbound)) / 86_400_000;
    const valid =
      /^\d{4}-\d{2}-\d{2}$/.test(outbound) && /^\d{4}-\d{2}-\d{2}$/.test(inbound) &&
      ahead >= 0 && ahead <= MAX_DAYS_AHEAD && length >= 1 && length <= 60 && cabin in TRAVEL_CLASS;
    if (!valid || outbound.slice(0, 7) !== month) return none();
  }
  if (wantsHotel) {
    const stay = (Date.parse(checkout) - Date.parse(checkin)) / 86_400_000;
    const validStay = /^\d{4}-\d{2}-\d{2}$/.test(checkin) && /^\d{4}-\d{2}-\d{2}$/.test(checkout) && stay >= 1 && stay <= 30;
    if (!validStay || !/^[A-Za-z]{2}$/.test(countryCode) || cityName.length > 60 || placeId.length > 80 || star.length > 20) return none();
  }

  // Everything that changes the upstream answer belongs in the key; the party
  // in particular, or one traveller's room count is served to the next.
  const partyKey = `${party.adults}:${party.childAges.join(",")}:${party.rooms}`;
  const cacheKey =
    `live:${origin}:${destinationIata}:${returnFrom}:${fareKey}:${month}:${carrier}:${outbound}:${inbound}:${cabin}:` +
    `${cityName}:${countryCode}:${checkin}:${checkout}:${partyKey}:${hotelStars ?? ""}:${placeId}:${star}`;

  const respond = (rates: LiveRate[], cached: boolean) =>
    json({ rates, cached }, { headers: { "Cache-Control": `public, max-age=${browserCacheSeconds(rates)}` } });

  const cached = await fromCache(env, cacheKey);
  if (cached) return respond(cached, true);

  // Only upstream-bound misses count against the caller, so ordinary browsing is never limited.
  if (wantsFlight || wantsHotel) {
    if (await limitByIp(request, env, "live-rates", 90, 600)) return none();
  }

  // Google Flights is the primary fare: the traveller's own dates and cabin, from the free fli service for Economy
  // and from SerpApi for everything else and whenever fli cannot answer. The Travelpayouts
  // monthly minimum answers only when SerpApi is exhausted (out of searches, or over the daily budget below)
  // or lists nothing for the trip.
  const flightFare = async (): Promise<LiveRate | null> => {
    if (!wantsFlight) return null;
    const key = fareKey || destinationIata;
    // Economy round trips try the free fli service first. Business, premium and open-jaw tickets skip it:
    // it is not reliable for them (wrong or missing prices in testing), and SerpApi is.
    if (
      wantsExact && cabin === "Economy" && !returnFrom && env.FLI_URL && env.FLI_TOKEN &&
      !(await fliMarkedDown(env)) &&
      !(await overLimit(env, "fli-daily", "all", fliDailyLimit(env), 86_400))
    ) {
      try {
        const free = await fetchFliFlight(env, origin, destinationIata, outbound, inbound, carrier, key);
        if (free) return free;
      } catch (error) {
        if (error instanceof FliDownError) {
          console.warn(`fli service unavailable (${error.message}); using SerpApi for the next ${FLI_DOWN_SECONDS / 60} minutes.`);
          ctx.waitUntil(markFliDown(env));
          ctx.waitUntil(wakeFli(env));
        }
        /* fall through to SerpApi */
      }
    }
    // Every uncached Google Flights search is billed. The per-IP limit stops one visitor; this stops the
    // total, so rotating addresses cannot drain the quota. Over budget, the monthly fare answers instead.
    if (
      wantsExact && env.SERP_API &&
      !(await serpMarkedExhausted(env)) &&
      !(await overLimit(env, "serp-daily", "all", serpDailyLimit(env), 86_400))
    ) {
      try {
        const exact = await fetchGoogleFlight(env, origin, destinationIata, outbound, inbound, cabin, carrier, key, returnFrom || undefined);
        if (exact) return exact;
      } catch (error) {
        if (error instanceof SerpExhaustedError) {
          console.warn(`SerpApi is out of searches (${error.message}); using Travelpayouts for the next hour.`);
          ctx.waitUntil(markSerpExhausted(env));
        }
        /* fall through to the fallback fare */
      }
    }
    // The monthly minimum is an Economy fare. Offered for a premium or business cabin it would be a
    // different class of ticket priced as if it were the one asked for, so those get no fare and the
    // quote keeps its own business-class rate card, flagged as an approximation.
    if (cabin !== "Economy" || returnFrom) return null;
    // The monthly fare is one airport's: the first, which is the place's own.
    return fetchFlight(env, origin, destinationIata.split(",")[0], month, carrier, key);
  };

  const results = await Promise.allSettled([
    flightFare(),
    cityName && countryCode && checkin && checkout
      ? fetchHotel(env, cityName, countryCode, checkin, checkout, party, `${placeId}:${star}`, hotelStars)
      : Promise.resolve(null),
  ]);

  const rates = results
    .filter((r): r is PromiseFulfilledResult<LiveRate | null> => r.status === "fulfilled")
    .map((r) => r.value)
    .filter((r): r is LiveRate => r != null);

  // Remember "nothing" only when an upstream was actually asked; with no keys configured it would just burn KV writes.
  if (rates.length || env.SERP_API || env.FLI_URL || env.TRAVELPAYOUTS_TOKEN || env.LITEAPI_KEY) ctx.waitUntil(toCache(env, cacheKey, rates));

  return respond(rates, false);
}
