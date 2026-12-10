"use client";

/**
 * A small photo beside an outing that opens into a larger one on hover, keyboard focus or tap, with the
 * photographer's credit. Without a photo it shows a quiet placeholder so the rows still line up.
 */
import { useId, useState } from "react";
import type { TripPhoto } from "@/lib/atlas/trip-photos";

export function PhotoPeek({ photo, alt, size = 56 }: { photo: TripPhoto | null; alt: string; size?: number }) {
  const [open, setOpen] = useState(false);
  const [broken, setBroken] = useState(false);
  const id = useId();
  if (!photo || broken) {
    return (
      <span
        className="flex shrink-0 items-center justify-center rounded-xl"
        style={{ width: size, height: size, background: "var(--surface)", color: "var(--line-strong)" }}
        aria-hidden="true"
      >
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none">
          <path d="M3 18l5-6 4 4 3-3 6 5" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
          <circle cx="16" cy="8" r="2" stroke="currentColor" strokeWidth="1.8" />
        </svg>
      </span>
    );
  }
  return (
    <span
      className="relative shrink-0"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        aria-describedby={open ? id : undefined}
        aria-label={`Photo: ${alt}`}
        className="block overflow-hidden rounded-xl ring-offset-2 transition-transform duration-200 hover:scale-105 focus-visible:ring-2 focus-visible:ring-[var(--ink)]"
        style={{ width: size, height: size }}
      >
        {/* Wikimedia thumbnails: plain <img>, lazy, so nothing is fetched until the row is near the screen. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={photo.src} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setBroken(true)} className="h-full w-full object-cover" />
      </button>
      {open && (
        <span
          id={id}
          role="tooltip"
          className="peek-in pointer-events-none absolute left-0 top-full z-40 mt-2 block w-72 overflow-hidden rounded-2xl border bg-[var(--card)] shadow-[var(--shadow-lg)] sm:left-full sm:top-1/2 sm:ml-3 sm:mt-0 sm:-translate-y-1/2"
          style={{ borderColor: "var(--line)" }}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={photo.src} alt={alt} referrerPolicy="no-referrer" className="block aspect-[4/3] w-full object-cover" />
          <span className="block px-3 py-2">
            <span className="block text-sm font-semibold" style={{ color: "var(--ink)" }}>
              {photo.fallback ? alt : photo.title}
            </span>
            <span className="block text-[10px] leading-snug" style={{ color: "var(--muted)" }}>
              Photo: {photo.credit} · {photo.license} · {photo.source ?? "Wikimedia Commons"}
            </span>
          </span>
        </span>
      )}
    </span>
  );
}
