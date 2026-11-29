"use client";

/**
 * The decision matrix.
 *
 * Every control is a bounded choice — buttons, selects and steppers. There is
 * no free-text input anywhere, which is a hard requirement: the engine can only
 * price options it has data for.
 */
import { DEPARTURE_CITIES } from "@retro/core/atlas/departure-cities";
import { useEffect, useMemo, useRef, useState } from "react";
import type { CoreBundle, HotelStar, TravellerType, TripStyle } from "@retro/core/atlas/schema";
import type { QuoteRequest } from "@retro/core/atlas/engine/types";
import { STYLE_FOR_TRAVELLER } from "@retro/core/atlas/engine";
import { computeNightsBounds, hotelStarForStyle, isHotelStarAvailable } from "@retro/core/atlas/engine/bounds";
import { isDomesticTrip, resolvePax } from "@retro/core/atlas/engine/pricing";
import { chipClass, chipStyle, fieldClass, selectStyle } from "./theme";
import { BestFor, NightsMeter, SeasonHint, travellerTypeForParty } from "./TripShape";

/** Pace nudged by trip style — pilgrimage itineraries plan gentler days by default. */
const PACE_FOR_STYLE: Partial<Record<TripStyle, QuoteRequest["pace"]>> = {
  pilgrimage: "relaxed",
  wellness: "relaxed",
  beach: "relaxed",
};

const HOTEL_STARS: { value: HotelStar; label: string }[] = [
  { value: "3 Star", label: "3 Star" },
  { value: "4 Star", label: "4 Star" },
  { value: "5 Star", label: "5 Star" },
  { value: "Luxury 5 Star", label: "Luxury 5" },
];

const TRAVELLER_TYPES: { value: TravellerType; label: string; hint: string }[] = [
  { value: "family", label: "Family", hint: "Adults with children" },
  { value: "couple", label: "Couple", hint: "Two travelling together" },
  { value: "friends", label: "Friends", hint: "A group travelling together" },
  { value: "stags", label: "Stags", hint: "Stag or hen party" },
  { value: "business", label: "Business", hint: "Work travel with leisure time" },
  { value: "pilgrimage", label: "Pilgrimage", hint: "Faith-led itinerary, gentler pace" },
  { value: "solo", label: "Solo", hint: "Travelling alone" },
];

const TRIP_STYLES: { value: TripStyle; label: string }[] = [
  { value: "family", label: "Family" },
  { value: "romantic", label: "Romantic" },
  { value: "honeymoon", label: "Honeymoon" },
  { value: "luxury", label: "Luxury" },
  { value: "adventure", label: "Adventure" },
  { value: "culture", label: "Culture" },
  { value: "budget", label: "Budget" },
  { value: "pilgrimage", label: "Pilgrimage" },
  { value: "wellness", label: "Wellness" },
  { value: "wildlife", label: "Wildlife" },
  { value: "beach", label: "Beach" },
];

const NATIONALITIES: { value: string; label: string }[] = [
  { value: "IND", label: "India" }, { value: "USA", label: "United States" },
  { value: "GBR", label: "United Kingdom" }, { value: "ARE", label: "UAE" },
  { value: "CAN", label: "Canada" }, { value: "AUS", label: "Australia" },
  { value: "SGP", label: "Singapore" }, { value: "DEU", label: "Germany" },
  { value: "FRA", label: "France" }, { value: "NLD", label: "Netherlands" },
  { value: "CHE", label: "Switzerland" }, { value: "ZAF", label: "South Africa" },
  { value: "MYS", label: "Malaysia" }, { value: "NPL", label: "Nepal" },
  { value: "LKA", label: "Sri Lanka" }, { value: "BGD", label: "Bangladesh" },
  { value: "QAT", label: "Qatar" }, { value: "SAU", label: "Saudi Arabia" },
  { value: "KWT", label: "Kuwait" }, { value: "OMN", label: "Oman" },
];

const CHILD_AGES = Array.from({ length: 18 }, (_, i) => i);

type Props = {
  core: CoreBundle;
  value: QuoteRequest;
  /**
   * Accepts an updater as well as a plain request. Several fields are derived
   * from others (style from traveller, hotel and length from style), so more
   * than one effect can need to patch the request in the same commit. Spreading
   * a captured `value` in each would let the last writer silently undo the
   * rest; composing from the live request cannot.
   */
  onChange: (next: QuoteRequest | ((current: QuoteRequest) => QuoteRequest)) => void;
  /**
   * Take `value` exactly as given. The matrix normally nudges a fresh request
   * towards its suggestions as soon as it mounts (length, hotel category,
   * pace, style); when the request is someone else's finished choice — the
   * admin quote editor — that would silently re-price it. With `adopt`, those
   * suggestions only react to changes made after mounting.
   */
  adopt?: boolean;
  /** Nights the chosen stops can fill with outings at this pace; past it, days run empty. */
  fillableNights?: number | null;
  /** Free days in the trip as currently planned, by stop. */
  freeDays?: { name: string; count: number }[];
};

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-2">
      <div>
        <span className="text-sm font-bold" style={{ color: "var(--ink)" }}>
          {label}
        </span>
        {hint && (
          <span className="mt-0.5 block text-xs leading-snug" style={{ color: "var(--muted)" }}>
            {hint}
          </span>
        )}
      </div>
      {children}
    </div>
  );
}

/** A numbered step within the form, so a long page reads as four short questions. */
function Section({ n, title, hint, children }: { n: number; title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-5" aria-label={title}>
      <div className="flex items-start gap-3">
        <span
          className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-bold"
          style={{ background: "var(--ink)", color: "#fff" }}
          aria-hidden="true"
        >
          {n}
        </span>
        <div>
          <h2 className="font-display text-2xl leading-tight">{title}</h2>
          {hint && (
            <p className="mt-0.5 text-sm" style={{ color: "var(--muted)" }}>
              {hint}
            </p>
          )}
        </div>
      </div>
      <div className="flex flex-col gap-5 sm:pl-11">{children}</div>
    </section>
  );
}

function ChipGroup<T extends string>({
  options, value, onChange, ariaLabel,
}: {
  options: { value: T; label: string; hint?: string }[];
  value: T;
  onChange: (v: T) => void;
  ariaLabel: string;
}) {
  return (
    <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={ariaLabel}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          title={o.hint}
          onClick={() => onChange(o.value)}
          className={`${chipClass} hover:border-[var(--ink-2)]`}
          style={chipStyle(o.value === value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

function Stepper({
  label, value, min, max, onChange,
}: {
  label: string; value: number; min: number; max: number; onChange: (v: number) => void;
}) {
  return (
    <div className="flex items-center gap-3">
      <button
        type="button"
        aria-label={`Decrease ${label}`}
        disabled={value <= min}
        onClick={() => onChange(Math.max(min, value - 1))}
        className="flex h-11 w-11 items-center justify-center rounded-full border-[1.5px] text-xl font-semibold transition-colors enabled:hover:border-[var(--ink)] disabled:cursor-not-allowed disabled:opacity-35"
        style={{ borderColor: "var(--line-strong)", background: "var(--card)", color: "var(--ink)" }}
      >
        −
      </button>
      <span className="min-w-8 text-center text-lg font-bold tabular-nums" aria-live="polite">
        {value}
      </span>
      <button
        type="button"
        aria-label={`Increase ${label}`}
        disabled={value >= max}
        onClick={() => onChange(Math.min(max, value + 1))}
        className="flex h-11 w-11 items-center justify-center rounded-full border-[1.5px] text-xl font-semibold transition-colors enabled:hover:border-[var(--ink)] disabled:cursor-not-allowed disabled:opacity-35"
        style={{ borderColor: "var(--line-strong)", background: "var(--card)", color: "var(--ink)" }}
      >
        +
      </button>
    </div>
  );
}

export function DecisionMatrix({ core, value, onChange, adopt = false, fillableNights, freeDays }: Props) {
  const set = <K extends keyof QuoteRequest>(key: K, v: QuoteRequest[K]) =>
    onChange((r) => ({ ...r, [key]: v }));

  // Remembers the inputs each suggestion effect last saw, so that under
  // `adopt` an effect can tell "first look" (and React's dev-mode second look)
  // from a real change. Without `adopt` it always says yes, as before.
  const seen = useRef<Record<string, unknown[]>>({});
  const shouldRun = (key: string, deps: unknown[]) => {
    const prev = seen.current[key];
    seen.current[key] = deps;
    if (!adopt) return true;
    return prev !== undefined && deps.some((d, i) => !Object.is(d, prev[i]));
  };

  // Trip style follows the traveller type unless the traveller overrides it.
  useEffect(() => {
    if (!shouldRun("style", [value.travellerType])) return;
    onChange((r) => {
      const suggested = STYLE_FOR_TRAVELLER[r.travellerType];
      return suggested && r.tripStyle !== suggested ? { ...r, tripStyle: suggested } : r;
    });
    // Intentionally keyed only on traveller type: re-running on tripStyle would
    // undo a deliberate override.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value.travellerType]);

  // Children only make sense for a "family" trip — every other traveller type
  // travels without kids in this taxonomy, so clear any stale ages rather than
  // silently pricing a couple's trip as if children were coming.
  useEffect(() => {
    if (!shouldRun("children", [value.travellerType])) return;
    onChange((r) =>
      r.travellerType !== "family" && r.childAges.length > 0 ? { ...r, childAges: [] } : r,
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value.travellerType]);

  // Who is travelling follows the group, the way an agent reads it: children mean a family, one adult travels
  // solo, two are a couple, three or more are friends. It is only a starting point. Once the traveller picks a
  // type it stays theirs, unless the group stops making sense for it (a "couple" of three). Business, stag and
  // pilgrimage trips are a purpose, not a head count, so a group change never overwrites them, except that
  // children always make it a family trip. The destination plays no part: a couple and a family both book Bali.
  const [autoType, setAutoType] = useState(true);
  const party = useRef<{ adults: number; children: number } | null>(null);
  useEffect(() => {
    const prev = party.current;
    const now = { adults: value.adults, children: value.childAges.length };
    party.current = now;
    // Never on first look: a request that arrives with a type (a saved quote, a deep link) keeps it.
    if (!prev || (prev.adults === now.adults && prev.children === now.children)) return;
    onChange((r) => {
      const inferred = travellerTypeForParty(r.adults, r.childAges.length);
      const contradicts =
        (r.travellerType === "couple" && r.adults !== 2) ||
        (r.travellerType === "solo" && r.adults !== 1);
      const partyShaped = ["family", "couple", "friends", "solo"].includes(r.travellerType);
      const next =
        r.childAges.length > 0 ? "family" : (autoType && partyShaped) || contradicts ? inferred : r.travellerType;
      return next === r.travellerType ? r : { ...r, travellerType: next };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value.adults, value.childAges.length]);

  // Hotel category and pace are suggested from trip style, exactly like trip
  // style is suggested from traveller type — a starting point, not a lock.
  // Tracking whether the current value was our own suggestion (rather than a
  // deliberate pick) lets the traveller override it without it snapping back
  // the next time they nudge some other field.
  const [autoHotelStar, setAutoHotelStar] = useState(true);
  const [autoPace, setAutoPace] = useState(true);

  // Everything that follows from who is travelling and how, applied as one
  // patch composed from the live request. Kept together deliberately: these
  // all fire on the same change, and as separate effects each spreading its
  // own captured snapshot they used to overwrite each other — which is how a
  // trip could leave the luxury style still holding a Luxury 5 Star hotel that
  // was no longer even on offer.
  useEffect(() => {
    if (!shouldRun("suggest", [value.travellerType, value.tripStyle, autoHotelStar, autoPace, core])) return;
    onChange((r) => {
      const patch: Partial<QuoteRequest> = {};

      // A category the style does not permit is a rule, not a preference, so
      // it is corrected even when the traveller chose it by hand.
      if (!isHotelStarAvailable(r.tripStyle, r.hotelStar)) {
        patch.hotelStar = hotelStarForStyle(r.tripStyle);
      } else if (autoHotelStar) {
        const suggested = hotelStarForStyle(r.tripStyle);
        if (r.hotelStar !== suggested) patch.hotelStar = suggested;
      }

      if (autoPace) {
        const suggested = PACE_FOR_STYLE[r.tripStyle] ?? "balanced";
        if (r.pace !== suggested) patch.pace = suggested;
      }

      return Object.keys(patch).length ? { ...r, ...patch } : r;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value.travellerType, value.tripStyle, autoHotelStar, autoPace, core]);

  // Who is travelling changes how long the same destinations take, so the
  // suggested length moves with it rather than leaving a family and a stag
  // party both sitting on whatever number happened to be there before.
  //
  // This is deliberately its own effect, keyed on the traveller alone. It used
  // to live inside the hotel/pace suggestion effect above, whose inputs include
  // the "was this my own suggestion" flags: clicking Hotel category or Pace
  // flipped a flag, re-ran that effect, and snapped the traveller's carefully
  // chosen nights back to the recommendation. A trip style change only
  // re-sizes the allowed range, which the clamp below already enforces.
  useEffect(() => {
    if (!shouldRun("nights", [value.travellerType])) return;
    onChange((r) => {
      if (!r.placeIds.length) return r;
      const { recommended } = computeNightsBounds(core, r.placeIds, {
        travellerType: r.travellerType,
        tripStyle: r.tripStyle,
      });
      return r.nights !== recommended ? { ...r, nights: recommended } : r;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value.travellerType]);

  // Low-cost carriers never sell a business cabin (the engine's own fare
  // generation skips that combination), so downgrade rather than offer a
  // choice that would silently fall back to something else.
  useEffect(() => {
    if (!shouldRun("cabin", [value.carrier])) return;
    onChange((r) =>
      r.carrier === "LCC" && r.cabin === "Business" ? { ...r, cabin: "Economy" } : r,
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value.carrier]);

  const selectedPlaces = useMemo(
    () => core.places.filter((p) => value.placeIds.includes(p.id)),
    [core.places, value.placeIds],
  );

  // The smallest and largest room counts this party can physically take; the
  // engine clamps to the same bounds, so the control never offers a dead end.
  const autoRooms = resolvePax(value.adults, value.childAges).rooms;
  const roomRange = {
    min: resolvePax(value.adults, value.childAges, 1).rooms,
    max: resolvePax(value.adults, value.childAges, 1000).rooms,
  };
  // Who is travelling, and how, changes how long the same destinations take —
  // a family lingers, a stag party does not. Recomputed as those change so the
  // slider re-sizes live rather than only on the destinations.
  const nightsBounds = useMemo(
    () =>
      computeNightsBounds(core, value.placeIds, {
        travellerType: value.travellerType,
        tripStyle: value.tripStyle,
      }),
    [core, value.placeIds, value.travellerType, value.tripStyle],
  );
  const minNights = nightsBounds.min || 1;
  // Clamped into the *whole* realistic range, not just the floor — otherwise
  // the slider's visible thumb position and the "NN / DD" text beside it can
  // disagree when the request's stored nights sits above a tight max.
  const displayNights = Math.min(Math.max(minNights, value.nights), Math.max(nightsBounds.max, minNights));

  // Adding a destination, or switching to a profile with a tighter window, can
  // leave the stored length outside the new range. Display already clamps, but
  // the *request* is what gets priced, so write the clamped value back —
  // otherwise the quote silently bills a length the slider never showed.
  useEffect(() => {
    if (!shouldRun("clamp", [nightsBounds.min, nightsBounds.max])) return;
    onChange((r) => {
      if (!r.placeIds.length) return r;
      const clamped = Math.min(Math.max(r.nights, nightsBounds.min), nightsBounds.max);
      return clamped === r.nights ? r : { ...r, nights: clamped };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nightsBounds.min, nightsBounds.max]);

  const removePlace = (placeId: string) => {
    set("placeIds", value.placeIds.filter((id) => id !== placeId));
  };
  const cabinOptions = (
    [
      { value: "Economy" as const, label: "Economy" },
      { value: "Premium Economy" as const, label: "Premium economy" },
      { value: "Business" as const, label: "Business" },
    ]
  ).filter((o) => o.value !== "Business" || value.carrier !== "LCC");

  const tier = tierOf(value);
  const applyTier = (t: Tier) => {
    setAutoHotelStar(false);
    onChange((r) => ({ ...r, ...TIERS.find((x) => x.value === t)!.patch(r) }));
  };

  const travellersField = (
      <Field label="Travellers" hint={value.childAges.length ? "Adults are 12 and over; we need each child's age" : "Adults are 12 and over"}>
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-6">
            <span className="flex items-center gap-3 text-sm font-semibold" style={{ color: "var(--muted)" }}>
              Adults
              <Stepper label="adults" value={value.adults} min={1} max={40} onChange={(v) => set("adults", v)} />
            </span>
            <span className="flex items-center gap-3 text-sm font-semibold" style={{ color: "var(--muted)" }}>
              Children
              <Stepper
                label="children"
                value={value.childAges.length}
                min={0}
                max={10}
                onChange={(count) => {
                  const next = [...value.childAges];
                  while (next.length < count) next.push(8);
                  next.length = count;
                  set("childAges", next);
                }}
              />
            </span>
          </div>
          {value.childAges.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {value.childAges.map((age, i) => (
                <label key={i} className="flex items-center gap-2 text-xs font-semibold">
                  <span style={{ color: "var(--muted)" }}>Child {i + 1}</span>
                  <select
                    aria-label={`Age of child ${i + 1}`}
                    value={age}
                    onChange={(e) => {
                      const next = [...value.childAges];
                      next[i] = Number(e.target.value);
                      set("childAges", next);
                    }}
                    className="min-h-11 rounded-xl border-[1.5px] px-2.5 text-sm outline-none focus:border-[var(--ink)]"
                    style={selectStyle}
                  >
                    {CHILD_AGES.map((a) => (
                      <option key={a} value={a}>
                        {a}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
          )}
        </div>
      </Field>
  );

  return (
    <div className="flex flex-col gap-10">
      <Section n={1} title="Who's going" hint="Sets the trip style, hotel and pace for you. You can change any of them later.">
        <div className="grid gap-x-10 gap-y-6 md:grid-cols-2">
          {travellersField}
          <Field
            label="Who is travelling?"
            hint={autoType ? "Picked from your group. Tap another if it's a different kind of trip." : undefined}
          >
            <ChipGroup
              ariaLabel="Traveller type"
              options={TRAVELLER_TYPES}
              value={value.travellerType}
              onChange={(v) => {
                setAutoType(false);
                set("travellerType", v);
              }}
            />
          </Field>
        </div>
        {value.placeIds.length > 0 && (
          <BestFor core={core} placeIds={value.placeIds} tripStyle={value.tripStyle} onStyle={(v) => set("tripStyle", v)} />
        )}
      </Section>

      <Section n={2} title="When, and for how long" hint="We start from the length an agent would sell for these stops, and warn you before any day is left empty.">
        <div className="grid gap-x-10 gap-y-6 md:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
          <Field label="Departure date">
            <input
              type="date"
              value={value.startDate}
              onChange={(e) => set("startDate", e.target.value)}
              className={fieldClass}
              style={selectStyle}
              aria-label="Departure date"
            />
            <SeasonHint core={core} placeIds={value.placeIds} startDate={value.startDate} />
          </Field>
          <Field
            label="Nights"
            hint={`${selectedPlaces.length} destination${selectedPlaces.length === 1 ? "" : "s"} · ${nightsBounds.recommended} nights recommended`}
          >
            <NightsMeter
              nights={displayNights}
              min={nightsBounds.min || 1}
              max={Math.max(nightsBounds.max, nightsBounds.min, 1)}
              recommended={nightsBounds.recommended}
              fillable={fillableNights ?? null}
              freeDays={freeDays ?? []}
              pace={value.pace}
              onNights={(n) => set("nights", n)}
              onPace={(p) => {
                setAutoPace(false);
                set("pace", p);
              }}
            />
            {nightsBounds.profileNote && (
              <p className="text-xs" style={{ color: "var(--muted)" }}>
                {nightsBounds.profileNote}
              </p>
            )}
          </Field>
        </div>
      </Section>

      <Section n={3} title="How you like to travel" hint="One choice sets hotels, tours, transfers and meals together. Fine-tune any of them below.">
        <div className="grid grid-cols-2 gap-2.5 sm:gap-3 lg:grid-cols-4" role="radiogroup" aria-label="Package level">
          {TIERS.map((t) => {
            const on = tier === t.value;
            return (
              <button
                key={t.value}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => applyTier(t.value)}
                className="relative flex min-h-24 flex-col items-start gap-1 rounded-2xl border-[1.5px] p-3 text-left sm:min-h-28 sm:p-4 transition-[border-color,background-color,transform] duration-150 hover:-translate-y-0.5 hover:border-[var(--ink-2)]"
                style={{
                  borderColor: on ? "var(--sun-deep)" : "var(--line-strong)",
                  background: on ? "var(--sun)" : "var(--card)",
                  color: on ? "var(--on-sun)" : "var(--ink)",
                }}
              >
                <span className="text-sm tracking-widest" aria-hidden="true">{t.stars}</span>
                <span className="text-base font-bold">{t.label}</span>
                <span className="text-xs leading-snug" style={{ opacity: 0.85 }}>{t.blurb}</span>
                {t.value === "comfort" && (
                  <span className="absolute right-2 top-2 sm:right-3 sm:top-3 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide" style={{ background: on ? "var(--card)" : "var(--coral-soft)", color: "var(--accent)" }}>
                    Popular
                  </span>
                )}
              </button>
            );
          })}
        </div>
        {tier === "custom" && (
          <p className="text-xs" style={{ color: "var(--muted)" }}>
            Customised: your own mix of the options below.
          </p>
        )}
      </Section>

      <Section n={4} title="Flights and destinations">
        <div className="grid gap-x-10 gap-y-6 md:grid-cols-2">
          <Field label="Flights" hint="Our package prices are land only. Add flights to see the full trip cost.">
            <div className="flex flex-col gap-3">
              <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm font-medium">
                <input
                  type="checkbox"
                  className="h-5 w-5 shrink-0 accent-[var(--accent)]"
                  checked={value.includeFlight}
                  onChange={(e) => set("includeFlight", e.target.checked)}
                />
                Add return flights
              </label>
              <select
                value={value.departureCity}
                onChange={(e) => set("departureCity", e.target.value)}
                className={fieldClass}
                style={selectStyle}
                aria-label="Departure city"
              >
                {DEPARTURE_CITIES.map((c) => (
                  <option key={c.value} value={c.value}>
                    From {c.label} ({c.value})
                  </option>
                ))}
              </select>
            </div>
          </Field>
          <Field
            label="Your destinations"
            hint={selectedPlaces.length ? "Tap a place to take it out. Go back a step to add more." : undefined}
          >
            {selectedPlaces.length ? (
              <div className="flex flex-wrap gap-2">
                {selectedPlaces.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => removePlace(p.id)}
                    className="inline-flex min-h-11 items-center gap-1.5 rounded-full border-[1.5px] pl-4 pr-3 text-sm font-semibold transition-colors hover:border-[var(--ink)]"
                    style={{ borderColor: "var(--line-strong)", background: "var(--card)", color: "var(--ink)" }}
                    aria-label={`Remove ${p.name}`}
                  >
                    {p.name}
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true" style={{ color: "var(--muted)" }}>
                      <path d="M6 6l12 12M18 6 6 18" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
                    </svg>
                  </button>
                ))}
              </div>
            ) : (
              <p className="text-sm" style={{ color: "var(--muted)" }}>
                No destinations selected.
              </p>
            )}
          </Field>
        </div>
      </Section>

      <details className="group rounded-2xl border-[1.5px] p-5" style={{ borderColor: "var(--line)" }}>
        <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-4 text-sm font-bold" style={{ color: "var(--ink)" }}>
          <span>
            Fine-tune hotels, transfers, meals, pace and more
            <span className="mt-0.5 block text-xs font-normal" style={{ color: "var(--muted)" }}>
              {summaryLine(value)}
            </span>
          </span>
          <span aria-hidden="true" className="transition-transform group-open:rotate-180">⌄</span>
        </summary>
        <div className="mt-6 grid gap-x-10 gap-y-8 md:grid-cols-2">
      <Field
        label="Hotel category"
        hint={
          value.tripStyle === "luxury"
            ? "Set by your trip style — Luxury 5 is only offered on a luxury trip"
            : autoHotelStar
              ? "Set by your trip style — pick another if you prefer"
              : undefined
        }
      >
        <ChipGroup
          ariaLabel="Hotel category"
          // Luxury 5 Star is not merely un-suggested off a luxury trip, it is
          // not offered at all — it carries the higher agent markup and should
          // never be reachable from a budget or pilgrimage itinerary.
          options={HOTEL_STARS.filter((o) => isHotelStarAvailable(value.tripStyle, o.value))}
          value={value.hotelStar}
          onChange={(v) => {
            setAutoHotelStar(false);
            set("hotelStar", v);
          }}
        />
      </Field>

      <Field label="Hotel location">
        <ChipGroup
          ariaLabel="Hotel location"
          options={[
            { value: "Central" as const, label: "City centre" },
            { value: "Outskirts" as const, label: "Outskirts" },
          ]}
          value={value.hotelZone}
          onChange={(v) => set("hotelZone", v)}
        />
      </Field>

      <Field
        label="Tours and transfers"
        hint={
          value.transferBasis === "auto"
            ? "We choose: shared for 3-4 star couples and small families, private at 5 star, on honeymoon and for 5 or more"
            : value.transferBasis === "SIC"
              ? "Seat-in-coach: shared tours and transfers with hotel pickup, the best value"
              : "Private car and driver for every transfer and tour"
        }
      >
        <ChipGroup
          ariaLabel="Tours and transfers"
          options={[
            { value: "auto" as const, label: "Recommended" },
            { value: "SIC" as const, label: "Shared (SIC)" },
            { value: "PVT" as const, label: "Private" },
          ]}
          value={value.transferBasis}
          onChange={(v) => set("transferBasis", v)}
        />
      </Field>

      <Field label="Meals" hint="Breakfast is always included with the room">
        <ChipGroup
          ariaLabel="Meal plan"
          options={[
            { value: "breakfast" as const, label: "Breakfast only" },
            { value: "half-board" as const, label: "Half board" },
            { value: "full-board" as const, label: "Full board" },
          ]}
          value={value.mealPlan}
          onChange={(v) => set("mealPlan", v)}
        />
      </Field>

      <Field label="Trip style" hint="Preselected from who is travelling — change it if you like">
        <ChipGroup
          ariaLabel="Trip style"
          options={TRIP_STYLES}
          value={value.tripStyle}
          onChange={(v) => set("tripStyle", v)}
        />
      </Field>

      <Field
        label="Pace"
        hint={
          autoPace && value.tripStyle === "pilgrimage"
            ? "Suggested gentler pace for a pilgrimage trip — everyone gets at least 10 hours of rest a day"
            : "Everyone gets at least 10 hours of rest a day"
        }
      >
        <ChipGroup
          ariaLabel="Pace"
          options={[
            { value: "relaxed" as const, label: "Relaxed" },
            { value: "balanced" as const, label: "Balanced" },
            { value: "packed" as const, label: "Packed" },
          ]}
          value={value.pace}
          onChange={(v) => {
            setAutoPace(false);
            set("pace", v);
          }}
        />
      </Field>

      <Field
        label="Rooms"
        hint="Choose a triple, family room or suite if you like — we adapt it if the hotel can't offer it"
      >
        <div className="flex flex-wrap items-center gap-4">
          <ChipGroup
            ariaLabel="Room allocation"
            options={[
              { value: "auto", label: `Auto (${autoRooms})` },
              { value: "custom", label: "I'll choose" },
            ]}
            value={value.rooms === undefined ? "auto" : "custom"}
            onChange={(v) => set("rooms", v === "auto" ? undefined : Math.min(roomRange.max, Math.max(roomRange.min, autoRooms)))}
          />
          {value.rooms !== undefined && (
            <Stepper
              label="rooms"
              value={Math.min(roomRange.max, Math.max(roomRange.min, value.rooms))}
              min={roomRange.min}
              max={roomRange.max}
              onChange={(v) => set("rooms", v)}
            />
          )}
        </div>
      </Field>

      <Field
        label="Getting between destinations"
        hint={
          value.transportPreference === "cheapest"
            ? "Cheapest fare, even if the journey is long — expect overnight buses and slow trains"
            : value.transportPreference === "fastest"
              ? "Shortest journey, even if it costs more — expect flights on the longer hops"
              : "A sensible balance of fare and journey time"
        }
      >
        <ChipGroup
          ariaLabel="Transport preference"
          options={[
            { value: "cheapest" as const, label: "Cheapest" },
            { value: "balanced" as const, label: "Balanced" },
            { value: "fastest" as const, label: "Fastest" },
          ]}
          value={value.transportPreference}
          onChange={(v) => onChange({ ...value, transportPreference: v, legModes: {} })}
        />
      </Field>

      <Field label="Dietary preference">
        <ChipGroup
          ariaLabel="Dietary preference"
          options={[
            { value: "no-preference" as const, label: "No preference" },
            { value: "veg" as const, label: "Vegetarian" },
            { value: "non-veg" as const, label: "Non-vegetarian" },
            { value: "vegan" as const, label: "Vegan" },
            { value: "jain" as const, label: "Jain" },
            { value: "halal" as const, label: "Halal" },
          ]}
          value={value.food}
          onChange={(v) => set("food", v)}
        />
      </Field>

      <Field label="Flight preference">
        <ChipGroup
          ariaLabel="Carrier type"
          options={[
            { value: "LCC" as const, label: "Low-cost carrier" },
            { value: "FSC" as const, label: "Full-service carrier" },
          ]}
          value={value.carrier}
          onChange={(v) => set("carrier", v)}
        />
      </Field>

      <Field
        label="Cabin"
        hint={value.carrier === "LCC" ? "Low-cost carriers don't offer a business cabin" : undefined}
      >
        <ChipGroup
          ariaLabel="Cabin"
          options={cabinOptions}
          value={value.cabin}
          onChange={(v) => set("cabin", v)}
        />
      </Field>

      <Field label="Passport / nationality" hint="Determines visa requirement and fee">
        <select
          value={value.nationality}
          onChange={(e) => set("nationality", e.target.value)}
          className={fieldClass}
          style={selectStyle}
          aria-label="Nationality"
        >
          {NATIONALITIES.map((n) => (
            <option key={n.value} value={n.value}>
              {n.label}
            </option>
          ))}
        </select>
      </Field>

      <Field label="Visa and insurance">
        <div className="flex flex-col gap-2 text-sm">
          {(
            [
              ["includeVisa", "Visa support"],
              ["includeInsurance", "Travel insurance"],
            ] as const
          )
            // No visa inside your own country: drop the option entirely.
            .filter(([key]) => key !== "includeVisa" || !isDomesticTrip(core, value.placeIds, value.nationality))
            .map(([key, label]) => (
            <label key={key} className="flex min-h-11 cursor-pointer items-center gap-3 font-medium">
              <input
                type="checkbox"
                className="h-5 w-5 shrink-0 accent-[var(--accent)]"
                checked={value[key]}
                onChange={(e) => set(key, e.target.checked)}
              />
              {label}
            </label>
          ))}
          <p className="mt-1 text-xs" style={{ color: "var(--muted)" }}>
            Airport transfers, tours and the drives between stops are part of the land package and
            always included. Insurance is priced from a typical daily rate; untick it and the quote
            shows it as excluded.
          </p>
        </div>
      </Field>
        </div>
      </details>
    </div>
  );
}

export type Tier = "value" | "comfort" | "premium" | "luxury";

/**
 * The four ways DMCs package the same itinerary. Each sets the handful of fields that decide the price
 * tier; everything else stays as the traveller left it.
 */
export const TIERS: { value: Tier; label: string; stars: string; blurb: string; patch: (r: QuoteRequest) => Partial<QuoteRequest> }[] = [
  {
    value: "value", label: "Value", stars: "★★★", blurb: "3★ hotels, shared tours and transfers, breakfast",
    patch: (r) => ({ hotelStar: "3 Star", hotelZone: "Central", transferBasis: "SIC", mealPlan: "breakfast", tripStyle: r.tripStyle === "luxury" ? STYLE_FOR_TRAVELLER[r.travellerType] : r.tripStyle }),
  },
  {
    value: "comfort", label: "Comfort", stars: "★★★★", blurb: "4★ hotels in the centre, recommended tours, breakfast",
    patch: (r) => ({ hotelStar: "4 Star", hotelZone: "Central", transferBasis: "auto", mealPlan: "breakfast", tripStyle: r.tripStyle === "luxury" ? STYLE_FOR_TRAVELLER[r.travellerType] : r.tripStyle }),
  },
  {
    value: "premium", label: "Premium", stars: "★★★★★", blurb: "5★ hotels, private car and tours, breakfast",
    patch: (r) => ({ hotelStar: "5 Star", hotelZone: "Central", transferBasis: "PVT", mealPlan: "breakfast", tripStyle: r.tripStyle === "luxury" ? STYLE_FOR_TRAVELLER[r.travellerType] : r.tripStyle }),
  },
  {
    value: "luxury", label: "Luxury", stars: "★★★★★+", blurb: "Luxury 5★ resorts, private throughout, half board",
    patch: () => ({ hotelStar: "Luxury 5 Star", hotelZone: "Central", transferBasis: "PVT", mealPlan: "half-board", tripStyle: "luxury" }),
  },
];

export function tierOf(r: QuoteRequest): Tier | "custom" {
  if (r.hotelStar === "Luxury 5 Star" && r.transferBasis === "PVT" && r.mealPlan === "half-board") return "luxury";
  if (r.hotelZone !== "Central" || r.mealPlan !== "breakfast") return "custom";
  if (r.hotelStar === "5 Star" && r.transferBasis === "PVT") return "premium";
  if (r.hotelStar === "4 Star" && r.transferBasis === "auto") return "comfort";
  if (r.hotelStar === "3 Star" && r.transferBasis === "SIC") return "value";
  return "custom";
}

/** One line under "Customise your package" so the defaults are visible without opening it. */
function summaryLine(r: QuoteRequest): string {
  const basis = r.transferBasis === "auto" ? "recommended tours" : r.transferBasis === "SIC" ? "shared tours" : "private tours";
  const meals = r.mealPlan === "breakfast" ? "breakfast" : r.mealPlan === "half-board" ? "half board" : "full board";
  const zone = r.hotelZone === "Central" ? "city centre" : "outskirts";
  return `${r.hotelStar.replace("Luxury 5 Star", "Luxury 5★").replace(" Star", "★")} ${zone} · ${basis} · ${meals} · ${r.pace} pace · ${r.tripStyle} style`;
}
