/**
 * The staff quote editor's logic (docs/mobile/07, S3), kept free of React Native so it is shared with tests: where an
 * edit starts, what the traveller will pay, the checks the server makes before a send (so they show before tapping
 * Send, not after), and the body the draft and send endpoints take.
 */
import { parseAdjustments, priceQuote, type QuoteAdjustments } from "@retro/core/quote-pricing";
import { DEFAULT_QUOTE_VALIDITY_DAYS } from "@retro/core/quote-workflow";
import type { Quotation, QuoteRequest } from "@retro/core/atlas/engine/types";
import type { QuoteBody, StaffRequestDetail } from "@retro/api-client";
import { completeRequest, defaultRequest } from "../planner/request";

/** The server's limit on how long a quote may stay open (workers/api request-admin MAX_VALIDITY_DAYS). */
export const MAX_VALIDITY_DAYS = 120;

const isoDay = (d: Date) => d.toISOString().slice(0, 10);

/** The trip to edit: the working copy's (draft or last sent), else what the traveller asked for. */
export function startingRequest(detail: StaffRequestDetail): QuoteRequest {
  const fromCopy = detail.workingCopy?.request;
  const fromSnapshot = (detail.snapshot as { request?: unknown } | undefined)?.request;
  const raw = (fromCopy ?? fromSnapshot ?? { placeIds: [], nights: detail.nights, startDate: detail.startDate }) as Partial<QuoteRequest>;
  // An older or partial stored request still opens: missing fields take the planner's defaults.
  return completeRequest({ ...defaultRequest(), ...raw });
}

export function startingAdjustments(detail: StaffRequestDetail): QuoteAdjustments {
  return detail.workingCopy?.adjustments ?? { fixedPackageInr: null, lines: [], depositInr: null };
}

export function startingValidity(detail: StaffRequestDetail, today = new Date()): string {
  const saved = detail.workingCopy?.validUntil;
  if (saved && saved >= isoDay(today)) return saved;
  return isoDay(new Date(today.getTime() + DEFAULT_QUOTE_VALIDITY_DAYS * 86_400_000));
}

/** Engine total, what the traveller pays (pinned price plus lines), and what is due now. */
export function finalPrice(quote: Quotation, adj: QuoteAdjustments) {
  const priced = priceQuote(quote.totals.total, adj);
  return { engineInr: Math.round(quote.totals.total), ...priced };
}

/** The same refusals the server makes on send, worded for the person fixing them. Empty means it can be sent. */
export function sendProblems(quote: Quotation | null, adj: QuoteAdjustments, validUntil: string, today = new Date()): string[] {
  const out: string[] = [];
  if (!quote) return ["The quote is still being priced."];
  const parsed = parseAdjustments(adj);
  if (!parsed.ok) out.push(parsed.error);
  const { totalInr } = finalPrice(quote, adj);
  if (totalInr <= 0) out.push("The quote total must be more than zero.");
  if (adj.depositInr != null && adj.depositInr >= totalInr) out.push("The deposit must be less than the total; leave it blank to take the full amount up front.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(validUntil) || Number.isNaN(Date.parse(validUntil))) out.push("Choose a valid date (YYYY-MM-DD) for the quote to stay open until.");
  else {
    if (validUntil < isoDay(today)) out.push("The quote's validity date is in the past.");
    if (Date.parse(validUntil) - today.getTime() > MAX_VALIDITY_DAYS * 86_400_000) out.push(`A quote cannot stay open for more than ${MAX_VALIDITY_DAYS} days.`);
  }
  return out;
}

export function quoteBody(request: QuoteRequest, quote: Quotation, adj: QuoteAdjustments, validUntil: string, note: string, base: string | null): QuoteBody {
  return { request, quotation: quote, adjustments: adj, validUntil: validUntil || null, note: note.trim() || null, baseUpdatedAt: base };
}

/** A line of the price split switched off or on (the traveller never sees the split; the total follows). */
export function toggleLine(request: QuoteRequest, key: string): QuoteRequest {
  const off = new Set(request.excludedLineKeys);
  if (off.has(key)) off.delete(key);
  else off.add(key);
  return { ...request, excludedLineKeys: [...off] };
}

let n = 0;
/** A new extra line's id: the server accepts letters, digits and hyphens, up to 40. */
export function newLineId(now = Date.now()): string {
  n = (n + 1) % 1000;
  return `l-${now.toString(36)}-${n}`;
}
