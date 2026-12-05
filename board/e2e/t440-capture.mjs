#!/usr/bin/env node
// T440: the watchdog blind 10 minutes or more (W-blind, core/watchdog.mjs blindItem) on the board, the card the board
// draws for any watchdog alarm. On the fixture server with the sample state's alarms replaced by W-blind, at 1440 x 900
// (2x, mouse) and 390 x 844 (3x, touch), dark and light, reduced motion:
//   <size>-<mode>-board.png    the board, W-blind first in Your work
//   <size>-<mode>-open.png     W-blind open in the alarm's dialog
// PASS or FAIL: the card is in Your work, first, titled as the watchdog titles it; its dialog has the words and Not now,
// which hides it; no page errors. No before: the alarm doesn't exist on main.
// On the PC (a browser), after the page is built (t440-pc.sh): node e2e/t440-capture.mjs <out>
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const here = path.dirname(new URL(import.meta.url).pathname);
const out = path.resolve(process.argv[2] ?? 't440-out');
fs.mkdirSync(out, { recursive: true });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 't440-capture-'));
const TITLE = "Watchdog blind since 14:05: members' status may be out of date";
const WHAT = "Every watchdog run since 14:05 has run where it can't see the machine's processes (a sandbox?), so it kept its last view of the members, the PM, the heavy jobs' slots and /tmp. A member whose Claude stopped since then still reads active, with no alarm. It clears itself the first time the watchdog runs where it can see them (the ringmaster-watchdog timer).";
const s = JSON.parse(fs.readFileSync(path.join(here, 'fixture', 'state.json'), 'utf8'));
s.watch = { ...s.watch, runs: [{ id: 'W-blind', title: TITLE, what: WHAT, commands: [], snooze: 'blind 2026-01-15T14:05:00+00:00', auto: 'watchdog' }] };
const stateFile = path.join(tmp, 'state.json');
fs.writeFileSync(stateFile, JSON.stringify(s));

const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
const pause = ms => new Promise(r => setTimeout(r, ms));
const results = [];
const check = (name, ok, got) => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok || got === undefined ? '' : ': ' + JSON.stringify(got)}`); };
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
      const section = p.locator('section[aria-label="Your work"]').first();
      const card = section.locator('[data-stack-card="alarm-W-blind"]').first();
      const first = phone ? await section.locator('[role="list"]').first().getAttribute('data-top') : await section.locator('[data-stack-card]').first().getAttribute('data-stack-card');
      check(`${at}: W-blind is first in Your work`, first === 'alarm-W-blind', first);
      const face = (await card.count()) ? await card.innerText() : '';
      check(`${at}: its card is an alarm titled as the watchdog titles it`, /Alarm/.test(face) && face.includes(TITLE), face);
      const cut = (await card.count()) ? await card.locator('[data-card-title]').evaluate(e => e.scrollHeight > e.clientHeight + 1) : true;
      check(`${at}: the card shows its whole title, the time and "out of date" included`, !cut);
      if (!phone) await p.mouse.move(4, h - 4);
      await p.screenshot({ path: `${out}/${at}-board.png` });
      if (await card.count()) {
        const t = await card.locator('[data-card-title]').boundingBox();
        await (phone ? p.touchscreen.tap(t.x + t.width / 2, t.y + t.height / 2) : p.mouse.click(t.x + t.width / 2, t.y + t.height / 2)); await pause(1100); await settled(p);
        const dlg = p.getByRole('dialog'), text = (await dlg.count()) ? await dlg.innerText() : '';
        check(`${at}: it opens in the alarm's dialog with its words`, text.includes(TITLE) && text.includes('kept its last view of the members'), text);
        if (!phone) await p.mouse.move(4, h - 4);
        await p.screenshot({ path: `${out}/${at}-open.png` });
        await dlg.getByRole('button', { name: 'Not now' }).click(); await pause(1200); await settled(p);
        check(`${at}: Not now hides it`, (await section.locator('[data-stack-card="alarm-W-blind"]').count()) === 0);
      }
      check(`${at}: the page never scrolls sideways`, !(await p.evaluate(() => document.documentElement.scrollWidth > innerWidth)));
      check(`${at}: no page errors`, errors.length === 0, errors);
      await ctx.close();
    }
  }
} finally { srv.kill(); await b.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
process.exit(results.every(Boolean) ? 0 : 1);
