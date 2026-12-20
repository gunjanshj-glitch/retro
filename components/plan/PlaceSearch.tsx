"use client";

/**
 * The search box over the map picker. Suggestions come only from the
 * catalogue, so what the traveller types is never itself a destination: they
 * pick a place (added to the trip, map flies there) or a country (map flies
 * there to show its places). Keyboard: arrows to move, Enter to pick, Escape
 * to close, "/" anywhere on the page to jump into the box.
 */
import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { PlaceSelectability } from "@retro/core/atlas/engine/bounds";
import { normalise, searchPlacesDetailed, type SearchHit, type SearchIndex } from "@/lib/atlas/place-search";

type Props = {
  index: SearchIndex;
  selected: Set<string>;
  selectability: Map<string, PlaceSelectability>;
  onPickPlace: (placeId: string) => void;
  onPickCountry: (countryId: string) => void;
};

export function PlaceSearch({ index, selected, selectability, onPickPlace, onPickCountry }: Props) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const listId = useId();

  const { hits, approximate } = useMemo(() => searchPlacesDetailed(index, query, 8), [index, query]);
  const blocked = (h: SearchHit) =>
    h.kind === "place" && !selected.has(h.placeId) && selectability.get(h.placeId)?.allowed === false;

  // "/" focuses the search from anywhere on the page, the way most map and search UIs do.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (e.key !== "/" || t?.closest("input, textarea, select, [contenteditable=true]")) return;
      e.preventDefault();
      input.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open]);

  const pick = (h: SearchHit | undefined) => {
    if (!h || blocked(h)) return;
    if (h.kind === "place") onPickPlace(h.placeId);
    else onPickCountry(h.countryId);
    setQuery("");
    setOpen(false);
    setActive(0);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      setOpen(true);
      if (!hits.length) return;
      const dir = e.key === "ArrowDown" ? 1 : -1;
      setActive((a) => (a + dir + hits.length) % hits.length);
    } else if (e.key === "Enter") {
      if (!open) return;
      e.preventDefault();
      pick(hits[active]);
    } else if (e.key === "Escape") {
      if (open) {
        e.preventDefault();
        setOpen(false);
      } else if (query) setQuery("");
    }
  };

  const showList = open && (hits.length > 0 || query.trim().length > 0);

  return (
    <div ref={root} className="relative w-full" data-testid="place-search">
      <div
        className="group flex h-14 items-center gap-3 rounded-full border-[1.5px] pl-5 pr-2 shadow-[var(--shadow-lg)] backdrop-blur-md transition-[border-color,box-shadow] focus-within:border-[var(--ink)] focus-within:ring-4 focus-within:ring-[color-mix(in_srgb,var(--sun)_35%,transparent)]"
        style={{ borderColor: "var(--line-strong)", background: "color-mix(in srgb, var(--card) 94%, transparent)" }}
      >
        <SearchIcon />
        <input
          ref={input}
          type="text"
          role="combobox"
          aria-expanded={showList}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={showList && hits[active] ? `${listId}-${active}` : undefined}
          aria-label="Search destinations"
          placeholder="Where to? Try Bali, Cairo or Switzerland"
          autoComplete="off"
          spellCheck={false}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={onKeyDown}
          className="h-full min-w-0 flex-1 bg-transparent text-base font-semibold outline-none focus:outline-none focus-visible:outline-none placeholder:font-medium placeholder:text-[var(--muted)]"
          // The global :focus-visible ring sits outside Tailwind's layers; the pill's own ring shows focus instead.
          style={{ color: "var(--ink)", outline: "none" }}
        />
        {query ? (
          <button
            type="button"
            aria-label="Clear search"
            onClick={() => {
              setQuery("");
              input.current?.focus();
            }}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition-colors hover:bg-[var(--surface)]"
            style={{ color: "var(--muted)" }}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M6 6l12 12M18 6 6 18" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
            </svg>
          </button>
        ) : (
          <kbd
            className="mr-2 hidden h-7 min-w-7 items-center justify-center rounded-md border px-1.5 text-xs font-bold sm:flex"
            style={{ borderColor: "var(--line-strong)", color: "var(--muted)", background: "var(--surface)" }}
            aria-hidden="true"
          >
            /
          </kbd>
        )}
      </div>

      {showList && (
        <div
          className="absolute inset-x-0 top-[calc(100%+8px)] z-40 overflow-hidden rounded-3xl border shadow-[var(--shadow-lg)]"
          style={{ borderColor: "var(--line)", background: "var(--card)" }}
        >
          {!query.trim() && (
            <p className="px-5 pb-1 pt-3.5 text-[11px] font-bold uppercase tracking-[0.14em]" style={{ color: "var(--muted)" }}>
              Popular in our packages
            </p>
          )}
          {query.trim() && approximate && hits.length > 0 && (
            <p className="px-5 pb-1 pt-3.5 text-[11px] font-bold uppercase tracking-[0.14em]" style={{ color: "var(--muted)" }} role="status">
              Did you mean
            </p>
          )}
          <ul id={listId} role="listbox" aria-label="Destinations" className="max-h-[min(420px,60vh)] overflow-y-auto p-2">
            {hits.map((h, i) => {
              const isOn = h.kind === "place" && selected.has(h.placeId);
              const isBlocked = blocked(h);
              const reason = h.kind === "place" ? selectability.get(h.placeId)?.reason : null;
              return (
                <li
                  key={h.kind === "place" ? `p:${h.placeId}` : `c:${h.countryId}`}
                  id={`${listId}-${i}`}
                  role="option"
                  aria-selected={i === active}
                  aria-disabled={isBlocked || undefined}
                  onPointerEnter={() => setActive(i)}
                  // pointerdown, not click: picking must win the race with the input's blur.
                  onPointerDown={(e) => {
                    e.preventDefault();
                    pick(h);
                  }}
                  className={`flex min-h-14 items-center gap-3 rounded-2xl px-3 py-2 ${isBlocked ? "cursor-not-allowed opacity-55" : "cursor-pointer"}`}
                  style={{ background: i === active && !isBlocked ? "color-mix(in srgb, var(--sun) 16%, var(--card))" : undefined }}
                >
                  <span
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
                    style={
                      isOn
                        ? { background: "var(--sun)", color: "var(--on-sun)" }
                        : h.kind === "country"
                          ? { background: "var(--sea-2, var(--surface))", color: "var(--ink)" }
                          : { background: "var(--coral-soft)", color: "var(--accent)" }
                    }
                    aria-hidden="true"
                  >
                    {isOn ? <CheckIcon /> : h.kind === "country" ? <GlobeIcon /> : <PinIcon />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[15px] font-bold" style={{ color: "var(--ink)" }}>
                      <Highlight text={h.name} query={query} />
                    </span>
                    <span className="block truncate text-xs" style={{ color: "var(--muted)" }}>
                      {isBlocked && reason ? reason : h.context}
                    </span>
                  </span>
                  {h.kind === "country" ? (
                    <span className="shrink-0 text-xs font-bold" style={{ color: "var(--ink-2)" }}>
                      {h.placeCount} place{h.placeCount === 1 ? "" : "s"} <span aria-hidden="true">→</span>
                    </span>
                  ) : isOn ? (
                    <span className="shrink-0 text-xs font-bold" style={{ color: "var(--success)" }}>
                      In your trip
                    </span>
                  ) : h.packages.length > 0 && !isBlocked ? (
                    <span
                      className="hidden shrink-0 rounded-full px-2.5 py-1 text-[11px] font-bold sm:inline"
                      style={{ background: "color-mix(in srgb, var(--sun) 28%, var(--card))", color: "var(--ink)" }}
                      title={h.packages.join(", ")}
                    >
                      In {h.packages.length === 1 ? h.packages[0] : `${h.packages.length} packages`}
                    </span>
                  ) : null}
                </li>
              );
            })}
          </ul>
          {hits.length === 0 && (
            <div className="px-5 pb-5 pt-1 text-sm" style={{ color: "var(--muted)" }} role="status">
              <p className="font-semibold" style={{ color: "var(--ink)" }}>
                We don&apos;t plan trips to &ldquo;{query.trim()}&rdquo; yet.
              </p>
              <p className="mt-0.5">Try a nearby city or the country name, or browse the regions on the map.</p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** The typed part of a name in bold, the rest regular — so the eye finds the match. */
function Highlight({ text, query }: { text: string; query: string }) {
  const q = normalise(query);
  if (!q) return <>{text}</>;
  // Match against the folded text but slice the original, so "ile" bolds the "Île" in "Île aux Cerfs".
  const folded = text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  const at = folded.indexOf(q);
  if (at < 0 || folded.length !== text.length) return <>{text}</>;
  return (
    <>
      <span className="font-medium">{text.slice(0, at)}</span>
      <span style={{ boxShadow: "inset 0 -0.45em 0 color-mix(in srgb, var(--sun) 55%, transparent)" }}>{text.slice(at, at + q.length)}</span>
      <span className="font-medium">{text.slice(at + q.length)}</span>
    </>
  );
}

function SearchIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true" className="shrink-0" style={{ color: "var(--ink)" }}>
      <circle cx="11" cy="11" r="6.5" stroke="currentColor" strokeWidth="2.2" />
      <path d="m16 16 4 4" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
    </svg>
  );
}

function PinIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M12 21s-6.5-6.19-6.5-11A6.5 6.5 0 0 1 18.5 10c0 4.81-6.5 11-6.5 11Z" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
      <circle cx="12" cy="10" r="2.3" fill="currentColor" />
    </svg>
  );
}

function GlobeIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="8.5" stroke="currentColor" strokeWidth="1.9" />
      <path d="M3.5 12h17M12 3.5c2.6 2.6 2.6 14.4 0 17M12 3.5c-2.6 2.6-2.6 14.4 0 17" stroke="currentColor" strokeWidth="1.6" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="m5 12.5 4.5 4.5L19 7.5" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
