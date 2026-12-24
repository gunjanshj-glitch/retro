/**
 * Turns a quotation's days into an experience album: one page per day with a headline, a line of colour and the
 * moments planned for it. Pure functions, so the album, the saved-trip page and tests all tell the same story.
 */
import type { PlannedActivity, PlannedDay } from "@retro/core/atlas/engine/types";
import videosFile from "@/content/experience-videos.json";

export type AlbumMoment = { title: string; sub: string; clusterId: string | null; hours: number };
export type AlbumDay = {
  dayNumber: number;
  date: string;
  placeId: string;
  placeName: string;
  kicker: string;
  title: string;
  line: string;
  moments: AlbumMoment[];
};

/** "Udhampur Circuit & Shivalik Lakes (Highland Pine Forests …)" → "Udhampur Circuit & Shivalik Lakes"; "Tea plantations." → "Tea plantations". */
export function cleanTitle(s: string): string {
  return s
    .replace(/\s*\([^)]*\)\s*/g, " ")
    .replace(/[.;:,\s]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** The data's placeholder names ("Cluster 1", "CLUSTER 2") say nothing; fall back to the first attraction. */
function momentTitle(a: PlannedActivity): string {
  const t = cleanTitle(a.title);
  if (!t || /^cluster\s*\d+$/i.test(t)) return cleanTitle(a.attractions[0] ?? a.title);
  return t;
}

function momentSub(a: PlannedActivity, title: string): string {
  return a.attractions
    .map(cleanTitle)
    .filter((x) => x && x.toLowerCase() !== title.toLowerCase())
    .slice(0, 3)
    .join(" · ");
}

export function momentsOf(day: PlannedDay): AlbumMoment[] {
  return day.activities
    .filter((a) => a.clusterId || a.dayTrip)
    .map((a) => {
      const title = a.dayTrip ? `Day out to ${a.dayTrip.placeName}` : momentTitle(a);
      return { title, sub: momentSub(a, title), clusterId: a.clusterId, hours: a.hours };
    });
}

export function albumDay(day: PlannedDay, isFirst: boolean, isLast: boolean): AlbumDay {
  const moments = momentsOf(day);
  const place = day.placeName;
  const lead = moments[0]?.title;
  let kicker: string;
  let title: string;
  let line: string;

  const dayTrip = day.activities.find((a) => a.dayTrip)?.dayTrip;
  if (isFirst || day.dayKind === "arrival") {
    kicker = "Arrival";
    title = `Welcome to ${place}`;
    line = lead ? `Settle in, then ease into the trip with ${lead}.` : "Settle in, unpack and let the trip begin.";
  } else if (isLast || day.dayKind === "departure") {
    kicker = "Farewell";
    title = lead ? `One last look: ${lead}` : `Goodbye, ${place}`;
    line = "A final morning to soak it in before the journey home.";
  } else if (dayTrip) {
    kicker = "Day out";
    title = `A day out to ${dayTrip.placeName}`;
    line = `Out from ${place} and back by evening.`;
  } else if (day.isTransferDay || day.dayKind === "transfer") {
    kicker = "On the move";
    title = lead ? `On to ${place}, and ${lead}` : `The road to ${place}`;
    line = "Watch the landscape change on the way.";
  } else if (moments.length) {
    kicker = "Explore";
    title = lead!;
    line =
      moments.length > 1
        ? `Then ${moments.slice(1).map((m) => m.title).join(", then ")}.`
        : moments[0].sub
          ? `${moments[0].sub.replace(/ · /g, ", ")}, at your pace.`
          : `A full day around ${place}, at your pace.`;
  } else {
    kicker = "At leisure";
    title = `A slow day in ${place}`;
    line = "Nothing planned on purpose: wander, rest, or ask us for ideas.";
  }
  return { dayNumber: day.dayNumber, date: day.date, placeId: day.placeId, placeName: place, kicker, title, line, moments };
}

export function albumOf(days: PlannedDay[]): AlbumDay[] {
  return days.map((d, i) => albumDay(d, i === 0, i === days.length - 1));
}

/* ------------------------------------------------------------------------------------------------------------ */
/* Videos                                                                                                         */
/* ------------------------------------------------------------------------------------------------------------ */

/**
 * A short clip of an experience, from content/experience-videos.json. Matched to a day by, in order of strength:
 * the exact outing (clusterIds), words in what the day does (keywords, e.g. "rafting", "shikara"), then the place.
 */
export type ExperienceVideo = {
  src: string;
  poster?: string;
  title: string;
  clusterIds?: string[];
  keywords?: string[];
  placeIds?: string[];
};

const VIDEOS = (videosFile as { videos: ExperienceVideo[] }).videos;

export function pickVideo(day: AlbumDay, videos: ExperienceVideo[] = VIDEOS): ExperienceVideo | null {
  const text = [day.title, day.line, ...day.moments.flatMap((m) => [m.title, m.sub])].join(" ").toLowerCase();
  const clusters = new Set(day.moments.map((m) => m.clusterId).filter(Boolean));
  let best: { v: ExperienceVideo; score: number } | null = null;
  for (const v of videos) {
    let score = 0;
    if (v.clusterIds?.some((c) => clusters.has(c))) score = 3;
    else if (v.keywords?.some((k) => k && new RegExp(`\\b${k.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`).test(text))) score = 2;
    else if (v.placeIds?.includes(day.placeId)) score = 1;
    if (score && (!best || score > best.score)) best = { v, score };
  }
  return best?.v ?? null;
}
