#!/usr/bin/env node
// T230: the question dialog as a chat. On the fixture server with e2e/t230-questions.json's threads (t230-pc.sh builds
// the state), at 1440 x 900 (mouse) and 402 x 874 (touch), dark and light, the same script before (main) and after:
//   <size>-<mode>-<Q>-top-<tag>.png and <size>-<mode>-<Q>-newest-<tag>.png: each dialog with its body scrolled to the
//   top and to the end: Q30 waiting, Q31 one answer, Q32 three turns (long Markdown), Q35 a response waiting, Q37 archived;
//   402-<mode>-send-typing-<tag>.png and 402-<mode>-send-sent-<tag>.png: a response typed with a simulated keyboard (the
//   visual viewport 336 px short, drawn as a grey band) and sent (main: Respond's box, then Send).
// After only, PASS or FAIL each: the sides and order, the dialog opens on the newest message, the reply box is pinned
// under the actions (no Respond button) and above the simulated keyboard while typing, Send adds the bubble and the
// waiting mark, the archived thread has no box.
//   node e2e/t230-capture.mjs <base url> <out> <before|after>
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

const [baseArg, outArg, tag] = process.argv.slice(2);
if (!baseArg || !outArg || !['before', 'after'].includes(tag)) { console.error('usage: t230-capture.mjs <base url> <out> <before|after>'); process.exit(2); }
const base = baseArg.endsWith('/') ? baseArg : baseArg + '/', out = path.resolve(outArg);
fs.mkdirSync(out, { recursive: true });
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
const pause = ms => new Promise(r => setTimeout(r, ms));
const results = [], errors = [];
const after = tag === 'after';
const KEYBOARD = 336;
const RESPONSE = 'And does the bell keep its count on the phone?';
const FRAMES = ['Q30', 'Q31', 'Q32', 'Q35', 'Q37'];

/** Before the page loads: a visual viewport the check can shorten, as a phone's keyboard does (window.__keyboard(px)). */
const VIEWPORT = () => {
  let kb = 0;
  const v = new EventTarget();
  for (const [k, f] of Object.entries({ height: () => innerHeight - kb, width: () => innerWidth, offsetTop: () => 0, offsetLeft: () => 0, pageTop: () => scrollY, pageLeft: () => scrollX, scale: () => 1 }))
    Object.defineProperty(v, k, { get: f });
  Object.defineProperty(window, 'visualViewport', { get: () => v, configurable: true });
  window.__keyboard = px => {
    kb = px;
    let band = document.getElementById('sim-keyboard');
    if (!band) { band = document.createElement('div'); band.id = 'sim-keyboard'; document.body.append(band); }
    band.style.cssText = `position:fixed;left:0;right:0;bottom:0;height:${px}px;z-index:2147483647;pointer-events:none;background:rgba(128,128,128,.55);display:${px ? 'grid' : 'none'};place-items:center;font:600 14px system-ui;color:#fff`;
    band.textContent = 'keyboard (simulated)';
    v.dispatchEvent(new Event('resize'));
  };
};

const b = await chromium.launch({ executablePath: exe, headless: true });
try {
  for (const [size, w, h, phone] of [['1440', 1440, 900, false], ['402', 402, 874, true]]) {
    for (const mode of ['dark', 'light']) {
      const at = `${size}-${mode}`;
      const check = (n, ok) => results.push(`${ok ? 'PASS' : 'FAIL'} ${tag} ${at}: ${n}`);
      const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, colorScheme: mode, ...(phone ? { isMobile: true, hasTouch: true } : {}) });
      const p = await ctx.newPage();
      p.on('pageerror', e => errors.push(`${tag} ${at}: ${e.message}`));
      await p.addInitScript(VIEWPORT);
      await fetch(base + '__fixture/reset', { method: 'POST' }); // each run from the fixture's threads (a send changes Q31)
      await p.goto(base + `?mode=${mode}`, { waitUntil: 'networkidle' }); await pause(1800);
      await p.evaluate(() => document.fonts.ready);
      const tap = l => (phone ? l.tap() : l.click());
      const dialog = p.getByRole('dialog');
      const qs = p.locator('section[aria-label="Questions"]').first();
      const open = async id => {
        if (id === 'Q37' && !(await qs.locator('[aria-label="Archived questions"]').count())) { const l = qs.locator('[data-archive] button').first(); await l.scrollIntoViewIfNeeded(); await tap(l); await pause(400); }
        const card = qs.locator('[role="listitem"]').filter({ hasText: id }).first();
        await card.scrollIntoViewIfNeeded(); await tap(card); await pause(1300);
      };
      const close = async () => { await p.keyboard.press('Escape'); await pause(900); };
      const body = () => dialog.locator('[data-dialog-scroll]').first();
      const scroll = async to => { await body().evaluate((e, to) => { e.scrollTop = to === 'top' ? 0 : e.scrollHeight; }, to); await pause(250); };

      for (const id of FRAMES) {
        await open(id);
        if (!(await dialog.count())) { results.push(`FAIL ${tag} ${at}: ${id}'s dialog didn't open`); continue; }
        if (after) {
          const m = await dialog.locator('[data-message]').evaluateAll(es => es.map(e => {
            const r = e.getBoundingClientRect(), box = e.closest('[aria-label="Messages"]').getBoundingClientRect();
            return { from: e.getAttribute('data-message'), id: e.getAttribute('data-message-id'), left: r.left - box.left, right: box.right - r.right, width: r.width / box.width };
          }));
          check(`${id}: the designer's and the PM's turns alternate, oldest first (${m.map(x => x.from).join(' ')})`, m.length >= 2 && m.every((x, i) => x.from === (i % 2 ? 'pm' : 'you')));
          check(`${id}: the designer's bubbles sit right, narrower than the thread; the PM's run full width`,
            m.filter(x => x.from === 'you').every(x => x.right < 2 && x.left > 24 && x.width <= 0.86) && m.filter(x => x.from === 'pm').every(x => x.width > 0.9));
          const opened = await body().evaluate(e => e.scrollHeight - e.scrollTop - e.clientHeight);
          check(`${id}: opens on the newest message (${Math.round(opened)} px left below)`, opened < 4);
          const box = dialog.locator('textarea[aria-label="Response"]');
          check(`${id}: no Respond button`, (await dialog.getByRole('button', { name: 'Respond', exact: true }).count()) === 0);
          if (id === 'Q37' || id === 'Q30') check(`${id}: no reply box (${id === 'Q37' ? 'archived' : 'waiting'})`, (await box.count()) === 0);
          else {
            const [a, bx, d] = await Promise.all([dialog.locator('[data-question-actions]').boundingBox(), box.boundingBox(), dialog.boundingBox()]);
            check(`${id}: the reply box sits under the actions, at the dialog's foot`, !!a && !!bx && bx.y > a.y + a.height - 1 && bx.y + bx.height <= Math.min(d.y + d.height, h) + 1);
            check(`${id}: the box is ${id === 'Q35' ? 'off (a response waits)' : 'ready'}`, (await box.isDisabled()) === (id === 'Q35'));
          }
          if (id === 'Q35' || id === 'Q30') check(`${id}: the waiting mark on the PM's side, last`, (await dialog.locator('[data-message="pm"][data-thread-waiting]').last().evaluate(e => !e.parentElement.nextElementSibling && !!e.querySelector('[data-thinking]'))));
        }
        await scroll('top');
        await p.screenshot({ path: `${out}/${at}-${id}-top-${tag}.png` });
        await scroll('end');
        await p.screenshot({ path: `${out}/${at}-${id}-newest-${tag}.png` });
        await close();
      }

      // the send, at 402 with the simulated keyboard (main: Respond opens its box first)
      if (phone) {
        await open('Q31');
        if (!after) { const r = dialog.getByRole('button', { name: 'Respond', exact: true }); if (await r.count()) { await tap(r); await pause(400); } }
        const box = dialog.getByRole('textbox', { name: 'Response' });
        await tap(box); await box.fill(RESPONSE);
        await p.evaluate(px => window.__keyboard(px), KEYBOARD); await pause(500);
        const typed = await box.boundingBox(), send = await dialog.getByRole('button', { name: 'Send' }).boundingBox();
        if (after) check(`typing with the keyboard up: the box and Send above it (box ${Math.round(typed.y + typed.height)}, Send ${Math.round(send.y + send.height)}, keyboard from ${h - KEYBOARD})`,
          typed.y + typed.height <= h - KEYBOARD && send.y + send.height <= h - KEYBOARD && typed.y >= 0);
        await p.screenshot({ path: `${out}/${at}-send-typing-${tag}.png` });
        await tap(dialog.getByRole('button', { name: 'Send' }));
        // the box goes off at the tap, before the board's state shows the response waiting: no second send slips through
        if (after) check('Send: the box off at once, before the board catches up', await dialog.locator('textarea[aria-label="Response"]').isDisabled());
        await pause(900);
        if (after) {
          const last = await dialog.locator('[data-message]').evaluateAll(es => es.slice(-2).map(e => `${e.getAttribute('data-message')}:${e.hasAttribute('data-thread-waiting') ? 'waiting' : e.querySelector('p').textContent.trim()}`));
          check(`Send: the response's bubble, then the waiting mark (${last.join(' | ')})`, last[0] === `you:${RESPONSE}` && last[1] === 'pm:waiting');
          const bx = await dialog.locator('textarea[aria-label="Response"]').boundingBox();
          check(`…the box stays, off, above the keyboard (${bx ? Math.round(bx.y + bx.height) : 'none'})`, !!bx && bx.y + bx.height <= h - KEYBOARD && await dialog.locator('textarea[aria-label="Response"]').isDisabled());
          const end = await body().evaluate(e => e.scrollHeight - e.scrollTop - e.clientHeight);
          check(`…and the thread scrolled to it (${Math.round(end)} px below)`, end < 4);
        }
        await p.screenshot({ path: `${out}/${at}-send-sent-${tag}.png` });
        await p.evaluate(() => window.__keyboard(0));
      }
      await ctx.close();
    }
  }
} finally { await b.close(); }
for (const e of errors) results.push(`FAIL page error: ${e}`);
fs.writeFileSync(`${out}/results-${tag}.txt`, results.join('\n') + '\n');
console.log(results.join('\n'));
const failed = results.filter(r => r.startsWith('FAIL')).length;
console.log(`t230-capture ${tag}: ${failed ? failed + ' FAIL' : 'all PASS'} (${results.length} lines)`);
process.exit(failed ? 1 : 0);
