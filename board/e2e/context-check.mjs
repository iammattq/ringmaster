#!/usr/bin/env node
// T45: the "clear the PM" item is a warning, an alarm-style card in Your work (not a Run card). Desktop and phone, each
// on a fresh fixture server: BEFORE is the old Run card (R-pm-restart "Clear the PM (context full)"), AFTER is the
// warning (W-pm-context "PM context over 300k", D255: no /clear on it), the card the board draws for a watchdog alarm. Checks the
// AFTER card leads with the Alarm glyph (red, "Needs you") and its id, shows no Run line, opens in the alarm's plain
// dialog with its words and Not now (which hides it); captures both cards closed and the warning
// open, into <out>. T47: the warning's line is the context's bar with its number ("328k of 350k" since T63, red: the fixture has
// no PM reading, so the one the warning was raised at), the dialog has the bar too, /compact and the line
// on the difference. On the PC (a browser), through pc.sh, after the page is built: node e2e/context-check.mjs <out>
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const here = path.dirname(new URL(import.meta.url).pathname);
const out = path.resolve(process.argv[2] ?? 'context-out');
fs.mkdirSync(out, { recursive: true });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'context-check-'));
const raw = JSON.parse(fs.readFileSync(path.join(here, 'fixture', 'state.json'), 'utf8'));
// T50 (D255): the card names the board's Restart PM and never suggests /clear
const NEW = "The PM's context is over 300k tokens, which makes every turn slow and costly. Press Restart PM in the PM's vitals at the top of the board: the PM brings its handoff (.ringmaster/PM-HANDOFF.md) up to date and a fresh conversation starts from it.";
const NOTE = '/compact instead keeps this conversation, with a summary in place of its history.';
const OLD = "The PM's context is over 350k tokens, which makes every turn slow and costly. Once it says .ringmaster/PM-HANDOFF.md is up to date, type /clear in the PM's window: the fresh conversation starts from the handoff.";
// the item first in Your work (the phone's pile shows its top card), no other alarms ahead of it
const variant = (kind) => {
  const s = structuredClone(raw);
  s.watch = { ...s.watch, runs: kind === 'after' ? [{ id: 'W-pm-context', title: 'PM context over 300k', what: NEW, note: NOTE, commands: ['/compact'], context: 328_000, auto: 'pm-guard' }] : [] };
  if (kind === 'before') s.queue = { ...s.queue, run: [{ id: 'R-pm-restart', title: 'Clear the PM (context full)', what: OLD, commands: ['/clear'] }, ...s.queue.run] };
  const f = path.join(tmp, `${kind}.json`);
  fs.writeFileSync(f, JSON.stringify(s));
  return f;
};

const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
const pause = ms => new Promise(r => setTimeout(r, ms));
const results = [];
const check = (name, ok, got) => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok || got === undefined ? '' : ': ' + JSON.stringify(got)}`); };
const settled = async p => { await p.evaluate(() => Promise.all(document.getAnimations().filter(a => a.effect?.getComputedTiming().iterations !== Infinity).map(a => a.finished.catch(() => {})))); await pause(150); };
const servers = [];
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { servers.forEach(x => x.kill()); process.exit(1); });
const serve = (stateFile) => {
  const srv = spawn('node', [path.join(here, 'fixture-server.mjs')], { env: { ...process.env, FIXTURE_STATE: stateFile }, stdio: ['ignore', 'pipe', 'inherit'] });
  servers.push(srv);
  return new Promise((res, rej) => { srv.stdout.once('data', d => res(/localhost:(\d+)/.exec(String(d))?.[1] ?? rej(new Error('no port: ' + d)))); srv.once('exit', () => rej(new Error('fixture server exited'))); });
};
const b = await chromium.launch({ executablePath: exe, headless: true });
try {
  for (const [width, label, phone] of [[1440, 'desktop', false], [390, 'phone', true]]) {
    for (const kind of ['before', 'after']) {
      const base = `http://localhost:${await serve(variant(kind))}/`;
      const p = await b.newPage({ viewport: { width, height: phone ? 844 : 900 }, deviceScaleFactor: phone ? 2 : 1, ...(phone ? { isMobile: true, hasTouch: true } : {}) });
      const errors = []; p.on('pageerror', e => errors.push(e.message));
      await p.goto(base, { waitUntil: 'networkidle' });
      // T611: the startup page (#rm-startup) covers the board for its first seconds; a click by position lands on it
      await p.waitForSelector('#rm-startup', { state: 'detached', timeout: 15_000 }).catch(() => {});
      await pause(1200); await settled(p);
      const section = p.locator('section[aria-label="Your work"]').first();
      const id = kind === 'before' ? 'R-pm-restart' : 'alarm-W-pm-context';
      const card = section.locator(`[data-stack-card="${id}"]`).first();
      // the stack's first card is the item (the phone's pile shows only that one)
      const first = phone ? await section.locator('[role="list"]').first().getAttribute('data-top') : await section.locator('[data-stack-card]').first().getAttribute('data-stack-card');
      // a watchdog alarm leads the stack; a Run card sits after the decides (so the old card is only found, not first)
      if (kind === 'after') check(`${label} after: the item is first in Your work`, first === id, first);
      else check(`${label} before: the old Run card is in Your work`, (await card.count()) === 1);
      // the old Run card sits under the decides: fan the stack out so it is whole to screenshot
      if (kind === 'before') { await p.getByRole('button', { name: /^Show all/ }).first().click(); await pause(900); await settled(p); }
      const face = await card.evaluate(el => ({ text: el.innerText, glyph: el.querySelector('svg.st')?.dataset.status ?? '' }));
      await card.screenshot({ path: `${out}/${kind}-card-${label}.png` });
      if (kind === 'before') {
        check(`${label} before: it is a Run card`, /Run/.test(face.text) && /Clear the PM \(context full\)/.test(face.text), face.text);
      } else {
        check(`${label} after: it is an alarm card (Alarm, W-pm-context, red glyph, no Run line)`, /Alarm/.test(face.text) && /W-pm-context/.test(face.text) && !/\bRun\b/.test(face.text) && face.glyph === 'blocked', face);
        check(`${label} after: titled "PM context over 300k"`, face.text.includes('PM context over 300k') && !face.text.includes('clear the PM'), face.text);
        const bar = await card.evaluate(el => { const b = el.querySelector('[data-ctx-bar]'), f = b?.querySelector('[data-part="fill"]'), t = b?.querySelector('[data-part="track"]');
          return b && { tone: b.dataset.ctxBar, text: b.querySelector('[data-part="value"]')?.innerText.trim(), said: b.querySelector('[data-ctx-text]')?.textContent, fill: Math.round(f.getBoundingClientRect().width / t.getBoundingClientRect().width * 100), colour: getComputedStyle(f).backgroundColor,
            red: (() => { const x = document.createElement('i'); x.style.color = 'var(--rm-red)'; el.append(x); const c = getComputedStyle(x).color; x.remove(); return c; })() }; });
        check(`${label} after: the card's line is the context bar, red, 94% full, "328k of 350k" (T63) (${JSON.stringify(bar)})`, !!bar && bar.tone === 'red' && bar.text === '328k of 350k' && bar.said === '328k of 350k' && Math.abs(bar.fill - 94) <= 1 && bar.colour === bar.red);
        check(`${label} after: no Clear-the-PM Run card`, (await p.getByText('Clear the PM (context full)').count()) === 0);
        const t = await card.locator('[data-card-title]').boundingBox();
        await (phone ? p.touchscreen.tap(t.x + t.width / 2, t.y + t.height / 2) : p.mouse.click(t.x + t.width / 2, t.y + t.height / 2)); await pause(1100); await settled(p);
        const dlg = p.getByRole('dialog'), text = await dlg.innerText();
        check(`${label} after: it opens in the alarm's dialog with the handoff words, Restart PM, "Needs you", and no /clear (D255)`, /handoff/.test(text) && /Press Restart PM/.test(text) && /Needs you/.test(text) && !/\/clear/.test(text), text);
        check(`${label} after: the dialog has the bar, /compact, and the line on the difference`,
          (await dlg.locator('[data-ctx-bar="red"]').count()) === 1 && /328k of 350k/.test(text) && (await dlg.locator('code', { hasText: '/compact' }).count()) === 1 && text.includes(NOTE), text);
        await p.screenshot({ path: `${out}/after-open-${label}.png` });
        await dlg.getByRole('button', { name: 'Not now' }).click(); await pause(1200); await settled(p);
        check(`${label} after: "Not now" hides it`, (await section.locator('[data-stack-card="alarm-W-pm-context"]').count()) === 0);
      }
      check(`${label} ${kind}: no page errors`, errors.length === 0, errors);
      await p.close();
    }
  }
} finally { servers.forEach(x => x.kill()); await b.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
process.exit(results.every(Boolean) ? 0 : 1);
