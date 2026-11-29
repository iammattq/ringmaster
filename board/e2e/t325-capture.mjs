#!/usr/bin/env node
// T325: Needs work on a paired look ends the pair: step 1's Send writes the look's answer alone and its decide goes with
// it, withdrawn (not answered), so Your work shows neither card after. Good still goes on to step 2. T315's capture with
// T325's caption and checks. On the fixture server (fixture-server.mjs, FIXTURE_DIST: the build to show; its sample
// state with the pair L8 + D14 of fixture/pair.json first), the same frames before (main's build) and after (this
// branch's):
//   node e2e/t325-capture.mjs <out> <dist> [before|after]
//   pair-needswork-<w>-<theme>-<phase>.png   L8, step 1, Needs work picked and its reason typed: the caption
//   after-send-<w>-<theme>-<phase>.png       Your work after Send (main: D14 alone; after: neither)
//   pair-good-<w>-<theme>-<phase>.png        D14, step 2, after Good and Next (unchanged)
// 1440 x 900 (2x) and 402 x 874 (3x, a phone), dark and light, reduced motion. After only, PASS/FAIL checks: the
// caption; Send posts one `answers` action carrying L8's answer alone; D14 is off the queue and unanswered; Your work
// shows neither L8 nor D14; Good shows Next, and Next lands on step 2. `before` logs NOTE lines. Exits non-zero on a
// FAIL or a page error.
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const [outArg, distArg, phaseArg = 'after'] = process.argv.slice(2);
if (!outArg || !distArg) { console.error('usage: t325-capture.mjs <out> <dist> [before|after]'); process.exit(2); }
const out = path.resolve(outArg), after = phaseArg === 'after';
fs.mkdirSync(out, { recursive: true });
const here = path.dirname(new URL(import.meta.url).pathname);
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
const pause = ms => new Promise(r => setTimeout(r, ms));
let fails = 0;
const must = (ok, l, extra) => { if (!ok && after) fails++; console.log((ok ? 'PASS ' : after ? 'FAIL ' : 'NOTE (before) ') + l + (ok || extra === undefined ? '' : ' ' + JSON.stringify(extra))); };

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 't325-'));
const load = f => JSON.parse(fs.readFileSync(path.join(here, 'fixture', f), 'utf8'));
const s = load('state.json'), pair = load('pair.json');
s.queue = { ...s.queue, decide: [...pair.decide, ...s.queue.decide], look: [...pair.look, ...s.queue.look] };
s.watch = { ...s.watch, runs: [] };
fs.writeFileSync(path.join(tmp, 'state.json'), JSON.stringify(s));

const serve = () => {
  const srv = spawn('node', [path.join(here, 'fixture-server.mjs')], { env: { ...process.env, FIXTURE_DIST: path.resolve(distArg), FIXTURE_STATE: path.join(tmp, 'state.json'), FIXTURE_PULSE_MS: '0' }, stdio: ['ignore', 'pipe', 'inherit'] });
  return new Promise((res, rej) => { srv.stdout.once('data', d => { const port = /localhost:(\d+)/.exec(String(d))?.[1]; port ? res({ srv, base: `http://localhost:${port}/` }) : rej(new Error('no port: ' + d)); }); srv.once('exit', () => rej(new Error('fixture server exited'))); });
};
const SIZES = { 1440: { w: 1440, h: 900, scale: 2 }, 402: { w: 402, h: 874, scale: 3, phone: true } };
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const REASON = 'the gap under the header is off';
const errors = [];

const b = await chromium.launch({ executablePath: exe, headless: true });
try {
  for (const theme of ['dark', 'light']) for (const size of [1440, 402]) {
    const { w, h, scale, phone } = SIZES[size], name = `${size}-${theme}`;
    // each frame on a fresh server: the Needs work path answers L8
    for (const path_ of ['needswork', 'good']) {
      const { srv, base } = await serve();
      const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: scale, ...(phone ? { isMobile: true, hasTouch: true, userAgent: IPHONE } : {}), colorScheme: theme, reducedMotion: 'reduce' });
      const p = await ctx.newPage();
      p.on('pageerror', e => errors.push(`${name}: ${e.message}`));
      const actions = []; p.on('request', r => { if (r.url().endsWith('/api/action') && r.method() === 'POST') { const a = JSON.parse(r.postData() ?? '{}'); if (a.kind !== 'viewed') actions.push(a); } });
      const press = l => (phone ? l.tap() : l.click());
      const tag = `${name} ${path_}`;
      try {
        await p.goto(`${base}?mode=${theme}`, { waitUntil: 'networkidle' });
        await p.locator('#rm-startup').waitFor({ state: 'detached', timeout: 20000 }).catch(() => {});
        await p.evaluate(() => document.fonts.ready); await pause(800);
        if (!phone) await p.mouse.move(w - 4, h - 4);
        await p.evaluate(() => dispatchEvent(new CustomEvent('rm-open', { detail: 'L8' }))); await pause(1200);
        await p.evaluate(() => Promise.all([...document.querySelectorAll('[role="dialog"] img')].map(i => i.decode().catch(() => {}))));
        const dialog = p.getByRole('dialog');
        const step1 = dialog.getByRole('region', { name: 'Step 1 of 2: Look L8' });
        const next = step1.getByRole('button', { name: 'Next', exact: true }), send = step1.getByRole('button', { name: 'Send', exact: true });
        if (path_ === 'needswork') {
          await press(step1.locator('#look-notes')); await step1.locator('#look-notes').fill(REASON);
          await press(step1.getByRole('group', { name: 'The look' }).getByRole('button', { name: 'Needs work' })); await pause(300);
          // the notes box can hold focus with a caret: blur it, so both sides shoot the same
          await p.evaluate(() => document.activeElement?.blur?.()); await pause(200);
          await p.screenshot({ path: `${out}/pair-needswork-${name}-${phaseArg}.png` });
          must((await send.count()) === 1 && await send.isEnabled() && (await next.count()) === 0, `${tag}: Needs work and its reason show Send on step 1, no Next`);
          must((await step1.innerText()).includes('Sends the look; the decision goes with it'), `${tag}: …captioned "Sends the look; the decision goes with it"`);
          await press(send); await pause(1200);
          await p.screenshot({ path: `${out}/after-send-${name}-${phaseArg}.png` });
          const st = await (await fetch(base + 'api/state')).json();
          must(actions.length === 1 && actions[0].kind === 'answers' && actions[0].answers.length === 1 && actions[0].answers[0].id === 'L8', `${tag}: Send posts one action with the look's answer alone`, actions);
          must(st.answers.L8 === 'Needs work: ' + REASON && !('D14' in st.answers), `${tag}: L8's answer is its verdict and notes; D14 isn't answered`, st.answers);
          must(!st.queue.decide.some(d => d.id === 'D14'), `${tag}: D14 is withdrawn: off the queue`);
          must((await dialog.count()) === 0, `${tag}: the dialog closes`);
          const work = p.locator('section[aria-label="Your work"]').first();
          must((await work.locator('[data-stack-card="L8"]').count()) === 0 && (await work.locator('[data-stack-card="D14"]').count()) === 0, `${tag}: Your work shows neither L8 nor D14`);
        } else {
          await press(step1.getByRole('group', { name: 'The look' }).getByRole('button', { name: 'Good' })); await pause(300);
          must((await next.count()) === 1 && await next.isEnabled() && (await send.count()) === 0, `${tag}: Good shows Next on step 1, no Send`);
          await press(next); await pause(1200);
          await p.evaluate(() => document.activeElement?.blur?.()); await pause(200);
          await p.screenshot({ path: `${out}/pair-good-${name}-${phaseArg}.png` });
          must((await dialog.getByRole('region', { name: 'Step 2 of 2: Decide D14' }).count()) === 1 && actions.length === 0, `${tag}: …and Next lands on step 2, the decide, sending nothing`, actions);
        }
      } finally { await ctx.close(); srv.kill(); }
    }
  }
  must(errors.length === 0, 'no page errors', errors);
} finally { await b.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
console.log(`t325-capture ${phaseArg}: ${fails ? fails + ' FAIL' : 'all PASS'}`);
process.exit(fails ? 1 : 0);
