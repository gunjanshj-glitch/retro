import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { existsSync } from "node:fs";
import { POLICIES, RELATED_POLICIES, parseInline, plainText, policy } from "@retro/core/legal";
import { policyLinkTarget } from "../../mobile/src/features/legal/links";

vi.mock("@/components/ui/NavBar", () => ({ NavBar: () => null }));
vi.mock("@/components/ui/Footer", () => ({ Footer: () => null }));

const inlines = (b: (typeof POLICIES)[number]["blocks"][number]): string[] =>
  "h" in b ? [] : "p" in b ? [b.p] : "ul" in b ? b.ul : "ol" in b ? b.ol : [...b.table.head, ...b.table.rows.flat()];

describe("shared policies", () => {
  it("parses the inline markup", () => {
    expect(parseInline("a **b [c](/terms)** d\ne")).toEqual([
      { text: "a " },
      { bold: [{ text: "b " }, { link: [{ text: "c" }], href: "/terms" }] },
      { text: " d" },
      { br: true },
      { text: "e" },
    ]);
    expect(plainText("See [our terms](/terms).")).toBe("See our terms.");
  });

  it("every policy has a page on the site, and no markup leaks into the words", () => {
    for (const doc of POLICIES) {
      expect(existsSync(`app/${doc.slug}/page.tsx`)).toBe(true);
      for (const b of doc.blocks) for (const s of inlines(b)) expect(plainText(s)).not.toMatch(/\*\*|\]\(|\[/);
    }
  });

  it("every internal link points at a real page", () => {
    for (const doc of POLICIES)
      for (const b of doc.blocks)
        for (const s of inlines(b))
          for (const m of s.matchAll(/\]\((\/[^)]*)\)/g)) expect(existsSync(`app${m[1].split(/[?#]/)[0]}/page.tsx`), `${doc.slug} → ${m[1]}`).toBe(true);
    for (const r of RELATED_POLICIES) expect(policy(r.slug)).toBeDefined();
  });

  it("the phone opens policies natively and everything else outside", () => {
    expect(policyLinkTarget("/terms", "https://retroholidays.in")).toEqual({ kind: "policy", slug: "terms" });
    expect(policyLinkTarget("/contact", "https://retroholidays.in/")).toEqual({ kind: "external", url: "https://retroholidays.in/contact" });
    expect(policyLinkTarget("mailto:info@retroholidays.in", "https://x")).toEqual({ kind: "external", url: "mailto:info@retroholidays.in" });
  });

  it("each website page renders every block's words", async () => {
    for (const doc of POLICIES) {
      const mod = await import(`@/app/${doc.slug}/page`);
      const html = renderToStaticMarkup(mod.default())
        .replace(/<br\/>/g, "\n")
        .replace(/<[^>]+>/g, "")
        .replace(/&amp;/g, "&")
        .replace(/&#x27;/g, "'")
        .replace(/&quot;/g, '"');
      expect(mod.metadata.title).toBe(doc.metaTitle);
      for (const b of doc.blocks) {
        const words = "h" in b ? [b.h] : inlines(b).map(plainText);
        for (const w of words) expect(html, `${doc.slug}: ${w.slice(0, 40)}`).toContain(w);
      }
      if (doc.related) expect(html).toContain("Related policies");
    }
  });
});
