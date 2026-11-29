/**
 * Who is travelling follows the group (adults and children), never the destination, and never overrides a
 * type the traveller picked unless the group contradicts it.
 */
import { useEffect, useState } from "react";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { CoreBundle } from "@retro/core/atlas/schema";
import { QuoteRequest } from "@retro/core/atlas/engine/types";
import { DecisionMatrix } from "@/components/plan/DecisionMatrix";
import { travellerTypeForParty } from "@/components/plan/TripShape";

const core = CoreBundle.parse(JSON.parse(readFileSync(path.join("public", "atlas", "core.json"), "utf8")));

const start = (): QuoteRequest =>
  QuoteRequest.parse({
    placeIds: ["bali"], nights: 5, startDate: "2027-04-17", adults: 2, childAges: [], travellerType: "couple",
    tripStyle: "romantic", nationality: "IND", departureCity: "DEL", hotelStar: "4 Star", hotelZone: "Central",
    carrier: "LCC", cabin: "Economy", mealPlan: "breakfast", food: "no-preference", pace: "balanced",
    includeVisa: true, includeInsurance: false, includeFlight: false,
  });

let latest: QuoteRequest = start();
function Harness({ initial = start() }: { initial?: QuoteRequest }) {
  const [request, setRequest] = useState<QuoteRequest>(initial);
  useEffect(() => {
    latest = request;
  }, [request]);
  return <DecisionMatrix core={core} value={request} onChange={(fn) => setRequest(fn)} />;
}

const click = (label: string) => fireEvent.click(screen.getByRole("button", { name: label }));
const pickType = (name: string) =>
  fireEvent.click(within(screen.getByRole("radiogroup", { name: "Traveller type" })).getByRole("radio", { name }));

describe("travellerTypeForParty", () => {
  it("reads the group the way an agent would", () => {
    expect(travellerTypeForParty(1, 0)).toBe("solo");
    expect(travellerTypeForParty(2, 0)).toBe("couple");
    expect(travellerTypeForParty(4, 0)).toBe("friends");
    expect(travellerTypeForParty(2, 1)).toBe("family");
    expect(travellerTypeForParty(1, 2)).toBe("family");
  });
});

describe("DecisionMatrix: who is travelling", () => {
  it("keeps the type a request arrives with", async () => {
    render(<Harness initial={{ ...start(), adults: 3, travellerType: "family" }} />);
    await act(async () => {});
    expect(latest.travellerType).toBe("family");
  });

  it("follows the group until the traveller picks", async () => {
    render(<Harness />);
    await act(async () => {});
    click("Increase children");
    expect(latest.travellerType).toBe("family");
    expect(latest.childAges).toHaveLength(1);
    click("Decrease children");
    expect(latest.travellerType).toBe("couple");
    click("Increase adults");
    expect(latest.travellerType).toBe("friends");
    click("Decrease adults");
    click("Decrease adults");
    expect(latest.travellerType).toBe("solo");
  });

  it("never overwrites a purpose the traveller chose, but children still make it a family", async () => {
    render(<Harness />);
    await act(async () => {});
    pickType("Business");
    click("Increase adults");
    expect(latest.travellerType).toBe("business");
    click("Increase children");
    expect(latest.travellerType).toBe("family");
  });

  it("corrects a chosen type the group contradicts", async () => {
    render(<Harness />);
    await act(async () => {});
    pickType("Couple");
    click("Increase adults");
    expect(latest.travellerType).toBe("friends");
  });
});
