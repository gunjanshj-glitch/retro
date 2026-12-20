import { describe, expect, it } from "vitest";
import { routeForPush } from "../../mobile/src/lib/push-route";

/** A tapped notification opens the trip or request it is about, on the right side of the conversation. */
describe("push tap routing", () => {
  it("opens the traveller's trip for quote and payment news", () => {
    for (const kind of ["quote_ready", "quote_expiring", "quote_expired", "payment", "closed"])
      expect(routeForPush({ kind, requestId: "REQ-1" }, false)).toBe("/trip/REQ-1");
  });
  it("opens the request for staff, and a message on whichever side the reader is", () => {
    expect(routeForPush({ kind: "request_new", requestId: "REQ-1" }, true)).toBe("/staff/REQ-1");
    expect(routeForPush({ kind: "message", requestId: "REQ-1" }, true)).toBe("/staff/REQ-1");
    expect(routeForPush({ kind: "message", requestId: "REQ-1" }, false)).toBe("/trip/REQ-1");
    expect(routeForPush({ kind: "lead", requestId: null }, true)).toBe("/staff/leads");
  });
  it("goes nowhere it should not: staff news for a traveller, a missing or odd id, unknown kinds", () => {
    expect(routeForPush({ kind: "request_new", requestId: "REQ-1" }, false)).toBeNull();
    expect(routeForPush({ kind: "lead" }, false)).toBeNull();
    expect(routeForPush({ kind: "quote_ready" }, false)).toBeNull();
    expect(routeForPush({ kind: "quote_ready", requestId: "../../admin" }, false)).toBeNull();
    expect(routeForPush({ kind: "something_new", requestId: "REQ-1" }, false)).toBeNull();
    expect(routeForPush(null, false)).toBeNull();
  });
});
