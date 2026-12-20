/** Responses: JSON bodies, RFC 9457 problem details for errors, and the headers every response carries. */

export function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", ...headers },
  });
}

/** An error a partner can act on: a stable `type`, a short `title`, a `detail`, and per-field `errors` where useful. */
export class Problem extends Error {
  constructor(
    public status: number,
    public type: string,
    public title: string,
    public detail?: string,
    public errors?: { field: string; message: string }[],
    public headers: Record<string, string> = {},
  ) {
    super(title);
  }
}

export function problem(p: Problem, requestId: string): Response {
  return new Response(
    JSON.stringify({
      type: `https://api.retroholidays.in/problems/${p.type}`,
      title: p.title,
      status: p.status,
      ...(p.detail ? { detail: p.detail } : {}),
      ...(p.errors?.length ? { errors: p.errors } : {}),
      requestId,
    }),
    { status: p.status, headers: { "content-type": "application/problem+json", ...p.headers } },
  );
}

export const MAX_BODY_BYTES = 32 * 1024;

export async function readJson(request: Request): Promise<unknown> {
  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) throw new Problem(413, "body-too-large", "Request body too large", `At most ${MAX_BODY_BYTES} bytes.`);
  try {
    return JSON.parse(text);
  } catch {
    throw new Problem(400, "invalid-json", "Body is not valid JSON");
  }
}

/** SHA-256 hex of a string, for API key hashes. */
export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** A short, sortable, unguessable id: a prefix, the time, and random characters. */
export function newId(prefix: string, now: Date): string {
  const time = now.getTime().toString(36).padStart(9, "0");
  const random = crypto.randomUUID().replace(/-/g, "").slice(0, 16);
  return `${prefix}_${time}${random}`;
}
