#!/usr/bin/env node
// T90: the Completed tab reads Releases. On the sample preview, at 1440 and 402, dark and light: the tab (desktop) or the
// More menu entry (phone) reads "Releases" and not "Completed", keeps its count and version pill, its accessible name
// starts "Releases, ", and opening it shows the page. Header shots into <out>; PASS/FAIL per check. Run by t90-pc.sh.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const here = path.dirname(new URL(import.meta.url).pathname), dist = path.join(here, '..', 'dist-sample');
const out = path.resolve(process.argv[2] ?? 't90-out');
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
      const press = l => (phone ? l.tap() : l.click());
      await p.goto(base + `?mode=${mode}`, { waitUntil: 'networkidle' }); await pause(900);
      const header = await p.locator('header').first().innerText();
      check('the header never says "Completed"', !/Completed/.test(header), header);
      if (phone) {
        await press(p.getByRole('button', { name: 'More' })); await pause(600);
        const entry = p.getByRole('button', { name: /^Releases/ }).first();
        check('the More menu has a Releases entry', (await entry.count()) === 1);
        check('…no Completed entry', (await p.getByRole('button', { name: /^Completed/ }).count()) === 0);
        check('…its count and pill are there', (await entry.locator('[data-next-release]').count()) === 1);
        await p.screenshot({ path: `${out}/${tag}-menu.png` });
        await press(entry); await pause(700);
      } else {
        const tab = p.getByRole('tab', { name: /^Releases/ }).first();
        check('the tab reads Releases', (await tab.count()) === 1);
        check('…no Completed tab', (await p.getByRole('tab', { name: /^Completed/ }).count()) === 0);
        check('…its count and pill are there', (await tab.locator('[data-next-release]').count()) === 1);
        const name = await tab.getAttribute('aria-label');
        check('…its accessible name starts "Releases, "', /^Releases, /.test(name ?? ''), name);
        await p.screenshot({ path: `${out}/${tag}-header.png`, clip: { x: 0, y: 0, width: viewport.width, height: 60 } });
        await press(tab); await pause(700);
      }
      check('the page opens (its stats or releases show)', (await p.locator('main').first().innerText()).length > 20);
      await p.screenshot({ path: `${out}/${tag}-releases.png` });
      if (phone) await p.screenshot({ path: `${out}/${tag}-header.png`, clip: { x: 0, y: 0, width: viewport.width, height: 70 } });
      await ctx.close();
    }
  }
} finally { await b.close(); server.close(); }
for (const e of errors) results.push(`FAIL page error: ${e}`);
console.log(results.join('\n'));
process.exit(results.some(r => r.startsWith('FAIL')) ? 1 : 0);
