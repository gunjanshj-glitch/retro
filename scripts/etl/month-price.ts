/**
 * One meaning for the monthly price score.
 *
 * Section 8 of every destination file scores each month 0-100 for weather, crowd and price. The weather and
 * overall columns always mean "higher is better for the traveller". The price column does not: most files score
 * it the same way ("price 90" in Bali's rainy January, next to "good for budget travellers"), but some score the
 * price level itself ("price 92" in Cairo's December, next to "the busiest and most expensive period"). The engine
 * read every file the second way, so Bali, Shillong, Jaisalmer and some 180 other places were priced at peak in
 * their cheapest months and at a discount in their dearest.
 *
 * This module decides, per place, which way its file runs and rewrites the column to one meaning: the price
 * LEVEL, where a higher score is a dearer month. The decision uses, in order:
 *
 *  1. content/month-price-orientation.json, where a person has said which way a file runs;
 *  2. the file's own words: a month described as expensive, peak-priced or pricier should score above that
 *     place's average, and one described as budget, value or cheaper should score below it;
 *  3. failing any such words, the weather: demand, and with it price, peaks in the good-weather months, so a
 *     price level rises with the weather score and a value score falls with it.
 *
 * A file with none of that evidence is left as written.
 */
import overrides from "../../content/month-price-orientation.json";
import type { MonthlyScore } from "@retro/core/atlas/schema";

export type PriceOrientation = "level" | "value";
export type OrientationBasis = "override" | "words" | "weather" | "none";

const DEAR =
  /\b(expensive|pricier|costlier|dearer|elevated (prices|rates|tariffs)|(higher|high|peak|premium|top) ((crowds|demand) (and|&) )?(prices|rates|tariffs|fares|pricing|costs)|(higher|high|peak) demand|prices? (rise|rises|peak|peaks|surge|surges|spike|spikes|climb|climbs|soar|soars)|surge pricing)\b/;
const CHEAP =
  /\b(budget|value|cheap|cheaper|cheapest|inexpensive|affordable|(lower|low|off-season) (seasonal )?(prices|rates|tariffs|fares|costs|demand)|discounts?|deals|bargains?|savings)\b/;

/** Weather correlation needed before it is trusted on its own. */
const WEATHER_MIN_CORRELATION = 0.3;

function correlation(a: number[], b: number[]): number {
  const n = a.length;
  if (n < 3) return 0;
  const ma = a.reduce((s, x) => s + x, 0) / n;
  const mb = b.reduce((s, x) => s + x, 0) / n;
  let c = 0, va = 0, vb = 0;
  for (let i = 0; i < n; i++) {
    c += (a[i] - ma) * (b[i] - mb);
    va += (a[i] - ma) ** 2;
    vb += (b[i] - mb) ** 2;
  }
  return va && vb ? c / Math.sqrt(va * vb) : 0;
}

/** Which way a place's price column runs, and why. */
export function priceOrientation(placeId: string, months: MonthlyScore[]): { orientation: PriceOrientation; basis: OrientationBasis } {
  const set = (overrides.places as Record<string, string>)[placeId];
  if (set === "level" || set === "value") return { orientation: set, basis: "override" };

  const priced = months.filter((m) => m.price != null);
  if (priced.length < 3) return { orientation: "level", basis: "none" };
  const mean = priced.reduce((s, m) => s + m.price!, 0) / priced.length;

  // Words: + when a dear month scores above the average (or a cheap one below), which is a level.
  let words = 0;
  for (const m of priced) {
    const text = (m.recommendation ?? "").toLowerCase();
    const dear = DEAR.test(text), cheap = CHEAP.test(text);
    if (dear === cheap) continue;
    words += (dear ? 1 : -1) * (m.price! - mean);
  }
  if (words !== 0) return { orientation: words > 0 ? "level" : "value", basis: "words" };

  const both = priced.filter((m) => m.weather != null);
  const r = correlation(both.map((m) => m.price!), both.map((m) => m.weather!));
  if (Math.abs(r) >= WEATHER_MIN_CORRELATION) return { orientation: r > 0 ? "level" : "value", basis: "weather" };
  return { orientation: "level", basis: "none" };
}

/** The months with the price column as a level (higher is dearer), whatever way the file wrote it. */
export function asPriceLevel(months: MonthlyScore[], orientation: PriceOrientation): MonthlyScore[] {
  if (orientation === "level") return months;
  return months.map((m) => (m.price == null ? m : { ...m, price: 100 - m.price }));
}
