#!/usr/bin/env node
// T517 (L-T517 Needs work): the landing queue's line, pinned in the PM strip (PmLog.tsx) as its own kind, CI queue, under
// the PM's 5 status lines. On the fixture server (fixture-server.mjs) with `landing` set: a round running, a round's outcome.
//   node e2e/t517-capture.mjs <out> <dist> [before|after]
//   pmstrip-<line>-<w>-<theme>.png   the PM strip alone, at 1440 x 900 (2x) and 402 x 874 (3x, a phone), dark and light;
//   `before` (main's page: no CI queue line) writes pmstrip-before-<w>-<theme>.png once per size and theme.
// PASS/FAIL lines (after only; before logs NOTE lines); exits non-zero on an after FAIL or a page error.
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const [outArg, distArg, mode = 'after'] = process.argv.slice(2);
if (!outArg || !distArg) { console.error('usage: t517-capture.mjs <out> <dist> [before|after]'); process.exit(2); }
const after = mode !== 'before';
const out = path.resolve(outArg);
fs.mkdirSync(out, { recursive: true });
const here = path.dirname(new URL(import.meta.url).pathname);
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
const pause = ms => new Promise(r => setTimeout(r, ms));
let fails = 0;
const must = (ok, l, extra) => { if (!ok && after) fails++; console.log((ok ? 'PASS ' : after ? 'FAIL ' : 'NOTE (before) ') + l + (extra === undefined ? '' : ' ' + JSON.stringify(extra))); };
const b = await chromium.launch({ executablePath: exe, headless: true });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 't517-'));
const LINES = {
  running: 'Landing: T310, T311, T313 tested together · 6 of about 11 min',
  after: 'Landed T310, T313 · T311 sent back: 2 tests failed (test/fog.test.ts, test/lamp.test.ts)',
};
const serve = (line) => {
  const s = JSON.parse(fs.readFileSync(path.join(here, 'fixture', 'state.json'), 'utf8'));
  const f = path.join(tmp, `${line}.json`);
  fs.writeFileSync(f, JSON.stringify({ ...s, landing: LINES[line] }));
  const srv = spawn('node', [path.join(here, 'fixture-server.mjs')], { env: { ...process.env, FIXTURE_DIST: path.resolve(distArg), FIXTURE_STATE: f, FIXTURE_PULSE_MS: '0' }, stdio: ['ignore', 'pipe', 'inherit'] });
  return new Promise((res, rej) => { srv.stdout.once('data', d => { const port = /localhost:(\d+)/.exec(String(d))?.[1]; port ? res({ srv, base: `http://localhost:${port}/` }) : rej(new Error('no port: ' + d)); }); srv.once('exit', () => rej(new Error('fixture server exited'))); });
};
const errors = [];
const SIZES = [{ w: 1440, h: 900, scale: 2 }, { w: 402, h: 874, scale: 3 }];
try {
  for (const line of after ? Object.keys(LINES) : ['running']) for (const { w, h, scale } of SIZES) for (const theme of ['dark', 'light']) {
    const name = `${after ? line : 'before'}-${w}-${theme}`;
    const { srv, base } = await serve(line);
    const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: scale, colorScheme: theme, reducedMotion: 'reduce', hasTouch: w < 768, isMobile: w < 768 });
    const p = await ctx.newPage();
    p.on('pageerror', e => errors.push(`${name}: ${e.message}`));
    try {
      await p.goto(`${base}?mode=${theme}`, { waitUntil: 'networkidle' });
      await p.locator('#rm-startup').waitFor({ state: 'detached', timeout: 20000 }).catch(() => {});
      await p.evaluate(() => document.fonts.ready); await pause(800);
      const strip = p.locator('[data-pm-log]').first();
      await strip.scrollIntoViewIfNeeded(); await pause(400);
      const m = await p.evaluate(() => {
        const s = document.querySelector('[data-pm-log]');
        const el = s?.querySelector('[data-landing] .pm-text');
        const li = el?.closest('li');
        const r = el?.getBoundingClientRect(), sr = s?.getBoundingClientRect();
        const lines = [...(s?.querySelectorAll('li') ?? [])];
        return { text: el?.textContent ?? null, title: el?.getAttribute('title') ?? null, kind: li?.getAttribute('data-kind') ?? null,
          word: li?.querySelector('.pm-kind')?.getAttribute('aria-label') ?? null, icon: !!li?.querySelector('.pm-kind svg.lucide-list-ordered'),
          last: !!li && lines.at(-1) === li, pmLines: lines.filter(x => x !== li).length,
          shown: !!r && !!sr && r.width > 0 && r.height > 0 && r.left >= sr.left - 1 && r.right <= sr.right + 1,
          cut: el ? el.scrollWidth > el.clientWidth || el.scrollHeight > el.clientHeight + 1 : null,
          inBar: !!document.querySelector('header [data-landing]'), pageWide: document.documentElement.scrollWidth > innerWidth };
      });
      await strip.screenshot({ path: `${out}/pmstrip-${name}.png` });
      console.log(`${name}: ${JSON.stringify(m)}`);
      if (!after) { must(m.text === null, `${name}: main's strip has no CI queue line`, m.text); continue; }
      must(m.text === LINES[line], `${name}: the line reads as written`, m.text);
      must(m.kind === 'ci-queue' && m.word === 'CI queue' && m.icon, `${name}: its own kind, the word CI queue, the ListOrdered icon`, { kind: m.kind, word: m.word, icon: m.icon });
      must(m.last && m.pmLines === 5, `${name}: pinned last, under the PM's 5 lines (not counted in them)`, { last: m.last, pmLines: m.pmLines });
      must(m.shown, `${name}: the line shows in the strip`);
      must(m.title === LINES[line], `${name}: its whole text in its title (hover)`, { cut: m.cut, title: m.title });
      must(!m.inBar, `${name}: no landing line in the top bar`);
      must(!m.pageWide, `${name}: nothing scrolls the page sideways`);
    } finally { await ctx.close(); srv.kill(); }
  }
  must(errors.length === 0, 'no page errors', errors);
} finally { await b.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
console.log(`t517-capture: ${fails ? fails + ' FAIL' : 'all PASS'}`);
process.exit(fails ? 1 : 0);
