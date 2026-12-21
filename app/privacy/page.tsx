import type { Metadata } from "next";
import { policy } from "@retro/core/legal";
import { PolicyPage } from "@/components/legal/PolicyBody";

// The words live in packages/core/legal/policies.ts, shared with the phone app.
const doc = policy("privacy")!;

export const metadata: Metadata = { title: doc.metaTitle, description: doc.description };

export default function PrivacyPage() {
  return <PolicyPage doc={doc} />;
}
