export * from "./types";
export * from "./inline";
export { POLICIES } from "./policies";
import { POLICIES } from "./policies";
import type { PolicyDoc } from "./types";

export function policy(slug: string): PolicyDoc | undefined {
  return POLICIES.find((p) => p.slug === slug);
}

/** The related-policies list, in the website's order (components/legal/PolicyFooter). */
export const RELATED_POLICIES = [
  { slug: "terms", label: "Terms & Conditions" },
  { slug: "payment-policy", label: "Payment Policy" },
  { slug: "cancellation-policy", label: "Cancellation Policy" },
  { slug: "refund-policy", label: "Claims & Refund Policy" },
  { slug: "privacy", label: "Privacy Policy" },
] as const;
