#!/usr/bin/env node
// T151: the phone's menu on the sample build at 402 x 874, dark and light (touch): the open drawer, captured. Checks,
// PASS or FAIL each: it asks for levain's canvas surface and paints --color-surface-canvas; it runs the viewport's full
// height (top 0, bottom at the viewport's foot; its overlay at least 100lvh tall, its contents' box at most 100dvh); a
// 1 px divider in --color-border-subtle between the logo row and Releases, across the content width; Version's label
// and value in the small type (type-caption: the size of a card's meta), the value muted; every row 44 px or taller.
// Headless Chromium has no browser toolbar, so lvh = dvh here: the full height is checked by the panel's box and by the
// overlay's and contents' CSS resolving to lvh and dvh (probes of 100lvh / 100dvh), not by a toolbar sliding away.
// The page's errors fail it. Run by t151-pc.sh: node e2e/t151-capture.mjs <dist> <out>
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const [dist, outArg] = process.argv.slice(2);
if (!dist || !outArg) { console.error('usage: t151-capture.mjs <dist> <out>'); process.exit(2); }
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
    await p.goto(base + `?mode=${mode}`, { waitUntil: 'networkidle' }); await pause(1800);
    await tap(p.locator('header').getByRole('button', { name: 'Menu' })); await pause(700);
    const drawer = p.getByRole('dialog', { name: 'Menu' });
    check('the icon opens the drawer', await drawer.isVisible());
    await p.screenshot({ path: `${out}/${tag}-drawer.png` });

    const m = await drawer.evaluate(d => {
      const px = v => { const e = document.createElement('div'); e.style.cssText = `position:fixed;height:${v};visibility:hidden`; document.body.append(e); const h = e.getBoundingClientRect().height; e.remove(); return h; };
      const token = n => { const e = document.createElement('div'); e.style.cssText = `position:fixed;visibility:hidden;color:var(${n})`; document.body.append(e); const c = getComputedStyle(e).color; e.remove(); return c; };
      const meta = document.querySelector('.type-caption');
      const r = d.getBoundingClientRect(), overlay = d.closest('[data-drawer-overlay]'), body = d.querySelector('[data-drawer-body]');
      const kids = [...(body ?? d).children];
      const at = s => kids.findIndex(k => k.matches(s));
      const div = kids.find(k => k.matches('[data-menu-divider]'));
      const dr = div?.getBoundingClientRect(), br = (body ?? d).getBoundingClientRect(), bs = getComputedStyle(body ?? d);
      const ver = d.querySelector('[data-menu-row="version"]');
      const [label, value] = ver ? [...ver.children] : [];
      return {
        surface: d.dataset.surface, bg: getComputedStyle(d).backgroundColor, canvas: token('--color-surface-canvas'),
        top: r.top, bottom: r.bottom, vh: innerHeight, lvh: px('100lvh'), dvh: px('100dvh'),
        overlayMin: overlay ? parseFloat(getComputedStyle(overlay).minHeight) : 0,
        bodyMax: body ? parseFloat(getComputedStyle(body).maxHeight) : 0,
        order: [at('[data-menu-row="logo"]'), at('[data-menu-divider]'), at('[data-menu-row="releases"]')],
        divider: div && { h: dr.height, w: dr.width, bg: getComputedStyle(div).backgroundColor, subtle: token('--color-border-subtle'),
          content: br.width - parseFloat(bs.paddingLeft) - parseFloat(bs.paddingRight) },
        small: meta && getComputedStyle(meta).fontSize,
        version: label && { label: getComputedStyle(label).fontSize, value: getComputedStyle(value).fontSize, color: getComputedStyle(value).color, muted: token('--color-text-muted'), h: ver.getBoundingClientRect().height },
        rows: [...d.querySelectorAll('[data-menu-row]')].map(e => Math.round(e.getBoundingClientRect().height)),
      };
    });
    check(`it asks for the canvas surface and paints it (${m.surface}, ${m.bg} vs ${m.canvas})`, m.surface === 'canvas' && m.bg === m.canvas);
    check(`it runs the viewport's full height (top ${m.top}, bottom ${m.bottom} of ${m.vh})`, Math.abs(m.top) < 0.5 && Math.abs(m.bottom - m.vh) < 0.5);
    check(`its overlay is at least 100lvh (${m.overlayMin} vs ${m.lvh}), its contents at most 100dvh (${m.bodyMax} vs ${m.dvh})`, Math.abs(m.overlayMin - m.lvh) < 0.5 && Math.abs(m.bodyMax - m.dvh) < 0.5);
    check(`a divider sits between the logo row and Releases (${m.order.join(', ')})`, m.order[1] === m.order[0] + 1 && m.order[2] === m.order[1] + 1);
    check(`the divider is 1 px of border-subtle across the content width (${m.divider && `${m.divider.h} x ${m.divider.w} of ${m.divider.content}, ${m.divider.bg}`})`,
      !!m.divider && Math.abs(m.divider.h - 1) < 0.01 && Math.abs(m.divider.w - m.divider.content) < 0.5 && m.divider.bg === m.divider.subtle);
    check(`Version's label and value are the small type, the size of card meta (${m.version?.label}, ${m.version?.value} vs ${m.small})`, !!m.version && m.version.label === m.small && m.version.value === m.small);
    check(`Version's value is muted (${m.version?.color})`, !!m.version && m.version.color === m.version.muted);
    check(`each row is 44 px or taller (${m.rows.join(', ')})`, m.rows.length === 4 && m.rows.every(h => h >= 44));
    await ctx.close();
  }
} finally { await b.close(); server.close(); }
for (const e of errors) results.push(`FAIL page error: ${e}`);
console.log(results.join('\n'));
process.exit(results.some(r => r.startsWith('FAIL')) ? 1 : 0);
