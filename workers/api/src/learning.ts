/**
 * The agency's corrections, kept so the planner can learn from them (packages/core/atlas/engine/learning.ts).
 *
 * Written when the agency sends a final quote; read by the planner (public, records only: no names,
 * emails or request ids) and by the admin, who can see every lesson and delete a bad one.
 */
import type { Env } from "./http";
import { badRequest, json, notFound } from "./http";
import { getAdminUser } from "./admin";
import { clientIp, overLimit } from "./rate-limit";
import { extractLearning, LEARNING_VERSION, type LearningRecord } from "@retro/core/atlas/engine/learning";
import type { Quotation, QuoteRequest } from "@retro/core/atlas/engine/types";

const PLACE_RE = /^[a-z0-9-]{1,60}$/;
/** Most recent lessons scanned per lookup. Matching happens here, in memory: the table stays small. */
const SCAN_LIMIT = 500;
const RETURN_LIMIT = 120;

function forbidden() {
  return json({ error: "Admins only." }, { status: 403 });
}

/** Saves (or replaces) the lesson for a request when its quote is sent. Never throws: a failure here must not undo a send. */
export async function recordLearning(
  env: Env,
  args: { requestId: string; revisionId: string; createdBy: string; request: QuoteRequest; quotation: Quotation; packageInr: number },
): Promise<void> {
  try {
    const record = extractLearning(args.request, args.quotation, args.packageInr, new Date().toISOString());
    if (!record.placeIds.length) return;
    const placeKey = [...record.placeIds].sort().join(",");
    await env.DB.batch([
      env.DB.prepare(`DELETE FROM quote_learning WHERE request_id = ?`).bind(args.requestId),
      env.DB.prepare(
        `INSERT INTO quote_learning (id, created_at, request_id, revision_id, created_by, place_key, record) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).bind(crypto.randomUUID(), record.createdAt, args.requestId, args.revisionId, args.createdBy, placeKey, JSON.stringify(record)),
    ]);
  } catch (error) {
    console.error("Recording what the agency changed failed; the quote was still sent", error);
  }
}

/** GET /learning?places=a,b,c — lessons from trips sharing at least one of these stops. */
export async function handleGetLearning(request: Request, env: Env): Promise<Response> {
  const ip = clientIp(request) ?? "unknown";
  if (await overLimit(env, "learning", ip, 120, 60)) return json({ error: "Too many requests." }, { status: 429 });
  const places = (new URL(request.url).searchParams.get("places") ?? "").split(",").map((p) => p.trim()).filter(Boolean);
  if (!places.length || places.length > 15 || !places.every((p) => PLACE_RE.test(p))) return badRequest("places must be 1-15 place ids.");
  const rows = await env.DB.prepare(`SELECT place_key, record FROM quote_learning ORDER BY created_at DESC LIMIT ?`).bind(SCAN_LIMIT).all<{ place_key: string; record: string }>();
  const wanted = new Set(places);
  const records: LearningRecord[] = [];
  for (const row of rows.results ?? []) {
    if (!row.place_key.split(",").some((p) => wanted.has(p))) continue;
    try {
      const rec = JSON.parse(row.record) as LearningRecord;
      if (rec.version === LEARNING_VERSION) records.push(rec);
    } catch {
      /* a row that no longer parses teaches nothing */
    }
    if (records.length >= RETURN_LIMIT) break;
  }
  return json({ records }, { headers: { "cache-control": "private, max-age=60" } });
}

/** GET /admin/learning — every lesson, newest first, with who sent the quote it came from. */
export async function handleAdminListLearning(request: Request, env: Env): Promise<Response> {
  if (!(await getAdminUser(request, env))) return forbidden();
  const rows = await env.DB.prepare(
    `SELECT l.id, l.created_at, l.request_id, l.created_by, l.place_key, l.record, r.destination_summary
       FROM quote_learning l LEFT JOIN quotation_request r ON r.id = l.request_id
      ORDER BY l.created_at DESC LIMIT 200`,
  ).all<{ id: string; created_at: string; request_id: string; created_by: string | null; place_key: string; record: string; destination_summary: string | null }>();
  return json({
    lessons: (rows.results ?? []).map((r) => {
      let rec: LearningRecord | null = null;
      try { rec = JSON.parse(r.record) as LearningRecord; } catch { /* shown as unreadable */ }
      return {
        id: r.id, createdAt: r.created_at, requestId: r.request_id, createdBy: r.created_by,
        destinations: r.destination_summary ?? r.place_key, record: rec,
      };
    }),
  });
}

/** DELETE /admin/learning/:id — forget a lesson (a one-off deal that should not shape other quotes). */
export async function handleAdminDeleteLearning(id: string, request: Request, env: Env): Promise<Response> {
  if (!(await getAdminUser(request, env))) return forbidden();
  const res = await env.DB.prepare(`DELETE FROM quote_learning WHERE id = ?`).bind(id).run();
  if (!res.meta.changes) return notFound("No such lesson.");
  return json({ ok: true });
}
