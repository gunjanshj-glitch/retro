"use client";

/**
 * Add any outing the catalogue does not have: a private guide, a cooking class, a temple the destination
 * file missed. It is planned on its stop (on the day chosen, or wherever it fits), priced per person at the
 * agency's own figure, and remembered for the next quote of this trip.
 */
import { useState } from "react";
import type { Quotation, QuoteRequest } from "@retro/core/atlas/engine/types";
import { formatInr } from "@retro/core/atlas/engine/text";
import { btnSmall, fieldClass, selectStyle } from "@/components/plan/theme";

type Props = {
  quote: Quotation;
  request: QuoteRequest;
  onChange: (next: (r: QuoteRequest) => QuoteRequest) => void;
  disabled?: boolean;
};

const newId = () => `o${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export function CustomOutingsEditor({ quote, request, onChange, disabled }: Props) {
  const stops = [...new Map(quote.stays.map((s) => [s.placeId, s.placeName])).entries()];
  const outings = request.customOutings ?? [];
  const [draft, setDraft] = useState({ placeId: stops[0]?.[0] ?? "", title: "", hours: 3, price: 0, day: 0 });
  const daysAt = (placeId: string) => quote.days.filter((d) => d.placeId === placeId).map((d) => d.dayNumber);
  const where = (placeId: string) => stops.find(([id]) => id === placeId)?.[1] ?? placeId;
  const plannedDay = (id: string) => quote.days.find((d) => d.activities.some((a) => a.clusterId === `custom:${id}`))?.dayNumber;

  const add = () => {
    if (!draft.title.trim() || !draft.placeId) return;
    onChange((r) => ({
      ...r,
      customOutings: [
        ...(r.customOutings ?? []),
        { id: newId(), placeId: draft.placeId, title: draft.title.trim(), hours: draft.hours, pricePerPersonInr: Math.max(0, draft.price), ...(draft.day ? { day: draft.day } : {}) },
      ],
    }));
    setDraft((d) => ({ ...d, title: "", price: 0, day: 0 }));
  };
  const remove = (id: string) => onChange((r) => ({ ...r, customOutings: (r.customOutings ?? []).filter((o) => o.id !== id) }));

  return (
    <div className="flex flex-col gap-3 rounded-xl border p-4" style={{ borderColor: "var(--line)" }}>
      <p className="text-sm font-bold" style={{ color: "var(--ink)" }}>Your own outings</p>
      {outings.length > 0 && (
        <ul className="flex flex-col gap-2 text-sm">
          {outings.map((o) => (
            <li key={o.id} className="flex flex-wrap items-center justify-between gap-2">
              <span>
                <span className="font-semibold">{o.title}</span>
                <span style={{ color: "var(--muted)" }}>
                  {" "}· {where(o.placeId)} · {o.hours}h · {formatInr(o.pricePerPersonInr)} per person ·{" "}
                  {plannedDay(o.id) ? `day ${plannedDay(o.id)}` : "no room yet: add a night or remove something on that stop"}
                </span>
              </span>
              <button type="button" disabled={disabled} onClick={() => remove(o.id)} className="min-h-9 px-1 text-xs font-semibold underline underline-offset-2">
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
      <fieldset disabled={disabled} className="grid gap-2 sm:grid-cols-[1fr_2fr_auto_auto_auto_auto] sm:items-end">
        <label className="flex flex-col gap-1 text-xs font-semibold">
          Stop
          <select className={fieldClass} style={selectStyle} value={draft.placeId} onChange={(e) => setDraft({ ...draft, placeId: e.target.value, day: 0 })}>
            {stops.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs font-semibold">
          What
          <input className={fieldClass} style={selectStyle} maxLength={120} placeholder="e.g. Thai cooking class with market visit" value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
        </label>
        <label className="flex flex-col gap-1 text-xs font-semibold">
          Hours
          <input type="number" min={0.5} max={12} step={0.5} className={`${fieldClass} w-20`} style={selectStyle} value={draft.hours} onChange={(e) => setDraft({ ...draft, hours: Number(e.target.value) || 1 })} />
        </label>
        <label className="flex flex-col gap-1 text-xs font-semibold">
          ₹ per person (your cost)
          <input type="number" min={0} step={50} className={`${fieldClass} w-28`} style={selectStyle} value={draft.price} onChange={(e) => setDraft({ ...draft, price: Number(e.target.value) || 0 })} />
        </label>
        <label className="flex flex-col gap-1 text-xs font-semibold">
          Day
          <select className={fieldClass} style={selectStyle} value={draft.day} onChange={(e) => setDraft({ ...draft, day: Number(e.target.value) })}>
            <option value={0}>Any</option>
            {daysAt(draft.placeId).map((d) => <option key={d} value={d}>Day {d}</option>)}
          </select>
        </label>
        <button type="button" className={btnSmall} onClick={add} disabled={!draft.title.trim()}>
          + Add outing
        </button>
      </fieldset>
    </div>
  );
}
