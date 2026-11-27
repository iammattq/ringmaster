#!/usr/bin/env node
// T68: renders the board's icons into public/ from icon/ringmaster.svg (node board/icons.mjs; the outputs are
// committed). The header's three-arc ring on a soft dark gradient, full bleed and opaque: iOS rounds the corners itself
// and fills any transparency with black. T205: the ring is the word mark's dark cream (--rm-wordmark, #f5e9cf) at the
// header's weight (1.5 px on a 20 px ring of r 6.5/16: stroke 55.4 at r 300), on Cobalt Warm dark's surfaces (the
// gradient from surface-component #2d2a26 to surface-canvas #0e0d09); it still reads at 16 px, so no thickening. The ring's outer edge is 34% of the side from the centre,
// inside the maskable safe zone (40%), so one drawing serves both purposes. Needs rsvg-convert and ImageMagick.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const here = path.dirname(new URL(import.meta.url).pathname);
const src = path.join(here, "icon", "ringmaster.svg");
const out = (f) => path.join(here, "public", f);

for (const [name, size] of [["apple-touch-icon.png", 180], ["icon-192.png", 192], ["icon-512.png", 512], ["icon-maskable-512.png", 512]]) {
  const png = execFileSync("rsvg-convert", ["-w", String(size), "-h", String(size), src]);
  // drop the alpha channel: 8-bit RGB, no tRNS
  execFileSync("magick", ["png:-", "-background", "#0e0d09", "-alpha", "remove", "-alpha", "off", "-strip", `PNG24:${out(name)}`], { input: png });
}
fs.copyFileSync(src, out("favicon.svg"));
console.log("icons written to board/public/");
