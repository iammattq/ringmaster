#!/usr/bin/env node
// T59's sample checks: the notifications bell (in the header beside the theme since T75, D-T75completed) and its popover, at 1440 and 402, dark and light, on
// the sample preview (the sample build, served as static files): the bell's name, the switch and its flip, the laptop's
// switch (?notify=desktop, T108) and the iPhone tab's Home Screen text (?notify=install). Shots into <out>, the
// desktop's popover also at 2x with the header around it (<tag>-popover-2x.png); PASS/FAIL per check; exits non-zero on a FAIL or a page error. Logic and looks only: the designer's phone is the real test.
// Run by t59-pc.sh on the PC.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const here = path.dirname(new URL(import.meta.url).pathname), dist = path.join(here, '..', 'dist-sample');
const out = path.resolve(process.argv[2] ?? 't59-out');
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
      const check = (n, ok) => results.push(`${ok ? 'PASS' : 'FAIL'} ${tag}: ${n}`);
      // the desktop at 2x, so its close-ups read large (the phone at its own 3x)
      const ctx = await b.newContext({ viewport, ...(phone ? { deviceScaleFactor: 3, isMobile: true, hasTouch: true } : { deviceScaleFactor: 2 }) });
      const p = await ctx.newPage(); p.on('pageerror', e => errors.push(`${tag}: ${e.message}`));
      const bell = p.locator('header [data-notify] > button');
      /** Loads the board and opens the bell's popover; returns the row's locator. */
      const open = async (q) => {
        await p.goto(base + `?mode=${mode}${q}`, { waitUntil: 'networkidle' }); await pause(900);
        if (phone) await bell.tap(); else await bell.click();
        await pause(700);
        return p.locator('[data-notify-row]');
      };
      // its name, without the notices' count (the sample always has the preview's card, T75)
      const name = async () => (await bell.getAttribute('aria-label'))?.split(' · ')[0];
      const shot = async (name) => {
        // the bell's corner of the header, down to the popover's foot
        const r = await p.locator('[data-notify-menu]').boundingBox();
        const x = Math.max(0, r.x - 120);
        await p.screenshot({ path: `${out}/${tag}-${name}.png`, clip: { x, y: 0, width: viewport.width - x, height: r.y + r.height + 24 } });
      };
      await p.goto(base + `?mode=${mode}`, { waitUntil: 'networkidle' }); await pause(900);
      // in the header's row, at its right: just before the theme toggle on the desktop, before More on the phone
      check('one bell, in the header beside the theme (More on the phone)', (await p.locator('[data-notify]').count()) === 1 && await bell.evaluate((e, phone) => {
        const next = document.querySelector(phone ? 'header button[aria-label="More"]' : 'header button[title="Light or dark"]').getBoundingClientRect(), b = e.getBoundingClientRect();
        return next.left >= b.right - 1 && next.left - b.right < 32 && Math.abs((b.top + b.bottom) / 2 - (next.top + next.bottom) / 2) < 6;
      }, phone));
      check(`its name says off (${await name()})`, (await name()) === 'Notifications: off');
      // the Workers popover and the More menu no longer carry it
      if (phone) { await p.getByRole('button', { name: 'More' }).tap(); await pause(500); check('the More menu has no Notifications row', (await p.locator('[data-pool-inline]').count()) === 1 && (await p.locator('[data-notify-row]').count()) === 0); await p.getByRole('button', { name: 'More' }).tap(); await pause(400); }
      else { await p.locator('button[aria-label="Workers"]').click(); await pause(700); check('the Workers popover has no Notifications row', (await p.getByRole('dialog', { name: 'Workers' }).count()) === 1 && (await p.locator('[data-notify-row]').count()) === 0); await p.keyboard.press('Escape'); await pause(500); }
      let row = await open('');
      const sw = row.locator('input[type="checkbox"]');
      check('the bell opens a Notifications popover with the switch, off', (await p.getByRole('dialog', { name: 'Notifications' }).count()) === 1 && (await sw.count()) === 1 && !(await sw.isChecked()));
      check('the popover sits under the bell, inside the window', await p.evaluate(() => { const m = document.querySelector('[data-notify-menu]').getBoundingClientRect(), b = document.querySelector('[data-notify] button').getBoundingClientRect(); return m.top >= b.bottom - 1 && m.left >= 0 && m.right <= innerWidth; }));
      check('nothing on the board paints over it', await sw.evaluate(e => { const r = e.closest('[data-notify-row]').getBoundingClientRect(); return !!document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest('[data-notify-menu]'); }));
      await shot('off');
      // the desktop's popover close up, with the board's header and the Your work head around it
      const wide = async (name) => {
        if (phone) return;
        const r = await p.locator('[data-notify-menu]').boundingBox();
        await p.screenshot({ path: `${out}/${tag}-${name}-2x.png`, clip: { x: 0, y: 0, width: Math.min(viewport.width, Math.max(900, r.x + r.width + 240)), height: r.y + r.height + 64 } });
      };
      await wide('popover');
      await row.locator('label[for]').last().click();
      await pause(400);
      check(`a tap turns it on; the bell says so (${await name()})`, (await sw.isChecked()) && (await name()) === 'Notifications: on');
      await shot('on');
      await wide('popover-on');
      await p.keyboard.press('Escape'); await pause(500);
      check('Escape closes it, focus back on the bell', (await p.getByRole('dialog', { name: 'Notifications' }).count()) === 0 && await bell.evaluate(e => e === document.activeElement));
      row = await open('&notify=desktop');
      // T108: the laptop's row is the switch for its desktop notifications, on by default
      check('on the laptop with notify-send: the switch, on, no line under it, the bell on', (await row.locator('input').count()) === 1 && (await row.locator('input').isChecked()) && (await row.locator('p').count()) === 0 && (await name()) === 'Notifications: on');
      await shot('laptop');
      row = await open('&notify=install');
      check('an iPhone tab: add the board to the Home Screen, the bell off', (await row.locator('input').count()) === 0 && (await row.innerText()).includes('Add the board to your Home Screen to get notifications') && (await name()) === 'Notifications: off');
      await shot('install');
      await ctx.close();
    }
  }
} finally { await b.close(); server.close(); }
for (const e of errors) results.push(`FAIL page error: ${e}`);
fs.writeFileSync(`${out}/results.txt`, results.join('\n') + '\n');
console.log(results.join('\n'));
process.exit(results.some(r => r.startsWith('FAIL')) ? 1 : 0);
