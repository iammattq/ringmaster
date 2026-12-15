#!/usr/bin/env node
// T645: Codex as a worker harness. At 1440 x 900 (2x, mouse), dark, reduced motion, before (main) and after:
//   workers-1440-dark-<tag>.png      the Workers popover (Default harness)
//   pick-1440-dark-<tag>.png         the + window's Task tab, its agent pick open
//   pick-codex-1440-dark-after.png   after only: Astra 6.3 picked (the trigger says Codex · Astra 6.3 · Medium)
//   node e2e/t645-capture.mjs <base url> <out> <before|after>
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';
import { openAdd, closeAdd, FIELD } from './add-menu.mjs';

const [baseArg, outArg, tag] = process.argv.slice(2);
if (!baseArg || !outArg || !['before', 'after'].includes(tag)) { console.error('usage: t645-capture.mjs <base url> <out> <before|after>'); process.exit(2); }
const base = baseArg.endsWith('/') ? baseArg : baseArg + '/', out = path.resolve(outArg);
fs.mkdirSync(out, { recursive: true });
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
const pause = ms => new Promise(r => setTimeout(r, ms));
const results = [], errors = [];
const after = tag === 'after';
const check = (n, ok) => results.push(`${ok ? 'PASS' : 'FAIL'} ${tag}: ${n}`);
const [w, h] = [1440, 900];

const b = await chromium.launch({ executablePath: exe, headless: true });
try {
  const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, colorScheme: 'dark', reducedMotion: 'reduce' });
  const p = await ctx.newPage();
  p.on('pageerror', e => errors.push(`${tag}: ${e.message}`));
  const shot = name => p.screenshot({ path: `${out}/${name}-1440-dark-${tag}.png` });
  const press = async l => { await l.hover(); await l.click(); await pause(450); };
  const rest = async () => { await p.mouse.move(4, h - 4); await pause(250); };
  await fetch(base + '__fixture/reset', { method: 'POST' });
  await p.goto(base + '?mode=dark', { waitUntil: 'networkidle' });
  await p.locator('#rm-startup').waitFor({ state: 'detached', timeout: 20000 }).catch(() => {});
  await pause(1200);
  await p.evaluate(() => document.fonts.ready);

  // 1. the Workers popover
  await press(p.locator('button[aria-label="Workers"]').first());
  await rest();
  await shot('workers');
  const codexBtn = p.locator('[data-worker-harness="codex"]');
  if (after) {
    check('Default harness offers Codex, enabled', (await codexBtn.count()) === 1 && !(await codexBtn.isDisabled()));
    const fit = await p.evaluate(() => {
      const menu = document.querySelector('.pool-menu');
      if (!menu) return { ok: false, reason: 'no .pool-menu' };
      const mr = menu.getBoundingClientRect();
      const overflow = [...menu.querySelectorAll('[data-worker-harness]')].some(b => { const r = b.getBoundingClientRect(); return r.right > mr.right + 1 || r.left < mr.left - 1 || b.scrollWidth > b.clientWidth + 1; });
      return { ok: !overflow, overflow };
    });
    check(`the harness buttons fit the popover (${JSON.stringify(fit)})`, fit.ok);
  } else check('no Codex before', (await codexBtn.count()) === 0);
  await p.keyboard.press('Escape'); await pause(300);

  // 2. the + window's agent pick
  const form = await openAdd(p, 'task', press);
  await p.locator(FIELD.task).fill('Try the Codex member');
  await press(form.locator('[data-task-pick-trigger]'));
  await rest();
  await shot('pick');
  const astra = p.locator('[data-task-pick-popover] [data-pick-model="gpt-6.3-astra"]');
  if (after) {
    check('the pick has a Codex section with Astra 6.3', (await p.locator('[data-task-pick-popover] [data-pick-agent="codex"]').count()) === 1 && (await astra.count()) === 1);
    await press(astra);
    await rest();
    await shot('pick-codex');
    const t = (await form.locator('[data-task-pick-trigger]').textContent())?.trim();
    check(`Astra 6.3 picks Codex · Astra 6.3 · Medium (${t})`, t === 'Codex · Astra 6.3 · Medium');
  } else check('no Astra 6.3 before', (await astra.count()) === 0);
  await closeAdd(p);
  await ctx.close();
} finally { await b.close(); }

for (const r of results) console.log(r);
if (errors.length) { console.error('PAGE ERRORS:\n' + errors.join('\n')); process.exit(1); }
if (results.some(r => r.startsWith('FAIL'))) process.exit(1);
