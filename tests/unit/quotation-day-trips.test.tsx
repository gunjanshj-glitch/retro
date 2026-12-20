import { describe, expect, it, vi } from "vitest";
import { useMemo, useState } from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { CoreBundle, type DestinationBundle, type Route, type VisaRule } from "@retro/core/atlas/schema";
import { generateQuotation, STYLE_FOR_TRAVELLER } from "@retro/core/atlas/engine";
import { QuoteRequest } from "@retro/core/atlas/engine/types";
import { QuotationView } from "@/components/plan/QuotationView";
import { AuthProvider } from "@/components/auth/AuthProvider";

/**
 * Day trips on the quotation page (spec: docs/superpowers/specs/2026-12-20-single-stop-addons-day-trips.md §5).
 * A stay with free days shows how to fill them, one tap puts a day trip on a free day, day trips only ever go on
 * whole days, and a stay with free days and nothing to offer says so instead of going quiet.
 */
const DIR = path.join("public", "atlas");
const core = CoreBundle.parse(JSON.parse(readFileSync(path.join(DIR, "core.json"), "utf8")));
const routes = (JSON.parse(readFileSync(path.join(DIR, "routes.json"), "utf8")) as { routes: Route[] }).routes;
const visaRules = (JSON.parse(readFileSync(path.join(DIR, "visa.json"), "utf8")) as { rules: VisaRule[] }).rules;

function bundlesFor(ids: string[]): Map<string, DestinationBundle> {
  const map = new Map<string, DestinationBundle>();
  for (const id of ids) {
    const file = path.join(DIR, "destinations", `${id}.json`);
    if (existsSync(file)) map.set(id, JSON.parse(readFileSync(file, "utf8")));
  }
  return map;
}

const requestFor = (placeIds: string[], nights: number) =>
  QuoteRequest.parse({
    placeIds, nights, startDate: "2027-02-03", adults: 2, childAges: [], travellerType: "couple",
    tripStyle: STYLE_FOR_TRAVELLER.couple, nationality: "IND", departureCity: "DEL", hotelStar: "3 Star",
    hotelZone: "Outskirts", carrier: "FSC", cabin: "Economy", mealPlan: "breakfast", food: "no-preference",
    pace: "balanced", includeVisa: false, includeInsurance: false, includeFlight: false,
  });

/** The real view, re-priced on every edit, with `loaded` standing for the files the browser has fetched. */
function Harness({ placeIds, nights, loaded, onAddStop, dayTripsReady = true }: {
  placeIds: string[]; nights: number; loaded: string[]; onAddStop?: () => void; dayTripsReady?: boolean;
}) {
  const [request, setRequest] = useState(() => requestFor(placeIds, nights));
  const quote = useMemo(
    () => generateQuotation(request, { core, routes, visaRules, bundles: bundlesFor([...request.placeIds, ...loaded]) }),
    [request, loaded],
  );
  return (
    <AuthProvider>
      <QuotationView quote={quote} request={request} onChange={setRequest} onBack={() => {}} destinationSummary="Trip"
        onAddStop={onAddStop} dayTripsReady={dayTripsReady} />
    </AuthProvider>
  );
}
const GOA = ["north-goa", "south-goa"];
const fineTune = () => screen.getByRole("region", { name: "Fine-tune your trip" });

describe("day trips on the quotation page", () => {
  it("names the day trips on the add-on tile and lists them under their stop", () => {
    render(<Harness placeIds={["panaji"]} nights={6} loaded={GOA} />);
    const tile = within(fineTune()).getByRole("button", { name: /Add an outing/ });
    expect(tile.textContent).toMatch(/2 day trips from Panaji/);
    fireEvent.click(tile);
    const north = screen.getByTestId("day-trip-north-goa");
    expect(screen.getByText("Day trips from Panaji")).toBeTruthy();
    expect(north.textContent).toMatch(/Day trip · 25m each way · in your car with driver/);
  });

  it("only offers whole days, free ones first, never the arrival or departure day", () => {
    render(<Harness placeIds={["panaji"]} nights={6} loaded={GOA} />);
    fireEvent.click(within(fineTune()).getByRole("button", { name: /Add an outing/ }));
    const options = within(screen.getByTestId("day-trip-north-goa")).getAllByRole("option").slice(1).map((o) => o.textContent!);
    expect(options[0]).toMatch(/· free$/);
    expect(options.some((o) => /^Day 1 /.test(o))).toBe(false);
    expect(options.some((o) => /^Day 7 /.test(o))).toBe(false);
  });

  it("fills a free day in one tap, from the free day itself", () => {
    render(<Harness placeIds={["panaji"]} nights={6} loaded={GOA} />);
    fireEvent.click(screen.getByRole("button", { name: "Open plan" }));
    const freeBefore = screen.getAllByTestId("free-day").length;
    const fill = screen.getAllByRole("button", { name: /Fill day \d+ with a day trip/ })[0];
    const day = Number(fill.getAttribute("aria-label")!.match(/day (\d+)/)![1]);
    fireEvent.click(fill);

    fireEvent.click(within(screen.getByTestId("day-trip-north-goa")).getByRole("button", { name: `Fill free day ${day}` }));
    fireEvent.click(screen.getByRole("button", { name: `Day ${day}, Panaji: Day trip · North Goa. Open the day-by-day plan.` }));
    expect(screen.queryAllByTestId("free-day")).toHaveLength(freeBefore - 1);
    expect(screen.getByText(/Day trip to North Goa: about 25m each way, back in Panaji for the night/)).toBeTruthy();
  });

  it("says there is nothing more to add, and offers a stop, when free days have nothing to fill them", () => {
    const onAddStop = vi.fn();
    render(<Harness placeIds={["mysuru"]} nights={6} loaded={[]} onAddStop={onAddStop} />);
    const tile = within(fineTune()).getByRole("button", { name: /Nothing more to add in Mysuru/ });
    fireEvent.click(tile);
    expect(onAddStop).toHaveBeenCalled();
  });

  it("does not say so while the nearby places are still loading", () => {
    render(<Harness placeIds={["mysuru"]} nights={6} loaded={[]} onAddStop={() => {}} dayTripsReady={false} />);
    expect(within(fineTune()).queryByRole("button", { name: /Nothing more to add/ })).toBeNull();
  });
});
