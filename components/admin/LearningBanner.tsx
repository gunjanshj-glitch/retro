"use client";

/**
 * What earlier agency quotes changed on this one (learning.ts), with the two switches an admin needs: ignore
 * the learned trip plan, or price this quote without anything learned. Lines moved by learning carry their
 * own "learned" tag and "Use engine rate" in the cost panel.
 */
import type { Quotation, QuoteRequest } from "@retro/core/atlas/engine/types";

type Props = {
  quote: Quotation;
  request: QuoteRequest;
  onChange: (next: QuoteRequest | ((current: QuoteRequest) => QuoteRequest)) => void;
};

export function LearningBanner({ quote, request, onChange }: Props) {
  const on = request.useLearning !== false;
  const l = quote.learning;
  const ignoringPlan = (request.learningOptOutKeys ?? []).includes("structure");
  if (on && !l) return null;

  const parts: string[] = [];
  if (l?.rateLines) parts.push(`${l.rateLines} rate${l.rateLines === 1 ? "" : "s"} set as on earlier quotes`);
  if (l?.excludedLines) parts.push(`${l.excludedLines} charge${l.excludedLines === 1 ? "" : "s"} switched off as before`);
  if (l?.customLines) parts.push(`${l.customLines} charge${l.customLines === 1 ? "" : "s"} you usually add`);
  if (l && l.landFactor !== 1) parts.push(`land priced ${l.landFactor > 1 ? "+" : "−"}${Math.abs(Math.round((l.landFactor - 1) * 100))}% to match similar trips`);
  if (l?.structureFrom) parts.push(`route, nights and outings as planned on ${l.structureFrom.slice(0, 10)}`);

  return (
    <div className="flex flex-wrap items-start justify-between gap-3 rounded-xl border px-4 py-3 text-sm" style={{ borderColor: "var(--line)", background: "var(--surface)" }} data-testid="learning-banner">
      <div className="min-w-0">
        <p className="font-bold" style={{ color: "var(--ink)" }}>
          {on ? `Learned from ${l!.matched.records} earlier quote${l!.matched.records === 1 ? "" : "s"} (${l!.matched.sameTrip} for these exact stops)` : "Learning is off for this quote"}
        </p>
        <p className="mt-0.5" style={{ color: "var(--muted)" }}>
          {on
            ? parts.length ? `${parts.join(" · ")}. Flights and hotels are always today's prices. Anything you change here wins.` : "Nothing from them applies to this quote yet."
            : "Priced from the rate card only. Switch it back on to start from what you did on earlier quotes."}
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        {on && l?.structureFrom && !ignoringPlan && (
          <button type="button" className="min-h-9 rounded-full border px-3 text-xs font-semibold" style={{ borderColor: "var(--line-strong)" }}
            onClick={() => onChange((r) => ({ ...r, learningOptOutKeys: [...new Set([...(r.learningOptOutKeys ?? []), "structure"])], placeOrder: [], nightOverrides: {} }))}>
            Ignore the learned plan
          </button>
        )}
        <button type="button" className="min-h-9 rounded-full border px-3 text-xs font-semibold" style={{ borderColor: "var(--line-strong)" }}
          onClick={() => onChange((r) => ({ ...r, useLearning: !on }))}>
          {on ? "Price without learning" : "Use what we learned"}
        </button>
      </div>
    </div>
  );
}
