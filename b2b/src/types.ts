/** Shared types for the B2B API. See b2b/docs/DESIGN.md. */
import type { CoreBundle, DestinationBundle, Route, VisaRule } from "@retro/core/atlas/schema";

export type Scope = "catalogue:read" | "quotes:write" | "bookings:write";

export type Partner = {
  id: string;
  name: string;
  status: "active" | "suspended";
  /** Added to cost before markup to make the trade price, e.g. 0.08. */
  tradeMarginPct: number;
  /** Region ids this partner may see and quote; empty means all. */
  allowedRegions: string[];
  ratePerMinute: number;
  quotaPerDay: number;
  /** Browser origins allowed to call directly; empty means server-to-server only. */
  allowedOrigins: string[];
};

export type ApiKey = { keyId: string; partner: Partner; scopes: Scope[]; live: boolean };

export type StoredQuote = {
  id: string;
  partnerId: string;
  reference: string | null;
  createdAt: string;
  validUntil: string;
  request: unknown;
  response: unknown;
};

export type BookingRequest = {
  id: string;
  partnerId: string;
  quoteId: string;
  status: "received" | "in_review" | "confirmed" | "declined";
  leadName: string;
  leadEmail: string;
  note: string | null;
  createdAt: string;
};

/** Everything the API keeps. D1 in production (d1-store.ts), memory in tests and local runs (memory-store.ts). */
export interface Store {
  findKey(keyHash: string): Promise<ApiKey | null>;
  /** Counts one request for the key in this minute and this day, and returns the totals after it. */
  hit(keyId: string, minute: number, day: string, countsAsQuote: boolean): Promise<{ minute: number; dayQuotes: number }>;
  saveQuote(q: StoredQuote): Promise<void>;
  getQuote(id: string, partnerId: string): Promise<StoredQuote | null>;
  saveBooking(b: BookingRequest): Promise<void>;
  getBooking(id: string, partnerId: string): Promise<BookingRequest | null>;
  getIdempotent(partnerId: string, key: string): Promise<{ status: number; body: string } | null>;
  putIdempotent(partnerId: string, key: string, status: number, body: string): Promise<void>;
}

/** The compiled catalogue the consumer site serves, read-only. */
export interface Catalogue {
  core(): Promise<CoreBundle>;
  routes(): Promise<Route[]>;
  visaRules(): Promise<VisaRule[]>;
  destination(slug: string): Promise<DestinationBundle | null>;
}

export type Deps = {
  store: Store;
  catalogue: Catalogue;
  now?: () => Date;
  /** Where booking requests are announced; absent means they are only stored. */
  notify?: (b: BookingRequest, partner: Partner) => Promise<void>;
};
