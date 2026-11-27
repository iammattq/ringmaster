#!/usr/bin/env node
// T241: the ring in the word mark's colour. On the fixture server, the same script before (main) and after (this branch),
// at 2x, light and dark. Frames <frame>-<mode>-<tag>.png into <out> (the before/after pairs):
//   splash-1440, splash-402: the launch screen held (the state request never answers), Reduce Motion so the ring stands still;
//   header-1440: the desktop bar; phone-header-402: the phone's bar with the logo showing; phone-menu-402: the open menu.
// After only (PASS/FAIL): the ring's colour equals the word mark's, on the splash (still, then mid-loop with the tunnel
// gradient stroking the ring), in the header and in the menu's logo row; a card's status ring keeps its own colour.
//   node e2e/t241-capture.mjs <base url> <out> <before|after>
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

const [baseArg, outArg, tag] = process.argv.slice(2);
if (!baseArg || !outArg || !['before', 'after'].includes(tag)) { console.error('usage: t241-capture.mjs <base url> <out> <before|after>'); process.exit(2); }
const base = baseArg.endsWith('/') ? baseArg : baseArg + '/', out = path.resolve(outArg), after = tag === 'after';
fs.mkdirSync(out, { recursive: true });
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
const pause = ms => new Promise(r => setTimeout(r, ms));
const results = [], errors = [];
const info = n => results.push(`INFO ${tag}: ${n}-${tag}.png`);
const check = (name, ok, got) => { if (after) results.push(`${ok ? 'PASS' : 'FAIL'} ${name}${ok || got === undefined ? '' : ` (got ${JSON.stringify(got)})`}`); };
const shot = async (p, name) => { await p.screenshot({ path: `${out}/${name}-${tag}.png` }); info(name); };
const CREAM = 'rgb(245, 233, 207)';
const colours = (p, sel) => p.evaluate(s => { const e = document.querySelector(s); const cs = getComputedStyle(e); return { color: cs.color, stroke: cs.stroke }; }, sel);

const b = await chromium.launch({ executablePath: exe, headless: true });
try {
  for (const mode of ['dark', 'light']) {
    // ---- the splash, held: still (Reduce Motion), then mid-loop
    for (const [w, h, touch] of [[1440, 900, false], [402, 874, true]]) {
      const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, colorScheme: mode, reducedMotion: 'reduce', isMobile: touch, hasTouch: touch });
      const p = await ctx.newPage();
      p.on('pageerror', e => errors.push(`${tag} splash-${w}-${mode}: ${e.message}`));
      await p.route('**/api/state**', () => {}); // never answers: the page stays
      await p.goto(base + `?mode=${mode}`, { waitUntil: 'domcontentloaded' });
      await p.locator('#rm-startup .rm-su-ring').waitFor();
      await p.evaluate(() => document.fonts.ready); await pause(1200);
      await shot(p, `splash-${w}-${mode}`);
      const ring = await colours(p, '#rm-startup .rm-su-ring'), word = await colours(p, '#rm-startup .rm-su-word');
      check(`splash ${w} ${mode}: the still ring's colour is the word mark's (${word.color})`, ring.color === word.color && (mode === 'light' || word.color === CREAM), { ring, word });
      await ctx.close();
    }
    {
      const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, colorScheme: mode });
      const p = await ctx.newPage();
      p.on('pageerror', e => errors.push(`${tag} loop-${mode}: ${e.message}`));
      await p.route('**/api/state**', () => {});
      await p.goto(base + `?mode=${mode}`, { waitUntil: 'domcontentloaded' });
      await p.locator('#rm-startup .rm-su-ring').waitFor(); await pause(700); // in the loop's first leg
      const ring = await colours(p, '#rm-startup .rm-su-ring'), word = await colours(p, '#rm-startup .rm-su-word');
      const stroked = await p.evaluate(() => document.querySelector('#rm-startup .ring').style.stroke || getComputedStyle(document.querySelector('#rm-startup .ring')).stroke);
      check(`launch loop ${mode}: the ring svg's colour is the word mark's, the tunnel gradient stroking from it`, ring.color === word.color && /tunnel/.test(stroked), { ring, word, stroked });
      await ctx.close();
    }
    // ---- the header, desktop
    {
      const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, colorScheme: mode });
      const p = await ctx.newPage();
      p.on('pageerror', e => errors.push(`${tag} header-${mode}: ${e.message}`));
      await p.goto(base + `?mode=${mode}`, { waitUntil: 'networkidle' });
      await p.locator('#rm-startup').waitFor({ state: 'detached', timeout: 20000 }); await pause(1500);
      await shot(p, `header-1440-${mode}`);
      const ring = await colours(p, 'header .logo'), word = await colours(p, 'header svg.wordmark');
      check(`header 1440 ${mode}: the logo's colour is the word mark's (${word.color})`, ring.color === word.color && (mode === 'light' || word.color === CREAM), { ring, word });
      const card = await p.evaluate(() => { const e = document.querySelector('.column article.card .rm-ring'); return e && getComputedStyle(e).color; });
      const text = await p.evaluate(() => getComputedStyle(document.querySelector('.column article.card')).color);
      check(`header 1440 ${mode}: a card's status ring keeps its own colour (not the word mark's in dark)`, card === null || mode === 'light' || card !== CREAM, { card, text });
      await ctx.close();
    }
    // ---- the phone: logo showing, then the open menu
    {
      const ctx = await b.newContext({ viewport: { width: 402, height: 874 }, deviceScaleFactor: 2, colorScheme: mode, isMobile: true, hasTouch: true });
      const p = await ctx.newPage();
      p.on('pageerror', e => errors.push(`${tag} phone-${mode}: ${e.message}`));
      await p.goto(base + `?mode=${mode}`, { waitUntil: 'domcontentloaded' });
      // the logo's second starts when the board mounts, under the launch screen (which holds a loop first): the screen is hidden for the frame
      await p.locator('[data-phone-brand="logo"]').waitFor({ timeout: 20000 });
      await p.addStyleTag({ content: '#rm-startup { display: none !important; }' });
      await p.evaluate(() => document.fonts.ready);
      await shot(p, `phone-header-402-${mode}`);
      const ring = await colours(p, 'header .logo'), word = await colours(p, 'header svg.wordmark');
      check(`phone header ${mode}: the logo's colour is the word mark's`, ring.color === word.color && (mode === 'light' || word.color === CREAM), { ring, word });
      await pause(2200);
      const mb = await p.locator('header').first().getByRole('button', { name: 'Menu' }).boundingBox();
      await p.touchscreen.tap(mb.x + mb.width / 2, mb.y + mb.height / 2); await pause(900);
      await shot(p, `phone-menu-402-${mode}`);
      const r2 = await colours(p, '[data-menu-row="top"] .logo'), w2 = await colours(p, '[data-menu-row="top"] svg.wordmark');
      check(`phone menu ${mode}: the logo row's ring colour is the word mark's`, r2.color === w2.color && (mode === 'light' || w2.color === CREAM), { r2, w2 });
      await ctx.close();
    }
  }
} finally { await b.close(); }
for (const r of results) console.log(r);
for (const e of errors) console.log(`FAIL page error: ${e}`);
process.exit(results.some(r => r.startsWith('FAIL')) || errors.length ? 1 : 0);
