"use client";

/**
 * The parts of the options step that tell a traveller whether the trip they are shaping makes sense, the way an
 * agent would across the desk: how long it should run and when it runs out of things to do (NightsMeter), whether
 * the date is a good time to go (SeasonHint), and what these places are best for (BestFor).
 */
import type { CoreBundle, TravellerType, TripStyle } from "@retro/core/atlas/schema";
import type { QuoteRequest } from "@retro/core/atlas/engine/types";
import { excursionOf } from "@retro/core/atlas/engine/dmc";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Nights up to which a trip reads as a normal length for these stops; past it, longer than most people book. */
export function comfortableNights(recommended: number): number {
  return Math.max(recommended + 2, Math.round(recommended * 1.35));
}

export type NightsZone = "short" | "ideal" | "long" | "empty";

export function nightsZone(nights: number, b: { min: number; recommended: number }, fillable: number | null): NightsZone {
  if (fillable != null && nights > fillable) return "empty";
  if (nights > comfortableNights(b.recommended)) return "long";
  if (nights < b.min) return "short";
  return "ideal";
}

const ZONE_COLOUR: Record<NightsZone, string> = {
  short: "var(--line-strong)",
  ideal: "var(--success)",
  long: "var(--sun-deep)",
  empty: "var(--danger)",
};

type MeterProps = {
  nights: number;
  min: number;
  max: number;
  recommended: number;
  /** Nights the stops can fill with outings; null while it is being worked out. */
  fillable: number | null;
  /** Free days in the trip as it stands, by stop. */
  freeDays: { name: string; count: number }[];
  pace: QuoteRequest["pace"];
  onNights: (n: number) => void;
  onPace?: (p: QuoteRequest["pace"]) => void;
};

/**
 * The nights slider, with the road ahead painted on it: green while the length suits these stops, amber where it
 * is longer than most people book, red where the days run out of things to do and become free days. The slider
 * still goes everywhere; the colour and the line under it make sure nobody gets an empty day as a surprise.
 */
export function NightsMeter({ nights, min, max, recommended, fillable, freeDays, pace, onNights, onPace }: MeterProps) {
  const span = Math.max(1, max - min);
  const pct = (n: number) => `${((Math.min(Math.max(n, min), max) - min) / span) * 100}%`;
  const comfy = Math.min(comfortableNights(recommended), max);
  const empty = fillable != null && fillable < max ? fillable : null;
  const totalFree = freeDays.reduce((a, f) => a + f.count, 0);
  // The plan as it stands has the last word: nights can be spread so one stop runs dry before the trip is long.
  const zone: NightsZone = totalFree > 0 ? "empty" : nightsZone(nights, { min, recommended }, fillable);
  const shortenTo = Math.max(min, totalFree > 0 ? nights - totalFree : fillable ?? nights);
  const longEnd = empty != null ? Math.min(empty, max) : max;

  return (
    <div className="flex flex-col gap-3" data-testid="nights-meter" data-zone={zone}>
      <div className="flex items-end justify-between gap-4">
        <div>
          <span className="font-display text-4xl tabular-nums leading-none" style={{ color: zone === "empty" ? "var(--danger)" : "var(--ink)" }}>
            {nights}
          </span>
          <span className="ml-1.5 text-sm font-semibold" style={{ color: "var(--muted)" }}>
            nights · {nights + 1} days
          </span>
        </div>
        <ZoneBadge zone={zone} />
      </div>

      <div className="relative pt-1">
        {/* the zones, painted under the slider */}
        <div className="relative h-2.5 overflow-hidden rounded-full" style={{ background: "var(--surface)" }} aria-hidden="true">
          <span className="absolute inset-y-0 left-0" style={{ width: pct(comfy), background: "color-mix(in srgb, var(--success) 55%, transparent)" }} />
          {comfy < longEnd && (
            <span className="absolute inset-y-0" style={{ left: pct(comfy), width: `calc(${pct(longEnd)} - ${pct(comfy)})`, background: "color-mix(in srgb, var(--sun-deep) 60%, transparent)" }} />
          )}
          {empty != null && (
            <span className="absolute inset-y-0 right-0" style={{ left: pct(empty), background: "repeating-linear-gradient(135deg, color-mix(in srgb, var(--danger) 70%, transparent) 0 6px, color-mix(in srgb, var(--danger) 45%, transparent) 6px 12px)" }} />
          )}
          <span className="absolute inset-y-0 left-0 rounded-full transition-[width] duration-200" style={{ width: pct(nights), boxShadow: `inset 0 0 0 2px ${ZONE_COLOUR[zone]}` }} />
        </div>
        {/* the recommended length */}
        <span className="absolute top-[-2px] h-4 w-[3px] -translate-x-1/2 rounded-full" style={{ left: pct(recommended), background: "var(--ink)" }} aria-hidden="true" />
        <input
          type="range"
          min={min}
          max={max}
          value={nights}
          onChange={(e) => onNights(Number(e.target.value))}
          className="relative -mt-4 h-8 w-full cursor-pointer appearance-none bg-transparent [&::-moz-range-thumb]:h-6 [&::-moz-range-thumb]:w-6 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-[3px] [&::-moz-range-thumb]:border-white [&::-moz-range-thumb]:bg-[var(--ink)] [&::-webkit-slider-thumb]:h-6 [&::-webkit-slider-thumb]:w-6 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:border-[3px] [&::-webkit-slider-thumb]:border-white [&::-webkit-slider-thumb]:bg-[var(--ink)] [&::-webkit-slider-thumb]:shadow-[0_2px_8px_rgba(11,34,56,0.35)]"
          aria-label="Number of nights"
          aria-valuetext={`${nights} nights${zone === "empty" ? `, ${totalFree || nights - (fillable ?? nights)} free days` : ""}`}
        />
        <div className="flex justify-between text-[11px] font-semibold tabular-nums" style={{ color: "var(--muted)" }}>
          <span>{min}</span>
          <span>Recommended {recommended}</span>
          <span>{max}</span>
        </div>
      </div>

      {zone === "empty" ? (
        <div
          role="alert"
          className="flex flex-col gap-2 rounded-xl border-[1.5px] px-3.5 py-3 text-sm"
          style={{ borderColor: "var(--danger)", background: "var(--danger-soft)", color: "var(--danger)" }}
          data-testid="free-days-warning"
        >
          <p className="font-semibold">
            {totalFree > 0
              ? `${totalFree} day${totalFree > 1 ? "s" : ""} with nothing planned (${freeDays.map((f) => `${f.count} in ${f.name}`).join(", ")}).`
              : `Past ${fillable} nights these stops run out of things to do, so the extra days will be free days.`}
          </p>
          <p style={{ color: "var(--ink-2)" }}>
            Fine if you want time to relax. Otherwise shorten the trip, add another stop, or plan fuller days.
          </p>
          <div className="flex flex-wrap gap-2">
            {shortenTo < nights && (
              <button type="button" onClick={() => onNights(shortenTo)} className="inline-flex min-h-9 items-center rounded-full border-[1.5px] px-3.5 text-xs font-bold" style={{ borderColor: "var(--danger)", background: "var(--card)", color: "var(--danger)" }}>
                Shorten to {shortenTo} nights
              </button>
            )}
            {onPace && pace !== "packed" && (
              <button type="button" onClick={() => onPace("packed")} className="inline-flex min-h-9 items-center rounded-full border-[1.5px] px-3.5 text-xs font-bold" style={{ borderColor: "var(--line-strong)", background: "var(--card)", color: "var(--ink)" }}>
                Plan fuller days
              </button>
            )}
          </div>
        </div>
      ) : zone === "long" ? (
        <p className="text-xs leading-snug" style={{ color: "var(--warning)" }}>
          Longer than most trips to these places. There is still something to do every day
          {fillable != null && fillable < max ? `, up to ${fillable} nights` : ""}.
        </p>
      ) : (
        <p className="text-xs leading-snug" style={{ color: "var(--muted)" }}>
          {fillable == null
            ? "Checking how much there is to do…"
            : `Every day has something planned${fillable < max ? `. These stops fill up to ${fillable} nights at a ${pace} pace` : ""}.`}
        </p>
      )}
    </div>
  );
}

function ZoneBadge({ zone }: { zone: NightsZone }) {
  const [label, style] =
    zone === "empty"
      ? ["Free days ahead", { background: "var(--danger-soft)", color: "var(--danger)" }]
      : zone === "long"
        ? ["Long trip", { background: "var(--warning-soft)", color: "var(--warning)" }]
        : zone === "short"
          ? ["Short", { background: "var(--surface)", color: "var(--ink-2)" }]
          : ["Good length", { background: "var(--success-soft)", color: "var(--success)" }];
  return (
    <span className="rounded-full px-3 py-1 text-xs font-bold" style={style}>
      {label}
    </span>
  );
}

/** The stops a trip will actually sleep at: an attraction-place counts as its hub city. */
function stopsOf(placeIds: string[]): string[] {
  return [...new Set(placeIds.map((id) => excursionOf(id)?.hub ?? id))];
}

function avgByMonth(core: CoreBundle, placeIds: string[], key: "monthOverall" | "monthWeather" | "monthPrice"): number[] | null {
  const summaries = stopsOf(placeIds).map((id) => core.placeSummaries.find((s) => s.placeId === id)).filter(Boolean);
  const withData = summaries.filter((s) => s && (s as Record<string, unknown>)[key]);
  if (!withData.length) return null;
  return MONTHS.map((_, i) => {
    const vals = withData.map((s) => Number(((s as unknown as Record<string, Record<string, number>>)[key])[String(i + 1)] ?? 0));
    return vals.reduce((a, v) => a + v, 0) / vals.length;
  });
}

/** Contiguous runs of the best months, "Nov–Feb", wrapping round the year end. */
function bestMonths(scores: number[]): string {
  const top = Math.max(...scores);
  const good = scores.map((s) => s >= top - 6);
  if (good.every(Boolean)) return "all year";
  const runs: [number, number][] = [];
  for (let i = 0; i < 12; i++) {
    if (!good[i] || good[(i + 11) % 12]) continue;
    let j = i;
    while (good[(j + 1) % 12] && (j + 1) % 12 !== i) j = (j + 1) % 12;
    runs.push([i, j]);
  }
  return runs.map(([a, b]) => (a === b ? MONTHS[a] : `${MONTHS[a]}–${MONTHS[b]}`)).join(", ");
}

/** "Great time to go" or "Monsoon months: lower prices, more rain" for the month the trip starts. */
export function SeasonHint({ core, placeIds, startDate }: { core: CoreBundle; placeIds: string[]; startDate: string }) {
  const overall = avgByMonth(core, placeIds, "monthOverall");
  const weather = avgByMonth(core, placeIds, "monthWeather");
  const price = avgByMonth(core, placeIds, "monthPrice");
  if (!overall || !weather) return null;
  const m = Number(startDate.slice(5, 7)) - 1;
  if (!(m >= 0 && m < 12)) return null;
  const score = overall[m];
  const wet = weather[m] < 62;
  // Price is a level (higher is dearer, see scripts/etl/month-price.ts): a month well under the year's average.
  const cheap = price ? price[m] <= price.reduce((a, b) => a + b, 0) / price.length - 10 : false;
  const [tone, label, detail] =
    score >= 80
      ? ["success", "Great time to go", wet ? "Some showers are likely." : "Usually good weather."]
      : score >= 68
        ? ["neutral", "A good time to go", wet ? "Expect some rain." : cheap ? "Often better hotel rates." : "Weather is mostly kind."]
        : ["warning", "Off season", wet ? "Wetter or hotter weather, but quieter and often cheaper." : "Not the best weather, but quieter and often cheaper."];
  const style =
    tone === "success"
      ? { background: "var(--success-soft)", color: "var(--success)" }
      : tone === "warning"
        ? { background: "var(--warning-soft)", color: "var(--warning)" }
        : { background: "var(--surface)", color: "var(--ink-2)" };
  return (
    <div className="flex flex-col gap-2" data-testid="season-hint">
      <p className="flex items-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold" style={style}>
        <span aria-hidden="true">{tone === "success" ? "☀" : tone === "warning" ? "☂" : "⛅"}</span>
        <span>
          {MONTHS[m]}: {label}. <span className="font-normal">{detail}</span>
        </span>
      </p>
      <div className="flex items-end gap-[3px]" aria-label={`Best months to visit: ${bestMonths(overall)}`} role="img">
        {overall.map((s, i) => (
          <span key={i} className="flex flex-1 flex-col items-center gap-1">
            <span
              className="w-full rounded-sm"
              style={{
                height: `${6 + Math.max(0, s - 40) * 0.45}px`,
                background: i === m ? "var(--ink)" : s >= 80 ? "color-mix(in srgb, var(--success) 60%, transparent)" : s >= 68 ? "var(--line-strong)" : "color-mix(in srgb, var(--sun-deep) 45%, transparent)",
              }}
            />
            <span className="text-[9px] font-semibold" style={{ color: i === m ? "var(--ink)" : "var(--muted)" }}>
              {MONTHS[i][0]}
            </span>
          </span>
        ))}
      </div>
      <p className="text-[11px]" style={{ color: "var(--muted)" }}>
        Best months: {bestMonths(overall)}
      </p>
    </div>
  );
}

const STYLE_LABEL: Partial<Record<TripStyle, string>> = {
  honeymoon: "Honeymoons",
  family: "Families",
  romantic: "Couples",
  adventure: "Adventure",
  culture: "Culture",
  wellness: "Wellness",
  wildlife: "Wildlife",
  beach: "Beaches",
};
const THEME_LABEL: Record<string, string> = {
  relaxation: "relaxing",
  nature: "nature",
  food: "food",
  nightlife: "nightlife",
  shopping: "shopping",
  history: "history",
  photography: "photography",
};

/** What the chosen stops score best for, as one-tap trip styles, plus their strongest themes. */
export function BestFor({ core, placeIds, tripStyle, onStyle }: { core: CoreBundle; placeIds: string[]; tripStyle: TripStyle; onStyle: (s: TripStyle) => void }) {
  const summaries = stopsOf(placeIds).map((id) => core.placeSummaries.find((s) => s.placeId === id)).filter((s): s is NonNullable<typeof s> => Boolean(s?.styleScores));
  if (!summaries.length) return null;
  const avg = (k: string) => summaries.reduce((a, s) => a + Number((s.styleScores as Record<string, number>)[k] ?? 0), 0) / summaries.length;
  const styles = (Object.keys(STYLE_LABEL) as TripStyle[]).map((k) => ({ k, v: avg(k) })).sort((a, b) => b.v - a.v).slice(0, 3);
  const themes = Object.keys(THEME_LABEL).map((k) => ({ k, v: avg(k) })).sort((a, b) => b.v - a.v).slice(0, 2);
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs" data-testid="best-for">
      <span className="font-semibold" style={{ color: "var(--muted)" }}>
        Best for
      </span>
      {styles.map(({ k }) => (
        <button
          key={k}
          type="button"
          onClick={() => onStyle(k)}
          aria-pressed={tripStyle === k}
          className="inline-flex min-h-8 items-center rounded-full border px-3 font-semibold transition-colors hover:border-[var(--ink)]"
          style={tripStyle === k ? { borderColor: "var(--sun-deep)", background: "var(--sun)", color: "var(--on-sun)" } : { borderColor: "var(--line-strong)", background: "var(--card)", color: "var(--ink)" }}
        >
          {STYLE_LABEL[k]}
        </button>
      ))}
      <span style={{ color: "var(--muted)" }}>· strong on {themes.map((t) => THEME_LABEL[t.k]).join(" and ")}</span>
    </div>
  );
}

/**
 * The kind of trip a group usually is, read from who is in it: children make it a family trip, one adult
 * travels solo, two are a couple and three or more are friends. A default the traveller can change, never a
 * rule; purposes such as business, stag or pilgrimage cannot be read from a head count.
 */
export function travellerTypeForParty(adults: number, children: number): TravellerType {
  if (children > 0) return "family";
  if (adults <= 1) return "solo";
  if (adults === 2) return "couple";
  return "friends";
}
