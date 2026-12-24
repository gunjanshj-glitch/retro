import { readFileSync } from "node:fs";
import { inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";

/** Decodes an 8-bit RGBA, non-interlaced PNG (what the brand files are) into pixels. */
function readPng(path: string) {
  const buf = readFileSync(path);
  let pos = 8;
  let width = 0, height = 0, colorType = 0;
  const idat: Buffer[] = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString("ascii", pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (type === "IHDR") { width = data.readUInt32BE(0); height = data.readUInt32BE(4); colorType = data[9]; }
    if (type === "IDAT") idat.push(data);
    pos += 12 + len;
  }
  const bpp = colorType === 6 ? 4 : 3;
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * bpp;
  const out = Buffer.alloc(height * stride);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)];
    for (let x = 0; x < stride; x++) {
      const v = raw[y * (stride + 1) + 1 + x];
      const a = x >= bpp ? out[y * stride + x - bpp] : 0;
      const b = y > 0 ? out[(y - 1) * stride + x] : 0;
      const c = x >= bpp && y > 0 ? out[(y - 1) * stride + x - bpp] : 0;
      const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
      const pred = [0, a, b, (a + b) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : c][f];
      out[y * stride + x] = (v + pred) & 255;
    }
  }
  return { width, height, bpp, px: out };
}

/** Average colour of the coloured (paper plane) pixels; the letters are neutral and left out. */
function planeColour(path: string) {
  const { width, height, bpp, px } = readPng(path);
  let r = 0, g = 0, b = 0, n = 0;
  for (let i = 0; i < width * height; i++) {
    const [R, G, B] = [px[i * bpp], px[i * bpp + 1], px[i * bpp + 2]];
    const A = bpp === 4 ? px[i * bpp + 3] : 255;
    if (A > 200 && Math.max(R, G, B) - Math.min(R, G, B) > 40) { r += R; g += G; b += B; n++; }
  }
  return [r / n, g / n, b / n];
}

describe("site logo", () => {
  it("is the owner's uploaded logo (logo-full.png), not other artwork", () => {
    const owner = planeColour("public/brand/logo-full.png");
    const site = planeColour("public/brand/logo-ink.png");
    owner.forEach((v, i) => expect(Math.abs(v - site[i])).toBeLessThan(12));
  });
});
