import { describe, expect, it } from "vitest";
import { outingTitle, readableAreaName } from "@retro/core/display-names";
import { readableAreaName as fromEngine } from "@retro/core/atlas/engine/dmc";

describe("outingTitle", () => {
  it.each([
    ["MUNNAR TOWN CORE", "Munnar Town Core"],
    ["TEA GARDENS / ESTATE BELT", "Tea Gardens / Estate Belt"],
    ["WEST BANK NECROPOLIS (VALLEY OF THE KINGS AREA)", "West Bank Necropolis (Valley of the Kings Area)"],
    ["SIKANDRA / AKBAR'S TOMB CORE", "Sikandra / Akbar's Tomb Core"],
    ["CONÍMBRIGA ROMAN RUINS", "Conímbriga Roman Ruins"],
    ["DANUBE BEND / SZENTENDRE, VISEGRÁD & ESZTERGOM", "Danube Bend / Szentendre, Visegrád & Esztergom"],
    ["MCG / SPORTS CORE", "MCG / Sports Core"],
    ["LAW GARDEN / CG ROAD–NAVRANGPURA CORE", "Law Garden / CG Road–Navrangpura Core"],
    ["UNESCO OLD TOWN 40KM AWAY", "UNESCO Old Town 40km Away"],
    ["THE CITY OF LIGHTS", "The City of Lights"],
  ])("%s → %s", (raw, shown) => expect(outingTitle(raw)).toBe(shown));

  it("leaves names that already have lower case alone", () => {
    expect(outingTitle("Eiffel Tower and Seine Icons")).toBe("Eiffel Tower and Seine Icons");
    expect(outingTitle("GALTaji")).toBe("GALTaji");
  });
});

describe("readableAreaName (what quotes and the phone call an area)", () => {
  it("drops the file's internal suffix and re-cases", () => {
    expect(readableAreaName("WASKADUWA BEACH CORE")).toBe("Waskaduwa Beach");
    expect(readableAreaName("CASTLE AND MONASTERY QUARTER")).toBe("Castle and Monastery Quarter");
    expect(readableAreaName("MCG / SPORTS CORE")).toBe("MCG / Sports");
    expect(readableAreaName("Eiffel Tower and Seine Icons")).toBe("Eiffel Tower and Seine Icons");
  });
  it("is the one the engine uses", () => expect(fromEngine).toBe(readableAreaName));
});
