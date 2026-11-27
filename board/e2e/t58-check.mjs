#!/usr/bin/env node
// T58: the In progress head reads "N / X" (X = the worker pool). On the PC, through t58.sh:
//   node e2e/t58-check.mjs <out> <after dist> <main dist>
// Desktop 1440 head and phone 402 In progress pill (T109), dark and light, beside main's; the accessible name; Workers changed in the
// sample's in-memory board updates X; the other columns' heads still show just their count.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const out = path.resolve(process.argv[2] ?? 't58-out');
const after = path.resolve(process.argv[3] ?? 'dist-sample'), main = process.argv[4] && path.resolve(process.argv[4]);
fs.mkdirSync(out, { recursive: true });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png' };
const serve = async dist => {
  const server = http.createServer((req, res) => {
    const f = path.join(dist, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/$/, '/index.html'));
    if (!f.startsWith(dist) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
  }).listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  return { server, base: `http://127.0.0.1:${server.address().port}/` };
};
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const results = [];
const check = (name, ok, extra = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`); };
const b = await chromium.launch({ executablePath: exe, headless: true });
const A = await serve(after), M = main ? await serve(main) : null;

const open = async (base, w, h, mode, phone) => {
  const ctx = await b.newContext({ viewport: { width: w, height: h }, hasTouch: phone, isMobile: phone, deviceScaleFactor: 2 });
  const p = await ctx.newPage();
  await p.goto(base + '?mode=' + mode, { waitUntil: 'networkidle' });
  return p;
};
const headText = (p, phone) => p.evaluate(phone => {
  const el = phone ? document.querySelector('[data-pill="In progress"]') : document.querySelector('section[aria-label="In progress"] .col-head');
  const count = el.querySelector('.count');
  return { text: el.textContent.replace(/\s+/g, ' ').trim(), visible: count.querySelector('[aria-hidden]')?.textContent, name: count.querySelector('.sr-only')?.textContent, ofColour: getComputedStyle(count.querySelector('.of') ?? count).color, countColour: getComputedStyle(count).color };
}, phone);
const shoot = (p, phone, file) => (phone ? p.locator('[data-pills]') : p.locator('section[aria-label="In progress"] .col-head')).screenshot({ path: path.join(out, file) });

for (const mode of ['dark', 'light']) {
  for (const [w, h, phone] of [[1440, 900, false], [402, 874, true]]) {
    const tag = `${phone ? 'phone402' : 'desktop1440'}-${mode}`;
    const p = await open(A.base, w, h, mode, phone);
    const t = await headText(p, phone);
    const [wn, wx] = (t.visible ?? '').split(' / ');
    // (the In progress tab's tooltip, D354, went with T109: the pill is an icon and a count, named in full; t109-check)
    if (phone) check(`${tag}: the phone pill reads N / X only; the name keeps the PM`, /^\d+ \/ \d+$/.test(t.visible ?? '') && /plus the PM$/.test(t.name ?? ''), `${t.visible} | ${t.name}`);
    check(`${tag}: sample at or under the pool${phone ? '' : ', PM added'}`, Number(wn) <= parseInt(wx) && (phone || /\+ PM$/.test(t.visible ?? '')), t.visible);
    check(`${tag}: head reads "N / X"${phone ? '' : ' + PM'}`, /^\d+ \/ \d+( \+ PM)?$/.test(t.visible ?? ''), t.text);
    check(`${tag}: accessible name`, /^\d+ workers working, pool of \d+(, plus the PM)?$/.test(t.name ?? ''), t.name);
    check(`${tag}: "/ X" colour is muted (the count's own)`, t.ofColour === t.countColour || phone, `${t.ofColour} vs ${t.countColour}`);
    if (phone) { const f = await p.$eval('nav[aria-label="Columns"]', n => [n.scrollWidth, n.clientWidth]); check(`${tag}: the row fits at 402, no scroll`, f[0] <= f[1] + 1, f.join(' vs ')); }
    if (!phone) {
      const heads = await p.$$eval('section[aria-label="Ideas"] .count, section[aria-label="Queued"] .count', e => e.map(x => x.textContent));
      check(`${tag}: other heads unchanged`, heads.every(x => /^\d+$/.test(x)), heads.join(','));
    }
    await shoot(p, phone, `after-${tag}.png`);
    if (M) {
      const m = await open(M.base, w, h, mode, phone);
      await shoot(m, phone, `main-${tag}.png`);
      await m.context().close();
    }
    if (!phone && mode === 'dark') {
      // Workers changed in the in-memory board: X follows
      const before = (await headText(p, false)).visible;
      await p.getByRole('button', { name: 'Workers' }).first().click();
      const slider = p.getByRole('dialog', { name: 'Workers' }).getByRole('slider');
      await slider.focus();
      await p.keyboard.press('ArrowRight');
      await p.waitForTimeout(400);
      const now = (await headText(p, false)).visible;
      check('desktop: changing Workers updates X', before !== now && parseInt(now.split(' / ')[1]) === parseInt(before.split(' / ')[1]) + 1, `${before} → ${now}`);
    }
    await p.context().close();
  }
}
await b.close(); A.server.close(); M?.server.close();
process.exit(results.every(Boolean) ? 0 : 1);
