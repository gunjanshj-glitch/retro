import { loadHeroCardRegions } from "@/lib/hero-cards";
import { fetchGoogleReviews } from "@/lib/google-reviews";
import { AtlasScene } from "@/components/atlas/AtlasScene";
import { FeatureRow } from "@/components/atlas/FeatureRow";
import { NavBar } from "@/components/ui/NavBar";
import { Footer } from "@/components/ui/Footer";
import { Button } from "@/components/ui/Button";
import { LiveGoogleStats, WhenGoogleStats } from "@/lib/live-google-reviews";
import { GoogleReviewsSection } from "@/components/home/GoogleReviewsSection";
import { PackagesRow, type PackageCardData } from "@/components/destinations/PackagesRow";
import { loadDestinations } from "@/lib/destinations";
import { getPackagesForDestination } from "@/lib/packages";
import { getPackageImages } from "@/lib/package-images";
import { bestTripsByMonth, catalogueCounts, loadThemes } from "@/lib/experiences";
import { ThemeTiles } from "@/components/home/ThemeTiles";
import { MonthPicks } from "@/components/home/MonthPicks";
import { ExperienceMoments, HowItWorks, PilgrimageSpotlight } from "@/components/home/HomeSections";

/** One priced package per destination, then second picks, up to `limit`. */
function featuredPackages(limit = 8): PackageCardData[] {
  const perDest = loadDestinations().map((d) =>
    getPackagesForDestination(d)
      .filter((p) => p.offer?.price_from_usd)
      .map((p) => ({
        ...p,
        coverImage: getPackageImages(d.slug, p.packageSlug)[0],
        destinationSlug: d.slug,
        destinationName: d.name,
      }))
      .filter((p) => p.coverImage),
  );
  const out: PackageCardData[] = [];
  for (let round = 0; out.length < limit; round++) {
    let added = false;
    for (const list of perDest) {
      if (list[round] && out.length < limit) {
        out.push(list[round]);
        added = true;
      }
    }
    if (!added) break;
  }
  return out;
}

export default async function HomePage() {
  const heroCardRegions = loadHeroCardRegions();
  const featured = featuredPackages();
  const themes = loadThemes();
  const pilgrimage = themes.find((t) => t.slug === "pilgrimage");
  const months = bestTripsByMonth();
  const { trips: tripCount, places: placeCount } = catalogueCounts();
  const live = await fetchGoogleReviews();
  // Only real Google reviews are shown; with none, the section is left out rather than filled with examples.
  const reviews = (live?.reviews ?? []).slice(0, 4);
  const initial = live ? { rating: live.rating.toFixed(1), total: live.total } : null;

  return (
    <>
      <NavBar />
      <AtlasScene heroCardRegions={heroCardRegions} />

      {/* Trust bar — the guarantees that make booking easy */}
      <section className="px-5 pt-6 md:px-8 md:pt-8" style={{ background: "var(--bg)" }}>
        <div
          className="mx-auto max-w-[1320px] rounded-3xl border px-6 py-8 md:px-10 md:py-10"
          style={{ background: "var(--surface)", borderColor: "var(--line)" }}
        >
          <FeatureRow />
        </div>
      </section>

      <ThemeTiles themes={themes} />
      <MonthPicks months={months} />
      <ExperienceMoments />
      {pilgrimage && <PilgrimageSpotlight theme={pilgrimage} />}

      {/* Popular packages — real packages with prices, so browsers have something to open */}
      {featured.length > 0 && (
        <section className="px-5 pt-16 md:px-8 md:pt-24" style={{ background: "var(--bg)" }}>
          <div className="mx-auto max-w-[1320px]">
            <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
              <div>
                <p className="eyebrow">Ready to go</p>
                <h2 className="mt-3 font-display text-3xl md:text-[2.75rem] md:leading-[1.05]">Signature trips</h2>
                <p className="mt-3 max-w-xl text-base" style={{ color: "var(--ink-2)" }}>
                  Hand-built itineraries with a starting price. Open one, then change the dates or swap a hotel.
                </p>
              </div>
              <Button href="/destinations" variant="ghost">
                All destinations
                <span aria-hidden="true">→</span>
              </Button>
            </div>
            <PackagesRow destinationSlug="" packages={featured} deferImages />
          </div>
        </section>
      )}

      <HowItWorks />

      {/* "You will not remember the itinerary" section */}
      <section className="px-5 py-20 md:px-8 md:py-28" style={{ background: "var(--bg)" }}>
        <div className="mx-auto grid max-w-[1320px] items-center gap-10 md:grid-cols-[1.3fr_1fr] md:gap-16">
          <div>
            <p className="eyebrow">Why travel with us</p>
            <h2 className="mt-3 max-w-3xl font-display text-4xl leading-[1.05] md:text-6xl">
              You will not remember the itinerary.
            </h2>
            <p className="mt-5 max-w-xl text-lg leading-relaxed" style={{ color: "var(--ink-2)" }}>
              Twelve years of trips people still talk about, and two founders who still answer the phone.
            </p>
            <div className="mt-8 flex flex-wrap items-center gap-3 sm:gap-4">
              <Button href="/plan">
                Plan your trip
                <span aria-hidden="true">→</span>
              </Button>
              <Button href="/contact" variant="ghost">
                Get in touch
              </Button>
            </div>
          </div>
          <dl
            className="grid grid-cols-3 gap-4 rounded-3xl border p-6 text-center md:grid-cols-1 md:gap-6 md:p-8 md:text-left"
            style={{ background: "var(--surface)", borderColor: "var(--line)" }}
          >
            {[
              { k: "stars" as const, v: "Google rating" },
              { k: "count" as const, v: "Google reviews" },
              { k: null, v: "Planning trips", n: "12 yrs" },
              { k: null, v: "Trips ready to start from", n: String(tripCount) },
              { k: null, v: "Places researched by our team", n: `${placeCount}+` },
            ].map((x) => {
              const cell = (
                <div key={x.v}>
                  <dt className="font-display text-3xl tabular-nums md:text-5xl">
                    {x.k ? <LiveGoogleStats initial={initial} variant={x.k} /> : x.n}
                  </dt>
                  <dd className="mt-1 text-sm" style={{ color: "var(--ink-2)" }}>
                    {x.v}
                  </dd>
                </div>
              );
              return x.k ? <WhenGoogleStats key={x.v} initial={initial}>{cell}</WhenGoogleStats> : cell;
            })}
          </dl>
        </div>
      </section>

      {/* Google Reviews section: real reviews only, loaded live; hidden when Google has none. */}
      <GoogleReviewsSection initialReviews={reviews} initial={initial} />

      <Footer />
    </>
  );
}
