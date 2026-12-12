#!/usr/bin/env node
// T653's before and after: a Board tab beside Metrics in the desktop bar, no Features | Project switch on Metrics, and the
// phone menu's Board row. Run by t653-pc.sh against the fixture server on the ideas fixture, the same script both times:
//   metrics-1440-dark-<side>.png    Metrics: the bar (Metrics alone, before; Board | Metrics, after) and the page's top
//   features-1440-dark-<side>.png   Features view: the bar's tabs
//   metrics-402-dark-<side>.png     the phone on Metrics (the switch above it, before; none, after)
//   menu-402-dark-<side>.png        the phone's menu open on Metrics (the Board row above Metrics, after)
// at 1440×900 and 402×874 (touch), dark, reduced motion, from the top of the page. Into <side>.json what was read: the
// bar's tabs and which is lit, the switch on Metrics, the menu's rows; and on the after the round trips: Features or
// Project -> Metrics -> Board (the bar's tab, the menu's row) lands back on the view it left.
//   node e2e/t653-capture.mjs <url> <out> <before|after>
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

const [url, outArg, side] = process.argv.slice(2);
if (!url || !outArg || !side) { console.error('usage: t653-capture.mjs <url> <out> <before|after>'); process.exit(2); }
const out = path.resolve(outArg);
fs.mkdirSync(out, { recursive: true });
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const pause = ms => new Promise(r => setTimeout(r, ms));
const record = {};
let failed = 0;
const check = (name, ok, detail = '') => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`); };

const b = await chromium.launch({ executablePath: exe, headless: true });
const context = (w, h, phone) => b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: phone ? 3 : 2, colorScheme: 'dark',
  reducedMotion: 'reduce', ...(phone ? { isMobile: true, hasTouch: true } : {}) });
const settle = p => p.waitForFunction(() => { const s = document.querySelector('[data-shape]'); return !!s && s.getAttribute('data-view') === s.getAttribute('data-want'); }, null, { timeout: 6000 }).catch(() => {});
const open = async (p, tab) => {
  await p.goto(new URL(`?mode=dark&tab=${tab}`, url).href, { waitUntil: 'networkidle' });
  await p.waitForSelector('#rm-startup', { state: 'detached', timeout: 15_000 }).catch(() => {});
  await p.waitForSelector('[data-shape]', { timeout: 15_000 });
  await settle(p); await pause(1500);
  await p.evaluate(() => scrollTo(0, 0));
};
const view = p => p.evaluate(() => document.querySelector('[data-shape]')?.getAttribute('data-view'));
/** The bar's tabs, each with whether it is lit; whether the switch is on the page. */
const readBar = p => p.evaluate(() => ({
  tabs: [...document.querySelectorAll('header [data-board-tab], header [data-metrics-tab]')].map(t => `${t.textContent}${t.getAttribute('aria-current') === 'page' ? ' (lit)' : ''}`),
  switch: !!document.querySelector('[data-view-switch]'),
}));
const shot = async (p, name) => { await pause(400); await p.screenshot({ path: path.join(out, `${name}-${side}.png`) }); console.log(`saved ${name}-${side}`); };

try {
  // the desktop
  {
    const ctx = await context(1440, 900, false), p = await ctx.newPage();
    await open(p, 'metrics');
    record.metrics1440 = await readBar(p);
    await shot(p, 'metrics-1440-dark');
    await open(p, 'idea');
    record.features1440 = await readBar(p);
    await shot(p, 'features-1440-dark');
    if (side === 'after') {
      check('desktop: Board | Metrics in the bar', JSON.stringify(record.metrics1440.tabs) === '["Board","Metrics (lit)"]', record.metrics1440.tabs.join(', '));
      check('desktop: no switch on Metrics', !record.metrics1440.switch);
      check('desktop: Board lit on Features, the switch there', JSON.stringify(record.features1440.tabs) === '["Board (lit)","Metrics"]' && record.features1440.switch);
      record.trips = {};
      for (const [from, start] of [['idea', 'idea'], ['project', 'project']]) {
        await open(p, start);
        await p.click('header [data-metrics-tab]'); await settle(p); await pause(400);
        const on = await view(p);
        await p.click('header [data-board-tab]'); await settle(p); await pause(400);
        const back = await view(p);
        record.trips[from] = `${from} -> ${on} -> ${back}`;
        check(`desktop: ${from} -> Metrics -> Board`, on === 'metrics' && back === from, record.trips[from]);
      }
    }
    await ctx.close();
  }
  // the phone
  {
    const ctx = await context(402, 874, true), p = await ctx.newPage();
    await open(p, 'metrics');
    record.metrics402 = await readBar(p);
    await shot(p, 'metrics-402-dark');
    await p.click('header [data-menu-button]'); await pause(1000);
    record.menu402 = await p.evaluate(() => [...document.querySelectorAll('[data-menu-overlay] [data-menu-row]')].map(e => e.dataset.menuRow));
    await shot(p, 'menu-402-dark');
    if (side === 'after') {
      check('phone: no switch on Metrics', !record.metrics402.switch);
      check('phone: Board row right above Metrics', record.menu402.indexOf('board') === record.menu402.indexOf('metrics') - 1 && record.menu402.includes('board'), record.menu402.join(', '));
      for (const from of ['idea', 'project']) {
        await open(p, from);
        await p.click('header [data-menu-button]'); await pause(800);
        await p.click('[data-menu-overlay] [data-menu-row="metrics"]'); await settle(p); await pause(800);
        const on = await view(p);
        await p.click('header [data-menu-button]'); await pause(800);
        await p.click('[data-menu-overlay] [data-menu-row="board"]'); await settle(p); await pause(800);
        const back = await view(p), closed = !(await p.$('[data-menu-overlay] [data-menu-panel]'));
        record[`phoneTrip_${from}`] = `${from} -> ${on} -> ${back}, menu ${closed ? 'closed' : 'open'}`;
        check(`phone: ${from} -> Metrics -> Board row`, on === 'metrics' && back === from && closed, record[`phoneTrip_${from}`]);
      }
    }
    await ctx.close();
  }
} catch (e) { failed++; console.log(`FAIL ${String(e).split('\n')[0]}`); }
finally { await b.close(); }
fs.writeFileSync(path.join(out, `${side}.json`), JSON.stringify(record, null, 1));
console.log(`${side}: ${JSON.stringify(record)}`);
process.exit(failed ? 1 : 0);
