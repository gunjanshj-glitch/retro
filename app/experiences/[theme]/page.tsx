import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { NavBar } from "@/components/ui/NavBar";
import { Footer } from "@/components/ui/Footer";
import { Button } from "@/components/ui/Button";
import { TripTile } from "@/components/home/TripTile";
import { loadTheme, loadThemes } from "@/lib/experiences";
import { whatsappLink } from "@retro/core/contact";

export function generateStaticParams() {
  return loadThemes().map((t) => ({ theme: t.slug }));
}

export async function generateMetadata({ params }: { params: Promise<{ theme: string }> }): Promise<Metadata> {
  const { theme } = await params;
  const t = loadTheme(theme);
  if (!t) return {};
  return { title: `${t.title} — Retro Holidays`, description: t.line, openGraph: t.cover ? { images: [t.cover] } : undefined };
}

export default async function ThemePage({ params }: { params: Promise<{ theme: string }> }) {
  const { theme } = await params;
  const t = loadTheme(theme);
  if (!t) notFound();
  const others = loadThemes().filter((o) => o.slug !== t.slug);

  return (
    <>
      <NavBar />
      <header className="relative h-[70svh] min-h-[480px] w-full overflow-hidden" style={{ background: "var(--bg)" }}>
        <div className="hero-bleed absolute inset-0" style={{ background: "var(--ink)" }}>
          {t.cover && (
            // eslint-disable-next-line @next/next/no-img-element -- static export, pre-sized webp
            <img src={t.cover} alt="" className="h-full w-full object-cover" />
          )}
          <div className="absolute inset-0" style={{ background: "linear-gradient(100deg, rgba(11,34,56,0.82) 0%, rgba(11,34,56,0.35) 55%, rgba(11,34,56,0.1) 100%)" }} aria-hidden="true" />
        </div>
        <div className="relative mx-auto flex h-full max-w-[1320px] flex-col justify-end px-5 pb-[12vh] md:px-12">
          <nav aria-label="Breadcrumb" className="mb-4 text-sm text-white/80">
            <Link href="/experiences" className="hover:underline">Experiences</Link> <span aria-hidden="true">/</span> {t.short}
          </nav>
          <p className="text-xs font-bold uppercase tracking-[0.18em]" style={{ color: "var(--sun)" }}>
            {t.feel}
          </p>
          <h1 className="mt-2 max-w-3xl font-display text-5xl leading-[1.02] text-white md:text-7xl">{t.title}</h1>
          <p className="mt-4 max-w-xl text-lg text-white/90">{t.line}</p>
          <div className="mt-6 flex flex-wrap gap-3">
            <Button href="/plan">
              Design my experience <span aria-hidden="true">→</span>
            </Button>
            <a
              href={whatsappLink(`Hi Retro Holidays, I'm interested in a ${t.short.toLowerCase()} trip.`)}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-2 rounded-full border px-5 py-3 font-semibold text-white transition-colors hover:bg-white/10"
              style={{ borderColor: "rgba(255,255,255,0.55)" }}
            >
              Ask on WhatsApp
            </a>
          </div>
        </div>
      </header>

      <main className="px-5 md:px-8">
        <div className="mx-auto max-w-[1320px]">
          <h2 className="font-display text-3xl md:text-5xl">{t.trips.length} trips to start from</h2>
          <p className="mt-2 max-w-xl" style={{ color: "var(--ink-2)" }}>
            Each one is a starting point. Open it to see the days, then change places, dates or hotels.
          </p>
          <ul className="mt-8 grid justify-items-stretch gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 [&_a]:w-full">
            {t.trips.map((trip) => (
              <li key={trip.id} className="flex">
                <TripTile trip={trip} />
              </li>
            ))}
          </ul>

          <h2 className="mt-20 font-display text-3xl md:text-4xl">More ways to travel</h2>
          <ul className="mt-6 flex flex-wrap gap-2">
            {others.map((o) => (
              <li key={o.slug}>
                <Link
                  href={`/experiences/${o.slug}`}
                  className="inline-block rounded-full border px-4 py-2 text-sm font-semibold transition-colors hover:bg-[var(--surface)]"
                  style={{ borderColor: "var(--line-strong)", color: "var(--ink)" }}
                >
                  {o.title}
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
