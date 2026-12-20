"use client";

/**
 * Loads the compiled catalogue and prices a `QuoteRequest` with the engine,
 * entirely in the browser — the planner and the admin quote editor share it so
 * both see exactly the same numbers for the same request.
 *
 * Pricing happens in two passes: the compiled rate card prices the trip (which
 * fixes stays, nights and rooms), those are searched for live hotel rates, and
 * the trip is priced again with whatever came back.
 */
import { useEffect, useMemo, useState } from "react";
import { loadCore, loadDestinations, loadFxRates, loadLearning, loadQuoteLiveRates, loadRoutes, loadVisaRules } from "./client";
import { aggregateLearning, type LearnedGuidance, type StoredLearning } from "@retro/core/atlas/engine/learning";
import { dayTripPlaceIds, generateQuotation } from "@retro/core/atlas/engine";
import { excursionOf } from "@retro/core/atlas/engine/dmc";
import type { FxRates } from "@retro/core/atlas/engine/fx";
import type { LiveRate } from "@retro/core/atlas/engine/pricing";
import type { CoreBundle, DestinationBundle, Route, VisaRule } from "@retro/core/atlas/schema";
import type { Quotation, QuoteRequest } from "@retro/core/atlas/engine/types";

export type QuotationEngine = {
  core: CoreBundle | null;
  quote: Quotation | null;
  /** Set when the catalogue itself could not be loaded. */
  error: string | null;
  /**
   * True while the live flight and hotel search for this request, or today's
   * exchange rates, are still on their way. `quote` is then the rate-card price,
   * which the live figures are about to replace, so it must not be shown as a price.
   */
  pending: boolean;
  /**
   * How many nights these stops can fill with planned outings at this pace, worked out by planning the trip at
   * its longest. Nights beyond it become free days. Null until the catalogue is in, or when not asked for.
   */
  capacity: { fillableNights: number; atNights: number } | null;
  /**
   * True once the files of every nearby place worth a day out have been fetched, so the quote's day trips are
   * complete. They are fetched after the first quote, which never waits for them; until then `quote` may offer
   * none, so a caller should not announce "nothing more to add" before this is true.
   */
  dayTripsReady: boolean;
};

export type QuotationOptions = {
  /**
   * Search live flight and hotel rates. Off on the planner's options step, which only needs the shape of the trip
   * and a rough figure: firing a live search on every slider move would be slow and wasteful.
   */
  live?: boolean;
  /** Work out `capacity` too: the nights the stops can fill. Pass the longest length on offer. */
  capacityAt?: number;
};

/** `enabled` lets a caller (the planner) defer pricing until it is needed. */
export function useQuotation(request: QuoteRequest, enabled = true, options: QuotationOptions = {}): QuotationEngine {
  const live_ = options.live ?? true;
  const [core, setCore] = useState<CoreBundle | null>(null);
  const [routes, setRoutes] = useState<Route[] | null>(null);
  const [visaRules, setVisaRules] = useState<VisaRule[] | null>(null);
  // Bundles accumulate as places are added, and `slugs` records which have
  // arrived. Pricing before they do would silently price the trip without its
  // sightseeing, hotels and transfers — a plausible-looking but low number — so
  // `quote` stays null until every requested place is loaded. Removing a place
  // needs nothing new, so it re-prices at once.
  const [loaded, setLoaded] = useState<{ slugs: ReadonlySet<string>; bundles: Map<string, DestinationBundle> }>({
    slugs: new Set(),
    bundles: new Map(),
  });
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([loadCore(), loadRoutes(), loadVisaRules()])
      .then(([c, r, v]) => {
        setCore(c);
        setRoutes(r);
        setVisaRules(v);
      })
      .catch(() => setError("Could not load the destination catalogue. Please refresh."));
  }, []);

  // Fetch content only for the places actually chosen.
  const slugs = useMemo(
    () =>
      core
        ? [...new Set(request.placeIds.flatMap((id) => {
            // An attraction-place (Universal Studios) is planned at its hub city, so load the hub's content too.
            const hub = excursionOf(id)?.hub;
            return hub ? [id, hub] : [id];
          }))]
            .map((id) => core.places.find((p) => p.id === id)?.slug)
            .filter((slug): slug is string => Boolean(slug))
        : [],
    [core, request.placeIds],
  );
  const slugsKey = slugs.join(",");

  useEffect(() => {
    if (!slugs.length) return;
    let cancelled = false;
    loadDestinations(slugs).then((bundles) => {
      if (cancelled) return;
      setLoaded((prev) => ({ slugs: new Set([...prev.slugs, ...slugs]), bundles: new Map([...prev.bundles, ...bundles]) }));
    });
    return () => {
      cancelled = true;
    };
    // slugsKey stands for slugs: reload only when the set of places changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slugsKey]);

  const bundles = loaded.bundles;
  const bundlesReady = slugs.every((slug) => loaded.slugs.has(slug));

  const [live, setLive] = useState<{ key: string; rates: Map<string, LiveRate> } | null>(null);

  // Today's exchange rates, fetched once. Until they arrive (or if they never do)
  // the card's own conversion stands.
  const [fx, setFx] = useState<FxRates | undefined>(undefined);
  const [fxSettled, setFxSettled] = useState(false);
  useEffect(() => {
    let cancelled = false;
    loadFxRates().then((rates) => {
      if (cancelled) return;
      if (rates) setFx(rates);
      setFxSettled(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // What the agency changed on earlier quotes through these stops. Fetched per set of stops; until it
  // arrives (or if the API is unreachable) the quote is priced without it.
  const placeKey = [...new Set(request.placeIds)].sort().join(",");
  const [lessons, setLessons] = useState<{ key: string; records: StoredLearning[] } | null>(null);
  useEffect(() => {
    if (!enabled || !placeKey) return;
    let cancelled = false;
    loadLearning(placeKey.split(",")).then((records) => {
      if (!cancelled) setLessons({ key: placeKey, records });
    });
    return () => {
      cancelled = true;
    };
  }, [enabled, placeKey]);
  const learned: LearnedGuidance | null = useMemo(
    () => (lessons && lessons.key === placeKey && lessons.records.length ? aggregateLearning(lessons.records, request.placeIds) : null),
    // request.placeIds is represented by placeKey.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [lessons, placeKey],
  );

  const baseQuote: Quotation | null = useMemo(() => {
    if (!enabled || !core || !routes || !visaRules || !request.placeIds.length || !bundlesReady) return null;
    try {
      return generateQuotation(request, { core, routes, visaRules, bundles, fxRates: fx, learned });
    } catch {
      return null;
    }
  }, [core, routes, visaRules, bundles, bundlesReady, request, enabled, fx, learned]);

  // The engine can add a stop the traveller did not pick: an overnight at the gateway before the flight home
  // (Manali -> a night in Chandigarh), or the hub an attraction is planned from. Load those too, so their days
  // get outings instead of showing as free days. And load the nearby places worth a day out from each stop, so
  // the quote can offer day trips (engine/daytrips.ts). Neither holds up the first quote; the trip re-prices
  // when they arrive. The loaded set only grows, so this settles after one pass.
  const stopIds = useMemo(() => (baseQuote ? [...new Set(baseQuote.stays.map((s) => s.placeId))] : []), [baseQuote]);
  const stopKey = stopIds.join(",");
  // The admin editor renders with a bare `{ placeIds: [] }` until its request loads.
  const childAges = request.childAges ?? [];
  const childKey = childAges.join(",");
  const dayTripSlugs = useMemo(
    () =>
      core && routes && stopIds.length
        ? dayTripPlaceIds(core, routes, { pace: request.pace ?? "balanced", childAges }, stopIds)
            .map((id) => core.places.find((p) => p.id === id)?.slug)
            .filter((slug): slug is string => Boolean(slug))
        : [],
    // stopKey stands for stopIds; only the stops, the pace and young children change which places are in reach.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [core, routes, stopKey, request.pace, childKey],
  );
  const dayTripsReady = Boolean(baseQuote) && dayTripSlugs.every((slug) => loaded.slugs.has(slug));
  const extraSlugs = useMemo(
    () =>
      core && baseQuote
        ? [...new Set([...stopIds.map((id) => core.places.find((p) => p.id === id)?.slug), ...dayTripSlugs])]
            .filter((slug): slug is string => Boolean(slug) && !loaded.slugs.has(slug!))
        : [],
    [core, baseQuote, stopIds, dayTripSlugs, loaded.slugs],
  );
  const extraKey = extraSlugs.join(",");
  useEffect(() => {
    if (!extraSlugs.length) return;
    let cancelled = false;
    loadDestinations(extraSlugs).then((more) => {
      if (cancelled) return;
      setLoaded((prev) => ({ slugs: new Set([...prev.slugs, ...extraSlugs]), bundles: new Map([...prev.bundles, ...more]) }));
    });
    return () => {
      cancelled = true;
    };
    // extraKey stands for extraSlugs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [extraKey]);

  // Everything the hotel and flight searches depend on. Live prices never feed
  // back into it (stays and rooms do not move with price), so the second pass
  // cannot loop.
  const hotelSearchKey = baseQuote
    ? JSON.stringify([
        baseQuote.stays.map((s) => [s.placeId, s.nights, s.position]),
        request.startDate, request.hotelStar, request.adults, request.childAges, baseQuote.pax.rooms,
        request.includeFlight, request.departureCity, request.carrier, request.cabin, request.nights,
      ])
    : null;

  useEffect(() => {
    if (!live_ || !core || !baseQuote || !hotelSearchKey) return;
    let cancelled = false;
    loadQuoteLiveRates(core, baseQuote).then((rates) => {
      if (!cancelled) setLive({ key: hotelSearchKey, rates });
    });
    return () => {
      cancelled = true;
    };
    // baseQuote is represented by hotelSearchKey: only a change to what is
    // searched should trigger a new search.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [core, hotelSearchKey, live_]);

  // Rates found for a different search are ignored rather than cleared.
  const liveRates = live && live.key === hotelSearchKey ? live.rates : null;

  const quote: Quotation | null = useMemo(() => {
    if (!baseQuote || !core || !routes || !visaRules) return baseQuote;
    if (!liveRates?.size) return baseQuote;
    try {
      return generateQuotation(request, { core, routes, visaRules, bundles, liveRates, fxRates: fx, learned });
    } catch {
      return baseQuote;
    }
  }, [baseQuote, liveRates, core, routes, visaRules, bundles, request, fx, learned]);

  // The search has answered for this request (an empty answer counts), and so have
  // the exchange rates. Until then the number on screen is going to move.
  const pending = live_ && Boolean(baseQuote) && (!fxSettled || !(live && live.key === hotelSearchKey));

  // The trip planned at its longest, with nothing pinned: every night it cannot fill comes back as a free day.
  // Keyed on what decides how much there is to do, not on price levers, so moving the hotel or the meals does
  // not re-plan it.
  const capacityAt = options.capacityAt ?? 0;
  const capacity = useMemo(() => {
    if (!enabled || !capacityAt || !core || !routes || !visaRules || !request.placeIds.length || !bundlesReady) return null;
    try {
      const probe = generateQuotation(
        { ...request, nights: capacityAt, nightOverrides: {}, includeFlight: false, lineOverrides: {}, customLines: [] },
        { core, routes, visaRules, bundles, fxRates: fx, learned: null, ignorePackageFloor: true },
      );
      const free = probe.days.filter((d) => d.isFreeDay).length;
      return { fillableNights: Math.max(1, capacityAt - free), atNights: capacityAt };
    } catch {
      return null;
    }
    // Only what changes how much there is to fill.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, capacityAt, core, routes, visaRules, bundlesReady, bundles, request.placeIds, request.pace, request.travellerType,
    request.tripStyle, request.excludedClusterIds, request.pinnedClusterIds, request.customOutings, request.placeOrder, request.childAges]);

  return { core, quote, error, pending, capacity, dayTripsReady };
}
