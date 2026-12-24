"use client";

/**
 * The trip as an experience album: a cover, then one page per day with its photo (or a matching experience clip),
 * a headline written as the moment, and the outings with their own pictures. Swipe or use the arrows; it reads like
 * a photo book of the holiday the traveller is about to have.
 */
import { useMemo, useRef } from "react";
import type { Quotation } from "@retro/core/atlas/engine/types";
import { useTripPhotos, type TripPhoto } from "@/lib/atlas/trip-photos";
import { albumOf, pickVideo, type AlbumDay } from "@/lib/experience-album";

const WEEKDAY = new Intl.DateTimeFormat("en-IN", { weekday: "short", day: "numeric", month: "short" });
const dateLabel = (iso: string) => {
  const d = new Date(`${iso}T00:00:00`);
  return Number.isNaN(d.getTime()) ? "" : WEEKDAY.format(d);
};

export function ExperienceAlbum({ quote, title = "Your experience, day by day", id = "experience-album" }: { quote: Quotation; title?: string; id?: string }) {
  const days = useMemo(() => albumOf(quote.days), [quote.days]);
  const placeIds = useMemo(() => [...new Set(quote.days.map((d) => d.placeId))], [quote.days]);
  const photos = useTripPhotos(placeIds);
  const rail = useRef<HTMLOListElement>(null);
  const places = quote.stays.map((s) => s.placeName);
  const coverPhoto = photos.forPlace(quote.stays[0]?.placeId ?? "") ?? null;

  const step = (dir: 1 | -1) => {
    const el = rail.current;
    if (!el) return;
    const page = el.querySelector("li");
    el.scrollBy({ left: dir * ((page?.clientWidth ?? 380) + 16), behavior: "smooth" });
  };

  /** The day's picture: its first outing's own photo, else the place's. */
  const dayPhoto = (d: AlbumDay): TripPhoto | null => {
    for (const m of d.moments) {
      const p = photos.forCluster(m.clusterId);
      if (p && !p.fallback) return p;
    }
    return photos.forPlace(d.placeId);
  };

  return (
    <section id={id} className="scroll-mt-32" aria-labelledby={`${id}-h`} data-testid="experience-album">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="eyebrow">This is what you&rsquo;re buying</p>
          <h3 id={`${id}-h`} className="mt-2 font-display text-3xl md:text-[2.6rem] md:leading-[1.05]">
            {title}
          </h3>
          <p className="mt-2 max-w-2xl text-sm" style={{ color: "var(--ink-2)" }}>
            Not a list of hotels: the moments of your {days.length}-day trip, as they&rsquo;ll unfold.
          </p>
        </div>
        <div className="flex gap-2">
          <ArrowButton dir={-1} onClick={() => step(-1)} />
          <ArrowButton dir={1} onClick={() => step(1)} />
        </div>
      </div>

      <ol ref={rail} className="-mx-5 flex snap-x snap-mandatory gap-4 overflow-x-auto px-5 pb-4 md:mx-0 md:px-0" aria-label="Album pages">
        {/* Cover */}
        <li className="w-[300px] shrink-0 snap-start sm:w-[380px]">
          <article className="relative flex h-full min-h-[470px] flex-col justify-end overflow-hidden rounded-[28px] p-6 text-white" style={{ background: "var(--ink)" }}>
            {coverPhoto && (
              // eslint-disable-next-line @next/next/no-img-element -- remote/static thumbnails with their own credit line
              <img src={coverPhoto.src} alt="" className="absolute inset-0 h-full w-full object-cover opacity-70" />
            )}
            <span className="absolute inset-0" style={{ background: "linear-gradient(to top, rgba(11,34,56,0.92), rgba(11,34,56,0.2) 70%)" }} aria-hidden="true" />
            <div className="relative">
              <p className="text-[11px] font-bold uppercase tracking-[0.2em]" style={{ color: "var(--sun)" }}>
                Your album · {days.length} days
              </p>
              <p className="mt-2 font-display text-4xl leading-[1.02]">{places.slice(0, 3).join(", ")}{places.length > 3 ? " & more" : ""}</p>
              <p className="mt-3 text-sm text-white/85">
                {dateLabel(quote.days[0]?.date ?? "")} – {dateLabel(quote.days[quote.days.length - 1]?.date ?? "")}
              </p>
              <p className="mt-6 text-sm font-semibold text-white/90">Swipe through your days <span aria-hidden="true">→</span></p>
            </div>
            {coverPhoto && <Credit p={coverPhoto} light />}
          </article>
        </li>

        {days.map((d) => {
          const video = pickVideo(d);
          const photo = dayPhoto(d);
          // The headline already names a lone outing; list only the ones it doesn't.
          const listed = d.moments.filter((m) => m.title !== d.title);
          return (
            <li key={d.dayNumber} className="w-[300px] shrink-0 snap-start sm:w-[380px]">
              <article className="flex h-full min-h-[470px] flex-col overflow-hidden rounded-[28px] border" style={{ background: "var(--card)", borderColor: "var(--line)", boxShadow: "var(--shadow-sm)" }}>
                <div className="relative h-[230px] shrink-0 overflow-hidden" style={{ background: "var(--surface)" }}>
                  {video ? (
                    <video src={video.src} poster={video.poster} muted loop playsInline autoPlay preload="metadata" className="h-full w-full object-cover" aria-label={video.title} />
                  ) : photo ? (
                    // eslint-disable-next-line @next/next/no-img-element -- remote/static thumbnails with their own credit line
                    <img src={photo.src} alt={photo.title} loading="lazy" decoding="async" className="h-full w-full object-cover" />
                  ) : (
                    <div className="flex h-full items-center justify-center font-display text-3xl" style={{ color: "var(--ink-2)" }}>{d.placeName}</div>
                  )}
                  <span className="absolute left-4 top-4 flex flex-col rounded-2xl px-3 py-1.5 text-center leading-tight" style={{ background: "rgba(255,255,255,0.95)", color: "var(--ink)" }}>
                    <span className="text-[10px] font-bold uppercase tracking-[0.14em]" style={{ color: "var(--accent)" }}>Day</span>
                    <span className="font-display text-2xl">{d.dayNumber}</span>
                  </span>
                  {!video && photo && <Credit p={photo} light />}
                </div>
                <div className="flex flex-1 flex-col gap-2 p-5">
                  <p className="text-[11px] font-bold uppercase tracking-[0.16em]" style={{ color: "var(--accent)" }}>
                    {d.kicker} · {d.placeName} · {dateLabel(d.date)}
                  </p>
                  <h4 className="font-display text-[1.7rem] leading-[1.08]" style={{ color: "var(--ink)" }}>{d.title}</h4>
                  <p className="text-sm leading-relaxed" style={{ color: "var(--ink-2)" }}>{d.line}</p>
                  {listed.length > 0 && (
                    <ul className="mt-2 flex flex-col gap-2.5">
                      {listed.slice(0, 3).map((m, i) => {
                        const p = photos.forCluster(m.clusterId);
                        return (
                          <li key={`${m.clusterId}-${i}`} className="flex items-center gap-3">
                            {p && !p.fallback ? (
                              // eslint-disable-next-line @next/next/no-img-element -- small thumbnail
                              <img src={p.src} alt="" loading="lazy" className="h-12 w-12 shrink-0 rounded-xl object-cover" />
                            ) : (
                              <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl text-lg" style={{ background: "var(--surface)", color: "var(--sun-deep)" }} aria-hidden="true">✦</span>
                            )}
                            <span className="min-w-0">
                              <span className="block truncate text-sm font-bold" style={{ color: "var(--ink)" }}>{m.title}</span>
                              {m.sub && <span className="line-clamp-1 text-xs" style={{ color: "var(--ink-2)" }}>{m.sub}</span>}
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              </article>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function Credit({ p, light = false }: { p: TripPhoto; light?: boolean }) {
  return (
    <span
      className="absolute bottom-1.5 right-2.5 max-w-[85%] truncate text-[9px]"
      style={{ color: light ? "rgba(255,255,255,0.8)" : "var(--muted)", textShadow: light ? "0 1px 4px rgba(0,0,0,0.6)" : undefined }}
    >
      Photo: {p.credit} · {p.license}
    </span>
  );
}

function ArrowButton({ dir, onClick }: { dir: 1 | -1; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={dir === 1 ? "Next day" : "Previous day"}
      className="flex h-11 w-11 items-center justify-center rounded-full border-[1.5px] text-lg font-semibold transition-colors hover:border-[var(--ink)]"
      style={{ borderColor: "var(--line-strong)", background: "var(--card)", color: "var(--ink)" }}
    >
      {dir === 1 ? "→" : "←"}
    </button>
  );
}
