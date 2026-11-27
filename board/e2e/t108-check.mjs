#!/usr/bin/env node
// T108's sample checks: the laptop's Notifications row is a switch (?notify=desktop) that turns its desktop notifications
// on and off, with no line under it; a rule between the notice cards and the row and one above the harness foot, each
// only where both sides have something; the foot is the release ("v0.3.0"), on the desktop and the phone; the phone's
// Web Push switch as it was. At 1440 and 402, dark and light, on the
// sample preview (the sample build, served as static files). Shots into <out>: <tag>-laptop-on, -laptop-off,
// -laptop-notices (the older doorbell card, ?notices=1), -no-cards, -phone-switch. PASS/FAIL per check; exits non-zero
// on a FAIL or a page error. Run by t108-pc.sh on the PC.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const here = path.dirname(new URL(import.meta.url).pathname), dist = path.join(here, '..', 'dist-sample');
const out = path.resolve(process.argv[2] ?? 't108-out');
fs.mkdirSync(out, { recursive: true });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png' };
const server = http.createServer((req, res) => {
  const f = path.join(dist, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/$/, '/index.html'));
  if (!f.startsWith(dist) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
}).listen(0, '127.0.0.1');
await new Promise(r => server.once('listening', r));
const base = `http://127.0.0.1:${server.address().port}/`;
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const results = [], errors = [], pause = ms => new Promise(r => setTimeout(r, ms));
const b = await chromium.launch({ executablePath: exe, headless: true });
try {
  for (const [label, viewport, phone] of [['desktop', { width: 1440, height: 900 }, false], ['phone', { width: 402, height: 874 }, true]]) {
    for (const mode of ['dark', 'light']) {
      const tag = `${label}-${mode}`;
      const check = (n, ok, got) => results.push(`${ok ? 'PASS' : 'FAIL'} ${tag}: ${n}${ok || got === undefined ? '' : ` (got ${JSON.stringify(got)})`}`);
      const ctx = await b.newContext({ viewport, ...(phone ? { deviceScaleFactor: 3, isMobile: true, hasTouch: true } : { deviceScaleFactor: 2 }) });
      const p = await ctx.newPage(); p.on('pageerror', e => errors.push(`${tag}: ${e.message}`));
      const bell = p.locator('header [data-notify] > button');
      const tap = (l) => (phone ? l.tap() : l.click());
      /** Loads the board afresh (no dismissals kept) and opens the bell's popover; returns the row's locator. */
      const open = async (q) => {
        await p.goto(base + `?mode=${mode}${q}`, { waitUntil: 'networkidle' });
        await p.evaluate(() => { try { localStorage.clear(); } catch {} });
        await p.reload({ waitUntil: 'networkidle' }); await pause(900);
        await tap(bell); await pause(700);
        return p.locator('[data-notify-row]');
      };
      const name = async () => (await bell.getAttribute('aria-label'))?.split(' · ')[0];
      const shot = async (n) => {
        const r = await p.locator('[data-notify-menu]').boundingBox();
        const x = Math.max(0, r.x - 120);
        await p.screenshot({ path: `${out}/${tag}-${n}.png`, clip: { x, y: 0, width: viewport.width - x, height: r.y + r.height + 24 } });
      };
      const shown = (sel) => p.locator(sel).evaluateAll(es => es.filter(e => getComputedStyle(e).display !== 'none' && e.getBoundingClientRect().height > 0).length);
      /** the rule sits between the cards and the row */
      const between = () => p.evaluate(() => {
        const list = document.querySelector('[data-notice-list]')?.getBoundingClientRect(), rule = document.querySelector('[data-notify-rule]')?.getBoundingClientRect(), row = document.querySelector('[data-notify-row]').getBoundingClientRect();
        return !!list && !!rule && list.bottom <= rule.top && rule.bottom <= row.top;
      });

      // the laptop, on (the preview's own card above the row)
      let row = await open('&notify=desktop');
      const sw = row.locator('input[type="checkbox"]');
      check('the laptop: the switch, on, no line under it; the bell says on', (await sw.count()) === 1 && (await sw.isChecked()) && (await row.locator('p').count()) === 0 && (await name()) === 'Notifications: on', await row.innerText());
      check('a rule between the notice cards and the row', (await shown('[data-notify-rule]')) === 1 && await between());
      const release = (await p.locator('[data-notify-foot] [data-release]').innerText().catch(() => '')).trim();
      check(`the release foot ("v0.3.0", no hash) under the row, a rule above it (${release})`, (await shown('[data-notify-foot]')) === 1 && release === 'v0.3.0' && (await p.locator('[data-notify-foot] [data-harness]').count()) === 0
        && await p.evaluate(() => { const f = document.querySelector('[data-notify-foot]'); return getComputedStyle(f).borderTopWidth === '1px' && document.querySelector('[data-notify-row]').getBoundingClientRect().bottom <= f.getBoundingClientRect().top; }));
      await shot('laptop-on');
      // off: the switch, the bell struck out
      await row.locator('label[for]').last().click(); await pause(400);
      check(`a tap turns it off; the bell says so, struck out (${await name()})`, !(await sw.isChecked()) && (await name()) === 'Notifications: off' && (await bell.locator('svg.lucide-bell-off').count()) === 1);
      await shot('laptop-off');
      // the older doorbell card (and the others ?notices brings), the rule under the stack
      row = await open('&notify=desktop&notices=1');
      if (await p.locator('[data-notice-more]').count()) { await tap(p.locator('[data-notice-more]')); await pause(500); }
      check('with the older doorbell card: the rule under the cards, the switch on', (await p.locator('[data-notice="doorbell"]').count()) === 1 && (await shown('[data-notify-rule]')) === 1 && await between() && (await sw.isChecked()));
      await shot('laptop-notices');
      // no cards: dismiss the preview's own; no rule above the row
      row = await open('&notify=desktop');
      await tap(p.locator('[data-notice="preview"] .notice-x')); await pause(500);
      check('no cards: no rule above the row', (await p.locator('[data-notice]').count()) === 0 && (await p.locator('[data-notify-rule]').count()) === 0);
      await shot('no-cards');
      // the phone's switch (Web Push), unchanged: off, a tap turns it on
      row = await open('');
      check('elsewhere: the Web Push switch as before, off', (await sw.count()) === 1 && !(await sw.isChecked()) && (await name()) === 'Notifications: off');
      await row.locator('label[for]').last().click(); await pause(400);
      check('…a tap turns it on', (await sw.isChecked()) && (await name()) === 'Notifications: on');
      await shot('phone-switch');
      await ctx.close();
    }
  }
} finally { await b.close(); server.close(); }
for (const e of errors) results.push(`FAIL page error: ${e}`);
fs.writeFileSync(`${out}/results.txt`, results.join('\n') + '\n');
console.log(results.join('\n'));
process.exit(results.some(r => r.startsWith('FAIL')) ? 1 : 0);
