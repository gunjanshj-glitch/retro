import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { CoreBundle, type DestinationBundle, type Route, type VisaRule } from "@retro/core/atlas/schema";
import { generateQuotation, STYLE_FOR_TRAVELLER } from "@retro/core/atlas/engine";
import { QuoteRequest } from "@retro/core/atlas/engine/types";

/**
 * The journey map shows a day trip the traveller added as a day out and back from its stop, never as a stop of
 * its own, and says so to a screen reader too.
 */
const DIR = path.join("public", "atlas");
const core = CoreBundle.parse(JSON.parse(readFileSync(path.join(DIR, "core.json"), "utf8")));
const routes = (JSON.parse(readFileSync(path.join(DIR, "routes.json"), "utf8")) as { routes: Route[] }).routes;
const visaRules = (JSON.parse(readFileSync(path.join(DIR, "visa.json"), "utf8")) as { rules: VisaRule[] }).rules;

vi.mock("@/lib/atlas/client", () => ({ loadCore: async () => core }));
// No outline in a unit test: the map still places its stops with the built-in projection.
vi.stubGlobal("fetch", () => Promise.reject(new Error("offline")));

import { JourneyMap } from "@/components/plan/trip/JourneyMap";

function quote(extra: Partial<QuoteRequest> = {}) {
  const bundles = new Map<string, DestinationBundle>();
  for (const id of ["panaji", "north-goa", "south-goa"]) {
    const file = path.join(DIR, "destinations", `${id}.json`);
    if (existsSync(file)) bundles.set(id, JSON.parse(readFileSync(file, "utf8")));
  }
  const request = QuoteRequest.parse({
    placeIds: ["panaji"], nights: 6, startDate: "2027-02-03", adults: 2, childAges: [], travellerType: "couple",
    tripStyle: STYLE_FOR_TRAVELLER.couple, nationality: "IND", departureCity: "DEL", hotelStar: "3 Star", hotelZone: "Outskirts",
    carrier: "FSC", cabin: "Economy", mealPlan: "breakfast", food: "no-preference", pace: "balanced",
    includeVisa: false, includeInsurance: false, includeFlight: false, ...extra,
  });
  return { request, quote: generateQuotation(request, { core, routes, visaRules, bundles }) };
}

describe("day trips on the journey map", () => {
  it("draws nothing extra until a day trip is added", async () => {
    const { request, quote: q } = quote();
    render(<JourneyMap quote={q} request={request} />);
    await screen.findByTestId("journey-map");
    expect(screen.queryAllByTestId("map-day-trip")).toHaveLength(0);
  });

  it("draws an added day trip as a day out from its stop, and names it", async () => {
    const offer = quote().quote.suggestions.find((s) => s.dayTrip?.placeId === "north-goa")!;
    const { request, quote: q } = quote({ pinnedClusterIds: [offer.clusterId!] });
    render(<JourneyMap quote={q} request={request} />);
    await waitFor(() => expect(screen.getAllByTestId("map-day-trip")).toHaveLength(1));
    expect(screen.getByText("Day trip · North Goa")).toBeTruthy();
    expect(screen.getByRole("img").getAttribute("aria-label")).toMatch(/Panaji \(6 nights\)\. Day trip to North Goa\./);
  });
});
