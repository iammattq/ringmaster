#!/usr/bin/env node
// T446: a member compacting its conversation. On the fixture server, two In progress cards: eng1 (B3) as the watchdog
// reads a compacting member, eng5 at a real permission prompt. "before" is main's reading of the compacting member
// (the watchdog said "at a prompt", so its card read Waiting for you / A permission prompt in its window); "after" is
// this branch's ("compacting": Compacting its conversation, a plain line). The waits are core/board/waiting.mjs's, as
// the board server fills them. At 1440 x 900 (2x, mouse) and 390 x 844 (3x, touch), dark and light, reduced motion:
//   <w>-<mode>-compacting-<tag>.png   eng1's card
//   <w>-<mode>-prompt-<tag>.png       eng5's card (unchanged)
//   <w>-<mode>-board-<tag>.png        the viewport, centred on eng1's card
// PASS or FAIL (after): eng1's card says Compacting its conversation with no Waiting for box; eng5's says Waiting for,
// you, A permission prompt in its window. The before run says what it found (INFO).
// On the PC (a browser), after the page is built (t446-pc.sh): node e2e/t446-capture.mjs <out> <before|after>
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { waitsOf } from '../../core/board/waiting.mjs';

const here = path.dirname(new URL(import.meta.url).pathname);
const [outArg, tag] = process.argv.slice(2);
if (!outArg || !['before', 'after'].includes(tag)) { console.error('usage: t446-capture.mjs <out> <before|after>'); process.exit(2); }
const out = path.resolve(outArg);
fs.mkdirSync(out, { recursive: true });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 't446-capture-'));
const s = JSON.parse(fs.readFileSync(path.join(here, 'fixture', 'state.json'), 'utf8'));
const people = { ...s.watch.people };
people.eng1 = { ...people.eng1, state: tag === 'after' ? 'compacting' : 'at a prompt' };
people.eng5 = { ...people.eng5, state: 'at a prompt' };
s.watch = { ...s.watch, people };
// eng5's latest line a progress one (the sample's is the PM's answer), so its card is a plain member at work
s.inbox = { ...s.inbox, eng5: { at: s.inbox.eng5.at, kind: 'progress', text: 'Webhooks step 2: the retry table' } };
const lines = Object.fromEntries(Object.entries(s.inbox).map(([k, v]) => [k, Array.isArray(v) ? v.at(-1) : v]));
s.waiting = waitsOf(s.work.people, { inbox: lines, watch: s.watch, now: Date.parse(s.recordedAt ?? s.at ?? '2026-01-15T15:00:00Z') });
const stateFile = path.join(tmp, 'state.json');
fs.writeFileSync(stateFile, JSON.stringify(s));

const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
const pause = ms => new Promise(r => setTimeout(r, ms));
const results = [];
const check = (name, ok, got) => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'} ${tag} ${name}${ok || got === undefined ? '' : ': ' + JSON.stringify(got)}`); };
const info = (name, got) => console.log(`INFO ${tag} ${name}: ${JSON.stringify(got)}`);
const settled = async p => { await p.evaluate(() => Promise.all(document.getAnimations().filter(a => a.effect?.getComputedTiming().iterations !== Infinity).map(a => a.finished.catch(() => {})))); await pause(150); };
const srv = spawn('node', [path.join(here, 'fixture-server.mjs')], { env: { ...process.env, FIXTURE_STATE: stateFile }, stdio: ['ignore', 'pipe', 'inherit'] });
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { srv.kill(); process.exit(1); });
const port = await new Promise((res, rej) => { srv.stdout.once('data', d => res(/localhost:(\d+)/.exec(String(d))?.[1] ?? rej(new Error('no port: ' + d)))); srv.once('exit', () => rej(new Error('fixture server exited'))); });
const base = `http://localhost:${port}/`;
const b = await chromium.launch({ executablePath: exe, headless: true });
try {
  for (const [size, w, h, scale, phone] of [['1440', 1440, 900, 2, false], ['390', 390, 844, 3, true]]) {
    for (const mode of ['dark', 'light']) {
      const at = `${size}-${mode}`;
      await fetch(base + '__fixture/reset', { method: 'POST' });
      const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: scale, colorScheme: mode, reducedMotion: 'reduce', ...(phone ? { isMobile: true, hasTouch: true } : {}) });
      const p = await ctx.newPage();
      const errors = []; p.on('pageerror', e => errors.push(e.message));
      await p.goto(base + `?mode=${mode}`, { waitUntil: 'networkidle' });
      await pause(1500); await p.evaluate(() => document.fonts.ready); await settled(p);
      const eng1 = p.locator('article[data-id="B3"]').first(), eng5 = p.locator('article[data-id="eng5"]').first();
      check(`${at}: both cards are on the board`, (await eng1.count()) === 1 && (await eng5.count()) === 1, [await eng1.count(), await eng5.count()]);
      if (!phone) await p.mouse.move(4, h - 4);
      // the same scroll in both runs: eng1's card centred (it sits lower in the after, under the waiting cards)
      // on the phone, settle the strip on In progress (its pill): until a column settles, the others are clipped to the
      // first one's height, which hides the lower In progress cards
      if (phone) { await p.locator('nav button, nav a').filter({ hasText: '6' }).first().click(); await pause(800); await settled(p); }
      await eng1.evaluate(e => e.scrollIntoView({ block: 'center' })); await settled(p);
      const box = await eng1.evaluate(e => { const r = e.getBoundingClientRect(); return [Math.round(r.top), Math.round(r.bottom), innerHeight, Math.round(scrollY)]; });
      check(`${at}: eng1's card is in view on the board`, box[0] >= 0 && box[1] <= box[2], box);
      await p.screenshot({ path: `${out}/${at}-board-${tag}.png` });
      for (const [frame, card] of [['compacting', eng1], ['prompt', eng5]]) {
        if (!(await card.count())) continue;
        // centred in its scroller, clear of the sticky header (an element shot only scrolls it into view, under the header)
        await card.evaluate(e => e.scrollIntoView({ block: 'center' })); await settled(p);
        const under = await card.evaluate(e => { const r = e.getBoundingClientRect(), x = r.left + 24, y = r.top + 8; const at = document.elementFromPoint(x, y); return !!at && !e.contains(at); });
        check(`${at}: ${frame}'s card is clear of anything over it`, !under);
        await card.screenshot({ path: `${out}/${at}-${frame}-${tag}.png` });
      }
      const one = await eng1.innerText(), five = await eng5.innerText();
      if (tag === 'after') {
        check(`${at}: eng1 says Compacting its conversation`, one.includes('Compacting its conversation'), one);
        check(`${at}: eng1 has no Waiting for box and no permission prompt`, (await eng1.locator('[data-hold-box]').count()) === 0 && !/Waiting for|permission prompt/.test(one), one);
      } else info(`${at}: eng1's card`, one);
      check(`${at}: eng5 says Waiting for you, a permission prompt in its window`, /Waiting for/.test(five) && five.includes('A permission prompt in its window'), five);
      check(`${at}: the page never scrolls sideways`, !(await p.evaluate(() => document.documentElement.scrollWidth > innerWidth)));
      check(`${at}: no page errors`, errors.length === 0, errors);
      await ctx.close();
    }
  }
} finally { srv.kill(); await b.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
process.exit(results.every(Boolean) ? 0 : 1);
