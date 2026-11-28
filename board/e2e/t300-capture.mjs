#!/usr/bin/env node
// T300: a hidden member's Watch moves from its own row at the card's foot to the card's top row, right after the codes,
// with lucide's eye. The same script makes the before (main's page) and the after, on the fixture server
// (fixture-server.mjs) with the sample's eng1 listed as hidden (as t289-capture.mjs):
//   node e2e/t300-capture.mjs <out> <dist> [before|after]
//   card-<w>-<theme>-<phase>.png   the board (1440 x 900, 2x; or 402 x 874, 3x) scrolled to eng1's card in the middle
//   eng1-<w>-<theme>-<phase>.png   eng1's card alone (16 px round it)
//   panel-<w>-<theme>.png          after only: Watch pressed (at its lower edge, over the title), the panel open
// Checks as PASS/FAIL lines (after only; `before` logs NOTE lines); exits non-zero on a FAIL or a page error.
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const [outArg, distArg, phaseArg = 'after'] = process.argv.slice(2);
if (!outArg || !distArg) { console.error('usage: t300-capture.mjs <out> <dist> [before|after]'); process.exit(2); }
const out = path.resolve(outArg), after = phaseArg === 'after';
fs.mkdirSync(out, { recursive: true });
const here = path.dirname(new URL(import.meta.url).pathname);
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
const pause = ms => new Promise(r => setTimeout(r, ms));
let fails = 0;
const must = (ok, l, extra) => { if (!ok && after) fails++; console.log((ok ? 'PASS ' : after ? 'FAIL ' : 'NOTE (before) ') + l + (extra === undefined ? '' : ' ' + JSON.stringify(extra))); };

// the sample, eng1 running hidden
const raw = JSON.parse(fs.readFileSync(path.join(here, 'fixture/state.json'), 'utf8'));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 't300-'));
const stateFile = path.join(tmp, 'state.json');
fs.writeFileSync(stateFile, JSON.stringify({ ...raw, hidden: ['eng1'] }));

// a short invented screen for /api/screen (the panel itself is T289/T299s)
const SCREEN = 'eng1 at work\n> ';

const serve = () => {
  const srv = spawn('node', [path.join(here, 'fixture-server.mjs')], { env: { ...process.env, FIXTURE_DIST: path.resolve(distArg), FIXTURE_STATE: stateFile }, stdio: ['ignore', 'pipe', 'inherit'] });
  return new Promise((res, rej) => { srv.stdout.once('data', d => { const port = /localhost:(\d+)/.exec(String(d))?.[1]; port ? res({ srv, base: `http://localhost:${port}/` }) : rej(new Error('no port: ' + d)); }); srv.once('exit', () => rej(new Error('fixture server exited'))); });
};
const errors = [];
const b = await chromium.launch({ executablePath: exe, headless: true });
const SIZES = { 1440: { w: 1440, h: 900, scale: 2 }, 402: { w: 402, h: 874, scale: 3, phone: true } };

/** A fresh fixture server, context and page; `/api/screen` answers the invented screen and counts its asks. */
const fresh = async ({ size, theme }, act) => {
  const { w, h, scale, phone } = SIZES[size];
  const { srv, base } = await serve();
  const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: scale, isMobile: !!phone, hasTouch: !!phone, colorScheme: theme, reducedMotion: 'no-preference' });
  const p = await ctx.newPage();
  const asks = [];
  await p.route('**/api/screen?*', r => { asks.push(Date.now()); r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, text: SCREEN, cols: 160, at: new Date(Date.now() - 1000).toISOString() }) }); });
  p.on('pageerror', e => errors.push(e.message));
  try {
    await p.goto(`${base}?mode=${theme}`, { waitUntil: 'networkidle' });
    await p.locator('#rm-startup').waitFor({ state: 'detached', timeout: 20000 }).catch(() => {});
    await p.evaluate(() => document.fonts.ready); await pause(1200);
    if (!phone) await p.mouse.move(w * 0.6, 40);
    await act(p, { w, h, phone, asks });
  } finally { await ctx.close(); srv.kill(); }
};
// eng1's card (on B3, the settings page)
const eng1Card = p => p.evaluateHandle(() => document.querySelector('article[data-id="B3"]'));

try {
  for (const theme of ['dark', 'light']) {
    for (const size of [1440, 402]) {
      const name = `${size}-${theme}`;
      await fresh({ size, theme }, async (p, { w, h, phone, asks }) => {
        const card = await eng1Card(p);
        const el = card.asElement();
        must(!!el, `${name}: eng1's card is on the board`);
        if (!el) return;
        // its card in the middle of the window (at 1440 x 900 it starts below the fold), the same before and after
        await el.evaluate(e => e.scrollIntoView({ block: 'center' })); await pause(500);
        if (!phone) await p.mouse.move(w * 0.6, 40);
        await p.screenshot({ path: `${out}/card-${name}-${phaseArg}.png` });
        const r = await el.boundingBox();
        if (r) await p.screenshot({ path: `${out}/eng1-${name}-${phaseArg}.png`, clip: { x: Math.max(0, r.x - 16), y: Math.max(0, r.y - 16), width: Math.min(w, r.width + 32), height: r.height + 32 } });

        const watch = await el.$('[data-watch-button]');
        const others = await p.$$eval('[data-watch-button]', bs => bs.length);
        must(!!watch && others === 1, `${name}: Watch on eng1's card (hidden), on no other card`, { others });
        const g = await el.evaluate(card => {
          const b = card.querySelector('[data-watch-button]'), meta = card.querySelector('.meta'), t = card.querySelector('[data-card-title]');
          const r = e => { const x = e?.getBoundingClientRect(); return x && { x: Math.round(x.x), y: Math.round(x.y), w: Math.round(x.width), h: Math.round(x.height), right: Math.round(x.right), bottom: Math.round(x.bottom) }; };
          const codes = meta?.firstElementChild;
          return { inMeta: !!b && !!meta?.contains(b), eye: !!b?.querySelector('svg.lucide-eye'), text: b?.textContent, button: r(b), meta: r(meta), card: r(card), title: r(t), codes: r(codes), codesClipped: !!codes && codes.scrollWidth > codes.clientWidth, last: card.lastElementChild?.querySelector('[data-watch-button]') ? 'watch row' : card.lastElementChild?.tagName };
        });
        console.log(`eng1-${name}-${phaseArg}.png: ${JSON.stringify(g)}`);
        must(g.inMeta && g.eye && g.text === 'Watch', `${name}: Watch is in the top row, with the eye`, { inMeta: g.inMeta, eye: g.eye, text: g.text });
        must(g.last !== 'watch row', `${name}: no Watch row at the card's foot`, g.last);
        must(!!g.button && !!g.codes && g.button.x >= g.codes.right && g.button.x - g.codes.right <= 12, `${name}: Watch sits right after the codes`, { codesRight: g.codes?.right, buttonX: g.button?.x });
        must(!!g.meta && g.meta.h <= 18, `${name}: the top row keeps its height (18 px)`, g.meta?.h);
        must(!!g.button && g.button.h >= 28 && g.button.w >= 44, `${name}: Watch is a comfortable tap (28 px tall or more)`, g.button);
        must(!!g.button && !!g.card && g.button.right <= g.card.right && !g.codesClipped, `${name}: the row fits the card, the codes unclipped`, { button: g.button, card: g.card, clipped: g.codesClipped });
        if (!after || !watch || !g.button) return;

        // pressed at its lower edge (over the title's top), it still opens Watch, and the card's dialog doesn't open
        // the board keeps the Add menu's dialog in the page: only a dialog the press opens counts
        const dialogs = () => p.evaluate(() => [...document.querySelectorAll('[role="dialog"]')].map(d => document.getElementById(d.getAttribute('aria-labelledby') ?? '')?.textContent ?? d.getAttribute('aria-label') ?? '?'));
        const was = await dialogs();
        await p.mouse.click(g.button.x + g.button.w / 2, g.button.bottom - 2); await pause(900);
        await p.screenshot({ path: `${out}/panel-${name}.png` });
        const now = await dialogs(), opened = now.filter(d => !was.includes(d));
        const open = { screen: await p.evaluate(() => !!document.querySelector('[data-watch-screen]')), opened };
        must(open.screen && opened.length === 1 && /eng1's screen/.test(opened[0]), `${name}: pressing Watch opens eng1's screen, not the card`, open);
      });
    }
  }
  must(errors.length === 0, 'no page errors', errors);
} finally { await b.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
console.log(`t300-capture ${phaseArg}: ${fails ? fails + ' FAIL' : 'all PASS'}`);
process.exit(fails ? 1 : 0);
