/**
 * Where a link inside a policy goes on the phone: another policy opens natively, anything else on the site opens in
 * the browser, and phone, email and WhatsApp links go to those apps. Kept free of React Native for tests.
 */
import { POLICIES } from "@retro/core/legal";

export type PolicyLinkTarget = { kind: "policy"; slug: string } | { kind: "external"; url: string };

export function policyLinkTarget(href: string, siteUrl: string): PolicyLinkTarget {
  if (href.startsWith("/")) {
    const slug = href.slice(1).split(/[?#]/)[0];
    if (POLICIES.some((p) => p.slug === slug)) return { kind: "policy", slug };
    return { kind: "external", url: `${siteUrl.replace(/\/$/, "")}${href}` };
  }
  return { kind: "external", url: href };
}
