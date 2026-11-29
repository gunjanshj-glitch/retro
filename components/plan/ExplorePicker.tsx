"use client";

/**
 * "I want to explore" — for travellers who know the kind of trip, not the place.
 *
 * Reads like a conversation with an agent: who is it for and what is it about, when,
 * roughly what budget — and then photographs of places that fit. The moment something is
 * picked the list stops being "the world" and becomes "what pairs with this": nearby,
 * combinable places, closest first (see `rankExplore`). Still no free text — every control
 * is a bounded choice, so every answer maps onto something the quote engine understands.
 */
import { useEffect, useMemo, useState, type ReactNode } from "react";
import type { CoreBundle, TripStyle } from "@retro/core/atlas/schema";
import { rankExplore, type Budget, type ExploreItem, type GroupKey } from "@retro/core/atlas/explore";
import { THEMES, THEME_BY_ID, type ThemeId, type TripTheme } from "@retro/core/atlas/themes";
import { loadPlacePhotos, type PlacePhotoIndex } from "@/lib/atlas/client";

import { cardClass, fieldClass, selectStyle } from "./theme";

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

const BUDGETS: { value: Budget; label: string; glyph: string; hint: string }[] = [
  { value: "value", label: "Keep it lean", glyph: "₹", hint: "3-star stays, smart choices" },
  { value: "mid", label: "Comfortable", glyph: "₹₹", hint: "4-star stays" },
  { value: "premium", label: "Spare no expense", glyph: "₹₹₹", hint: "5-star and above" },
];

const MAX_THEMES = 3;
const PAGE = 12;

/** What the planner learns from this step beyond the places themselves. */
export type ExplorePreferences = {
  /** The engine trip style of the first theme chosen, so the quote plans the trip that was asked for. */
  style?: TripStyle;
  /** A trip date in the chosen month. */
  startDate?: string;
};

type Props = {
  core: CoreBundle;
  selected: string[];
  onChange: (placeIds: string[] | ((current: string[]) => string[])) => void;
  /** The trip's current start date, so "When?" opens on the month the planner is already assuming. */
  startDate?: string;
  onPreferences?: (prefs: ExplorePreferences) => void;
};

/** A date in `month` that is far enough ahead to book: the 12th, rolling to next year if it has passed. */
export function dateInMonth(month: number, today = new Date()): string {
  const soonest = new Date(today.getTime() + 21 * 86_400_000);
  let year = today.getFullYear();
  let date = new Date(Date.UTC(year, month - 1, 12));
  if (date < soonest) {
    year += 1;
    date = new Date(Date.UTC(year, month - 1, 12));
  }
  return date.toISOString().slice(0, 10);
}

/** "ANGKOR WAT" -> "Angkor Wat": a few catalogue names were typed in capitals. */
function tidyName(name: string): string {
  if (name.length < 4 || name !== name.toUpperCase()) return name;
  return name.toLowerCase().replace(/(^|[\s-])(\p{L})/gu, (_, sep: string, ch: string) => sep + ch.toUpperCase());
}

export function ExplorePicker({ core, selected, onChange, startDate, onPreferences }: Props) {
  const [themeIds, setThemeIds] = useState<ThemeId[]>([]);
  const [month, setMonth] = useState(() => {
    const m = startDate ? Number(startDate.slice(5, 7)) : new Date().getMonth() + 1;
    return m >= 1 && m <= 12 ? m : new Date().getMonth() + 1;
  });
  const [budget, setBudget] = useState<Budget>("mid");
  const [regionId, setRegionId] = useState<string>("any");
  const [open, setOpen] = useState<Partial<Record<GroupKey, number>>>({});
  const [photos, setPhotos] = useState<PlacePhotoIndex>({});

  useEffect(() => {
    let cancelled = false;
    loadPlacePhotos().then((p) => {
      if (!cancelled) setPhotos(p);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const themes = useMemo(
    () => themeIds.map((id) => THEME_BY_ID.get(id)).filter((t): t is TripTheme => Boolean(t)),
    [themeIds],
  );

  const result = useMemo(
    () => rankExplore({ core, themeIds, month, budget, regionId, selected }),
    [core, themeIds, month, budget, regionId, selected],
  );

  const regionName = (id: string | null) => core.regions.find((r) => r.id === id)?.name ?? "";

  // --- choices ------------------------------------------------------------------------------

  const toggleTheme = (id: ThemeId) => {
    const next = themeIds.includes(id)
      ? themeIds.filter((t) => t !== id)
      : [...themeIds, id].slice(-MAX_THEMES);
    setThemeIds(next);
    setOpen({});
    const first = next[0] ? THEME_BY_ID.get(next[0]) : undefined;
    if (first) onPreferences?.({ style: first.style });
  };

  const changeMonth = (m: number) => {
    setMonth(m);
    onPreferences?.({ startDate: dateInMonth(m) });
  };

  /**
   * The first place picked decides the region the list narrows to (and emptying the trip puts
   * it back), so "Anywhere" never lingers once there is a trip to extend. Done here, in the
   * click handler, rather than in an effect that would chase the selection.
   */
  const togglePlace = (id: string) => {
    const place = core.places.find((p) => p.id === id);
    const wasEmpty = selected.length === 0;
    const removing = selected.includes(id);
    onChange((current) => (current.includes(id) ? current.filter((x) => x !== id) : [...current, id]));
    setOpen({});
    if (removing && selected.length === 1) setRegionId("any");
    else if (wasEmpty && place) {
      const region = core.countries.find((c) => c.id === place.countryId)?.regionId;
      if (region) setRegionId(region);
    }
  };

  const picked = result.groups.find((g) => g.key === "picked")?.items ?? [];
  const cardGroups = result.groups.filter((g) => g.key !== "picked");
  const shownCount = cardGroups.reduce((n, g) => n + g.items.length, 0);

  return (
    <div className="flex flex-col gap-6">
      {/* 1 — what is the trip about ------------------------------------------------------- */}
      <section className={`${cardClass} flex flex-col gap-6 p-5 sm:p-7`} aria-labelledby="explore-theme-heading">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 id="explore-theme-heading" className="font-display text-2xl">
              What is the trip about?
            </h2>
            <p className="mt-1 text-sm" style={{ color: "var(--muted)" }}>
              Pick up to three — or skip this and see the best of the world in {MONTHS[month - 1]}.
            </p>
          </div>
          {themeIds.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setThemeIds([]);
                setOpen({});
              }}
              className="text-sm font-semibold underline-offset-4 hover:underline"
              style={{ color: "var(--accent)" }}
            >
              Clear ({themeIds.length})
            </button>
          )}
        </div>

        {(["what", "who"] as const).map((group) => (
          <div key={group} className="flex flex-col gap-3">
            <p className="eyebrow" style={{ margin: 0 }}>
              {group === "what" ? "The experience" : "Who is it for"}
            </p>
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6" role="group" aria-label={group === "what" ? "Experiences" : "Who is travelling"}>
              {THEMES.filter((t) => t.group === group).map((t) => (
                <ThemeTile key={t.id} theme={t} on={themeIds.includes(t.id)} onClick={() => toggleTheme(t.id)} />
              ))}
            </div>
          </div>
        ))}
      </section>

      {/* 2 — when, how much, where --------------------------------------------------------- */}
      <section className={`${cardClass} grid gap-5 p-5 sm:p-7 md:grid-cols-[1fr_1.4fr_1fr]`} aria-label="Trip details">
        <label className="flex flex-col gap-2">
          <span className="text-sm font-bold">When are you going?</span>
          <select value={month} onChange={(e) => changeMonth(Number(e.target.value))} className={fieldClass} style={selectStyle}>
            {MONTHS.map((m, i) => (
              <option key={m} value={i + 1}>
                {m}
              </option>
            ))}
          </select>
        </label>

        <div className="flex flex-col gap-2">
          <span className="text-sm font-bold" id="budget-label">
            Budget
          </span>
          <div
            className="grid grid-cols-3 gap-1 rounded-2xl border-[1.5px] p-1"
            style={{ borderColor: "var(--line-strong)", background: "var(--surface)" }}
            role="radiogroup"
            aria-labelledby="budget-label"
          >
            {BUDGETS.map((b) => {
              const on = b.value === budget;
              return (
                <button
                  key={b.value}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  title={b.hint}
                  onClick={() => setBudget(b.value)}
                  className="flex min-h-[44px] flex-col items-center justify-center rounded-xl px-1.5 py-1 text-center leading-tight transition-colors"
                  style={on ? { background: "var(--sun)", color: "var(--on-sun)", boxShadow: "var(--shadow-sm)" } : { color: "var(--ink)" }}
                >
                  <span className="text-sm font-bold tracking-wide">{b.glyph}</span>
                  <span className="text-[11px] font-semibold">{b.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        <label className="flex flex-col gap-2">
          <span className="text-sm font-bold">{result.anchored ? "Where to add?" : "Anywhere in particular?"}</span>
          <select value={regionId} onChange={(e) => { setRegionId(e.target.value); setOpen({}); }} className={fieldClass} style={selectStyle}>
            <option value="any">{result.anchored ? "Anywhere that pairs well" : "Surprise me"}</option>
            {core.regions.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
        </label>
      </section>

      {/* 3 — the trip so far -------------------------------------------------------------- */}
      {result.anchored && (
        <section
          className="flex flex-col gap-3 rounded-2xl border-[1.5px] p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5"
          style={{ borderColor: "var(--sun-deep)", background: "color-mix(in srgb, var(--sun) 12%, var(--card))" }}
          aria-live="polite"
          data-testid="explore-anchor"
        >
          <div>
            <p className="font-display text-xl leading-tight">
              {picked.length === 1 ? `Building on ${tidyName(picked[0].place.name)}` : "Building on your picks"}
            </p>
            <p className="mt-1 text-sm" style={{ color: "var(--ink-2)" }}>
              Showing places that fit a trip with {picked.length === 1 ? "it" : "them"}, nearest first
              {result.hiddenUnrealistic > 0 && ` — ${result.hiddenUnrealistic} that don't combine sensibly are left out`}.
              {regionId !== "any" && result.anchorRegionId === regionId ? (
                <>
                  {" "}
                  <button type="button" onClick={() => { setRegionId("any"); setOpen({}); }} className="font-semibold underline underline-offset-4" style={{ color: "var(--accent)" }}>
                    Look beyond {regionName(regionId)}
                  </button>
                </>
              ) : null}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {picked.map((i) => (
              <button
                key={i.place.id}
                type="button"
                onClick={() => togglePlace(i.place.id)}
                aria-label={`Remove ${tidyName(i.place.name)}`}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-full border-[1.5px] pl-4 pr-3 text-sm font-semibold"
                style={{ background: "var(--sun)", borderColor: "var(--sun-deep)", color: "var(--on-sun)" }}
              >
                {tidyName(i.place.name)}
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <path d="M6 6l12 12M18 6 6 18" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
                </svg>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* 4 — results ----------------------------------------------------------------------- */}
      <div className="flex flex-col gap-8">
        {cardGroups.map((group) => {
          const collapsed = group.key === "far" && open[group.key] === undefined;
          const limit = open[group.key] ?? PAGE;
          const visible = group.items.slice(0, limit);
          return (
            <section key={group.key} aria-labelledby={`g-${group.key}`}>
              <div className="flex flex-wrap items-baseline justify-between gap-x-4">
                <h2 id={`g-${group.key}`} className="font-display text-2xl">
                  {group.key === "top" ? headline(themes, month) : group.title}
                </h2>
                {group.subtitle && (
                  <p className="text-sm" style={{ color: "var(--muted)" }}>
                    {group.subtitle}
                  </p>
                )}
              </div>
              {group.key === "top" && (
                <p className="mt-1 text-sm" style={{ color: "var(--muted)" }}>
                  {themes.length
                    ? `Ranked on how well each place suits ${joinThemes(themes)} in ${MONTHS[month - 1]}, then on your budget.`
                    : `The places at their best in ${MONTHS[month - 1]}, from all over the world.`}
                </p>
              )}

              {collapsed ? (
                <button
                  type="button"
                  onClick={() => setOpen((o) => ({ ...o, [group.key]: PAGE }))}
                  className="mt-3 inline-flex min-h-11 items-center rounded-full border-[1.5px] px-5 text-sm font-semibold hover:border-[var(--ink)]"
                  style={{ borderColor: "var(--line-strong)", background: "var(--card)" }}
                >
                  Show {group.items.length} places further away
                </button>
              ) : (
                <>
                  <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                    {visible.map((item) => (
                      <PlaceCard
                        key={item.place.id}
                        item={item}
                        month={month}
                        photo={photos[item.place.id]}
                        showDistance={result.anchored}
                        onToggle={() => togglePlace(item.place.id)}
                      />
                    ))}
                  </div>
                  {group.items.length > visible.length && (
                    <div className="mt-5 flex justify-center">
                      <button
                        type="button"
                        onClick={() => setOpen((o) => ({ ...o, [group.key]: limit + PAGE }))}
                        className="inline-flex min-h-11 items-center rounded-full border-[1.5px] px-6 text-sm font-semibold hover:border-[var(--ink)]"
                        style={{ borderColor: "var(--line-strong)", background: "var(--card)" }}
                      >
                        Show more ({group.items.length - visible.length} left)
                      </button>
                    </div>
                  )}
                </>
              )}
            </section>
          );
        })}

        {shownCount === 0 && (
          <div className={`${cardClass} p-8 text-center`}>
            <p className="font-display text-xl">Nothing else fits that combination yet</p>
            <p className="mx-auto mt-1 max-w-md text-sm" style={{ color: "var(--muted)" }}>
              {result.anchored
                ? "Try a different experience, or widen the region — or head to the next step with what you have."
                : "Try fewer experiences, or a different region."}
            </p>
          </div>
        )}
      </div>
    </div>
  );
}

function joinThemes(themes: TripTheme[]): string {
  const names = themes.map((t) => t.label.toLowerCase());
  return names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

function headline(themes: TripTheme[], month: number): string {
  if (!themes.length) return `Best in ${MONTHS[month - 1]}`;
  return themes.length === 1 ? `Best for ${themes[0].label.toLowerCase()}` : "Best matches";
}

// ---------------------------------------------------------------------------
// Theme tile
// ---------------------------------------------------------------------------

function ThemeTile({ theme, on, onClick }: { theme: TripTheme; on: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      title={theme.hint}
      className="group relative flex min-h-[88px] flex-col items-start gap-2 rounded-2xl border-[1.5px] p-3 text-left transition-[border-color,box-shadow,background-color,transform] duration-150 hover:-translate-y-px hover:shadow-[var(--shadow-sm)] sm:min-h-[104px]"
      style={
        on
          ? { background: "color-mix(in srgb, var(--sun) 18%, var(--card))", borderColor: "var(--sun-deep)", boxShadow: "inset 0 0 0 1px var(--sun-deep)" }
          : { background: "var(--card)", borderColor: "var(--line)" }
      }
    >
      <span
        className="flex h-9 w-9 items-center justify-center rounded-xl transition-colors"
        style={on ? { background: "var(--sun)", color: "var(--on-sun)" } : { background: "var(--coral-soft)", color: "var(--accent)" }}
        aria-hidden="true"
      >
        <ThemeIcon id={theme.id} />
      </span>
      <span className="text-sm font-bold leading-tight">{theme.label}</span>
      <span className="hidden text-xs leading-snug sm:block" style={{ color: "var(--muted)" }}>
        {theme.hint}
      </span>
      {on && (
        <span
          className="absolute right-2.5 top-2.5 flex h-5 w-5 items-center justify-center rounded-full"
          style={{ background: "var(--ink)", color: "#fff" }}
          aria-hidden="true"
        >
          <svg width="11" height="11" viewBox="0 0 24 24" fill="none">
            <path d="m5 12.5 4.5 4.5L19 7.5" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </span>
      )}
    </button>
  );
}

/** Simple stroke icons, one per theme. 24×24, drawn to read at 20px. */
function ThemeIcon({ id, size = 20 }: { id: ThemeId; size?: number }) {
  const paths: Record<ThemeId, ReactNode> = {
    family: (
      <>
        <circle cx="8" cy="8" r="3" /><circle cx="17" cy="9.5" r="2.3" />
        <path d="M2.5 20c.4-3.6 2.6-5.5 5.5-5.5s5.1 1.9 5.5 5.5M14.5 14.8c.8-.4 1.6-.5 2.5-.5 2.2 0 3.8 1.5 4.2 4.2" />
      </>
    ),
    romance: <path d="M12 20.5C5 15.5 3 12 3 8.8 3 6.2 5 4.5 7.3 4.5c1.9 0 3.5 1.1 4.7 3 1.2-1.9 2.8-3 4.7-3C19 4.5 21 6.2 21 8.8c0 3.2-2 6.7-9 11.7Z" />,
    honeymoon: <><circle cx="9" cy="14" r="5" /><circle cx="15.5" cy="14" r="5" /><path d="m9 5 1.5 2.2L12 5.5M16 6l-1 2" /></>,
    friends: <><path d="M5 4h14l-7 8.5L5 4ZM12 12.5V20M8 20h8" /><circle cx="17.5" cy="6.5" r="1" /></>,
    easy: <><path d="M5 10h11v4.5a4.5 4.5 0 0 1-4.5 4.5h-2A4.5 4.5 0 0 1 5 14.5V10Z" /><path d="M16 11h1.8a2.2 2.2 0 0 1 0 4.4H15.6M8.5 3.5c-.8 1 .8 1.8 0 2.8M12 3.5c-.8 1 .8 1.8 0 2.8" /></>,
    budget: <><circle cx="12" cy="12" r="8.5" /><path d="M9 8.5h6M9 11.5h6M10 8.5c3.5 0 3.5 4.5 0 4.5L14.5 17" /></>,
    pilgrimage: <><path d="M4 9.5 12 4l8 5.5M5.5 9.5h13M7 9.5V19M12 9.5V19M17 9.5V19M4 19.5h16" /></>,
    wellness: <><path d="M12 21c-5-2.2-7.5-6-7.5-10.5C4.5 8 6 5.5 8 4.5c1.5 1.1 2.5 2.2 4 4.5 1.5-2.3 2.5-3.4 4-4.5 2 1 3.5 3.5 3.5 6 0 4.5-2.5 8.300-7.500 10.500Z" /><path d="M12 9v12" /></>,
    adventure: <><path d="M3 20 9.5 8l4 7 2.5-4 5 9H3Z" /><path d="M9.5 8V3.5l4 1.5-4 1.200" /></>,
    wildlife: <><circle cx="6.500" cy="10" r="1.800" /><circle cx="10.500" cy="6.500" r="1.800" /><circle cx="15.500" cy="6.500" r="1.800" /><circle cx="19" cy="10.500" r="1.800" /><path d="M12.800 11.500c-3 0-5.300 3-5.300 5.200 0 1.800 1.300 2.800 3 2.800 1 0 1.500-.4 2.300-.4s1.300.4 2.300.4c1.700 0 3-1 3-2.800 0-2.200-2.300-5.200-5.300-5.200Z" /></>,
    beach: <><circle cx="12" cy="8" r="3.500" /><path d="M12 2v1M5 8H4M20 8h-1M6.500 3.500l.7.700M17.500 3.500l-.7.700M3 16c1.800 0 1.800 1.500 3.600 1.500S8.400 16 10.200 16s1.800 1.500 3.600 1.500S15.600 16 17.400 16s1.800 1.500 3.600 1.500M3 20.500c1.800 0 1.800 1.500 3.600 1.500" /></>,
    mountains: <><path d="M2.500 19.500 9 7.500l4 7 2.500-3.800 6 8.800h-19Z" /><path d="m7.200 11 1.800 1.600L11 11" /></>,
    culture: <><path d="M3.500 9.500 12 4l8.500 5.500H3.500ZM6 12v6M10 12v6M14 12v6M18 12v6M3.500 20h17" /></>,
    food: <><path d="M7 3v8M4.500 3v5.500A2.500 2.500 0 0 0 7 11a2.500 2.500 0 0 0 2.500-2.500V3M7 11v10M16.500 21V3c-2 1.300-3 3.800-3 7v3h3" /></>,
    city: <><path d="M4 21V9h6v12M10 21V4h7v17M17 21v-8h3.500v8M2.500 21h19" /><path d="M12.500 8h2M12.500 11.500h2M12.500 15h2M6.500 12.500h1M6.500 16h1" /></>,
    offbeat: <><path d="M12 21V4M12 6h6.500l2 2.300-2 2.200H12M12 12.500H5.500l-2 2.200 2 2.300H12" /></>,
    luxury: <><path d="m6.500 4.500-3.500 5L12 20.500l9-11-3.500-5h-11ZM3 9.500h18M9.500 4.500 8 9.500l4 11M14.500 4.500 16 9.500l-4 11" /></>,
  };
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      {paths[id]}
    </svg>
  );
}

// ---------------------------------------------------------------------------
// Place card
// ---------------------------------------------------------------------------

const SEASON_TONE = {
  peak: { bg: "var(--success-soft)", fg: "var(--success)" },
  good: { bg: "var(--sea-2)", fg: "#1d5a85" },
  shoulder: { bg: "var(--warning-soft)", fg: "var(--warning)" },
  poor: { bg: "var(--danger-soft)", fg: "var(--danger)" },
} as const;

function seasonLabel(item: ExploreItem, month: number): string | null {
  const m = MONTHS[month - 1];
  switch (item.season.verdict) {
    case "peak": return `Ideal in ${m}`;
    case "good": return `Good in ${m}`;
    case "shoulder": return item.season.best ? `Mixed in ${m} · best ${item.season.best}` : `Mixed in ${m}`;
    case "poor": return item.season.best ? `Off-season · best ${item.season.best}` : `Off-season in ${m}`;
    default: return null;
  }
}

function matchLabel(fit: number): string {
  return fit >= 90 ? "Excellent match" : fit >= 78 ? "Great match" : "Good match";
}

const PRICE_WORD = ["lean", "mid-range", "premium"] as const;

function PlaceCard({
  item, month, photo, showDistance, onToggle,
}: {
  item: ExploreItem;
  month: number;
  photo: PlacePhotoIndex[string] | undefined;
  showDistance: boolean;
  onToggle: () => void;
}) {
  const [broken, setBroken] = useState(false);
  const name = tidyName(item.place.name);
  const season = seasonLabel(item, month);
  const tone = item.season.verdict ? SEASON_TONE[item.season.verdict] : null;
  const showPhoto = Boolean(photo) && !broken;

  return (
    <button
      type="button"
      aria-pressed={item.selected}
      aria-label={`${name}, ${item.countryName}`}
      onClick={onToggle}
      className="group flex flex-col overflow-hidden rounded-2xl border-[1.5px] bg-[var(--card)] text-left transition-[border-color,box-shadow,transform] duration-200 hover:-translate-y-0.5 hover:shadow-[var(--shadow)]"
      style={{ borderColor: item.selected ? "var(--sun-deep)" : "var(--line)", boxShadow: item.selected ? "0 0 0 1px var(--sun-deep)" : undefined }}
    >
      <div className="relative aspect-[16/10] w-full overflow-hidden" style={{ background: "linear-gradient(135deg, #123a5c, #2a7a96)" }}>
        {!showPhoto && (
          <span className="absolute inset-0 flex items-center justify-center text-white opacity-20" aria-hidden="true">
            <ThemeIcon id={item.matched[0]?.id ?? "offbeat"} size={84} />
          </span>
        )}
        {showPhoto && (
          // eslint-disable-next-line @next/next/no-img-element -- local pre-sized webp thumbnails; the credit rides in the title
          <img
            src={photo!.s}
            alt=""
            title={photo!.c ? `Photo: ${photo!.c}` : undefined}
            loading="lazy"
            decoding="async"
            onError={() => setBroken(true)}
            className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.04]"
          />
        )}
        <div className="absolute inset-0" style={{ background: "linear-gradient(to top, rgba(11,34,56,0.78) 0%, rgba(11,34,56,0.05) 55%)" }} aria-hidden="true" />

        <span className="absolute left-3 top-3 rounded-full px-2.5 py-1 text-[11px] font-bold" style={{ background: "rgba(255,255,255,0.92)", color: "var(--ink)" }}>
          {matchLabel(item.fit)}
        </span>
        <span
          className="absolute right-3 top-3 flex h-8 w-8 items-center justify-center rounded-full border-[1.5px] transition-colors"
          style={item.selected ? { background: "var(--sun)", borderColor: "var(--sun-deep)", color: "var(--on-sun)" } : { background: "rgba(255,255,255,0.92)", borderColor: "transparent", color: "var(--ink)" }}
          aria-hidden="true"
        >
          {item.selected ? (
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none">
              <path d="m5 12.5 4.5 4.5L19 7.5" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          ) : (
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none">
              <path d="M12 5v14M5 12h14" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" />
            </svg>
          )}
        </span>

        <div className="absolute inset-x-3 bottom-2.5 text-white">
          <p className="font-display text-[22px] leading-tight drop-shadow-sm">{name}</p>
          <p className="text-xs font-semibold opacity-90">{item.countryName}</p>
        </div>
      </div>

      <div className="flex flex-1 flex-col gap-2.5 p-3.5">
        {item.matched.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {item.matched.map((t) => (
              <span key={t.id} className="rounded-full px-2 py-0.5 text-[11px] font-bold" style={{ background: "var(--coral-soft)", color: "var(--accent)" }}>
                {t.label}
              </span>
            ))}
          </div>
        )}

        {season && tone && (
          <span className="w-fit rounded-full px-2.5 py-1 text-xs font-semibold" style={{ background: tone.bg, color: tone.fg }}>
            {season}
          </span>
        )}

        <p className="mt-auto flex flex-wrap items-center gap-x-3 gap-y-1 pt-1 text-xs" style={{ color: "var(--muted)" }}>
          <span title={`${PRICE_WORD[item.priceLevel - 1]} to stay`}>
            <span className="sr-only">{PRICE_WORD[item.priceLevel - 1]} cost, </span>
            <b style={{ color: "var(--ink)" }}>{"₹".repeat(item.priceLevel)}</b>
            <span style={{ opacity: 0.35 }}>{"₹".repeat(3 - item.priceLevel)}</span>
          </span>
          {item.nights !== null && (item.nights < 1 ? <span>Day visit</span> : <span>~{item.nights} night{item.nights === 1 ? "" : "s"}</span>)}
          {showDistance && item.distanceKm !== null && item.nearestName && (
            <span className="font-semibold" style={{ color: "var(--ink)" }}>
              {item.distanceKm < 15 ? "Right beside" : `≈ ${item.distanceKm.toLocaleString("en-IN")} km from`} {tidyName(item.nearestName)}
            </span>
          )}
          {item.pairedPackages > 0 && (
            <span className="font-semibold" style={{ color: "var(--success)" }}>
              Often paired
            </span>
          )}
        </p>
      </div>
    </button>
  );
}
