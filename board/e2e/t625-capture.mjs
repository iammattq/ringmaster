#!/usr/bin/env node
// T625: no cost on the PM's line. The PM's strip (top of In progress) in three PM states (working, idle, and red
// context with Restart PM offered), at 1440 and 402, dark and light. The same script makes the before (main's page)
// and the after, on the fixture server with the sample's PM given vitals (cost $76.26) and listed hidden (Watch shows):
//   node e2e/t625-capture.mjs <out> <dist> [before|after]
//   pm-<w>-<theme>-<state>-<phase>.png   the PM's strip alone (16 px round it)
// Checks as PASS/FAIL lines (after only; `before` logs NOTE lines): no cost span and no "$" on the line; the cost
// still in the button's name; the head fits and the next item (picker, Watch) sits right after the vitals, no gap.
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const [outArg, distArg, phaseArg = 'after'] = process.argv.slice(2);
if (!outArg || !distArg) { console.error('usage: t625-capture.mjs <out> <dist> [before|after]'); process.exit(2); }
const out = path.resolve(outArg), after = phaseArg === 'after';
fs.mkdirSync(out, { recursive: true });
const here = path.dirname(new URL(import.meta.url).pathname);
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
const pause = ms => new Promise(r => setTimeout(r, ms));
let fails = 0;
const must = (ok, l, extra) => { if (!ok && after) fails++; console.log((ok ? 'PASS ' : after ? 'FAIL ' : 'NOTE (before) ') + l + (extra === undefined ? '' : ' ' + JSON.stringify(extra))); };

const raw = JSON.parse(fs.readFileSync(path.join(here, 'fixture/state.json'), 'utf8'));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 't625-'));
const STATES = {
  working: { state: 'working', since: -4 * 60_000, tokens: 120_000 },
  idle: { state: 'idle', since: -34_000, tokens: 90_000 },
  restart: { state: 'working', since: -2 * 60_000, tokens: 320_000 },
};
const stateFor = (kase) => {
  const f = path.join(tmp, `state-${kase}.json`);
  const s = STATES[kase];
  fs.writeFileSync(f, JSON.stringify({ ...raw, pm: { ...s, since: Date.now() + s.since, cost: 76.26 }, hidden: ['PM'] }));
  return f;
};
const serve = (stateFile) => {
  const srv = spawn('node', [path.join(here, 'fixture-server.mjs')], { env: { ...process.env, FIXTURE_DIST: path.resolve(distArg), FIXTURE_STATE: stateFile }, stdio: ['ignore', 'pipe', 'inherit'] });
  return new Promise((res, rej) => { srv.stdout.once('data', d => { const port = /localhost:(\d+)/.exec(String(d))?.[1]; port ? res({ srv, base: `http://localhost:${port}/` }) : rej(new Error('no port: ' + d)); }); srv.once('exit', () => rej(new Error('fixture server exited'))); });
};
const errors = [];
const b = await chromium.launch({ executablePath: exe, headless: true });
const SIZES = { 1440: { w: 1440, h: 900, scale: 2 }, 402: { w: 402, h: 874, scale: 3, phone: true } };

try {
  for (const theme of ['dark', 'light']) for (const size of [1440, 402]) for (const kase of Object.keys(STATES)) {
    const { w, h, scale, phone } = SIZES[size];
    const name = `${size}-${theme}-${kase}`;
    const { srv, base } = await serve(stateFor(kase));
    const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: scale, isMobile: !!phone, hasTouch: !!phone, colorScheme: theme, reducedMotion: 'reduce' });
    const p = await ctx.newPage();
    p.on('pageerror', e => errors.push(e.message));
    try {
      await p.goto(`${base}?mode=${theme}`, { waitUntil: 'networkidle' });
      await p.locator('#rm-startup').waitFor({ state: 'detached', timeout: 20000 }).catch(() => {});
      await p.evaluate(() => document.fonts.ready); await pause(1200);
      const strip = await p.$('[data-pm-log]');
      must(!!strip, `${name}: the PM's strip is on the board`);
      if (!strip) continue;
      await strip.evaluate(e => e.scrollIntoView({ block: 'center' })); await pause(500);
      if (!phone) await p.mouse.move(w * 0.6, 40);
      const r = await strip.boundingBox();
      if (r) await p.screenshot({ path: `${out}/pm-${name}-${phaseArg}.png`, clip: { x: Math.max(0, r.x - 16), y: Math.max(0, r.y - 16), width: Math.min(w - Math.max(0, r.x - 16), r.width + 32), height: r.height + 32 } });
      const g = await strip.evaluate(s => {
        const head = s.querySelector('[data-pm-head]'), vit = head?.querySelector('.pm-vitals');
        const box = e => { const x = e?.getBoundingClientRect(); return x && { x: Math.round(x.x), right: Math.round(x.right), y: Math.round(x.y), h: Math.round(x.height) }; };
        const next = vit?.nextElementSibling;
        return { line: head?.textContent ?? '', cost: !!head?.querySelector('[data-pm-cost]'), name: head?.querySelector('.pm-open')?.getAttribute('aria-label') ?? '',
          vitals: box(vit), last: vit?.lastElementChild?.className?.toString() ?? '', next: next && { cls: next.className.toString(), ...box(next) },
          overflow: !!head && head.scrollWidth > head.clientWidth, restart: !!head?.querySelector('.pm-head-end button') };
      });
      console.log(`pm-${name}-${phaseArg}.png: ${JSON.stringify(g)}`);
      must(!g.cost && !g.line.includes('$'), `${name}: no cost on the PM's line`, { line: g.line });
      must(g.name.includes('this conversation has cost about $76.26'), `${name}: the cost stays in the button's name`, { name: g.name });
      must(!g.overflow && !!g.next && !!g.vitals && g.next.x >= g.vitals.right && g.next.x - g.vitals.right <= 12, `${name}: the next item sits right after the vitals, no gap`, { vitals: g.vitals, next: g.next });
      must(kase === 'restart' ? g.restart : !g.restart, `${name}: Restart PM ${kase === 'restart' ? 'shows' : 'hidden'}`);
    } finally { await ctx.close(); srv.kill(); }
  }
  must(errors.length === 0, 'no page errors', errors);
} finally { await b.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
console.log(`t625-capture ${phaseArg}: ${fails ? fails + ' FAIL' : 'all PASS'}`);
process.exit(fails ? 1 : 0);
