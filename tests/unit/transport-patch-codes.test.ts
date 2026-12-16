import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import patch from "../../content/transport-patch.json";

// A rail hub keyed by a code that is also an airport code (Lucknow LKO, Gwalior GWL, Chandigarh CDG vs Paris CDG)
// replaces the airport in the shared hubs table: Lucknow trips then land at "Lucknow Charbagh" by plane.
describe("transport patch hub codes", () => {
  const core = JSON.parse(readFileSync("public/atlas/core.json", "utf8")) as { placeAirports?: Record<string, { iata: string }> };
  const airportCodes = new Set(Object.values(core.placeAirports ?? {}).map((a) => a.iata));
  const hubs = patch.hubs as Record<string, { kind: string }>;

  it("never keys a rail station by an airport code", () => {
    const clashes = Object.entries(hubs).filter(([code, h]) => h.kind === "rail" && airportCodes.has(code)).map(([code]) => code);
    expect(clashes).toEqual([]);
  });

  it("only maps airports to stations that exist as rail hubs", () => {
    const map = (patch as { airportRailheads?: Record<string, string> }).airportRailheads ?? {};
    const bad = Object.entries(map).filter(([, code]) => hubs[code]?.kind !== "rail");
    expect(bad).toEqual([]);
  });
});
