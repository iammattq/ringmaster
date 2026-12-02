#!/usr/bin/env node
// T406 step 3: the left column (the open count, Ask, Brainstorms, Studies, Later), a read answer, a third turn, Later's
// fold and the add menu. On the fixture server with e2e/t406c-questions.json's threads (t406b's, and Q43: an answer
// already read) (t406c-pc.sh builds the state), at 1440 x 900 (2x, mouse) and 390 x 844 (3x, touch), dark and light,
// reduced motion, the same script and the same steps before (main) and after:
//   <size>-<mode>-column-<tag>.png        the column's top (after: Open: 3 brainstorms, …; Ask with Q43 on one line)
//   <size>-<mode>-work-unread-<tag>.png   Your work with Q40's answer in it
//   <size>-<mode>-answer-open-<tag>.png   Q40 opened from Ask
//   <size>-<mode>-answer-folded-<tag>.png Ask after Q40's dialog closes (after: Q40 folded to its line)
//   <size>-<mode>-work-read-<tag>.png     Your work after that (after: Q40's answer gone from it)
//   <size>-<mode>-third-turn-<tag>.png    Q41 (two turns) with a third sent from its dialog
//   <size>-<mode>-brainstorms-<tag>.png   Brainstorms after it (after: Q41 in it, gone from Ask)
//   <size>-<mode>-later-folded-<tag>.png  Later (main: Ideas) folded
//   <size>-<mode>-later-open-<tag>.png    Later (main: Ideas) open
//   <size>-<mode>-fab-<tag>.png           the add menu opened (after: on Ask, its box focused)
//   <size>-<mode>-fab-list-<tag>.png      the add menu's list (after: Ask, New task, Save for later)
// After only, PASS or FAIL each.
//   node e2e/t406c-capture.mjs <base url> <out> <before|after>
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

const [baseArg, outArg, tag] = process.argv.slice(2);
if (!baseArg || !outArg || !['before', 'after'].includes(tag)) { console.error('usage: t406c-capture.mjs <base url> <out> <before|after>'); process.exit(2); }
const base = baseArg.endsWith('/') ? baseArg : baseArg + '/', out = path.resolve(outArg);
fs.mkdirSync(out, { recursive: true });
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
const pause = ms => new Promise(r => setTimeout(r, ms));
const results = [], errors = [];
const after = tag === 'after';
const text = async l => ((await l.first().textContent().catch(() => '')) ?? '').replace(/\s+/g, ' ').trim();
const Q40 = 'Is the search page waiting on anything from me?';
const THIRD = 'And the empty state on the phone?';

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
      const ask = p.locator('section[data-questions]').first();
      const askList = ask.locator('[role="list"]').first();
      const storms = p.locator('section[data-brainstorms] [role="list"][aria-label="Brainstorms"]').first();
      const work = p.locator('section[aria-label="Your work"]').first();
      const dialog = p.getByRole('dialog');
      const press = async l => { if (phone) await l.first().tap(); else { await l.first().hover(); await l.first().click(); } await pause(500); };
      const rest = async () => { if (!phone) { await p.mouse.move(4, h - 4); await pause(300); } };
      const closeAll = async () => { for (let i = 0; i < 3; i++) { await p.keyboard.press('Escape'); await pause(250); } };
      // as T406 step 1's: scroll each scrolling ancestor, then the window, until the element sits near the top
      const toTop = async (el, m = phone ? 130 : 90) => {
        for (let k = 0; k < 4; k++) {
          await el.evaluate((e, m) => {
            e.scrollIntoView({ block: 'start' });
            const off = () => e.getBoundingClientRect().top - m;
            for (let a = e.parentElement; a; a = a.parentElement) {
              const y = getComputedStyle(a).overflowY;
              if ((y === 'auto' || y === 'scroll') && a.scrollHeight > a.clientHeight) a.scrollTop += off();
            }
            window.scrollBy(0, off());
          }, m).catch(() => {});
          await pause(400);
          if (await el.evaluate((e, m) => Math.abs(e.getBoundingClientRect().top - m) < 40, m).catch(() => true)) break;
        }
        await rest();
      };
      const toWork = async () => { await p.evaluate(() => window.scrollTo(0, 0)); await pause(300); await rest(); };
      const inWork = async () => (await text(work)).includes(Q40);

      if (!phone) {
        const expand = p.locator('[aria-label^="Open Ideas"]');
        await expand.waitFor({ timeout: 20000 }).catch(() => {});
        if (await expand.count()) { await expand.click(); await pause(900); }
      }
      await ask.waitFor({ timeout: 20000 }).catch(() => {});
      if (!(await ask.count())) { results.push(`FAIL ${tag} ${at}: no Ask list (${errors.join(' | ') || 'no page error'})`); await ctx.close(); continue; }

      // the column's top: on the phone, its page in the strip
      // the same scroll before and after (review 1): Ask's section (main: Questions) at a fixed offset, with room above it
      // for the column's head and, after, the open count
      const count = p.locator('[data-open-count]').first();
      await toTop(ask, phone ? 220 : 180);
      await shot('column');
      check(`the open count: ${await text(count)}`, (await text(count)) === 'Open: 3 brainstorms, 0 studies' || /^Open: \d+ brainstorms?, \d+ stud(y|ies)$/.test(await text(count)));
      const q43 = askList.locator('.ask-row[data-id="Q43"]');
      check(`Q43 (read) on one line: ${await text(q43)}`, (await q43.count()) === 1 && (await q43.locator('[data-ask-line]').count()) === 1);
      const order = await p.evaluate(() => [...document.querySelectorAll('[data-open-count], section[data-questions], section[data-brainstorms], section[data-studies], section[data-later]')]
        .filter(e => e.closest('[data-questions], [data-brainstorms], [data-studies], [data-later]') === e || e.hasAttribute('data-open-count'))
        .map(e => e.hasAttribute('data-open-count') ? 'count' : e.getAttribute('aria-label')));
      // the fixture has no studies, so Studies is absent (it shows only with one)
      check(`the column's order: ${order.join(', ')}`, order.join('|') === 'count|Ask|Brainstorms|Later' || order.join('|') === 'count|Ask|Brainstorms|Studies|Later');

      // a read answer leaves Your work: Q40's answer there, open it from Ask, close it
      await toWork();
      check('Q40 in Your work before it is read', await inWork());
      await shot('work-unread');
      const q40 = askList.locator('[data-id="Q40"]').first();
      await toTop(ask);
      await press(q40); await pause(900);
      if (await dialog.count()) {
        await rest();
        await shot('answer-open');
        await closeAll();
      } else results.push(`FAIL ${tag} ${at}: Q40's dialog didn't open`);
      await toTop(ask); await pause(400);
      await shot('answer-folded');
      check('Q40 folded to its line after its dialog closes', (await askList.locator('.ask-row[data-id="Q40"] [data-ask-line]').count()) === 1);
      await toWork();
      await shot('work-read');
      check('Q40 gone from Your work once read', !(await inWork()));

      // a third turn: Q41 has two; a response sent from its dialog moves it to Brainstorms
      const q41 = askList.locator('[data-id="Q41"]').first();
      await toTop(ask);
      await press(q41); await pause(900);
      if (await dialog.count()) {
        const box = dialog.locator('textarea[aria-label="Response"], [data-reply-box] textarea').first();
        await box.fill(THIRD); await pause(200);
        await press(dialog.getByRole('button', { name: 'Send' }).last()); await pause(1200);
        await dialog.locator('[data-dialog-scroll], [data-answer-scroll]').first().evaluate(e => { e.scrollTop = e.scrollHeight; }).catch(() => {});
        await rest();
        await shot('third-turn');
        await closeAll();
      } else results.push(`FAIL ${tag} ${at}: Q41's dialog didn't open`);
      await toTop(p.locator('[data-brainstorms-head]').first());
      await shot('brainstorms');
      check('Q41 listed in Brainstorms', (await storms.locator('[data-id="Q41"]').count()) === 1);
      check('Q41 gone from Ask', (await askList.locator('[data-id="Q41"]').count()) === 0);

      // Later (main: Ideas): folded, then open
      const fold = p.locator('button[aria-controls="ideas-cards"]').first();
      const setFold = async shut => { if ((await fold.getAttribute('aria-expanded')) === String(shut)) { await press(fold); await pause(500); } };
      const laterHead = fold.locator('xpath=ancestor::header[1]');
      check('Later starts folded', (await fold.getAttribute('aria-expanded')) === 'false');
      await setFold(true);
      await toTop(laterHead);
      await shot('later-folded');
      check(`Later's head: ${await text(laterHead)}`, (await text(laterHead)).startsWith('Later'));
      await setFold(false);
      await toTop(laterHead);
      await shot('later-open');

      // the add menu
      await toWork();
      await press(p.locator('[data-fab-trigger]')); await pause(900);
      await rest();
      await shot('fab');
      const menu = p.locator('[data-fab-menu]').first();
      check(`the menu opens on Ask (${await menu.getAttribute('data-level')})`, (await menu.getAttribute('data-level')) === 'question');
      check('Ask\'s box focused', await p.evaluate(() => document.activeElement?.id === 'add-question-text'));
      const back = p.locator('[data-fab-back], [data-fab-menu] button[aria-label*="ack"]').first();
      if (await back.isVisible().catch(() => false)) { await press(back); await pause(600); await rest(); }
      await shot('fab-list');
      const rows = await p.locator('[data-fab-item]').evaluateAll(es => es.map(e => (e.textContent ?? '').trim()));
      check(`the menu's list: ${rows.join(', ')}`, rows.join('|') === 'Ask|New task|Save for later');
      await closeAll();
      await ctx.close();
    }
  }
} finally { await b.close(); }
for (const r of results) console.log(r);
for (const e of errors) console.log('PAGE ERROR ' + e);
process.exit(results.some(r => r.startsWith('FAIL')) || errors.length ? 1 : 0);
