#!/usr/bin/env node
// T628 item 5: on the phone a chat's words can be selected; the page's controls still can't. On the fixture server
// (fixture-server.mjs, FIXTURE_DIST: the build to show) at 402 x 874, touch, 3x, light, the same script before (main's
// build) and after (this branch's):
//   idea-402-select-<tag>.png  the idea chat (ideas-chat's Q925) with its answer landed, a drag across the answer's words
//                              (the selection, if any, highlighted)
//   q-402-select-<tag>.png     Q32's thread (a question's dialog, opened from Your work): a drag across the question's
//                              own words and then across the PM's answer
// Each check: the words' computed user-select (text after, none before), the selection a drag across them leaves, and
// a drag and a long-press (touch, held 900 ms) on a button: nothing selected (the page's button keeps user-select none;
// the dialog is portaled outside the page's select-none, so its button's is a note). After only, PASS or FAIL; exits non-zero
// on a FAIL or a page error. The before run takes the same frames and only notes.
//   node e2e/t628-capture.mjs <out> <dist> <before|after>
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const [outArg, distArg, tag] = process.argv.slice(2);
if (!outArg || !distArg || !['before', 'after'].includes(tag)) { console.error('usage: t628-capture.mjs <out> <dist> <before|after>'); process.exit(2); }
const out = path.resolve(outArg), after = tag === 'after';
fs.mkdirSync(out, { recursive: true });
const here = path.dirname(new URL(import.meta.url).pathname);
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
const pause = ms => new Promise(r => setTimeout(r, ms));
let fails = 0;
const errors = [];
const must = (ok, l, extra) => { if (!ok && after) fails++; console.log((ok ? 'PASS ' : after ? 'FAIL ' : 'NOTE (before) ') + l + (extra === undefined ? '' : ' ' + JSON.stringify(extra))); };
const note = (l, extra) => console.log('NOTE ' + l + (extra === undefined ? '' : ' ' + JSON.stringify(extra)));

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 't628-'));
const load = f => JSON.parse(fs.readFileSync(path.join(here, f), 'utf8'));
const s = load('fixture/state.json');
s.questions = load('t230-questions.json').questions;
fs.writeFileSync(path.join(tmp, 'state.json'), JSON.stringify(s));
const NOW = '2026-01-15T15:30:00.000Z';
const serve = () => {
  const srv = spawn('node', [path.join(here, 'fixture-server.mjs')], { env: { ...process.env, FIXTURE_DIST: path.resolve(distArg), FIXTURE_STATE: path.join(tmp, 'state.json'), FIXTURE_PULSE_MS: '0', FIXTURE_NOW: NOW }, stdio: ['ignore', 'pipe', 'inherit'] });
  return new Promise((res, rej) => { srv.stdout.once('data', d => { const port = /localhost:(\d+)/.exec(String(d))?.[1]; port ? res({ srv, base: `http://localhost:${port}/` }) : rej(new Error('no port: ' + d)); }); srv.once('exit', () => rej(new Error('fixture server exited'))); });
};
const ANSWER = ['Yes: the bell keeps its count on the phone too.', '', 'It reads the count from the board\'s state on each push, so the phone and the laptop show the same number. The upload keeps its size limit.'].join('\n');

/** The element's computed user-select (the -webkit- one where it differs). */
const selectOf = l => l.evaluate(e => { const c = getComputedStyle(e); return c.webkitUserSelect || c.userSelect; });
const clearSel = p => p.evaluate(() => getSelection()?.removeAllRanges());
const selected = p => p.evaluate(() => String(getSelection() ?? '').trim());
/** A mouse drag from the element's first line to its end: what a reader's drag selects. */
async function drag(p, l) {
  await l.scrollIntoViewIfNeeded(); await pause(200);
  const r = await l.boundingBox();
  await clearSel(p);
  await p.mouse.move(r.x + 3, r.y + 8); await p.mouse.down();
  await p.mouse.move(r.x + r.width / 2, r.y + r.height / 2, { steps: 6 });
  await p.mouse.move(r.x + r.width - 3, r.y + r.height - 4, { steps: 6 }); await p.mouse.up();
  await pause(200);
  return selected(p);
}
/** A touch held 900 ms in the element's middle (CDP touch events): iOS's long-press. */
async function hold(p, cdp, l) {
  await l.scrollIntoViewIfNeeded(); await pause(200);
  const r = await l.boundingBox(), pt = { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  await clearSel(p);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [pt] }); await pause(900);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await pause(300);
  return selected(p);
}
/** The text checks on one message's words, and the button's. */
async function check(p, cdp, name, words, button, { shot, inPage }) {
  const us = await selectOf(words);
  must(us === 'text', `${name}: the words' user-select is text`, us);
  // a long-press on the words (touch): headless Chromium may not select on a hold, so it's a note
  note(`${name}: a long-press on the words selects`, await hold(p, cdp, words));
  const got = await drag(p, words);
  must(got.length > 10, `${name}: a drag across the words selects them`, got.slice(0, 60));
  if (shot) await p.screenshot({ path: shot });
  // the button last: a hold's release can tap it
  const bus = await selectOf(button);
  // a dialog sits outside the page's select-none (portaled to the body): its buttons were never under it
  if (inPage) must(bus === 'none', `${name}: the button's user-select stays none`, bus);
  else note(`${name}: the button's user-select (outside the page's select-none)`, bus);
  const bDrag = await drag(p, button);
  must(bDrag === '', `${name}: a drag on the button selects nothing`, bDrag);
  const bHold = await hold(p, cdp, button);
  must(bHold === '', `${name}: a long-press on the button selects nothing`, bHold);
  await clearSel(p);
  return got;
}

const b = await chromium.launch({ executablePath: exe, headless: true });
const context = () => b.newContext({ viewport: { width: 402, height: 874 }, deviceScaleFactor: 3, colorScheme: 'light', isMobile: true, hasTouch: true });
try {
  // ---- the idea chat (in the page, under its select-none) ----
  {
    const { srv, base } = await serve();
    const ctx = await context(), p = await ctx.newPage(), cdp = await ctx.newCDPSession(p);
    p.on('pageerror', e => errors.push(`idea: ${e.message}`));
    try {
      await p.goto(`${base}?fixture=ideas-chat&mode=light`, { waitUntil: 'networkidle' });
      await p.locator('#rm-startup').waitFor({ state: 'detached', timeout: 20000 }).catch(() => {});
      await pause(1500);
      const view = p.locator('[data-view-switch] [role="radio"]').filter({ hasText: /^Idea$/ }).first();
      if ((await p.getAttribute('[data-shape]', 'data-view')) !== 'idea') { await view.tap(); await p.waitForSelector('[data-shape][data-view="idea"]'); await pause(900); }
      await p.locator('[data-pane="ideas"] [data-id="Q925"] button').first().tap();
      await p.waitForSelector('[data-pane="chat"][data-idea="Q925"]'); await pause(1200);
      await p.request.post(`${base}__fixture/answer`, { data: { project: 'ideas-chat', id: 'Q925', text: ANSWER } }); await pause(1800);
      const pane = p.locator('[data-pane="chat"][data-idea="Q925"]');
      const words = pane.locator('[data-message="pm"] .md p').last();
      note('idea: inside the page\'s select-none', await words.evaluate(e => !!e.closest('[data-shape].select-none')));
      // the view switch's Project: a control on the same page
      const button = p.locator('[data-view-switch] [role="radio"]').filter({ hasText: /^Project$/ }).first();
      await check(p, cdp, 'idea (the PM\'s answer)', words, button, { shot: `${out}/idea-402-select-${tag}.png`, inPage: true });
    } catch (e) { must(false, `idea: ${e.message.split('\n')[0]}`); await p.screenshot({ path: `${out}/idea-402-error-${tag}.png` }).catch(() => {}); }
    await ctx.close(); srv.kill();
  }
  // ---- a question's thread (its dialog): the question's words and the answer's ----
  {
    const { srv, base } = await serve();
    const ctx = await context(), p = await ctx.newPage(), cdp = await ctx.newCDPSession(p);
    p.on('pageerror', e => errors.push(`q: ${e.message}`));
    try {
      await p.goto(`${base}?mode=light`, { waitUntil: 'networkidle' });
      await p.locator('#rm-startup').waitFor({ state: 'detached', timeout: 20000 }).catch(() => {});
      await pause(1500);
      for (const sel of ['[data-stack-card="answer-Q32"]', 'button.track-item[data-id="Q32"]']) {
        if (await p.locator('[role="dialog"] [data-answer-scroll]').count()) break;
        const el = p.locator(sel).first();
        if (!(await el.count())) continue;
        await el.evaluate(e => {
          e.scrollIntoView({ block: 'center' });
          if (e.tagName === 'BUTTON') return e.click();
          const r = e.getBoundingClientRect(), at = { bubbles: true, cancelable: true, composed: true, isPrimary: true, pointerId: 1, pointerType: 'mouse', button: 0, buttons: 1, clientX: r.left + 24, clientY: r.top + 16 };
          e.dispatchEvent(new PointerEvent('pointerdown', at)); e.dispatchEvent(new PointerEvent('pointerup', { ...at, buttons: 0 })); e.dispatchEvent(new MouseEvent('click', at));
        }); await pause(1400);
      }
      const dialog = p.getByRole('dialog').last();
      await dialog.waitFor({ timeout: 5000 });
      note('q: the dialog inside the page\'s select-none', await dialog.evaluate(e => !!e.closest('[data-shape].select-none')));
      const asked = dialog.locator('[data-message="you"] p').first();
      const answer = dialog.locator('[data-message="pm"] .md p').last();
      const send = dialog.getByRole('button', { name: 'Send' }).first();
      await check(p, cdp, 'q (the question\'s words)', asked, send, { inPage: false });
      await check(p, cdp, 'q (the PM\'s answer)', answer, send, { shot: `${out}/q-402-select-${tag}.png`, inPage: false });
    } catch (e) { must(false, `q: ${e.message.split('\n')[0]}`); await p.screenshot({ path: `${out}/q-402-error-${tag}.png` }).catch(() => {}); }
    await ctx.close(); srv.kill();
  }
} finally { await b.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
for (const e of errors) must(false, `page error: ${e}`);
console.log(`t628-capture ${tag}: ${fails ? fails + ' FAIL' : 'done'}`);
process.exit(after && fails ? 1 : 0);
