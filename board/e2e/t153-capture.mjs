#!/usr/bin/env node
// T153: the phone menu's Work board row, on the sample build at 402 x 874, dark and light (touch). Captures, each mode:
// the open drawer (phone402-<mode>-drawer.png) and the work board after tapping Work board from Releases
// (phone402-<mode>-work.png). Checks, PASS or FAIL each: the drawer's children read logo, divider, Work board, Releases,
// Theme, Version; Work board is a full-width, left-aligned body-type button 44 px or taller, as Releases is; from the
// Releases page, Work board closes the drawer and shows the work board (Your work and the column pills, no "← Work board").
// The page's errors fail it. Run by t153-pc.sh: node e2e/t153-capture.mjs <dist> <out>
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const [dist, outArg] = process.argv.slice(2);
if (!dist || !outArg) { console.error('usage: t153-capture.mjs <dist> <out>'); process.exit(2); }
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
    const menuIcon = p.locator('header').getByRole('button', { name: 'Menu' });
    const drawer = p.getByRole('dialog', { name: 'Menu' });
    const back = p.getByRole('button', { name: '← Work board' });
    const yourWork = p.getByRole('region', { name: 'Your work' }).first();
    await p.goto(base + `?mode=${mode}`, { waitUntil: 'networkidle' }); await pause(1800);

    await tap(menuIcon); await pause(700);
    check('the icon opens the drawer', await drawer.isVisible());
    await p.screenshot({ path: `${out}/${tag}-drawer.png` });
    const m = await drawer.evaluate(d => {
      const body = d.querySelector('[data-drawer-body]') ?? d;
      const order = [...body.children].map(k => k.dataset.menuRow ?? (k.hasAttribute('data-menu-divider') ? 'divider' : '?'));
      const work = d.querySelector('[data-menu-row="work"]'), rel = d.querySelector('[data-menu-row="releases"]');
      const box = e => e && { tag: e.tagName, w: Math.round(e.getBoundingClientRect().width), h: Math.round(e.getBoundingClientRect().height),
        x: Math.round(e.getBoundingClientRect().left), align: getComputedStyle(e).textAlign, size: getComputedStyle(e).fontSize, text: e.textContent };
      const bs = getComputedStyle(body), br = body.getBoundingClientRect();
      return { order, work: box(work), rel: box(rel), content: Math.round(br.width - parseFloat(bs.paddingLeft) - parseFloat(bs.paddingRight)) };
    });
    check(`the rows read logo, divider, Work board, Releases, Theme, Version (${m.order.join(', ')})`,
      m.order.join() === 'logo,divider,work,releases,theme,version');
    check(`Work board is a button named "Work board" (${m.work?.tag}, "${m.work?.text}")`, m.work?.tag === 'BUTTON' && m.work.text === 'Work board');
    check(`Work board is 44 px or taller (${m.work?.h})`, !!m.work && m.work.h >= 44);
    check(`Work board is full width and left aligned, as Releases (${m.work?.w} of ${m.content}, ${m.work?.align}; Releases ${m.rel?.w}, ${m.rel?.align})`,
      !!m.work && !!m.rel && Math.abs(m.work.w - m.content) <= 1 && m.work.w === m.rel.w && m.work.x === m.rel.x && m.work.align === 'left' && m.rel.align === 'left');
    check(`Work board is Releases' type (${m.work?.size} vs ${m.rel?.size})`, !!m.work && m.work.size === m.rel?.size);

    // to Releases through the menu, then back through it
    await tap(drawer.locator('[data-menu-row="releases"]')); await pause(700);
    check('Releases closes the drawer and shows the Releases page', !(await drawer.isVisible()) && await back.isVisible());
    await tap(menuIcon); await pause(700);
    await tap(drawer.locator('[data-menu-row="work"]')); await pause(700);
    check('Work board closes the drawer', !(await drawer.isVisible()));
    check('Work board shows the work board (Your work and the column pills; the Releases page gone)',
      await yourWork.isVisible() && await p.getByRole('navigation', { name: 'Columns' }).isVisible() && !(await back.isVisible()));
    check('focus goes back to the menu icon', await menuIcon.evaluate(e => e === document.activeElement));
    await p.screenshot({ path: `${out}/${tag}-work.png` });
    await ctx.close();
  }
} finally { await b.close(); server.close(); }
for (const e of errors) results.push(`FAIL page error: ${e}`);
console.log(results.join('\n'));
process.exit(results.some(r => r.startsWith('FAIL')) ? 1 : 0);
