import Link from "next/link";
import { formatPrice } from "@/lib/trips";
import type { TripCard } from "@/lib/experiences";

/** A photo-led trip card: the picture sells the feeling, the line under it gives days, places and a starting price. */
export function TripTile({ trip, eager = false, size = "md" }: { trip: TripCard; eager?: boolean; size?: "md" | "lg" }) {
  return (
    <Link
      href={trip.href}
      className={`group relative flex shrink-0 snap-start flex-col overflow-hidden rounded-3xl ${size === "lg" ? "w-[300px] sm:w-[340px]" : "w-[260px] sm:w-[290px]"}`}
      style={{ background: "var(--card)", boxShadow: "var(--shadow-sm)", border: "1px solid var(--line)" }}
    >
      <div className={`relative overflow-hidden ${size === "lg" ? "h-[220px]" : "h-[180px]"}`}>
        {/* eslint-disable-next-line @next/next/no-img-element -- static export, pre-sized webp */}
        <img
          src={trip.cover}
          alt=""
          loading={eager ? "eager" : "lazy"}
          decoding="async"
          className="h-full w-full object-cover transition-transform duration-700 group-hover:scale-[1.06]"
        />
        <span
          className="absolute left-3 top-3 rounded-full px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide"
          style={{ background: "rgba(255,255,255,0.94)", color: "var(--ink)" }}
        >
          {trip.days} days
        </span>
      </div>
      <div className="flex flex-1 flex-col gap-1.5 p-4">
        <h3 className="font-display text-[1.45rem] leading-tight" style={{ color: "var(--ink)" }}>
          {trip.name}
        </h3>
        <p className="line-clamp-2 text-sm" style={{ color: "var(--ink-2)" }}>
          {trip.places}
        </p>
        {trip.priceFromInr ? (
          <p className="mt-auto pt-2 text-sm font-bold" style={{ color: "var(--ink)" }}>
            from {formatPrice(trip.priceFromInr)}
            {!trip.priceIncludesFlight && <span className="font-semibold opacity-70"> + flights</span>}
          </p>
        ) : null}
      </div>
    </Link>
  );
}
