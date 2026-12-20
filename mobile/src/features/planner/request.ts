/** The planner's request, complete enough for the engine to price. Pure, so it is shared by the app and its tests. */
import { QuoteRequest } from "@retro/core/atlas/engine/types";

/**
 * A request the engine can price: every field the schema defaults filled in. A hand-built object missed fields the
 * engine reads (placeOrder, clusterDays, routeMode...), so every quote on the phone failed with "Could not price".
 * The schema needs one place, so it is parsed with a stand-in and the places put back.
 */
export function completeRequest(r: Partial<QuoteRequest>): QuoteRequest {
  const parsed = QuoteRequest.parse({ ...r, placeIds: r.placeIds?.length ? r.placeIds : ["_"] });
  return { ...parsed, placeIds: r.placeIds ?? [] };
}

export function defaultRequest(): QuoteRequest {
  const start = new Date();
  start.setDate(start.getDate() + 45);
  return completeRequest({
    placeIds: [], nights: 6, startDate: start.toISOString().slice(0, 10),
    adults: 2, childAges: [], travellerType: "couple", tripStyle: "romantic",
    nationality: "IND", departureCity: "DEL", hotelStar: "4 Star", hotelZone: "Central",
    carrier: "FSC", cabin: "Economy", mealPlan: "breakfast", food: "no-preference", pace: "balanced",
    includeVisa: true, includeInsurance: false, includeFlight: false,
    interests: [], firstTimeVisitor: true, transportPreference: "balanced",
    legModes: {}, excludedActivityCodes: [], excludedClusterIds: [], excludedLineKeys: [], lineOverrides: {}, marginPct: null, componentMarginPct: {}, customLines: [], sightseeingMode: "auto",
    addedActivityCodes: [], pinnedClusterIds: [], nightOverrides: {},
  });
}
