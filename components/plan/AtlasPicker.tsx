"use client";

/**
 * "I know where I want to go": one map of everywhere we plan trips to.
 *
 * - Every place we can quote is a dot at its real position, at every zoom. There is no region step and no
 *   "these places sit too close together" list: crowded dots are told apart by zooming in (a tap on a crowded
 *   spot zooms there) and the pointer always picks the nearest one.
 * - Countries we plan are tinted, the rest of the world stays plain land: a click on a tinted country frames it.
 * - Beside the map: the search, then (directly under it) what to pick next, the trip so far, and a list of
 *   whatever the map is showing, which follows every pan and zoom. The list is also the keyboard way in.
 * - Attractions are never dots: they are named on their place's card ("Day trips: Universal Studios") and the
 *   search finds the place through them.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import type { CoreBundle } from "@retro/core/atlas/schema";
import { evaluatePlaceSelectability } from "@retro/core/atlas/engine/bounds";
import { useZoomPan } from "@/lib/use-zoom-pan";
import { bestPackageFor, buildSearchIndex, companionsFor } from "@/lib/atlas/place-search";
import { atlasPoints, baseView, framing, homeBox, near, placeLabels, type AtlasPoint, type WorldCountries } from "@/lib/atlas/atlas-map";
import { PlaceSearch } from "./PlaceSearch";

type Props = {
  core: CoreBundle;
  selected: string[];
  /** Takes an updater too, so a quick burst of picks never computes from a stale selection. */
  onChange: (placeIds: string[] | ((current: string[]) => string[])) => void;
};

/** Deep enough to tell apart the islands of an atoll. */
const MAX_ZOOM = 40;
/** How close, in screen pixels, the pointer must be to a dot to pick it. */
const HIT_MOUSE = 14;
const HIT_TOUCH = 22;
/** Past this many dots in view the list shows countries instead of places. */
const LIST_PLACES_MAX = 40;

type Hover = { id: string; from: "map" | "list" };

let countriesPromise: Promise<WorldCountries | null> | null = null;
const loadCountries = () =>
  (countriesPromise ??= fetch("/maps/world-countries.json")
    .then((r) => (r.ok ? (r.json() as Promise<WorldCountries>) : null))
    .catch(() => null));

export function AtlasPicker({ core, selected, onChange }: Props) {
  const [world, setWorld] = useState<WorldCountries | null>(null);
  useEffect(() => {
    let live = true;
    loadCountries().then((w) => live && setWorld(w));
    return () => {
      live = false;
    };
  }, []);

  // --- the catalogue, projected ---------------------------------------------------------------------------
  const points = useMemo(() => (world ? atlasPoints(core, world.projection) : []), [core, world]);
  const byId = useMemo(() => new Map(points.map((p) => [p.id, p])), [points]);
  // A country node can stand for several real countries (Scandinavia): each of them is tinted, and a click on
  // any of them frames the node's places.
  const pointsByIso = useMemo(() => {
    const members = new Map(core.countries.map((c) => [c.id, [c.iso3, ...c.memberCountryIds].filter(Boolean) as string[]]));
    const m = new Map<string, AtlasPoint[]>();
    for (const p of points) for (const iso of members.get(p.countryId) ?? []) m.set(iso, [...(m.get(iso) ?? []), p]);
    return m;
  }, [points, core.countries]);
  const supportedIso = useMemo(() => new Set(pointsByIso.keys()), [pointsByIso]);

  const selectedSet = useMemo(() => new Set(selected), [selected]);
  const selectability = useMemo(() => evaluatePlaceSelectability(core, selected), [core, selected]);
  const isAllowed = useCallback((id: string) => selectability.get(id)?.allowed !== false, [selectability]);
  const searchIndex = useMemo(() => buildSearchIndex(core), [core]);
  const companions = useMemo(() => companionsFor(core, selected, isAllowed, 6), [core, selected, isAllowed]);
  const suggested = useMemo(() => new Map(companions.map((c) => [c.placeId, c])), [companions]);
  const packageRoute = useMemo(() => bestPackageFor(core, selected, isAllowed), [core, selected, isAllowed]);

  // --- frame and zoom -----------------------------------------------------------------------------------
  const frame = useRef<HTMLDivElement>(null);
  const [frameSize, setFrameSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    const measure = () => setFrameSize({ width: el.clientWidth, height: el.clientHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [world]);
  const aspect = frameSize.width && frameSize.height ? frameSize.width / frameSize.height : 16 / 10;
  const base = useMemo(
    () => baseView(points, world?.viewBox ?? [0, 0, 960, 500], aspect),
    [points, world, aspect],
  );
  const { svgRef, view, size, zoom, zoomIn, zoomOut, fitTo, toMap, panned, hint, handlers } = useZoomPan(base, "atlas", {
    maxZoom: MAX_ZOOM,
  });
  const scale = size.width && size.height ? Math.min(size.width / view.w, size.height / view.h) : 1;
  const offX = (size.width - view.w * scale) / 2;
  const offY = (size.height - view.h * scale) / 2;
  const toScreen = useCallback(
    (p: { x: number; y: number }): [number, number] => [(p.x - view.x) * scale + offX, (p.y - view.y) * scale + offY],
    [view.x, view.y, scale, offX, offY],
  );

  const fitPlaces = useCallback(
    (ids: string[]) => {
      const f = framing(ids.map((id) => byId.get(id)).filter((p): p is AtlasPoint => Boolean(p)));
      if (f) fitTo(f.box, f.padding);
    },
    [byId, fitTo],
  );
  const fitCountry = (iso3: string) => {
    const pts = pointsByIso.get(iso3) ?? [];
    const f = framing(pts, 12);
    if (f) fitTo(f.box, f.padding);
  };
  const fitRegion = (regionId: string) => {
    const f = framing(points.filter((p) => p.regionId === regionId), 40);
    if (f) fitTo(f.box, f.padding);
  };

  /** Everywhere we plan, filling the frame (on a phone: its height, panning sideways). */
  const goHome = useCallback(() => {
    const b = homeBox(points, aspect);
    if (b) fitTo(b, 0);
  }, [points, aspect, fitTo]);

  // A trip already under way opens framed on its places; a new one on everywhere we go.
  const framedOnce = useRef(false);
  useEffect(() => {
    if (framedOnce.current || !points.length || !size.width) return;
    framedOnce.current = true;
    if (selected.length) fitPlaces(selected);
    else goHome();
  }, [points.length, size.width, selected, fitPlaces, goHome]);

  // --- picking ----------------------------------------------------------------------------------------------
  const [hover, setHover] = useState<Hover | null>(null);
  const [hoverIso, setHoverIso] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const say = (text: string) => {
    setNotice(text);
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
    noticeTimer.current = setTimeout(() => setNotice(null), 3200);
  };
  useEffect(() => () => {
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
  }, []);

  const toggle = (id: string) => {
    if (selectedSet.has(id)) {
      onChange((cur) => cur.filter((x) => x !== id));
      return;
    }
    if (!isAllowed(id)) {
      say(selectability.get(id)?.reason ?? "That doesn't combine with the places you have picked.");
      return;
    }
    onChange((cur) => (cur.includes(id) ? cur : [...cur, id]));
  };

  /** From the search: add the place, then fly to it and what pairs with it. */
  const pickPlace = (id: string) => {
    if (!selectedSet.has(id) && !isAllowed(id)) return;
    if (!selectedSet.has(id)) onChange((cur) => (cur.includes(id) ? cur : [...cur, id]));
    fitPlaces([id, ...companionsFor(core, [id], () => true, 4).map((c) => c.placeId)]);
  };
  const pickCountry = (countryId: string) => fitPlaces(points.filter((p) => p.countryId === countryId).map((p) => p.id));
  const addMany = (ids: string[]) => {
    const fresh = ids.filter((id) => !selectedSet.has(id) && isAllowed(id));
    if (!fresh.length) return;
    onChange((cur) => [...cur, ...fresh.filter((id) => !cur.includes(id))]);
    fitPlaces([...selected, ...fresh]);
  };

  const pointerType = useRef<string>("mouse");
  const onPointerDown = (e: ReactPointerEvent<SVGSVGElement>) => {
    pointerType.current = e.pointerType;
    handlers.onPointerDown(e);
  };
  const onPointerMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    handlers.onPointerMove(e);
    if (e.pointerType === "touch" || e.buttons) return;
    const p = toMap(e.clientX, e.clientY);
    if (!p) return;
    const hit = near(points, p[0], p[1], HIT_MOUSE / scale)[0];
    setHover(hit ? { id: hit.id, from: "map" } : null);
    const iso = (e.target as Element).closest?.("[data-iso]")?.getAttribute("data-iso") ?? null;
    setHoverIso(iso && supportedIso.has(iso) ? iso : null);
  };
  const onClick = (e: React.MouseEvent<SVGSVGElement>) => {
    if (panned.current) return;
    const p = toMap(e.clientX, e.clientY);
    if (!p) return;
    const touch = pointerType.current === "touch";
    const hits = near(points, p[0], p[1], (touch ? HIT_TOUCH : HIT_MOUSE) / scale);
    // A finger covers several dots on a crowded spot: zoom in there rather than guess which one was meant.
    if (touch && hits.length > 1 && zoom < MAX_ZOOM * 0.9) {
      // Zoom about the crowded spot far enough to pull its dots apart.
      const f = framing(hits, Math.max(0.6, view.w / 2.5));
      if (f) fitTo(f.box, f.padding);
      return;
    }
    if (hits[0]) {
      toggle(hits[0].id);
      if (touch) setHover({ id: hits[0].id, from: "map" });
      return;
    }
    if (touch) setHover(null);
    const iso = (e.target as Element).closest?.("[data-iso]")?.getAttribute("data-iso");
    if (iso && supportedIso.has(iso)) fitCountry(iso);
  };

  // --- what is on screen ------------------------------------------------------------------------------------
  const visible = useMemo(() => {
    if (!size.width) return [];
    return points.filter((p) => p.x >= view.x && p.x <= view.x + view.w && p.y >= view.y && p.y <= view.y + view.h);
  }, [points, view.x, view.y, view.w, view.h, size.width]);

  const dotPx = (id: string) => (selectedSet.has(id) ? 10 : hover?.id === id ? 7 : 3.4 + Math.min(2.2, Math.log2(zoom) * 0.45));

  const labels = useMemo(() => {
    if (!size.width) return [];
    const rank = (p: AtlasPoint) =>
      (selectedSet.has(p.id) ? 1e6 : 0) +
      (hover?.id === p.id ? 2e6 : 0) +
      (suggested.has(p.id) ? 5e5 : 0) +
      p.packages.length * 100 +
      p.sights.length * 10;
    const candidates = [...visible]
      .sort((a, b) => rank(b) - rank(a))
      .map((p) => {
        const [sx, sy] = toScreen(p);
        return { id: p.id, text: p.name, sx, sy, dotPx: dotPx(p.id) };
      });
    // Keep names clear of the zoom buttons in the bottom-right corner.
    return placeLabels(candidates, size.width, size.height, 70, [{ x0: size.width - 64, y0: size.height - 160, x1: size.width, y1: size.height }]);
    // dotPx reads the same inputs listed here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, toScreen, size.width, size.height, selectedSet, hover, suggested, zoom]);

  const route = selected.map((id) => byId.get(id)).filter((p): p is AtlasPoint => Boolean(p));
  const hovered = hover ? byId.get(hover.id) : undefined;

  // Countries that hold a picked place stay warm, so the trip reads at a glance at world scale.
  const tripIso = useMemo(
    () => new Set([...pointsByIso].filter(([, pts]) => pts.some((p) => selectedSet.has(p.id))).map(([iso]) => iso)),
    [pointsByIso, selectedSet],
  );

  return (
    <div
      className="grid grid-cols-1 gap-4 lg:h-[clamp(560px,78vh,760px)] lg:grid-cols-[minmax(320px,380px)_1fr] lg:grid-rows-[auto_minmax(0,1fr)]"
      data-testid="atlas-picker"
    >
      {/* Search, and directly under it what to pick next and the trip so far. */}
      <div className="flex min-w-0 flex-col gap-3 lg:col-start-1 lg:row-start-1">
        <div className="relative z-30">
          <PlaceSearch
            index={searchIndex}
            selected={selectedSet}
            selectability={selectability}
            onPickPlace={pickPlace}
            onPickCountry={pickCountry}
          />
        </div>
        <NextPicks
          core={core}
          selected={selected}
          companions={companions}
          packageRoute={packageRoute}
          popular={searchIndex.popular.flatMap((h) => (h.kind === "place" && !selectedSet.has(h.placeId) && isAllowed(h.placeId) ? [h] : []))}
          regions={core.regions.filter((r) => points.some((p) => p.regionId === r.id))}
          onAdd={addMany}
          onShow={(id) => setHover(id ? { id, from: "list" } : null)}
          onRegion={fitRegion}
          onPopular={pickPlace}
        />
        {route.length > 0 && (
          <TripTray
            route={route}
            onRemove={(id) => onChange((cur) => cur.filter((x) => x !== id))}
            onShow={(id) => setHover(id ? { id, from: "list" } : null)}
            onFrame={() => fitPlaces(selected)}
          />
        )}
      </div>

      {/* The map. */}
      <div
        ref={frame}
        className="relative h-[min(68vh,520px)] min-h-[340px] overflow-hidden rounded-3xl border lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:h-auto"
        style={{ borderColor: "var(--line)", background: "var(--sea-2)" }}
        data-testid="map-frame"
      >
        {!world ? (
          <p className="absolute inset-0 flex items-center justify-center text-sm" style={{ color: "var(--muted)" }}>
            Loading map…
          </p>
        ) : (
          <>
            <svg
              ref={svgRef}
              viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`}
              className="absolute inset-0 h-full w-full select-none"
              style={{ touchAction: "pan-y", cursor: hover?.from === "map" ? "pointer" : zoom > 1.01 ? "grab" : "default" }}
              role="img"
              aria-label="Map of every place we plan trips to. Use the search or the list of places in view to pick with a keyboard."
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={handlers.onPointerUp}
              onPointerCancel={handlers.onPointerCancel}
              onPointerLeave={() => {
                setHover((h) => (h?.from === "map" ? null : h));
                setHoverIso(null);
              }}
              onDoubleClick={handlers.onDoubleClick}
              onClick={onClick}
            >
              {world.countries.map((c) => {
                const ours = supportedIso.has(c.iso3);
                const hot = ours && hoverIso === c.iso3;
                return (
                  <path
                    key={c.iso3 + c.name}
                    d={c.path}
                    data-iso={c.iso3}
                    fill={
                      !ours
                        ? "#e6ebef"
                        : hot
                          ? "color-mix(in srgb, var(--sun) 46%, var(--card))"
                          : tripIso.has(c.iso3)
                            ? "color-mix(in srgb, var(--sun) 34%, var(--card))"
                            : "color-mix(in srgb, var(--sun) 16%, var(--card))"
                    }
                    stroke={ours ? "color-mix(in srgb, var(--sun-deep) 45%, #fff)" : "#fff"}
                    strokeWidth={ours ? 1 : 0.7}
                    vectorEffect="non-scaling-stroke"
                    style={{ transition: "fill 0.15s ease" }}
                  />
                );
              })}
              {route.length > 1 && (
                <polyline
                  points={route.map((p) => `${p.x},${p.y}`).join(" ")}
                  fill="none"
                  stroke="var(--ink)"
                  strokeWidth={1.6}
                  strokeDasharray="5 5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  vectorEffect="non-scaling-stroke"
                  opacity={0.55}
                  pointerEvents="none"
                />
              )}
            </svg>

            {/* Dots and names, drawn in screen pixels so they stay the same size at every zoom. */}
            <svg className="pointer-events-none absolute inset-0 h-full w-full" aria-hidden="true">
              {visible.map((p) => {
                const [sx, sy] = toScreen(p);
                const on = selectedSet.has(p.id);
                const hot = hover?.id === p.id;
                const blocked = !on && !isAllowed(p.id);
                const pick = suggested.has(p.id);
                const r = dotPx(p.id);
                return (
                  <g key={p.id} transform={`translate(${sx},${sy})`}>
                    {pick && !on && <circle r={r + 7} className="pin-halo" fill="var(--sun)" />}
                    {hot && <circle r={r + 5} fill="none" stroke="var(--ink)" strokeWidth={1.5} opacity={0.5} />}
                    <circle
                      r={r}
                      fill={on ? "var(--sun)" : blocked ? "#c5ced6" : pick ? "var(--sun-deep)" : "var(--ink)"}
                      stroke={on ? "var(--ink)" : "#fff"}
                      strokeWidth={on ? 2 : 1.4}
                    />
                    {on && (
                      <text textAnchor="middle" dy="0.35em" fontSize={11} fontWeight={800} fill="var(--ink)">
                        {selected.indexOf(p.id) + 1}
                      </text>
                    )}
                  </g>
                );
              })}
              {labels.map((l) => {
                const on = selectedSet.has(l.id);
                const hot = hover?.id === l.id;
                return (
                  <text
                    key={l.id}
                    x={l.x}
                    y={l.y}
                    dy="0.35em"
                    textAnchor={l.anchor}
                    fontSize={on || hot ? 13 : 12}
                    fontWeight={on || hot ? 800 : 650}
                    fill={!on && !hot && !isAllowed(l.id) ? "#8a97a3" : "var(--ink)"}
                    stroke="rgba(255,255,255,0.92)"
                    strokeWidth={3.5}
                    paintOrder="stroke"
                    strokeLinejoin="round"
                  >
                    {l.text}
                  </text>
                );
              })}
            </svg>

            {hovered && (
              <PlaceCard
                point={hovered}
                at={toScreen(hovered)}
                frame={size}
                state={selectedSet.has(hovered.id) ? "on" : isAllowed(hovered.id) ? "free" : "blocked"}
                reason={selectability.get(hovered.id)?.reason ?? null}
                why={suggested.get(hovered.id)?.why ?? null}
              />
            )}
            {!hovered && hoverIso && (
              <div
                className="pointer-events-none absolute left-3 top-3 rounded-full px-3 py-1.5 text-xs font-bold shadow-[var(--shadow-lg)]"
                style={{ background: "var(--card)", color: "var(--ink)" }}
              >
                {pointsByIso.get(hoverIso)?.[0]?.countryName} · {pointsByIso.get(hoverIso)?.length} places · click to zoom in
              </div>
            )}

            {notice && (
              <div
                role="status"
                className="absolute inset-x-3 bottom-16 mx-auto max-w-md rounded-2xl px-4 py-3 text-sm font-semibold shadow-[var(--shadow-lg)]"
                style={{ background: "var(--ink)", color: "#fff" }}
              >
                {notice}
              </div>
            )}

            <div
              className="map-hint pointer-events-none absolute inset-x-0 top-1/2 mx-auto w-fit -translate-y-1/2 rounded-full px-4 py-2 text-sm font-bold"
              data-show={hint ? "true" : "false"}
              style={{ background: "rgba(11,34,56,0.82)", color: "#fff" }}
            >
              {hint === "touch" ? "Use two fingers to zoom" : "Hold Ctrl or ⌘ and scroll to zoom"}
            </div>

            <div className="absolute bottom-3 right-3 flex flex-col overflow-hidden rounded-2xl border shadow-[var(--shadow-lg)]" style={{ borderColor: "var(--line)", background: "var(--card)" }}>
              <MapButton label="Zoom in" onClick={zoomIn} disabled={zoom >= MAX_ZOOM - 0.01}>
                <path d="M12 6v12M6 12h12" />
              </MapButton>
              <MapButton label="Zoom out" onClick={zoomOut} disabled={zoom <= 1.01}>
                <path d="M6 12h12" />
              </MapButton>
              <MapButton label="Show everywhere we go" onClick={goHome}>
                <circle cx="12" cy="12" r="7.5" />
                <path d="M4.5 12h15M12 4.5c2.3 2.3 2.3 12.7 0 15M12 4.5c-2.3 2.3-2.3 12.7 0 15" />
              </MapButton>
            </div>
          </>
        )}
      </div>

      {/* Whatever the map is showing, as a list: follows every pan and zoom. */}
      <InView
        visible={visible}
        selected={selectedSet}
        isAllowed={isAllowed}
        reasonOf={(id) => selectability.get(id)?.reason ?? null}
        hoverId={hover?.id ?? null}
        onShow={(id) => setHover(id ? { id, from: "list" } : null)}
        onToggle={toggle}
        onCountry={(iso) => fitCountry(iso)}
      />
    </div>
  );
}

function MapButton({ label, onClick, disabled, children }: { label: string; onClick: () => void; disabled?: boolean; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      disabled={disabled}
      className="flex h-11 w-11 items-center justify-center border-b last:border-b-0 transition-colors hover:bg-[var(--surface)] disabled:opacity-35"
      style={{ borderColor: "var(--line)", color: "var(--ink)" }}
    >
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" aria-hidden="true">
        {children}
      </svg>
    </button>
  );
}

/** The card beside a hovered (or tapped) dot. */
function PlaceCard({
  point, at, frame, state, reason, why,
}: {
  point: AtlasPoint;
  at: [number, number];
  frame: { width: number; height: number };
  state: "on" | "free" | "blocked";
  reason: string | null;
  why: string | null;
}) {
  const W = 260;
  const left = at[0] + 16 + W > frame.width ? Math.max(8, at[0] - 16 - W) : at[0] + 16;
  const top = Math.min(Math.max(8, at[1] - 28), Math.max(8, frame.height - 170));
  return (
    <div
      className="pointer-events-none absolute z-20 rounded-2xl border p-3.5 shadow-[var(--shadow-lg)]"
      style={{ left, top, width: W, borderColor: "var(--line)", background: "var(--card)" }}
      data-testid="place-card"
    >
      <p className="font-display text-lg leading-tight" style={{ color: "var(--ink)" }}>
        {point.name}
      </p>
      <p className="text-xs" style={{ color: "var(--muted)" }}>
        {point.context === point.countryName ? point.countryName : `${point.context} · ${point.countryName}`}
      </p>
      {point.sights.length > 0 && (
        <p className="mt-2 text-xs leading-snug" style={{ color: "var(--ink-2)" }}>
          <span className="font-bold" style={{ color: "var(--ink)" }}>Day trips: </span>
          {point.sights.slice(0, 4).join(", ")}
          {point.sights.length > 4 ? ` and ${point.sights.length - 4} more` : ""}
        </p>
      )}
      {point.packages.length > 0 && (
        <p className="mt-1.5 text-xs" style={{ color: "var(--ink-2)" }}>
          In {point.packages.length === 1 ? `our ${point.packages[0]} package` : `${point.packages.length} of our packages`}
        </p>
      )}
      <p
        className="mt-2 text-xs font-bold"
        style={{ color: state === "on" ? "var(--success)" : state === "blocked" ? "var(--accent)" : "var(--ink)" }}
      >
        {state === "on" ? "In your trip · click to remove" : state === "blocked" ? reason ?? "Doesn't combine with your trip" : why ? `${why} · click to add` : "Click to add"}
      </p>
    </div>
  );
}

/** Directly under the search: where to start, or what goes with the trip so far. */
function NextPicks({
  core, selected, companions, packageRoute, popular, regions, onAdd, onShow, onRegion, onPopular,
}: {
  core: CoreBundle;
  selected: string[];
  companions: ReturnType<typeof companionsFor>;
  packageRoute: ReturnType<typeof bestPackageFor>;
  popular: { placeId: string; name: string; context: string }[];
  regions: CoreBundle["regions"];
  onAdd: (ids: string[]) => void;
  onShow: (id: string | null) => void;
  onRegion: (regionId: string) => void;
  onPopular: (id: string) => void;
}) {
  const box = "rounded-2xl border p-3.5";
  // One swipeable row on a phone, so the map stays near the top; wrapped beside the map on a laptop.
  const rowList = "-mx-3.5 mt-2 flex gap-1.5 overflow-x-auto px-3.5 pb-1 lg:mx-0 lg:flex-wrap lg:overflow-visible lg:px-0 lg:pb-0 [&>li]:shrink-0";
  const boxStyle = { borderColor: "var(--line)", background: "var(--card)" };
  if (!selected.length) {
    return (
      <section className={box} style={boxStyle} aria-label="Where to start" data-testid="map-suggestions">
        <p className="text-[11px] font-bold uppercase tracking-[0.14em]" style={{ color: "var(--muted)" }}>
          Popular in our packages
        </p>
        <ul className={rowList}>
          {popular.map((h) => (
            <li key={h.placeId}>
              <Chip onClick={() => onPopular(h.placeId)} onHover={(on) => onShow(on ? h.placeId : null)} label={`Add ${h.name}`}>
                {h.name}
              </Chip>
            </li>
          ))}
        </ul>
        <p className="mt-3 text-[11px] font-bold uppercase tracking-[0.14em]" style={{ color: "var(--muted)" }}>
          Or look around
        </p>
        <ul className={rowList}>
          {regions.map((r) => (
            <li key={r.id}>
              <Chip onClick={() => onRegion(r.id)} label={`Show ${r.name} on the map`} quiet>
                {r.name}
              </Chip>
            </li>
          ))}
        </ul>
      </section>
    );
  }
  const anchor = core.places.find((p) => p.id === selected[selected.length - 1])?.name ?? "your trip";
  if (!companions.length && !packageRoute) return <NextPicks {...{ core, companions, packageRoute, popular, regions, onAdd, onShow, onRegion, onPopular }} selected={[]} />;
  return (
    <section className={box} style={boxStyle} aria-label="Suggested places" data-testid="map-suggestions">
      <p className="text-sm font-bold" style={{ color: "var(--ink)" }}>
        Goes well with {anchor}
      </p>
      {packageRoute && (
        <button
          type="button"
          onClick={() => onAdd(packageRoute.placeIds)}
          className="mt-2 flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2.5 text-left text-xs font-bold transition-transform hover:-translate-y-px"
          style={{ background: "var(--ink)", color: "#fff" }}
        >
          <span>
            Follow our {packageRoute.name} route
            <span className="block font-medium opacity-75">{packageRoute.nights} nights in the package</span>
          </span>
          <span className="rounded-full px-2 py-0.5 text-[11px]" style={{ background: "var(--sun)", color: "var(--on-sun)" }}>
            +{packageRoute.placeIds.length}
          </span>
        </button>
      )}
      <ul className="-mx-3.5 mt-2 flex gap-2 overflow-x-auto px-3.5 pb-1 lg:mx-0 lg:flex-col lg:gap-0 lg:overflow-visible lg:px-0 lg:pb-0">
        {companions.map((c) => (
          <li key={c.placeId} className="shrink-0 max-lg:w-[68%] max-lg:rounded-xl max-lg:border" style={{ borderColor: "var(--line)" }}>
            <button
              type="button"
              onClick={() => onAdd([c.placeId])}
              onMouseEnter={() => onShow(c.placeId)}
              onMouseLeave={() => onShow(null)}
              onFocus={() => onShow(c.placeId)}
              onBlur={() => onShow(null)}
              className="flex min-h-11 w-full items-center gap-3 rounded-xl px-2 text-left transition-colors hover:bg-[var(--surface)]"
              aria-label={`Add ${c.name}, ${c.why}`}
            >
              <span
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-base font-bold"
                style={{ background: c.source === "package" ? "var(--sun)" : "var(--surface)", color: "var(--on-sun)" }}
                aria-hidden="true"
              >
                +
              </span>
              <span className="min-w-0">
                <span className="block truncate text-sm font-bold" style={{ color: "var(--ink)" }}>
                  {c.name}
                </span>
                <span className="block truncate text-xs" style={{ color: "var(--muted)" }}>
                  {c.why}
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Chip({
  children, onClick, onHover, label, quiet,
}: {
  children: React.ReactNode;
  onClick: () => void;
  onHover?: (on: boolean) => void;
  label: string;
  quiet?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      onMouseEnter={() => onHover?.(true)}
      onMouseLeave={() => onHover?.(false)}
      aria-label={label}
      className="inline-flex min-h-9 items-center rounded-full border-[1.5px] px-3 text-xs font-bold transition-[border-color,transform] hover:-translate-y-px hover:border-[var(--ink)]"
      style={{
        borderColor: quiet ? "var(--line)" : "color-mix(in srgb, var(--sun-deep) 55%, var(--line))",
        background: quiet ? "var(--card)" : "color-mix(in srgb, var(--sun) 14%, var(--card))",
        color: "var(--ink)",
      }}
    >
      {children}
    </button>
  );
}

function TripTray({
  route, onRemove, onShow, onFrame,
}: {
  route: AtlasPoint[];
  onRemove: (id: string) => void;
  onShow: (id: string | null) => void;
  onFrame: () => void;
}) {
  return (
    <section className="rounded-2xl border p-3.5" style={{ borderColor: "var(--line)", background: "var(--card)" }} aria-label="Your trip" data-testid="trip-tray">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-bold" style={{ color: "var(--ink)" }}>
          Your trip · {route.length} place{route.length === 1 ? "" : "s"}
        </p>
        <button type="button" onClick={onFrame} className="text-xs font-bold underline underline-offset-2" style={{ color: "var(--ink-2)" }}>
          Show on map
        </button>
      </div>
      <ol className="mt-2 flex flex-wrap gap-1.5">
        {route.map((p, i) => (
          <li key={p.id}>
            <span
              className="inline-flex min-h-9 items-center gap-1.5 rounded-full py-1 pl-1 pr-1 text-xs font-bold"
              style={{ background: "color-mix(in srgb, var(--sun) 26%, var(--card))", color: "var(--ink)" }}
              onMouseEnter={() => onShow(p.id)}
              onMouseLeave={() => onShow(null)}
            >
              <span className="flex h-6 w-6 items-center justify-center rounded-full text-[11px]" style={{ background: "var(--sun)" }}>
                {i + 1}
              </span>
              {p.name}
              <button
                type="button"
                onClick={() => onRemove(p.id)}
                aria-label={`Remove ${p.name}`}
                className="flex h-7 w-7 items-center justify-center rounded-full transition-colors hover:bg-[var(--card)]"
              >
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <path d="M6 6l12 12M18 6 6 18" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" />
                </svg>
              </button>
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** The places (or, zoomed out, the countries) the map is showing right now. */
function InView({
  visible, selected, isAllowed, reasonOf, hoverId, onShow, onToggle, onCountry,
}: {
  visible: AtlasPoint[];
  selected: Set<string>;
  isAllowed: (id: string) => boolean;
  reasonOf: (id: string) => string | null;
  hoverId: string | null;
  onShow: (id: string | null) => void;
  onToggle: (id: string) => void;
  onCountry: (iso3: string) => void;
}) {
  const byCountry = new Map<string, AtlasPoint[]>();
  for (const p of visible) byCountry.set(p.countryId, [...(byCountry.get(p.countryId) ?? []), p]);
  const groups = [...byCountry.values()].sort((a, b) => b.length - a.length || a[0].countryName.localeCompare(b[0].countryName));
  const asPlaces = visible.length <= LIST_PLACES_MAX;
  // Countries opened in the list stay open while the map moves, as long as they are still in view.
  const [open, setOpen] = useState<Set<string>>(new Set());

  const placeRows = (g: AtlasPoint[]) => (
    <ul>
      {[...g].sort((a, b) => a.name.localeCompare(b.name)).map((p) => {
        const on = selected.has(p.id);
        const blocked = !on && !isAllowed(p.id);
        return (
          <li key={p.id}>
            <button
              type="button"
              aria-pressed={on}
              aria-disabled={blocked || undefined}
              onClick={() => onToggle(p.id)}
              onMouseEnter={() => onShow(p.id)}
              onMouseLeave={() => onShow(null)}
              onFocus={() => onShow(p.id)}
              onBlur={() => onShow(null)}
              className={`flex min-h-11 w-full items-center gap-3 rounded-xl px-2 text-left transition-colors ${blocked ? "cursor-not-allowed opacity-55" : "hover:bg-[var(--surface)]"}`}
              style={{ background: hoverId === p.id ? "var(--surface)" : undefined }}
            >
              <span
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border-[1.5px]"
                style={{ borderColor: on ? "var(--ink)" : "var(--line-strong)", background: on ? "var(--sun)" : "var(--card)" }}
                aria-hidden="true"
              >
                {on && (
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none">
                    <path d="m5 12.5 4.5 4.5L19 7.5" stroke="var(--ink)" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                )}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-bold" style={{ color: "var(--ink)" }}>
                  {p.name}
                </span>
                <span className="block truncate text-xs" style={{ color: "var(--muted)" }}>
                  {blocked
                    ? reasonOf(p.id)
                    : p.sights.length
                      ? `Day trips: ${p.sights.slice(0, 3).join(", ")}`
                      : p.context !== p.countryName
                        ? p.context
                        : p.packages.length
                          ? `In ${p.packages.length} package${p.packages.length === 1 ? "" : "s"}`
                          : ""}
                </span>
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );

  return (
    <section
      className="flex min-h-0 flex-col rounded-2xl border lg:col-start-1 lg:row-start-2"
      style={{ borderColor: "var(--line)", background: "var(--card)" }}
      aria-label="Places on the map"
      data-testid="in-view"
    >
      <p className="border-b px-4 py-3 text-xs font-bold" style={{ borderColor: "var(--line)", color: "var(--ink-2)" }}>
        {visible.length === 0
          ? "Nothing we plan in this part of the map. Zoom out or search."
          : asPlaces
            ? `On the map: ${visible.length} place${visible.length === 1 ? "" : "s"}`
            : `On the map: ${visible.length} places in ${groups.length} countries. Pick a country or zoom in.`}
      </p>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-2 max-lg:max-h-[420px]">
        {asPlaces
          ? groups.map((g) => (
              <div key={g[0].countryId} className="mb-1">
                <p className="px-2 pb-1 pt-2 text-[11px] font-bold uppercase tracking-[0.12em]" style={{ color: "var(--muted)" }}>
                  {g[0].countryName}
                </p>
                {placeRows(g)}
              </div>
            ))
          : (
              <ul>
                {groups.map((g) => {
                  const id = g[0].countryId;
                  const isOpen = open.has(id);
                  return (
                    <li key={id}>
                      <button
                        type="button"
                        aria-expanded={isOpen}
                        onClick={() => {
                          setOpen((o) => {
                            const n = new Set(o);
                            if (n.has(id)) n.delete(id);
                            else n.add(id);
                            return n;
                          });
                          if (!isOpen && g[0].iso3) onCountry(g[0].iso3);
                        }}
                        className="flex min-h-11 w-full items-center justify-between gap-3 rounded-xl px-2 text-left transition-colors hover:bg-[var(--surface)]"
                      >
                        <span className="text-sm font-bold" style={{ color: "var(--ink)" }}>
                          {g[0].countryName}
                        </span>
                        <span className="flex items-center gap-1.5 text-xs font-bold" style={{ color: "var(--ink-2)" }}>
                          {g.length} place{g.length === 1 ? "" : "s"}
                          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden="true" style={{ transform: isOpen ? "rotate(180deg)" : undefined, transition: "transform 0.15s" }}>
                            <path d="m6 9 6 6 6-6" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
                          </svg>
                        </span>
                      </button>
                      {isOpen && <div className="pb-2 pl-2">{placeRows(g)}</div>}
                    </li>
                  );
                })}
              </ul>
            )}
      </div>
    </section>
  );
}
