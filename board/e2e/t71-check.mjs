#!/usr/bin/env node
// T71's checks, cut down after T75 (D-T75completed moved the bell into the header, so the switcher's menu no longer
// reaches over it and those steps are gone). What remains, at 1440 and 402, dark and light, on the sample preview with
// a third project (?projects=3): the head popovers' wrappers hold no z-index at rest (T71's rule: a closed popover
// never paints over another menu), the Workers popover (desktop) and More (phone) draw above the board, and the open
// switcher's menu is topmost over the stack's head it reaches down over. Shots into <out>/<tag>-*.png; PASS/FAIL per
// check into <out>/results.txt; exits non-zero on a FAIL or a page error. Run by t71-pc.sh on the PC.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const here = path.dirname(new URL(import.meta.url).pathname), dist = path.join(here, '..', 'dist-sample');
const out = path.resolve(process.argv[2] ?? 't71-out');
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

/** In the page: is the topmost element at the centre of `under` (or of the given rect) inside `over`? */
const topmost = (p, over, under) => p.evaluate(([o, u]) => {
  const r = typeof u === 'string' ? document.querySelector(u)?.getBoundingClientRect() : u;
  if (!r) return { ok: false, at: 'nothing to probe' };
  const e = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  return { ok: !!e?.closest(o), at: e ? `${e.tagName.toLowerCase()}.${[...e.classList].join('.')}` : 'none' };
}, [over, under]);
/** In the page: are all of `el`'s inset corners and centre topmost inside it? */
const covers = (p, sel) => p.evaluate(s => {
  const el = document.querySelector(s); if (!el) return false;
  const r = el.getBoundingClientRect(), i = 6;
  return [[r.left + i, r.top + i], [r.right - i, r.top + i], [r.left + i, r.bottom - i], [r.right - i, r.bottom - i], [(r.left + r.right) / 2, (r.top + r.bottom) / 2]]
    .every(([x, y]) => !!document.elementFromPoint(x, y)?.closest(s));
}, sel);

const b = await chromium.launch({ executablePath: exe, headless: true });
try {
  for (const [label, viewport, phone] of [['desktop', { width: 1440, height: 900 }, false], ['phone', { width: 402, height: 874 }, true]]) {
    for (const mode of ['dark', 'light']) {
      const tag = `${label}-${mode}`;
      const check = (n, ok) => results.push(`${ok ? 'PASS' : 'FAIL'} ${tag}: ${n}`);
      const ctx = await b.newContext({ viewport, ...(phone ? { deviceScaleFactor: 3, isMobile: true, hasTouch: true } : { deviceScaleFactor: 2 }) });
      const p = await ctx.newPage(); p.on('pageerror', e => errors.push(`${tag}: ${e.message}`));
      const tap = async l => { const c = await l.boundingBox(); const x = c.x + c.width / 2, y = c.y + c.height / 2; return phone ? p.touchscreen.tap(x, y) : p.mouse.click(x, y); };
      await p.goto(base + `?mode=${mode}&projects=3`, { waitUntil: 'networkidle' }); await pause(1200);
      check('at rest the head popovers\' wrappers hold no z-index', await p.locator('.rmb .pool').evaluateAll(l => l.length > 0 && l.every(e => getComputedStyle(e).zIndex === 'auto')));
      // the switcher open over the stack's head: its menu is topmost there
      await tap(p.locator('header .switcher-button').first()); await pause(1200);
      const atHead = await topmost(p, '[data-switcher-menu]', await p.evaluate(() => {
        const m = document.querySelector('[data-switcher-menu]').getBoundingClientRect(); return { left: m.left, top: m.bottom - 24, width: m.width, height: 16 };
      }));
      check(`the open switcher's menu is topmost at its foot (${atHead.at})`, atHead.ok && (await p.getByRole('listbox', { name: 'Project' }).getByRole('option').count()) === 3);
      await p.screenshot({ path: `${out}/${tag}-switcher.png`, clip: { x: 0, y: 0, width: viewport.width, height: Math.min(viewport.height, 420) } });
      await p.keyboard.press('Escape'); await pause(700);
      if (phone) {
        // More over the board
        await tap(p.getByRole('button', { name: 'More' })); await pause(500);
        const more = await topmost(p, '[data-pool-inline]', '[data-pool-inline]');
        check(`More's menu draws above the board (${more.at})`, more.ok);
        await tap(p.getByRole('button', { name: 'More' })); await pause(400);
      } else {
        // the Workers popover over the board
        await tap(p.locator('button[aria-label="Workers"]')); await pause(900);
        check('the Workers popover is topmost over the board (corners and centre)', (await p.getByRole('dialog', { name: 'Workers' }).count()) === 1 && await covers(p, '[data-pool-menu]'));
        await p.screenshot({ path: `${out}/${tag}-workers.png`, fullPage: false });
        await p.keyboard.press('Escape'); await pause(700);
      }
      await ctx.close();
    }
  }
} finally { await b.close(); server.close(); }
for (const e of errors) results.push(`FAIL page error: ${e}`);
fs.writeFileSync(`${out}/results.txt`, results.join('\n') + '\n');
console.log(results.join('\n'));
process.exit(results.some(r => r.startsWith('FAIL')) ? 1 : 0);
