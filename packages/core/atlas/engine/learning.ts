/**
 * Learning from the agency's own corrections.
 *
 * Every time the agency sends a final quote, what it changed is saved as a `LearningRecord`: the rates it
 * typed over the engine's, the charges it switched off or added, the price it pinned, and the way it
 * planned the trip (order, nights, outings, transport). The next quotation for the same or an overlapping
 * trip consults those records and moves towards what the agency did.
 *
 * Three rules keep this honest:
 *
 *  1. **Flights and hotels are never learned.** Their prices are live and move daily; a hotel or airfare the
 *     agency corrected last month says nothing about today's. Only the components the agency actually
 *     controls are learned: transfers, sightseeing, the drives between stops, meals, permits and charges.
 *  2. **Only explicit decisions are learned.** A line the agency left alone teaches nothing (it would only
 *     teach the engine its own number back); a line it typed over, removed or added does.
 *  3. **The agency always wins.** Anything the admin sets on a quote replaces what was learned, and any
 *     learned adjustment can be switched off line by line (`learningOptOutKeys`) or for the whole quote
 *     (`useLearning: false`).
 *
 * Pure and deterministic like the rest of the engine: records come in as data (fetched from the API by the
 * caller), the guidance goes out as data.
 */
import type { CostComponent, LineItem, Quotation, QuoteRequest } from "./types";

/** Components whose prices are live and are never learned. */
export const VOLATILE_COMPONENTS: ReadonlySet<CostComponent> = new Set<CostComponent>(["flight", "hotel"]);

/** Units priced per head: the agency's figure is kept as an absolute rate. Per-vehicle rates are kept as a ratio. */
const PER_HEAD_UNITS = new Set(["person", "person-meal", "person-night", "person-day"]);

export const LEARNING_VERSION = 1;

export type LearnedLine = {
  /** `lineLearningKey`: component and label, with day numbers taken out. */
  key: string;
  component: CostComponent;
  unit: string;
  /** What the engine priced (before any learned adjustment). */
  engineUnitInr: number;
  /** What the agency set. */
  adminUnitInr: number;
};

export type LearnedCustomLine = { component: CostComponent; label: string; unitPriceInr: number; quantityPerPax: number };

export type LearningRecord = {
  version: number;
  createdAt: string;
  /** Unique stops of the final trip, in the order travelled. */
  placeIds: string[];
  pax: number;
  nights: number;
  hotelStar: string;
  /** Lines the agency typed over (non-volatile only). */
  lines: LearnedLine[];
  /** Keys of every non-volatile line the engine priced, and of those the agency switched off. */
  presentKeys: string[];
  excludedKeys: string[];
  /** Charges the agency added by hand, per head of the party. */
  customLines: LearnedCustomLine[];
  /**
   * The agency's final package price over the engine's, on the part of the price it controls (everything
   * but flights and hotels), measured against the engine before any learned adjustment.
   */
  landFactor: number;
  /** How the agency planned it. */
  structure: {
    order: string[];
    nights: Record<string, number>;
    excludedClusterIds: string[];
    pinnedClusterIds: string[];
    legModes: Record<string, string>;
    customOutings: CustomOutingLike[];
  };
};

type CustomOutingLike = { id: string; placeId: string; title: string; hours: number; pricePerPersonInr: number };

/** One record as the API returns it: no names, emails or request ids. */
export type StoredLearning = LearningRecord;

/**
 * The stable identity of a line across trips: "local-transport|Sightseeing transfers — Bangkok, day 3" and
 * "…day 5" are the same decision.
 */
export function lineLearningKey(line: Pick<LineItem, "component" | "label">): string {
  const label = line.label
    .replace(/,?\s*day \d+\b/gi, "")
    .replace(/#\d+$/, "")
    .replace(/\s+/g, " ")
    .trim();
  return `${line.component}|${label}`;
}

const isLearnable = (l: Pick<LineItem, "component" | "source" | "custom">) =>
  !VOLATILE_COMPONENTS.has(l.component) && l.source !== "live" && !l.custom;

/** The sell price of the volatile part of a quote (flights and hotels with their margin and tax). */
function volatileSellInr(q: Pick<Quotation, "lineItems" | "totals">): number {
  const cost = q.lineItems.filter((l) => VOLATILE_COMPONENTS.has(l.component)).reduce((a, l) => a + l.totalInr, 0);
  const direct = Math.max(1, q.totals.directCost ?? 0);
  // Each rupee of cost carries its share of margin and GST into the total.
  const margin = (q.totals.marginByComponent?.hotel ?? 0) + (q.totals.marginByComponent?.flight ?? 0);
  return (cost + margin) * ((q.totals.total ?? 0) / Math.max(1, direct + (q.totals.agentMarkup ?? 0)));
}

/**
 * What the agency decided, read from the quote it sent.
 *
 * `finalPackageInr` is the price the traveller was quoted for the package (a pinned figure, or the engine
 * total), before optional extras.
 */
export function extractLearning(
  request: QuoteRequest,
  quotation: Quotation,
  finalPackageInr: number,
  createdAt: string,
): LearningRecord {
  const lineItems = quotation.lineItems ?? [];
  const stays = quotation.stays ?? [];
  const learnable = lineItems.filter(isLearnable);
  const lines: LearnedLine[] = learnable
    .filter((l) => l.override && l.override.unitPriceInr !== l.unitPriceInr)
    .map((l) => ({
      key: lineLearningKey(l),
      component: l.component,
      unit: l.unit,
      // The engine's own figure, before anything it had learned, so learning never compounds on itself.
      engineUnitInr: l.learned?.rawUnitInr ?? l.override!.unitPriceInr,
      adminUnitInr: l.unitPriceInr,
    }));

  const excluded = (quotation.excludedLineItems ?? []).filter(isLearnable);
  const pax = Math.max(1, quotation.pax?.total ?? 1);

  const engineTotal = quotation.totals?.total ?? 0;
  const volatile = quotation.totals ? volatileSellInr({ lineItems, totals: quotation.totals }) : 0;
  const land = engineTotal - volatile;
  const applied = quotation.learning?.landFactor ?? 1;
  // Measured against the engine before its learned land factor, for the same reason as the lines.
  const landFactor = land > 0 ? clamp(((finalPackageInr - volatile) / land) * applied, 0.5, 2) : 1;

  const nights: Record<string, number> = {};
  for (const s of stays) nights[s.placeId] = (nights[s.placeId] ?? 0) + s.nights;
  const order = stays.map((s) => s.placeId);

  return {
    version: LEARNING_VERSION,
    createdAt,
    placeIds: [...new Set(order)],
    pax,
    nights: stays.reduce((a, s) => a + s.nights, 0),
    hotelStar: request.hotelStar,
    lines,
    presentKeys: [...new Set([...learnable, ...excluded].map(lineLearningKey))],
    excludedKeys: [...new Set(excluded.map(lineLearningKey))],
    customLines: (request.customLines ?? [])
      .filter((c) => !VOLATILE_COMPONENTS.has(c.component) && c.quantity > 0 && c.unitPriceInr > 0 && !c.id.startsWith("learned-"))
      .map((c) => ({ component: c.component, label: c.label, unitPriceInr: c.unitPriceInr, quantityPerPax: c.quantity / Math.max(1, pax) })),
    landFactor: Number(landFactor.toFixed(4)),
    structure: {
      order,
      nights,
      excludedClusterIds: (quotation.days ?? []).flatMap((d) => (d.excludedActivities ?? []).map((a) => a.clusterId).filter((x): x is string => !!x)),
      pinnedClusterIds: [...(request.pinnedClusterIds ?? [])],
      legModes: { ...(request.legModes ?? {}) },
      customOutings: [...(request.customOutings ?? [])],
    },
  };
}

// ---------------------------------------------------------------------------
// Aggregation: from past records to guidance for a new quote
// ---------------------------------------------------------------------------

export type LearnedRate = {
  /** Absolute per-head rate, or null when the rule is a ratio. */
  unitInr: number | null;
  /** Agency figure over the engine's, for per-vehicle lines. */
  ratio: number | null;
  /** How strongly to move towards it: 0.75 with one decision, nearing 1 with more. */
  weight: number;
  decisions: number;
  lastAt: string;
};

export type LearnedGuidance = {
  rates: Record<string, LearnedRate>;
  /** Keys the agency switched off in most of the trips that had them. */
  excludeKeys: Record<string, { decisions: number; lastAt: string }>;
  /** Uniform factor on the non-volatile part of the quote, from similar trips' final prices. */
  landFactor: number;
  landDecisions: number;
  customLines: (LearnedCustomLine & { decisions: number })[];
  /** How the agency planned the identical set of stops most recently. */
  structure: (LearningRecord["structure"] & { createdAt: string }) | null;
  matched: { records: number; sameTrip: number; similarTrips: number };
};

export const NO_GUIDANCE: LearnedGuidance = {
  rates: {}, excludeKeys: {}, landFactor: 1, landDecisions: 0, customLines: [], structure: null,
  matched: { records: 0, sameTrip: 0, similarTrips: 0 },
};

/** Half-life of an agency decision. A correction from last week counts more than one from last year. */
const HALF_LIFE_DAYS = 180;
/** A trip counts as similar when this share of the two trips' stops are shared. */
const SIMILAR_JACCARD = 0.75;

function clamp(v: number, lo: number, hi: number) {
  return Math.min(hi, Math.max(lo, v));
}

function jaccard(a: string[], b: string[]): number {
  const A = new Set(a);
  const B = new Set(b);
  let both = 0;
  for (const x of A) if (B.has(x)) both++;
  const union = A.size + B.size - both;
  return union ? both / union : 0;
}

const confidence = (n: number) => n / (n + 1 / 3);

export function aggregateLearning(records: StoredLearning[], placeIds: string[], now: Date = new Date()): LearnedGuidance {
  const wanted = [...new Set(placeIds)];
  if (!records.length || !wanted.length) return { ...NO_GUIDANCE, matched: { ...NO_GUIDANCE.matched } };
  const ageWeight = (iso: string) => {
    const days = Math.max(0, (now.getTime() - Date.parse(iso)) / 86_400_000);
    return Number.isFinite(days) ? Math.pow(0.5, days / HALF_LIFE_DAYS) : 0.1;
  };
  const sameSet = (r: StoredLearning) => r.placeIds.length === wanted.length && r.placeIds.every((p) => wanted.includes(p));
  const relevant = records.filter((r) => r.version === LEARNING_VERSION && r.placeIds.some((p) => wanted.includes(p)));

  // Line rates: labels name their place, so any trip through that place teaches the line.
  const byKey = new Map<string, { wSum: number; abs: number; ratio: number; n: number; per: boolean; lastAt: string }>();
  for (const r of relevant) {
    const w = ageWeight(r.createdAt);
    for (const l of r.lines) {
      if (VOLATILE_COMPONENTS.has(l.component) || l.engineUnitInr <= 0) continue;
      const cur = byKey.get(l.key) ?? { wSum: 0, abs: 0, ratio: 0, n: 0, per: PER_HEAD_UNITS.has(l.unit), lastAt: r.createdAt };
      cur.wSum += w;
      cur.abs += w * l.adminUnitInr;
      cur.ratio += w * (l.adminUnitInr / l.engineUnitInr);
      cur.n += 1;
      if (r.createdAt > cur.lastAt) cur.lastAt = r.createdAt;
      byKey.set(l.key, cur);
    }
  }
  const rates: Record<string, LearnedRate> = {};
  for (const [key, v] of byKey) {
    if (v.wSum <= 0) continue;
    rates[key] = {
      unitInr: v.per ? Math.round(v.abs / v.wSum) : null,
      ratio: v.per ? null : Number(clamp(v.ratio / v.wSum, 0.2, 5).toFixed(4)),
      weight: Number(confidence(v.n).toFixed(3)),
      decisions: v.n,
      lastAt: v.lastAt,
    };
  }

  // Exclusions: switched off in more than half of the trips that had the line.
  const seen = new Map<string, { present: number; off: number; lastAt: string }>();
  for (const r of relevant) {
    for (const k of r.presentKeys) {
      const cur = seen.get(k) ?? { present: 0, off: 0, lastAt: r.createdAt };
      cur.present += 1;
      if (r.excludedKeys.includes(k)) {
        cur.off += 1;
        if (r.createdAt > cur.lastAt) cur.lastAt = r.createdAt;
      }
      seen.set(k, cur);
    }
  }
  const excludeKeys: LearnedGuidance["excludeKeys"] = {};
  for (const [k, v] of seen) {
    if (v.off > 0 && v.off / v.present > 0.5 && !VOLATILE_COMPONENTS.has(k.split("|")[0] as CostComponent)) {
      excludeKeys[k] = { decisions: v.off, lastAt: v.lastAt };
    }
  }

  // The land factor and the agency's own charges come from trips like this one.
  const similar = relevant.filter((r) => sameSet(r) || jaccard(r.placeIds, wanted) >= SIMILAR_JACCARD);
  let lw = 0;
  let lf = 0;
  for (const r of similar) {
    const w = ageWeight(r.createdAt) * (sameSet(r) ? 2 : 1);
    lw += w;
    lf += w * Math.log(clamp(r.landFactor, 0.5, 2));
  }
  const rawLand = lw > 0 ? Math.exp(lf / lw) : 1;
  const landFactor = similar.length ? clamp(1 + (rawLand - 1) * confidence(similar.length), 0.7, 1.5) : 1;

  // A charge the agency added on a trip whose stops are all in this one (a ferry, a permit, a guide).
  const customByLabel = new Map<string, LearnedCustomLine & { decisions: number; at: string }>();
  for (const r of relevant) {
    if (!r.placeIds.every((p) => wanted.includes(p))) continue;
    for (const c of r.customLines) {
      const cur = customByLabel.get(c.label);
      if (!cur) customByLabel.set(c.label, { ...c, decisions: 1, at: r.createdAt });
      else {
        cur.decisions += 1;
        if (r.createdAt > cur.at) Object.assign(cur, { ...c, decisions: cur.decisions, at: r.createdAt });
      }
    }
  }

  const exact = relevant.filter(sameSet).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];

  return {
    rates,
    excludeKeys,
    landFactor: Number(landFactor.toFixed(4)),
    landDecisions: similar.length,
    customLines: [...customByLabel.values()].map(({ at: _at, ...c }) => c),
    structure: exact ? { ...exact.structure, createdAt: exact.createdAt } : null,
    matched: { records: relevant.length, sameTrip: relevant.filter(sameSet).length, similarTrips: similar.length },
  };
}

/** Splits `total` nights across stops in the proportions the agency used, largest remainder first. */
export function scaleNights(learned: Record<string, number>, placeIds: string[], total: number): Record<string, number> | null {
  const ids = placeIds.filter((id) => (learned[id] ?? 0) > 0);
  if (ids.length !== placeIds.length || total < ids.length) return null;
  const sum = ids.reduce((a, id) => a + learned[id], 0);
  const raw = ids.map((id) => (learned[id] / sum) * total);
  const out = ids.map((_, i) => Math.max(1, Math.floor(raw[i])));
  let left = total - out.reduce((a, b) => a + b, 0);
  const order = raw.map((v, i) => ({ i, f: v - Math.floor(v) })).sort((a, b) => b.f - a.f).map((x) => x.i);
  for (let k = 0; left !== 0 && k < 100; k++) {
    const i = order[k % order.length];
    if (left > 0) { out[i]++; left--; } else if (out[i] > 1) { out[i]--; left++; }
  }
  return Object.fromEntries(ids.map((id, i) => [id, out[i]]));
}
