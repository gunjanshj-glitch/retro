import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { QuoteRequest } from "@retro/core/atlas/engine/types";

// The second argument is the engine data; the day-trip test reads its bundles from the recorded calls.
// eslint-disable-next-line @typescript-eslint/no-unused-vars
const generate = vi.fn((request: QuoteRequest, _data?: { bundles: Map<string, unknown> }) => ({
  totals: { total: request.placeIds.length * 1000 },
  stays: stopsInQuote ? request.placeIds.map((placeId) => ({ placeId, nights: 1, position: 0 })) : [],
  pax: { rooms: 1 },
}));
/** Whether the mocked quote reports its stops (only the day-trip test needs them). */
let stopsInQuote = false;
/** Which places are a day out from which: "a" has "n" nearby. */
const nearby: Record<string, string[]> = { a: ["n"] };
let release: (() => void) | null = null;
/** The places the latest destination fetch asked for. */
let requested: string[] = [];
let releaseLive: (() => void) | null = null;

vi.mock("@retro/core/atlas/engine", () => ({
  generateQuotation: (...a: [QuoteRequest, { bundles: Map<string, unknown> }]) => generate(...a),
  dayTripPlaceIds: (_core: unknown, _routes: unknown, _req: unknown, stops: string[]) => stops.flatMap((s) => nearby[s] ?? []),
}));
vi.mock("@/lib/atlas/client", () => ({
  loadCore: async () => ({ places: [{ id: "a", slug: "a" }, { id: "b", slug: "b" }, { id: "n", slug: "n" }] }),
  loadRoutes: async () => [],
  loadVisaRules: async () => [],
  loadQuoteLiveRates: () => new Promise((resolve) => { releaseLive = () => resolve(new Map()); }),
  loadFxRates: async () => undefined,
  loadLearning: async () => [],
  // Destination data arrives only when the test releases it.
  loadDestinations: (slugs: string[]) =>
    new Promise((resolve) => {
      requested = slugs;
      release = () => resolve(new Map(slugs.map((s) => [s, { place: { id: s } }])));
    }),
}));

import { useQuotation } from "@/lib/atlas/use-quotation";

const req = (placeIds: string[]) => ({ placeIds }) as unknown as QuoteRequest;

describe("useQuotation", () => {
  beforeEach(() => {
    generate.mockClear();
    stopsInQuote = false;
    release = null;
    releaseLive = null;
  });

  it("does not present the rate-card price as final while live fares are still loading", async () => {
    const { result } = renderHook(() => useQuotation(req(["a"])));
    await waitFor(() => expect(release).not.toBeNull());
    await act(async () => release!());
    await waitFor(() => expect(result.current.quote).not.toBeNull());

    // The rate-card quote exists, but the search for today's fares has not answered.
    await waitFor(() => expect(releaseLive).not.toBeNull());
    expect(result.current.pending).toBe(true);

    await act(async () => releaseLive!());
    await waitFor(() => expect(result.current.pending).toBe(false));
  });

  it("does not price a trip until its destination data has loaded", async () => {
    const { result } = renderHook(() => useQuotation(req(["a"])));
    await waitFor(() => expect(result.current.core).not.toBeNull());
    await waitFor(() => expect(release).not.toBeNull());

    // Core is ready but the places are not: a price now would be a low, plausible-looking number.
    expect(result.current.quote).toBeNull();
    expect(generate).not.toHaveBeenCalled();

    await act(async () => release!());
    await waitFor(() => expect(result.current.quote).not.toBeNull());
  });

  it("does not wait again when a destination is removed", async () => {
    let ids = ["a", "b"];
    const { result, rerender } = renderHook(() => useQuotation(req(ids)));
    await waitFor(() => expect(release).not.toBeNull());
    await act(async () => release!());
    await waitFor(() => expect(result.current.quote?.totals.total).toBe(2000));
    await waitFor(() => expect(releaseLive).not.toBeNull());
    await act(async () => releaseLive!());

    ids = ["a"];
    release = null;
    rerender();
    expect(result.current.quote?.totals.total).toBe(1000);
  });

  it("fetches the places worth a day out after the first quote, without making it wait", async () => {
    stopsInQuote = true;
    const { result } = renderHook(() => useQuotation(req(["a"])));
    await waitFor(() => expect(release).not.toBeNull());
    await act(async () => release!());

    // Priced as soon as the stop itself is in; the nearby place is still on its way.
    await waitFor(() => expect(result.current.quote).not.toBeNull());
    expect(result.current.dayTripsReady).toBe(false);

    await waitFor(() => expect(requested).toEqual(["n"]));
    await act(async () => release!());
    await waitFor(() => expect(result.current.dayTripsReady).toBe(true));
    // ...and the trip was re-priced with it, so the engine can offer the day trip.
    expect(generate.mock.calls.some(([, data]) => data?.bundles.has("n"))).toBe(true);
  });

  it("copes with the bare request the admin editor renders before its own has loaded", async () => {
    const { result } = renderHook(() => useQuotation({ placeIds: [] } as unknown as QuoteRequest, false));
    await waitFor(() => expect(result.current.core).not.toBeNull());
    expect(result.current.quote).toBeNull();
  });
});
