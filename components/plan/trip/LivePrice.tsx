"use client";

/**
 * A price that moves when the trip changes: it counts to the new figure rather than jumping, and briefly shows
 * by how much it went up or down, so every adjustment visibly lands on the total.
 */
import { useEffect, useRef, useState } from "react";
import { formatInr } from "@retro/core/atlas/engine/text";

export function LivePrice({ value, pending, className, style }: { value: number; pending?: boolean; className?: string; style?: React.CSSProperties }) {
  const [shown, setShown] = useState(value);
  const [delta, setDelta] = useState<{ amount: number; key: number } | null>(null);
  const prev = useRef(value);
  const frame = useRef<number | null>(null);

  useEffect(() => {
    if (pending) return;
    const from = prev.current;
    const to = value;
    prev.current = value;
    if (from === to) return;
    const reduce = typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    setDelta({ amount: to - from, key: Date.now() });
    const clear = window.setTimeout(() => setDelta(null), 2600);
    if (reduce) {
      setShown(to);
      return () => window.clearTimeout(clear);
    }
    const start = performance.now();
    const step = (t: number) => {
      const k = Math.min(1, (t - start) / 550);
      const eased = 1 - Math.pow(1 - k, 3);
      setShown(Math.round(from + (to - from) * eased));
      if (k < 1) frame.current = requestAnimationFrame(step);
    };
    frame.current = requestAnimationFrame(step);
    return () => {
      if (frame.current) cancelAnimationFrame(frame.current);
      window.clearTimeout(clear);
      setShown(to);
    };
  }, [value, pending]);

  return (
    <span className="relative inline-flex items-baseline gap-2">
      <span className={className} style={style} data-testid="live-price">
        {pending ? "…" : formatInr(shown)}
      </span>
      {delta && !pending && (
        <span
          key={delta.key}
          className="delta-pop absolute -top-5 right-0 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-bold tabular-nums"
          style={delta.amount > 0 ? { background: "var(--coral-soft)", color: "var(--accent)" } : { background: "var(--success-soft)", color: "var(--success)" }}
          aria-hidden="true"
        >
          {delta.amount > 0 ? "+" : "−"}
          {formatInr(Math.abs(delta.amount))}
        </span>
      )}
    </span>
  );
}
