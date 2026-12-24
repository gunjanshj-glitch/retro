import Link from "next/link";
import type { Theme } from "@/lib/experiences";

/**
 * "How do you want to feel?" — the theme grid. Two big tiles lead (pilgrimage and mountains), the other six follow
 * in two rows of three. Every tile opens /experiences/<theme>.
 */
export function ThemeTiles({ themes }: { themes: Theme[] }) {
  return (
    <section className="px-5 pt-20 md:px-8 md:pt-28" style={{ background: "var(--bg)" }} aria-labelledby="themes-h">
      <div className="mx-auto max-w-[1320px]">
        <div className="mb-10 flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="eyebrow">Choose your experience</p>
            <h2 id="themes-h" className="mt-3 max-w-2xl font-display text-4xl leading-[1.04] md:text-[3.4rem]">
              How do you want to feel?
            </h2>
          </div>
          <Link href="/experiences" className="text-sm font-bold underline-offset-4 hover:underline" style={{ color: "var(--ink)" }}>
            All experiences <span aria-hidden="true">→</span>
          </Link>
        </div>

        <ul className="grid grid-cols-1 gap-3 md:grid-cols-2 md:gap-4">
          {themes.slice(0, 2).map((t) => (
            <li key={t.slug} className="h-[300px] md:h-[440px]">
              <Tile t={t} big />
            </li>
          ))}
        </ul>
        <ul className="mt-3 grid grid-cols-2 gap-3 md:mt-4 md:grid-cols-3 md:gap-4">
          {themes.slice(2).map((t) => (
            <li key={t.slug} className="h-[200px] md:h-[240px]">
              <Tile t={t} />
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

function Tile({ t, big = false }: { t: Theme; big?: boolean }) {
  return (
    <Link href={`/experiences/${t.slug}`} className="group relative flex h-full w-full overflow-hidden rounded-3xl" style={{ background: "var(--ink)" }}>
      {t.cover && (
        // eslint-disable-next-line @next/next/no-img-element -- static export, pre-sized webp
        <img
          src={t.cover}
          alt=""
          loading="lazy"
          decoding="async"
          className="absolute inset-0 h-full w-full object-cover transition-transform duration-[900ms] group-hover:scale-[1.07]"
        />
      )}
      <span
        className="absolute inset-0"
        style={{ background: "linear-gradient(to top, rgba(11,34,56,0.85) 0%, rgba(11,34,56,0.25) 55%, rgba(11,34,56,0.05) 100%)" }}
        aria-hidden="true"
      />
      <span className="relative mt-auto flex w-full flex-col gap-1 p-5 text-white md:p-6">
        <span className="text-[11px] font-bold uppercase tracking-[0.18em]" style={{ color: "var(--sun)" }}>
          {t.feel}
        </span>
        <span className={`font-display leading-[1.02] ${big ? "text-3xl md:text-[2.6rem]" : "text-2xl md:text-[1.75rem]"}`}>{t.title}</span>
        {big && <span className="mt-1 max-w-md text-sm text-white/85 md:text-base">{t.line}</span>}
        <span className="mt-2 text-sm font-semibold text-white/90">
          {t.trips.length} trips <span aria-hidden="true" className="inline-block transition-transform group-hover:translate-x-1">→</span>
        </span>
      </span>
    </Link>
  );
}
