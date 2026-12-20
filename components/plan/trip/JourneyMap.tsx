"use client";

/**
 * The trip as a journey across the map: the flight out from home, each leg between stops drawn the way it is
 * travelled (an arc for a flight, a gentler line on the ground), and a little plane, car, train or boat that
 * travels the route in order, pausing at every stop. A caption says where it is and how it is getting there.
 *
 * It re-draws on every change to the route or a leg's mode, so reordering the stops or switching a leg from car
 * to train is something the traveller sees happen. With reduced motion it is a still map with an icon on each leg.
 *
 * Drawn on the same Robinson world outline as the destination picker (public/maps/world.json, 960x500, scale and
 * translate as fitted by scripts/build-maps/world.ts), zoomed to the stops.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { geoRobinson } from "d3-geo-projection";
import type { CoreBundle } from "@retro/core/atlas/schema";
import type { Quotation, QuoteRequest } from "@retro/core/atlas/engine/types";
import { formatDuration } from "@retro/core/atlas/engine/text";
import { loadCore } from "@/lib/atlas/client";

// Replaced by the fit published in world.json as soon as it loads: a copied constant had drifted from the
// outline (pins sat off the land), so the outline's own projection is the only one used to place a stop.
let projection = geoRobinson().scale(172.82786420761707).translate([436.51172876887335, 290.2927522446786]);
const project = (lon: number, lat: number): [number, number] => (projection([lon, lat]) as [number, number]) ?? [0, 0];

let worldPromise: Promise<string | null> | null = null;
function loadLand(): Promise<string | null> {
  worldPromise ??= fetch("/maps/world.json")
    .then((r) => r.json())
    .then((w: { land: string; projection?: { scale: number; translate: [number, number] } }) => {
      if (w.projection) projection = geoRobinson().scale(w.projection.scale).translate(w.projection.translate);
      return w.land;
    })
    .catch(() => null);
  return worldPromise;
}

type Kind = "flight" | "car" | "train" | "bus" | "boat";
const kindOf = (mode: string | undefined): Kind =>
  !mode ? "car" : /flight|air/.test(mode) ? "flight" : /train|rail/.test(mode) ? "train" : /bus|coach/.test(mode) ? "bus" : /ferry|boat|ship|cruise|speed/.test(mode) ? "boat" : "car";
const KIND_LABEL: Record<Kind, string> = { flight: "by air", car: "by road", train: "by train", bus: "by coach", boat: "by boat" };

type Leg = { from: [number, number]; to: [number, number]; kind: Kind; caption: string; arc: number; home?: boolean };

/** Point and heading on a quadratic curve bent sideways by `arc` (a share of its length). */
function curve(a: [number, number], b: [number, number], arc: number) {
  const mx = (a[0] + b[0]) / 2;
  const my = (a[1] + b[1]) / 2;
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const c: [number, number] = [mx - dy * arc, my + dx * arc];
  return {
    d: `M${a[0]},${a[1]} Q${c[0]},${c[1]} ${b[0]},${b[1]}`,
    at(t: number): { x: number; y: number; angle: number } {
      const x = (1 - t) ** 2 * a[0] + 2 * (1 - t) * t * c[0] + t ** 2 * b[0];
      const y = (1 - t) ** 2 * a[1] + 2 * (1 - t) * t * c[1] + t ** 2 * b[1];
      const tx = 2 * (1 - t) * (c[0] - a[0]) + 2 * t * (b[0] - c[0]);
      const ty = 2 * (1 - t) * (c[1] - a[1]) + 2 * t * (b[1] - c[1]);
      return { x, y, angle: (Math.atan2(ty, tx) * 180) / Math.PI };
    },
  };
}

export function JourneyMap({ quote, request }: { quote: Quotation; request: QuoteRequest }) {
  const [core, setCore] = useState<CoreBundle | null>(null);
  const [land, setLand] = useState<string | null>(null);
  useEffect(() => {
    loadCore().then(setCore).catch(() => undefined);
    loadLand().then(setLand);
  }, []);

  const scene = useMemo(() => {
    if (!core) return null;
    const placeById = new Map(core.places.map((p) => [p.id, p]));
    const stops = quote.stays
      .map((s) => {
        const p = placeById.get(s.placeId);
        return p && p.lat != null && p.lon != null ? { id: s.placeId, name: s.placeName, nights: s.nights, xy: project(p.lon, p.lat) } : null;
      })
      .filter((s): s is NonNullable<typeof s> => Boolean(s));
    if (!stops.length) return null;

    const homeCity = quote.gateways ? core.departureCities?.find((c) => c.code === (quote.gateways?.home.code ?? request.departureCity)) : undefined;
    const home = homeCity && homeCity.lat != null && homeCity.lon != null ? { name: homeCity.label, xy: project(homeCity.lon, homeCity.lat) } : null;

    // How each stop is reached: the mode on its arrival day.
    const arrivals = quote.days.filter((d) => d.isTransferDay && d.transfer);
    const legs: Leg[] = [];
    if (home) legs.push({ from: home.xy, to: stops[0].xy, kind: "flight", arc: 0.22, home: true, caption: `Fly from ${home.name} to ${stops[0].name}` });
    for (let i = 1; i < stops.length; i++) {
      const t = arrivals[i - 1]?.transfer;
      const kind = kindOf(t?.mode);
      legs.push({
        from: stops[i - 1].xy,
        to: stops[i].xy,
        kind,
        arc: kind === "flight" ? 0.25 : 0.08,
        caption: `${stops[i - 1].name} to ${stops[i].name} ${KIND_LABEL[kind]}${t?.durationMinutes ? `, about ${formatDuration(t.durationMinutes)}` : ""}`,
      });
    }
    if (home) legs.push({ from: stops[stops.length - 1].xy, to: home.xy, kind: "flight", arc: 0.22, home: true, caption: `Fly home to ${home.name}` });

    // Day trips the traveller added: a day out from a stop and back, not a stop of their own.
    const dayTrips: { name: string; host: [number, number]; at: [number, number] }[] = [];
    for (const day of quote.days) {
      for (const a of day.activities) {
        const trip = a.dayTrip;
        const hostStop = stops.find((st) => st.id === day.placeId);
        const p = trip ? placeById.get(trip.placeId) : undefined;
        if (!trip || !hostStop || !p || p.lat == null || p.lon == null || dayTrips.some((d) => d.name === trip.placeName)) continue;
        dayTrips.push({ name: trip.placeName, host: hostStop.xy, at: project(p.lon, p.lat) });
      }
    }

    // Frame the stops; bring home into the frame only when it is near enough not to shrink them to a dot.
    const xs = [...stops.map((s) => s.xy[0]), ...dayTrips.map((d) => d.at[0])];
    const ys = [...stops.map((s) => s.xy[1]), ...dayTrips.map((d) => d.at[1])];
    let [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    if (home) {
      const span = Math.max(x1 - x0, y1 - y0, 12);
      const near = home.xy[0] > x0 - span * 2.2 && home.xy[0] < x1 + span * 2.2 && home.xy[1] > y0 - span * 2.2 && home.xy[1] < y1 + span * 2.2;
      if (near) [x0, x1, y0, y1] = [Math.min(x0, home.xy[0]), Math.max(x1, home.xy[0]), Math.min(y0, home.xy[1]), Math.max(y1, home.xy[1])];
    }
    const aspect = 16 / 10;
    // At least a few hundred kilometres either way, so one island stop still sits among its neighbours.
    let w = Math.max((x1 - x0) * 1.5, 34);
    let h = Math.max((y1 - y0) * 1.6, 21);
    if (w / h > aspect) h = w / aspect;
    else w = h * aspect;
    const view = { x: (x0 + x1) / 2 - w / 2, y: (y0 + y1) / 2 - h / 2, w, h };

    // A home outside the frame becomes an arrow at its edge, pointing the way home.
    const clampToFrame = (p: [number, number]): [number, number] => {
      const cx = view.x + w / 2;
      const cy = view.y + h / 2;
      const dx = p[0] - cx;
      const dy = p[1] - cy;
      const k = Math.min(1, (w / 2 - w * 0.06) / Math.abs(dx || 1e-6), (h / 2 - h * 0.08) / Math.abs(dy || 1e-6));
      return [cx + dx * k, cy + dy * k];
    };
    const homeShown = home ? clampToFrame(home.xy) : null;
    const offFrame = home && homeShown ? Math.hypot(home.xy[0] - homeShown[0], home.xy[1] - homeShown[1]) > 0.5 : false;
    for (const l of legs) {
      if (!l.home || !homeShown) continue;
      if (l.from === home!.xy) l.from = homeShown;
      if (l.to === home!.xy) l.to = homeShown;
    }
    // Most day trips are shorter than a stop's pin is wide at this zoom (North Goa is 15 km from Panaji), so a true
    // position would hide the day trip under the stop. Each keeps its real direction but sits at least a readable
    // distance out, turned aside if another day trip from the same stop already points that way.
    const unit = w / 100;
    const placed: { host: [number, number]; angle: number }[] = [];
    const outings = dayTrips.map((d) => {
      const dx = d.at[0] - d.host[0];
      const dy = d.at[1] - d.host[1];
      let angle = Math.hypot(dx, dy) > 1e-6 ? Math.atan2(dy, dx) : -Math.PI / 4;
      for (let k = 0; k < 6 && placed.some((o) => o.host === d.host && Math.abs(Math.atan2(Math.sin(o.angle - angle), Math.cos(o.angle - angle))) < 0.6); k++) {
        angle += (k % 2 ? -1 : 1) * 0.6 * (k + 1);
      }
      placed.push({ host: d.host, angle });
      const r = Math.max(Math.hypot(dx, dy), unit * 10);
      return { name: d.name, host: d.host, angle, xy: [d.host[0] + Math.cos(angle) * r, d.host[1] + Math.sin(angle) * r] as [number, number] };
    });
    return { stops, home: home && homeShown ? { ...home, shown: homeShown, offFrame } : null, legs, view, outings };
    // land: the outline arriving swaps in its own projection, so the stops are placed again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [core, quote, request.departureCity, land]);

  // The traveller's position: which leg, how far along it. Moves continuously and loops, pausing at each stop.
  const [pos, setPos] = useState<{ leg: number; t: number }>({ leg: 0, t: 0 });
  const [reduce, setReduce] = useState(false);
  const [paused, setPaused] = useState(false);
  const signature = scene ? scene.legs.map((l) => `${l.from}-${l.to}-${l.kind}`).join("|") : "";
  const raf = useRef<number | null>(null);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setReduce(window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  }, []);
  useEffect(() => {
    if (!scene || !scene.legs.length || reduce || paused) return;
    const LEG_MS = 1900;
    const PAUSE_MS = 650;
    const per = LEG_MS + PAUSE_MS;
    const total = scene.legs.length * per + 900;
    const start = performance.now();
    const tick = (now: number) => {
      const e = (now - start) % total;
      const leg = Math.min(scene.legs.length - 1, Math.floor(e / per));
      const into = e - leg * per;
      const k = Math.min(1, into / LEG_MS);
      setPos({ leg, t: e >= scene.legs.length * per ? 1 : k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2 });
      raf.current = requestAnimationFrame(tick);
    };
    raf.current = requestAnimationFrame(tick);
    return () => {
      if (raf.current) cancelAnimationFrame(raf.current);
    };
    // signature stands for the scene's route.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature, reduce, paused]);

  if (!scene) {
    return <div className="aspect-[16/10] w-full animate-pulse rounded-2xl" style={{ background: "var(--sea)" }} aria-hidden="true" />;
  }

  const { view, legs, stops, home, outings } = scene;
  const u = view.w / 100; // one hundredth of the frame, so strokes and labels hold their size at any zoom
  const active = legs[pos.leg];
  const activeCurve = active ? curve(active.from, active.to, active.arc) : null;
  const vehicle = activeCurve?.at(pos.t);
  const summary =
    `${home ? `From ${home.name}: ` : ""}${stops.map((s) => `${s.name} (${s.nights} night${s.nights === 1 ? "" : "s"})`).join(", then ")}.` +
    (outings.length ? ` Day trip${outings.length > 1 ? "s" : ""} to ${outings.map((o) => o.name).join(" and ")}.` : "");

  return (
    <figure className="relative overflow-hidden rounded-2xl border" style={{ borderColor: "var(--line)", background: "var(--sea)" }} data-testid="journey-map">
      <svg viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`} className="block aspect-[16/10] w-full" role="img" aria-label={`Your route. ${summary}`}>
        <defs>
          <radialGradient id="jm-glow">
            <stop offset="0%" stopColor="var(--sun)" stopOpacity="0.55" />
            <stop offset="100%" stopColor="var(--sun)" stopOpacity="0" />
          </radialGradient>
        </defs>
        {land && <path d={land} fill="var(--land-dim)" stroke="#fff" strokeWidth={u * 0.18} />}
        {/* The world outline is simplified for size and drops small islands (Bali, the Maldives): a soft patch of
            land under each stop keeps an island stop from looking like open sea. */}
        {stops.map((s, i) => (
          <circle key={`land-${i}`} cx={s.xy[0]} cy={s.xy[1]} r={u * 3.6} fill="var(--land-dim)" opacity={0.95} />
        ))}

        {legs.map((l, i) => {
          const c = curve(l.from, l.to, l.arc);
          const done = reduce || i < pos.leg || (i === pos.leg && pos.t >= 1);
          return (
            <g key={i}>
              <path d={c.d} fill="none" stroke="var(--ink)" strokeOpacity={0.18} strokeWidth={u * 0.55} strokeDasharray={l.kind === "flight" ? `${u * 1.4} ${u * 1.1}` : undefined} strokeLinecap="round" />
              <path
                d={c.d}
                fill="none"
                stroke={l.home ? "var(--ink-2)" : "var(--accent)"}
                strokeWidth={u * 0.65}
                strokeLinecap="round"
                pathLength={1}
                strokeDasharray="1 1"
                strokeDashoffset={done ? 0 : i === pos.leg ? 1 - pos.t : 1}
              />
              {reduce && <VehicleIcon kind={l.kind} {...c.at(0.5)} size={u * 4.2} />}
            </g>
          );
        })}

        {/* Day trips: a thin dashed loop out from the stop and back, and a small pin, drawn under the stops. */}
        {outings.map((o) => {
          const out = curve(o.host, o.xy, 0.28);
          const back = curve(o.xy, o.host, 0.28);
          return (
            <g key={`trip-${o.name}`} data-testid="map-day-trip">
              <path d={`${out.d} ${back.d}`} fill="none" stroke="var(--accent)" strokeOpacity={0.85} strokeWidth={u * 0.4} strokeDasharray={`${u * 0.9} ${u * 0.8}`} strokeLinecap="round" />
              <circle cx={o.xy[0]} cy={o.xy[1]} r={u * 1.2} fill="var(--card)" stroke="var(--accent)" strokeWidth={u * 0.45} />
              {(() => {
                // The label goes on the far side of the pin, away from the stop and its own name.
                const cos = Math.cos(o.angle);
                const sin = Math.sin(o.angle);
                const anchor = cos > 0.35 ? "start" : cos < -0.35 ? "end" : "middle";
                const x = o.xy[0] + (anchor === "start" ? u * 2 : anchor === "end" ? -u * 2 : 0);
                const y = o.xy[1] + (sin < -0.35 ? -u * 2.2 : sin > 0.35 ? u * 3.8 : u * 0.8);
                return (
                  <text x={x} y={y} textAnchor={anchor} fontSize={u * 2.2} fontWeight={600} fill="var(--ink-2)" paintOrder="stroke" stroke="#fff" strokeWidth={u * 0.7}>
                    Day trip · {o.name}
                  </text>
                );
              })()}
            </g>
          );
        })}

        {home && (
          <g>
            <circle cx={home.shown[0]} cy={home.shown[1]} r={u * 1.3} fill="var(--card)" stroke="var(--ink)" strokeWidth={u * 0.45} />
            <text x={home.shown[0]} y={home.shown[1] + u * 4} textAnchor="middle" fontSize={u * 2.6} fontWeight={700} fill="var(--ink)" paintOrder="stroke" stroke="#fff" strokeWidth={u * 0.7}>
              {home.offFrame ? `To ${home.name}` : home.name}
            </text>
          </g>
        )}

        {stops.map((s, i) => {
          // Two stops close together (Bangkok and Pattaya) would print one name over the other: the later one
          // puts its name underneath instead.
          const crowded = stops.slice(0, i).some((o) => Math.hypot(o.xy[0] - s.xy[0], o.xy[1] - s.xy[1]) < u * 9);
          const labelY = crowded ? s.xy[1] + u * 6 : s.xy[1] - u * 3.2;
          const here = !reduce && active && !active.home && pos.t >= 1 && active.to === s.xy;
          const arrivedFirst = !reduce && active?.home && pos.leg === 0 && pos.t >= 1 && i === 0;
          return (
            <g key={`${s.id}-${i}`}>
              {(here || arrivedFirst) && <circle cx={s.xy[0]} cy={s.xy[1]} r={u * 6} fill="url(#jm-glow)" className="jm-pulse" />}
              <circle cx={s.xy[0]} cy={s.xy[1]} r={u * 2.1} fill="var(--sun)" stroke="var(--ink)" strokeWidth={u * 0.45} />
              <text x={s.xy[0]} y={s.xy[1] + u * 0.95} textAnchor="middle" fontSize={u * 2.3} fontWeight={800} fill="var(--on-sun)">
                {i + 1}
              </text>
              <text x={s.xy[0]} y={labelY} textAnchor="middle" fontSize={u * 2.9} fontWeight={700} fill="var(--ink)" paintOrder="stroke" stroke="#fff" strokeWidth={u * 0.8}>
                {s.name}
              </text>
            </g>
          );
        })}

        {!reduce && active && vehicle && <VehicleIcon kind={active.kind} {...vehicle} size={u * 5} />}
      </svg>

      <figcaption className="absolute inset-x-3 bottom-3 flex items-center justify-between gap-3">
        <span className="min-w-0 truncate rounded-full px-3 py-1.5 text-xs font-semibold shadow-[var(--shadow-sm)]" style={{ background: "var(--glass-strong)", color: "var(--ink)" }} aria-live="off">
          {reduce ? summary : active?.caption}
        </span>
        {!reduce && (
          <button
            type="button"
            onClick={() => setPaused((p) => !p)}
            className="shrink-0 rounded-full px-3 py-1.5 text-xs font-bold shadow-[var(--shadow-sm)]"
            style={{ background: "var(--glass-strong)", color: "var(--ink)" }}
            aria-label={paused ? "Play the journey" : "Pause the journey"}
          >
            {paused ? "▶ Play" : "❚❚ Pause"}
          </button>
        )}
      </figcaption>
    </figure>
  );
}

function VehicleIcon({ kind, x, y, angle, size }: { kind: Kind; x: number; y: number; angle: number; size: number }) {
  // Ground vehicles stay upright and only face left or right; a plane follows its heading.
  const flip = kind !== "flight" && Math.abs(angle) > 90;
  const rotate = kind === "flight" ? angle + 90 : 0;
  return (
    <g transform={`translate(${x},${y}) rotate(${rotate}) scale(${(size / 24) * (flip ? -1 : 1)},${size / 24}) translate(-12,-12)`} aria-hidden="true">
      <circle cx="12" cy="12" r="11.5" fill="var(--ink)" />
      <g fill="none" stroke="#fff" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
        {kind === "flight" && <path d="M12 4.5v15M12 9.5l-6 3.5M12 9.5l6 3.5M12 17l-2.5 1.8M12 17l2.5 1.8" />}
        {kind === "car" && (
          <>
            <path d="M5 14.5h14v-2.5l-2-3.5H8.5L6 12" />
            <circle cx="8.5" cy="15.5" r="1.4" fill="#fff" />
            <circle cx="15.5" cy="15.5" r="1.4" fill="#fff" />
          </>
        )}
        {kind === "bus" && (
          <>
            <rect x="5" y="7" width="14" height="9" rx="1.5" />
            <path d="M5 11h14" />
            <circle cx="8.5" cy="17" r="1.2" fill="#fff" />
            <circle cx="15.5" cy="17" r="1.2" fill="#fff" />
          </>
        )}
        {kind === "train" && (
          <>
            <rect x="7" y="5.5" width="10" height="11" rx="2.5" />
            <path d="M7 11h10M9 19l1.5-2.5M15 19l-1.5-2.5" />
          </>
        )}
        {kind === "boat" && <path d="M5 14h14l-2 3.5H7L5 14ZM12 6v8M12 6l4.5 6H12" />}
      </g>
    </g>
  );
}
