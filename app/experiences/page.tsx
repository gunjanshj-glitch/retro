import type { Metadata } from "next";
import Link from "next/link";
import { NavBar } from "@/components/ui/NavBar";
import { Footer } from "@/components/ui/Footer";
import { loadThemes } from "@/lib/experiences";

export const metadata: Metadata = {
  title: "Experiences — Retro Holidays",
  description: "Pilgrimages, mountains, beaches, honeymoons, adventure, family, heritage and wildlife trips, planned around how you want to feel.",
};

export default function ExperiencesPage() {
  const themes = loadThemes();
  return (
    <>
      <NavBar />
      <main className="px-5 pb-4 pt-[120px] md:px-8 md:pt-[140px]">
        <div className="mx-auto max-w-[1320px]">
          <p className="eyebrow">Experiences</p>
          <h1 className="mt-3 max-w-3xl font-display text-5xl leading-[1.02] md:text-7xl">Start with how you want to feel.</h1>
          <p className="mt-5 max-w-2xl text-lg" style={{ color: "var(--ink-2)" }}>
            Every trip below can be changed: places, days, hotels, pace. Pick the feeling, then make it yours.
          </p>
          <ul className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {themes.map((t) => (
              <li key={t.slug}>
                <Link
                  href={`/experiences/${t.slug}`}
                  className="group relative flex h-[360px] overflow-hidden rounded-3xl"
                  style={{ background: "var(--ink)" }}
                >
                  {t.cover && (
                    // eslint-disable-next-line @next/next/no-img-element -- static export, pre-sized webp
                    <img src={t.cover} alt="" loading="lazy" decoding="async" className="absolute inset-0 h-full w-full object-cover transition-transform duration-[900ms] group-hover:scale-[1.06]" />
                  )}
                  <span className="absolute inset-0" style={{ background: "linear-gradient(to top, rgba(11,34,56,0.88), rgba(11,34,56,0.1) 65%)" }} aria-hidden="true" />
                  <span className="relative mt-auto p-6 text-white">
                    <span className="text-[11px] font-bold uppercase tracking-[0.18em]" style={{ color: "var(--sun)" }}>
                      {t.feel}
                    </span>
                    <span className="mt-1 block font-display text-3xl leading-[1.03]">{t.title}</span>
                    <span className="mt-2 block text-sm text-white/85">{t.line}</span>
                    <span className="mt-3 block text-sm font-semibold">
                      {t.trips.length} trips <span aria-hidden="true">→</span>
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      </main>
      <Footer />
    </>
  );
}
