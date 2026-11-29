"use client";

/**
 * Everything the planner has learned from quotes the agency sent, newest first. One row per trip request,
 * at its last sent version. A lesson from a one-off deal (a friend's discount, a supplier's flash rate) can
 * be deleted so it stops shaping other quotes.
 */
import { useEffect, useState } from "react";
import type { LearningRecord } from "@retro/core/atlas/engine/learning";

type Lesson = { id: string; createdAt: string; requestId: string; createdBy: string | null; destinations: string; record: LearningRecord | null };

function describe(r: LearningRecord): string {
  const parts: string[] = [];
  if (r.lines.length) parts.push(`${r.lines.length} rate${r.lines.length === 1 ? "" : "s"} changed`);
  if (r.excludedKeys.length) parts.push(`${r.excludedKeys.length} charge${r.excludedKeys.length === 1 ? "" : "s"} removed`);
  if (r.customLines.length) parts.push(`${r.customLines.length} added`);
  if (Math.abs(r.landFactor - 1) >= 0.01) parts.push(`final price ${r.landFactor > 1 ? "+" : "−"}${Math.abs(Math.round((r.landFactor - 1) * 100))}% on land`);
  if (r.structure.customOutings.length) parts.push(`${r.structure.customOutings.length} own outing${r.structure.customOutings.length === 1 ? "" : "s"}`);
  return parts.length ? parts.join(" · ") : "Sent as priced (route and nights remembered)";
}

export function AdminLessons() {
  const [lessons, setLessons] = useState<Lesson[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/admin/learning", { credentials: "include" })
      .then(async (res) => {
        if (!res.ok) throw new Error(`The lessons could not be loaded (${res.status}).`);
        const body = (await res.json()) as { lessons: Lesson[] };
        if (!cancelled) setLessons(body.lessons);
      })
      .catch((e: Error) => !cancelled && setError(e.message));
    return () => {
      cancelled = true;
    };
  }, []);

  const remove = async (id: string) => {
    if (!window.confirm("Forget this lesson? Future quotes will no longer use what was changed on this trip.")) return;
    const res = await fetch(`/api/admin/learning/${encodeURIComponent(id)}`, { method: "DELETE", credentials: "include" });
    if (res.ok) setLessons((l) => (l ?? []).filter((x) => x.id !== id));
    else setError("That lesson could not be deleted. Try again.");
  };

  return (
    <section className="flex flex-col gap-4" aria-label="What the planner has learned">
      <p className="max-w-3xl text-sm" style={{ color: "var(--muted)" }}>
        Every quote you send teaches the planner: the rates you typed, the charges you removed or added, your final
        price and how you planned the trip. The next quote for the same or a similar trip starts from there. Flights
        and hotels are never learned, because their prices are live. Delete a lesson from a one-off deal so it does
        not shape other quotes.
      </p>
      {error && <p role="alert" style={{ color: "var(--danger)" }}>{error}</p>}
      {!lessons && !error && <p role="status" style={{ color: "var(--muted)" }}>Loading…</p>}
      {lessons && !lessons.length && <p style={{ color: "var(--muted)" }}>Nothing learned yet. Lessons appear when you send a final quote.</p>}
      <ul className="flex flex-col divide-y divide-[var(--line)] rounded-2xl border" style={{ borderColor: "var(--line)" }}>
        {(lessons ?? []).map((l) => (
          <li key={l.id} className="flex flex-wrap items-start justify-between gap-3 p-4">
            <div className="min-w-0">
              <p className="font-semibold" style={{ color: "var(--ink)" }}>{l.destinations}</p>
              <p className="text-xs" style={{ color: "var(--muted)" }}>
                {l.createdAt.slice(0, 10)} · {l.createdBy ?? "agency"}
                {l.record ? ` · ${l.record.nights} nights, ${l.record.pax} traveller${l.record.pax === 1 ? "" : "s"}, ${l.record.hotelStar}` : ""}
              </p>
              <p className="mt-1 text-sm" style={{ color: "var(--ink-2)" }}>{l.record ? describe(l.record) : "Unreadable record"}</p>
              {l.record?.lines.length ? (
                <ul className="mt-1 text-xs" style={{ color: "var(--muted)" }}>
                  {l.record.lines.slice(0, 6).map((x) => (
                    <li key={x.key}>
                      {x.key.split("|")[1]}: ₹{x.engineUnitInr.toLocaleString("en-IN")} → ₹{x.adminUnitInr.toLocaleString("en-IN")}
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
            <div className="flex gap-2">
              <a href={`/admin/request?id=${encodeURIComponent(l.requestId)}`} className="min-h-9 rounded-full border px-3 py-1.5 text-xs font-semibold" style={{ borderColor: "var(--line-strong)" }}>
                Open trip
              </a>
              <button type="button" onClick={() => remove(l.id)} className="min-h-9 rounded-full border px-3 text-xs font-semibold" style={{ borderColor: "var(--line-strong)", color: "var(--danger)" }}>
                Forget
              </button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
