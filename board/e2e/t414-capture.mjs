#!/usr/bin/env node
// T414: Workers options popover (Default harness) and New task defaulting to PM's Gemini model.
// At 1440 x 900 (2x, mouse) and 390 x 844 (3x, touch), dark and light, reduced motion, before (main) and after:
//   workers-<size>-<mode>-<tag>.png    In progress -> Workers options popover open
//   new-task-<size>-<mode>-<tag>.png   New task form open with Gemini PM active
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';
import { openAdd, closeAdd, FIELD } from './add-menu.mjs';

const [baseArg, outArg, tag] = process.argv.slice(2);
if (!baseArg || !outArg || !['before', 'after'].includes(tag)) {
  console.error('usage: t414-capture.mjs <base url> <out> <before|after>');
  process.exit(2);
}
const base = baseArg.endsWith('/') ? baseArg : baseArg + '/';
const out = path.resolve(outArg);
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
      const ctx = await b.newContext({
        viewport: { width: w, height: h },
        deviceScaleFactor: scale,
        colorScheme: mode,
        reducedMotion: 'reduce',
        ...(phone ? { isMobile: true, hasTouch: true } : {}),
      });
      const p = await ctx.newPage();
      p.on('pageerror', e => errors.push(`${tag} ${at}: ${e.message}`));
      await fetch(base + '__fixture/reset', { method: 'POST' });
      await p.goto(base + `?mode=${mode}`, { waitUntil: 'networkidle' });
      await pause(1200);
      await p.evaluate(() => document.fonts.ready);
      await p.waitForFunction(() => {
        const s = document.getElementById('rm-startup');
        if (!s) return true;
        const c = getComputedStyle(s);
        return s.hidden || c.display === 'none' || c.visibility === 'hidden' || c.opacity === '0';
      }, null, { timeout: 20000 }).catch(() => {});
      await pause(300);
      const press = async l => { if (phone) await l.tap(); else { await l.hover(); await l.click(); } await pause(450); };
      const rest = async () => { if (!phone) { await p.mouse.move(4, h - 4); await pause(250); } };

      // 1. Workers options popover
      if (phone) {
        const tab = p.locator('button', { hasText: /^In progress/ }).first();
        if (await tab.count()) await press(tab);
      }
      const workersBtn = p.locator('button[aria-label="Workers"]').first();
      await press(workersBtn);
      await rest();
      await p.screenshot({ path: shot('workers') });
      if (after) {
        const pmBtn = p.locator('[data-worker-harness="pm"]');
        const claudeBtn = p.locator('[data-worker-harness="claude"]');
        const agyBtn = p.locator('[data-worker-harness="agy"]');
        check('Default harness group present', (await pmBtn.count()) === 1 && (await claudeBtn.count()) === 1 && (await agyBtn.count()) === 1);
        check('Match PM selected by default', (await pmBtn.getAttribute('aria-pressed')) === 'true');
        const fit = await p.evaluate(() => {
          const menu = document.querySelector('.pool-menu');
          if (!menu) return { ok: false, reason: 'no .pool-menu' };
          const mr = menu.getBoundingClientRect();
          const btns = [...menu.querySelectorAll('[data-worker-harness]')];
          const overflow = btns.some(b => {
            const r = b.getBoundingClientRect();
            return r.right > mr.right + 1 || r.left < mr.left - 1 || b.scrollWidth > b.clientWidth + 1;
          });
          const pageOverflow = document.documentElement.scrollWidth > document.documentElement.clientWidth + 1;
          return { ok: !overflow && !pageOverflow, overflow, pageOverflow };
        });
        check(`PoolSettings fits without overflow (${JSON.stringify(fit)})`, fit.ok);
      }
      await p.keyboard.press('Escape');
      await pause(300);

      // 2. New task form defaulting to PM's Gemini model
      const form = await openAdd(p, 'task', press);
      await p.locator(FIELD.task).fill('Follow up on worker harness');
      await pause(350);
      await rest();
      await p.screenshot({ path: shot('new-task') });
      const triggerBtn = form.locator('[data-task-pick-trigger]');
      const btnText = (await triggerBtn.textContent())?.trim() ?? '';
      if (after) {
        check(`New task defaults to PM Gemini · High (${btnText})`, btnText === 'Gemini · High');
      } else {
        check(`Before shows hardcoded Claude · Default (${btnText})`, btnText === 'Claude · Default');
      }
      await closeAdd(p, press);

      await ctx.close();
    }
  }
} finally {
  await b.close();
}

for (const r of results) console.log(r);
if (errors.length) {
  console.error('PAGE ERRORS:\n' + errors.join('\n'));
  process.exit(1);
}
if (results.some(r => r.startsWith('FAIL'))) process.exit(1);
