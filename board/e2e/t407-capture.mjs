#!/usr/bin/env node
// T407: the Claude / Gemini pick on New task. On the fixture server with the sample state, its Queued card T8 asking
// for Gemini (t407-pc.sh builds the state), at 1440 x 900 (2x, mouse) and 390 x 844 (3x, touch), dark and light,
// reduced motion, the same script before (main) and after, into <out>:
//   new-task-<size>-<mode>-<tag>.png     New task's form open, a line typed (after: the Agent pick under the field)
//   queued-card-<size>-<mode>-<tag>.png  Queued, T8's card (after: "T8 · Gemini")
//   ticket-<size>-<mode>-<tag>.png       T8's ticket dialog (after: "T8 · Gemini" as its number)
//   pick-focus-<size>-<mode>-<tag>.png   New task's form, Tab pressed from the field until the pick has keyboard focus
//                                        (before: there is none, so until the Queue button has it)
// After only, PASS or FAIL each: the pick is there with Claude chosen, Gemini sends agent: agy, the card and the ticket
// say Gemini, and Tab reaches the pick with a focus ring.
//   node e2e/t407-capture.mjs <base url> <out> <before|after>
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';
import { openAdd, closeAdd, FIELD } from './add-menu.mjs';

const [baseArg, outArg, tag] = process.argv.slice(2);
if (!baseArg || !outArg || !['before', 'after'].includes(tag)) { console.error('usage: t407-capture.mjs <base url> <out> <before|after>'); process.exit(2); }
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
      const shot = name => `${out}/${name}-${at}-${tag}.png`;
      const check = (n, ok) => results.push(`${ok ? 'PASS' : 'FAIL'} ${tag} ${at}: ${n}`);
      const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: scale, colorScheme: mode, reducedMotion: 'reduce', ...(phone ? { isMobile: true, hasTouch: true } : {}) });
      const p = await ctx.newPage();
      p.on('pageerror', e => errors.push(`${tag} ${at}: ${e.message}`));
      const sent = [];
      p.on('request', r => { if (r.method() === 'POST' && r.url().includes('/api/')) { try { sent.push(JSON.parse(r.postData() ?? 'null')); } catch {} } });
      await fetch(base + '__fixture/reset', { method: 'POST' });
      await p.goto(base + `?mode=${mode}`, { waitUntil: 'networkidle' }); await pause(1500);
      await p.evaluate(() => document.fonts.ready);
      await p.waitForFunction(() => { const s = document.getElementById('rm-startup'); if (!s) return true; const c = getComputedStyle(s); return s.hidden || c.display === 'none' || c.visibility === 'hidden' || c.opacity === '0'; }, null, { timeout: 20000 }).catch(() => {});
      await pause(300);
      const press = async l => { if (phone) await l.tap(); else { await l.hover(); await l.click(); } await pause(500); };
      const rest = async () => { if (!phone) { await p.mouse.move(4, h - 4); await pause(300); } };

      // 1. New task's form, a line typed
      const form = await openAdd(p, 'task', press);
      await p.locator(FIELD.task).fill('Try the new search page on Gemini'); await pause(400);
      await rest();
      await p.screenshot({ path: shot('new-task') });
      const pick = form.locator('[data-task-agent]');
      if (after) {
        check('the pick is under the field', (await pick.count()) === 1);
        const chosen = await pick.locator('[aria-checked="true"], [aria-pressed="true"], [aria-selected="true"], [data-state="on"], [data-selected]').allTextContents().catch(() => []);
        check(`Claude is chosen at first (${chosen.join(', ') || 'none read'})`, chosen.join('|').includes('Claude'));
      }

      // 2. keyboard focus: Tab from the field until the pick (after) or the Queue button (before) has it
      await p.locator(FIELD.task).focus(); await pause(200);
      let where = '';
      for (let i = 0; i < 8; i++) {
        await p.keyboard.press('Tab'); await pause(200);
        where = await p.evaluate(() => { const a = document.activeElement; return a?.closest('[data-task-agent]') ? 'pick' : a?.textContent === 'Queue' ? 'queue' : ''; });
        if (where === (after ? 'pick' : 'queue')) break;
      }
      await pause(300);
      await p.screenshot({ path: shot('pick-focus') });
      if (after) {
        check(`Tab reaches the pick (${where})`, where === 'pick');
        const ring = await p.evaluate(() => { const a = document.activeElement; if (!a) return ''; const c = getComputedStyle(a); return c.outlineStyle !== 'none' && parseFloat(c.outlineWidth) > 0 ? 'outline' : c.boxShadow !== 'none' ? 'shadow' : ''; });
        check(`the focused option shows a ring (${ring || 'none'})`, !!ring);
        // Gemini chosen and sent: the task action carries agent: agy
        await press(pick.getByText('Gemini', { exact: true }));
        await press(form.getByRole('button', { name: 'Queue', exact: true }));
        await pause(600);
        const task = sent.find(x => x?.kind === 'task' || x?.action?.kind === 'task');
        check(`Queue sends agent: agy (${JSON.stringify(task)})`, JSON.stringify(task ?? {}).includes('"agent":"agy"'));
        await fetch(base + '__fixture/reset', { method: 'POST' }); await pause(1200);
      }
      await closeAdd(p);

      // 3. Queued's T8 card
      if (phone) { const tab = p.getByRole('button', { name: /^Queued/ }); if (await tab.count()) { await tab.first().tap(); await pause(900); } }
      const card = p.locator('section[aria-label="Queued"] [data-id="T8"]').first();
      await card.waitFor({ timeout: 10000 }).catch(() => {});
      await card.evaluate(e => e.scrollIntoView({ block: 'center' })).catch(() => {}); await pause(400);
      await rest();
      await p.screenshot({ path: shot('queued-card') });
      if (after) check(`the card says Gemini (${(await card.locator('[data-card-agent]').textContent().catch(() => '')) ?? ''})`, ((await card.locator('[data-card-agent]').textContent().catch(() => '')) ?? '').includes('Gemini'));

      // 4. its ticket
      await press(card); await pause(900);
      await rest();
      await p.screenshot({ path: shot('ticket') });
      if (after) {
        const dlg = ((await p.getByRole('dialog').first().textContent().catch(() => '')) ?? '');
        check('the ticket says T8 · Gemini', dlg.includes('T8 · Gemini'));
      }
      await ctx.close();
    }
  }
} finally { await b.close(); }
for (const r of results) console.log(r);
for (const e of errors) console.log('PAGE ERROR ' + e);
process.exit(results.some(r => r.startsWith('FAIL')) || errors.length ? 1 : 0);
