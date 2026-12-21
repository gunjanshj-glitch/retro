/** A policy page as data. Inline strings use the markup in ./inline.ts. */
export type PolicyBlock =
  | { h: string }
  | { p: string }
  | { ul: string[] }
  | { ol: string[] }
  | { table: { head: string[]; rows: string[][] } };

export type PolicySlug = "privacy" | "terms" | "payment-policy" | "cancellation-policy" | "refund-policy" | "data-deletion";

export type PolicyDoc = {
  slug: PolicySlug;
  title: string;
  /** "Last updated" as shown, e.g. "14 October 2026". */
  updated: string;
  metaTitle: string;
  description: string;
  /** Ends with the related-policies list and company contact block. */
  related: boolean;
  blocks: PolicyBlock[];
};
