import Link from "next/link";
import { Button } from "@/components/ui/Button";
import { whatsappLink } from "@retro/core/contact";
import type { Theme, TripCard } from "@/lib/experiences";
import { TripTile } from "./TripTile";

/* ------------------------------------------------------------------------------------------------------------- */
/* We sell experiences: real moments from our trips, each opening the trip it belongs to.                          */
/* ------------------------------------------------------------------------------------------------------------- */

const MOMENTS = [
  { img: "/packages/india/kashmir-delights/image-1.webp", line: "Drift across Dal Lake as the sun goes down", where: "Kashmir", href: "/destinations/india/packages/kashmir-delights" },
  { img: "/packages/india/kerala/image-1.webp", line: "Wake up on a houseboat in the backwaters", where: "Kerala", href: "/destinations/india/packages/kerala" },
  { img: "/packages/india/andaman-island/image-2.webp", line: "Swing out over turquoise water", where: "Andaman", href: "/destinations/india/packages/andaman-island" },
  { img: "/packages/india/kashmir-delights/image-2.webp", line: "Ride the gondola up into the snow", where: "Gulmarg", href: "/destinations/india/packages/kashmir-delights" },
  { img: "/packages/india/sikkim/image-2.webp", line: "Stand at the edge of a glacial lake", where: "Sikkim", href: "/destinations/india/packages/sikkim" },
];

export function ExperienceMoments() {
  const [lead, ...rest] = MOMENTS;
  return (
    <section className="px-5 pt-20 md:px-8 md:pt-28" style={{ background: "var(--bg)" }} aria-labelledby="moments-h">
      <div className="mx-auto max-w-[1320px]">
        <div className="grid gap-8 md:grid-cols-[1fr_1.35fr] md:items-end md:gap-14">
          <div>
            <p className="eyebrow">We don&rsquo;t sell packages</p>
            <h2 id="moments-h" className="mt-3 font-display text-4xl leading-[1.02] md:text-[3.6rem]">
              We craft the moments you&rsquo;ll tell stories about.
            </h2>
          </div>
          <p className="max-w-xl text-lg leading-relaxed" style={{ color: "var(--ink-2)" }}>
            Anyone can book a hotel. We plan the sunrise boat ride, the right window seat on the gondola, the quiet
            ghat before the crowds. Before you pay, you see your whole trip as a day-by-day album of what you&rsquo;ll
            actually experience.
          </p>
        </div>

        <div className="mt-10 grid gap-3 md:grid-cols-4 md:grid-rows-2 md:gap-4" style={{ minHeight: 0 }}>
          <Moment m={lead} className="h-[340px] md:col-span-2 md:row-span-2 md:h-[560px]" big />
          {rest.map((m) => (
            <Moment key={m.img} m={m} className="h-[220px] md:h-auto" />
          ))}
        </div>

        <div className="mt-8 flex flex-wrap items-center gap-3">
          <Button href="/plan">
            Design my experience <span aria-hidden="true">→</span>
          </Button>
          <span className="text-sm" style={{ color: "var(--ink-2)" }}>
            Free to plan. See your day-by-day album in minutes.
          </span>
        </div>
      </div>
    </section>
  );
}

function Moment({ m, className, big = false }: { m: (typeof MOMENTS)[number]; className: string; big?: boolean }) {
  return (
    <Link href={m.href} className={`group relative block overflow-hidden rounded-3xl ${className}`} style={{ background: "var(--ink)" }}>
      {/* eslint-disable-next-line @next/next/no-img-element -- static export, pre-sized webp */}
      <img src={m.img} alt="" loading="lazy" decoding="async" className="absolute inset-0 h-full w-full object-cover transition-transform duration-[1100ms] group-hover:scale-[1.06]" />
      <span className="absolute inset-0" style={{ background: "linear-gradient(to top, rgba(11,34,56,0.82), rgba(11,34,56,0) 60%)" }} aria-hidden="true" />
      <span className="absolute inset-x-0 bottom-0 p-5 text-white md:p-6">
        <span className="text-[11px] font-bold uppercase tracking-[0.18em]" style={{ color: "var(--sun)" }}>
          {m.where}
        </span>
        <span className={`mt-1 block font-display leading-[1.05] ${big ? "text-3xl md:text-[2.5rem]" : "text-xl md:text-2xl"}`}>{m.line}</span>
      </span>
    </Link>
  );
}

/* ------------------------------------------------------------------------------------------------------------- */
/* Pilgrimage spotlight: its own dark band, because it is a big share of what Eastern India travels for.           */
/* ------------------------------------------------------------------------------------------------------------- */

export function PilgrimageSpotlight({ theme }: { theme: Theme }) {
  return (
    <section className="relative mt-20 overflow-hidden md:mt-28" style={{ background: "#0b1a2b" }} aria-labelledby="pilgrim-h">
      {/* eslint-disable-next-line @next/next/no-img-element -- static export, pre-sized webp */}
      <img src="/packages/india/uttarakhand-pilgrimage/image-2.webp" alt="" loading="lazy" decoding="async" className="absolute inset-0 h-full w-full object-cover opacity-45" />
      <div className="absolute inset-0" style={{ background: "linear-gradient(100deg, rgba(11,26,43,0.96) 0%, rgba(11,26,43,0.75) 45%, rgba(11,26,43,0.35) 100%)" }} aria-hidden="true" />
      <div className="relative mx-auto max-w-[1320px] px-5 py-20 md:px-8 md:py-24">
        <div className="max-w-2xl text-white">
          <p className="text-xs font-bold uppercase tracking-[0.18em]" style={{ color: "var(--sun)" }}>
            Pilgrimage &amp; spiritual journeys
          </p>
          <h2 id="pilgrim-h" className="mt-3 font-display text-4xl leading-[1.03] md:text-[3.6rem]">
            Darshan, not logistics.
          </h2>
          <p className="mt-4 text-lg leading-relaxed text-white/85">
            Char Dham roads, Kailash permits, the Ganga aarti in Varanasi, Puri&rsquo;s Jagannath, the Golden Temple at
            dawn. We plan the early starts, the rest days and the elders&rsquo; comfort, so the journey stays about faith.
          </p>
          <div className="mt-7 flex flex-wrap gap-3">
            <Button href="/experiences/pilgrimage">
              See pilgrimage trips <span aria-hidden="true">→</span>
            </Button>
            <a
              href={whatsappLink("Hi Retro Holidays, I'd like help planning a pilgrimage.")}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-2 rounded-full border px-5 py-3 font-semibold text-white transition-colors hover:bg-white/10"
              style={{ borderColor: "rgba(255,255,255,0.5)" }}
            >
              Ask on WhatsApp
            </a>
          </div>
        </div>
        <div className="-mx-5 mt-12 flex snap-x gap-4 overflow-x-auto px-5 pb-2 md:mx-0 md:px-0">
          {theme.trips.slice(0, 8).map((t) => (
            <TripTile key={t.id} trip={t} />
          ))}
        </div>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------------------------------------------------- */
/* How it works                                                                                                    */
/* ------------------------------------------------------------------------------------------------------------- */

const STEPS = [
  { n: "01", t: "Tell us the feeling", d: "Pick places, dates and the kind of trip: slow and soulful, or packed with adventure. Takes two minutes." },
  { n: "02", t: "See your experience album", d: "Your trip, day by day, with the moments, stays and drives laid out in photos. Change anything you like." },
  { n: "03", t: "A real person makes it perfect", d: "Our Kolkata team checks every detail, confirms the price and stays a call away while you travel." },
];

export function HowItWorks() {
  return (
    <section className="px-5 pt-20 md:px-8 md:pt-28" style={{ background: "var(--bg)" }} aria-labelledby="how-h">
      <div className="mx-auto max-w-[1320px] rounded-[32px] px-6 py-12 md:px-12 md:py-16" style={{ background: "var(--surface)" }}>
        <p className="eyebrow">How it works</p>
        <h2 id="how-h" className="mt-3 font-display text-4xl leading-[1.04] md:text-[3.2rem]">
          From a feeling to a finished trip
        </h2>
        <ol className="mt-10 grid gap-8 md:grid-cols-3 md:gap-10">
          {STEPS.map((s) => (
            <li key={s.n} className="relative">
              <span className="font-display text-5xl" style={{ color: "var(--sun-deep)" }}>
                {s.n}
              </span>
              <h3 className="mt-2 text-xl font-bold" style={{ color: "var(--ink)" }}>
                {s.t}
              </h3>
              <p className="mt-2 leading-relaxed" style={{ color: "var(--ink-2)" }}>
                {s.d}
              </p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------------------------------------------------- */
/* Popular trips rail                                                                                              */
/* ------------------------------------------------------------------------------------------------------------- */

export function TripRail({ eyebrow, title, line, trips, href, hrefLabel }: { eyebrow: string; title: string; line?: string; trips: TripCard[]; href?: string; hrefLabel?: string }) {
  if (!trips.length) return null;
  return (
    <section className="px-5 pt-20 md:px-8 md:pt-28" style={{ background: "var(--bg)" }}>
      <div className="mx-auto max-w-[1320px]">
        <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="eyebrow">{eyebrow}</p>
            <h2 className="mt-3 font-display text-4xl leading-[1.04] md:text-[3.2rem]">{title}</h2>
            {line && (
              <p className="mt-3 max-w-xl text-base" style={{ color: "var(--ink-2)" }}>
                {line}
              </p>
            )}
          </div>
          {href && (
            <Link href={href} className="text-sm font-bold underline-offset-4 hover:underline" style={{ color: "var(--ink)" }}>
              {hrefLabel} <span aria-hidden="true">→</span>
            </Link>
          )}
        </div>
        <div className="-mx-5 flex snap-x gap-4 overflow-x-auto px-5 pb-4 md:mx-0 md:px-0">
          {trips.map((t) => (
            <TripTile key={t.id} trip={t} size="lg" />
          ))}
        </div>
      </div>
    </section>
  );
}
