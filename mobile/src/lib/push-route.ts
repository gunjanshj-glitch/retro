/**
 * Where a tapped notification opens (docs/mobile/07). The backend sends only a kind and a request id; the detail is
 * fetched on the screen. Pure, so it is shared by the app and its tests.
 */
const TRAVELLER = new Set(["quote_ready", "quote_expiring", "quote_expired", "payment", "closed"]);
const STAFF = new Set(["request_new", "changes_requested", "accepted", "declined", "withdrawn", "waiting"]);
const ID = /^[A-Za-z0-9-]{1,64}$/;

export function routeForPush(data: unknown, isStaff: boolean): string | null {
  if (!data || typeof data !== "object") return null;
  const { kind, requestId } = data as { kind?: unknown; requestId?: unknown };
  if (typeof kind !== "string") return null;
  if (kind === "lead") return isStaff ? "/staff/leads" : null;
  const id = typeof requestId === "string" && ID.test(requestId) ? requestId : null;
  if (!id) return null;
  // A message goes to whichever side of the conversation this person is on.
  if (kind === "message") return isStaff ? `/staff/${id}` : `/trip/${id}`;
  if (STAFF.has(kind)) return isStaff ? `/staff/${id}` : null;
  if (TRAVELLER.has(kind)) return `/trip/${id}`;
  return null;
}
