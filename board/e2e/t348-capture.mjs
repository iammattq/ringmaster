#!/usr/bin/env node
// T348: a member's ring while its Claude runs a shell command. The sample's eng1 has written nothing for 8 minutes (the
// watchdog says quiet) while its Claude runs a Bash call (the pulse's sessions.eng1.status "shell"). Main's ring goes
// idle (still); this branch's keeps turning. The same script makes the before (main's page) and the after, on the
// fixture server (fixture-server.mjs, FIXTURE_LIVE for the pulse):
//   node e2e/t348-capture.mjs <out> <dist> [before|after]
//   card-<w>-<theme>-<phase>.png    eng1's In progress card alone (16 px round it), 1440 x 900 at 2x or 402 x 874 at 3x
//   ring-<w>-<theme>-<phase>-<n>.png  its ring alone, two frames 500 ms apart (turning: they differ; still: they match)
// Checks as PASS/FAIL lines (after only; `before` logs NOTE lines); exits non-zero on a FAIL or a page error.
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const [outArg, distArg, phaseArg = 'after'] = process.argv.slice(2);
if (!outArg || !distArg) { console.error('usage: t348-capture.mjs <out> <dist> [before|after]'); process.exit(2); }
const out = path.resolve(outArg), after = phaseArg === 'after';
fs.mkdirSync(out, { recursive: true });
const here = path.dirname(new URL(import.meta.url).pathname);
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
const pause = ms => new Promise(r => setTimeout(r, ms));
let fails = 0;
const must = (ok, l, extra) => { if (!ok && after) fails++; console.log((ok ? 'PASS ' : after ? 'FAIL ' : 'NOTE (before) ') + l + (extra === undefined ? '' : ' ' + JSON.stringify(extra))); };

const raw = JSON.parse(fs.readFileSync(path.join(here, 'fixture/state.json'), 'utf8'));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 't348-'));
// eng1 quiet 8 minutes by the watchdog (times in the fixture are shifted to now by the server)
const quietAt = new Date(Date.parse(raw.recordedAt) - 8 * 60_000).toISOString();
const stateFile = path.join(tmp, 'state.json');
fs.writeFileSync(stateFile, JSON.stringify({ ...raw, watch: { ...raw.watch, people: { ...raw.watch.people, eng1: { ...raw.watch.people.eng1, state: 'quiet', lastSeen: quietAt } } } }));
// the pulse: eng1's transcript last moved 8 minutes ago, its Claude running a Bash call
const liveFile = path.join(tmp, 'live.json');
fs.writeFileSync(liveFile, JSON.stringify({ trees: {}, sessions: { eng1: { tokens: 84_000, at: Math.round(Date.now() / 1000) - 8 * 60, status: 'shell' } }, pm: null }));

const serve = () => {
  const srv = spawn('node', [path.join(here, 'fixture-server.mjs')], { env: { ...process.env, FIXTURE_DIST: path.resolve(distArg), FIXTURE_STATE: stateFile, FIXTURE_LIVE: liveFile, FIXTURE_PULSE_MS: '500' }, stdio: ['ignore', 'pipe', 'inherit'] });
  return new Promise((res, rej) => { srv.stdout.once('data', d => { const port = /localhost:(\d+)/.exec(String(d))?.[1]; port ? res({ srv, base: `http://localhost:${port}/` }) : rej(new Error('no port: ' + d)); }); srv.once('exit', () => rej(new Error('fixture server exited'))); });
};
const errors = [];
const b = await chromium.launch({ executablePath: exe, headless: true });
const SIZES = { 1440: { w: 1440, h: 900, scale: 2 }, 402: { w: 402, h: 874, scale: 3, phone: true } };

try {
  for (const theme of ['dark', 'light']) {
    for (const size of [1440, 402]) {
      const { w, h, scale, phone } = SIZES[size];
      const name = `${size}-${theme}`;
      const { srv, base } = await serve();
      const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: scale, isMobile: !!phone, hasTouch: !!phone, colorScheme: theme });
      const p = await ctx.newPage();
      p.on('pageerror', e => errors.push(e.message));
      try {
        await p.goto(`${base}?mode=${theme}`, { waitUntil: 'networkidle' });
        await p.locator('#rm-startup').waitFor({ state: 'detached', timeout: 20000 }).catch(() => {});
        await p.evaluate(() => document.fonts.ready);
        await pause(2500); // a few pulses in
        const card = p.locator('article.card', { has: p.locator('[data-card-title]', { hasText: 'the settings page' }) }).first();
        await card.evaluate(e => e.scrollIntoView({ block: 'center' })); await pause(600);
        if (!phone) await p.mouse.move(w * 0.6, 40);
        const r = await card.boundingBox();
        if (r) await p.screenshot({ path: `${out}/card-${name}-${phaseArg}.png`, clip: { x: Math.max(0, r.x - 16), y: Math.max(0, r.y - 16), width: Math.min(w - Math.max(0, r.x - 16), r.width + 32), height: r.height + 32 } });
        const ring = card.locator('svg.ic.st').first();
        const g = await ring.evaluate(e => ({ status: e.getAttribute('data-status'), state: e.getAttribute('data-state'), label: e.getAttribute('aria-label'), animation: getComputedStyle(e).animationName }));
        const rr = await ring.boundingBox();
        const shots = [];
        if (rr) for (const n of [1, 2]) { const f = `${out}/ring-${name}-${phaseArg}-${n}.png`; await p.screenshot({ path: f, clip: { x: rr.x - 4, y: rr.y - 4, width: rr.width + 8, height: rr.height + 8 } }); shots.push(fs.readFileSync(f)); if (n === 1) await pause(500); }
        const turned = shots.length === 2 && !shots[0].equals(shots[1]);
        console.log(`card-${name}-${phaseArg}.png: ${JSON.stringify({ ...g, turned })}`);
        must(g.status === 'active' && g.state === 'active' && g.label === 'Active', `${name}: eng1 mid-shell-command reads Active`, g);
        must(g.animation !== 'none' && turned, `${name}: its ring turns`, { animation: g.animation, turned });
      } finally { await ctx.close(); srv.kill(); }
    }
  }
  must(errors.length === 0, 'no page errors', errors);
} finally { await b.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
console.log(`t348-capture ${phaseArg}: ${fails ? fails + ' FAIL' : 'all PASS'}`);
process.exit(fails ? 1 : 0);
