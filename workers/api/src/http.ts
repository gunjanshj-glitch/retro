/**
 * The backend Worker's environment contract.
 *
 * Everything except `DB` is optional, and the Worker degrades rather than
 * failing when one is absent: with no upstream API keys the live-rate endpoint
 * returns an empty result and the quotation falls back to its compiled
 * baseline, exactly as it does today.
 */
export type Env = {
  /** D1: enquiries, saved quotes, accounts and final-approval requests. The
   *  only genuinely stateful dependency. */
  DB: D1Database;

  /** SerpApi key for Google Flights: the exact fare for the traveller's own route, dates and cabin. Optional. */
  SERP_API?: string;
  /** Cap on billed Google Flights searches per day, across all visitors. Defaults to 300. */
  SERP_DAILY_LIMIT?: string;
  /** Base URL of the fli service (services/flights-fli): free Google Flights fares for Economy. Optional; with FLI_TOKEN. */
  FLI_URL?: string;
  /** Bearer token the fli service expects. */
  FLI_TOKEN?: string;
  /** Cap on fli searches per day, across all visitors. Defaults to 3000. */
  FLI_DAILY_LIMIT?: string;
  /** Travelpayouts Aviasales Data API token. Optional. */
  TRAVELPAYOUTS_TOKEN?: string;
  /** LiteAPI sandbox or production key. Optional. */
  LITEAPI_KEY?: string;
  /** Google Places API key for the live rating on the site. Optional. */
  GOOGLE_PLACES_API_KEY?: string;
  /** Place ID of the business listing; defaults to the Retro Holidays listing. */
  GOOGLE_PLACE_ID?: string;
  /** Optional KV namespace for cross-request rate caching. */
  RATE_CACHE?: KVNamespace;

  /**
   * Comma-separated origins allowed to call this Worker directly.
   *
   * In production the frontend Worker forwards `/api/*` over a service
   * binding, so the browser never makes a cross-origin call and this is only
   * needed for local development against `next dev`.
   */
  ALLOWED_ORIGINS?: string;

  /** Deployment environment name, surfaced by `/api/health`. */
  ENVIRONMENT?: string;

  /**
   * The site's own public origin (e.g. `https://retroholidays.in`), used to
   * build the OAuth `redirect_uri` and the links in review-request emails.
   * Falls back to the request's own origin when unset, which is fine for
   * local development but should always be set in production so an OAuth
   * provider's registered redirect URI never silently drifts.
   */
  PUBLIC_SITE_URL?: string;

  /** Google OAuth 2.0 web client. Both unset disables the "Continue with
   *  Google" button rather than erroring. */
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;

  /** Facebook Login app. Both unset disables the "Continue with Facebook"
   *  button rather than erroring. */
  FACEBOOK_CLIENT_ID?: string;
  FACEBOOK_CLIENT_SECRET?: string;

  /** X (Twitter) OAuth 2.0 app. Both unset hides the "Continue with X" button. */
  X_CLIENT_ID?: string;
  X_CLIENT_SECRET?: string;

  /** Mailbox a final-approval request's full JSON is sent to for manual
   *  review. Defaults to info@retroholidays.in when unset. */
  REVIEW_INBOX?: string;
  /** From-address for outgoing mail. Resend requires the sending
   *  domain to be verified in Resend; see email.ts. */
  MAIL_FROM?: string;
  /** Resend API key; without it no mail is sent (src/email.ts). */
  RESEND_API_KEY?: string;
  /** Comma-separated emails allowed into /admin. Defaults to
   *  info@retroholidays.in. Must also be a Google-signed-in account with no
   *  password — see admin.ts. */
  ADMIN_EMAILS?: string;

  /** Razorpay API key id (public; also handed to Checkout in the browser).
   *  Unset disables online payment: the pay endpoints answer 503 and the UI
   *  tells the traveller the agency will send payment details. */
  RAZORPAY_KEY_ID?: string;
  /** Razorpay API key secret. Signs order creation and verifies checkout
   *  signatures. Never leaves the Worker. */
  RAZORPAY_KEY_SECRET?: string;
  /** Secret configured on the Razorpay webhook; verifies `X-Razorpay-Signature`. */
  RAZORPAY_WEBHOOK_SECRET?: string;

  /** Mobile app gate (B5). Below `APP_MIN_VERSION` the app shows a blocking
   *  update screen. All optional; see app-config.ts. */
  APP_MIN_VERSION?: string;
  APP_LATEST_VERSION?: string;
  /** "1" switches the app to a holding page. */
  APP_MAINTENANCE?: string;
  APP_MAINTENANCE_MESSAGE?: string;
  /** Comma-separated feature flags, e.g. "chat=1,apple=0". */
  APP_FLAGS?: string;
  /** Version of the bundled catalogue the app should be running. */
  CATALOGUE_VERSION?: string;

  /** "1" lets Expo Go's `exp://` return links through the sign-in and payment allow-list. Set on dev and
   *  preview only; absent in production (app-links.ts). */
  ALLOW_EXPO_GO_REDIRECTS?: string;
  /** The app's bundle id, the audience of Sign in with Apple tokens. Unset disables Apple sign-in. */
  APPLE_BUNDLE_ID?: string;
  /** Optional Expo push security token (sent as a bearer token to Expo's push API). */
  EXPO_ACCESS_TOKEN?: string;
  /** Optional dedicated secret for hosted-payment-page tokens; falls back to one derived from the Razorpay secret. */
  PAY_TOKEN_SECRET?: string;
};


export function json(body: unknown, init: ResponseInit = {}): Response {
  return new Response(JSON.stringify(body), {
    ...init,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...(init.headers ?? {}),
    },
  });
}

/**
 * The path a route table matches against: no `/api` mount prefix and no `/v1` version segment.
 * `/api/v1/x` and `/api/x` are the same route, so a future breaking change can ship as `/v2`
 * while installed apps keep calling `/v1` for months.
 */
export function normalisePath(url: string): string {
  return new URL(url).pathname.replace(/^\/api(?:\/v1)?(?=\/|$)/, "") || "/";
}

const CODE_BY_STATUS: Record<number, string> = {
  400: "BAD_REQUEST", 401: "AUTH_REQUIRED", 403: "FORBIDDEN", 404: "NOT_FOUND", 405: "METHOD_NOT_ALLOWED",
  409: "CONFLICT", 413: "TOO_LARGE", 422: "UNPROCESSABLE", 429: "RATE_LIMITED", 500: "INTERNAL", 502: "UPSTREAM_ERROR", 503: "UNAVAILABLE",
};

/**
 * Every JSON error carries a machine-readable `code` next to the human `error`, so a client reacts to
 * `AUTH_REQUIRED` or `DRAFT_CHANGED` rather than matching English. Handlers that know a more specific
 * code set their own and are left alone.
 */
export async function withErrorCode(response: Response): Promise<Response> {
  if (response.status < 400 || !(response.headers.get("Content-Type") ?? "").includes("application/json")) return response;
  try {
    const body = (await response.clone().json()) as Record<string, unknown>;
    if (!body || typeof body !== "object" || Array.isArray(body) || "code" in body) return response;
    const code = CODE_BY_STATUS[response.status] ?? (response.status >= 500 ? "INTERNAL" : "ERROR");
    const headers = new Headers(response.headers);
    headers.delete("Content-Length");
    return new Response(JSON.stringify({ ...body, code }), { status: response.status, statusText: response.statusText, headers });
  } catch {
    return response;
  }
}

export function badRequest(message: string): Response {
  return json({ error: message }, { status: 400 });
}

export function notFound(message = "Not found"): Response {
  return json({ error: message }, { status: 404 });
}

/**
 * CORS for direct browser calls.
 *
 * Only origins named in `ALLOWED_ORIGINS` are echoed back — never `*` — because
 * these endpoints write to the database. Requests arriving over the service
 * binding from the frontend Worker are same-origin and never reach this.
 */
export function corsHeaders(request: Request, env: Env): Record<string, string> {
  const origin = request.headers.get("Origin");
  if (!origin) return {};

  const allowed = (env.ALLOWED_ORIGINS ?? "")
    .split(",")
    .map((o) => o.trim())
    .filter(Boolean);
  if (!allowed.includes(origin)) return {};

  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET,POST,DELETE,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, Idempotency-Key, X-Client",
    "Access-Control-Allow-Credentials": "true",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}

/** Reads and validates a JSON body, with a size ceiling. */
export async function readJson<T>(request: Request, maxBytes = 64 * 1024): Promise<T | null> {
  const length = Number(request.headers.get("Content-Length") ?? "0");
  if (length > maxBytes) return null;
  try {
    const text = await request.text();
    if (text.length > maxBytes) return null;
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

/** Trims a free-text field and caps its length, returning null when empty. */
export function field(value: unknown, maxLength: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim().slice(0, maxLength);
  return trimmed.length ? trimmed : null;
}

// ---------------------------------------------------------------------------
// Cookies
// ---------------------------------------------------------------------------

export const SESSION_COOKIE = "atlas_session";

/** Parses the `Cookie` header into a name -> value map. */
export function parseCookies(request: Request): Record<string, string> {
  const header = request.headers.get("Cookie");
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i === -1) continue;
    const name = part.slice(0, i).trim();
    const value = part.slice(i + 1).trim();
    if (name) out[name] = decodeURIComponent(value);
  }
  return out;
}

/** One named cookie, or null. Everything that is not the session credential reads cookies through this. */
export function readCookie(request: Request, name: string): string | null {
  return parseCookies(request)[name] ?? null;
}

/**
 * Builds a `Set-Cookie` header value for the session cookie.
 *
 * `secure` is left on by default — this Worker is only ever reached over
 * HTTPS in production (via the frontend's service binding or Cloudflare's own
 * edge), and the one place that would matter, local `next dev`, talks to the
 * Worker over plain HTTP on `localhost`, where browsers accept `Secure`
 * cookies on `localhost` as a special case.
 */
export function sessionCookie(token: string, maxAgeSeconds: number): string {
  return `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAgeSeconds}`;
}

/** Clears the session cookie on logout. */
export function clearSessionCookie(): string {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
}
