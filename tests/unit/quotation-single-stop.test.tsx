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
 * A one-place quotation reads and works like a multi-place one: the same "Your route" section (how the traveller
 * gets there and home, price against travel time), a way into the outings, and the whole stay planned day by day.
 * It used to drop the route section entirely, leaving the map beside an empty column.
 */
const DIR = path.join("public", "atlas");
const core = CoreBundle.parse(JSON.parse(readFileSync(path.join(DIR, "core.json"), "utf8")));
const routes = (JSON.parse(readFileSync(path.join(DIR, "routes.json"), "utf8")) as { routes: Route[] }).routes;
const visaRules = (JSON.parse(readFileSync(path.join(DIR, "visa.json"), "utf8")) as { rules: VisaRule[] }).rules;

function Harness({ placeIds, nights, onAddStop = () => {} }: { placeIds: string[]; nights: number; onAddStop?: () => void }) {
  const [request, setRequest] = useState(() =>
    QuoteRequest.parse({
      placeIds, nights, startDate: "2027-02-03", adults: 2, childAges: [], travellerType: "couple",
      tripStyle: STYLE_FOR_TRAVELLER.couple, nationality: "IND", departureCity: "DEL", hotelStar: "3 Star",
      hotelZone: "Central", carrier: "FSC", cabin: "Economy", mealPlan: "breakfast", food: "no-preference",
      pace: "balanced", includeVisa: false, includeInsurance: false, includeFlight: false,
    }),
  );
  const quote = useMemo(() => {
    const bundles = new Map<string, DestinationBundle>();
    for (const id of request.placeIds) {
      const file = path.join(DIR, "destinations", `${id}.json`);
      if (existsSync(file)) bundles.set(id, JSON.parse(readFileSync(file, "utf8")));
    }
    return generateQuotation(request, { core, routes, visaRules, bundles });
  }, [request]);
  return (
    <AuthProvider>
      <QuotationView quote={quote} request={request} onChange={setRequest} onBack={() => {}} destinationSummary="Trip" onAddStop={onAddStop} />
    </AuthProvider>
  );
}

describe("a one-place quotation", () => {
  it("has the route section a multi-place one has: the way there, the stay, the way home", () => {
    render(<Harness placeIds={["jaipur"]} nights={6} />);
    const board = screen.getByTestId("route-board");
    expect(within(board).getByRole("heading", { name: "Your route" })).toBeTruthy();
    expect(within(board).getByRole("img", { name: "Route: DEL to Jaipur to DEL" })).toBeTruthy();
    expect(within(board).getByText("6 nights")).toBeTruthy();
    expect(within(board).getByTestId("route-board-summary").textContent).toMatch(/In and out of JP/);
  });

  it("keeps the price-against-travel-time choice, which decides how the traveller gets there", () => {
    render(<Harness placeIds={["jaipur"]} nights={6} />);
    const fastest = within(screen.getByTestId("route-board")).getByRole("button", { name: "Fastest" });
    fireEvent.click(fastest);
    expect(fastest.getAttribute("aria-pressed")).toBe("true");
  });

  it("offers to add a stop where a multi-place route offers to reorder", () => {
    const onAddStop = vi.fn();
    render(<Harness placeIds={["jaipur"]} nights={6} onAddStop={onAddStop} />);
    fireEvent.click(screen.getByRole("button", { name: "+ Add another stop" }));
    expect(onAddStop).toHaveBeenCalled();
  });

  it("leads to its outings even when every one already fits, and plans every day of the stay", () => {
    render(<Harness placeIds={["jaipur"]} nights={6} />);
    const tune = screen.getByRole("region", { name: "Fine-tune your trip" });
    fireEvent.click(within(tune).getByRole("button", { name: /Your outings/ }));
    const plan = screen.getByTestId("sheet-days");
    // Seven days, the middle five each with outings: nothing left empty on a six-night stay.
    expect(within(plan).queryAllByTestId("free-day")).toHaveLength(0);
    expect(within(plan).getAllByRole("checkbox", { name: /^Include / }).length).toBeGreaterThan(5);
  });
});
