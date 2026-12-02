#!/usr/bin/env node
// T406 step 2: a brainstorm's conclusion line and Close with conclusion. On the fixture server with
// e2e/t406b-questions.json's threads (Q45: answered, no options, no conclusion; Q48: waiting; Q50: an Options answer and
// a follow-up that picked b, so its conclusion is set; Q49 archived) (t406b-pc.sh builds the state), at 1440 x 900 (2x,
// mouse) and 390 x 844 (3x, touch), dark and light, reduced motion, the same script before (main) and after:
//   <size>-<mode>-list-<tag>.png      Brainstorms' head at the top (after: Q50's conclusion line, "No conclusion yet" on the rest)
//   <size>-<mode>-picked-<tag>.png    Q50's dialog at its foot (after: the conclusion line, "The conclusion" under Q51, Close with conclusion)
//   <size>-<mode>-none-<tag>.png      Q45's dialog at its foot (after: "No conclusion yet", "Use as conclusion" under Q46)
// After only (no before: main has none of it):
//   <size>-<mode>-pick-after.png      Q45: "Use as conclusion" pressed on Q46: its line set
//   <size>-<mode>-closebox-after.png  Q50: Close with conclusion pressed: the box, prefilled from the pick
//   <size>-<mode>-closed-after.png    the list after Q50's close: Q50 gone from it
//   <size>-<mode>-archive-after.png   Archived open: Q50 there, "Closed"
// After only, PASS or FAIL each of those.
//   node e2e/t406b-capture.mjs <base url> <out> <before|after>
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

const [baseArg, outArg, tag] = process.argv.slice(2);
if (!baseArg || !outArg || !['before', 'after'].includes(tag)) { console.error('usage: t406b-capture.mjs <base url> <out> <before|after>'); process.exit(2); }
const base = baseArg.endsWith('/') ? baseArg : baseArg + '/', out = path.resolve(outArg);
fs.mkdirSync(out, { recursive: true });
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
const pause = ms => new Promise(r => setTimeout(r, ms));
const results = [], errors = [];
const after = tag === 'after';
const text = async l => ((await l.first().textContent().catch(() => '')) ?? '').replace(/\s+/g, ' ').trim();
const PICKED = 'A Notes page per release: with the screenshots side by side';
const OWN = 'Notes per release, screenshots side by side, linked from the release card';

const b = await chromium.launch({ executablePath: exe, headless: true });
try {
  for (const [size, w, h, scale, phone] of [['1440', 1440, 900, 2, false], ['390', 390, 844, 3, true]]) {
    for (const mode of ['dark', 'light']) {
      const at = `${size}-${mode}`;
      const check = (n, ok) => results.push(`${ok ? 'PASS' : 'FAIL'} ${tag} ${at}: ${n}`);
      const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: scale, colorScheme: mode, reducedMotion: 'reduce', ...(phone ? { isMobile: true, hasTouch: true } : {}) });
      const p = await ctx.newPage();
      p.on('pageerror', e => errors.push(`${tag} ${at}: ${e.message}`));
      await fetch(base + '__fixture/reset', { method: 'POST' });
      await p.goto(base + `?mode=${mode}`, { waitUntil: 'networkidle' }); await pause(1500);
      await p.evaluate(() => document.fonts.ready);
      await p.waitForFunction(() => { const s = document.getElementById('rm-startup'); if (!s) return true; const c = getComputedStyle(s); return s.hidden || c.display === 'none' || c.visibility === 'hidden' || c.opacity === '0'; }, null, { timeout: 20000 }).catch(() => {});
      await pause(300);
      const list = p.locator('section[aria-label="Brainstorms"]').first();
      const open = list.locator('[role="list"][aria-label="Brainstorms"]');
      const dialog = p.getByRole('dialog');
      const body = dialog.locator('[data-dialog-scroll]').first();
      const press = async l => { if (phone) await l.first().tap(); else { await l.first().hover(); await l.first().click(); } await pause(500); };
      const head = p.locator('[data-brainstorms-head]').first();
      // as T406 step 1's: scroll each scrolling ancestor, then the window, until the head sits near the top
      const toHead = async () => {
        for (let k = 0; k < 4; k++) {
          await head.evaluate((e, m) => {
            e.scrollIntoView({ block: 'start' });
            const off = () => e.getBoundingClientRect().top - m;
            for (let a = e.parentElement; a; a = a.parentElement) {
              const y = getComputedStyle(a).overflowY;
              if ((y === 'auto' || y === 'scroll') && a.scrollHeight > a.clientHeight) a.scrollTop += off();
            }
            window.scrollBy(0, off());
          }, phone ? 130 : 90);
          await pause(400);
          if (await head.evaluate((e, m) => Math.abs(e.getBoundingClientRect().top - m) < 40, phone ? 130 : 90)) break;
        }
      };
      const rest = async () => { if (!phone) { await p.mouse.move(4, h - 4); await pause(300); } };
      const closeAll = async () => { for (let i = 0; i < 3; i++) { await p.keyboard.press('Escape'); await pause(250); } };
      const ids = () => open.locator('[data-id]').evaluateAll(es => es.map(e => e.getAttribute('data-id')));
      const openThread = async id => {
        const c = list.locator(`[data-id="${id}"]`).first();
        await c.scrollIntoViewIfNeeded().catch(() => {}); await press(c); await pause(900);
        if (!(await dialog.count())) { results.push(`FAIL ${tag} ${at}: ${id}'s dialog didn't open`); return false; }
        await body.evaluate(e => { e.scrollTop = e.scrollHeight; }).catch(() => {}); await pause(300); await rest();
        return true;
      };

      if (!phone) {
        const expand = p.locator('[aria-label^="Open Ideas"]');
        await expand.waitFor({ timeout: 20000 }).catch(() => {});
        if (await expand.count()) { await expand.click(); await pause(900); }
      }
      await list.waitFor({ timeout: 20000 }).catch(() => {});
      if (!(await list.count())) { results.push(`FAIL ${tag} ${at}: no Brainstorms list (${errors.join(' | ') || 'no page error'})`); await ctx.close(); continue; }

      await toHead(); await rest();
      const top = await head.evaluate(e => Math.round(e.getBoundingClientRect().top)).catch(() => -1);
      check(`Brainstorms' head near the top (top ${top}px)`, top >= 0 && top < h * 0.3);
      await p.screenshot({ path: `${out}/${at}-list-${tag}.png` });
      if (after) {
        check(`the open list: ${(await ids()).join(', ')}`, (await ids()).sort().join('|') === 'Q45|Q48|Q50');
        const q50 = list.locator('[data-id="Q50"] [data-conclusion]');
        check(`Q50's card: ${await text(q50)}`, (await q50.getAttribute('data-conclusion')) === 'set' && (await text(q50)) === `Conclusion: ${PICKED}`);
        for (const id of ['Q45', 'Q48']) {
          const c = list.locator(`[data-id="${id}"] [data-conclusion]`);
          check(`${id}'s card: ${await text(c)}`, (await c.getAttribute('data-conclusion').catch(() => '')) === 'none' && (await text(c)) === 'No conclusion yet');
        }
      }

      // a brainstorm with its conclusion line, and one with none: each dialog at its foot
      if (await openThread('Q50')) {
        await p.screenshot({ path: `${out}/${at}-picked-${tag}.png` });
        if (after) {
          check(`Q50's foot: ${await text(dialog.locator('[data-conclusion]'))}`, (await text(dialog.locator('[data-conclusion="set"]'))).endsWith(PICKED));
          check('Q51 marked as the conclusion', (await dialog.locator('[data-pick-mark="picked"]').count()) === 1);
        }
        await closeAll();
      }
      if (await openThread('Q45')) {
        await p.screenshot({ path: `${out}/${at}-none-${tag}.png` });
        if (after) {
          check(`Q45's foot: ${await text(dialog.locator('[data-conclusion]'))}`, (await text(dialog.locator('[data-conclusion="none"]'))).includes('No conclusion yet'));
          // Use as conclusion on the designer's follow-up Q46: the line set from its words
          const mark = dialog.locator('[data-pick-mark="Q46"]');
          check('Use as conclusion under Q46', (await mark.count()) === 1);
          await press(mark); await pause(700);
          await body.evaluate(e => { e.scrollTop = e.scrollHeight; }).catch(() => {}); await pause(300); await rest();
          check(`picked: ${await text(dialog.locator('[data-conclusion]'))}`, (await text(dialog.locator('[data-conclusion="set"]'))).includes("I like the empty states. What would Queued's say?") && (await dialog.locator('[data-pick-mark="picked"]').count()) === 1);
          await p.screenshot({ path: `${out}/${at}-pick-after.png` });
        }
        await closeAll();
      }
      if (!after) { await ctx.close(); continue; }

      // Close with conclusion on Q50: the box prefilled, required, then the thread leaves the list
      if (await openThread('Q50')) {
        await press(dialog.locator('[data-close-brainstorm]'));
        const box = dialog.locator('[data-close-box] textarea');
        check(`the box prefilled from the pick (${JSON.stringify(await box.inputValue().catch(() => ''))})`, (await box.inputValue().catch(() => '')) === PICKED);
        await box.fill('');
        check('Close off with an empty conclusion', await dialog.locator('[data-close-send]').isDisabled());
        await box.fill(OWN);
        await body.evaluate(e => { e.scrollTop = e.scrollHeight; }).catch(() => {}); await pause(300); await rest();
        await p.screenshot({ path: `${out}/${at}-closebox-after.png` });
        await press(dialog.locator('[data-close-send]')); await pause(900);
        check('the dialog closes on Close', (await dialog.count()) === 0);
        await closeAll();
      }
      await toHead(); await rest();
      check(`after the close, the open list: ${(await ids()).join(', ')}`, (await ids()).sort().join('|') === 'Q45|Q48');
      await p.screenshot({ path: `${out}/${at}-closed-after.png` });
      const fold = list.locator('[data-archive="brainstorms"] .archive-link');
      check(`Archived · 2 (${await text(fold)})`, (await text(fold)) === 'Archived · 2');
      await press(fold);
      const away = list.locator('#brainstorms-archive');
      const closed = away.locator('[data-id="Q50"]');
      check(`Q50 in the archive, ${await closed.getAttribute('aria-label').catch(() => '')}`, (await closed.count()) === 1 && (await closed.getAttribute('aria-label')).endsWith(', closed'));
      await away.evaluate((e, m) => { e.style.scrollMarginTop = m; e.scrollIntoView({ block: 'start' }); }, phone ? '160px' : '120px'); await pause(400); await rest();
      await p.screenshot({ path: `${out}/${at}-archive-after.png` });
      // still openable: its dialog says Closed with its conclusion, no Unarchive
      await press(closed); await pause(900);
      await body.evaluate(e => { e.scrollTop = e.scrollHeight; }).catch(() => {}); await pause(300);
      check(`Q50 opens from the archive: ${await text(dialog.locator('[data-conclusion="closed"]'))}`, (await text(dialog.locator('[data-conclusion="closed"]'))).endsWith(OWN) && (await dialog.getByRole('button', { name: 'Unarchive' }).count()) === 0);
      await closeAll();
      await ctx.close();
    }
  }
} finally { await b.close(); }
for (const r of results) console.log(r);
for (const e of errors) console.log('PAGE ERROR ' + e);
process.exit(results.some(r => r.startsWith('FAIL')) || errors.length ? 1 : 0);
