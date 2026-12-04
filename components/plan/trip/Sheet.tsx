"use client";

/**
 * The quotation's overlays. A drawer from the right on a laptop, a sheet from the bottom on a phone: the trip
 * stays visible behind it, and its header carries the live price, so a change made inside shows its effect
 * without closing anything. Escape, the close button or a click on the backdrop dismisses it, and focus goes
 * back to whatever opened it.
 */
import type React from "react";
import { useEffect, useId, useRef } from "react";

type Props = {
  title: string;
  subtitle?: string;
  /** Shown at the top right of the header: the live price. */
  aside?: React.ReactNode;
  /** "wide" for the day-by-day plan, which reads better with room for photos. */
  size?: "drawer" | "wide";
  onClose: () => void;
  children: React.ReactNode;
  testId?: string;
};

export function Sheet({ title, subtitle, aside, size = "drawer", onClose, children, testId }: Props) {
  const panel = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    panel.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close.current();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
      opener?.focus?.();
    };
  }, []);

  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-end sm:items-stretch" data-testid={testId}>
      <div className="sheet-scrim absolute inset-0" style={{ background: "var(--scrim, rgba(11,34,56,0.45))" }} onClick={onClose} aria-hidden="true" />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={`sheet-panel relative flex max-h-[92vh] w-full flex-col overflow-hidden rounded-t-3xl shadow-[var(--shadow-lg)] outline-none sm:max-h-none sm:rounded-none sm:rounded-l-3xl ${
          size === "wide" ? "sm:w-[min(920px,94vw)]" : "sm:w-[min(640px,94vw)]"
        }`}
        style={{ background: "var(--bg, var(--card))" }}
      >
        <header
          className="flex items-start justify-between gap-4 border-b px-5 py-4 sm:px-7 sm:py-5"
          style={{ borderColor: "var(--line)", background: "var(--card)" }}
        >
          <div className="min-w-0">
            <h2 id={titleId} className="font-display text-2xl leading-tight sm:text-3xl">
              {title}
            </h2>
            {subtitle && (
              <p className="mt-0.5 text-sm" style={{ color: "var(--muted)" }}>
                {subtitle}
              </p>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-3">
            {aside}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="flex h-11 w-11 items-center justify-center rounded-full border-[1.5px] transition-colors hover:border-[var(--ink)]"
              style={{ borderColor: "var(--line-strong)", background: "var(--card)", color: "var(--ink)" }}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path d="M6 6l12 12M18 6 6 18" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
              </svg>
            </button>
          </div>
        </header>
        <div className="flex-1 overflow-y-auto overscroll-contain px-5 py-5 sm:px-7 sm:py-6" data-sheet-body>{children}</div>
      </div>
    </div>
  );
}

/**
 * A small "i" that explains on hover or keyboard focus, so a paragraph of small print does not have to sit on
 * the page to be available.
 */
export function InfoTip({ label, children, align = "center" }: { label: string; children: React.ReactNode; align?: "center" | "right" }) {
  const id = useId();
  return (
    <span className="group relative inline-flex">
      <button
        type="button"
        aria-label={label}
        aria-describedby={id}
        className="flex h-7 w-7 items-center justify-center rounded-full border transition-colors hover:border-[var(--ink)] focus-visible:border-[var(--ink)]"
        style={{ borderColor: "var(--line-strong)", color: "var(--ink-2)", background: "var(--card)" }}
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="2" />
          <path d="M12 11v5" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
          <circle cx="12" cy="7.6" r="1.3" fill="currentColor" />
        </svg>
      </button>
      <span
        id={id}
        role="tooltip"
        className={`pointer-events-none invisible absolute top-[calc(100%+8px)] z-50 w-72 rounded-xl border px-3.5 py-2.5 text-left text-xs font-medium leading-relaxed opacity-0 shadow-[var(--shadow-lg)] transition-opacity group-focus-within:visible group-focus-within:opacity-100 group-hover:visible group-hover:opacity-100 ${
          align === "right" ? "right-0" : "left-1/2 -translate-x-1/2"
        }`}
        style={{ borderColor: "var(--line)", background: "var(--card)", color: "var(--ink)" }}
      >
        {children}
      </span>
    </span>
  );
}
