#!/usr/bin/env node
// T201: the word mark beside the ring, and the theme's colours. On the fixture server, like for like before (main) and
// after (this branch), at 2x:
//   1440 x 900, light and dark: the board (header-<mode>-1440), the header (header-<mode>-1440-strip) and a close crop
//     of the brand (brand-<mode>-1440).
//   402 x 874 (touch), dark and light: the header on load, the logo still showing (header-<mode>-402), the open menu
//     (menu-<mode>-402), the board after the logo's slide (board-<mode>-402) and an open card (card-<mode>-402).
// After only, it measures how the word mark sits beside the ring (y 68.6 of the 184 box, 1.5 px below the middle of its cap
// band, the R's top at y 4.4 to the baseline at y 113, on the ring's middle): PASS within 1 px. Frames are <frame>-<tag>.png into <out>.
// Zoom, at 6x so 1 px reads: the header's ring and word (zoom-header-<mode>-1440) and the menu's logo row
// (zoom-menu-<mode>-402), each a fixed 150 px wide clip.
//   node e2e/t201-capture.mjs <base url> <out> <before|after>
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

const [baseArg, outArg, tag] = process.argv.slice(2);
if (!baseArg || !outArg || !['before', 'after'].includes(tag)) { console.error('usage: t201-capture.mjs <base url> <out> <before|after>'); process.exit(2); }
const base = baseArg.endsWith('/') ? baseArg : baseArg + '/', out = path.resolve(outArg);
fs.mkdirSync(out, { recursive: true });
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
const pause = ms => new Promise(r => setTimeout(r, ms));
const results = [], errors = [];
const shot = async (target, name) => { await target.screenshot({ path: `${out}/${name}-${tag}.png` }); results.push(`INFO ${tag}: ${name}-${tag}.png`); };

/** The ring's box and the word mark's cap band, in CSS px (null with no word mark: main). */
const measure = scope => scope.evaluate(root => {
  const ring = root.querySelector('.logo'), wm = root.querySelector('svg.wordmark');
  if (!ring || !wm) return null;
  const r = ring.getBoundingClientRect(), w = wm.getBoundingClientRect(), k = w.height / 184;
  const ink = ring.querySelector('circle').getBoundingClientRect();
  return { ring: { top: r.top, bottom: r.bottom, h: r.height }, ink: { top: ink.top, bottom: ink.bottom },
    cap: { top: w.top + 4.4 * k, bottom: w.top + 113 * k }, aim: w.top + 68.6 * k, box: { w: w.width, h: w.height }, gap: w.left - r.right,
    color: getComputedStyle(wm).color, name: wm.getAttribute('aria-label') };
});
const level = (at, m) => {
  if (tag !== 'after') return;
  const ok = !!m && Math.abs(m.aim - (m.ring.top + m.ring.bottom) / 2) <= 0.5;
  results.push(`${ok ? 'PASS' : 'FAIL'} ${tag} ${at}: the word mark's y 68.6 sits on the ring's middle (within 0.5 px) ${JSON.stringify(m)}`);
};

const b = await chromium.launch({ executablePath: exe, headless: true });
try {
  for (const mode of ['light', 'dark']) {
    const at = `1440-${mode}`;
    const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, colorScheme: mode });
    const p = await ctx.newPage();
    p.on('pageerror', e => errors.push(`${tag} ${at}: ${e.message}`));
    await p.goto(base + `?mode=${mode}`, { waitUntil: 'networkidle' }); await pause(1500);
    await shot(p, `header-${mode}-1440`);
    const header = p.locator('header').first();
    await shot(header, `header-${mode}-1440-strip`);
    const m = await measure(header);
    level(at, m);
    if (tag === 'after') results.push(`${m?.name === 'Ringmaster' ? 'PASS' : 'FAIL'} ${tag} ${at}: the word mark is named Ringmaster; its colour ${m?.color}`);
    // the brand, close: the header's first 340 px (the ring, the word and the picker, before and after alike), its full height
    const hb = await header.boundingBox();
    await p.screenshot({ path: `${out}/brand-${mode}-1440-${tag}.png`, clip: { x: hb.x, y: hb.y, width: 340, height: hb.height } });
    await ctx.close();
  }
  for (const mode of ['dark', 'light']) {
    const at = `402-${mode}`;
    const ctx = await b.newContext({ viewport: { width: 402, height: 874 }, deviceScaleFactor: 2, colorScheme: mode, isMobile: true, hasTouch: true });
    const p = await ctx.newPage();
    p.on('pageerror', e => errors.push(`${tag} ${at}: ${e.message}`));
    const tap = async l => { const r = await l.boundingBox(); await p.touchscreen.tap(r.x + r.width / 2, r.y + r.height / 2); };
    // the header on load: the logo holds for a second before it slides away, so the frame is taken as soon as it shows
    await p.goto(base + `?mode=${mode}`, { waitUntil: 'domcontentloaded' });
    await p.locator('[data-phone-brand="logo"]').waitFor({ timeout: 5000 });
    await p.evaluate(() => document.fonts.ready);
    const header = p.locator('header').first();
    const m = await measure(header);
    await shot(header, `header-${mode}-402`);
    level(`${at} header`, m);
    await pause(2000);
    await shot(p, `board-${mode}-402`);
    await tap(header.getByRole('button', { name: 'Menu' })); await pause(900);
    const drawer = p.getByRole('dialog', { name: 'Menu' });
    await shot(p, `menu-${mode}-402`);
    level(`${at} menu`, await measure(drawer.locator('[data-menu-row="logo"]')));
    await p.keyboard.press('Escape'); await pause(700);
    await tap(p.locator('.column article.card').first()); await pause(1200);
    await shot(p, `card-${mode}-402`);
    await ctx.close();
  }
  // zoom, at 6x: the ring and the word, a fixed 150 px clip from the header's left edge; and the menu's logo row
  for (const mode of ['light', 'dark']) {
    const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 6, colorScheme: mode });
    const p = await ctx.newPage();
    p.on('pageerror', e => errors.push(`${tag} zoom-1440-${mode}: ${e.message}`));
    await p.goto(base + `?mode=${mode}`, { waitUntil: 'networkidle' }); await pause(1500);
    const hb = await p.locator('header').first().boundingBox();
    await p.screenshot({ path: `${out}/zoom-header-${mode}-1440-${tag}.png`, clip: { x: hb.x + 8, y: hb.y, width: 150, height: hb.height } });
    results.push(`INFO ${tag}: zoom-header-${mode}-1440-${tag}.png`);
    await ctx.close();
    const pc = await b.newContext({ viewport: { width: 402, height: 874 }, deviceScaleFactor: 6, colorScheme: mode, isMobile: true, hasTouch: true });
    const q = await pc.newPage();
    q.on('pageerror', e => errors.push(`${tag} zoom-402-${mode}: ${e.message}`));
    await q.goto(base + `?mode=${mode}`, { waitUntil: 'networkidle' }); await pause(2000);
    const mb = await q.locator('header').first().getByRole('button', { name: 'Menu' }).boundingBox();
    await q.touchscreen.tap(mb.x + mb.width / 2, mb.y + mb.height / 2); await pause(900);
    const row = await q.getByRole('dialog', { name: 'Menu' }).locator('[data-menu-row="logo"]').boundingBox();
    await q.screenshot({ path: `${out}/zoom-menu-${mode}-402-${tag}.png`, clip: { x: row.x, y: row.y, width: 150, height: row.height } });
    results.push(`INFO ${tag}: zoom-menu-${mode}-402-${tag}.png`);
    await pc.close();
  }
} finally {
  await b.close();
}
for (const r of results) console.log(r);
for (const e of errors) console.log(`FAIL page error: ${e}`);
process.exit(results.some(r => r.startsWith('FAIL')) || errors.length ? 1 : 0);
