#!/usr/bin/env node
// T406 step 4: the left column's head (D-T406count: no number beside Ideas) and the Releases page with its search of
// past cards. On the fixture server with e2e/t406d-past.json's past cards (t406d-pc.sh serves them), at 1440 x 900 (2x,
// mouse) and 390 x 844 (3x, touch), dark and light, reduced motion, the same script and the same steps before (main) and
// after:
//   <size>-<mode>-head-<tag>.png              the left column's head (after: Ideas with no number)
//   <size>-<mode>-releases-<tag>.png          Releases, the search empty (after: the box on top, the page as today)
//   <size>-<mode>-search-merged-<tag>.png     after only: "T412", a merged card with its decision and release
//   <size>-<mode>-search-closed-<tag>.png     after only: "opus", a closed card with its why
//   <size>-<mode>-search-unqueued-<tag>.png   after only: "same popover", an unqueued card with its why
//   <size>-<mode>-search-none-<tag>.png       after only: "studies", a closed card with no why recorded
// Main has no search, so the search frames have no before. After only, PASS or FAIL each; the past cards are asked for
// once per page load, whatever is typed.
//   node e2e/t406d-capture.mjs <base url> <out> <before|after>
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

const [baseArg, outArg, tag] = process.argv.slice(2);
if (!baseArg || !outArg || !['before', 'after'].includes(tag)) { console.error('usage: t406d-capture.mjs <base url> <out> <before|after>'); process.exit(2); }
const base = baseArg.endsWith('/') ? baseArg : baseArg + '/', out = path.resolve(outArg);
fs.mkdirSync(out, { recursive: true });
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
const pause = ms => new Promise(r => setTimeout(r, ms));
const results = [], errors = [];
const after = tag === 'after';
const text = async l => ((await l.first().textContent().catch(() => '')) ?? '').replace(/\s+/g, ' ').trim();
const asked = async () => (await (await fetch(base + '__fixture/past-asked').catch(() => null))?.json().catch(() => null))?.asked ?? 0;

const b = await chromium.launch({ executablePath: exe, headless: true });
try {
  for (const [size, w, h, scale, phone] of [['1440', 1440, 900, 2, false], ['390', 390, 844, 3, true]]) {
    for (const mode of ['dark', 'light']) {
      const at = `${size}-${mode}`;
      const check = (n, ok) => { if (after) results.push(`${ok ? 'PASS' : 'FAIL'} ${tag} ${at}: ${n}`); };
      const shot = name => p.screenshot({ path: `${out}/${at}-${name}-${tag}.png` });
      const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: scale, colorScheme: mode, reducedMotion: 'reduce', ...(phone ? { isMobile: true, hasTouch: true } : {}) });
      const p = await ctx.newPage();
      p.on('pageerror', e => errors.push(`${tag} ${at}: ${e.message}`));
      await fetch(base + '__fixture/reset', { method: 'POST' });
      await p.goto(base + `?mode=${mode}`, { waitUntil: 'networkidle' }); await pause(1500);
      await p.evaluate(() => document.fonts.ready);
      await p.waitForFunction(() => { const s = document.getElementById('rm-startup'); if (!s) return true; const c = getComputedStyle(s); return s.hidden || c.display === 'none' || c.visibility === 'hidden' || c.opacity === '0'; }, null, { timeout: 20000 }).catch(() => {});
      await pause(300);
      const press = async l => { if (phone) await l.first().tap(); else { await l.first().hover(); await l.first().click(); } await pause(500); };
      const rest = async () => { if (!phone) { await p.mouse.move(4, h - 4); await pause(300); } };

      // the left column's head: on the desktop, the rail opened; on the phone, its pill tapped
      if (!phone) {
        const expand = p.locator('[aria-label^="Open Ideas"]');
        await expand.waitFor({ timeout: 20000 }).catch(() => {});
        if (await expand.count()) { await expand.click(); await pause(900); }
      }
      if (phone) { await press(p.locator('nav[aria-label="Columns"] [data-pill="Ideas"]')); await pause(700); }
      const head = p.locator('section[aria-label="Ideas"][data-column] header[data-column-head]').first();
      await head.waitFor({ timeout: 20000 }).catch(() => {});
      await p.evaluate(() => window.scrollTo(0, 0)); await pause(300); await rest();
      await shot('head');
      const words = await text(head);
      check(`the head reads "${words}", no number, in view`, (await head.count()) === 1 && await head.evaluate(e => { const r = e.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight; }) && words.startsWith('Ideas') && !/\d/.test(words));
      check(`the Open line stays: ${await text(p.locator('[data-open-count]'))}`, /^Open: \d+ brainstorms?, \d+ stud(y|ies)$/.test(await text(p.locator('[data-open-count]'))));

      // Releases
      const before0 = await asked();
      // a fresh load on Releases (?tab=done), the same on the phone and the desktop
      await p.goto(base + `?mode=${mode}&tab=done`, { waitUntil: 'networkidle' }); await pause(1200); await p.evaluate(() => window.scrollTo(0, 0)); await rest();
      await shot('releases');
      const box = p.locator('input[aria-label="Search past cards"]');
      check('the search box on Releases', (await box.count()) === 1);
      check('nothing asked for before a letter', (await asked()) === before0);
      if (after && await box.count()) {
        const search = async (q, frame) => {
          await box.first().fill(''); await pause(100);
          await box.first().pressSequentially(q, { delay: 40 }); await pause(700);
          await p.evaluate(() => window.scrollTo(0, 0)); await rest();
          await shot(frame);
        };
        const row = code => p.locator(`[data-past="${code}"]`);
        const reason = async code => text(row(code).locator('[data-past-reason]'));
        await search('T412', 'search-merged');
        check(`T412: ${await text(row('T412'))}`, (await row('T412').getAttribute('data-outcome')) === 'merged' && (await text(row('T412'))).includes('in v0.31.0') && (await reason('T412')).startsWith('D-T412m'));
        await search('opus', 'search-closed');
        check(`T411: ${await reason('T411')}`, (await row('T411').getAttribute('data-outcome')) === 'closed' && (await reason('T411')).includes('runs on Opus'));
        await search('same popover', 'search-unqueued');
        check(`T410: ${await reason('T410')}`, (await row('T410').getAttribute('data-outcome')) === 'unqueued' && (await reason('T410')).includes("T409's brief"));
        await search('studies', 'search-none');
        check(`T401 says none recorded: ${await reason('T401')}`, (await reason('T401')) === 'No reason recorded');
        check(`asked for once this page load (${(await asked()) - before0})`, (await asked()) - before0 === 1);
        await p.keyboard.press('Escape'); await pause(400);
        check('Escape empties the box and the page is back', (await box.inputValue()) === '' && (await p.getByText('Not released yet', { exact: true }).first().isVisible().catch(() => false)));
      }
      await ctx.close();
    }
  }
} finally { await b.close(); }
for (const r of results) console.log(r);
for (const e of errors) console.log('PAGE ERROR ' + e);
process.exit(results.some(r => r.startsWith('FAIL')) || errors.length ? 1 : 0);
