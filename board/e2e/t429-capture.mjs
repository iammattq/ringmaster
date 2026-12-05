#!/usr/bin/env node
// T429: the PM's lettered options read as replies, apart from the board's own Make a task. On the fixture server with
// e2e/t429-questions.json's threads (t429-pc.sh builds the state): Q60, a brainstorm shaped like another project's Q483 (its
// last answer ends "a. Make the task for the study now, …"), and Q65, a plain question whose answer ends in Options. At
// 1440 x 900 (2x, mouse) and 390 x 844 (3x, touch), dark and light, reduced motion, the same script before (main) and
// after, each dialog scrolled to its foot:
//   <size>-<mode>-brainstorm-<tag>.png   Q60: the last answer's options, its Make a task, the foot's letters
//   <size>-<mode>-question-<tag>.png     Q65: the answer's options, the letters, Make a task in the actions row
//   1440-light-older-<tag>.png           Q60 scrolled up: its older answer's options (read only, solid) above the live ones
//   <size>-<mode>-newrules-<tag>.png     Q70: an answer written under ASKER.md's rules (options are replies only, its last
//                                        line "Press Make a task on this thread")
// Round 3 (D-T429opt): Q60's option a ("Make the task for the study now, …", the old Q483 answer) is now the thread's
// Make a task, its row and its foot letter marked so; b ("Save … first, then make the task") stays a reply.
// Round 4: that row sits above the "Reply with" label (which covers only the replies), its cue says Make a task.
// After only, PASS or FAIL each check: the "Reply with" label over each live list and beside the letters, the letters
// not levain Buttons, the actions row's Make a task a Button, and the makes set off from the options above them.
//   node e2e/t429-capture.mjs <base url> <out> <before|after>
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

const [baseArg, outArg, tag] = process.argv.slice(2);
if (!baseArg || !outArg || !['before', 'after'].includes(tag)) { console.error('usage: t429-capture.mjs <base url> <out> <before|after>'); process.exit(2); }
const base = baseArg.endsWith('/') ? baseArg : baseArg + '/', out = path.resolve(outArg);
fs.mkdirSync(out, { recursive: true });
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
const pause = ms => new Promise(r => setTimeout(r, ms));
const results = [], errors = [];
const after = tag === 'after';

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
      const dialog = p.getByRole('dialog');
      const body = dialog.locator('[data-dialog-scroll]').first();
      const press = async l => { if (phone) await l.first().tap(); else { await l.first().hover(); await l.first().click(); } await pause(500); };
      const rest = async () => { if (!phone) { await p.mouse.move(4, h - 4); await pause(300); } };
      const closeAll = async () => { for (let i = 0; i < 3; i++) { await p.keyboard.press('Escape'); await pause(250); } };
      if (!phone) {
        const expand = p.locator('[aria-label^="Open Ideas"]');
        await expand.waitFor({ timeout: 20000 }).catch(() => {});
        if (await expand.count()) { await expand.click(); await pause(900); }
      }
      const openThread = async (section, id) => {
        const c = p.locator(`section[${section}] [data-id="${id}"]`).first();
        await c.waitFor({ timeout: 20000 }).catch(() => {});
        if (!(await c.count())) { results.push(`FAIL ${tag} ${at}: no ${id} card (${errors.join(' | ') || 'no page error'})`); return false; }
        await c.scrollIntoViewIfNeeded().catch(() => {}); await press(c); await pause(900);
        if (!(await dialog.count())) { results.push(`FAIL ${tag} ${at}: ${id}'s dialog didn't open`); return false; }
        await body.evaluate(e => { e.scrollTop = e.scrollHeight; }).catch(() => {}); await pause(300); await rest();
        return true;
      };
      // the live list and the foot's letters: labelled as replies, the letters no levain Button (its class carries
      // `inline-flex … rounded-[var(--radius-…` and a shadow); the actions' Make a task still a Button
      const look = () => dialog.evaluate(d => {
        const lists = [...d.querySelectorAll('[data-option-list]')];
        const live = lists.filter(l => l.querySelector('button') && l.querySelector('[data-option-row]:not([data-makes-task])'));
        const actionLists = lists.filter(l => l.querySelector('[data-makes-task]'));
        const letters = d.querySelector('[data-letter-buttons]');
        const make = [...d.querySelectorAll('[data-make-task]'), ...[...d.querySelectorAll('button')].filter(b => b.textContent.trim() === 'Make a task')];
        const makes = d.querySelectorAll('[data-brainstorm-makes]');
        const lastMakes = makes[makes.length - 1];
        return {
          live: live.length,
          liveLabelled: live.every(l => /Reply with/.test(l.closest('[data-reply-options]')?.textContent ?? '')),
          letters: !!letters, lettersLabel: letters?.closest('[data-reply-letters]')?.querySelector('[data-reply-label]')?.textContent.trim() ?? null,
          letterLook: letters ? [...letters.querySelectorAll('button')].map(b => getComputedStyle(b).borderRadius) : [],
          rowsMakeTask: [...d.querySelectorAll('[data-option-list] [data-makes-task]')].map(r => r.getAttribute('data-option-row') + (r.querySelector('[data-option-makes-task]') ? '+cue' : '')),
          lettersMakeTask: letters ? [...letters.querySelectorAll('[data-letter-makes-task]')].map(b => b.getAttribute('data-letter')) : [],
          makeTask: make.length,
          makesRule: lastMakes ? getComputedStyle(lastMakes).borderTopStyle : null,
          actionUnderLabel: actionLists.some(l => !!l.closest('[data-reply-options]')),
          writingWord: [...d.querySelectorAll('[data-option-makes-task]')].map(c => c.textContent.trim()).join(),
          wide: document.documentElement.scrollWidth > innerWidth,
        };
      });

      if (await openThread('data-brainstorms', 'Q60')) {
        await p.screenshot({ path: `${out}/${at}-brainstorm-${tag}.png` });
        // round 1: Q60's older answer (its options read only, solid) above the live one (dashed, Reply with), desktop light
        if (at === '1440-light') {
          await dialog.locator('[data-option-list]').first().evaluate(e => {
            const box = e.closest('[data-dialog-scroll]'); if (box) box.scrollTop += e.getBoundingClientRect().top - box.getBoundingClientRect().top - 120;
          }).catch(() => {});
          await pause(300); await rest();
          await p.screenshot({ path: `${out}/${at}-older-${tag}.png` });
          if (after) {
            const styles = await dialog.evaluate(d => [...d.querySelectorAll('[data-option-list]')].filter(l => l.querySelector('[data-option-row]:not([data-makes-task])')).map(l => ({ live: !!l.querySelector('button'), dashed: [...l.querySelectorAll('[data-option-row]:not([data-makes-task]) > *')].every(r => getComputedStyle(r).borderTopStyle === 'dashed') })));
            check(`Q60: the older list solid, the live one's replies dashed (${JSON.stringify(styles)})`, styles.length === 2 && !styles[0].live && !styles[0].dashed && styles[1].live && styles[1].dashed);
          }
        }
        if (after) {
          const l = await look();
          check(`Q60: one live list, labelled Reply with (${JSON.stringify(l)})`, l.live === 1 && l.liveLabelled);
          check(`Q60: the foot's letters say Reply with (${l.lettersLabel})`, l.letters && /^Reply with/.test(l.lettersLabel ?? ''));
          check(`Q60: the letters are round (${l.letterLook.join(', ')})`, l.letterLook.length === 3 && l.letterLook.every(r => parseFloat(r) >= 16));
          check(`Q60: Make a task shows (${l.makeTask})`, l.makeTask >= 1);
          check(`Q60: the makes ruled off from the answer (${l.makesRule})`, l.makesRule === 'solid');
          check(`Q60: option a's row is Make a task, with its cue, b and c replies (${l.rowsMakeTask})`, l.rowsMakeTask.join() === 'a+cue');
          check(`Q60: the foot's letter a is Make a task (${l.lettersMakeTask})`, l.lettersMakeTask.join() === 'a');
          check(`Q60: the Make a task row sits outside the Reply with label (${l.actionUnderLabel})`, !l.actionUnderLabel);
          check(`Q60: its cue says Make a task (${l.writingWord})`, l.writingWord === 'Make a task');
          check('Q60: the page never scrolls sideways', !l.wide);
        }
        await closeAll();
      }
      if (await openThread('data-brainstorms', 'Q70')) {
        await p.screenshot({ path: `${out}/${at}-newrules-${tag}.png` });
        if (after) {
          const l = await look();
          const last = await dialog.evaluate(d => /Press Make a task on this thread/.test(d.textContent));
          check(`Q70: one live list, labelled Reply with (${JSON.stringify(l)})`, l.live === 1 && l.liveLabelled);
          check(`Q70: no option is Make a task (${l.rowsMakeTask}|${l.lettersMakeTask})`, !l.rowsMakeTask.length && !l.lettersMakeTask.length);
          check('Q70: its last line names the board button', last);
          check(`Q70: Make a task shows (${l.makeTask})`, l.makeTask >= 1);
          check('Q70: the page never scrolls sideways', !l.wide);
        }
        await closeAll();
      }
      if (await openThread('data-questions', 'Q65')) {
        await p.screenshot({ path: `${out}/${at}-question-${tag}.png` });
        if (after) {
          const l = await look();
          check(`Q65: one live list, labelled Reply with (${JSON.stringify(l)})`, l.live === 1 && l.liveLabelled);
          check(`Q65: the letters say Reply with (${l.lettersLabel})`, l.letters && /^Reply with/.test(l.lettersLabel ?? ''));
          check(`Q65: Make a task shows (${l.makeTask})`, l.makeTask >= 1);
          check(`Q65: no option is Make a task (${l.rowsMakeTask}|${l.lettersMakeTask})`, !l.rowsMakeTask.length && !l.lettersMakeTask.length);
          check('Q65: the page never scrolls sideways', !l.wide);
        }
        await closeAll();
      }
      await ctx.close();
    }
  }
} finally { await b.close(); }
for (const r of results) console.log(r);
for (const e of errors) console.log('PAGE ERROR ' + e);
process.exit(results.some(r => r.startsWith('FAIL')) || errors.length ? 1 : 0);
