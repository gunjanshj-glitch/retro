import Link from "next/link";
import type { ReactNode } from "react";
import { parseInline, type InlineNode, type PolicyDoc } from "@retro/core/legal";
import { LegalPage } from "./LegalPage";
import { PolicyFooter } from "./PolicyFooter";

function nodes(list: InlineNode[]): ReactNode[] {
  return list.map((n, i) => {
    if ("text" in n) return n.text;
    if ("br" in n) return <br key={i} />;
    if ("bold" in n) return <strong key={i}>{nodes(n.bold)}</strong>;
    return n.href.startsWith("/") ? (
      <Link key={i} href={n.href}>
        {nodes(n.link)}
      </Link>
    ) : (
      <a key={i} href={n.href}>
        {nodes(n.link)}
      </a>
    );
  });
}
const inline = (src: string) => nodes(parseInline(src));

/** A policy page from @retro/core/legal: the same words the phone shows. */
export function PolicyPage({ doc }: { doc: PolicyDoc }) {
  return (
    <LegalPage title={doc.title} updated={doc.updated}>
      {doc.blocks.map((b, i) => {
        if ("h" in b) return <h2 key={i}>{b.h}</h2>;
        if ("p" in b) return <p key={i}>{inline(b.p)}</p>;
        if ("ul" in b) return <ul key={i}>{b.ul.map((li, j) => <li key={j}>{inline(li)}</li>)}</ul>;
        if ("ol" in b)
          return (
            <ol key={i} className="list-decimal space-y-2">
              {b.ol.map((li, j) => <li key={j}>{inline(li)}</li>)}
            </ol>
          );
        return (
          <div key={i} className="overflow-x-auto rounded-2xl border border-[var(--line)] bg-[var(--card)] shadow-[var(--shadow-sm)]">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-[var(--line)] bg-[var(--surface)] text-[var(--ink)]">
                  {b.table.head.map((h, j) => <th key={j} className="px-4 py-3 font-semibold">{inline(h)}</th>)}
                </tr>
              </thead>
              <tbody>
                {b.table.rows.map((row, r) => (
                  <tr key={r} className="border-b border-[var(--line)] last:border-b-0">
                    {row.map((cell, j) => <td key={j} className={j === 0 ? "px-4 py-3 font-medium text-[var(--ink)]" : "px-4 py-3 tabular-nums"}>{inline(cell)}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      })}
      {doc.related ? <PolicyFooter current={`/${doc.slug}`} /> : null}
    </LegalPage>
  );
}
