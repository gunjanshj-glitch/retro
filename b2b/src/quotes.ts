/**
 * Quotes for partners: validate a trip, price it with the same engine and catalogue as the planner, store it, and
 * return trade and retail prices with the day-by-day plan. Destination files are loaded the way the planner loads
 * them (lib/atlas/use-quotation.ts): the chosen places and their hubs, then a second pass with every stop the
 * engine added and every place worth a day trip, so a partner's quote offers exactly what a traveller's would.
 */
import { z } from "zod";
import policy from "../../content/quote-policy.json";
import { dayTripPlaceIds, generateQuotation, STYLE_FOR_TRAVELLER } from "@retro/core/atlas/engine";
import { excursionOf } from "@retro/core/atlas/engine/dmc";
import { QuoteRequest, type Quotation } from "@retro/core/atlas/engine/types";
import type { DestinationBundle } from "@retro/core/atlas/schema";
import { newId, Problem } from "./http";
import { visiblePlaces } from "./places";
import type { BookingRequest, Catalogue, Partner, Store, StoredQuote } from "./types";

const QUOTE_VALID_DAYS = 7;

/** The partner-facing request: small, with the planner's defaults for everything left out. */
export const B2BQuoteRequest = z
  .object({
    places: z.array(z.string().min(1)).min(1).max(12),
    nights: z.number().int().min(1).max(policy.guardrails.maxNights),
    startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "YYYY-MM-DD"),
    travellers: z.object({
      adults: z.number().int().min(1).max(20),
      childAges: z.array(z.number().int().min(0).max(17)).max(10).default([]),
    }),
    hotel: z
      .object({ stars: z.enum(["3 Star", "4 Star", "5 Star", "Luxury 5 Star"]).default("3 Star"), zone: z.enum(["Central", "Outskirts"]).default("Central") })
      .default({ stars: "3 Star", zone: "Central" }),
    travellerType: z.enum(["family", "couple", "friends", "stags", "business", "pilgrimage", "solo"]).default("couple"),
    pace: z.enum(["relaxed", "balanced", "packed"]).default("balanced"),
    mealPlan: z.string().default("breakfast"),
    departureCity: z.string().length(3).default("DEL"),
    nationality: z.string().length(3).default("IND"),
    include: z
      .object({ flights: z.boolean().default(false), visa: z.boolean().default(false), insurance: z.boolean().default(false) })
      .default({ flights: false, visa: false, insurance: false }),
    transportPreference: z.enum(["cheapest", "balanced", "fastest"]).default("balanced"),
    order: z.array(z.string()).optional(),
    dayTrips: z.array(z.string()).max(20).default([]),
    reference: z.string().max(64).optional(),
  })
  .strict();
export type B2BQuoteRequest = z.infer<typeof B2BQuoteRequest>;

const zodErrors = (e: z.ZodError) => e.issues.map((i) => ({ field: i.path.join(".") || "(body)", message: i.message }));

/** Partner request -> the engine's request, or a 422 naming every field and place that is wrong. */
export async function toEngineRequest(body: unknown, catalogue: Catalogue, partner: Partner): Promise<{ b2b: B2BQuoteRequest; request: QuoteRequest }> {
  const parsed = B2BQuoteRequest.safeParse(body);
  if (!parsed.success) throw new Problem(422, "invalid-request", "The trip could not be read", undefined, zodErrors(parsed.error));
  const b2b = parsed.data;
  const core = await catalogue.core();
  const known = new Set(visiblePlaces(core, partner).map((p) => p.id));
  const unknown = [...new Set([...b2b.places, ...(b2b.order ?? [])])].filter((id) => !known.has(id));
  if (unknown.length) {
    throw new Problem(422, "unknown-places", "Some places are not in the catalogue", "GET /v1/places lists every place you can quote.",
      unknown.map((id) => ({ field: "places", message: `"${id}" is not a place you can quote` })));
  }
  const engine = QuoteRequest.safeParse({
    placeIds: b2b.places,
    nights: b2b.nights,
    startDate: b2b.startDate,
    adults: b2b.travellers.adults,
    childAges: b2b.travellers.childAges,
    travellerType: b2b.travellerType,
    tripStyle: STYLE_FOR_TRAVELLER[b2b.travellerType],
    nationality: b2b.nationality,
    departureCity: b2b.departureCity,
    hotelStar: b2b.hotel.stars,
    hotelZone: b2b.hotel.zone,
    carrier: "FSC",
    cabin: "Economy",
    mealPlan: b2b.mealPlan,
    food: "no-preference",
    pace: b2b.pace,
    includeVisa: b2b.include.visa,
    includeInsurance: b2b.include.insurance,
    includeFlight: b2b.include.flights,
    transportPreference: b2b.transportPreference,
    placeOrder: b2b.order ?? [],
    pinnedClusterIds: b2b.dayTrips,
  });
  if (!engine.success) throw new Problem(422, "invalid-request", "The trip could not be read", undefined, zodErrors(engine.error));
  return { b2b, request: engine.data };
}

/** Price a trip, loading destination files as the planner does. */
export async function price(request: QuoteRequest, catalogue: Catalogue): Promise<Quotation> {
  const [core, routes, visaRules] = await Promise.all([catalogue.core(), catalogue.routes(), catalogue.visaRules()]);
  const slugOf = new Map(core.places.map((p) => [p.id, p.slug]));
  const bundles = new Map<string, DestinationBundle>();
  const load = async (ids: string[]) => {
    const missing = [...new Set(ids)].filter((id) => !bundles.has(id) && slugOf.has(id));
    const loaded = await Promise.all(missing.map((id) => catalogue.destination(slugOf.get(id)!)));
    loaded.forEach((b) => b && bundles.set(b.place.id, b));
  };
  await load(request.placeIds.flatMap((id) => [id, excursionOf(id)?.hub].filter((x): x is string => Boolean(x))));
  const data = () => ({ core, routes, visaRules, bundles, ignorePackageFloor: true });
  const first = generateQuotation(request, data());
  const stops = [...new Set(first.stays.map((s) => s.placeId))];
  const before = bundles.size;
  await load([...stops, ...dayTripPlaceIds(core, routes, request, stops)]);
  return bundles.size === before ? first : generateQuotation(request, data());
}

/** The engine's quotation, as a partner sees it: trade and retail prices, the plan, net line items, add-ons. */
export function present(q: Quotation, partner: Partner, b2b: B2BQuoteRequest, id: string, now: Date) {
  const t = q.totals;
  const travellers = q.pax.total;
  const trade = Math.round(t.costBeforeMarkup * (1 + partner.tradeMarginPct) * (1 + policy.markup.salesVat));
  const validUntil = new Date(now.getTime() + QUOTE_VALID_DAYS * 86_400_000);
  return {
    id,
    reference: b2b.reference ?? null,
    createdAt: now.toISOString(),
    validUntil: validUntil.toISOString(),
    ratesBasis: "catalogue" as const,
    currency: "INR" as const,
    price: {
      tradePrice: trade,
      suggestedRetail: Math.round(t.total),
      perPersonTrade: Math.round(trade / Math.max(1, travellers)),
      travellers,
    },
    stays: q.stays.map((s) => ({ placeId: s.placeId, name: s.placeName, nights: s.nights })),
    route: {
      order: [...new Set(q.stays.map((s) => s.placeId))],
      entry: q.gateways?.arrival.iata ?? q.portOfEntry?.code ?? null,
      exit: q.gateways?.departure.iata ?? q.portOfEntry?.exit?.code ?? q.portOfEntry?.code ?? null,
    },
    days: q.days.map((d) => ({
      day: d.dayNumber,
      date: d.date,
      placeId: d.placeId,
      place: d.placeName,
      kind: d.dayKind ?? "full",
      free: d.isFreeDay,
      notes: d.notes,
      transfer: d.isTransferDay && d.transfer ? { from: d.transfer.from, to: d.transfer.to, mode: d.transfer.mode, minutes: d.transfer.durationMinutes } : null,
      activities: d.activities.map((a) => ({
        id: a.clusterId,
        title: a.title,
        hours: a.hours,
        sights: a.attractions,
        ...(a.dayTrip ? { dayTrip: { placeId: a.dayTrip.placeId, place: a.dayTrip.placeName, driveMinutes: a.dayTrip.driveMinutes } } : {}),
      })),
    })),
    lineItems: q.lineItems.map((l) => ({
      component: l.component,
      label: l.label,
      detail: l.detail,
      quantity: l.quantity,
      unit: l.unit,
      netInr: Math.round(l.totalInr),
      rateSource: l.source,
    })),
    addOns: {
      outings: q.suggestions.filter((s) => !s.dayTrip).map((s) => ({ id: s.clusterId, title: s.title, hours: s.hours, sights: s.attractions, netPerPersonInr: s.pricePerPersonInr })),
      dayTrips: q.suggestions.filter((s) => s.dayTrip).map((s) => ({
        id: s.clusterId,
        placeId: s.dayTrip!.placeId,
        place: s.dayTrip!.placeName,
        driveMinutes: s.dayTrip!.driveMinutes,
        hours: s.hours,
        sights: s.attractions,
        netPerPersonInr: s.pricePerPersonInr,
      })),
    },
    // Internal notes explain the agency's own pricing; a partner sees only what a traveller would.
    notices: q.warnings.filter((w) => w.audience === "traveller").map((w) => w.message),
  };
}

export async function createQuote(body: unknown, deps: { store: Store; catalogue: Catalogue }, partner: Partner, now: Date) {
  const { b2b, request } = await toEngineRequest(body, deps.catalogue, partner);
  let q: Quotation;
  try {
    q = await price(request, deps.catalogue);
  } catch (e) {
    throw new Problem(422, "not-quotable", "This trip cannot be priced", e instanceof Error ? e.message : undefined);
  }
  const id = newId("q", now);
  const response = present(q, partner, b2b, id, now);
  const stored: StoredQuote = { id, partnerId: partner.id, reference: b2b.reference ?? null, createdAt: response.createdAt, validUntil: response.validUntil, request: b2b, response };
  await deps.store.saveQuote(stored);
  return response;
}

export async function getQuote(store: Store, partner: Partner, id: string) {
  const q = await store.getQuote(id, partner.id);
  if (!q) throw new Problem(404, "quote-not-found", "No such quote", `No quote "${id}" for your account.`);
  return q.response;
}

const BookingBody = z
  .object({
    lead: z.object({ name: z.string().min(1).max(120), email: z.string().email().max(200) }),
    note: z.string().max(2000).optional(),
  })
  .strict();

export async function createBooking(body: unknown, deps: { store: Store; notify?: (b: BookingRequest, p: Partner) => Promise<void> }, partner: Partner, quoteId: string, now: Date) {
  const quote = await deps.store.getQuote(quoteId, partner.id);
  if (!quote) throw new Problem(404, "quote-not-found", "No such quote", `No quote "${quoteId}" for your account.`);
  if (new Date(quote.validUntil) < now) throw new Problem(410, "quote-expired", "This quote has expired", "Create a new quote; prices may have changed.");
  const parsed = BookingBody.safeParse(body);
  if (!parsed.success) throw new Problem(422, "invalid-request", "The booking request could not be read", undefined, zodErrors(parsed.error));
  const booking: BookingRequest = {
    id: newId("br", now),
    partnerId: partner.id,
    quoteId,
    status: "received",
    leadName: parsed.data.lead.name,
    leadEmail: parsed.data.lead.email,
    note: parsed.data.note ?? null,
    createdAt: now.toISOString(),
  };
  await deps.store.saveBooking(booking);
  await deps.notify?.(booking, partner).catch(() => undefined);
  return { id: booking.id, quoteId, status: booking.status, createdAt: booking.createdAt };
}

export async function getBooking(store: Store, partner: Partner, id: string) {
  const b = await store.getBooking(id, partner.id);
  if (!b) throw new Problem(404, "booking-not-found", "No such booking request", `No booking request "${id}" for your account.`);
  return { id: b.id, quoteId: b.quoteId, status: b.status, createdAt: b.createdAt };
}
