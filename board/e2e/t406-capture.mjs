#!/usr/bin/env node
// T406: a study's outcome and Make a study. On the fixture server with e2e/t339-questions.json's threads and
// e2e/t406-studies.json's studies (four open, one at round 2; two decided: one went ahead, one dropped; one archived)
// (t406-pc.sh builds the state), at 1440 x 900 (2x, mouse) and 390 x 844 (3x, touch), dark and light, reduced motion,
// the same script before (main) and after:
//   <size>-<mode>-studies-<tag>.png    Studies' head at the top of the view (after: each open card's three buttons, Round 2)
//   <size>-<mode>-foot-<tag>.png       the list's foot (after: Decided · 2, closed, above Archived · 1)
//   <size>-<mode>-thread-<tag>.png     a question's dialog at its foot (after: Make a study beside Make a task)
// After only (no before: main has none of it):
//   <size>-<mode>-needswork-after.png  Needs work pressed: its notes box with Add image, words typed
//   <size>-<mode>-drop-after.png       Drop pressed: its one-line reason, typed
//   <size>-<mode>-go-after.png         Go ahead pressed: its optional words
//   <size>-<mode>-gotask-after.png     Go ahead sent: the add menu's New task, the study named and linked
//   <size>-<mode>-decided-after.png    Decided · 3 open: the decided cards, "Went ahead" and "Dropped: …"
//   <size>-<mode>-round-after.png      Needs work sent: the card at Round 2, the box closed
//   <size>-<mode>-makestudy-after.png  Make a study pressed: Writing…
// After only, PASS or FAIL each of those.
//   node e2e/t406-capture.mjs <base url> <out> <before|after>
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

const [baseArg, outArg, tag] = process.argv.slice(2);
if (!baseArg || !outArg || !['before', 'after'].includes(tag)) { console.error('usage: t406-capture.mjs <base url> <out> <before|after>'); process.exit(2); }
const base = baseArg.endsWith('/') ? baseArg : baseArg + '/', out = path.resolve(outArg);
fs.mkdirSync(out, { recursive: true });
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
const here = path.dirname(new URL(import.meta.url).pathname);
const { studies: OPEN, studiesDecided: DECIDED, studiesArchived: ARCHIVED } = JSON.parse(fs.readFileSync(path.join(here, 't406-studies.json'), 'utf8'));
const pause = ms => new Promise(r => setTimeout(r, ms));
const results = [], errors = [];
const after = tag === 'after';
const text = async l => ((await l.textContent().catch(() => '')) ?? '').replace(/\s+/g, ' ').trim();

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
      const list = p.locator('section[aria-label="Studies"]').first();
      const dialog = p.getByRole('dialog');
      const press = async l => { if (phone) await l.tap(); else { await l.hover(); await l.click(); } await pause(500); };
      // Studies' own head (T406 review 1: at 390 the section's first header was Questions')
      const head = p.locator('[data-studies-head]').first();
      // scrollIntoView alone left it low (or below) at 390: scroll each scrolling ancestor, then the window, by what's left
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
      const toFoot = async () => { await list.evaluate(e => { e.style.scrollMarginBottom = '24px'; e.scrollIntoView({ block: 'end' }); }); await pause(400); };
      const toCard = async name => { await list.locator(`[data-study="${name}"]`).first().evaluate((e, m) => { e.style.scrollMarginTop = m; e.scrollIntoView({ block: 'start' }); }, phone ? '120px' : '80px'); await pause(400); };
      const titles = () => list.locator('[role="list"][aria-label="Studies"] [data-card-title]').allTextContents();
      const card = name => list.locator(`[data-study="${name}"]`).first();
      const rest = async () => { if (!phone) { await p.mouse.move(4, h - 4); await pause(300); } };
      const closeAll = async () => { for (let i = 0; i < 3; i++) { await p.keyboard.press('Escape'); await pause(250); } };

      if (!phone) {
        const expand = p.locator('[aria-label^="Open Ideas"]');
        await expand.waitFor({ timeout: 20000 }).catch(() => {});
        if (await expand.count()) { await expand.click(); await pause(900); }
      }
      await list.waitFor({ timeout: 20000 }).catch(() => {});
      if (!(await list.count())) { results.push(`FAIL ${tag} ${at}: no Studies list (${errors.join(' | ') || 'no page error'})`); await ctx.close(); continue; }

      await toHead(); await rest();
      const top = await head.evaluate(e => Math.round(e.getBoundingClientRect().top)).catch(() => -1);
      check(`Studies' head at the top of the studies frame (top ${top}px)`, top >= 0 && top < h * 0.3);
      await p.screenshot({ path: `${out}/${at}-studies-${tag}.png` });
      await toFoot(); await rest();
      await p.screenshot({ path: `${out}/${at}-foot-${tag}.png` });

      // a question's dialog at its foot: Make a study beside Make a task (after)
      const q = p.locator('section[aria-label="Questions"]').locator('[role="listitem"]').filter({ hasText: 'Q40' }).first();
      await q.scrollIntoViewIfNeeded().catch(() => {}); await press(q); await pause(900);
      const body = dialog.locator('[data-dialog-scroll]').first();
      if (await dialog.count()) {
        await body.evaluate(e => { e.scrollTop = e.scrollHeight; }).catch(() => {}); await pause(300);
        await p.screenshot({ path: `${out}/${at}-thread-${tag}.png` });
      } else results.push(`FAIL ${tag} ${at}: Q40's dialog didn't open`);
      if (!after) { await ctx.close(); continue; }

      const makes = await dialog.locator('[data-question-actions] button').allTextContents();
      check(`Q40: Make a study beside Make a task (${makes.join(', ')})`, makes.join('|').startsWith('Make an idea|Make a task|Make a study'));
      await press(dialog.getByRole('button', { name: 'Make a study', exact: true }));
      await pause(600);
      const writing = dialog.locator('[data-make-study="writing"]');
      check(`Make a study: Writing…, off (${await text(writing)})`, (await writing.count()) === 1 && (await text(writing)).includes('Writing'));
      await body.evaluate(e => { e.scrollTop = e.scrollHeight; }).catch(() => {}); await pause(300);
      await p.screenshot({ path: `${out}/${at}-makestudy-after.png` });
      await closeAll();

      // the list: open ones only, each with its three buttons; Round 2 on the one sent back; the decided fold closed
      check(`the open studies listed (${(await titles()).join(' | ')})`, (await titles()).join('|') === OPEN.map(s => s.title).join('|'));
      const bs = await card(OPEN[0].name).locator('[data-study-outcome]').allTextContents();
      check(`a card's buttons: ${bs.join(', ')}`, bs.join('|') === 'Needs work|Go ahead|Drop');
      check(`Round 2 on ${OPEN[1].name}`, (await text(card(OPEN[1].name).locator('[data-study-state]'))) === 'Round 2');
      const fold = list.locator('[data-decided="studies"] .archive-link');
      check(`the fold: Decided · ${DECIDED.length}, closed (${await text(fold)})`, (await text(fold)) === `Decided · ${DECIDED.length}` && (await fold.getAttribute('aria-expanded')) === 'false' && (await list.locator('#studies-decided').count()) === 0);
      check(`Archived · ${ARCHIVED.length} below it`, (await text(list.locator('[data-archive="studies"] .archive-link'))) === `Archived · ${ARCHIVED.length}`);
      const below = await list.locator('[data-decided="studies"]').evaluate(e => !!e.nextElementSibling?.matches('[data-archive="studies"]')).catch(() => false);
      check('Decided sits above Archived', below);

      // the buttons sit above the stretched link: a press on one opens its box, not the page
      const one = OPEN[0];
      await toCard(one.name);
      const pages = ctx.pages().length;
      await press(card(one.name).locator('[data-study-outcome="needs-work"]'));
      check('Needs work opens its box, not the page', ctx.pages().length === pages && (await card(one.name).locator('[data-study-box="needs-work"]').count()) === 1);
      const nbox = card(one.name).locator('[data-study-box="needs-work"] textarea');
      await nbox.fill('The hero still reads too small on the phone; try the larger scale.');
      check('Needs work takes images (Add image)', (await card(one.name).locator('[data-study-box="needs-work"] input[type="file"]').count()) === 1);
      await card(one.name).locator('[data-study-box]').evaluate(e => e.scrollIntoView({ block: 'center' })); await pause(300); await rest();
      await p.screenshot({ path: `${out}/${at}-needswork-after.png` });
      await press(card(one.name).locator('[data-study-send="needs-work"]'));
      await pause(700);
      check(`Needs work sent: Round 2, the box closed, still open (${await text(card(one.name).locator('[data-study-state]'))})`,
        (await text(card(one.name).locator('[data-study-state]'))) === 'Round 2' && (await card(one.name).locator('[data-study-box]').count()) === 0 && (await titles()).includes(one.title));
      await toCard(one.name); await rest();
      await p.screenshot({ path: `${out}/${at}-round-after.png` });

      // Drop: a one-line reason
      const two = OPEN[3];
      await toCard(two.name);
      await press(card(two.name).locator('[data-study-outcome="drop"]'));
      const send = card(two.name).locator('[data-study-send="drop"]');
      check('Drop: Send off until a reason is typed', await send.isDisabled());
      await card(two.name).locator('[data-study-box="drop"] textarea').fill('The site went with the second direction in T372');
      await card(two.name).locator('[data-study-box]').evaluate(e => e.scrollIntoView({ block: 'center' })); await pause(300); await rest();
      await p.screenshot({ path: `${out}/${at}-drop-after.png` });
      await press(send); await pause(700);
      check(`Drop sent: ${two.title} leaves the open list`, !(await titles()).includes(two.title));

      // Go ahead: optional words, then the add menu's New task, the study named and linked
      const three = OPEN[2];
      await toCard(three.name);
      await press(card(three.name).locator('[data-study-outcome="go"]'));
      check('Go ahead: sendable with no words', !(await card(three.name).locator('[data-study-send="go"]').isDisabled()));
      await card(three.name).locator('[data-study-box="go"] textarea').fill('The slow reveal, on every size');
      await card(three.name).locator('[data-study-box]').evaluate(e => e.scrollIntoView({ block: 'center' })); await pause(300); await rest();
      await p.screenshot({ path: `${out}/${at}-go-after.png` });
      await press(card(three.name).locator('[data-study-send="go"]')); await pause(1200);
      const v = await p.locator('#add-task-text').inputValue().catch(() => '');
      check(`Go ahead opens New task, the study named and linked (${JSON.stringify(v.slice(0, 60))})`, v.startsWith(`From the study “${three.title}”`));
      await p.screenshot({ path: `${out}/${at}-gotask-after.png` });
      await closeAll();
      check(`Go ahead: ${three.title} leaves the open list`, !(await titles()).includes(three.title));

      // the fold open: the decided cards, how each was decided, no buttons
      await toFoot();
      check(`Decided · ${DECIDED.length + 2} after Drop and Go ahead`, (await text(fold)) === `Decided · ${DECIDED.length + 2}`);
      await press(fold);
      const decided = list.locator('#studies-decided');
      const states = await decided.locator('[data-study-state]').allTextContents();
      check(`open: each decided card says how (${states.join(' | ')})`, states.length === DECIDED.length + 2 && states.some(s => s.startsWith('Went ahead: The slow reveal')) && states.some(s => s.startsWith('Dropped: The site went')));
      check('no outcome buttons on a decided card', (await decided.locator('[data-study-outcome]').count()) === 0);
      check('a decided card still opens its page (its link)', (await decided.locator('[data-study-link]').count()) === DECIDED.length + 2);
      await decided.evaluate(e => { e.style.scrollMarginTop = '120px'; e.scrollIntoView({ block: 'start' }); }); await pause(400); await rest();
      await p.screenshot({ path: `${out}/${at}-decided-after.png` });
      await press(fold);
      check('the fold closes again', (await list.locator('#studies-decided').count()) === 0);
      await ctx.close();
    }
  }
} finally { await b.close(); }
for (const r of results) console.log(r);
for (const e of errors) console.log('PAGE ERROR ' + e);
process.exit(results.some(r => r.startsWith('FAIL')) || errors.length ? 1 : 0);
