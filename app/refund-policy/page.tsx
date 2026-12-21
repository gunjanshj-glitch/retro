import type { Metadata } from "next";
import { policy } from "@retro/core/legal";
import { PolicyPage } from "@/components/legal/PolicyBody";

// The words live in packages/core/legal/policies.ts, shared with the phone app.
const doc = policy("refund-policy")!;

export const metadata: Metadata = { title: doc.metaTitle, description: doc.description, alternates: { canonical: "/refund-policy" } };

export default function RefundPolicyPage() {
  return <PolicyPage doc={doc} />;
}
