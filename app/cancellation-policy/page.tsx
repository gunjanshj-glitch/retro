import type { Metadata } from "next";
import { policy } from "@retro/core/legal";
import { PolicyPage } from "@/components/legal/PolicyBody";

// The words live in packages/core/legal/policies.ts, shared with the phone app.
const doc = policy("cancellation-policy")!;

export const metadata: Metadata = { title: doc.metaTitle, description: doc.description, alternates: { canonical: "/cancellation-policy" } };

export default function CancellationPolicyPage() {
  return <PolicyPage doc={doc} />;
}
