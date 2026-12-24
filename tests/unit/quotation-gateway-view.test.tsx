import { afterEach, describe, expect, it, vi } from "vitest";
import { useMemo, useState } from "react";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import path from "node:path";
import { CoreBundle, type DestinationBundle, type Route, type VisaRule } from "@retro/core/atlas/schema";
import { generateQuotation, STYLE_FOR_TRAVELLER } from "@retro/core/atlas/engine";
import { QuoteRequest } from "@retro/core/atlas/engine/types";
import { QuotationView } from "@/components/plan/QuotationView";
import { AuthProvider } from "@/components/auth/AuthProvider";

/**
 * Kolkata to Bangkok and Pattaya. The page has to say where the flight lands,
 * return the trip to Bangkok for the flight home, and still let the traveller
 * slide nights per destination even though Bangkok appears twice in the route.
 */
const DIR = path.join("public", "atlas");
const core = CoreBundle.parse(JSON.parse(readFileSync(path.join(DIR, "core.json"), "utf8")));
const routes = (JSON.parse(readFileSync(path.join(DIR, "routes.json"), "utf8")) as { routes: Route[] }).routes;
const visaRules = (JSON.parse(readFileSync(path.join(DIR, "visa.json"), "utf8")) as { rules: VisaRule[] }).rules;

function bundlesFor(placeIds: string[]): Map<string, DestinationBundle> {
  const map = new Map<string, DestinationBundle>();
  for (const id of placeIds) {
    const place = core.places.find((p) => p.id === id);
    try {
      map.set(id, JSON.parse(readFileSync(path.join(DIR, "destinations", `${place!.slug}.json`), "utf8")));
    } catch {
      /* no bundle for this place */
    }
  }
  return map;
}

const initial = QuoteRequest.parse({
  placeIds: ["bangkok", "pattaya"], nights: 7, startDate: "2026-12-21", adults: 2, childAges: [],
  travellerType: "couple", tripStyle: STYLE_FOR_TRAVELLER.couple, nationality: "IND", departureCity: "CCU",
  hotelStar: "4 Star", hotelZone: "Central", carrier: "FSC", cabin: "Economy", mealPlan: "breakfast",
  food: "no-preference", pace: "balanced", includeVisa: true, includeInsurance: true, includeFlight: true,
});

function Harness() {
  const [request, setRequest] = useState(initial);
  const quote = useMemo(
    () => generateQuotation(request, { core, routes, visaRules, bundles: bundlesFor(request.placeIds) }),
    [request],
  );
  return (
    <AuthProvider>
      <QuotationView quote={quote} request={request} onChange={setRequest} onBack={() => {}} destinationSummary="Thailand" />
    </AuthProvider>
  );
}

const nights = (name: string) => Number(screen.getByLabelText(new RegExp(`^\\d+ nights in ${name}$`)).textContent);
/** Steps a stop's nights to a target with its − and + buttons, as the traveller would. */
const setNights = (name: string, target: number) => {
  for (let guard = 0; nights(name) !== target && guard < 30; guard++)
    fireEvent.click(screen.getByRole("button", { name: `${nights(name) < target ? "More" : "Fewer"} nights in ${name}` }));
};
/** The route as the overview card names it, whichever overlay is open on top. */
const routeHeading = () => within(screen.getByTestId("trip-overview")).getByRole("heading", { level: 2 });
/** Opens one of the quotation's overlays from the button that leads to it. */
const open = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));

describe("the quotation page for a trip that returns to the airport city", () => {
  it("shows where the flight goes from and to, in both directions", () => {
    render(<Harness />);
    open(/^Your flights/);
    const card = screen.getByTestId("flights-card");
    expect(within(card).getByText(/Kolkata \(CCU\) → Suvarnabhumi Airport \(BKK\)/)).toBeTruthy();
    expect(within(card).getByText(/Suvarnabhumi Airport \(BKK\) → Kolkata \(CCU\)/)).toBeTruthy();
    expect(within(card).getByText(/2026-12-21/)).toBeTruthy();
    expect(within(card).getByText(/2026-12-28/)).toBeTruthy();
    expect(within(card).getByText(/BKK and DMK both serve Bangkok/)).toBeTruthy();
  });

  it("marks the day the couple lands and the day they fly home", () => {
    render(<Harness />);
    open("Open plan");
    expect(screen.getByTestId("airport-arrival").textContent).toMatch(/Land · BKK/);
    expect(screen.getByTestId("airport-departure").textContent).toMatch(/Fly home · BKK/);
    expect(screen.getByText(/Land at Suvarnabhumi Airport \(BKK\), transfer to Bangkok and check in/)).toBeTruthy();
    expect(screen.getByText(/transfer to Suvarnabhumi Airport \(BKK\) for the flight home/)).toBeTruthy();
  });

  it("lists the route as Bangkok, Pattaya, Bangkok", () => {
    render(<Harness />);
    expect(routeHeading().textContent).toBe("Bangkok · Pattaya · Bangkok");
  });

  it("has one night stepper per destination, carrying all of its nights", () => {
    render(<Harness />);
    // The nights are set from the Day-by-day overlay.
    open("Open plan");
    expect(screen.getAllByRole("button", { name: /^More nights in / })).toHaveLength(2);
    expect(nights("Bangkok")).toBe(4);
    expect(nights("Pattaya")).toBe(3);
  });

  it("moves both Bangkok visits when Bangkok's nights change, and keeps the airport at both ends", () => {
    render(<Harness />);
    // The nights are set from the Day-by-day overlay.
    open("Open plan");
    setNights("Bangkok", 6);
    expect(nights("Bangkok")).toBe(6);
    expect(routeHeading().textContent).toBe("Bangkok · Pattaya · Bangkok");
    open("Open plan");
    expect(screen.getByTestId("airport-arrival")).toBeTruthy();
    expect(screen.getByTestId("airport-departure")).toBeTruthy();
  });

  it("drops back to Bangkok then Pattaya only when Bangkok has a single night to give, and brings it back", () => {
    render(<Harness />);
    // The nights are set from the Day-by-day overlay.
    open("Open plan");
    setNights("Bangkok", 1);
    expect(routeHeading().textContent).toBe("Pattaya · Bangkok");
    setNights("Bangkok", 4);
    expect(routeHeading().textContent).toBe("Bangkok · Pattaya · Bangkok");
  });

  it("keeps a destination's stepper when its nights go to zero, so it can be brought back", () => {
    render(<Harness />);
    // The nights are set from the Day-by-day overlay.
    open("Open plan");
    setNights("Pattaya", 0);
    expect(nights("Pattaya")).toBe(0);
    expect(routeHeading().textContent).toBe("Bangkok");
    setNights("Pattaya", 3);
    expect(routeHeading().textContent).toBe("Bangkok · Pattaya · Bangkok");
  });

  it("offers a separate transport choice for the way out and the way back", () => {
    render(<Harness />);
    open(/^Getting between stops/);
    expect(screen.getByRole("radiogroup", { name: "Transport from Bangkok to Pattaya" })).toBeTruthy();
    expect(screen.getByRole("radiogroup", { name: "Transport from Pattaya to Bangkok" })).toBeTruthy();
  });
});

describe("the summary bar on the quotation page", () => {
  afterEach(() => vi.unstubAllGlobals());

  /** Stands in for the browser's observer so the test can say when the overview card leaves the screen. */
  const watchOverview = () => {
    let report: (entry: { isIntersecting: boolean; top: number }) => void = () => {};
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(callback: (entries: unknown[]) => void) {
          report = ({ isIntersecting, top }) => callback([{ isIntersecting, boundingClientRect: { top } }]);
        }
        observe() {}
        disconnect() {}
      },
    );
    return (entry: { isIntersecting: boolean; top: number }) => act(() => report(entry));
  };

  it("stays out of the way at the top, and shows the route, price and send button once the overview has scrolled up", () => {
    const scroll = watchOverview();
    render(<Harness />);
    const bar = screen.getByTestId("trip-summary-bar");
    expect(bar.getAttribute("aria-hidden")).toBe("true");

    scroll({ isIntersecting: false, top: -240 });
    expect(bar.getAttribute("aria-hidden")).toBe("false");
    expect(within(bar).getByText("Bangkok · Pattaya · Bangkok")).toBeTruthy();
    expect(within(bar).getByRole("link", { name: "Reserve my experience" }).getAttribute("href")).toBe("#send-for-review");

    // Back at the top the real overview is on screen again, so the bar goes.
    scroll({ isIntersecting: true, top: 12 });
    expect(bar.getAttribute("aria-hidden")).toBe("true");
  });

  it("does not show while the overview is merely below the viewport", () => {
    const scroll = watchOverview();
    render(<Harness />);
    scroll({ isIntersecting: false, top: 900 });
    expect(screen.getByTestId("trip-summary-bar").getAttribute("aria-hidden")).toBe("true");
  });
});
