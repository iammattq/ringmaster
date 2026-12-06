#!/usr/bin/env node
// T507: a Brainstorm can start a Fable review. On the fixture server with e2e/t507-questions.json's Brainstorms
// (t507-pc.sh builds the state: Q60 with no review, Q62 with one back between its turns, Q64 with $9.40 of $10 spent and
// its last review stopped at its cap), at 1440 x 900 (2x, mouse) and 390 x 844 (3x, touch), dark and light, reduced
// motion, the same script and the same steps before (main) and after:
//   <size>-<mode>-foot-<tag>.png      Q60 open at its foot (after: Start a job beside Respond's row)
//   <size>-<mode>-menu-<tag>.png      Start a job opened (after: Fable review · up to $4 · about 5 min)
//   <size>-<mode>-running-<tag>.png   the review started (after: "Fable review running · cap $4" in the thread)
//   <size>-<mode>-respond-<tag>.png   a Respond sent while it runs (after: the response waits, the review row stays)
//   <size>-<mode>-back-<tag>.png      Q62: its review back with its cost, between its turns
//   <size>-<mode>-stopped-<tag>.png   Q64: a review stopped at its $4 cap, its real cost shown
//   <size>-<mode>-refusal-<tag>.png   Q64's Start a job: $9.40 of $10 spent, and Raise
//   <size>-<mode>-raised-<tag>.png    after Raise: Start a job offers a review again (up to $4)
//   <size>-<mode>-failed-<tag>.png    Q66: a review whose call failed reads as failed, not as one back
// After only, PASS or FAIL each.
//   node e2e/t507-capture.mjs <base url> <out> <before|after>
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

const [baseArg, outArg, tag] = process.argv.slice(2);
if (!baseArg || !outArg || !['before', 'after'].includes(tag)) { console.error('usage: t507-capture.mjs <base url> <out> <before|after>'); process.exit(2); }
const base = baseArg.endsWith('/') ? baseArg : baseArg + '/', out = path.resolve(outArg);
fs.mkdirSync(out, { recursive: true });
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
const pause = ms => new Promise(r => setTimeout(r, ms));
const results = [], errors = [];
const after = tag === 'after';
const text = async l => ((await l.first().textContent({ timeout: 2000 }).catch(() => '')) ?? '').replace(/\s+/g, ' ').trim();
// an attribute, or null when the element isn't there (main's run has no reviews and no menu)
const attr = (l, n) => l.first().getAttribute(n, { timeout: 2000 }).catch(() => null);
const RESPOND = 'And a plain-text version for phones?';

const b = await chromium.launch({ executablePath: exe, headless: true });
try {
  for (const [size, w, h, scale, phone] of [['1440', 1440, 900, 2, false], ['390', 390, 844, 3, true]]) {
    for (const mode of ['dark', 'light']) {
      const at = `${size}-${mode}`;
      const check = (n, ok) => { if (after) results.push(`${ok ? 'PASS' : 'FAIL'} ${tag} ${at}: ${n}`); };
      const shot = name => p.screenshot({ path: `${out}/${at}-${name}-${tag}.png` });
      const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: scale, colorScheme: mode, reducedMotion: 'reduce', ...(phone ? { isMobile: true, hasTouch: true } : {}) });
      const p = await ctx.newPage();
      p.on('pageerror', e => errors.push(`${tag} ${at}: ${e.message}`));
      await fetch(base + '__fixture/reset', { method: 'POST' });
      await p.goto(base + `?mode=${mode}`, { waitUntil: 'networkidle' }); await pause(1500);
      await p.evaluate(() => document.fonts.ready);
      await p.waitForFunction(() => { const s = document.getElementById('rm-startup'); if (!s) return true; const c = getComputedStyle(s); return s.hidden || c.display === 'none' || c.visibility === 'hidden' || c.opacity === '0'; }, null, { timeout: 20000 }).catch(() => {});
      await pause(300);
      const storms = p.locator('section[data-brainstorms]').first();
      const dialog = p.getByRole('dialog').first();
      const press = async l => { if (phone) await l.first().tap(); else { await l.first().hover(); await l.first().click(); } await pause(500); };
      const rest = async () => { if (!phone) { await p.mouse.move(4, h - 4); await pause(300); } };
      const closeAll = async () => { for (let i = 0; i < 3; i++) { await p.keyboard.press('Escape'); await pause(250); } };
      const toEnd = async () => { await dialog.locator('[data-dialog-scroll]').first().evaluate(e => { e.scrollTop = e.scrollHeight; }).catch(() => {}); await pause(300); await rest(); };
      // the thread's row in view: the dialog's scroll box moved so it sits near the top
      const toRow = async el => { await el.first().evaluate(e => { const box = e.closest('[data-dialog-scroll]'); if (box) box.scrollTop += e.getBoundingClientRect().top - box.getBoundingClientRect().top - 24; }).catch(() => {}); await pause(300); await rest(); };
      const open = async id => {
        await closeAll();
        if (!phone) {
          const expand = p.locator('[aria-label^="Open Ideas"]');
          if (await expand.count()) { await expand.click(); await pause(900); }
        }
        const row = storms.locator(`[data-id="${id}"]`).first();
        await row.scrollIntoViewIfNeeded().catch(() => {});
        await press(row); await pause(900);
        const ok = (await dialog.count()) > 0;
        if (!ok) results.push(`FAIL ${tag} ${at}: ${id}'s dialog didn't open`);
        return ok;
      };
      const start = dialog.locator('[data-start-job]').first();
      const item = words => p.getByRole('menuitem', { name: words });
      const reviews = dialog.locator('[data-message="review"]');

      await storms.waitFor({ timeout: 20000 }).catch(() => {});
      // Q60: Start a job, the review running, a Respond while it runs
      if (await open('Q60')) {
        await toEnd();
        await shot('foot');
        check('Start a job in the foot', (await start.count()) === 1);
        if (await start.count()) { await press(start); await pause(400); await rest(); }
        await shot('menu');
        const fable = item(/^Fable review/);
        check(`the menu's item: ${await text(fable)}`, (await text(fable)) === 'Fable review · up to $4 · about 5 min');
        if (await fable.count()) { await press(fable); await pause(1200); }
        await toEnd();
        await shot('running');
        const running = reviews.locator('xpath=self::*[@data-review="running"]');
        check(`the running row: ${await text(running)}`, (await text(running)).startsWith('Fable review running · cap $4'));
        const box = dialog.locator('[data-reply-box] textarea, textarea[aria-label="Response"]').first();
        await box.fill(RESPOND).catch(() => {}); await pause(200);
        await press(dialog.getByRole('button', { name: 'Send' }).last()); await pause(1200);
        await toEnd();
        await shot('respond');
        check('the response sent while it runs', (await text(dialog)).includes(RESPOND));
        check('the review still running after it', (await reviews.locator('xpath=self::*[@data-review="running"]').count()) === 1);
        if (await start.count()) { await press(start); await pause(400); }
        check(`a second review refused while one runs: ${await text(item(/^Fable review/))}`, (await attr(item(/^Fable review/), 'aria-disabled')) === 'true' || (await item(/^Fable review/).isDisabled({ timeout: 2000 }).catch(() => false)));
      }
      // Q62: a review back, with its cost, between the turns it came between
      if (await open('Q62')) {
        const back = reviews.first();
        if (await back.count()) await toRow(back); else await toEnd();
        await shot('back');
        check(`the review back: ${(await text(back)).slice(0, 40)}`, (await attr(back, 'data-review')) === 'back' && (await text(back)).startsWith('Fable review · $0.84 of $4.00'));
        const order = await dialog.locator('[data-message]').evaluateAll(es => es.map(e => e.getAttribute('data-message')));
        check(`its place: ${order.join(', ')}`, order.indexOf('review') > 0 && order.indexOf('review') < order.lastIndexOf('you'));
      }
      // Q64: a review stopped at its cap; Start refused at $9.40 of $10; Raise
      if (await open('Q64')) {
        const stopped = reviews.locator('xpath=self::*[@data-review="stopped"]');
        await toEnd();
        await shot('stopped');
        check(`the stopped review: ${await text(stopped)}`, (await text(stopped)).startsWith('Fable review · $4.31 of $4.00 · stopped at its $4 cap'));
        if (await start.count()) { await press(start); await pause(400); await rest(); }
        await shot('refusal');
        const refused = item(/^Limit reached/), raise = item(/^Raise/);
        check(`refused: ${await text(refused)}`, (await text(refused)) === 'Limit reached · $9.40 of $10 spent');
        check(`Raise offered: ${await text(raise)}`, (await text(raise)) === 'Raise this Brainstorm’s limit to $20');
        if (await raise.count()) { await press(raise); await pause(1200); }
        if (await start.count()) { await press(start); await pause(400); await rest(); }
        await shot('raised');
        check(`after Raise: ${await text(item(/^Fable review/))}`, (await text(item(/^Fable review/))) === 'Fable review · up to $4 · about 5 min');
      }
      // Q66: a review whose call failed
      if (await open('Q66')) {
        const failed = reviews.first();
        if (await failed.count()) await toRow(failed); else await toEnd();
        await shot('failed');
        check(`the failed review: ${(await text(failed.locator('p').first()))}`, (await attr(failed, 'data-review')) === 'failed' && (await text(failed)).startsWith('Fable review failed · $0.00 of $4.00'));
      }
      await closeAll();
      await ctx.close();
    }
  }
} finally { await b.close(); }
for (const r of results) console.log(r);
for (const e of errors) console.log('PAGE ERROR ' + e);
process.exit(results.some(r => r.startsWith('FAIL')) || errors.length ? 1 : 0);
