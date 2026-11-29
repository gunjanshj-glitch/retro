"use client";

/**
 * Browser-side loader for the compiled Atlas bundles.
 *
 * The core bundle covers the whole catalogue and is fetched once; per-place
 * content is fetched only for the places a traveller actually selects, which
 * keeps the initial payload to roughly 140 KB gzipped.
 */
import type { CoreBundle, DestinationBundle, Route, VisaRule } from "@retro/core/atlas/schema";
import type { FxRates } from "@retro/core/atlas/engine/fx";
import type { Quotation } from "@retro/core/atlas/engine/types";
import { ISO3_TO_ISO2 } from "@retro/core/atlas/iso";
import { airportAlternatives } from "@retro/core/atlas/engine/gateway";

const BASE = "/atlas";

let corePromise: Promise<CoreBundle> | null = null;
let routesPromise: Promise<Route[]> | null = null;
let visaPromise: Promise<VisaRule[]> | null = null;
let packageCardsPromise: Promise<PackageCard[]> | null = null;
let placePhotosPromise: Promise<PlacePhotoIndex> | null = null;
const destinationCache = new Map<string, Promise<DestinationBundle | null>>();

/** One sellable package's card data, as published to `public/atlas/package-cards.json`
 *  by `scripts/build-package-cards.ts`. Declared here (not imported from that
 *  build script) so this client module never pulls in any Node-only code. */
export type PackageCard = {
  id: string;
  name: string;
  slug: string;
  destinationSlug: string;
  regionId: string;
  nights: number;
  days: number;
  priceFromInr: number;
  /** False when airfare is quoted on top of `priceFromInr`, so the card can
   *  say so rather than implying an all-in figure. */
  priceIncludesFlight: boolean;
  tagline: string | null;
  coverImage: string;
};

/** place id -> photo path (`s`) and the credit line (`c`) it must carry, from `public/atlas/place-photos.json`. */
export type PlacePhotoIndex = Record<string, { s: string; c: string }>;

async function getJson<T>(path: string): Promise<T> {
  const res = await fetch(`${BASE}/${path}`);
  if (!res.ok) throw new Error(`Failed to load ${path}: ${res.status}`);
  return (await res.json()) as T;
}

export function loadCore(): Promise<CoreBundle> {
  corePromise ??= getJson<CoreBundle>("core.json");
  return corePromise;
}

export function loadRoutes(): Promise<Route[]> {
  routesPromise ??= getJson<{ routes: Route[] }>("routes.json").then((r) => r.routes);
  return routesPromise;
}

export function loadVisaRules(): Promise<VisaRule[]> {
  visaPromise ??= getJson<{ rules: VisaRule[] }>("visa.json").then((r) => r.rules);
  return visaPromise;
}

/** Every sellable package with its cover image, for the planner's browse rail. */
export function loadPackageCards(): Promise<PackageCard[]> {
  packageCardsPromise ??= getJson<PackageCard[]>("package-cards.json");
  return packageCardsPromise;
}

/** A photo for each place that has one; empty if the index is unavailable (cards then fall back to a plain panel). */
export function loadPlacePhotos(): Promise<PlacePhotoIndex> {
  placePhotosPromise ??= getJson<PlacePhotoIndex>("place-photos.json").catch(() => ({}));
  return placePhotosPromise;
}

/** Resolves to null when a place has no compiled content bundle. */
export function loadDestination(slug: string): Promise<DestinationBundle | null> {
  let cached = destinationCache.get(slug);
  if (!cached) {
    cached = getJson<DestinationBundle>(`destinations/${slug}.json`).catch(() => null);
    destinationCache.set(slug, cached);
  }
  return cached;
}

export async function loadDestinations(
  slugs: string[],
): Promise<Map<string, DestinationBundle>> {
  const loaded = await Promise.all(slugs.map((slug) => loadDestination(slug)));
  const map = new Map<string, DestinationBundle>();
  loaded.forEach((bundle) => {
    if (bundle) map.set(bundle.place.id, bundle);
  });
  return map;
}

// ---------------------------------------------------------------------------
// Live rates (optional second-level check)
// ---------------------------------------------------------------------------

export type LiveRateItem = {
  component: "flight" | "hotel";
  key: string;
  inr: number;
  fetchedAt: string;
  provider?: "google-flights" | "travelpayouts";
  lowCost?: boolean;
  airportIata?: string;
  offers?: { inr: number; departsMin: number; arrivesMin: number; arrivesDayOffset: number; airline?: string; stops: number }[];
};

export type LiveRateResponse = { rates: LiveRateItem[] };

/** A flight search reads Google Flights live, which routinely takes 5 to 10 seconds. */
const FLIGHT_TIMEOUT_MS = 20_000;
const DEFAULT_TIMEOUT_MS = 4_000;

/**
 * Asks the backend Worker for live fares. Any failure — including no API keys
 * being configured — resolves to an empty map so the quotation falls back to
 * the compiled baseline rather than erroring.
 */
export async function loadLiveRates(query: {
  origin: string;
  destinationIata?: string;
  month?: string;
  cityName?: string;
  star?: string;
  carrier?: "LCC" | "FSC";
  /** Exact travel dates (ISO) and cabin, so the fare is the one on sale for this trip rather than a monthly minimum. */
  outbound?: string;
  inbound?: string;
  cabin?: string;
  /** Echoed back in the rate's key so the caller can look the fare up by its own id. */
  fareKey?: string;
  /** Airports the trip flies home from, when that is not where it landed (an open-jaw ticket). */
  returnFrom?: string;
  countryCode?: string;
  placeId?: string;
  checkin?: string;
  checkout?: string;
  /** The party to search hotels for; omitted means a couple in one room. */
  adults?: number;
  childAges?: number[];
  rooms?: number;
}): Promise<Map<string, LiveRateItem>> {
  const map = new Map<string, LiveRateItem>();
  try {
    const params = new URLSearchParams(
      Object.entries(query)
        .filter(([, v]) => v != null)
        .map(([k, v]) => [k, Array.isArray(v) ? v.join(",") : String(v)]),
    );
    const res = await fetch(`/api/live-rates?${params}`, { signal: AbortSignal.timeout(query.destinationIata ? FLIGHT_TIMEOUT_MS : DEFAULT_TIMEOUT_MS) });
    if (!res.ok) return map;
    const body = (await res.json()) as LiveRateResponse;
    for (const rate of body.rates ?? []) map.set(`${rate.component}:${rate.key}`, rate);
  } catch {
    // Live rates are an enhancement; the compiled card is always authoritative.
  }
  return map;
}

type LiveRateMap = Awaited<ReturnType<typeof loadLiveRates>>;

/**
 * Live hotel rates for each stay of a priced trip, searched for the traveller's
 * own party and rooms. Keys come back as `hotel:${placeId}:${hotelStar}`, which
 * is what the engine looks up. Any place that cannot be searched is skipped.
 */
export async function loadHotelLiveRates(
  core: CoreBundle,
  quote: Pick<Quotation, "stays" | "request" | "pax"> & { portOfEntry?: Quotation["portOfEntry"] },
): Promise<LiveRateMap> {
  const { request, pax } = quote;
  const day = 86_400_000;
  let cursor = Date.parse(`${request.startDate}T00:00:00Z`);
  const searches: Promise<LiveRateMap>[] = [];

  for (const stay of [...quote.stays].sort((a, b) => a.position - b.position)) {
    const checkin = new Date(cursor);
    cursor += stay.nights * day;
    if (stay.nights < 1) continue;

    const place = core.places.find((p) => p.id === stay.placeId);
    const iso3 = core.countries.find((c) => c.id === place?.countryId)?.iso3;
    const countryCode = iso3 ? ISO3_TO_ISO2[iso3] : undefined;
    if (!place || !countryCode) continue;

    searches.push(
      loadLiveRates({
        origin: request.departureCity,
        cityName: place.name,
        countryCode,
        placeId: place.id,
        star: request.hotelStar,
        checkin: checkin.toISOString().slice(0, 10),
        checkout: new Date(cursor).toISOString().slice(0, 10),
        adults: request.adults,
        childAges: request.childAges,
        rooms: pax.rooms,
      }),
    );
  }

  const merged: LiveRateMap = new Map();
  for (const found of await Promise.all(searches)) {
    for (const [k, v] of found) if (v.component === "hotel") merged.set(k, v);
  }
  return merged;
}

/**
 * Live return fares for the countries the trip flies into and out of. The
 * engine prices airfare per destination country, so each fare is keyed by that
 * country's id (`flight:${departureCity}:${countryId}:${carrier}`), searched on
 * the airport of the first (arrival) or last (departure) stay in it.
 */
export async function loadFlightLiveRates(
  core: CoreBundle,
  quote: Pick<Quotation, "stays" | "request"> & { portOfEntry?: Quotation["portOfEntry"] },
): Promise<LiveRateMap> {
  const { request } = quote;
  const merged: LiveRateMap = new Map();
  if (!request.includeFlight) return merged;

  // A trip inside the traveller's own country flies to its port of entry, not to
  // each destination's country: one search, whose listed flights let the planner
  // pick one that lands in time to reach the hotel.
  if (quote.portOfEntry?.airportCode) {
    const code = quote.portOfEntry.airportCode;
    const found = await loadLiveRates({
      origin: request.departureCity, destinationIata: code, month: request.startDate.slice(0, 7), carrier: request.carrier,
      fareKey: `port-${code.toLowerCase()}`, outbound: request.startDate,
      inbound: new Date(Date.parse(`${request.startDate}T00:00:00Z`) + request.nights * 86_400_000).toISOString().slice(0, 10),
      cabin: request.cabin,
    });
    if (!found.size) console.warn(`No live flight fare for ${request.departureCity} to ${code}; the quotation uses a modelled fare and schedule.`);
    for (const [k, v] of found) if (v.component === "flight") merged.set(k, v);
    return merged;
  }

  const ordered = [...quote.stays].sort((a, b) => a.position - b.position);
  const ends = [ordered[0], ordered[ordered.length - 1]].filter(Boolean);
  const month = request.startDate.slice(0, 7);
  // Return date of the trip: the traveller flies home on the last day.
  const inbound = new Date(Date.parse(`${request.startDate}T00:00:00Z`) + request.nights * 86_400_000).toISOString().slice(0, 10);
  const seen = new Set<string>();
  const searches: Promise<LiveRateMap>[] = [];

  // In to one airport, home from another (a different country, or the same country through a different
  // airport): besides the round trips, ask Google Flights for the real open-jaw ticket (the third search),
  // so the quote can take whichever is cheaper.
  const countries = ends.map((s) => core.places.find((p) => p.id === s.placeId)?.countryId);
  if (ends.length === 2 && ends[0].placeId !== ends[1].placeId && countries[0] && countries[1]) {
    const toList = airportAlternatives(core, ends[0].placeId).map((a) => a.iata);
    const fromList = airportAlternatives(core, ends[1].placeId).map((a) => a.iata);
    if (toList.length && fromList.length && !toList.some((c) => fromList.includes(c))) {
      searches.push(
        loadLiveRates({
          origin: request.departureCity, destinationIata: toList.join(","), returnFrom: fromList.join(","), month,
          carrier: request.carrier, fareKey: `jaw-${countries[0]}-${countries[1]}`,
          outbound: request.startDate, inbound, cabin: request.cabin,
        }),
      );
    }
  }

  for (const stay of ends) {
    const countryId = core.places.find((p) => p.id === stay.placeId)?.countryId;
    // The place's airport, plus the others serving its metro (BKK and DMK), searched together for the cheapest.
    const iata = airportAlternatives(core, stay.placeId).map((a) => a.iata).join(",");
    if (!countryId || !iata || seen.has(countryId)) continue;
    seen.add(countryId);
    searches.push(
      loadLiveRates({
        origin: request.departureCity, destinationIata: iata, month, carrier: request.carrier, fareKey: countryId,
        outbound: request.startDate, inbound, cabin: request.cabin,
      }),
    );
  }

  for (const found of await Promise.all(searches)) {
    for (const [k, v] of found) if (v.component === "flight") merged.set(k, v);
  }
  return merged;
}

/** Hotels and flights in one pass; either may come back empty. */
export async function loadQuoteLiveRates(
  core: CoreBundle,
  quote: Pick<Quotation, "stays" | "request" | "pax"> & { portOfEntry?: Quotation["portOfEntry"] },
): Promise<LiveRateMap> {
  const [hotels, flights] = await Promise.all([loadHotelLiveRates(core, quote), loadFlightLiveRates(core, quote)]);
  return new Map([...hotels, ...flights]);
}

let fxOnce: Promise<FxRates | undefined> | null = null;

/**
 * Today's USD and EUR rates in rupees, for repricing rates quoted in those
 * currencies. Fetched once per page load; any failure, including the backend
 * having no route to the provider, leaves the card's own conversion in place.
 */
export function loadFxRates(): Promise<FxRates | undefined> {
  fxOnce ??= (async () => {
    try {
      const res = await fetch("/api/live-rates?fx=1", { signal: AbortSignal.timeout(4000) });
      if (!res.ok) return undefined;
      const body = (await res.json()) as { fx?: FxRates | null };
      return body.fx && body.fx.rates && body.fx.fetchedAt ? body.fx : undefined;
    } catch {
      return undefined;
    }
  })().then((fx) => {
    if (!fx) fxOnce = null; // retry on the next call rather than caching a miss for the whole session
    return fx;
  });
  return fxOnce;
}

// ---------------------------------------------------------------------------
// Enquiries and saved quotes (backend Worker + D1)
// ---------------------------------------------------------------------------

export type EnquiryInput = {
  name: string;
  email?: string;
  phone?: string;
  destination?: string;
  travelWindow?: string;
  travellers?: string;
  notes?: string;
  quoteId?: string;
  source?: "contact-form" | "quote" | "planner";
  /** Honeypot. Always left empty by real users; set means "drop this". */
  company?: string;
};

/**
 * Records a trip enquiry.
 *
 * Deliberately best-effort and non-blocking for the caller: the contact form
 * hands the traveller to WhatsApp either way, and a backend that is down must
 * never cost us the conversation. Returns the stored id when it worked, and
 * null when it did not.
 */
export async function submitEnquiry(input: EnquiryInput): Promise<string | null> {
  try {
    const res = await fetch("/api/enquiries", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { id?: string | null };
    return body.id ?? null;
  } catch {
    return null;
  }
}

/**
 * Saves a quote so it can be reopened from a link.
 *
 * Only the request and its headline totals are sent: the engine is pure, so
 * replaying the request reproduces the quotation exactly, and storing the
 * rendered itinerary as well would just create a second copy to drift.
 */
export async function saveQuote(input: {
  request: unknown;
  totals: { total: number; perPerson: number };
  datasetVersion?: string;
}): Promise<string | null> {
  try {
    const res = await fetch("/api/quotes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { id?: string };
    return body.id ?? null;
  } catch {
    return null;
  }
}

/** Reopens a saved quote. Returns null when the id is unknown or unreachable. */
export async function loadSavedQuote(id: string): Promise<{
  id: string;
  createdAt: string;
  request: unknown;
  totals: { total: number; perPerson: number };
  datasetVersion: string | null;
} | null> {
  try {
    const res = await fetch(`/api/quotes/${encodeURIComponent(id)}`, {
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) return null;
    return (await res.json()) as Awaited<ReturnType<typeof loadSavedQuote>>;
  } catch {
    return null;
  }
}

/**
 * What the agency changed on earlier quotes through any of these stops (see learning.ts). Fails soft: with no
 * API (static preview, offline) the quote is simply priced without it.
 */
export async function loadLearning(placeIds: string[]): Promise<import("@retro/core/atlas/engine/learning").StoredLearning[]> {
  const ids = [...new Set(placeIds)].filter((id) => /^[a-z0-9-]{1,60}$/.test(id)).slice(0, 15);
  if (!ids.length) return [];
  try {
    const res = await fetch(`/api/learning?places=${encodeURIComponent(ids.join(","))}`, { signal: AbortSignal.timeout(4000) });
    if (!res.ok) return [];
    const body = (await res.json()) as { records?: unknown };
    return Array.isArray(body.records) ? (body.records as import("@retro/core/atlas/engine/learning").StoredLearning[]) : [];
  } catch {
    return [];
  }
}
