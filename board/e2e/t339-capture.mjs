#!/usr/bin/env node
// T339: Brainstorms beside Questions. On the fixture server with e2e/t339-questions.json's threads (t339-pc.sh builds
// the state), at 1440 x 900 (mouse) and 402 x 874 (touch), dark and light, the same script before (main) and after:
//   1440-<mode>-rail-<tag>.png: the closed Ideas strip (T268), after with Brainstorms' button under Questions';
//   <size>-<mode>-list-<tag>.png: the Questions list's head at the top of the view, and under it (after) Brainstorms;
//   <size>-<mode>-question-<tag>.png: Q40, a question with its answer;
//   <size>-<mode>-followup-<tag>.png: Q41, a question, its answer, a follow-up and its answer (scrolled to the newest);
//   <size>-<mode>-brainstorm-top-<tag>.png and -brainstorm-newest-<tag>.png: Q45, a brainstorm answered twice, an idea
//     made from the first answer and a task from the second (main has no brainstorms: there it is a plain question);
//   <size>-<mode>-menu-<tag>.png: the cream button's menu open (after: New brainstorm under New question);
//   after only, <size>-<mode>-started-after.png: a brainstorm started from the menu, on the Brainstorms list.
// After only, PASS or FAIL each: the lists, the brainstorm's Makes under each answer and its foot, the menu's row,
// the started brainstorm's list.
//   node e2e/t339-capture.mjs <base url> <out> <before|after>
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';
import { openAdd, closeAdd, sendOf, FIELD, TRIGGER } from './add-menu.mjs';

const [baseArg, outArg, tag] = process.argv.slice(2);
if (!baseArg || !outArg || !['before', 'after'].includes(tag)) { console.error('usage: t339-capture.mjs <base url> <out> <before|after>'); process.exit(2); }
const base = baseArg.endsWith('/') ? baseArg : baseArg + '/', out = path.resolve(outArg);
fs.mkdirSync(out, { recursive: true });
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
const pause = ms => new Promise(r => setTimeout(r, ms));
const results = [], errors = [];
const after = tag === 'after';
const STARTED = 'What would a weekly digest for the designer show?';

const b = await chromium.launch({ executablePath: exe, headless: true });
try {
  for (const [size, w, h, phone] of [['1440', 1440, 900, false], ['402', 402, 874, true]]) {
    for (const mode of ['dark', 'light']) {
      const at = `${size}-${mode}`;
      const check = (n, ok) => results.push(`${ok ? 'PASS' : 'FAIL'} ${tag} ${at}: ${n}`);
      const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, colorScheme: mode, ...(phone ? { isMobile: true, hasTouch: true } : {}) });
      const p = await ctx.newPage();
      p.on('pageerror', e => errors.push(`${tag} ${at}: ${e.message}`));
      await fetch(base + '__fixture/reset', { method: 'POST' }); // each run from the fixture's threads (a start adds one)
      await p.goto(base + `?mode=${mode}`, { waitUntil: 'networkidle' }); await pause(1800);
      await p.evaluate(() => document.fonts.ready);
      // the start-up page (index.html's #rm-startup) gone, so no frame catches it
      await p.waitForFunction(() => { const s = document.getElementById('rm-startup'); if (!s) return true; const c = getComputedStyle(s); return s.hidden || c.display === 'none' || c.visibility === 'hidden' || c.opacity === '0'; }, null, { timeout: 20000 }).catch(() => {});
      await pause(300);
      const press = l => (phone ? l.tap() : l.click());
      const dialog = p.getByRole('dialog');
      const list = name => p.locator(`section[aria-label="${name}"]`).first();
      const ids = async name => (await list(name).count()) ? list(name).locator('[role="list"]').first().locator(':scope > [role="listitem"]').evaluateAll(es => es.map(e => e.querySelector('[data-id]')?.getAttribute('data-id') ?? '')) : [];
      const toHead = async () => { await p.locator('section[aria-label="Questions"] header').first().evaluate(e => { e.style.scrollMarginTop = '220px'; e.scrollIntoView({ block: 'start' }); }); await pause(400); }; // clear of the bar
      const open = async id => {
        const card = p.locator('section[aria-label="Questions"], section[aria-label="Brainstorms"]').locator('[role="listitem"]').filter({ hasText: id }).first();
        await card.scrollIntoViewIfNeeded(); await press(card); await pause(1300);
      };
      const close = async () => { await p.keyboard.press('Escape'); await pause(900); };
      const body = () => dialog.locator('[data-dialog-scroll]').first();
      const scroll = async to => { await body().evaluate((e, to) => { e.scrollTop = to === 'top' ? 0 : e.scrollHeight; }, to); await pause(250); };

      // the lists
      // a computer: Ideas is a rail, closed to start with (T268); its strip first, then open
      if (!phone) {
        const expand = p.locator('[aria-label^="Open Ideas"]');
        await expand.waitFor({ timeout: 20000 }).catch(() => {}); // past the splash
        if (after) check(`the closed strip: Brainstorms' button under Questions' (${await p.locator('[data-rail-brainstorms]').getAttribute('aria-label').catch(() => 'none')})`,
          (await p.locator('[data-rail-brainstorms]').getAttribute('aria-label').catch(() => '')) === 'Open Brainstorms, 2 brainstorms'
          && await p.locator('[data-rail-brainstorms]').evaluate(e => !!e.previousElementSibling?.hasAttribute('data-rail-questions')).catch(() => false));
        await p.screenshot({ path: `${out}/${at}-rail-${tag}.png` });
        if (await expand.count()) { await expand.click(); await pause(900); }
      }
      await p.locator('section[aria-label="Questions"]').first().waitFor({ timeout: 20000 }).catch(() => {}); // past the splash
      if (!(await p.locator('section[aria-label="Questions"]').count())) {
        await p.screenshot({ path: `${out}/${at}-noquestions-${tag}.png`, fullPage: true });
        const seen = await p.evaluate(() => [...document.querySelectorAll('section[aria-label], [data-ideas-head], [role="tab"]')].map(e => e.getAttribute('aria-label') || e.textContent.trim().slice(0, 20)).join(', '));
        results.push(`FAIL ${tag} ${at}: no Questions list (seen: ${seen}; ${errors.join(' | ') || 'no page error'})`); await ctx.close(); continue;
      }
      await toHead();
      await p.screenshot({ path: `${out}/${at}-list-${tag}.png` });
      if (after) {
        const [qs, bs] = [await ids('Questions'), await ids('Brainstorms')];
        check(`Questions lists the questions only (${qs.join(' ')})`, qs.join(' ') === 'Q40 Q41');
        check(`Brainstorms lists the brainstorms, the archived one put away (${bs.join(' ')})`, bs.join(' ') === 'Q45 Q48');
        const [qb, bb] = [await list('Questions').boundingBox(), await list('Brainstorms').boundingBox()];
        check('Brainstorms sits under Questions, in the same column', !!qb && !!bb && bb.y >= qb.y + qb.height - 1 && Math.abs(bb.x - qb.x) < 2);
        const glyphs = async (name) => list(name).locator('[role="listitem"] [data-brainstorm-icon]').count();
        check(`brainstorm cards lead with the brainstorm glyph, question cards don't (${await glyphs('Brainstorms')} on Brainstorms, ${await glyphs('Questions')} on Questions)`,
          (await glyphs('Brainstorms')) === bs.length && (await glyphs('Questions')) === 0);
        check('Brainstorms has its archive link (Archived · 1)', (await list('Brainstorms').locator('[data-archive="brainstorms"]').textContent())?.includes('Archived · 1'));
      }

      // a question, a follow-up
      for (const [frame, id] of [['question', 'Q40'], ['followup', 'Q41']]) {
        await open(id);
        if (!(await dialog.count())) { results.push(`FAIL ${tag} ${at}: ${id}'s dialog didn't open`); continue; }
        await scroll('end');
        if (after) {
          check(`${id}: Make an idea and Make a task, once for the thread`, (await dialog.getByRole('button', { name: 'Make an idea' }).count()) === 1 && (await dialog.getByRole('button', { name: 'Make a task' }).count()) === 1);
          check(`${id}: no brainstorm Makes`, (await dialog.locator('[data-brainstorm-makes]').count()) === 0);
        }
        await p.screenshot({ path: `${out}/${at}-${frame}-${tag}.png` });
        await close();
      }

      // the brainstorm
      await open('Q45');
      if (!(await dialog.count())) results.push(`FAIL ${tag} ${at}: Q45's dialog didn't open`);
      else {
        if (after) {
          const makes = await dialog.locator('[data-brainstorm-makes]').evaluateAll(es => es.map(e => ({
            of: e.getAttribute('data-brainstorm-makes'), buttons: [...e.querySelectorAll('button')].map(x => x.textContent.trim()).filter(t => t.startsWith('Make')),
            made: [...e.querySelectorAll('[data-question-made]')].map(x => x.textContent.replace(/\s+/g, ' ').trim()),
          })));
          check(`Q45: Make an idea and Make a task under each answer (${makes.map(m => `${m.of}: ${m.buttons.join('+')}`).join('; ')})`,
            makes.length === 2 && makes.map(m => m.of).join(' ') === 'Q45 Q46' && makes.every(m => m.buttons.join('+') === 'Make an idea+Make a task'));
          check(`Q45: each card listed under the answer it came from (${makes.map(m => `${m.of}: ${m.made.join(', ') || '-'}`).join('; ')})`,
            makes[0]?.made.join() === 'Made into idea T4' && makes[1]?.made.join() === 'Made into task T7');
          const box = dialog.locator('textarea[aria-label="Response"]');
          check('Q45: the reply box, ready', (await box.count()) === 1 && !(await box.isDisabled()));
          check('Q45: Archive and Dismiss at the foot; no one-off Make there', (await dialog.getByRole('button', { name: 'Archive', exact: true }).count()) === 1
            && (await dialog.getByRole('button', { name: 'Dismiss', exact: true }).count()) === 1 && (await dialog.locator('[data-question-actions] [data-make-idea], [data-question-actions] [data-make-task]').count()) === 0);
        }
        await scroll('top');
        await p.screenshot({ path: `${out}/${at}-brainstorm-top-${tag}.png` });
        await scroll('end');
        await p.screenshot({ path: `${out}/${at}-brainstorm-newest-${tag}.png` });
        await close();
      }

      // the cream button's menu, and (after) a brainstorm started from it
      await press(p.locator(TRIGGER)); await pause(700);
      if (after) {
        const rows = await p.locator('[data-fab-item]').evaluateAll(es => es.map(e => e.getAttribute('data-fab-item')));
        check(`the menu: New brainstorm under New question (${rows.join(' ')})`, rows.indexOf('brainstorm') === rows.indexOf('question') + 1);
      }
      await p.screenshot({ path: `${out}/${at}-menu-${tag}.png` });
      await closeAdd(p);
      if (after) {
        const form = await openAdd(p, 'brainstorm', press);
        await form.locator(FIELD.brainstorm).fill(STARTED);
        await press(sendOf(p, 'brainstorm')); await pause(1200);
        await closeAdd(p);
        await toHead();
        const [qs, bs] = [await ids('Questions'), await ids('Brainstorms')];
        const added = await list('Brainstorms').locator('[role="listitem"]').filter({ hasText: STARTED }).count();
        check(`Start: the new brainstorm on Brainstorms (${bs.join(' ')}), not on Questions (${qs.join(' ')})`, added === 1 && bs.length === 3 && bs.slice(0, 2).join(' ') === 'Q45 Q48' && qs.join(' ') === 'Q40 Q41');
        await list('Brainstorms').evaluate(e => { e.style.scrollMarginTop = '220px'; e.scrollIntoView({ block: 'start' }); }); await pause(400);
        await p.screenshot({ path: `${out}/${at}-started-after.png` });
      }
      await ctx.close();
    }
  }
} finally { await b.close(); }
for (const e of errors) results.push(`FAIL page error: ${e}`);
fs.writeFileSync(`${out}/results-${tag}.txt`, results.join('\n') + '\n');
console.log(results.join('\n'));
const failed = results.filter(r => r.startsWith('FAIL')).length;
console.log(`t339-capture ${tag}: ${failed ? failed + ' FAIL' : 'all PASS'} (${results.length} lines)`);
process.exit(failed ? 1 : 0);
