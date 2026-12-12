#!/usr/bin/env node
// T532: the board's landing line (In review's CI queue strip) in three states, each from one landing.json and queue,
// its words made by the core/landing-line.mjs given (main's for before, this tree's for after), on one board build:
//   node e2e/t532-capture.mjs <out> <dist> <landing-line.mjs> <before|after>
//   landing-<state>-<w>-<theme>-<mode>.png   the strip alone, at 1440 x 900 (2x) and 402 x 874 (3x), dark and light.
// States: running (a round testing three cards), last (a one-card round sent back: each version's own words for it,
// after adds "; main alone passes"), paused (main failed test/fog.test.ts on its own; three cards wait).
// Prints each line's text and PASS/FAIL (after only); exits non-zero on an after FAIL or a page error.
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const [outArg, distArg, lineMod, mode = 'after'] = process.argv.slice(2);
if (!outArg || !distArg || !lineMod) { console.error('usage: t532-capture.mjs <out> <dist> <landing-line.mjs> [before|after]'); process.exit(2); }
const after = mode !== 'before';
const out = path.resolve(outArg);
fs.mkdirSync(out, { recursive: true });
const here = path.dirname(new URL(import.meta.url).pathname);
const { landingLine } = await import(pathToFileURL(path.resolve(lineMod)).href);
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
const pause = ms => new Promise(r => setTimeout(r, ms));
let fails = 0;
const must = (ok, l, extra) => { if (!ok && after) fails++; console.log((ok ? 'PASS ' : after ? 'FAIL ' : 'NOTE (before) ') + l + (extra === undefined ? '' : ' ' + JSON.stringify(extra))); };

const NOW = Date.parse('2026-12-12T15:00:00Z');
const ago = m => new Date(NOW - m * 60_000).toISOString();
const q = (code, more = {}) => ({ branch: `feature/${code.toLowerCase()}-x`, codes: [code], id: `L-${code}`, at: ago(30), ...more });
const failed = '1 test file failed (test/fog.test.ts)';
const STATES = {
  running: { landing: { state: 'running', cards: ['T310', 'T311', 'T313'], at: ago(6), about: 11 * 60, step: 'whole suite' }, queue: [q('T310'), q('T311'), q('T313')] },
  // the same round's end: T311 failed alone; main's words, and T532's (main alone passes, checked first)
  last: { landing: { state: 'idle', cards: [], last: { at: ago(3), landed: [], back: [{ code: 'T311', why: after ? `${failed}; main alone passes` : failed }] } }, queue: [q('T311', { back: { why: after ? `${failed} with it on main; main alone passes` : `${failed} with it on main`, head: 'x' } })] },
  // main failed the file on its own, twice: three cards wait (main's runner wrote no mainRed; the same landing.json here)
  paused: { landing: { state: 'idle', cards: [], mainRed: { fp: 'f'.repeat(64), files: ['test/fog.test.ts'], at: ago(20) }, last: { at: ago(20), landed: [], back: [], why: 'main fails test/fog.test.ts on its own, twice' } }, queue: [q('T310', { waiting: { on: 'main', since: ago(20) } }), q('T311', { waiting: { on: 'main', since: ago(20) } }), q('T313', { waiting: { on: 'main', since: ago(20) } })] },
};
const WANT = { paused: 'Landing paused: main fails test/fog.test.ts · 3 cards wait' };

const b = await chromium.launch({ executablePath: exe, headless: true });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 't532-'));
const serve = (line) => {
  const s = JSON.parse(fs.readFileSync(path.join(here, 'fixture', 'state.json'), 'utf8'));
  const f = path.join(tmp, 'state.json');
  fs.writeFileSync(f, JSON.stringify({ ...s, landing: line }));
  const srv = spawn('node', [path.join(here, 'fixture-server.mjs')], { env: { ...process.env, FIXTURE_DIST: path.resolve(distArg), FIXTURE_STATE: f, FIXTURE_PULSE_MS: '0' }, stdio: ['ignore', 'pipe', 'inherit'] });
  return new Promise((res, rej) => { srv.stdout.once('data', d => { const port = /localhost:(\d+)/.exec(String(d))?.[1]; port ? res({ srv, base: `http://localhost:${port}/` }) : rej(new Error('no port: ' + d)); }); srv.once('exit', () => rej(new Error('fixture server exited'))); });
};
const errors = [];
const SIZES = [{ w: 1440, h: 900, scale: 2 }, { w: 402, h: 874, scale: 3 }];
try {
  for (const [state, { landing, queue }] of Object.entries(STATES)) {
    const line = landingLine(landing, queue, NOW);
    console.log(`${state} (${mode}): ${JSON.stringify(line)}`);
    if (WANT[state]) must(line === WANT[state], `${state}: the line reads as T532 says`, line);
    for (const { w, h, scale } of SIZES) for (const theme of ['dark', 'light']) {
      const name = `landing-${state}-${w}-${theme}-${mode}`;
      const { srv, base } = await serve(line);
      const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: scale, colorScheme: theme, reducedMotion: 'reduce', hasTouch: w < 768, isMobile: w < 768 });
      const p = await ctx.newPage();
      p.on('pageerror', e => errors.push(`${name}: ${e.message}`));
      try {
        await p.goto(`${base}?mode=${theme}`, { waitUntil: 'networkidle' });
        await p.locator('#rm-startup').waitFor({ state: 'detached', timeout: 20000 }).catch(() => {});
        await p.evaluate(() => document.fonts.ready); await pause(800);
        if (w < 500) { await p.click('[data-pill="In review"]').catch(() => {}); await pause(600); }
        const strip = p.locator('[data-landing-strip]').first();
        if (!line) { must(true, `${name}: no line (empty)`); continue; }
        await strip.waitFor({ timeout: 10000 });
        await strip.scrollIntoViewIfNeeded(); await pause(400);
        const m = await strip.evaluate(s => { const el = s.querySelector('[data-landing] .pm-text') ?? s.querySelector('[data-landing]'); return { text: el?.textContent ?? null, title: el?.getAttribute('title') ?? null, pageWide: document.documentElement.scrollWidth > innerWidth }; });
        await strip.screenshot({ path: `${out}/${name}.png` });
        console.log(`${name}: ${JSON.stringify(m)}`);
        must(m.title === line || m.text === line, `${name}: the line shows (its whole text in the box or its title)`, m);
        must(!m.pageWide, `${name}: nothing scrolls the page sideways`);
      } finally { await ctx.close(); srv.kill(); }
    }
  }
  must(errors.length === 0, 'no page errors', errors);
} finally { await b.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
console.log(`t532-capture ${mode}: ${fails ? fails + ' FAIL' : 'all PASS'}`);
process.exit(fails ? 1 : 0);
