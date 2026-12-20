"use client";

/**
 * The planner flow: choose where, choose how, see the quote.
 *
 * All three steps run client-side against the compiled bundles, so the
 * quotation recomputes instantly as the traveller adjusts anything and the site
 * stays a pure static export.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { GlassPanel } from "@/components/ui/GlassPanel";
import { AtlasPicker } from "./AtlasPicker";
import { DecisionMatrix } from "./DecisionMatrix";
import { QuotationView } from "./QuotationView";
import { ExplorePicker } from "./ExplorePicker";
import { PackageBrowseRail } from "./PackageBrowseRail";
import { btnGhost, btnPrimary, cardClass } from "./theme";
import { useQuotation } from "@/lib/atlas/use-quotation";
import { STYLE_FOR_TRAVELLER } from "@retro/core/atlas/engine";
import type { Quotation, QuoteRequest } from "@retro/core/atlas/engine/types";
import type { CoreBundle } from "@retro/core/atlas/schema";
import { computeNightsBounds } from "@retro/core/atlas/engine/bounds";
import { formatInr } from "@retro/core/atlas/engine/text";

type Step = "mode" | "where" | "options" | "quote";
type Mode = "known" | "explore";

function defaultRequest(): QuoteRequest {
  const start = new Date();
  start.setDate(start.getDate() + 45);
  return {
    placeIds: [],
    nights: 6,
    startDate: start.toISOString().slice(0, 10),
    adults: 2,
    childAges: [],
    travellerType: "couple",
    tripStyle: STYLE_FOR_TRAVELLER.couple,
    nationality: "IND",
    departureCity: "DEL",
    hotelStar: "4 Star",
    hotelZone: "Central",
    carrier: "FSC",
    cabin: "Economy",
    mealPlan: "breakfast",
    food: "no-preference",
    pace: "balanced",
    includeVisa: true,
    includeInsurance: false,
    includeFlight: false,
    // No interests stated yet: the destinations' own decision rules that turn
    // on one stay undecided rather than being guessed at.
    interests: [],
    firstTimeVisitor: true,
    transportPreference: "balanced",
    transferBasis: "auto",
    legModes: {},
    excludedActivityCodes: [],
    excludedClusterIds: [],
    excludedLineKeys: [],
    lineOverrides: {},
    marginPct: null,
    componentMarginPct: {},
    customLines: [],
    sightseeingMode: "auto",
    addedActivityCodes: [],
    pinnedClusterIds: [],
    placeOrder: [], routeMode: "auto",
    nightOverrides: {},
    clusterDays: {},
    customOutings: [],
    useLearning: true,
    learningOptOutKeys: [],
  };
}

export function PlannerWizard() {
  const [step, setStep] = useState<Step>("mode");
  const [mode, setMode] = useState<Mode>("known");
  const [request, setRequest] = useState<QuoteRequest>(defaultRequest);

  // A link can open the planner on a trip: /plan?places=bangkok,phuket&step=options (or step=quote).
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const places = (params.get("places") ?? "").split(",").map((p) => p.trim()).filter(Boolean);
    if (!places.length) return;
    // A one-shot read of the address on mount: window only exists after it, and nothing else depends on it.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setRequest((r) => ({ ...r, placeIds: places }));
    const to = params.get("step");
    setStep(to === "quote" ? "quote" : to === "where" ? "where" : "options");
  }, []);

  // The options step runs the engine too, on the rate card only (no live search on every slider move), so it
  // can show the shape of the trip, warn about empty days and give a rough figure as the traveller decides.
  const [coreSeen, setCoreSeen] = useState<CoreBundle | null>(null);
  const nightsMax = useMemo(
    () => (coreSeen && request.placeIds.length ? computeNightsBounds(coreSeen, request.placeIds, { travellerType: request.travellerType, tripStyle: request.tripStyle }).max : 0),
    [coreSeen, request.placeIds, request.travellerType, request.tripStyle],
  );
  const { core: loadedCore, quote, error, pending, capacity, dayTripsReady } = useQuotation(request, step === "quote" || step === "options", {
    live: step === "quote",
    capacityAt: step === "options" ? nightsMax : 0,
  });
  const core = loadedCore;
  if (core && core !== coreSeen) setCoreSeen(core);
  const freeDays = useMemo(() => freeDaysOf(quote), [quote]);

  // Human-readable place list for a final-approval request's subject/summary
  // line only — the engine and the stored snapshot both deal exclusively in
  // place ids, so this is derived fresh rather than threaded through state.
  const destinationSummary = useMemo(() => {
    if (!core) return "";
    return request.placeIds
      .map((id) => core.places.find((p) => p.id === id)?.name)
      .filter((name): name is string => Boolean(name))
      .join(", ");
  }, [core, request.placeIds]);

  const setPlaces = useCallback((placeIds: string[] | ((current: string[]) => string[])) => {
    // Changing the destinations invalidates any per-place night override, and
    // any transport mode the traveller had pinned to a leg that may no longer
    // exist. Resolved against the live state rather than a captured array so a
    // fast burst of map clicks can't overwrite one another.
    setRequest((r) => ({
      ...r,
      placeIds: typeof placeIds === "function" ? placeIds(r.placeIds) : placeIds,
      nightOverrides: {},
      legModes: {},
    }));
  }, []);

  // Steps are state, not routes, so the browser keeps the old scroll offset when one replaces another and the
  // next step (the long quotation especially) would open part-way down. Return to the top when the step changes.
  // The first render is skipped so a reload or a ?step= link keeps the browser's own scroll handling.
  const shownStep = useRef(step);
  useEffect(() => {
    if (shownStep.current === step) return;
    shownStep.current = step;
    window.scrollTo({ top: 0, left: 0, behavior: "instant" });
  }, [step]);

  if (error) {
    return (
      <GlassPanel className="p-6">
        <p role="alert" style={{ color: "var(--danger)" }}>
          {error}
        </p>
      </GlassPanel>
    );
  }

  if (!core) {
    return (
      <div className="flex min-h-[40vh] items-center justify-center gap-3" role="status" style={{ color: "var(--muted)" }}>
        <Spinner />
        Loading the atlas…
      </div>
    );
  }

  const canContinue = request.placeIds.length > 0;

  return (
    <div className={`mx-auto flex w-full flex-col gap-8 ${step === "quote" ? "" : "max-w-6xl"}`}>
      {step !== "mode" && <Progress step={step} canQuote={canContinue} onStep={setStep} />}

      {step === "mode" && (
        <section className="flex flex-col gap-10">
          <div className="flex flex-col gap-6">
            <div className="flex flex-col gap-2">
              <p className="eyebrow">Plan your trip</p>
              <h1 className="font-display text-4xl md:text-5xl">Where shall we take you?</h1>
              <p className="max-w-xl text-base" style={{ color: "var(--muted)" }}>
                Start from the map if you already have places in mind, or let us suggest destinations that suit
                the trip you are after.
              </p>
            </div>
            <div className="grid gap-5 md:grid-cols-2">
              <ModeCard
                icon={<MapPinIcon />}
                visual={<RoutePreview />}
                title="I know where I want to go"
                body="Pick your destinations on the map and we will build the itinerary and the price around them."
                onClick={() => {
                  setMode("known");
                  setStep("where");
                }}
              />
              <ModeCard
                icon={<CompassIcon />}
                visual={<StylePreview />}
                title="I want to explore"
                body="Tell us the kind of trip you are after and we will suggest destinations that suit it."
                onClick={() => {
                  setMode("explore");
                  setStep("where");
                }}
              />
            </div>
          </div>

          <PackageBrowseRail />
        </section>
      )}

      {step === "where" && (
        <section className="flex flex-col gap-6">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="flex flex-col gap-2">
              <p className="eyebrow">{mode === "known" ? "Search or pick on the map" : "Tell us your style"}</p>
              <h1 className="font-display text-3xl md:text-4xl">
                {mode === "known" ? "Choose your destinations" : "Find your trip"}
              </h1>
            </div>
            <span
              className="rounded-full border px-3 py-1 text-sm font-semibold tabular-nums"
              style={{ borderColor: "var(--line)", background: "var(--surface)", color: "var(--ink)" }}
              aria-live="polite"
            >
              {request.placeIds.length} selected
            </span>
          </div>

          {mode === "known" ? (
            <AtlasPicker core={core} selected={request.placeIds} onChange={setPlaces} />
          ) : (
            <ExplorePicker
              core={core}
              selected={request.placeIds}
              onChange={setPlaces}
              startDate={request.startDate}
              onPreferences={(prefs) =>
                setRequest((r) => ({
                  ...r,
                  tripStyle: prefs.style ?? r.tripStyle,
                  startDate: prefs.startDate ?? r.startDate,
                }))
              }
            />
          )}

          {/* The map picker carries its own trip list beside the map. */}
          {mode !== "known" && request.placeIds.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {request.placeIds.map((id) => {
                const place = core.places.find((p) => p.id === id);
                if (!place) return null;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setPlaces(request.placeIds.filter((x) => x !== id))}
                    className="inline-flex min-h-10 items-center gap-1.5 rounded-full border-[1.5px] pl-4 pr-3 text-sm font-semibold transition-colors hover:bg-[var(--sun-deep)]"
                    style={{ background: "var(--sun)", borderColor: "var(--sun-deep)", color: "var(--on-sun)" }}
                    aria-label={`Remove ${place.name}`}
                  >
                    {place.name}
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                      <path d="M6 6l12 12M18 6 6 18" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
                    </svg>
                  </button>
                );
              })}
            </div>
          )}

          {request.placeIds.length > 0 && (
            <p className="text-sm" style={{ color: "var(--muted)" }} data-testid="suggested-length">
              {(() => {
                const b = computeNightsBounds(core, request.placeIds, { travellerType: request.travellerType, tripStyle: request.tripStyle });
                return `A trip like this usually runs ${b.recommended} nights (${b.min}–${Math.min(b.max, b.recommended + 4)} works well). You can set the length on the next step.`;
              })()}
            </p>
          )}

          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() => setStep("mode")}
              className={btnGhost}
            >
              Back
            </button>
            <button
              type="button"
              disabled={!canContinue}
              onClick={() => setStep("options")}
              className={btnPrimary}
            >
              Continue
              <span aria-hidden="true">→</span>
            </button>
          </div>
        </section>
      )}

      {step === "options" && (
        <section className="flex flex-col gap-8">
          <div className="flex flex-col gap-2">
            <p className="eyebrow">Shape your trip</p>
            <h1 className="font-display text-3xl md:text-4xl">Four quick questions</h1>
            <p className="max-w-2xl text-sm" style={{ color: "var(--muted)" }}>
              Everything starts on a sensible choice for these destinations. Change what matters to you, and watch the
              bar below: it shows how full the trip is and a rough price as you go.
            </p>
          </div>
          <div className={`${cardClass} p-5 sm:p-7 md:p-8`}>
            <DecisionMatrix
              core={core}
              value={request}
              onChange={setRequest}
              fillableNights={capacity?.fillableNights ?? null}
              freeDays={freeDays}
            />
          </div>
          <TripBar quote={quote} request={request} freeDays={freeDays} onContinue={() => setStep("quote")} />
          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() => setStep("where")}
              className={btnGhost}
            >
              Back
            </button>

          </div>
        </section>
      )}

      {step === "quote" &&
        (quote ? (
          <QuotationView
            quote={quote}
            request={request}
            onChange={setRequest}
            onBack={() => setStep("options")}
            destinationSummary={destinationSummary}
            pricing={pending}
            dayTripsReady={dayTripsReady}
            onAddStop={() => setStep("where")}
          />
        ) : (
          <div className="flex items-center gap-3 py-16" role="status" style={{ color: "var(--muted)" }}>
            <Spinner />
            Building your quotation…
          </div>
        ))}
    </div>
  );
}

function Progress({ step, canQuote, onStep }: { step: Step; canQuote: boolean; onStep: (s: Step) => void }) {
  const steps: [Step, string][] = [
    ["where", "Destinations"],
    ["options", "Your trip"],
    ["quote", "Quotation"],
  ];
  const activeIndex = steps.findIndex(([s]) => s === step);
  return (
    <nav aria-label="Planner progress">
      <ol className="flex items-center gap-2 sm:gap-3">
        {steps.map(([s, label], i) => {
          const done = i < activeIndex;
          const current = i === activeIndex;
          // Any step can be revisited, and a later one reached directly once there is a destination to plan.
          const reachable = !current && (done || canQuote);
          return (
            <li
              key={s}
              className="flex min-w-0 items-center gap-2 sm:gap-3"
              aria-current={s === step ? "step" : undefined}
            >
              <button
                type="button"
                disabled={!reachable}
                onClick={() => onStep(s)}
                className="flex min-w-0 items-center gap-2 rounded-full enabled:cursor-pointer enabled:hover:opacity-80 disabled:cursor-default sm:gap-3"
                aria-label={reachable ? `Go to step ${i + 1}: ${label}` : undefined}
              >
              <span
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border-[1.5px] text-sm font-bold tabular-nums"
                style={
                  current
                    ? { background: "var(--sun)", borderColor: "var(--sun-deep)", color: "var(--on-sun)" }
                    : done
                      ? { background: "var(--ink)", borderColor: "var(--ink)", color: "#fff" }
                      : { background: "var(--card)", borderColor: "var(--line-strong)", color: "var(--muted)" }
                }
                aria-hidden="true"
              >
                {done ? (
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none">
                    <path d="m5 12.5 4.5 4.5L19 7.5" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                ) : (
                  i + 1
                )}
              </span>
              <span
                className={`truncate text-sm font-semibold ${current ? "" : "hidden sm:inline"}`}
                style={{ color: current ? "var(--ink)" : done ? "var(--ink)" : "var(--muted)" }}
              >
                <span className="sr-only">Step {i + 1}: </span>
                {label}
                {done && <span className="sr-only"> (done)</span>}
              </span>
              </button>
              {i < steps.length - 1 && (
                <span
                  className="h-[2px] w-6 shrink-0 rounded-full sm:w-12"
                  style={{ background: done ? "var(--ink)" : "var(--line-strong)" }}
                  aria-hidden="true"
                />
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

/** Free days in a planned trip, counted per stop. */
function freeDaysOf(quote: Quotation | null): { name: string; count: number }[] {
  if (!quote) return [];
  const byPlace = new Map<string, number>();
  for (const d of quote.days) if (d.isFreeDay) byPlace.set(d.placeName, (byPlace.get(d.placeName) ?? 0) + 1);
  return [...byPlace.entries()].map(([name, count]) => ({ name, count }));
}

/**
 * The trip as it stands, pinned to the bottom of the options step: how long, how full, a rough figure, and the
 * way on. It turns red when the trip has days with nothing planned, so that never arrives as a surprise.
 */
function TripBar({ quote, request, freeDays, onContinue }: { quote: Quotation | null; request: QuoteRequest; freeDays: { name: string; count: number }[]; onContinue: () => void }) {
  const free = freeDays.reduce((a, f) => a + f.count, 0);
  const outings = quote ? quote.days.reduce((a, d) => a + d.activities.filter((x) => x.clusterId).length, 0) : 0;
  const stops = quote ? new Set(quote.stays.map((s) => s.placeId)).size : request.placeIds.length;
  return (
    <div
      className="sticky bottom-3 z-20 flex items-center justify-between gap-3 rounded-2xl border-[1.5px] px-4 py-3 shadow-[var(--shadow-lg)] backdrop-blur sm:px-5"
      style={{
        borderColor: free ? "var(--danger)" : "var(--line)",
        background: free ? "color-mix(in srgb, var(--danger-soft) 92%, transparent)" : "var(--glass-strong)",
      }}
      data-testid="trip-bar"
      aria-live="polite"
    >
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-0.5 text-xs sm:text-sm">
        <span className="font-bold" style={{ color: "var(--ink)" }}>
          {request.nights} nights · {stops} stop{stops === 1 ? "" : "s"}
        </span>
        <span className="hidden sm:inline" style={{ color: "var(--muted)" }}>{quote ? `${outings} outing${outings === 1 ? "" : "s"} planned` : "Planning…"}</span>
        <span className="font-semibold" style={{ color: free ? "var(--danger)" : "var(--success)" }}>
          {quote ? (free ? `${free} free day${free > 1 ? "s" : ""}` : "No empty days") : ""}
        </span>
        {quote && (
          <span className="basis-full sm:basis-auto" style={{ color: "var(--muted)" }}>
            <span className="hidden sm:inline">Rough estimate </span>
            <span className="sm:hidden">≈ </span>
            <strong className="tabular-nums" style={{ color: "var(--ink)" }}>
              {formatInr(Math.round(quote.totals.perPerson / 500) * 500)}
            </strong>{" "}
            pp{request.includeFlight ? " with flights" : ", land only"}
          </span>
        )}
      </div>
      <button type="button" onClick={onContinue} className={`${btnPrimary} shrink-0 px-4 sm:px-6`}>
        See my trip <span aria-hidden="true">→</span>
      </button>
    </div>
  );
}

function Spinner() {
  return (
    <svg className="h-5 w-5 animate-spin" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="9" stroke="var(--line-strong)" strokeWidth="3" />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="var(--accent)" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

function ModeCard({
  icon, visual, title, body, onClick,
}: {
  icon: React.ReactNode;
  visual: React.ReactNode;
  title: string;
  body: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="lift group relative flex min-h-56 flex-col justify-end overflow-hidden rounded-3xl border p-6 text-left shadow-[var(--shadow-sm)] hover:border-[var(--sun-deep)] sm:p-8"
      style={{ borderColor: "var(--line)", background: "var(--card)" }}
    >
      {/* Ambient accent glow behind the icon, on hover — purely decorative,
          gives the large empty card body somewhere for the eye to land. */}
      <div
        className="pointer-events-none absolute -right-10 -top-10 h-48 w-48 rounded-full opacity-0 blur-3xl transition-opacity duration-500 group-hover:opacity-100"
        style={{ background: "color-mix(in srgb, var(--sun) 45%, transparent)" }}
        aria-hidden="true"
      />
      {/* A tiny preview of what this path feels like, so the two choices read
          differently at a glance. Decorative; the text carries the meaning. */}
      <div className="pointer-events-none absolute right-5 top-5 sm:right-8 sm:top-8" aria-hidden="true">
        {visual}
      </div>
      <div
        className="relative mb-5 flex h-16 w-16 items-center justify-center rounded-2xl transition-transform duration-300 group-hover:scale-105"
        style={{ background: "var(--coral-soft)", color: "var(--accent)" }}
        aria-hidden="true"
      >
        {icon}
      </div>
      <h2 className="font-display relative text-2xl sm:text-3xl">{title}</h2>
      <p className="relative mt-2 max-w-sm text-sm leading-relaxed" style={{ color: "var(--muted)" }}>
        {body}
      </p>
      <span
        className="relative mt-5 inline-flex w-fit items-center gap-1.5 text-sm font-bold transition-transform duration-300 group-hover:translate-x-1"
        style={{ color: "var(--accent)" }}
      >
        Get started
        <span aria-hidden="true">→</span>
      </span>
    </button>
  );
}

/** A tiny map tile: three pins joined by a route that draws itself on hover.
    Same frame as the photo fan on the sibling card, and the same sun pins the
    real map picker uses, so it previews the screen it leads to. */
function RoutePreview() {
  const pins: [number, number][] = [[26, 60], [64, 38], [106, 54]];
  return (
    <div
      className="route-preview relative h-[84px] w-[132px] overflow-hidden rounded-xl border-2 shadow-[var(--shadow-sm)]"
      style={{ borderColor: "var(--card)", background: "var(--surface)" }}
    >
      <svg width="132" height="84" viewBox="0 0 132 84" fill="none" className="absolute inset-0">
        {/* faint graticule + landmass, the way the picker's map reads */}
        <g stroke="var(--line)" strokeWidth="1">
          <path d="M0 28H132M0 56H132M44 0V84M88 0V84" />
        </g>
        <path
          d="M-4 70C10 52 22 66 40 54s22-30 46-26 34-12 52-6v70H-4Z"
          fill="color-mix(in srgb, var(--muted) 12%, transparent)"
          stroke="var(--line-strong)"
          strokeWidth="1"
        />
        <path
          className="route-preview-line"
          d="M26 60C40 60 48 40 64 38s28 20 42 16"
          stroke="var(--sun-deep)"
          strokeWidth="2"
          strokeLinecap="round"
          strokeDasharray="1 6"
        />
        {pins.map(([x, y], i) => (
          <g key={i} transform={`translate(${x} ${y})`}>
            <ellipse cx="0" cy="0.5" rx="4" ry="1.5" fill="var(--ink)" opacity="0.12" />
            <g className="route-pin" style={{ transitionDelay: `${i * 70}ms` }}>
              <path
                transform="scale(0.85) translate(-12 -21)"
                d="M12 21s-6.5-6.19-6.5-11A6.5 6.5 0 0 1 18.5 10c0 4.81-6.5 11-6.5 11Z"
                fill="var(--sun)"
                stroke="var(--sun-deep)"
                strokeWidth="1.6"
                strokeLinejoin="round"
              />
              <circle cx="0" cy="-9.4" r="2.6" fill="var(--on-sun)" />
            </g>
          </g>
        ))}
      </svg>
    </div>
  );
}

/** A fan of destination photos that spreads out on card hover. */
function StylePreview() {
  const tiles = [
    { src: "/media/egypt/poster-portrait.webp", cls: "photo-fan-left" },
    { src: "/media/norway/poster-portrait.webp", cls: "photo-fan-right" },
    { src: "/media/maldives/poster-portrait.webp", cls: "photo-fan-mid" },
  ];
  return (
    <div className="photo-fan relative h-[84px] w-[132px]">
      {tiles.map((t) => (
        <div
          key={t.src}
          className={`photo-fan-tile ${t.cls} absolute bottom-0 left-1/2 h-[76px] w-14 overflow-hidden rounded-xl border-2 shadow-[var(--shadow-sm)]`}
          style={{ borderColor: "var(--card)" }}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={t.src} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover" />
        </div>
      ))}
    </div>
  );
}

/** A pin dropping onto a map — "I know where I want to go". */
function MapPinIcon() {
  return (
    <svg width="32" height="32" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M12 21s-6.5-6.19-6.5-11A6.5 6.5 0 0 1 18.5 10c0 4.81-6.5 11-6.5 11Z"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
      <circle cx="12" cy="10" r="2.4" fill="currentColor" />
    </svg>
  );
}

/** A compass — "I want to explore". */
function CompassIcon() {
  return (
    <svg width="32" height="32" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="1.6" />
      <path
        d="M15.5 8.5 13 13l-4.5 2.5L11 11l4.5-2.5Z"
        fill="currentColor"
        stroke="currentColor"
        strokeWidth="0.8"
        strokeLinejoin="round"
      />
    </svg>
  );
}
