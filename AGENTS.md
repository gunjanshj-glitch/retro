<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# Logo: do not replace

The owner's logo is `public/brand/logo-full.png` (uploaded by the owner; white letters, for dark backgrounds).
`public/brand/logo-ink.png`, which the site shows, must be made **from that file** by turning only the white
letters dark. Never redraw it, take it from `public/brand/source/`, or swap either file in a redesign without
the owner's say-so. `tests/unit/brand-logo.test.ts` fails if the two stop matching.
