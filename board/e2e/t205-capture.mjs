#!/usr/bin/env node
// T205: the app icon, before (main's board/public) and after (this branch's), drawn by Chromium from the files the board
// serves, at 1x so a pixel is a pixel:
//   icon-512 and apple-touch-180 at their own size; maskable-512 with the safe-zone circle (40% of the side from the
//   centre) drawn over it; favicon-32 and favicon-16: favicon.svg drawn at 32 and 16 px (as a tab draws it), shown
//   enlarged (8x and 16x, nearest neighbour) on a dark and a light tab ground, with the real-size icon beside each.
// Checks, each tag: every pixel of the maskable icon outside the safe zone is the tile (no ring ink there).
//   node e2e/t205-capture.mjs <before public dir> <after public dir> <out>
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

const [beforeArg, afterArg, outArg] = process.argv.slice(2);
if (!beforeArg || !afterArg || !outArg) { console.error('usage: t205-capture.mjs <before public> <after public> <out>'); process.exit(2); }
const out = path.resolve(outArg);
fs.mkdirSync(out, { recursive: true });
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
const data = (dir, f, type) => `data:${type};base64,${fs.readFileSync(path.join(dir, f)).toString('base64')}`;
const results = [];

const b = await chromium.launch({ executablePath: exe, headless: true });
try {
  for (const [tag, dir] of [['before', path.resolve(beforeArg)], ['after', path.resolve(afterArg)]]) {
    const ctx = await b.newContext({ viewport: { width: 1200, height: 900 }, deviceScaleFactor: 1 });
    const p = await ctx.newPage();
    const icons = {
      i512: data(dir, 'icon-512.png', 'image/png'), i180: data(dir, 'apple-touch-icon.png', 'image/png'),
      mask: data(dir, 'icon-maskable-512.png', 'image/png'), svg: data(dir, 'favicon.svg', 'image/svg+xml'),
    };
    await p.setContent(`<!doctype html><style>body{margin:0;background:#808080}div{display:inline-block}canvas,img{display:block}</style>
      <div id="f512"><img src="${icons.i512}" width="512" height="512"></div>
      <div id="f180"><img src="${icons.i180}" width="180" height="180"></div>
      <div id="fmask"><canvas id="cm" width="512" height="512"></canvas></div>
      <div id="f32"><canvas id="c32"></canvas></div><div id="f16"><canvas id="c16"></canvas></div>`);
    const outside = await p.evaluate(async ({ mask, svg }) => {
      const load = src => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = src; });
      // the maskable icon, its safe zone drawn over a copy; the check reads the untouched pixels first
      const m = await load(mask), cm = document.getElementById('cm'), g = cm.getContext('2d');
      g.drawImage(m, 0, 0);
      const px = g.getImageData(0, 0, 512, 512).data;
      let bad = 0, maxLum = 0;
      for (let y = 0; y < 512; y++) for (let x = 0; x < 512; x++) {
        if (Math.hypot(x + 0.5 - 256, y + 0.5 - 256) <= 0.4 * 512) continue;
        const k = (y * 512 + x) * 4, lum = (px[k] + px[k + 1] + px[k + 2]) / 3;
        maxLum = Math.max(maxLum, lum); if (lum > 70) bad++;
      }
      g.strokeStyle = '#ff3b30'; g.lineWidth = 2; g.setLineDash([8, 6]);
      g.beginPath(); g.arc(256, 256, 0.4 * 512, 0, 2 * Math.PI); g.stroke();
      // the favicon at tab size, enlarged nearest-neighbour on a dark and a light tab ground, the real size beside
      const s = await load(svg);
      for (const [n, z] of [[32, 8], [16, 16]]) {
        const tiny = document.createElement('canvas'); tiny.width = tiny.height = n;
        tiny.getContext('2d').drawImage(s, 0, 0, n, n);
        const c = document.getElementById('c' + n), pad = 24, big = n * z;
        c.width = 2 * (big + pad * 3 + n); c.height = big + 2 * pad;
        const h = c.getContext('2d'); h.imageSmoothingEnabled = false;
        for (const [i, ground] of [[0, '#202124'], [1, '#f1f3f4']]) {
          const x0 = i * (big + pad * 3 + n);
          h.fillStyle = ground; h.fillRect(x0, 0, big + pad * 3 + n, c.height);
          h.drawImage(tiny, x0 + pad, pad, big, big);
          h.drawImage(tiny, x0 + pad * 2 + big, pad + (big - n) / 2);
        }
      }
      return { bad, maxLum };
    }, icons);
    results.push(`${outside.bad === 0 ? 'PASS' : 'FAIL'} ${tag}: the maskable icon has no ring ink outside the safe zone (${outside.bad} bright pixels; the brightest there ${outside.maxLum.toFixed(0)}/255)`);
    for (const [id, name] of [['f512', 'icon-512'], ['f180', 'apple-touch-180'], ['fmask', 'maskable-512'], ['f32', 'favicon-32'], ['f16', 'favicon-16']]) {
      await p.locator('#' + id).screenshot({ path: `${out}/${name}-${tag}.png` });
      results.push(`INFO ${tag}: ${name}-${tag}.png`);
    }
    await ctx.close();
  }
} finally { await b.close(); }
console.log(results.join('\n'));
process.exit(results.some(r => r.startsWith('FAIL')) ? 1 : 0);
