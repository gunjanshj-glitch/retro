"use client";

/**
 * The quotation view: line-item pricing, the day-by-day itinerary and the
 * levers a traveller can pull. Structural land-package costs are shown as
 * locked; everything else can be dropped or added, and the price recomputes.
 */
import type React from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Quotation, QuoteRequest } from "@retro/core/atlas/engine/types";
import type { TransportMode } from "@retro/core/atlas/schema";
import { formatDuration, formatInr } from "@retro/core/atlas/engine/text";
import policy from "@/content/quote-policy.json";
import { useAuth } from "@/components/auth/AuthProvider";
import { COMPONENT_LABEL, hiddenByComponent } from "@retro/core/quote-pricing";
import { RouteBoard } from "./RouteBoard";
import { freezeRoute } from "./route-board";
import { SendForApprovalModal } from "./SendForApprovalModal";
import { QuoteSummary } from "./QuoteSummary";
import { btnGhost, btnInk, btnPrimary, cardClass, chipClass, chipStyle, fieldClass, optionCardStyle, selectStyle, toneStyle } from "./theme";
import { TIERS, tierOf } from "./DecisionMatrix";
import { NAV_HEIGHT } from "@/components/ui/NavBar";
import { JourneyMap } from "./trip/JourneyMap";
import { LivePrice } from "./trip/LivePrice";
import { PhotoPeek } from "./trip/PhotoPeek";
import { InfoTip, Sheet } from "./trip/Sheet";
import { useTripPhotos } from "@/lib/atlas/trip-photos";
import { ExperienceAlbum } from "./ExperienceAlbum";

const roundBtn =
  "flex h-10 w-10 items-center justify-center rounded-full border-[1.5px] text-lg font-semibold transition-colors enabled:hover:border-[var(--ink)] disabled:cursor-not-allowed disabled:opacity-35";
const roundStyle: React.CSSProperties = { borderColor: "var(--line-strong)", background: "var(--card)", color: "var(--ink)" };

/** Traveller-facing mode names; the raw enum reads like a database column. */
const MODE_LABEL: Partial<Record<TransportMode, string>> = {
  private_vehicle: "Private car",
  shared_vehicle: "Shared cab",
};
/** Day trips to nearby places carry ids the engine gives them (engine/daytrips.ts). */
const isDayTripId = (clusterId: string) => clusterId.startsWith("daytrip:");
const modeLabel = (mode: string) => MODE_LABEL[mode as TransportMode] ?? mode.replace(/_/g, " ");

/** The hard ceiling on sightseeing in any one day; shown so the traveller can
 *  see why an outing will not fit rather than just finding that it does not. */
const maxSightseeingHours = policy.dayPlanning.maxSightseeingHoursPerDay;

/** Structural components kept visible even when they price to zero, so an
 *  absent cost (e.g. no tourist tax on this route) reads as "included, none
 *  due" rather than looking like the line was dropped. */
const ALWAYS_VISIBLE_COMPONENTS = ["city-tax"];

/**
 * The optional side of the quote: everything a traveller can actually take out
 * or put back. Anything absent from this map is structural (the land package
 * the agency's policy says is always included) and is tagged "Included".
 *
 * `requestKey` is set only where the whole component is a single yes/no on the
 * request, which is what lets those rows carry their own add/remove control
 * and still appear — priced at zero — when they are switched off. The rest are
 * optional in the sense that they can be tuned elsewhere in this page, so they
 * say where rather than offering a toggle that would be a lie.
 */
const OPTIONAL_COMPONENTS: Record<
  string,
  { note: string; requestKey?: "includeFlight" | "includeVisa" | "includeInsurance" }
> = {
  flight: {
    requestKey: "includeFlight",
    note: "Return airfare from your departure city. Drop it to price the land package on its own.",
  },
  visa: {
    requestKey: "includeVisa",
    note: "Visa fees and handling. Drop it if you would rather apply yourself.",
  },
  insurance: {
    requestKey: "includeInsurance",
    note: "Priced from a typical daily rate pending the agency's own provider figures.",
  },
  sightseeing: {
    note: "Entry tickets for the outings below — deselect any of them in the day-by-day plan to drop it.",
  },
  meals: {
    note: "Set by the meal plan you chose; breakfast always comes with the room.",
  },
};

type Props = {
  quote: Quotation;
  request: QuoteRequest;
  onChange: (next: QuoteRequest) => void;
  /** Absent in the admin editor, which has no earlier step to go back to. */
  onBack?: () => void;
  /** Human-readable place list (e.g. "Kashmir, Ladakh"), used as the subject
   *  line/summary for a final-approval request and nowhere else — the
   *  engine itself only ever deals in place ids. */
  destinationSummary: string;
  /**
   * "traveller" is the planner. "admin" is the same view inside the quote
   * editor: every lever still works, but there is nothing to send for approval
   * and no earlier step to return to.
   */
  mode?: "traveller" | "admin";
  /**
   * Live fares are still being fetched, so every figure here is about to change.
   * They are hidden rather than shown and then replaced, and the quote cannot be
   * sent until they settle.
   */
  pricing?: boolean;
  /**
   * False while the nearby places worth a day out are still loading (useQuotation `dayTripsReady`). Until then the
   * quote may offer no day trips yet, so the view does not say there is nothing more to add.
   */
  dayTripsReady?: boolean;
  /** Back to the map to add another stop: offered when a stop has free days and nothing left to fill them. */
  onAddStop?: () => void;
};

export function QuotationView({ quote, request, onChange, onBack, destinationSummary, mode = "traveller", pricing = false, dayTripsReady = true, onAddStop }: Props) {
  const grouped = useMemo(() => {
    const map = new Map<string, typeof quote.lineItems>();
    for (const item of quote.lineItems) {
      const list = map.get(item.component);
      if (list) list.push(item);
      else map.set(item.component, [item]);
    }
    const rows = [...map.entries()].sort(
      (a, b) =>
        b[1].reduce((s, i) => s + i.totalInr, 0) - a[1].reduce((s, i) => s + i.totalInr, 0),
    );
    // A component the traveller has switched off contributes no line items, so
    // it would otherwise vanish from the breakdown entirely — leaving no way to
    // tell "not charged for" from "not offered". Keep an empty row for each so
    // every optional part of the quote is visible and can be added back.
    for (const [component, meta] of Object.entries(OPTIONAL_COMPONENTS)) {
      if (!meta.requestKey || map.has(component) || request[meta.requestKey]) continue;
      rows.push([component, []]);
    }
    // Structural components can legitimately price to zero (no tourist tax on
    // this route, say) — keep the row rather than let it vanish and look like
    // it was quietly dropped.
    for (const component of ALWAYS_VISIBLE_COMPONENTS) {
      if (!map.has(component)) rows.push([component, []]);
    }
    return rows;
  }, [quote, request]);

  // Contingency + agent margin are computed by the engine but never shown on
  // their own — they are folded into each category in proportion to its cost.
  const markupAllocation = useMemo(() => hiddenByComponent(quote), [quote]);

  // The flight fare is a same-day approximation, not a fixed price — this
  // note is one click away rather than always on screen.
  const [showFlightNote, setShowFlightNote] = useState(false);

  // Sending this quotation off for a human-checked final answer. Requires an
  // account purely so the agency has somewhere to send the confirmed figure
  // back to, and so the traveller has a page to track it from — nothing
  // else on the site needs one.
  const { user, requireAuth } = useAuth();
  const [approvalOpen, setApprovalOpen] = useState(false);
  const [sentId, setSentId] = useState<string | null>(null);

  const handleRequestFinalQuotation = () => {
    if (pricing) return;
    requireAuth(() => setApprovalOpen(true));
  };

  const excludedClusters = new Set(request.excludedClusterIds);

  /** Which overlay is open on the traveller's quotation, if any. */
  const [sheet, setSheet] = useState<SheetKey | null>(null);

  // The slim summary bar shows only once the overview card has scrolled up out of view, and goes again when the
  // traveller scrolls back to it, so the price and the send button are never on screen twice.
  const overviewRef = useRef<HTMLElement>(null);
  const [pastOverview, setPastOverview] = useState(false);
  useEffect(() => {
    const el = overviewRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(([entry]) => setPastOverview(!entry.isIntersecting && entry.boundingClientRect.top < 0), {
      rootMargin: `-${NAV_HEIGHT}px 0px 0px 0px`,
    });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  /** The day to scroll to when the day-by-day plan opens from a day tile. */
  const [dayFocus, setDayFocus] = useState<number | null>(null);
  useEffect(() => {
    if (sheet !== "days" || !dayFocus) return;
    // Scroll the sheet's own body, not the page or the panel: scrollIntoView would push the sheet's header away.
    const el = document.getElementById(`day-${dayFocus}`);
    const body = el?.closest<HTMLElement>("[data-sheet-body]");
    if (el && body) body.scrollTop += el.getBoundingClientRect().top - body.getBoundingClientRect().top - 16;
  }, [sheet, dayFocus]);

  // Internal notes explain how the engine reached a number; they belong in the
  // calibration report, not in front of the traveller.
  const travellerWarnings = quote.warnings.filter((w) => w.audience === "traveller");

  /** Turning a planned activity off, or back on again. */
  const toggleCluster = (clusterId: string) => {
    const turningOff = !excludedClusters.has(clusterId);
    onChange({
      ...request,
      excludedClusterIds: turningOff
        ? [...request.excludedClusterIds, clusterId]
        : request.excludedClusterIds.filter((id) => id !== clusterId),
      // The pin is kept on purpose: a switched-off outing stays planned in its
      // slot (unbilled), so ticking it again puts it back exactly where it was.
    });
  };

  /** Days spent at the destination an outing belongs to: the only days it can go on. */
  const daysForCluster = (clusterId: string) => {
    const placeId = quote.sightseeingOptions?.find((o) => o.clusterId === clusterId)?.placeId;
    const days = placeId ? quote.days.filter((d) => d.placeId === placeId) : [];
    // A day trip is a whole day out: never a day spent arriving, travelling or leaving.
    return isDayTripId(clusterId) ? days.filter((d) => (d.dayKind ?? "full") === "full") : days;
  };

  /**
   * Putting an outing on a chosen day. A suggestion is also pinned, so it is
   * actually added; a planned outing is only moved.
   */
  const setClusterDay = (clusterId: string, day: number, add: boolean) => {
    onChange({
      ...request,
      clusterDays: { ...request.clusterDays, [clusterId]: day },
      pinnedClusterIds:
        add && !request.pinnedClusterIds.includes(clusterId)
          ? [...request.pinnedClusterIds, clusterId]
          : request.pinnedClusterIds,
      excludedClusterIds: request.excludedClusterIds.filter((id) => id !== clusterId),
    });
  };

  /**
   * Withdrawing a request for a suggested outing that did not fit. It is not
   * in any day, so there is nothing to switch off: it simply goes back to
   * being an ordinary suggestion that can be requested again.
   */
  const removeRequest = (clusterId: string) => {
    onChange({
      ...request,
      pinnedClusterIds: request.pinnedClusterIds.filter((id) => id !== clusterId),
      clusterDays: Object.fromEntries(Object.entries(request.clusterDays).filter(([id]) => id !== clusterId)),
    });
  };

  // A destination slid down to 0 nights leaves the itinerary, so it is no
  // longer in `quote.stays` — but its slider has to stay, or there would be no
  // way to bring it back. Remember every name we have seen, and list each
  // destination the traveller picked, in itinerary order first.
  const [seenNames, setSeenNames] = useState<Record<string, string>>({});
  const staleNames = quote.stays.filter((s) => seenNames[s.placeId] !== s.placeName);
  if (staleNames.length) {
    // Adjusting state while rendering is React's way to derive state from props without an effect or a ref.
    setSeenNames({ ...seenNames, ...Object.fromEntries(staleNames.map((s) => [s.placeId, s.placeName])) });
  }
  const nameOf = (placeId: string) =>
    quote.stays.find((s) => s.placeId === placeId)?.placeName ?? seenNames[placeId] ?? placeId;
  const nightSliders = useMemo(() => {
    // A place visited twice (Bangkok, Pattaya, Bangkok) is still one slider, for all its nights.
    const byPlace = new Map<string, number>();
    for (const s of quote.stays) byPlace.set(s.placeId, (byPlace.get(s.placeId) ?? 0) + s.nights);
    const ordered = [
      ...byPlace.keys(),
      ...request.placeIds.filter((id) => !byPlace.has(id)),
    ];
    return ordered.map((placeId) => ({
      placeId,
      nights: byPlace.get(placeId) ?? 0,
    }));
  }, [quote.stays, request.placeIds]);

  /**
   * One stop's nights, with the trip growing or shrinking to match: every stop keeps what it has, so adding a night
   * to Phuket adds a night to the trip rather than taking one from Bangkok, and a one-stop trip can change length.
   */
  const setNights = (placeId: string, nights: number) => {
    const overrides: Record<string, number> = Object.fromEntries(nightSliders.map((x) => [x.placeId, x.nights]));
    overrides[placeId] = nights;
    const total = Object.values(overrides).reduce((a, n) => a + n, 0);
    if (total < 1) return;
    onChange({ ...request, nights: total, nightOverrides: overrides });
  };

  /** Transfer days that are a real intercity hop, in itinerary order. */
  const transferLegs = useMemo(
    () =>
      quote.days
        .filter((d) => d.isTransferDay && d.transfer && d.transfer.alternatives.length > 0)
        // Keyed by the leg, not the place: the way back to Bangkok is not the way out of it.
        .map((d) => ({ placeId: d.transfer!.legKey ?? d.placeId, leg: d.transfer! })),
    [quote.days],
  );

  const setLegMode = (placeId: string, mode: TransportMode) => {
    // The pin belongs to this hop, so the route it is on stops being re-planned.
    onChange({ ...freezeRoute(request, quote), legModes: { ...request.legModes, [placeId]: mode } });
  };

  // Photos of the stops and outings, for the itinerary and the suggestions. Attraction-places folded into a
  // hub keep their own photo file, so the traveller's own picks are loaded as well as the stays.
  const dayTripPlaces = [
    ...quote.suggestions.flatMap((s) => (s.dayTrip ? [s.dayTrip.placeId] : [])),
    ...quote.days.flatMap((d) => d.activities.flatMap((a) => (a.dayTrip ? [a.dayTrip.placeId] : []))),
  ];
  const photos = useTripPhotos([...quote.stays.map((s) => s.placeId), ...request.placeIds, ...dayTripPlaces]);
  /** An outing's photo; a day trip shows the outing it is built on, or else the place it goes to. */
  const photoFor = (a: { clusterId: string | null; dayTrip?: { outingClusterId: string; placeId: string } }) =>
    a.dayTrip ? photos.forCluster(a.dayTrip.outingClusterId) ?? photos.forPlace(a.dayTrip.placeId) : photos.forCluster(a.clusterId);

  /** The day the traveller asked to fill from a free day's "Fill with a day trip"; day-trip cards offer it first. */
  const [fillDay, setFillDay] = useState<number | null>(null);
  const outingIdeas = quote.suggestions.filter((s) => !s.dayTrip);
  const dayTripIdeas = quote.suggestions.filter((s) => s.dayTrip);
  /** The stop an add-on belongs to, by name. */
  const stopNameOf = (clusterId: string | null) =>
    (clusterId && quote.sightseeingOptions?.find((o) => o.clusterId === clusterId)?.placeName) || "";
  const dayTripHosts = [...new Set(dayTripIdeas.map((s) => stopNameOf(s.clusterId)))];

  /** Free days at each stop: nights with nothing planned. */
  const freeDaysAt = useMemo(() => {
    const m = new Map<string, number>();
    for (const d of quote.days) if (d.isFreeDay) m.set(d.placeId, (m.get(d.placeId) ?? 0) + 1);
    return m;
  }, [quote.days]);
  const totalFreeDays = [...freeDaysAt.values()].reduce((a, n) => a + n, 0);
  const twinShare = quote.pax.adults === quote.pax.rooms * 2 && quote.pax.children === 0;
  const tier = tierOf(request);

  /** The few choices worth changing without leaving this page; everything else is one step back. */
  const tripBasics = (
    <section className="flex flex-col gap-4" aria-label="Trip basics">
      <div className={`${cardClass} grid gap-5 p-4 sm:grid-cols-2 sm:p-5`}>
        <label className="flex flex-col gap-1.5 text-sm font-bold">
          Departure date
          <input type="date" value={request.startDate} onChange={(e) => onChange({ ...request, startDate: e.target.value })} className={fieldClass} style={selectStyle} />
        </label>
        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-bold">Adults</span>
          <div className="flex items-center gap-3">
            <button type="button" aria-label="Fewer adults" disabled={request.adults <= 1} onClick={() => onChange({ ...request, adults: request.adults - 1, rooms: undefined })} className={roundBtn} style={roundStyle}>−</button>
            <span className="min-w-6 text-center text-lg font-bold tabular-nums">{request.adults}</span>
            <button type="button" aria-label="More adults" disabled={request.adults >= 40} onClick={() => onChange({ ...request, adults: request.adults + 1, rooms: undefined })} className={roundBtn} style={roundStyle}>+</button>
            {request.childAges.length > 0 && (
              <span className="text-xs" style={{ color: "var(--muted)" }}>
                + {request.childAges.length} child{request.childAges.length > 1 ? "ren" : ""}
              </span>
            )}
          </div>
        </div>
        <div className="flex flex-col gap-1.5 sm:col-span-2">
          <span className="text-sm font-bold">Package level</span>
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Package level">
            {TIERS.map((t) => (
              <button
                key={t.value}
                type="button"
                role="radio"
                aria-checked={tier === t.value}
                onClick={() => onChange({ ...request, ...t.patch(request) })}
                className={`${chipClass} hover:border-[var(--ink-2)]`}
                style={chipStyle(tier === t.value)}
                title={t.blurb}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>
        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-bold">Pace</span>
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Pace">
            {(["relaxed", "balanced", "packed"] as const).map((p) => (
              <button key={p} type="button" role="radio" aria-checked={request.pace === p} onClick={() => onChange({ ...request, pace: p })} className={`${chipClass} capitalize`} style={chipStyle(request.pace === p)}>
                {p}
              </button>
            ))}
          </div>
        </div>
        <label className="flex min-h-11 cursor-pointer items-center gap-3 self-end text-sm font-semibold">
          <input type="checkbox" className="h-5 w-5 accent-[var(--accent)]" checked={request.includeFlight} onChange={(e) => onChange({ ...request, includeFlight: e.target.checked })} />
          Add return flights
        </label>
      </div>
      {onBack && (
        <button type="button" onClick={onBack} className={`${btnGhost} self-start`}>
          Hotels, meals, interests and more <span aria-hidden="true">→</span>
        </button>
      )}
    </section>
  );

  const headlinePart = (
    <>
{/* ---- headline ---- */}
      <section
        className="relative overflow-hidden rounded-3xl border p-6 shadow-[var(--shadow)] sm:p-8"
        style={{
          borderColor: "var(--line)",
          background:
            "radial-gradient(120% 140% at 100% 0%, color-mix(in srgb, var(--sun) 22%, transparent) 0%, transparent 55%), var(--card)",
        }}
      >
        <div className="flex flex-wrap items-end justify-between gap-6">
          <div className="min-w-0">
            <p className="eyebrow">
              {quote.referencePackage
                ? `Based on ${quote.referencePackage.name}`
                : "A custom itinerary built for you"}
            </p>
            <h2 className="font-display mt-2 text-3xl leading-tight md:text-4xl">
              {quote.stays.map((s) => s.placeName).join(" · ")}
            </h2>
            <p className="mt-2 text-sm" style={{ color: "var(--muted)" }}>
              {quote.days.length} days · {quote.stays.reduce((a, s) => a + s.nights, 0)} nights ·{" "}
              {quote.pax.adults} adult{quote.pax.adults !== 1 && "s"}
              {quote.pax.children > 0 && `, ${quote.pax.children} child`}
              {quote.pax.infants > 0 && `, ${quote.pax.infants} infant`} · {quote.pax.rooms} room
              {quote.pax.rooms !== 1 && "s"}
            </p>
          </div>
          <div className="sm:text-right">
            <p className="text-sm font-semibold" style={{ color: "var(--muted)" }}>
              {mode === "admin" ? "Engine total for the group" : "Estimated total for the group"}
            </p>
            <p className="font-display text-4xl tabular-nums sm:text-5xl" style={{ color: "var(--ink)" }}>
              {pricing ? "…" : formatInr(quote.totals.total)}
            </p>
            <p className="text-sm tabular-nums" style={{ color: "var(--muted)" }} role={pricing ? "status" : undefined}>
              {pricing
                ? "Checking today's live fares…"
                : `${mode === "admin" ? "" : "approx. "}${formatInr(quote.totals.perPerson)} per person${quote.pax.adults === quote.pax.rooms * 2 && quote.pax.children === 0 ? ", twin sharing" : ""}`}
            </p>
          </div>
        </div>

        {mode !== "admin" && (
          <p
            className="mt-5 flex items-start gap-2.5 rounded-xl px-3.5 py-2.5 text-sm font-medium"
            style={{ background: "color-mix(in srgb, var(--sun) 18%, var(--card))", color: "var(--ink)" }}
            data-testid="estimate-notice"
          >
            <InfoIcon />
            <span>
              This is an approximate price worked out from today&apos;s typical rates. Flight and hotel prices change daily.
              Send it to us for review and our team will confirm the final price with real availability.
            </span>
          </p>
        )}

        {travellerWarnings.length > 0 && (
          <ul className="mt-6 flex flex-col gap-2 text-sm">
            {travellerWarnings.map((w, i) => (
              <li
                key={i}
                className="flex items-start gap-2.5 rounded-xl px-3.5 py-2.5"
                style={
                  w.level === "warning"
                    ? { background: "var(--warning-soft)", color: "var(--warning)" }
                    : { background: "var(--surface)", color: "var(--ink-2)" }
                }
              >
                {w.level === "warning" ? <WarningIcon /> : <InfoIcon />}
                <span>
                  <span className="sr-only">{w.level === "warning" ? "Warning: " : "Note: "}</span>
                  {w.message}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );

  const summaryPart = (
    <>
{/* ---- the package at a glance: hotels, inclusions, exclusions, price basis ---- */}
      <QuoteSummary quote={quote} request={request} />
    </>
  );

  const portPart = (
    <>
{/* ---- port of entry (trip inside the traveller's own country) ---- */}
      {quote.portOfEntry && (
        <section className="flex flex-col gap-3" aria-label="Port of entry" data-testid="port-of-entry-card">
          <h3 className="font-display text-2xl md:text-[28px]">Your port of entry</h3>
          <div className={`${cardClass} flex flex-col gap-3 p-4 sm:p-5`}>
            <p className="font-semibold">
              {quote.portOfEntry.name} ({quote.portOfEntry.code})
            </p>
            {quote.portOfEntry.exit && (
              <p className="font-semibold" data-testid="port-exit">
                Home from {quote.portOfEntry.exit.name} ({quote.portOfEntry.exit.code}) · {formatInr(quote.portOfEntry.exit.fareInr)} pp one way
              </p>
            )}
            <p className="text-sm" style={{ color: "var(--muted)" }}>
              {quote.portOfEntry.exit
                ? `You land at one end of the trip and fly home from the other, so there is no doubling back. ${quote.portOfEntry.firstStay.place} is ${quote.portOfEntry.firstStay.minutes != null ? `about ${formatDuration(quote.portOfEntry.firstStay.minutes)} by road from ${quote.portOfEntry.name}` : "the first stop"}, and ${quote.portOfEntry.lastStay.place} is ${quote.portOfEntry.lastStay.minutes != null ? `about ${formatDuration(quote.portOfEntry.lastStay.minutes)} by road from ${quote.portOfEntry.exit.name}` : "the last"}. You can change both ends in Your route.`
                : `The trip is planned around this gateway: it starts with the place nearest to it, works outward and returns through it. It serves ${quote.portOfEntry.serves.join(", ")}.${quote.portOfEntry.firstStay.minutes != null ? ` ${quote.portOfEntry.firstStay.place} is about ${formatDuration(quote.portOfEntry.firstStay.minutes)} by road.` : ""}`}
              {quote.portOfEntry.alternativeHub &&
                ` ${quote.portOfEntry.alternativeHub.name} (${quote.portOfEntry.alternativeHub.code}) is the ${quote.portOfEntry.alternativeHub.kind === "rail" ? "nearest railhead" : "alternative airport"}.`}
            </p>
            {quote.portOfEntry.portNight && (
              <p className="rounded-lg border px-3 py-2 text-sm" style={{ borderColor: "var(--sun-deep)" }} data-testid="port-night">
                <strong>{quote.portOfEntry.portNight.place ? `One night in ${quote.portOfEntry.portNight.place}, near the airport.` : "Book a night near the airport."}</strong>{" "}
                {quote.portOfEntry.portNight.why}
              </p>
            )}
            {quote.portOfEntry.entry && (
              <div className="flex flex-col gap-2">
                <span className="text-xs font-bold uppercase tracking-[0.12em]" style={{ color: "var(--muted)" }}>
                  How do you get there from {quote.portOfEntry.entry.from}?
                </span>
                <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Flight, train or bus to the port of entry">
                  {quote.portOfEntry.entry.options.map((o) => {
                    const active = o.mode === quote.portOfEntry!.entry!.mode;
                    return (
                      <button
                        key={o.mode}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        onClick={() => onChange({ ...request, entryMode: o.mode })}
                        className={chipClass}
                        style={chipStyle(active)}
                      >
                        {o.mode === "flight" ? (o.live ? "Flight (live)" : "Flight") : o.mode === "bus" ? "Bus" : o.mode === "car" ? "Car" : "Train"} · {formatDuration(o.minutes)} · {o.mode === "car" ? "priced in the transfers" : quote.portOfEntry!.exit ? `${formatInr(o.roundTripFareInr / 2)} pp one way` : `${formatInr(o.roundTripFareInr)} pp return`} · reach {o.arrivesAt}
                      </button>
                    );
                  })}
                </div>
                {quote.portOfEntry.entry.daysEnRoute > 0 && (
                  <p className="text-xs" style={{ color: "var(--muted)" }}>
                    The {quote.portOfEntry.entry.mode === "bus" ? "coach" : "train"} runs overnight and gets in the morning of day 1.
                  </p>
                )}
              </div>
            )}
          </div>
        </section>
      )}
    </>
  );

  const routePart = (
    <>
      {/* ---- route: the order of the stops, draggable ---- */}
      <RouteBoard quote={quote} request={request} onChange={onChange} onAddStop={onAddStop} />
    </>
  );

  const flightsPart = (
    <>
{/* ---- flights ---- */}
      {quote.gateways && (
        <section className="flex flex-col gap-3" aria-label="Flights" data-testid="flights-card">
          <h3 className="font-display text-2xl md:text-[28px]">Your flights</h3>
          <div className={`${cardClass} flex flex-col gap-3 p-4 sm:p-5`}>
            <FlightRoute
              kind="Outbound"
              from={`${quote.gateways.home.label} (${quote.gateways.home.code})`}
              to={quote.gateways.arrival}
              date={quote.days[0]?.date}
            />
            <FlightRoute
              kind="Return"
              from={quote.gateways.departure}
              to={`${quote.gateways.home.label} (${quote.gateways.home.code})`}
              date={quote.days[quote.days.length - 1]?.date}
            />
            {(quote.gateways.arrival.alternatives.length > 1 || quote.gateways.departure.alternatives.length > 1) && (
              <p className="text-xs" style={{ color: "var(--muted)" }}>
                {quote.gateways.arrival.alternatives.map((a) => a.iata).join(" and ")} both serve{" "}
                {quote.gateways.arrival.placeName}.{" "}
                {quote.gateways.arrival.basis === "cheapest-fare"
                  ? `The cheapest fare on your dates lands at ${quote.gateways.arrival.iata}.`
                  : `We plan on ${quote.gateways.arrival.iata}, the airport with the most direct flights, and switch to the other only when its live fare is lower.`}
              </p>
            )}
          </div>
        </section>
      )}
    </>
  );

  const adjustersPart = (
    <>
{/* ---- adjusters ---- */}
      <section className="flex flex-col gap-4">
        <h3 className="font-display text-2xl md:text-[28px]">Adjust the trip</h3>
        <p className="text-sm" style={{ color: "var(--muted)" }}>
          Add or take away nights at any stop. The trip length and the price follow.
        </p>
        <div className="grid gap-4 md:grid-cols-2">
          {nightSliders.map((stay) => {
            const placeName = nameOf(stay.placeId);
            const free = freeDaysAt.get(stay.placeId) ?? 0;
            return (
            <div
              key={stay.placeId}
              className={`${cardClass} p-4 sm:p-5`}
              style={free ? { borderColor: "var(--danger)", boxShadow: "inset 0 0 0 1px var(--danger)" } : undefined}
              data-free-days={free || undefined}
            >
              <div className="flex items-center justify-between">
                <span className="font-semibold">{placeName}</span>
                <span
                  className="rounded-full px-2.5 py-0.5 text-sm font-bold tabular-nums"
                  style={{ background: "var(--surface)", color: "var(--ink)" }}
                >
                  {stay.nights} night{stay.nights !== 1 && "s"}
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={14}
                value={stay.nights}
                onChange={(e) => setNights(stay.placeId, Number(e.target.value))}
                className="mt-3 h-8 w-full accent-[var(--accent)]"
                aria-label={`Nights in ${placeName}`}
              />
              {stay.nights === 0 && (
                <p className="mt-1 text-xs" style={{ color: "var(--muted)" }}>
                  Not in this trip — slide right to add it back.
                </p>
              )}
              {free > 0 && (
                <p className="mt-1 text-xs font-semibold" style={{ color: "var(--danger)" }}>
                  {free} free day{free > 1 ? "s" : ""} here with nothing planned. Slide left, or add an outing below.
                </p>
              )}
            </div>
            );
          })}
        </div>
      </section>
    </>
  );

  const legsPart = (
    <>
{/* ---- transport legs ---- */}
      {transferLegs.length > 0 && (
        <section className="flex flex-col gap-4">
          {mode === "admin" && <h3 className="font-display text-2xl md:text-[28px]">Getting between destinations</h3>}
          <p className="text-sm" style={{ color: "var(--muted)" }}>
            Every leg is priced on the mode we think suits your trip. Switch any of them to trade
            fare against journey time — the total updates immediately.
          </p>

          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm" style={{ color: "var(--muted)" }}>
              Across the whole trip:
            </span>
            {(
              [
                ["cheapest", "Cheapest"],
                ["balanced", "Balanced"],
                ["fastest", "Fastest"],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() =>
                  onChange({ ...request, transportPreference: key, legModes: {} })
                }
                aria-pressed={request.transportPreference === key}
                className={`${chipClass} hover:border-[var(--ink-2)]`}
                style={chipStyle(request.transportPreference === key)}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex flex-col gap-3">
            {transferLegs.map(({ placeId, leg }) => {
              const chosen = leg.alternatives.find((a) => a.mode === leg.mode);
              return (
                <div key={placeId} className={`${cardClass} p-4 sm:p-5`}>
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="font-semibold">
                      {leg.from} → {leg.to}
                    </span>
                    <span className="text-xs tabular-nums" style={{ color: "var(--muted)" }}>
                      {leg.distanceKm ? `${leg.distanceKm} km` : ""}
                    </span>
                  </div>

                  {leg.alternatives.length > 1 ? (
                    <div className="mt-3 flex flex-wrap gap-2" role="radiogroup" aria-label={`Transport from ${leg.from} to ${leg.to}`}>
                      {leg.alternatives.map((alt) => {
                        const isChosen = alt.mode === leg.mode;
                        const deltaInr = chosen ? alt.priceInr - chosen.priceInr : 0;
                        const deltaMin = chosen ? alt.minutes - chosen.minutes : 0;
                        return (
                          <button
                            key={alt.mode}
                            type="button"
                            role="radio"
                            aria-checked={isChosen}
                            onClick={() => setLegMode(placeId, alt.mode)}
                            className="min-h-11 rounded-xl border-[1.5px] px-3.5 py-2.5 text-left text-sm transition-[border-color,background-color] hover:border-[var(--line-strong)]"
                            style={optionCardStyle(isChosen)}
                          >
                            <div className="font-semibold capitalize">{modeLabel(alt.mode)}</div>
                            <div className="text-xs tabular-nums" style={{ color: "var(--muted)" }}>
                              {alt.includedInVehicle ? "Included in your vehicle" : `${formatInr(alt.priceInr)} pp`} · {formatDuration(alt.minutes)}
                            </div>
                            {alt.car && !alt.includedInVehicle && (
                              <div className="text-xs tabular-nums" style={{ color: "var(--muted)" }}>
                                {formatInr(alt.car.totalInr)} total · {alt.car.vehicles > 1 ? `${alt.car.vehicles} × ` : ""}
                                {alt.car.className.split(" (")[0]}
                              </div>
                            )}
                            {!isChosen && (deltaInr !== 0 || deltaMin !== 0) && (
                              <div className="text-xs tabular-nums" style={{ color: "var(--accent)" }}>
                                {deltaInr === 0
                                  ? "same fare"
                                  : `${deltaInr > 0 ? "+" : "−"}${formatInr(Math.abs(deltaInr))}`}
                                {" · "}
                                {deltaMin === 0
                                  ? "same time"
                                  : `${deltaMin > 0 ? "+" : "−"}${formatDuration(Math.abs(deltaMin))}`}
                              </div>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="mt-2 text-sm" style={{ color: "var(--muted)" }}>
                      <span className="capitalize">{modeLabel(leg.mode)}</span>
                      {leg.durationMinutes != null && ` · ${formatDuration(leg.durationMinutes)}`}
                      {" — the only service on this route."}
                    </p>
                  )}

                  {leg.airportLinks && leg.airportLinks.length > 0 && (
                    <div className="mt-3 flex flex-col gap-3 border-t pt-3" style={{ borderColor: "var(--hairline)" }}>
                      <p className="text-xs font-bold uppercase tracking-[0.12em]" style={{ color: "var(--muted)" }}>
                        Getting to and from the airports
                      </p>
                      {leg.airportLinks.map((link) => {
                        const chosenLink = link.alternatives.find((a) => a.mode === link.mode);
                        return (
                          <div key={link.key}>
                            <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
                              <span>
                                {link.from} → {link.to}
                              </span>
                              <span className="text-xs tabular-nums" style={{ color: "var(--muted)" }}>
                                {link.distanceKm} km · {link.airportIata}
                              </span>
                            </div>
                            <div className="mt-2 flex flex-wrap gap-2" role="radiogroup" aria-label={`Transport from ${link.from} to ${link.to}`}>
                              {link.alternatives.map((alt) => {
                                const isChosen = alt.mode === link.mode;
                                const deltaInr = chosenLink ? alt.priceInr - chosenLink.priceInr : 0;
                                return (
                                  <button
                                    key={alt.mode}
                                    type="button"
                                    role="radio"
                                    aria-checked={isChosen}
                                    onClick={() => setLegMode(link.key, alt.mode)}
                                    className="min-h-11 rounded-xl border-[1.5px] px-3.5 py-2.5 text-left text-sm transition-[border-color,background-color] hover:border-[var(--line-strong)]"
                                    style={optionCardStyle(isChosen)}
                                  >
                                    <div className="font-semibold capitalize">
                                      {modeLabel(alt.mode)}
                                      {isChosen && (
                                        <span className="ml-1.5 text-[10px] font-semibold uppercase tracking-wide" style={{ color: "var(--accent)" }}>
                                          {link.userChosen ? "your pick" : "suggested"}
                                        </span>
                                      )}
                                    </div>
                                    <div className="text-xs tabular-nums" style={{ color: "var(--muted)" }}>
                                      {formatInr(alt.priceInr)} pp · {formatDuration(alt.minutes)}
                                    </div>
                                    {alt.car && (
                                      <div className="text-xs tabular-nums" style={{ color: "var(--muted)" }}>
                                        {formatInr(alt.car.totalInr)} total · {alt.car.vehicles > 1 ? `${alt.car.vehicles} × ` : ""}
                                        {alt.car.className.split(" (")[0]}
                                      </div>
                                    )}
                                    {!isChosen && deltaInr !== 0 && (
                                      <div className="text-xs tabular-nums" style={{ color: "var(--accent)" }}>
                                        {deltaInr > 0 ? "+" : "−"}
                                        {formatInr(Math.abs(deltaInr))}
                                      </div>
                                    )}
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        );
                      })}
                      <p className="text-xs" style={{ color: "var(--muted)" }}>
                        These links sit outside your itinerary but are part of the journey, so they are included in the total.
                      </p>
                    </div>
                  )}

                  {leg.includedInVehicle && (
                    <p className="mt-3 rounded-lg px-3 py-2 text-xs leading-relaxed" style={{ background: "var(--surface)", color: "var(--muted)" }}>
                      This drive runs in your chauffeur-driven vehicle, which is billed per day for the whole trip — airport
                      transfers, intercity drives and sightseeing together.
                    </p>
                  )}
                  {leg.car && !leg.includedInVehicle && (
                    <p className="mt-3 rounded-lg px-3 py-2 text-xs leading-relaxed" style={{ background: "var(--surface)", color: "var(--muted)" }}>
                      Chauffeur-driven {leg.car.vehicles > 1 ? `${leg.car.vehicles} × ` : ""}
                      {leg.car.className} for {leg.car.roadKm} road km
                      {leg.car.drivingDays > 1 ? ` over ${leg.car.drivingDays} days` : ""}:{" "}
                      fuel {formatInr(leg.car.breakdown.fuelInr)} · vehicle {formatInr(leg.car.breakdown.vehicleInr)} · driver{" "}
                      {formatInr(leg.car.breakdown.driverInr)} · tolls {formatInr(leg.car.breakdown.tollsInr)} ={" "}
                      <span className="tabular-nums" style={{ color: "var(--accent)" }}>{formatInr(leg.car.totalInr)}</span>
                      {" "}for the whole group. Estimate — the final quote confirms the exact vehicle.
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}
    </>
  );

  const itineraryPart = (
    <>
{/* ---- itinerary ---- */}
      <section className="flex scroll-mt-28 flex-col gap-4" id="day-by-day">
        {mode === "admin" && <h3 className="font-display text-2xl md:text-[28px]">Day by day</h3>}
        <p className="text-sm" style={{ color: "var(--muted)" }}>
          No day is planned beyond {maxSightseeingHours} hours of sightseeing, so there is always
          time to eat, travel between sites and rest.
        </p>
        <ol className="flex flex-col gap-3">
          {quote.days.map((day, di) => {
            const full = day.budgetHours > 0 && day.activeHours >= day.budgetHours - 0.05;
            const firstHere = di === 0 || quote.days[di - 1].placeId !== day.placeId;
            const banner = mode === "traveller" && firstHere ? photos.forPlace(day.placeId) : null;
            return (
            <li
              key={day.dayNumber}
              id={`day-${day.dayNumber}`}
              className={`${cardClass} scroll-mt-4 overflow-hidden p-4 sm:p-5`}
              style={day.isFreeDay ? { borderColor: "var(--danger)", background: "color-mix(in srgb, var(--danger-soft) 45%, var(--card))" } : undefined}
              data-testid={day.isFreeDay ? "free-day" : undefined}
            >
              {banner && (
                <div className="relative -mx-4 -mt-4 mb-4 h-28 overflow-hidden sm:-mx-5 sm:-mt-5 sm:h-32">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={banner.src} alt="" loading="lazy" referrerPolicy="no-referrer" className="h-full w-full object-cover" onError={(e) => { (e.currentTarget.parentElement as HTMLElement).style.display = "none"; }} />
                  <div className="absolute inset-0" style={{ background: "linear-gradient(180deg, transparent 30%, rgba(11,34,56,0.75))" }} />
                  <p className="absolute bottom-2 left-4 text-white sm:left-5">
                    <span className="font-display text-2xl leading-none">{day.placeName}</span>
                    <span className="ml-2 text-xs font-semibold opacity-90">
                      {(() => {
                        const n = quote.stays.find((x) => x.placeId === day.placeId)?.nights ?? 0;
                        return `${n} night${n === 1 ? "" : "s"}`;
                      })()}
                    </span>
                  </p>
                  <span className="absolute right-2 top-2 rounded px-1.5 py-0.5 text-[9px] text-white/90" style={{ background: "rgba(0,0,0,0.35)" }}>
                    {banner.credit} · {banner.license}
                  </span>
                </div>
              )}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="flex items-center gap-3 font-semibold">
                  <span
                    className="flex h-9 min-w-9 items-center justify-center rounded-full px-2 text-sm font-bold tabular-nums"
                    style={{ background: "var(--surface)", color: "var(--ink)", border: "1px solid var(--line)" }}
                    aria-hidden="true"
                  >
                    {day.dayNumber}
                  </span>
                  <span>
                    <span className="sr-only">Day {day.dayNumber} · </span>
                    {day.placeName}
                  </span>
                  {day.airport && (
                    <span
                      className="rounded-full px-2.5 py-0.5 text-xs font-semibold"
                      style={{ background: "var(--sun-soft, var(--surface))", color: "var(--ink)", border: "1px solid var(--line)" }}
                      data-testid={`airport-${day.airport.kind}`}
                    >
                      {day.airport.kind === "arrival"
                        ? day.airport.hub === "rail" ? "Arrive" : "Land"
                        : day.airport.hub === "rail" ? "Train or coach home" : "Fly home"} · {day.airport.iata}
                    </span>
                  )}
                </span>
                <span
                  className="rounded-full px-2.5 py-0.5 text-xs font-semibold tabular-nums"
                  style={
                    full
                      ? { background: "var(--coral-soft)", color: "var(--accent)" }
                      : { background: "var(--surface)", color: "var(--muted)" }
                  }
                >
                  {day.date} · {day.activeHours}h of {day.budgetHours}h
                  {full ? " · full" : ""}
                </span>
              </div>

              {day.notes.length > 0 && (
                <p className="mt-1 text-sm" style={{ color: "var(--muted)" }}>
                  {day.notes.join(" · ")}
                </p>
              )}
              {day.isFreeDay && mode === "traveller" && (() => {
                const here = dayTripIdeas.filter((s) => s.clusterId && daysForCluster(s.clusterId).some((d) => d.dayNumber === day.dayNumber));
                if (here.length)
                  return (
                    <button
                      type="button"
                      className={`${btnGhost} mt-3 px-4 text-sm`}
                      aria-label={`Fill day ${day.dayNumber} with a day trip`}
                      onClick={() => { setFillDay(day.dayNumber); setSheet("outings"); }}
                      data-testid={`fill-day-${day.dayNumber}`}
                    >
                      Fill with a day trip <span aria-hidden="true">→</span>
                    </button>
                  );
                if (dayTripsReady && onAddStop)
                  return (
                    <button type="button" className={`${btnGhost} mt-3 px-4 text-sm`} onClick={onAddStop}>
                      Add a nearby stop <span aria-hidden="true">→</span>
                    </button>
                  );
                return null;
              })()}

              {day.activities.length + day.excludedActivities.length > 0 && (
                <ul className="mt-3 flex flex-col gap-2">
                  {[...day.activities, ...day.excludedActivities]
                    .sort((x, y) => (x.slot ?? 0) - (y.slot ?? 0))
                    .map((a) => {
                    const off = a.clusterId ? excludedClusters.has(a.clusterId) : false;
                    return (
                      <li key={`${day.dayNumber}-${a.clusterId ?? a.title}`} className={`flex items-start gap-3 ${off ? "opacity-70" : ""}`}>
                        <input
                          type="checkbox"
                          className="mt-0.5 h-5 w-5 shrink-0 accent-[var(--accent)] disabled:cursor-not-allowed"
                          checked={!off}
                          disabled={a.locked || !a.clusterId}
                          onChange={() => a.clusterId && toggleCluster(a.clusterId)}
                          aria-label={`Include ${a.title}`}
                        />
                        <PhotoPeek photo={photoFor(a)} alt={a.title} size={mode === "admin" ? 40 : 56} />
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-baseline justify-between gap-2">
                            <span className={off ? "line-through opacity-50" : ""}>{a.title}</span>
                            <span className="text-xs tabular-nums" style={{ color: "var(--muted)" }}>
                              {a.hours}h
                              {a.pricePerPersonInr > 0 && ` · ${formatInr(a.pricePerPersonInr)} pp`}
                            </span>
                          </div>
                          {a.attractions.length > 0 && (
                            <p className="mt-0.5 text-xs" style={{ color: "var(--muted)" }}>
                              {a.attractions.join(" · ")}
                            </p>
                          )}
                          {a.clusterId && !a.locked && daysForCluster(a.clusterId).length > 1 && (
                            <label className="mt-1 flex items-center gap-2 text-xs" style={{ color: "var(--muted)" }}>
                              Day
                              <select
                                className="rounded-md border px-1.5 py-0.5"
                                style={{ borderColor: "var(--line)", background: "var(--surface)", color: "var(--ink)" }}
                                value={day.dayNumber}
                                aria-label={`Move ${a.title} to another day`}
                                onChange={(e) => setClusterDay(a.clusterId!, Number(e.target.value), false)}
                              >
                                {daysForCluster(a.clusterId).map((d) => (
                                  <option key={d.dayNumber} value={d.dayNumber}>
                                    Day {d.dayNumber} · {d.date}
                                  </option>
                                ))}
                              </select>
                            </label>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </li>
            );
          })}
        </ol>
      </section>
    </>
  );

  /** A day out to a nearby place: the drive, the car, and one tap to put it on a free day. */
  const renderDayTrip = (s: (typeof quote.suggestions)[number]) => {
    const trip = s.dayTrip!;
    const id = s.clusterId!;
    const pinned = request.pinnedClusterIds.includes(id);
    const chosenDay = request.clusterDays[id];
    // Free whole days first: those are what a day trip is for.
    const days = [...daysForCluster(id)].sort((a, b) => Number(b.isFreeDay) - Number(a.isFreeDay) || a.dayNumber - b.dayNumber);
    const freeDays = days.filter((d) => d.isFreeDay);
    const target = freeDays.find((d) => d.dayNumber === fillDay) ?? freeDays[0];
    return (
      <div key={id} className="rounded-2xl border-[1.5px] p-4 text-left" style={optionCardStyle(pinned)} data-testid={`day-trip-${trip.placeId}`}>
        <div className="flex items-start justify-between gap-3">
          <span className="flex min-w-0 items-start gap-3">
            <PhotoPeek photo={photoFor(s)} alt={trip.placeName} size={48} />
            <span>
              <span className="block font-semibold">{trip.placeName}</span>
              <span className="block text-xs" style={{ color: "var(--ink-2)" }}>
                Day trip · {formatDuration(trip.driveMinutes)} each way · {trip.carIncluded ? "in your car with driver" : "car & driver included"}
              </span>
            </span>
          </span>
          <span className="shrink-0 text-xs font-bold tabular-nums" style={{ color: "var(--accent)" }}>
            +{formatInr(s.pricePerPersonInr)} pp
          </span>
        </div>
        <p className="mt-1 text-xs" style={{ color: "var(--muted)" }}>
          {s.attractions.join(" · ")}
        </p>
        {trip.shortVisit && (
          <p className="mt-1 text-xs" style={{ color: "var(--muted)" }}>A short visit, to fit the day around the drive.</p>
        )}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {target && !pinned && (
            <button
              type="button"
              className={`${btnPrimary} px-4 text-sm`}
              onClick={() => { setClusterDay(id, target.dayNumber, true); setFillDay(null); }}
            >
              Fill free day {target.dayNumber}
            </button>
          )}
          <select
            className="rounded-md border px-2 py-1 text-sm"
            style={{ borderColor: "var(--line-strong)", background: "var(--surface)", color: "var(--ink)" }}
            aria-label={`Add ${s.title} to a day`}
            value={pinned && chosenDay ? chosenDay : ""}
            onChange={(e) => e.target.value && setClusterDay(id, Number(e.target.value), true)}
          >
            <option value="">{target && !pinned ? "Another day…" : "Add to day…"}</option>
            {days.map((d) => (
              <option key={d.dayNumber} value={d.dayNumber}>
                Day {d.dayNumber} · {d.date}{d.isFreeDay ? " · free" : ""}
              </option>
            ))}
          </select>
          {pinned && (
            <button type="button" className="text-xs underline" onClick={() => removeRequest(id)}>
              Remove
            </button>
          )}
        </div>
        {pinned && (
          <p className="mt-1 text-xs font-semibold" style={{ color: "var(--warning)" }}>
            {chosenDay ? `Requested for day ${chosenDay}: ` : "Requested: "}no whole day free for it yet. Add a night or pick another day.
          </p>
        )}
      </div>
    );
  };

  const suggestionsPart = (
    <>
{/* ---- suggestions ---- */}
      {(quote.suggestions.length > 0 || (quote.stayIdeas?.length ?? 0) > 0) && (
        <section className="flex flex-col gap-3">
          <h3 className={mode === "admin" ? "font-display text-2xl md:text-[28px]" : "font-display text-xl"}>You could also add</h3>
          {quote.stayIdeas?.map((idea) => (
            // A journey that sleeps on board is a stop of its own, so it joins the trip with its nights rather than a day.
            <div key={idea.placeId} className="rounded-2xl border-[1.5px] p-4" style={optionCardStyle(false)} data-testid={`stay-idea-${idea.placeId}`}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <span className="flex min-w-0 items-start gap-3">
                  <PhotoPeek photo={photos.forPlace(idea.placeId)} alt={idea.title} size={48} />
                  <span>
                    <span className="block font-semibold">{idea.title}</span>
                    <span className="block text-xs" style={{ color: "var(--muted)" }}>
                      {idea.nights} nights on board · between {idea.between.join(" and ")}
                    </span>
                  </span>
                </span>
                <button
                  type="button"
                  className="shrink-0 rounded-full px-4 py-2 text-sm font-semibold"
                  style={{ background: "var(--accent)", color: "var(--on-accent, #fff)" }}
                  onClick={() =>
                    onChange({ ...request, placeIds: [...request.placeIds, idea.placeId], nights: Math.min(policy.guardrails.maxNights, request.nights + idea.nights), placeOrder: [] })
                  }
                >
                  Add the cruise (+{idea.nights} nights)
                </button>
              </div>
              <p className="mt-2 text-xs" style={{ color: "var(--ink-2)" }}>{idea.detail}</p>
            </div>
          ))}
          {outingIdeas.length > 0 && (
            <>
              {dayTripIdeas.length > 0 && (
                <h4 className="text-xs font-bold uppercase tracking-[0.14em]" style={{ color: "var(--muted)" }}>
                  {quote.stays.length === 1 || new Set(quote.stays.map((st) => st.placeId)).size === 1 ? `More in ${quote.stays[0].placeName}` : "More at your stops"}
                </h4>
              )}
              <div className="grid gap-3 md:grid-cols-2">
                {outingIdeas.map((s) => {
              const pinned = s.clusterId ? request.pinnedClusterIds.includes(s.clusterId) : false;
              const days = s.clusterId ? daysForCluster(s.clusterId) : [];
              const chosenDay = s.clusterId ? request.clusterDays[s.clusterId] : undefined;
              return (
                <div
                  key={s.clusterId ?? s.title}
                  className="rounded-2xl border-[1.5px] p-4 text-left"
                  style={optionCardStyle(pinned)}
                >
                  <div className="flex items-start justify-between gap-3">
                    <span className="flex min-w-0 items-start gap-3">
                      <PhotoPeek photo={photoFor(s)} alt={s.title} size={48} />
                      <span className="font-semibold">{s.title}</span>
                    </span>
                    <span className="shrink-0 text-xs font-bold tabular-nums" style={{ color: "var(--accent)" }}>
                      +{formatInr(s.pricePerPersonInr)} pp
                    </span>
                  </div>
                  <p className="mt-1 text-xs" style={{ color: "var(--muted)" }}>
                    {s.hours}h · {s.attractions.join(" · ")}
                  </p>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <select
                      className="rounded-md border px-2 py-1 text-sm"
                      style={{ borderColor: "var(--line-strong)", background: "var(--surface)", color: "var(--ink)" }}
                      aria-label={`Add ${s.title} to a day`}
                      value={pinned && chosenDay ? chosenDay : ""}
                      onChange={(e) => s.clusterId && e.target.value && setClusterDay(s.clusterId, Number(e.target.value), true)}
                    >
                      <option value="">Add to day…</option>
                      {days.map((d) => (
                        <option key={d.dayNumber} value={d.dayNumber}>
                          Day {d.dayNumber} · {d.date}
                        </option>
                      ))}
                    </select>
                    {pinned && s.clusterId && (
                      <button type="button" className="text-xs underline" onClick={() => removeRequest(s.clusterId!)}>
                        Remove
                      </button>
                    )}
                  </div>
                  {pinned && (
                    <p className="mt-1 text-xs font-semibold" style={{ color: "var(--warning)" }}>
                      {chosenDay ? `Requested for day ${chosenDay} — ` : "Requested — "}no room yet. Add a night or pick another day.
                    </p>
                  )}
                </div>
              );
                })}
              </div>
            </>
          )}
          {dayTripHosts.map((host) => (
            <div key={host} className="flex flex-col gap-3" data-testid="day-trip-ideas">
              <h4 className="text-xs font-bold uppercase tracking-[0.14em]" style={{ color: "var(--muted)" }}>
                Day trips from {host}
              </h4>
              <div className="grid gap-3 md:grid-cols-2">
                {dayTripIdeas.filter((s) => stopNameOf(s.clusterId) === host).map((s) => renderDayTrip(s))}
              </div>
            </div>
          ))}
          <p className="text-xs" style={{ color: "var(--muted)" }}>
            A day holds at most {maxSightseeingHours} hours of sightseeing, so adding one of these
            may need an extra night in that destination.
          </p>
        </section>
      )}
    </>
  );

  const breakdownPart = (
    <>
{/* ---- price breakdown ---- */}
      <details className="group flex flex-col gap-4" open data-testid="price-breakdown">
        <summary className={`${cardClass} flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 sm:px-5 ${mode === "admin" ? "" : "hidden"}`}>
          <span>
            <span className="font-display text-2xl md:text-[28px]">What you are paying for</span>
            <span className="block text-xs" style={{ color: "var(--muted)" }}>
              Every line of the quote
            </span>
          </span>
          <span aria-hidden="true" className="text-xl transition-transform group-open:rotate-180">⌄</span>
        </summary>
        <div className={`${mode === "admin" ? "mt-4" : ""} flex flex-col gap-4`}>
        <div className={`${cardClass} overflow-hidden`}>
          {grouped.map(([component, items]) => {
            const optional = OPTIONAL_COMPONENTS[component];
            const requestKey = optional?.requestKey;
            const isOn = requestKey ? Boolean(request[requestKey]) : items.length > 0;
            // Structural components are locked by the pricing engine; anything
            // the traveller can drop is flagged optional so the two are never
            // confused on the bill.
            const included = !optional && items.every((i) => i.locked);
            const baseTotal = items.reduce((s, i) => s + i.totalInr, 0);
            const displayTotal = baseTotal + (markupAllocation.get(component) ?? 0);
            const isFlight = component === "flight";
            return (
              <div
                key={component}
                className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3.5 last:border-b-0 sm:px-5"
                style={{ borderColor: "var(--line)" }}
              >
                {/* font-medium is also the hook the breakdown tests use to find a row's label. */}
                <span className="font-medium">
                  {COMPONENT_LABEL[component] ?? component}
                  <span
                    className="ml-2 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide"
                    style={
                      included
                        ? { background: "var(--surface)", color: "var(--ink-2)", border: "1px solid var(--line)" }
                        : { background: "var(--coral-soft)", color: "var(--accent)" }
                    }
                  >
                    {included ? "Included" : "Optional"}
                  </span>
                  {optional && !isOn && (
                    <span className="ml-2 text-xs" style={{ color: "var(--muted)" }}>
                      not in this quote
                    </span>
                  )}
                  {isFlight && (
                    <button
                      type="button"
                      onClick={() => setShowFlightNote((v) => !v)}
                      aria-expanded={showFlightNote}
                      className="ml-2 inline-flex min-h-7 items-center gap-1 rounded-full border px-2.5 text-[10px] font-bold uppercase tracking-wide transition-colors hover:border-[var(--ink)]"
                      style={{ borderColor: "var(--line-strong)", color: "var(--ink-2)" }}
                    >
                      Approximation
                    </button>
                  )}
                  {isFlight && showFlightNote && (
                    <p className="mt-1 max-w-sm text-xs font-normal normal-case" style={{ color: "var(--muted)" }}>
                      The flight price is an approximation. The actual price will be provided on
                      request confirmation.
                    </p>
                  )}
                </span>
                <span className="flex items-center gap-3">
                  {requestKey && (
                    <button
                      type="button"
                      onClick={() => onChange({ ...request, [requestKey]: !isOn })}
                      className="inline-flex min-h-9 items-center rounded-full border-[1.5px] px-3.5 text-xs font-bold transition-colors"
                      style={
                        isOn
                          ? { borderColor: "var(--line-strong)", color: "var(--ink-2)", background: "var(--card)" }
                          : { borderColor: "var(--sun-deep)", color: "var(--on-sun)", background: "var(--sun)" }
                      }
                    >
                      {isOn ? "Remove" : "Add"}
                    </button>
                  )}
                  <span className="min-w-[88px] text-right font-semibold tabular-nums">{pricing ? "…" : formatInr(displayTotal)}</span>
                </span>
              </div>
            );
          })}
        </div>

        <dl className="ml-auto flex w-full max-w-sm flex-col gap-1 text-sm">
          {(
            [
              ["Direct cost", quote.totals.costBeforeMarkup + quote.totals.agentMarkup],
              ["GST", quote.totals.salesVat],
            ] as const
          ).map(([label, amount]) =>
            amount > 0 ? (
              <div key={label} className="flex justify-between">
                <dt style={{ color: "var(--muted)" }}>{label}</dt>
                <dd className="tabular-nums">{pricing ? "…" : formatInr(amount)}</dd>
              </div>
            ) : null,
          )}
          <div
            className="mt-2 flex items-baseline justify-between border-t pt-3"
            style={{ borderColor: "var(--line-strong)" }}
          >
            <dt className="font-bold">Total</dt>
            <dd className="font-display text-2xl tabular-nums" style={{ color: "var(--ink)" }}>
              {pricing ? "…" : formatInr(quote.totals.total)}
            </dd>
          </div>
        </dl>
        </div>
      </details>
    </>
  );

  const sendPart = (
    <>
{/* ---- request a final, human-checked quotation ---- */}
      {mode === "traveller" && (
        <section
          id="send-for-review"
          className="flex scroll-mt-40 flex-col gap-3 rounded-3xl p-6 sm:p-8"
          style={{
            background: "linear-gradient(120deg, #fff6d6 0%, color-mix(in srgb, var(--sun) 55%, #fff) 100%)",
            border: "1px solid color-mix(in srgb, var(--sun-deep) 35%, transparent)",
          }}
        >
          <h3 className="font-display text-2xl md:text-3xl">Ready to live it?</h3>
          <p className="max-w-2xl text-sm leading-relaxed" style={{ color: "var(--ink)" }}>
            The price above is an estimate. Reserve this experience and a person on our team will check
            every rate against real availability, including flights and hotels, fine-tune anything that
            needs it, and email you the final price. Nothing is booked or charged until you accept it.
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={handleRequestFinalQuotation}
              disabled={Boolean(sentId) || pricing}
              className={`${btnInk} shadow-[var(--shadow)] disabled:opacity-80`}
            >
              {sentId ? (
                <>
                  Experience reserved for review <CheckIcon size={14} />
                </>
              ) : (
                <>
                  Reserve my experience <span aria-hidden="true">→</span>
                </>
              )}
            </button>
            {sentId && (
              <span className="text-sm" style={{ color: "var(--ink)" }}>
                <a href={`/my-requests/view?id=${encodeURIComponent(sentId)}`} className="font-semibold underline underline-offset-2" style={{ color: "var(--ink)" }}>
                  Track this request
                </a>{" "}
                or see all in{" "}
                <a href="/my-requests" className="font-semibold underline underline-offset-2" style={{ color: "var(--ink)" }}>
                  My requests
                </a>
                .
              </span>
            )}
          </div>
        </section>
      )}
    </>
  );

  const modalPart = (
    <>
{approvalOpen && user && (
        <SendForApprovalModal
          user={user}
          request={request}
          quote={quote}
          destinationSummary={destinationSummary}
          onClose={() => setApprovalOpen(false)}
          onSent={setSentId}
        />
      )}
    </>
  );

  const backPart = (
    <>
{onBack && (
        <button
          type="button"
          onClick={onBack}
          className={`${btnGhost} self-start`}
        >
          <span aria-hidden="true">←</span>
          Change my choices
        </button>
      )}
    </>
  );

  if (mode === "admin") {
    return (
      <div className="flex flex-col gap-10">
        {headlinePart} {summaryPart} {portPart} {routePart} {flightsPart} {adjustersPart} {legsPart} {itineraryPart} {suggestionsPart} {breakdownPart} {sendPart} {modalPart} {backPart}
      </div>
    );
  }

  const stayNights = quote.stays.reduce((a, s) => a + s.nights, 0);
  const hotelCount = new Set(quote.stays.map((s) => s.placeId)).size;
  const tourCount = quote.days.reduce((a, d) => a + d.activities.filter((x) => x.clusterId).length, 0);
  const flightsOn = request.includeFlight;
  const firstDate = quote.days[0]?.date;
  const lastDate = quote.days[quote.days.length - 1]?.date;
  const notes = travellerWarnings;
  const warningCount = notes.filter((w) => w.level === "warning").length;
  const tierLabel = TIERS.find((t) => t.value === tier)?.label;
  const legModesUsed = [...new Set(transferLegs.map(({ leg }) => modeLabel(leg.mode)))];

  /** The live price, repeated in every overlay's header so a change made there shows its effect. */
  const sheetPrice = (
    <div className="hidden text-right sm:block">
      <LivePrice value={quote.totals.total} pending={pricing} className="font-display text-2xl tabular-nums" style={{ color: "var(--ink)" }} />
      <p className="text-[11px] tabular-nums" style={{ color: "var(--muted)" }}>
        {pricing ? "Checking live fares…" : `${formatInr(quote.totals.perPerson)} pp`}
      </p>
    </div>
  );

  /** One row across the top: where, when, who, what is in it, and the price, with the two actions that matter. */
  const overview = (
    <section
      ref={overviewRef}
      className="relative rounded-3xl border p-5 shadow-[var(--shadow)] sm:p-6 lg:p-7"
      style={{
        borderColor: "var(--line)",
        background: "radial-gradient(120% 160% at 100% 0%, color-mix(in srgb, var(--sun) 24%, transparent) 0%, transparent 55%), var(--card)",
      }}
      aria-label="Your trip at a glance"
      data-testid="trip-overview"
    >
      <div className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between lg:gap-8">
        <div className="min-w-0">
          <p className="eyebrow">{quote.referencePackage ? `Based on ${quote.referencePackage.name}` : "Your trip, built for you"}</p>
          <h2 className="font-display mt-1 text-3xl leading-tight md:text-4xl">{quote.stays.map((s) => s.placeName).join(" · ")}</h2>
          <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
            {firstDate && (
              <MetaChip icon={<CalendarIcon />}>
                {shortDate(firstDate)} – {shortDate(lastDate ?? firstDate, true)}
              </MetaChip>
            )}
            <MetaChip>
              {quote.days.length} days · {stayNights} nights
            </MetaChip>
            <MetaChip icon={<PeopleIcon />}>
              {quote.pax.adults} adult{quote.pax.adults !== 1 && "s"}
              {quote.pax.children > 0 && `, ${quote.pax.children} child${quote.pax.children > 1 ? "ren" : ""}`}
            </MetaChip>
            {tierLabel && <MetaChip>{tierLabel}</MetaChip>}
            <button
              type="button"
              onClick={() => setSheet("basics")}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-full px-3 text-sm font-bold underline-offset-2 hover:underline"
              style={{ color: "var(--accent)" }}
            >
              <PencilIcon /> Edit
            </button>
          </div>
        </div>

        <div className="flex flex-col gap-3 lg:items-end">
          <div className="lg:text-right">
            <p className="flex items-center gap-2 text-xs font-semibold lg:justify-end" style={{ color: "var(--muted)" }}>
              Estimated total for the group
              <InfoTip label="About this price" align="right">
                <span data-testid="estimate-notice">
                  This is an approximate price worked out from today&apos;s typical rates. Flight and hotel prices change
                  daily. Send it to us for review and our team will confirm the final price with real availability.
                </span>
              </InfoTip>
            </p>
            <LivePrice value={quote.totals.total} pending={pricing} className="font-display text-4xl tabular-nums md:text-5xl" style={{ color: "var(--ink)" }} />
            <p className="text-sm tabular-nums" style={{ color: "var(--muted)" }} role={pricing ? "status" : undefined}>
              {pricing ? "Checking today's live fares…" : `approx. ${formatInr(quote.totals.perPerson)} per person${twinShare ? ", twin sharing" : ""}`}
            </p>
          </div>
          <div className="flex flex-wrap gap-2 lg:justify-end">
            <button type="button" onClick={() => setSheet("price")} className={btnGhost}>
              What you&apos;re paying for
            </button>
            <a href="#send-for-review" className={`${btnInk} hidden sm:inline-flex`}>
              Reserve my experience <span aria-hidden="true">→</span>
            </a>
          </div>
        </div>
      </div>

      {/* The package at a glance: what the price buys, in five tiles. */}
      <ul className="mt-6 grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5" aria-label="Your package at a glance">
        <GlanceTile icon={<BedIcon />} title={`${stayNights} nights`} sub={`${hotelCount} hotel${hotelCount !== 1 ? "s" : ""} · ${request.hotelStar.replace(" Star", "★")}`} />
        <GlanceTile icon={<TicketIcon />} title={`${tourCount} outing${tourCount !== 1 ? "s" : ""}`} sub="Tickets included" onClick={() => setSheet("days")} />
        <GlanceTile
          icon={<CarIcon />}
          title={transferLegs.length ? `${transferLegs.length} transfer${transferLegs.length !== 1 ? "s" : ""}` : "Transfers"}
          sub={legModesUsed.length ? legModesUsed.slice(0, 2).join(" · ") : "Airport pick-up and drop"}
          onClick={transferLegs.length ? () => setSheet("transport") : undefined}
        />
        <GlanceTile icon={<CupIcon />} title={MEAL_SHORT[request.mealPlan]} sub="Meal plan" />
        <GlanceTile
          icon={<PlaneIcon />}
          title={flightsOn ? "Return flights" : "Land only"}
          sub={flightsOn ? `From ${quote.gateways?.home.label ?? request.departureCity}` : "Flights not included"}
          action={
            <button
              type="button"
              onClick={() => onChange({ ...request, includeFlight: !flightsOn })}
              className="rounded-full px-2.5 py-1 text-[11px] font-bold"
              style={flightsOn ? { background: "var(--surface)", color: "var(--ink-2)" } : { background: "var(--sun)", color: "var(--on-sun)" }}
            >
              {flightsOn ? "Remove" : "Add"}
            </button>
          }
        />
      </ul>

      {notes.length > 0 && (
        <details className="group mt-4" data-testid="trip-notes">
          <summary
            className="inline-flex min-h-9 cursor-pointer list-none items-center gap-2 rounded-full border px-3.5 text-xs font-bold"
            style={warningCount ? toneStyle.warning : toneStyle.neutral}
          >
            {warningCount ? <WarningIcon /> : <InfoIcon />}
            {notes.length} thing{notes.length !== 1 ? "s" : ""} to know about this trip
            <span aria-hidden="true" className="transition-transform group-open:rotate-180">⌄</span>
          </summary>
          <ul className="mt-3 flex flex-col gap-2 text-sm">
            {notes.map((w, i) => (
              <li
                key={i}
                className="flex items-start gap-2.5 rounded-xl px-3.5 py-2.5"
                style={w.level === "warning" ? { background: "var(--warning-soft)", color: "var(--warning)" } : { background: "var(--surface)", color: "var(--ink-2)" }}
              >
                {w.level === "warning" ? <WarningIcon /> : <InfoIcon />}
                <span>
                  <span className="sr-only">{w.level === "warning" ? "Warning: " : "Note: "}</span>
                  {w.message}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );

  /**
   * The overview in one slim row, docked under the site bar once the real overview has scrolled away: where, when
   * and who, the live price, and the way to send it. It replaces the old bottom price bar on a phone.
   */
  const summaryBar = (
    <div
      className={`pointer-events-none fixed inset-x-0 z-40 px-4 transition-[opacity,transform,visibility] duration-200 sm:px-6 md:px-10 ${
        pastOverview ? "visible translate-y-0 opacity-100" : "invisible -translate-y-2 opacity-0"
      }`}
      style={{ top: NAV_HEIGHT + 8 }}
      aria-hidden={!pastOverview}
      data-testid="trip-summary-bar"
    >
      <div
        className="pointer-events-auto mx-auto flex w-full max-w-[1320px] items-center justify-between gap-3 rounded-2xl border px-4 py-2.5 shadow-[var(--shadow-lg)] backdrop-blur sm:gap-5 sm:px-5"
        style={{ borderColor: totalFreeDays ? "var(--danger)" : "var(--line)", background: "var(--glass-strong)" }}
      >
        <div className="min-w-0">
          <p className="font-display truncate text-lg leading-tight sm:text-xl">{quote.stays.map((s) => s.placeName).join(" · ")}</p>
          <p className="truncate text-[11px] sm:text-xs" style={{ color: totalFreeDays ? "var(--danger)" : "var(--muted)" }}>
            {totalFreeDays ? `${totalFreeDays} free day${totalFreeDays > 1 ? "s" : ""} · ` : ""}
            {firstDate ? `${shortDate(firstDate)} – ${shortDate(lastDate ?? firstDate, true)} · ` : ""}
            {quote.days.length} days · {quote.pax.adults} adult{quote.pax.adults !== 1 && "s"}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-3 sm:gap-4">
          <div className="text-right">
            <LivePrice value={quote.totals.total} pending={pricing} className="font-display text-xl tabular-nums sm:text-2xl" style={{ color: "var(--ink)" }} />
            <p className="text-[11px] tabular-nums" style={{ color: "var(--muted)" }}>
              {pricing ? "Checking live fares…" : `${formatInr(quote.totals.perPerson)} pp`}
            </p>
          </div>
          <button type="button" onClick={() => setSheet("price")} className={`${btnGhost} max-md:hidden`} tabIndex={pastOverview ? 0 : -1}>
            What you&apos;re paying for
          </button>
          <a href="#send-for-review" className={btnInk} aria-label="Reserve my experience" tabIndex={pastOverview ? 0 : -1}>
            <span>
              Reserve<span className="hidden sm:inline"> my experience</span>
            </span>
            <span aria-hidden="true">→</span>
          </a>
        </div>
      </div>
    </div>
  );

  /**
   * Nights at each stop as steppers in a row: the trip length is changed where the stops are, without a slider
   * per destination taking up half the page. A stop at zero stays, so it can be brought back.
   */
  const nightsStrip = (
    <section className="flex flex-col gap-3" aria-label="Nights at each stop" data-testid="nights-strip">
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="font-display text-2xl md:text-[28px]">Nights</h3>
        <span className="text-sm tabular-nums" style={{ color: "var(--muted)" }}>
          {stayNights} in total
          {totalFreeDays > 0 && (
            <span className="ml-2 font-semibold" style={{ color: "var(--danger)" }}>
              · {totalFreeDays} free day{totalFreeDays > 1 ? "s" : ""}
            </span>
          )}
        </span>
      </div>
      <ul className="flex flex-wrap gap-2.5">
        {nightSliders.map((stay) => {
          const placeName = nameOf(stay.placeId);
          const free = freeDaysAt.get(stay.placeId) ?? 0;
          return (
            <li
              key={stay.placeId}
              className="flex items-center gap-2 rounded-2xl border-[1.5px] py-1.5 pl-4 pr-1.5"
              style={{
                borderColor: free ? "var(--danger)" : "var(--line)",
                background: stay.nights === 0 ? "var(--surface)" : "var(--card)",
                opacity: stay.nights === 0 ? 0.75 : 1,
              }}
              data-free-days={free || undefined}
              title={free ? `${free} free day${free > 1 ? "s" : ""} here with nothing planned` : stay.nights === 0 ? "Not in this trip — add a night to bring it back" : undefined}
            >
              <span className="flex flex-col leading-tight">
                <span className="text-sm font-bold">{placeName}</span>
                {free > 0 ? (
                  <span className="text-[11px] font-semibold" style={{ color: "var(--danger)" }}>{free} free day{free > 1 ? "s" : ""}</span>
                ) : stay.nights === 0 ? (
                  <span className="text-[11px]" style={{ color: "var(--muted)" }}>Not in this trip</span>
                ) : null}
              </span>
              <span className="ml-1 flex items-center gap-1">
                <button type="button" aria-label={`Fewer nights in ${placeName}`} disabled={stay.nights <= 0} onClick={() => setNights(stay.placeId, stay.nights - 1)} className={stepBtn} style={roundStyle}>−</button>
                <span className="min-w-7 text-center text-base font-bold tabular-nums" aria-live="polite" aria-label={`${stay.nights} nights in ${placeName}`}>
                  {stay.nights}
                </span>
                <button type="button" aria-label={`More nights in ${placeName}`} disabled={stay.nights >= 14} onClick={() => setNights(stay.placeId, stay.nights + 1)} className={stepBtn} style={roundStyle}>+</button>
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );

  /** Everything else that shapes the trip, one tap away and out of the way until wanted. */
  const fineTune = (
    <section className="flex flex-col gap-3" aria-label="Fine-tune your trip">
      <h3 className="font-display text-2xl md:text-[28px]">Fine-tune</h3>
      <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-1">
        <TuneTile icon={<SlidersIcon />} title="Dates, travellers & level" sub={`${firstDate ? shortDate(firstDate) : request.startDate} · ${request.adults} adult${request.adults !== 1 ? "s" : ""} · ${request.pace} pace`} onClick={() => setSheet("basics")} />
        {transferLegs.length > 0 && (
          <TuneTile icon={<CarIcon />} title="Getting between stops" sub={`${transferLegs.length} leg${transferLegs.length !== 1 ? "s" : ""} · ${legModesUsed.slice(0, 2).join(", ")}`} onClick={() => setSheet("transport")} />
        )}
        {quote.suggestions.length > 0 ? (
          <TuneTile
            icon={<SparkIcon />}
            title="Add an outing"
            sub={[
              dayTripIdeas.length
                ? `${dayTripIdeas.length} day trip${dayTripIdeas.length !== 1 ? "s" : ""}${dayTripHosts.length === 1 ? ` from ${dayTripHosts[0]}` : ""}`
                : null,
              outingIdeas.length
                ? `${outingIdeas.length} ${dayTripIdeas.length ? "more " : ""}outing${outingIdeas.length !== 1 ? "s" : ""}${dayTripIdeas.length ? "" : " for your stops"}`
                : null,
            ].filter(Boolean).join(" · ")}
            onClick={() => setSheet("outings")}
          />
        ) : totalFreeDays > 0 && dayTripsReady && onAddStop ? (
          // Free days and nothing to fill them: say so, and offer the way out, rather than leave a gap.
          <TuneTile
            icon={<SparkIcon />}
            title={`Nothing more to add${quote.stays.length === 1 ? ` in ${quote.stays[0].placeName}` : ""}`}
            sub="Add a nearby stop instead"
            onClick={onAddStop}
          />
        ) : (
          // Every outing already fits (the usual one-stop trip): the tile stays, and leads to them, so a single-place
          // quotation can be shaped as fully as a multi-place one.
          <TuneTile
            icon={<SparkIcon />}
            title="Your outings"
            sub={`${tourCount} planned · switch any off or move it to another day`}
            onClick={() => { setDayFocus(null); setSheet("days"); }}
          />
        )}
        {(quote.portOfEntry || quote.gateways) && (
          <TuneTile
            icon={<PlaneIcon />}
            title={quote.portOfEntry ? "Arrival & port of entry" : "Your flights"}
            sub={quote.gateways ? `${quote.gateways.home.code} → ${quote.gateways.arrival.iata}` : quote.portOfEntry ? `${quote.portOfEntry.name} (${quote.portOfEntry.code})` : ""}
            onClick={() => setSheet("arrival")}
          />
        )}
      </div>
    </section>
  );

  /** The days as a compact grid beside the map; any tile opens the full plan at that day. */
  const daysPreview = (
    <section className={`${cardClass} flex min-w-0 flex-col gap-4 p-4 sm:p-5`} aria-label="Day by day" data-testid="days-preview">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h3 className="font-display text-2xl">Day by day</h3>
          <p className="text-xs" style={{ color: "var(--muted)" }}>
            {tourCount} outing{tourCount !== 1 ? "s" : ""} over {quote.days.length} days, never more than {maxSightseeingHours}h of sightseeing a day
          </p>
        </div>
        <button type="button" onClick={() => { setDayFocus(null); setSheet("days"); }} className={`${btnPrimary} shrink-0 px-4`}>
          Open plan <span aria-hidden="true">→</span>
        </button>
      </div>
      <ol className="flex snap-x snap-proximity gap-2 overflow-x-auto pb-2">
        {quote.days.map((day) => {
          const outings = day.activities.filter((a) => a.clusterId).length;
          const dayTrip = day.activities.find((a) => a.dayTrip)?.dayTrip;
          const status = day.isFreeDay
            ? "Free day"
            : dayTrip
            ? `Day trip · ${dayTrip.placeName}`
            : day.airport?.kind === "arrival"
              ? "Arrive"
              : day.airport?.kind === "departure"
                ? "Fly home"
                : day.isTransferDay
                  ? "On the move"
                  : outings
                    ? `${outings} outing${outings > 1 ? "s" : ""}`
                    : "At leisure";
          return (
            <li key={day.dayNumber} className="w-36 shrink-0 snap-start">
              <button
                type="button"
                onClick={() => { setDayFocus(day.dayNumber); setSheet("days"); }}
                className="flex h-full w-full flex-col items-start rounded-xl border-[1.5px] px-2.5 py-2 text-left transition-[border-color,transform] hover:-translate-y-px hover:border-[var(--sun-deep)]"
                style={day.isFreeDay ? { borderColor: "var(--danger)", background: "color-mix(in srgb, var(--danger-soft) 55%, var(--card))" } : { borderColor: "var(--line)", background: "var(--card)" }}
                aria-label={`Day ${day.dayNumber}, ${day.placeName}: ${status}. Open the day-by-day plan.`}
              >
                <span className="text-[10px] font-bold uppercase tracking-[0.12em]" style={{ color: "var(--muted)" }}>Day {day.dayNumber}</span>
                <span className="w-full truncate text-sm font-bold" style={{ color: "var(--ink)" }}>{day.placeName}</span>
                <span className="text-[11px] font-semibold" style={{ color: day.isFreeDay ? "var(--danger)" : "var(--accent)" }}>{status}</span>
              </button>
            </li>
          );
        })}
      </ol>
    </section>
  );

  const sheetBody: Record<SheetKey, { title: string; subtitle?: string; size?: "drawer" | "wide"; body: React.ReactNode }> = {
    price: {
      title: "What you're paying for",
      subtitle: "The full breakdown, line by line, and what the price covers",
      body: (
        <div className="flex flex-col gap-8">
          {breakdownPart}
          {summaryPart}
        </div>
      ),
    },
    days: {
      title: "Day by day",
      subtitle: `${quote.days.length} days · ${quote.stays.map((s) => s.placeName).join(" · ")}`,
      size: "wide",
      body: (
        <div className="flex flex-col gap-8">
          {nightsStrip}
          {itineraryPart}
          {suggestionsPart}
        </div>
      ),
    },
    basics: { title: "Dates, travellers & level", subtitle: "The price updates as you change anything", body: tripBasics },
    transport: { title: "Getting between stops", subtitle: "Trade fare against journey time on any leg", body: legsPart },
    outings: { title: "Add an outing", subtitle: "Pick a day for any of these and the plan makes room if it can", body: suggestionsPart },
    arrival: {
      title: quote.portOfEntry ? "Arrival & port of entry" : "Your flights",
      body: (
        <div className="flex flex-col gap-8">
          {portPart}
          {flightsPart}
        </div>
      ),
    },
  };
  const open = sheet ? sheetBody[sheet] : null;

  return (
    <div className="flex flex-col gap-10">
      {overview}
      {summaryBar}
      {/* The route and the journey on the map, side by side and scrolling with the page. One column on a phone. */}
      <div className="grid grid-cols-1 gap-10 lg:grid-cols-2 lg:items-stretch">
        {routePart}
        <div className="flex min-w-0 flex-col lg:[&>figure]:min-h-[360px] lg:[&>figure]:flex-1">
          <JourneyMap quote={quote} request={request} />
        </div>
      </div>
      {/* The days beside everything else that shapes the trip, which stays one tap away until wanted. */}
      <div className="grid grid-cols-1 gap-10 lg:grid-cols-[minmax(0,1.9fr)_minmax(0,1fr)] lg:items-start">
        {daysPreview}
        {fineTune}
      </div>
      <ExperienceAlbum quote={quote} />
      {sendPart}
      {backPart}
      {open && sheet && (
        <Sheet title={open.title} subtitle={open.subtitle} size={open.size} aside={sheetPrice} onClose={() => setSheet(null)} testId={`sheet-${sheet}`}>
          {open.body}
        </Sheet>
      )}
      {modalPart}
    </div>
  );
}

type SheetKey = "price" | "days" | "basics" | "transport" | "outings" | "arrival";

const MEAL_SHORT: Record<QuoteRequest["mealPlan"], string> = {
  breakfast: "Breakfast",
  "half-board": "Half board",
  "full-board": "All meals",
};

const stepBtn =
  "flex h-9 w-9 items-center justify-center rounded-full border-[1.5px] text-base font-semibold transition-colors enabled:hover:border-[var(--ink)] disabled:cursor-not-allowed disabled:opacity-35";

/** "2026-12-21" -> "21 Dec", or "21 Dec 2026" with the year. */
function shortDate(iso: string, withYear = false): string {
  const d = new Date(`${iso}T00:00:00`);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", ...(withYear ? { year: "numeric" } : {}) });
}

function MetaChip({ icon, children }: { icon?: React.ReactNode; children: React.ReactNode }) {
  return (
    <span className="inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3 font-semibold" style={{ borderColor: "var(--line)", background: "var(--card)", color: "var(--ink)" }}>
      {icon}
      {children}
    </span>
  );
}

function GlanceTile({ icon, title, sub, onClick, action }: { icon: React.ReactNode; title: string; sub: string; onClick?: () => void; action?: React.ReactNode }) {
  const inner = (
    <>
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl" style={{ background: "color-mix(in srgb, var(--sun) 26%, var(--card))", color: "var(--ink)" }} aria-hidden="true">
        {icon}
      </span>
      <span className="flex min-w-0 flex-1 flex-col leading-tight">
        <span className="truncate text-sm font-bold" style={{ color: "var(--ink)" }}>{title}</span>
        <span className="truncate text-[11px]" style={{ color: "var(--muted)" }}>{sub}</span>
      </span>
    </>
  );
  const cls = "flex h-full w-full items-center gap-3 rounded-2xl border px-3 py-2.5 text-left";
  const style = { borderColor: "var(--line)", background: "color-mix(in srgb, var(--card) 85%, transparent)" };
  return (
    <li>
      {onClick ? (
        <button type="button" onClick={onClick} className={`${cls} transition-colors hover:border-[var(--sun-deep)]`} style={style}>
          {inner}
        </button>
      ) : (
        <div className={cls} style={style}>
          {inner}
          {action}
        </div>
      )}
    </li>
  );
}

function TuneTile({ icon, title, sub, onClick }: { icon: React.ReactNode; title: string; sub: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`${cardClass} group flex min-h-[72px] items-center gap-3.5 px-4 py-3 text-left transition-[border-color,transform] hover:-translate-y-px hover:border-[var(--sun-deep)]`}
    >
      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl" style={{ background: "var(--coral-soft)", color: "var(--accent)" }} aria-hidden="true">
        {icon}
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="font-bold" style={{ color: "var(--ink)" }}>{title}</span>
        <span className="truncate text-xs" style={{ color: "var(--muted)" }}>{sub}</span>
      </span>
      <span aria-hidden="true" className="text-lg transition-transform group-hover:translate-x-0.5" style={{ color: "var(--ink-2)" }}>›</span>
    </button>
  );
}

const ico = { width: 18, height: 18, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.9, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true };
function CalendarIcon() { return <svg {...ico} width={15} height={15}><rect x="4" y="5" width="16" height="15" rx="2.5" /><path d="M4 10h16M9 3v4M15 3v4" /></svg>; }
function PeopleIcon() { return <svg {...ico} width={15} height={15}><circle cx="9" cy="8.5" r="3" /><path d="M3.5 19c.6-3 2.8-4.5 5.5-4.5s4.9 1.5 5.5 4.5" /><circle cx="17" cy="9.5" r="2.3" /><path d="M16 14.6c2.4.1 4 1.5 4.5 4.4" /></svg>; }
function PencilIcon() { return <svg {...ico} width={14} height={14}><path d="M4 20h4L19 9l-4-4L4 16v4Z" /></svg>; }
function BedIcon() { return <svg {...ico}><path d="M3 18V7M3 14h18v4M21 14v-2.5A3.5 3.5 0 0 0 17.5 8H11v6" /><circle cx="7" cy="11" r="2" /></svg>; }
function TicketIcon() { return <svg {...ico}><path d="M4 8a2 2 0 0 0 0 4v4h16v-4a2 2 0 0 1 0-4V4H4v4Z" /><path d="M14 4v12" strokeDasharray="2 2.5" /></svg>; }
function CarIcon() { return <svg {...ico}><path d="M5 16V12l2-5h10l2 5v4M5 16h14M5 16v2M19 16v2" /><circle cx="8" cy="13.5" r="0.8" fill="currentColor" /><circle cx="16" cy="13.5" r="0.8" fill="currentColor" /></svg>; }
function CupIcon() { return <svg {...ico}><path d="M5 9h11v5a5 5 0 0 1-10 0V9ZM16 10h1.5a2.5 2.5 0 0 1 0 5H16M8 3v3M11 3v3" /></svg>; }
function PlaneIcon() { return <svg {...ico}><path d="M3 13.5 21 7l-3.5 6.5L21 20l-18-6.5Z" transform="rotate(-20 12 12)" /></svg>; }
function SlidersIcon() { return <svg {...ico}><path d="M4 7h10M18 7h2M4 17h4M12 17h8" /><circle cx="16" cy="7" r="2" /><circle cx="10" cy="17" r="2" /></svg>; }
function SparkIcon() { return <svg {...ico}><path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M6 18l2.5-2.5M15.5 8.5 18 6" /></svg>; }

function CheckIcon({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="m5 12.5 4.5 4.5L19 7.5" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function WarningIcon() {
  return (
    <svg className="mt-0.5 shrink-0" width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M12 3.5 2.5 20h19L12 3.5Z" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
      <path d="M12 10v4.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      <circle cx="12" cy="17.2" r="1.1" fill="currentColor" />
    </svg>
  );
}

function InfoIcon() {
  return (
    <svg className="mt-0.5 shrink-0" width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="2" />
      <path d="M12 11v5.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      <circle cx="12" cy="7.8" r="1.1" fill="currentColor" />
    </svg>
  );
}

type FlightEnd = string | { iata: string; name: string; placeName: string };

/** One direction of the airfare: where it leaves from and where it lands. */
function FlightRoute({ kind, from, to, date }: { kind: string; from: FlightEnd; to: FlightEnd; date?: string }) {
  const label = (end: FlightEnd) => (typeof end === "string" ? end : `${end.name} (${end.iata})`);
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
      <span className="text-xs font-bold uppercase tracking-[0.12em]" style={{ color: "var(--muted)" }}>
        {kind}
        {date ? ` · ${date}` : ""}
      </span>
      <span className="font-semibold">
        {label(from)} → {label(to)}
      </span>
    </div>
  );
}
