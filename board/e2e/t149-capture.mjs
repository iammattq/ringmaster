#!/usr/bin/env node
// T149: the phone's menu, levain's Drawer, on the sample build at 402 px, dark and light (touch). Captures: the header
// after the logo's slide (menu | picker, no …), the open drawer, and the board after tapping Releases (the drawer
// closed, on the Releases tab). Checks, PASS or FAIL each: no … (More) on the phone; the icon opens a dialog named Menu
// holding exactly the logo, Releases, Theme and Version rows, in that order, each at least 44 px tall, the version a
// v-tag; Escape, a scrim tap and a swipe left each close it, focus back on the icon; Releases closes it on the Releases
// tab. The page's errors fail it.
// Run by t149-pc.sh: node e2e/t149-capture.mjs <dist> <out>
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const [dist, outArg] = process.argv.slice(2);
if (!dist || !outArg) { console.error('usage: t149-capture.mjs <dist> <out>'); process.exit(2); }
const out = path.resolve(outArg);
fs.mkdirSync(out, { recursive: true });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png', '.svg': 'image/svg+xml' };
const root = path.resolve(dist);
const server = http.createServer((req, res) => {
  const f = path.join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/$/, '/index.html'));
  if (!f.startsWith(root) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
}).listen(0, '127.0.0.1');
await new Promise(r => server.once('listening', r));
const base = `http://127.0.0.1:${server.address().port}/`;
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const pause = ms => new Promise(r => setTimeout(r, ms));
const results = [], errors = [];
const b = await chromium.launch({ executablePath: exe, headless: true });

try {
  for (const mode of ['dark', 'light']) {
    const tag = `phone402-${mode}`;
    const check = (n, ok) => results.push(`${ok ? 'PASS' : 'FAIL'} ${tag}: ${n}`);
    const ctx = await b.newContext({ viewport: { width: 402, height: 874 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
    const p = await ctx.newPage(); p.on('pageerror', e => errors.push(`${tag}: ${e.message}`));
    const tap = async l => { const r = await l.boundingBox(); await p.touchscreen.tap(r.x + r.width / 2, r.y + r.height / 2); };
    const drawer = p.getByRole('dialog', { name: 'Menu' });
    const icon = p.locator('header').getByRole('button', { name: 'Menu' });
    const open = async () => { await tap(icon); await pause(700); return drawer.isVisible(); };
    const iconFocused = () => icon.evaluate(e => e === document.activeElement);
    const load = async () => { await p.goto(base + `?mode=${mode}`, { waitUntil: 'networkidle' }); await pause(1800); };

    await load();
    check('no … (More) on the phone', (await p.getByRole('button', { name: 'More' }).count()) === 0);
    check('the header reads the menu icon, then the picker', await p.evaluate(() => {
      const m = document.querySelector('header button[aria-label="Menu"]'), brand = document.querySelector('[data-phone-brand="menu"]');
      return !!m && !!brand && brand.textContent.trim().length > 0 && !brand.querySelector('.logo');
    }));
    await p.locator('header').first().screenshot({ path: `${out}/${tag}-header.png` });
    await p.screenshot({ path: `${out}/${tag}-board.png` });

    check('the icon opens the drawer, aria-expanded on the icon', await open() && (await icon.getAttribute('aria-expanded')) === 'true');
    const rows = await drawer.evaluate(d => [...d.querySelectorAll('[data-menu-row]')].map(r => ({ row: r.dataset.menuRow, h: r.getBoundingClientRect().height, text: r.textContent.trim() })));
    check(`it holds exactly logo, Releases, Theme, Version (${rows.map(r => r.row).join(', ')})`, rows.map(r => r.row).join() === 'logo,releases,theme,version');
    check(`each row is 44 px or taller (${rows.map(r => Math.round(r.h)).join(', ')})`, rows.every(r => r.h >= 44 - 0.5));
    const version = rows.find(r => r.row === 'version')?.text ?? '';
    check(`the version is a release tag or "No release yet" (${version})`, /^Version(v\d+\.\d+\.\d+|No release yet)$/.test(version));
    check('the logo row has the logo and the word', await drawer.locator('[data-menu-row="logo"] .logo').count() === 1 && rows[0]?.text === 'Ringmaster');
    check('it slides from the left edge', await drawer.evaluate(d => Math.round(d.getBoundingClientRect().left) === 0));
    await p.screenshot({ path: `${out}/${tag}-drawer.png` });

    // the theme toggle inside it changes the mode
    const dark0 = await p.evaluate(() => document.documentElement.classList.contains('dark'));
    await tap(drawer.getByRole('button', { name: /^(Light|Dark) mode$/ })); await pause(500);
    const dark1 = await p.evaluate(() => document.documentElement.classList.contains('dark'));
    check('Theme\'s toggle flips the mode', dark0 !== dark1);
    await tap(drawer.getByRole('button', { name: /^(Light|Dark) mode$/ })); await pause(500);

    await p.keyboard.press('Escape'); await pause(700);
    check('Escape closes it; focus back on the icon', !(await drawer.isVisible()) && await iconFocused());

    await open();
    await p.touchscreen.tap(380, 500); await pause(700);
    check('a scrim tap closes it; focus back on the icon', !(await drawer.isVisible()) && await iconFocused());

    await open();
    { const r = await drawer.boundingBox(); const y = r.y + r.height * 0.75, x0 = r.x + r.width * 0.8;
      await p.mouse.move(x0, y); await p.mouse.down();
      for (let i = 1; i <= 10; i++) { await p.mouse.move(x0 - i * 25, y); await pause(16); }
      await p.mouse.up(); await pause(800); }
    check('a swipe left closes it', !(await drawer.isVisible()));

    await open();
    await tap(drawer.locator('[data-menu-row="releases"]')); await pause(900);
    check('Releases closes it and shows the Releases tab; focus back on the icon', !(await drawer.isVisible())
      && (await p.getByRole('button', { name: '← Work board' }).count()) === 1 && await iconFocused());
    await p.screenshot({ path: `${out}/${tag}-after-releases.png` });
    await ctx.close();
  }
} finally { await b.close(); server.close(); }
for (const e of errors) results.push(`FAIL page error: ${e}`);
console.log(results.join('\n'));
process.exit(results.some(r => r.startsWith('FAIL')) ? 1 : 0);
