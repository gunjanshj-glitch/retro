import { describe, expect, it } from "vitest";
import type { PlannedActivity, PlannedDay } from "@retro/core/atlas/engine/types";
import { albumOf, cleanTitle, pickVideo, type ExperienceVideo } from "@/lib/experience-album";

const act = (title: string, clusterId: string | null, attractions: string[] = []): PlannedActivity => ({
  clusterId, code: null, title, hours: 3, attractions, walkingIntensity: null, locked: false, pricePerPersonInr: 0,
});
const day = (n: number, placeName: string, kind: PlannedDay["dayKind"], activities: PlannedActivity[] = []): PlannedDay => ({
  dayNumber: n, date: `2026-11-0${n}`, placeId: placeName.toLowerCase(), placeName, isTransferDay: kind === "transfer", isFreeDay: false,
  dayKind: kind, transfer: null, activities, excludedActivities: [], activeHours: 0, budgetHours: 8, hotelPlaceId: null,
  meals: { breakfast: true, lunch: false, dinner: false }, notes: [],
});

describe("experience album", () => {
  it("cleans the data's titles: drops bracketed asides and trailing full stops", () => {
    expect(cleanTitle("Udhampur Circuit & Shivalik Lakes (Highland Pine Forests & Sacred Waters)")).toBe("Udhampur Circuit & Shivalik Lakes");
    expect(cleanTitle("Tea plantations.")).toBe("Tea plantations");
  });

  it("writes each day as a moment: arrival, explore, on the move, farewell", () => {
    const album = albumOf([
      day(1, "Cochin", "arrival", [act("Fort Kochi", "cochin:cluster:fort", ["Fort Kochi", "Chinese Fishing Nets"])]),
      day(2, "Munnar", "full", [act("Tea Gardens", "munnar:cluster:tea", ["Tea plantations."]), act("Mattupetty Dam", "munnar:cluster:dam")]),
      day(3, "Alleppey", "transfer"),
      day(4, "Kanyakumari", "full", [act("CLUSTER 1", "kk:cluster:cluster-1", ["Kanyakumari Main Beach & Sangam (three-sea confluence)"])]),
      day(5, "Cochin", "departure"),
    ]);
    expect(album.map((d) => d.kicker)).toEqual(["Arrival", "Explore", "On the move", "Explore", "Farewell"]);
    expect(album[0].title).toBe("Welcome to Cochin");
    expect(album[0].moments[0]).toMatchObject({ title: "Fort Kochi", sub: "Chinese Fishing Nets" });
    expect(album[1]).toMatchObject({ title: "Tea Gardens", line: "Then Mattupetty Dam." });
    expect(album[3].line).toBe("A full day around Kanyakumari, at your pace.");
    expect(album[2].title).toBe("The road to Alleppey");
    // A placeholder "Cluster 1" name gives way to its first attraction.
    expect(album[3].title).toBe("Kanyakumari Main Beach & Sangam");
    expect(album[4].title).toBe("Goodbye, Cochin");
  });

  it("describes a single-outing day by its places rather than repeating the headline", () => {
    const [, d] = albumOf([
      day(1, "Trivandrum", "arrival"),
      day(2, "Trivandrum", "full", [act("Kovalam Coastal", "t:cluster:kovalam", ["Lighthouse Beach", "Hawah Beach"])]),
      day(3, "Trivandrum", "departure"),
    ]);
    expect(d).toMatchObject({ title: "Kovalam Coastal", line: "Lighthouse Beach, Hawah Beach, at your pace." });
  });

  it("picks the best-matching clip per day: exact outing, then a word in the plan, then the place", () => {
    const [d] = albumOf([day(1, "Srinagar", "full", [act("Dal Lake shikara ride", "srinagar:cluster:dal")])]);
    const byPlace: ExperienceVideo = { src: "/v/srinagar.mp4", title: "Srinagar", placeIds: ["srinagar"] };
    const byWord: ExperienceVideo = { src: "/v/shikara.mp4", title: "Shikara", keywords: ["shikara"] };
    const byOuting: ExperienceVideo = { src: "/v/dal.mp4", title: "Dal", clusterIds: ["srinagar:cluster:dal"] };
    expect(pickVideo(d, [])).toBeNull();
    expect(pickVideo(d, [byPlace])?.src).toBe("/v/srinagar.mp4");
    expect(pickVideo(d, [byPlace, byWord])?.src).toBe("/v/shikara.mp4");
    expect(pickVideo(d, [byPlace, byWord, byOuting])?.src).toBe("/v/dal.mp4");
    // A keyword matches whole words only: "raft" must not match "aircraft".
    const [plane] = albumOf([day(1, "Delhi", "full", [act("Aircraft museum", "delhi:cluster:air")])]);
    expect(pickVideo(plane, [{ src: "/v/raft.mp4", title: "Rafting", keywords: ["raft"] }])).toBeNull();
  });
});
