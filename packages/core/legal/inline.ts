/**
 * The policies' inline markup: **bold**, [text](href) and "\n" for a line break. Nothing else, so the text
 * itself must not contain "*", "[" or "]" (a test checks every policy).
 */
export type InlineNode = { text: string } | { bold: InlineNode[] } | { link: InlineNode[]; href: string } | { br: true };

const TOKEN = /\*\*(.+?)\*\*|\[([^\]]+)\]\(([^)\s]+)\)|\n/g;

export function parseInline(src: string): InlineNode[] {
  const out: InlineNode[] = [];
  let last = 0;
  for (const m of src.matchAll(TOKEN)) {
    if (m.index > last) out.push({ text: src.slice(last, m.index) });
    if (m[1] !== undefined) out.push({ bold: parseInline(m[1]) });
    else if (m[2] !== undefined) out.push({ link: parseInline(m[2]), href: m[3] });
    else out.push({ br: true });
    last = m.index + m[0].length;
  }
  if (last < src.length) out.push({ text: src.slice(last) });
  return out;
}

/** The words alone, for search, accessibility labels and tests. */
export function plainText(src: string): string {
  return parseInline(src)
    .map(function flat(n: InlineNode): string {
      if ("text" in n) return n.text;
      if ("br" in n) return "\n";
      return ("bold" in n ? n.bold : n.link).map(flat).join("");
    })
    .join("");
}
