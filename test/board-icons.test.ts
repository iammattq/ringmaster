// T68: the board's app icon. The Home Screen label is "Ringmaster"; the manifest and index.html name every icon file,
// each file has its stated size, and the PNGs carry no alpha (iOS fills transparency with black). The PNGs are drawn
// from board/icon/ringmaster.svg by board/icons.mjs.
import { describe, expect, it } from "vitest";
import fs from "node:fs";

// reads: board/index.html board/public board/icon board/src/ly1/board.css
const B = new URL("../board/", import.meta.url);
const read = (p: string) => fs.readFileSync(new URL(p, B));
const html = read("index.html").toString();
const manifest = JSON.parse(read("public/manifest.webmanifest").toString());

/** A PNG's width, height, colour type (2 = RGB, 6 = RGBA) and its chunk types. */
function png(buf: Buffer) {
  expect(buf.subarray(1, 4).toString()).toBe("PNG");
  const chunks: string[] = [];
  for (let o = 8; o < buf.length; o += 12 + buf.readUInt32BE(o)) chunks.push(buf.toString("latin1", o + 4, o + 8));
  return { size: `${buf.readUInt32BE(16)}x${buf.readUInt32BE(20)}`, colourType: buf[25], chunks };
}

describe("the board's app icon (T68)", () => {
  it("is labelled Ringmaster on the Home Screen", () => {
    expect(manifest.short_name).toBe("Ringmaster");
    expect(html).toContain('<meta name="apple-mobile-web-app-title" content="Ringmaster" />');
  });

  it("links the touch icon and the favicon, and both files exist", () => {
    expect(html).toContain('<link rel="apple-touch-icon" href="/apple-touch-icon.png" />');
    expect(html).toContain('<link rel="icon" href="/favicon.svg" type="image/svg+xml" />');
    for (const href of html.matchAll(/<link rel="[^"]*" href="\/([^"]+)"/g)) expect(fs.existsSync(new URL("public/" + href[1], B))).toBe(true);
    expect(read("public/favicon.svg").toString()).toMatch(/^<svg [^>]*viewBox="0 0 1024 1024"/);
  });

  it("names each icon at its real size, opaque, with a maskable 512", () => {
    const want = [["/icon-192.png", "192x192"], ["/icon-512.png", "512x512"], ["/icon-maskable-512.png", "512x512"], ["/apple-touch-icon.png", "180x180"]];
    expect(manifest.icons.map((i: any) => [i.src, i.sizes])).toEqual(expect.arrayContaining(want));
    expect(manifest.icons.find((i: any) => i.purpose === "maskable")?.src).toBe("/icon-maskable-512.png");
    for (const i of manifest.icons) {
      const p = png(read("public" + i.src));
      expect(p.size).toBe(i.sizes);
      expect(p.colourType).toBe(2);
      expect(p.chunks).not.toContain("tRNS");
    }
  });

  it("keeps the ring inside the maskable safe zone (40% of the side from the centre)", () => {
    const svg = read("icon/ringmaster.svg").toString();
    const r = Number(svg.match(/<circle [^>]*\br="([\d.]+)"/)![1]);
    const w = Number(svg.match(/stroke-width="([\d.]+)"/)![1]);
    expect(r + w / 2).toBeLessThanOrEqual(0.4 * 1024);
    // full bleed: the background fills the square
    expect(svg).toMatch(/<rect width="1024" height="1024" fill=/);
  });

  it("is the header's thin ring in the word mark's cream on Cobalt Warm dark's near-black (T205)", () => {
    const svg = read("icon/ringmaster.svg").toString();
    const css = read("src/ly1/board.css").toString();
    const cream = css.match(/--rm-wordmark: (#[0-9a-f]{6})/)![1];
    expect(svg).toContain(`stroke="${cream}"`);
    // the tile: surface-component at the top to surface-canvas, Cobalt Warm dark's
    expect(svg).toContain('stop-color="#2d2a26"');
    expect(svg).toContain('stop-color="#0e0d09"');
    // the header's weight: a 1.5 px stroke on the 1.25rem (20 px) logo, whose ring is r 6.5 of 16
    const r = Number(svg.match(/<circle [^>]*\br="([\d.]+)"/)![1]);
    const w = Number(svg.match(/stroke-width="([\d.]+)"/)![1]);
    expect(w / r).toBeCloseTo(1.5 / (6.5 * 20 / 16), 2);
    // the favicon is the source as drawn
    expect(read("public/favicon.svg").toString()).toBe(svg);
  });
});
