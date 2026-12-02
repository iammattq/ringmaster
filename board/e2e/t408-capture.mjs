#!/usr/bin/env node
// T408: model and effort pick on New task. On the fixture server with T8 = Gemini 4 Neon · Medium and T7 = Opus · High
// (t408-pc.sh builds the state), at 1440 x 900 (2x, mouse) and 390 x 844 (3x, touch), dark and light, reduced motion,
// the same script before (main) and after, into <out>:
//   new-task-<size>-<mode>-<tag>.png      New task's form open, trigger button closed
//   popover-<size>-<mode>-<tag>.png       Popover open on a Gemini pick (before: main's toggle on Gemini)
//   pick-focus-<size>-<mode>-<tag>.png    Keyboard focus on the button (before: on main's Agent toggle)
//   queued-card-<size>-<mode>-<tag>.png   Queued, T8's card ("Gemini · Medium" after; "Gemini" before)
//   ticket-header-<size>-<mode>-<tag>.png T7's ticket dialog ("T7 · Opus · High" after; "T7" before)
// Also reports the computed background colour of the New task panel in dark and light themes.
//   node e2e/t408-capture.mjs <base url> <out> <before|after>
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';
import { openAdd, closeAdd, FIELD } from './add-menu.mjs';

const [baseArg, outArg, tag] = process.argv.slice(2);
if (!baseArg || !outArg || !['before', 'after'].includes(tag)) {
  console.error('usage: t408-capture.mjs <base url> <out> <before|after>');
  process.exit(2);
}
const base = baseArg.endsWith('/') ? baseArg : baseArg + '/';
const out = path.resolve(outArg);
fs.mkdirSync(out, { recursive: true });
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
const pause = ms => new Promise(r => setTimeout(r, ms));
const results = [], errors = [], notes = [];
const after = tag === 'after';

const rgbToHex = rgb => {
  const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(rgb || '');
  if (!m) return rgb || '';
  return '#' + m.slice(1, 4).map(n => Number(n).toString(16).padStart(2, '0')).join('');
};

const b = await chromium.launch({ executablePath: exe, headless: true });
try {
  for (const [size, w, h, scale, phone] of [['1440', 1440, 900, 2, false], ['390', 390, 844, 3, true]]) {
    for (const mode of ['dark', 'light']) {
      const at = `${size}-${mode}`;
      const shot = name => `${out}/${name}-${at}-${tag}.png`;
      const check = (n, ok) => results.push(`${ok ? 'PASS' : 'FAIL'} ${tag} ${at}: ${n}`);
      const ctx = await b.newContext({
        viewport: { width: w, height: h },
        deviceScaleFactor: scale,
        colorScheme: mode,
        reducedMotion: 'reduce',
        ...(phone ? { isMobile: true, hasTouch: true } : {}),
      });
      const p = await ctx.newPage();
      p.on('pageerror', e => errors.push(`${tag} ${at}: ${e.message}`));
      const sent = [];
      p.on('request', r => {
        if (r.method() === 'POST' && r.url().includes('/api/')) {
          try { sent.push(JSON.parse(r.postData() ?? 'null')); } catch {}
        }
      });
      await fetch(base + '__fixture/reset', { method: 'POST' });
      await p.goto(base + `?mode=${mode}`, { waitUntil: 'networkidle' });
      await pause(1500);
      await p.evaluate(() => document.fonts.ready);
      await p.waitForFunction(() => {
        const s = document.getElementById('rm-startup');
        if (!s) return true;
        const c = getComputedStyle(s);
        return s.hidden || c.display === 'none' || c.visibility === 'hidden' || c.opacity === '0';
      }, null, { timeout: 20000 }).catch(() => {});
      await pause(300);
      const press = async l => { if (phone) await l.tap(); else { await l.hover(); await l.click(); } await pause(500); };
      const rest = async () => { if (!phone) { await p.mouse.move(4, h - 4); await pause(300); } };

      // 1. New task with button closed
      const form = await openAdd(p, 'task', press);
      await p.locator(FIELD.task).fill('Try the new search page on Gemini');
      await pause(400);
      await rest();

      // Measure New task panel background colour (report only, never fix)
      if (size === '1440') {
        const panelBg = await p.evaluate(() => {
          const surface = document.querySelector('[data-fab-menu] [role="dialog"]') || document.querySelector('[data-fab-menu]');
          const el = surface?.parentElement?.style?.backgroundColor ? surface.parentElement : surface;
          const dialogBg = surface ? getComputedStyle(surface).backgroundColor : '';
          const parentBg = surface?.parentElement ? getComputedStyle(surface.parentElement).backgroundColor : '';
          const fabBg = document.querySelector('[data-fab-menu]') ? getComputedStyle(document.querySelector('[data-fab-menu]')).getPropertyValue('--fab-fill').trim() : '';
          const contentBg = document.querySelector('[data-fab-content]') ? getComputedStyle(document.querySelector('[data-fab-content]')).backgroundColor : '';
          return { dialogBg, parentBg, fabBg, contentBg };
        });
        notes.push(`PANEL_BG ${tag} ${at}: dialog=${panelBg.dialogBg} (${rgbToHex(panelBg.dialogBg)}), parent=${panelBg.parentBg} (${rgbToHex(panelBg.parentBg)}), --fab-fill=${panelBg.fabBg}, content=${panelBg.contentBg}`);
      }

      await p.screenshot({ path: shot('new-task') });
      if (after) {
        const triggerBtn = form.locator('[data-task-pick-trigger]');
        check('compact trigger button present', (await triggerBtn.count()) === 1);
        const btnText = (await triggerBtn.textContent())?.trim() ?? '';
        check(`starts on Claude · Default (${btnText})`, btnText === 'Claude · Default');
      }

      // 2. Keyboard focus on the trigger button (or main's Agent toggle before)
      await p.locator(FIELD.task).focus();
      await pause(200);
      let where = '';
      for (let i = 0; i < 8; i++) {
        await p.keyboard.press('Tab');
        await pause(200);
        where = await p.evaluate(() => {
          const a = document.activeElement;
          if (!a) return '';
          if (a.matches('[data-task-pick-trigger]')) return 'pick-trigger';
          if (a.closest('[data-task-agent]')) return 'agent-toggle';
          return '';
        });
        if (where === (after ? 'pick-trigger' : 'agent-toggle')) break;
      }
      await pause(300);
      await p.screenshot({ path: shot('pick-focus') });
      if (after) {
        check(`Tab reaches trigger button (${where})`, where === 'pick-trigger');
        const ring = await p.evaluate(() => {
          const a = document.activeElement;
          if (!a) return '';
          const c = getComputedStyle(a);
          return c.outlineStyle !== 'none' && parseFloat(c.outlineWidth) > 0 ? 'outline' : c.boxShadow !== 'none' ? 'shadow' : '';
        });
        check(`focused button shows a ring (${ring || 'none'})`, !!ring);
      }

      // 3. Popover open on a Gemini pick (before: main's toggle switched to Gemini)
      if (after) {
        await p.keyboard.press('Enter');
        await pause(450);
        const pop = p.locator('[data-task-pick-popover]');
        check('Enter opens the popover', (await pop.count()) === 1);
        await press(pop.locator('[data-pick-model="gemini-4-neon"]'));
        await pause(300);
        await rest();
        await p.screenshot({ path: shot('popover') });
        check('popover hides Max on Gemini', (await pop.locator('[data-pick-effort="max"]').count()) === 0);
        check('Gemini defaults to Medium', (await pop.locator('[data-pick-effort="medium"]').getAttribute('aria-pressed')) === 'true');
        const geom = await p.evaluate(() => {
          const el = document.querySelector('[data-task-pick-popover]');
          if (!el) return null;
          const r = el.getBoundingClientRect();
          return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, w: window.innerWidth, h: window.innerHeight };
        });
        check(`popover stays inside viewport (${JSON.stringify(geom)})`, !!geom && geom.left >= 0 && geom.top >= 0 && geom.right <= geom.w + 1 && geom.bottom <= geom.h + 1);

        // Escape closes popover and returns focus to button
        await p.keyboard.press('Escape');
        await pause(350);
        const focusBack = await p.evaluate(() => document.activeElement?.matches('[data-task-pick-trigger]') ?? false);
        check('Escape closes popover and returns focus to button', focusBack);

        // Queue sends agent: agy, model: gemini-4-neon, effort: medium
        await press(form.getByRole('button', { name: 'Queue', exact: true }));
        await pause(600);
        const task = sent.find(x => x?.kind === 'task' || x?.action?.kind === 'task');
        const raw = JSON.stringify(task ?? {});
        check(`Queue sends Gemini · Medium (${raw})`, raw.includes('"agent":"agy"') && raw.includes('"model":"gemini-4-neon"') && raw.includes('"effort":"medium"'));
        await fetch(base + '__fixture/reset', { method: 'POST' });
        await pause(1200);
      } else {
        const gemBtn = form.locator('[data-task-agent]').getByText('Gemini', { exact: true });
        if (await gemBtn.count()) await press(gemBtn);
        await rest();
        await p.screenshot({ path: shot('popover') });
      }
      await closeAdd(p);

      // 4. Queued card T8 ("Gemini · Medium")
      if (phone) {
        const tab = p.getByRole('button', { name: /^Queued/ });
        if (await tab.count()) { await tab.first().tap(); await pause(900); }
      }
      const cardT8 = p.locator('section[aria-label="Queued"] [data-id="T8"]').first();
      await cardT8.waitFor({ timeout: 10000 }).catch(() => {});
      await cardT8.evaluate(e => e.scrollIntoView({ block: 'center' })).catch(() => {});
      await pause(400);
      await rest();
      await p.screenshot({ path: shot('queued-card') });
      if (after) {
        const tagText = (await cardT8.locator('[data-card-agent]').textContent().catch(() => '')) ?? '';
        check(`T8 card shows Gemini · Medium (${tagText})`, tagText.includes('Gemini · Medium'));
        const cardT6 = p.locator('section[aria-label="Queued"] [data-id="T6"]').first();
        const t6Pick = (await cardT6.locator('[data-card-agent], [data-card-pick]').count().catch(() => 0));
        check('default card T6 shows no pick tag', t6Pick === 0);
      }

      // 5. Ticket header T7 ("Opus · High")
      const cardT7 = p.locator('section[aria-label="Queued"] [data-id="T7"]').first();
      await cardT7.waitFor({ timeout: 10000 }).catch(() => {});
      await cardT7.evaluate(e => e.scrollIntoView({ block: 'center' })).catch(() => {});
      await pause(300);
      await press(cardT7);
      await pause(900);
      await rest();
      await p.screenshot({ path: shot('ticket-header') });
      if (after) {
        const dlg = (await p.getByRole('dialog').first().textContent().catch(() => '')) ?? '';
        check('T7 ticket header shows T7 · Opus · High', dlg.includes('T7 · Opus · High'));
      }
      await ctx.close();
    }
  }
} finally {
  await b.close();
}
for (const n of notes) console.log(n);
for (const r of results) console.log(r);
for (const e of errors) console.log('PAGE ERROR ' + e);
process.exit(results.some(r => r.startsWith('FAIL')) || errors.length ? 1 : 0);
