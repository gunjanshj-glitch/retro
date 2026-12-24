"use client";

import { useEffect, useRef, useState } from "react";
import type { TripCard } from "@/lib/experiences";
import { TripTile } from "./TripTile";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/**
 * "Where to go in <month>": the trips whose places score best that month (weather, crowds, price), worked out at
 * build time for all twelve months. The page opens on the visitor's current month, worked out in their browser,
 * so a static page never goes stale; the chips let them look ahead.
 */
export function MonthPicks({ months }: { months: TripCard[][] }) {
  // Server render and first paint use January so the markup matches; the effect moves to today's month.
  const [month, setMonth] = useState(0);
  const [ready, setReady] = useState(false);
  const rail = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one-time client-only correction (see AtlasScene)
    setMonth(new Date().getMonth());
    setReady(true);
  }, []);

  const pick = (m: number) => {
    setMonth(m);
    rail.current?.scrollTo({ left: 0, behavior: "smooth" });
  };
  const trips = months[month] ?? [];

  return (
    <section className="px-5 pt-20 md:px-8 md:pt-28" style={{ background: "var(--bg)" }} aria-labelledby="month-h">
      <div className="mx-auto max-w-[1320px]">
        <p className="eyebrow">Right on season</p>
        <h2 id="month-h" className="mt-3 font-display text-4xl leading-[1.04] md:text-[3.4rem]">
          Where to go in <span style={{ color: "var(--accent)", opacity: ready ? 1 : 0.0001 }}>{MONTHS[month]}</span>
        </h2>
        <p className="mt-3 max-w-xl text-base" style={{ color: "var(--ink-2)" }}>
          Picked from each place&rsquo;s weather, crowds and prices for the month. Tap a month to plan ahead.
        </p>

        <div className="-mx-5 mt-6 flex gap-2 overflow-x-auto px-5 pb-2 md:mx-0 md:flex-wrap md:px-0" role="tablist" aria-label="Month">
          {MONTHS.map((name, m) => (
            <button
              key={name}
              type="button"
              role="tab"
              aria-selected={m === month}
              onClick={() => pick(m)}
              className="shrink-0 rounded-full border px-4 py-2 text-sm font-semibold transition-colors"
              style={
                m === month
                  ? { background: "var(--ink)", color: "#fff", borderColor: "var(--ink)" }
                  : { background: "var(--card)", color: "var(--ink)", borderColor: "var(--line-strong)" }
              }
            >
              {name.slice(0, 3)}
            </button>
          ))}
        </div>

        <div ref={rail} className="-mx-5 mt-6 flex snap-x gap-4 overflow-x-auto px-5 pb-4 md:mx-0 md:px-0" role="tabpanel">
          {trips.map((t) => (
            <TripTile key={t.id} trip={t} />
          ))}
        </div>
      </div>
    </section>
  );
}
