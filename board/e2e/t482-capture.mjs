#!/usr/bin/env node
// T482: the + window with Ask · Task · Idea tabs, and a new Task or Idea card's chat starting with its filed words. On
// the fixture server (fixture-server.mjs, FIXTURE_DIST: the build to show) with its sample state, Idea's draft seeded
// ("its own draft", as an older form's or a preset's would be), at 1440 x 900 (2x, mouse) and 390 x 844 (3x, touch),
// dark and light, the same steps before (main: the menu's rows and their forms) and after:
//   <size>-<theme>-open-100-<phase>.png    the + opening, its motion held at 100 ms in
//   <size>-<theme>-open-200-<phase>.png    …and at 200 ms (after: the tabs and box fading in with it, not after it)
//   <size>-<theme>-ask-empty-<phase>.png   opened: Ask, empty, focused
//   <size>-<theme>-task-empty-<phase>.png  Task, nothing typed (the model and effort pick)
//   <size>-<theme>-ask-text-<phase>.png    Ask with words typed
//   <size>-<theme>-carry-task-<phase>.png  then Task, its draft empty: after, the words carried (Ask emptied); main, Task's own empty form
//   <size>-<theme>-carry-idea-<phase>.png  then Idea, which has its own draft: it shows (the Task words stay in Task)
//   <size>-<theme>-idea-empty-<phase>.png  Idea saved; the + again (after: it opens on Idea, the tab last used; empty)
//   <size>-<theme>-task-text-<phase>.png   Task with the words and an image, before Queue
//   <size>-<theme>-task-sheet-<phase>.png  the new Task card's sheet (after: its filed words and image the first bubble)
//   <size>-<theme>-idea-sheet-<phase>.png  the new Idea card's sheet (after: its filed words the first bubble)
// On the phone each sheet's chat is opened by its tap. After only, PASS or FAIL each check; non-zero on a FAIL or page error.
//   node e2e/t482-capture.mjs <out> <dist> <before|after>
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const [outArg, distArg, phase] = process.argv.slice(2);
if (!outArg || !distArg || !['before', 'after'].includes(phase)) { console.error('usage: t482-capture.mjs <out> <dist> <before|after>'); process.exit(2); }
const out = path.resolve(outArg), after = phase === 'after';
fs.mkdirSync(out, { recursive: true });
const here = path.dirname(new URL(import.meta.url).pathname);
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
const pause = ms => new Promise(r => setTimeout(r, ms));
let fails = 0;
const errors = [];
const must = (ok, l, extra) => { if (!ok && after) fails++; console.log((ok ? 'PASS ' : after ? 'FAIL ' : 'NOTE (before) ') + l + (ok || extra === undefined ? '' : ' ' + JSON.stringify(extra))); };

const NOW = '2026-01-15T15:30:00.000Z';
const TYPED = 'Split the settings page into tabs: account, billing, team';
const OWN = 'A weekly digest of what shipped, by email';
const IMAGE = path.join(here, 'fixture', 'screenshot.jpg');
const SIZES = { 1440: { w: 1440, h: 900, scale: 2 }, 390: { w: 390, h: 844, scale: 3, phone: true } };
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 't482-'));
const serve = () => {
  const srv = spawn('node', [path.join(here, 'fixture-server.mjs')], { env: { ...process.env, FIXTURE_DIST: path.resolve(distArg), FIXTURE_PULSE_MS: '0', FIXTURE_NOW: NOW }, stdio: ['ignore', 'pipe', 'inherit'] });
  return new Promise((res, rej) => { srv.stdout.once('data', d => { const port = /localhost:(\d+)/.exec(String(d))?.[1]; port ? res({ srv, base: `http://localhost:${port}/` }) : rej(new Error('no port: ' + d)); }); srv.once('exit', () => rej(new Error('fixture server exited'))); });
};

const FIELD = { question: '#add-question-text', task: '#add-task-text', idea: '#add-todo-text' };
const TAB = { question: 'Ask', task: 'Task', idea: 'Idea' };
const VERB = { question: 'Ask', task: 'Queue', idea: 'Save' };

const b = await chromium.launch({ executablePath: exe, headless: true });
try {
  for (const theme of ['dark', 'light']) for (const size of [1440, 390]) {
    const { w, h, scale, phone } = SIZES[size], at = `${size}-${theme}`;
    const { srv, base } = await serve();
    const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: scale, ...(phone ? { isMobile: true, hasTouch: true, userAgent: IPHONE } : {}), colorScheme: theme });
    // Idea's own draft, from before (the same key on main's Save for later form)
    await ctx.addInitScript(([k, v]) => { if (!sessionStorage.getItem('t482-seeded')) { localStorage.setItem(k, v); sessionStorage.setItem('t482-seeded', '1'); } }, ['ringmaster.draft.sample-app.add-todo', OWN]);
    const p = await ctx.newPage();
    await p.clock.setFixedTime(new Date(NOW));
    p.on('pageerror', e => errors.push(`${at}: ${e.message}`));
    const shot = name => p.screenshot({ path: `${out}/${at}-${name}-${phase}.png` });
    const press = async l => { if (phone) await l.first().tap(); else await l.first().click(); await pause(450); };
    const rest = async () => { if (!phone) await p.mouse.move(4, h - 4); await pause(200); };
    const menu = p.locator('[data-fab-menu]').first();
    const box = noun => p.locator(FIELD[noun]).first();
    const value = noun => box(noun).inputValue().catch(() => null);
    // a tab (after) or main's row for it (Escape back to its list first)
    const go = async noun => {
      if (after) { await press(p.locator('[data-add-tabs]').getByRole('radio', { name: TAB[noun], exact: true })); return; }
      if ((await menu.getAttribute('data-level')) === noun) return;
      if ((await menu.getAttribute('data-level')) !== 'list') { await p.keyboard.press('Escape'); await pause(600); }
      await press(p.locator(`[data-fab-item="${noun}"]`)); await pause(400);
    };
    const form = noun => p.locator(after ? `[data-add-form="${noun}"]` : `[data-fab-level="${noun}"]`).first();
    const send = async noun => { await press(form(noun).getByRole('button', { name: VERB[noun], exact: true })); await pause(1200); };
    const fits = async noun => box(noun).evaluate(e => e.scrollHeight <= e.clientHeight + 1);
    const open = async () => { await press(p.locator('[data-fab-trigger]')); await pause(900); };
    try {
      await p.goto(`${base}?mode=${theme}`, { waitUntil: 'networkidle' });
      await p.locator('#rm-startup').waitFor({ state: 'detached', timeout: 20000 }).catch(() => {});
      await p.evaluate(() => document.fonts.ready); await pause(800);
      await rest();

      // the + opening, mid-motion, then settled on Ask
      const trigger = p.locator('[data-fab-trigger]').first();
      if (phone) await trigger.tap(); else await trigger.click();
      // true frame times: the open's transitions held at 100 ms and 200 ms in (a screenshot's own delay lands later)
      await p.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
      const hold = ms => p.evaluate(t => { for (const a of document.getAnimations()) { a.pause(); a.currentTime = t; } }, ms);
      await hold(100);
      const mid = await p.evaluate(() => { const l = document.querySelector('[data-fab-level="add"]'), c = document.querySelector('[data-fab-content]'); return { place: !!l && getComputedStyle(l).transform === 'none' && getComputedStyle(l).visibility === 'visible', fade: c ? Number(getComputedStyle(c).opacity) : 0 }; });
      await shot('open-100');
      await hold(200);
      await shot('open-200');
      await p.evaluate(() => { for (const a of document.getAnimations()) a.play(); });
      if (after) must(mid.place, `${at}: mid-open, the panel is in place and showing (no slide in after)`);
      if (after) must(mid.fade > 0 && mid.fade < 1, `${at}: 100 ms in, the contents are fading in with the morph (opacity ${mid.fade.toFixed(2)}), not waiting 180 ms`);
      await pause(900); await rest();
      await shot('ask-empty');
      must(await p.evaluate(() => document.activeElement?.id) === 'add-question-text', `${at}: it opens on Ask, its box focused`);
      if (after) must((await form('question').textContent()).includes('Answered in Your work, without acting on it.'), `${at}: Ask's line says where it goes`);

      await go('task'); await rest();
      await shot('task-empty');
      if (after) must(await fits('task'), `${at}: Task's box shows its whole placeholder (sized once shown)`);
      if (after) {
        must((await form('task').textContent()).includes('It goes straight to Queued, for the PM to brief.'), `${at}: Task's line`);
        must(await form('task').locator('[data-task-pick-trigger]').count() === 1, `${at}: Task has the model and effort pick`);
      }

      await go('question');
      await box('question').fill(TYPED); await pause(200); await rest();
      await shot('ask-text');

      // the carry: Task's draft is empty, so the words go there
      await go('task'); await rest();
      await shot('carry-task');
      must(await value('task') === TYPED && await value('question') === '', `${at}: the words carried to the empty Task, Ask emptied`, [await value('task'), await value('question')]);

      // Idea has its own draft: it shows, and the Task words stay in Task
      await go('idea'); await rest();
      await shot('carry-idea');
      if (after) must(await fits('idea'), `${at}: Idea's own draft shows whole (sized once shown)`);
      must(await value('idea') === OWN && await value('task') === TYPED, `${at}: Idea shows its own draft; Task keeps the words`, [await value('idea'), await value('task')]);
      if (after) must((await form('idea').textContent()).includes('It waits in Later, under the column.'), `${at}: Idea's line`);

      // save the idea; the + again opens on Idea (the tab last used), empty
      await send('idea');
      must(!(await menu.getAttribute('data-open') === 'true'), `${at}: Save closes the window`);
      await open(); await rest();
      if (!after) await go('idea');
      await shot('idea-empty');
      if (after) must(await p.locator('[data-add-tabs] [role="radio"][aria-checked="true"]').textContent() === 'Idea' && await value('idea') === '', `${at}: it opens on Idea, the tab last used, empty`);

      // Task with its words and an image, then Queue
      await go('task');
      if (!(await value('task'))) await box('task').fill(TYPED);
      await form('task').locator('input[type="file"]').setInputFiles(IMAGE); await pause(1200);
      await rest();
      await shot('task-text');
      await send('task');

      // the new cards' sheets
      for (const [name, text, column] of [['task-sheet', TYPED, 'Queued'], ['idea-sheet', OWN, 'Later']]) {
        await p.evaluate(() => window.scrollTo(0, 0)); await pause(300);
        const card = p.locator('[data-id][data-open-on-tap], [data-id][role="button"]').filter({ hasText: text }).first();
        if (phone) for (const pill of ['Queued', 'In progress', 'Later']) {
          if (await card.isVisible().catch(() => false)) break;
          const t = p.getByRole('button', { name: new RegExp('^' + pill) }).first();
          if (await t.count()) { await t.tap().catch(() => {}); await pause(900); }
        }
        const rail = p.getByRole('button', { name: /^Open Ideas/ }).first();
        if (!phone && column === 'Later' && !(await card.isVisible().catch(() => false)) && await rail.count()) { await rail.click(); await pause(900); }
        const later = p.getByRole('button', { name: 'Expand Later' }).first();
        if (!(await card.isVisible().catch(() => false)) && await later.count()) { await later.scrollIntoViewIfNeeded(); await press(later); await pause(900); }
        if (!(await card.count())) { must(false, `${at}: the new card in ${column}`); continue; }
        await card.evaluate(e => e.scrollIntoView({ block: 'center' })).catch(() => {}); await pause(300);
        await (phone ? card.tap({ position: { x: 24, y: 16 } }) : card.click({ position: { x: 24, y: 16 } })); await pause(1200);
        const dialog = p.getByRole('dialog').last();
        const chat = dialog.locator('[data-card-chat-open]');
        if (phone && await chat.count()) { await press(chat); await pause(900); }
        await rest();
        await shot(name);
        if (after) {
          const first = dialog.locator('[data-card-chat-list] > *').first();
          must((await first.textContent().catch(() => '') ?? '').includes(text), `${at}: ${name}'s chat starts with its filed words`);
          if (name === 'task-sheet') must(await first.locator('img').count() > 0, `${at}: …and its image`);
          must(await dialog.getByText('Nothing yet', { exact: false }).count() === 0, `${at}: ${name}: no "Nothing yet"`);
        }
        await p.keyboard.press('Escape'); await pause(700);
      }
    } finally { await ctx.close(); srv.kill(); }
  }
} finally { await b.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
for (const e of errors) console.log('PAGE ERROR ' + e);
process.exit(fails || (after && errors.length) ? 1 : 0);
