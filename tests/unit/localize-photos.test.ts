import { describe, expect, it } from "vitest";
import { isLink, localName } from "../../scripts/localize-photos";

describe("localize-photos", () => {
  it("names a copy by the link it came from, the same every time", () => {
    const u = "https://upload.wikimedia.org/x/500px-a.jpg";
    expect(localName(u)).toBe(localName(u));
    expect(localName(u)).toMatch(/^[0-9a-f]{16}\.webp$/);
    expect(localName(u)).not.toBe(localName(u + "?b"));
  });
  it("tells links from files we already host", () => {
    expect(isLink("https://x/y.jpg")).toBe(true);
    expect(isLink("/photos/abc.webp")).toBe(false);
    expect(isLink(undefined)).toBe(false);
  });
});
