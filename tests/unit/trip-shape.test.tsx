/**
 * The options step's trip check: the nights meter goes red, with a way out, the moment the trip has days with
 * nothing planned, and stays green while every day has something in it.
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { NightsMeter, comfortableNights, nightsZone } from "@/components/plan/TripShape";

describe("nights zones", () => {
  const b = { min: 4, recommended: 5 };
  it("reads green up to a comfortable length, amber past it, red past what the stops can fill", () => {
    expect(nightsZone(5, b, 9)).toBe("ideal");
    expect(nightsZone(comfortableNights(5), b, 12)).toBe("ideal");
    expect(nightsZone(comfortableNights(5) + 1, b, 12)).toBe("long");
    expect(nightsZone(10, b, 6)).toBe("empty");
  });
});

describe("the nights meter", () => {
  const base = { min: 4, max: 12, recommended: 5, pace: "balanced" as const, onNights: () => {} };

  it("warns in red and offers to shorten the trip when days run empty", () => {
    const onNights = vi.fn();
    const onPace = vi.fn();
    render(<NightsMeter {...base} nights={10} fillable={6} freeDays={[{ name: "Bali", count: 4 }]} onNights={onNights} onPace={onPace} />);
    expect(screen.getByTestId("nights-meter").dataset.zone).toBe("empty");
    expect(screen.getByRole("alert").textContent).toMatch(/4 days with nothing planned \(4 in Bali\)/);
    fireEvent.click(screen.getByRole("button", { name: "Shorten to 6 nights" }));
    expect(onNights).toHaveBeenCalledWith(6);
    fireEvent.click(screen.getByRole("button", { name: "Plan fuller days" }));
    expect(onPace).toHaveBeenCalledWith("packed");
  });

  it("goes red when the plan has a free day even inside the fillable length", () => {
    render(<NightsMeter {...base} nights={6} fillable={9} freeDays={[{ name: "Pattaya", count: 1 }]} />);
    expect(screen.getByTestId("nights-meter").dataset.zone).toBe("empty");
    expect(screen.getByRole("button", { name: "Shorten to 5 nights" })).toBeTruthy();
  });

  it("stays quiet when every day has something planned", () => {
    render(<NightsMeter {...base} nights={5} fillable={9} freeDays={[]} />);
    expect(screen.getByTestId("nights-meter").dataset.zone).toBe("ideal");
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
