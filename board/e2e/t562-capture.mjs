#!/usr/bin/env node
// T562: the New task model picker offers Fable (the designer's pick only). On the fixture server, at 1440 x 900 (2x,
// mouse) and 390 x 844 (3x, touch), dark and light, reduced motion, the same script before (main) and after, into <out>:
//   picker-<size>-<mode>-<tag>.png        the picker open on Claude · Default
//   picker-fable-<size>-<mode>-after.png  after only: Fable picked, the trigger reading "Fable"
//   node e2e/t562-capture.mjs <base url> <out> <before|after>
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';
import { openAdd } from './add-menu.mjs';

const [baseArg, outArg, tag] = process.argv.slice(2);
if (!baseArg || !outArg || !['before', 'after'].includes(tag)) { console.error('usage: t562-capture.mjs <base url> <out> <before|after>'); process.exit(2); }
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
      const check = (n, ok) => results.push(`${ok ? 'PASS' : 'FAIL'} ${tag} ${at}: ${n}`);
      const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: scale, colorScheme: mode, reducedMotion: 'reduce', ...(phone ? { isMobile: true, hasTouch: true } : {}) });
      const p = await ctx.newPage();
      p.on('pageerror', e => errors.push(`${tag} ${at}: ${e.message}`));
      await fetch(base + '__fixture/reset', { method: 'POST' });
      await p.goto(base + `?mode=${mode}`, { waitUntil: 'networkidle' });
      await pause(1500);
      await p.evaluate(() => document.fonts.ready);
      await p.waitForFunction(() => { const s = document.getElementById('rm-startup'); if (!s) return true; const c = getComputedStyle(s); return s.hidden || c.display === 'none' || c.visibility === 'hidden' || c.opacity === '0'; }, null, { timeout: 20000 }).catch(() => {});
      const press = async l => { if (phone) await l.tap(); else { await l.hover(); await l.click(); } await pause(500); };
      const rest = async () => { if (!phone) { await p.mouse.move(4, h - 4); await pause(300); } };
      const form = await openAdd(p, 'task', press);
      await p.locator('#add-task-text').fill('Deep review of the merge queue');
      await press(form.locator('[data-task-pick-trigger]'));
      await pause(400);
      await rest();
      const pop = p.locator('[data-task-pick-popover]');
      check('the picker opens', (await pop.count()) === 1);
      const models = await pop.locator('[data-pick-model]').allTextContents();
      check(`Claude models (${models.join(', ')})`, after ? models.slice(0, 4).join() === 'Default,Opus,Sonnet,Fable' : !models.includes('Fable'));
      await p.screenshot({ path: `${out}/picker-${at}-${tag}.png` });
      if (after) {
        await press(pop.locator('[data-pick-model="fable"]'));
        await rest();
        const t = (await form.locator('[data-task-pick-trigger]').textContent())?.trim();
        check(`Fable picked, the trigger reads "${t}"`, t === 'Fable');
        await p.screenshot({ path: `${out}/picker-fable-${at}-after.png` });
      }
      await ctx.close();
    }
  }
} finally { await b.close(); }
console.log([...results, ...errors.map(e => 'ERROR ' + e)].join('\n'));
process.exit(results.some(r => r.startsWith('FAIL')) || errors.length ? 1 : 0);
