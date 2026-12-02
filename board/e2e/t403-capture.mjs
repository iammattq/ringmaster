#!/usr/bin/env node
// T403: the Studies list holds only the board's project's studies. On the fixture server with the studies t403-fixture.mjs
// made (before: main's index, every project's; after: this tree's, sample-app's only, after the backfill), at 1440 x 900
// (2x, mouse) and 390 x 844 (3x, touch), dark and light, reduced motion, the same script before (main) and after:
//   <size>-<mode>-studies-<tag>.png   Studies' head at the top of the view
//   <size>-<mode>-list-<tag>.png      the whole list (the section alone, the sticky and fixed bars hidden)
// After only, PASS or FAIL: the titles are <studies.json>'s, in its order; no card names a project.
//   node e2e/t403-capture.mjs <base url> <out> <before|after> <studies.json>
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

const [baseArg, outArg, tag, listFile] = process.argv.slice(2);
if (!baseArg || !outArg || !['before', 'after'].includes(tag) || !listFile) { console.error('usage: t403-capture.mjs <base url> <out> <before|after> <studies.json>'); process.exit(2); }
const base = baseArg.endsWith('/') ? baseArg : baseArg + '/', out = path.resolve(outArg);
fs.mkdirSync(out, { recursive: true });
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
const { studies: STUDIES } = JSON.parse(fs.readFileSync(listFile, 'utf8'));
const pause = ms => new Promise(r => setTimeout(r, ms));
const results = [], errors = [];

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
      if (!phone) {
        const expand = p.locator('[aria-label^="Open Ideas"]');
        await expand.waitFor({ timeout: 20000 }).catch(() => {});
        if (await expand.count()) { await expand.click(); await pause(900); }
      }
      await list.waitFor({ timeout: 20000 }).catch(() => {});
      if (!(await list.count())) { results.push(`FAIL ${tag} ${at}: no Studies list (${errors.join(' | ') || 'no page error'})`); await ctx.close(); continue; }
      await list.locator('header').first().evaluate((e, m) => { e.style.scrollMarginTop = m; e.scrollIntoView({ block: 'start' }); }, phone ? '120px' : '80px'); await pause(400);
      if (!phone) { await p.mouse.move(4, h - 4); await pause(300); } // the pointer off every card
      await p.screenshot({ path: `${out}/${at}-studies-${tag}.png` });
      // the whole list alone: the sticky and fixed bars outside it (the top bar, the + button) hidden while it's taken
      const hid = await p.evaluate(() => {
        const sec = document.querySelector('section[aria-label="Studies"]');
        const bars = [...document.querySelectorAll('body *')].filter(e => !sec?.contains(e) && !e.contains(sec) && ['fixed', 'sticky'].includes(getComputedStyle(e).position));
        for (const e of bars) e.setAttribute('data-t403-hidden', e.style.visibility), e.style.visibility = 'hidden';
        return bars.length;
      });
      await list.screenshot({ path: `${out}/${at}-list-${tag}.png` });
      await p.evaluate(() => { for (const e of document.querySelectorAll('[data-t403-hidden]')) { e.style.visibility = e.getAttribute('data-t403-hidden'); e.removeAttribute('data-t403-hidden'); } });
      if (!hid) results.push(`NOTE ${tag} ${at}: no sticky or fixed bar found to hide`);
      if (tag === 'after') {
        const titles = await list.locator('[role="list"][aria-label="Studies"] [data-card-title]').allTextContents();
        check(`only sample-app's studies, newest first (${titles.join(' | ')})`, titles.join('|') === STUDIES.map(s => s.title).join('|'));
        const text = (await list.textContent()) ?? '';
        check('no card names a project', (await list.locator('[data-study-project]').count()) === 0 && !/sample-(app|site|game)\b/.test(text));
      }
      await ctx.close();
    }
  }
} finally { await b.close(); }
for (const r of results) console.log(r);
for (const e of errors) console.log('PAGE ERROR ' + e);
process.exit(results.some(r => r.startsWith('FAIL')) || errors.length ? 1 : 0);
