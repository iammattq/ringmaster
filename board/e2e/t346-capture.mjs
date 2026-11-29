#!/usr/bin/env node
// T346: Watch on the PM's strip (In progress), as a hidden member's card has it: the PM runs in its tmux session
// (`ringmaster pm`), the state lists it hidden (`PM`), and its strip's head gets Watch after the vitals, which opens
// WatchPanel on the PM's screen. The same script makes the before (main's page) and the after, on the fixture server
// (fixture-server.mjs) with the sample's PM given vitals and listed hidden:
//   node e2e/t346-capture.mjs <out> <dist> [before|after]
//   pm-<w>-<theme>-<case>-<phase>.png   the PM's strip alone (16 px round it); <case> plain (working, cost shown) or
//                                       restart (red context: Restart PM at the right end, the cost dropped)
//   board-<w>-<theme>-<phase>.png       the board (1440 x 900, 2x; or 402 x 874, 3x), plain
//   panel-<w>-<theme>.png               after only: Watch pressed, the panel open on the PM's screen
// Checks as PASS/FAIL lines (after only; `before` logs NOTE lines); exits non-zero on a FAIL or a page error.
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const [outArg, distArg, phaseArg = 'after'] = process.argv.slice(2);
if (!outArg || !distArg) { console.error('usage: t346-capture.mjs <out> <dist> [before|after]'); process.exit(2); }
const out = path.resolve(outArg), after = phaseArg === 'after';
fs.mkdirSync(out, { recursive: true });
const here = path.dirname(new URL(import.meta.url).pathname);
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
const pause = ms => new Promise(r => setTimeout(r, ms));
let fails = 0;
const must = (ok, l, extra) => { if (!ok && after) fails++; console.log((ok ? 'PASS ' : after ? 'FAIL ' : 'NOTE (before) ') + l + (extra === undefined ? '' : ' ' + JSON.stringify(extra))); };

const raw = JSON.parse(fs.readFileSync(path.join(here, 'fixture/state.json'), 'utf8'));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 't346-'));
/** The sample with the PM working 4 minutes, its context and cost; `restart`: its context red, so Restart PM shows. */
const stateFor = (kase) => {
  const f = path.join(tmp, `state-${kase}.json`);
  const pm = { state: 'working', since: Date.now() - 4 * 60_000, tokens: kase === 'restart' ? 320_000 : 120_000, cost: 3.4 };
  fs.writeFileSync(f, JSON.stringify({ ...raw, pm, hidden: ['PM'] }));
  return f;
};
// a short invented screen for /api/screen (the panel itself is T289/T299's)
const SCREEN = '\x1b[1mPM\x1b[0m reviewing the onboarding pass\n> ';

const serve = (stateFile) => {
  const srv = spawn('node', [path.join(here, 'fixture-server.mjs')], { env: { ...process.env, FIXTURE_DIST: path.resolve(distArg), FIXTURE_STATE: stateFile }, stdio: ['ignore', 'pipe', 'inherit'] });
  return new Promise((res, rej) => { srv.stdout.once('data', d => { const port = /localhost:(\d+)/.exec(String(d))?.[1]; port ? res({ srv, base: `http://localhost:${port}/` }) : rej(new Error('no port: ' + d)); }); srv.once('exit', () => rej(new Error('fixture server exited'))); });
};
const errors = [];
const b = await chromium.launch({ executablePath: exe, headless: true });
const SIZES = { 1440: { w: 1440, h: 900, scale: 2 }, 402: { w: 402, h: 874, scale: 3, phone: true } };

const fresh = async ({ size, theme, kase }, act) => {
  const { w, h, scale, phone } = SIZES[size];
  const { srv, base } = await serve(stateFor(kase));
  const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: scale, isMobile: !!phone, hasTouch: !!phone, colorScheme: theme, reducedMotion: 'reduce' });
  const p = await ctx.newPage();
  const asks = [];
  await p.route('**/api/screen?*', r => { asks.push(new URL(r.request().url()).searchParams.get('member')); r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, text: SCREEN, cols: 160, at: new Date(Date.now() - 1000).toISOString() }) }); });
  p.on('pageerror', e => errors.push(e.message));
  try {
    await p.goto(`${base}?mode=${theme}`, { waitUntil: 'networkidle' });
    await p.locator('#rm-startup').waitFor({ state: 'detached', timeout: 20000 }).catch(() => {});
    await p.evaluate(() => document.fonts.ready); await pause(1200);
    if (!phone) await p.mouse.move(w * 0.6, 40);
    await act(p, { w, h, phone, asks });
  } finally { await ctx.close(); srv.kill(); }
};

try {
  for (const theme of ['dark', 'light']) {
    for (const size of [1440, 402]) {
      for (const kase of ['plain', 'restart']) {
        const name = `${size}-${theme}`;
        await fresh({ size, theme, kase }, async (p, { w, phone, asks }) => {
          const strip = (await p.$('[data-pm-log]'));
          must(!!strip, `${name} ${kase}: the PM's strip is on the board`);
          if (!strip) return;
          await strip.evaluate(e => e.scrollIntoView({ block: 'center' })); await pause(500);
          if (!phone) await p.mouse.move(w * 0.6, 40);
          if (kase === 'plain') await p.screenshot({ path: `${out}/board-${name}-${phaseArg}.png` });
          const r = await strip.boundingBox();
          if (r) await p.screenshot({ path: `${out}/pm-${name}-${kase}-${phaseArg}.png`, clip: { x: Math.max(0, r.x - 16), y: Math.max(0, r.y - 16), width: Math.min(w - Math.max(0, r.x - 16), r.width + 32), height: r.height + 32 } });
          const g = await strip.evaluate(s => {
            const head = s.querySelector('[data-pm-head]'), btn = head?.querySelector('[data-watch-button]'), vit = head?.querySelector('.pm-vitals'), end = head?.querySelector('.pm-head-end');
            const r = e => { const x = e?.getBoundingClientRect(); return x && { x: Math.round(x.x), y: Math.round(x.y), w: Math.round(x.width), h: Math.round(x.height), right: Math.round(x.right) }; };
            return { watch: !!btn, eye: !!btn?.querySelector('svg.lucide-eye'), text: btn?.textContent, label: btn?.getAttribute('aria-label'), button: r(btn), vitals: r(vit), end: r(end), endKids: end?.childElementCount ?? 0, head: r(head), headOverflow: !!head && head.scrollWidth > head.clientWidth, cost: !!head?.querySelector('[data-pm-cost]'), restart: !!end?.querySelector('button') };
          });
          console.log(`pm-${name}-${kase}-${phaseArg}.png: ${JSON.stringify(g)}`);
          const all = await p.$$eval('[data-watch-button]', bs => bs.length);
          must(g.watch && g.eye && g.text === 'Watch' && g.label === "Watch the PM's screen" && all === 1, `${name} ${kase}: Watch on the PM's strip, with the eye, and on no card`, { watch: g.watch, all });
          must(!!g.button && !!g.vitals && g.button.x >= g.vitals.right && g.button.x - g.vitals.right <= 12, `${name} ${kase}: Watch right after the vitals`, { vitalsRight: g.vitals?.right, x: g.button?.x });
          must(!g.headOverflow && !!g.button && !!g.head && g.button.right <= g.head.right && (!g.endKids || (g.end && g.end.x >= g.button.right)), `${name} ${kase}: the head fits, Restart's place after Watch`, { head: g.head, button: g.button, end: g.end });
          must(kase === 'plain' ? g.cost && !g.restart : g.restart && !g.cost, `${name} ${kase}: ${kase === 'plain' ? 'the cost shows, no Restart' : 'Restart PM shows, the cost dropped'}`, { cost: g.cost, restart: g.restart });
          if (!after || kase !== 'plain' || !g.button) return;
          await p.mouse.click(g.button.x + g.button.w / 2, g.button.y + g.button.h / 2); await pause(900);
          await p.screenshot({ path: `${out}/panel-${name}.png` });
          const open = await p.evaluate(() => ({ screen: document.querySelector('[data-watch]')?.getAttribute('data-watch') ?? null, text: document.querySelector('[data-watch-screen]')?.textContent ?? '', title: [...document.querySelectorAll('[role="dialog"]')].map(d => document.getElementById(d.getAttribute('aria-labelledby') ?? '')?.textContent ?? '').filter(Boolean) }));
          must(open.screen === 'PM' && open.text.includes('reviewing the onboarding pass') && open.title.includes("PM's screen") && asks[0] === 'PM', `${name}: pressing Watch opens WatchPanel on the PM's screen (GET /api/screen member=PM), not the PM's dialog`, { ...open, asks: asks.slice(0, 1) });
        });
      }
    }
  }
  must(errors.length === 0, 'no page errors', errors);
} finally { await b.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
console.log(`t346-capture ${phaseArg}: ${fails ? fails + ' FAIL' : 'all PASS'}`);
process.exit(fails ? 1 : 0);
