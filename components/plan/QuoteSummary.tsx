"use client";

/**
 * The quotation at a glance, the way a DMC or a travel agent presents it: hotels with their nights and
 * category, what the price includes, what it does not, and the basis the price is quoted on. It sits right
 * under the headline price so a traveller can judge the offer before reading a single line item.
 */
import type { Quotation, QuoteRequest } from "@retro/core/atlas/engine/types";
import { cardClass } from "./theme";

type Props = { quote: Quotation; request: QuoteRequest };

const MEALS: Record<QuoteRequest["mealPlan"], string> = {
  breakfast: "Daily breakfast",
  "half-board": "Daily breakfast and dinner",
  "full-board": "Breakfast, lunch and dinner daily",
};

function starLabel(star: QuoteRequest["hotelStar"]): string {
  return star === "Luxury 5 Star" ? "Luxury 5★" : star.replace(" Star", "★");
}

export function QuoteSummary({ quote, request }: Props) {
  const basis = quote.serviceBasis ?? "SIC";
  const lines = quote.lineItems;
  const has = (component: string) => lines.some((l) => l.component === component);

  // One hotel row per stop (a stop visited twice is one hotel), nights added up.
  const hotels: { name: string; nights: number }[] = [];
  for (const s of quote.stays) {
    const seen = hotels.find((h) => h.name === s.placeName);
    if (seen) seen.nights += s.nights;
    else hotels.push({ name: s.placeName, nights: s.nights });
  }

  const tours = quote.days.flatMap((d) => d.activities.filter((a) => a.clusterId).map((a) => a.title));
  const dailyCar = lines.find((l) => l.component === "ground-transport");
  const flightIncluded = has("flight");
  const visaIncluded = request.includeVisa && has("visa");
  const insuranceIncluded = has("insurance");
  const twinShare = quote.pax.adults === quote.pax.rooms * 2 && quote.pax.children === 0;

  const included: string[] = [
    `${quote.stays.reduce((a, s) => a + s.nights, 0)} nights' accommodation, ${starLabel(request.hotelStar)} or similar`,
    MEALS[request.mealPlan],
    dailyCar
      ? `${dailyCar.label.replace(/^Vehicle with driver — /, "")} with driver for the whole trip: airport transfers, sightseeing and drives between stops`
      : `Airport transfers on arrival and departure (${basis === "SIC" ? "shared" : "private"})`,
    ...(tours.length ? [`${tours.length} tour${tours.length > 1 ? "s" : ""} and entries as per the itinerary, ${dailyCar ? "entry tickets included" : basis === "SIC" ? "on a shared basis with hotel pickup" : "private with hotel pickup"}`] : []),
    ...(has("intercity-transport") ? ["Transfers and tickets between destinations, as shown"] : []),
    ...(flightIncluded ? ["Return economy airfare, as shown"] : []),
    ...(visaIncluded ? ["Visa fees and processing"] : []),
    ...(request.includeVisa && !visaIncluded && quote.request.includeVisa ? ["Visa: none needed on your passport for this trip"] : []),
    ...(lines.some((l) => l.component === "visa" && /permit|levy|Fee/i.test(l.label)) ? ["Permits and government levies, as shown"] : []),
    ...(insuranceIncluded ? ["Travel insurance"] : []),
    ...(has("city-tax") ? ["City and tourism taxes"] : []),
    "GST (5%)",
  ];

  const excluded: string[] = [
    ...(flightIncluded ? [] : ["Airfare (add flights in your trip options to see it)"]),
    ...(request.includeVisa ? [] : ["Visa fees"]),
    ...(insuranceIncluded ? [] : ["Travel insurance"]),
    ...(request.mealPlan === "full-board" ? [] : ["Meals not listed above"]),
    "Optional tours and anything not in the itinerary",
    "Personal expenses, tips and porterage",
    "Early check-in and late check-out",
  ];

  return (
    <section className="flex flex-col gap-4" aria-label="Package summary" data-testid="package-summary">
      <h3 className="font-display text-2xl md:text-[28px]">Your package at a glance</h3>
      <div className={`${cardClass} grid gap-6 p-5 sm:p-6 md:grid-cols-3`}>
        <div className="flex flex-col gap-3">
          <p className="eyebrow">Hotels</p>
          <ul className="flex flex-col gap-2 text-sm">
            {hotels.map((h) => (
              <li key={h.name} className="flex items-baseline justify-between gap-3">
                <span className="font-semibold" style={{ color: "var(--ink)" }}>{h.name}</span>
                <span className="tabular-nums" style={{ color: "var(--muted)" }}>
                  {h.nights} night{h.nights !== 1 && "s"}
                </span>
              </li>
            ))}
          </ul>
          <p className="text-xs leading-snug" style={{ color: "var(--muted)" }}>
            {starLabel(request.hotelStar)}, {request.hotelZone === "Central" ? "city-centre" : "outskirts"} hotels or
            similar, {quote.pax.rooms} room{quote.pax.rooms !== 1 && "s"}. Named hotels are confirmed with your final
            quotation, subject to availability.
          </p>
        </div>

        <div className="flex flex-col gap-3">
          <p className="eyebrow">Included</p>
          <ul className="flex flex-col gap-1.5 text-sm" style={{ color: "var(--ink-2)" }}>
            {included.map((t) => (
              <li key={t} className="flex gap-2">
                <span aria-hidden="true" style={{ color: "var(--accent)" }}>✓</span>
                <span>{t}</span>
              </li>
            ))}
          </ul>
        </div>

        <div className="flex flex-col gap-3">
          <p className="eyebrow">Not included</p>
          <ul className="flex flex-col gap-1.5 text-sm" style={{ color: "var(--ink-2)" }}>
            {excluded.map((t) => (
              <li key={t} className="flex gap-2">
                <span aria-hidden="true" style={{ color: "var(--muted)" }}>–</span>
                <span>{t}</span>
              </li>
            ))}
          </ul>
        </div>

        <p className="text-xs leading-snug md:col-span-3" style={{ color: "var(--muted)" }}>
          Approximate price in INR {twinShare ? "per person on twin sharing" : "per person for this party"}, including
          GST, for travel from {request.startDate}. It is an estimate until our team reviews it: flights and hotels are
          checked against live availability, and the final price is confirmed in the quote we send you. Peak dates,
          festivals and long weekends may carry a surcharge.
        </p>
      </div>
    </section>
  );
}
