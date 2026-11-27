#!/usr/bin/env node
// T140: the thinking mark's loop as a frame strip. The mark's markup (ThinkingMark.tsx, as renderToStaticMarkup draws it:
// test/board-thinking-mark.test.ts keeps these copies the same) on a page with the board's own CSS (board.css), its
// animations paused and stepped through one loop (--rm-think) in FRAMES even steps. One PNG per mode (dark, light): a row
// at 16 px and a row at 48 px, each the still mark (the Logo, Reduce Motion's) then the frames, labelled with their time.
// Run on the PC (t140-pc.sh): node e2e/t140-frames.mjs <out>
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

const outArg = process.argv[2];
if (!outArg) { console.error('usage: t140-frames.mjs <out>'); process.exit(2); }
const out = path.resolve(outArg);
fs.mkdirSync(out, { recursive: true });
const css = fs.readFileSync(new URL('../src/ly1/board.css', import.meta.url), 'utf8');

export const MOVING = '<svg class="ic think" data-thinking="moving" viewBox="0 0 16 16" aria-hidden="true"><g class="turn"><g transform="rotate(90 8 8)"><g class="in"><path class="arc" d="M12.83 3.651A6.5 6.5 0 0 1 12.83 12.349" pathLength="1"></path></g></g><g transform="rotate(210 8 8)"><g class="in"><path class="arc" d="M12.83 3.651A6.5 6.5 0 0 1 12.83 12.349" pathLength="1"></path></g></g><g transform="rotate(330 8 8)"><g class="in"><path class="arc" d="M12.83 3.651A6.5 6.5 0 0 1 12.83 12.349" pathLength="1"></path></g></g></g><path class="ray" d="M9.73 9L12.11 10.38" pathLength="1"></path><path class="ray" d="M8 10L8 12.75" pathLength="1"></path><path class="ray" d="M6.27 9L3.89 10.38" pathLength="1"></path><path class="ray" d="M6.27 7L3.89 5.63" pathLength="1"></path><path class="ray" d="M8 6L8 3.25" pathLength="1"></path><path class="ray" d="M9.73 7L12.11 5.62" pathLength="1"></path></svg>';
export const STILL = '<svg class="ic rm-ring think" data-thinking="still" data-state="idle" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6.5" pathLength="100"></circle></svg>';
const LOOP = 2800, FRAMES = Number(process.env.T140_FRAMES) || 12;
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const b = await chromium.launch({ executablePath: exe, headless: true });
const errors = [];
let failed = 0;

for (const mode of ['dark', 'light']) {
  const [fg, bg, faint] = mode === 'dark' ? ['#e6e6e6', '#111', '#777'] : ['#222', '#f4f4f4', '#888'];
  const p = await b.newPage({ viewport: { width: 1400, height: 400 }, deviceScaleFactor: 3 });
  p.on('pageerror', e => errors.push(`${mode}: ${e.message}`));
  const cell = (svg, label) => `<figure><div class="m">${svg}</div><figcaption>${label}</figcaption></figure>`;
  const row = size => `<div class="row" style="font-size:${size}px"><span class="size">${size} px</span>${cell(STILL.replace('class="ic', 'data-still class="ic'), size === 16 ? 'still' : 'still, scaled')}${
    Array.from({ length: FRAMES }, (_, i) => cell(MOVING.replace('<svg', `<svg data-frame="${i}"`), `${Math.round((i * LOOP) / FRAMES)} ms`)).join('')}</div>`;
  await p.setContent(`<style>${css}
    body { margin: 0; background: ${bg}; }
    #w { display: flex; flex-direction: column; gap: 20px; padding: 20px; width: max-content; color: ${fg}; font-family: system-ui; }
    .row { display: flex; align-items: center; gap: 0; }
    .size { width: 56px; font-size: 12px; color: ${faint}; }
    figure { margin: 0; display: flex; flex-direction: column; align-items: center; gap: 6px; width: calc(1em + 36px); }
    figure:nth-of-type(1) { margin-right: 16px; }
    .m { line-height: 0; } .m .ic { margin: 0; vertical-align: 0; }
    /* the still Logo's non-scaling stroke dashes in screen pixels (right only at 16 px): at 48 its ring scaled, to compare */
    .row:last-child [data-still] { stroke-width: 1.7; } .row:last-child [data-still] * { vector-effect: none; }
    figcaption { font-size: 10px; color: ${faint}; white-space: nowrap; }
  </style><div class="rmb" style="background:${bg}"><div id="w">${row(16)}${row(48)}</div></div>`);
  // every animation paused, each frame's mark stepped to its own time in the loop
  const n = await p.evaluate(({ LOOP, FRAMES }) => {
    let n = 0;
    for (const a of document.getAnimations()) {
      const svg = a.effect.target.closest('svg'), i = Number(svg.dataset.frame);
      a.pause(); a.currentTime = (i * LOOP) / FRAMES; n++;
    }
    return n;
  }, { LOOP, FRAMES });
  // 3 arcs, 3 arms, 1 turn, 6 rays: 13 animations a mark, none on the still one
  const want = 13 * FRAMES * 2;
  if (n !== want) { failed++; console.log(`FAIL ${mode}: ${n} animations, want ${want}`); } else console.log(`PASS ${mode}: ${n} animations paused across ${FRAMES * 2} frames`);
  await p.locator('#w').screenshot({ path: `${out}/frames-${mode}.png` });
  await p.close();
}
await b.close();
for (const e of errors) console.log('FAIL page error: ' + e);
console.log(`t140-frames: ${out}/frames-{dark,light}.png`);
process.exit(failed || errors.length ? 1 : 0);
