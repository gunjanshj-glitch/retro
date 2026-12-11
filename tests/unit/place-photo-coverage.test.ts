import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { getPlaceInfo } from "../../lib/place-images";

describe("place photo coverage", () => {
  it("gives every destination-page place a photo, so no card is an empty placeholder", () => {
    const dir = path.join(process.cwd(), "content", "destinations");
    const without: string[] = [];
    for (const f of readdirSync(dir).filter((x) => x.endsWith(".json"))) {
      const dest = JSON.parse(readFileSync(path.join(dir, f), "utf8"));
      for (const m of dest.map?.markers ?? []) if (!getPlaceInfo(dest.slug, m.name).image) without.push(`${dest.slug}/${m.name}`);
    }
    expect(without).toEqual([]);
  });

  it("credits hot-linked photos with their real source", () => {
    const info = getPlaceInfo("india", "Auli");
    expect(info.image).toBeTruthy();
    expect(info.credit).toMatch(/^Photo: .+ · .+, (Wikipedia|Wikimedia Commons|Openverse)$/);
  });
});
