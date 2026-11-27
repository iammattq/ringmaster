#!/usr/bin/env node
// T79: cards carry a 1px stroke in dark, as in light. On the PC, through t79.sh:
//   node e2e/t79-check.mjs <out> <after dist> <main dist>
//   - dark, 1440 and 402: a column card, a Your work card, the look and the decide tucked under it, the fold row and a
//     started card each draw `inset 0 0 0 1px` in levain's subtle border colour (the colour light uses)
//   - light: the same elements' computed box-shadow is the same on this tree as on main
//   - captures (2x) of Your work with the look + decide pair and a column, dark before (main) / after, light after
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const out = path.resolve(process.argv[2] ?? 't79-out');
const after = path.resolve(process.argv[3] ?? 'dist-sample'), main = path.resolve(process.argv[4] ?? 'dist-sample');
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
const results = [], errors = [], pause = ms => new Promise(r => setTimeout(r, ms));
const b = await chromium.launch({ executablePath: exe, headless: true });
const A = await serve(after), M = await serve(main);

// the surfaces, by selector
const SURFACES = {
  'Your work card': 'section[aria-label="Your work"] .card.compact',
  'tucked decide': '.pair > .pair-under',
  'column card': '.column article.card:not(.started)',
  'started card': '.card.started',
  'fold row': 'button.fold-row',
};
// each surface's box-shadow, and the subtle border colour a probe element resolves from the token
const read = p => p.evaluate(sel => {
  const probe = document.createElement('i'); probe.style.cssText = 'border:1px solid var(--color-border-subtle)'; document.querySelector('.rmb').append(probe);
  const subtle = getComputedStyle(probe).borderTopColor; probe.remove();
  const o = { subtle };
  for (const [k, q] of Object.entries(sel)) { const e = document.querySelector(q); o[k] = e ? getComputedStyle(e).boxShadow : null; }
  return o;
}, SURFACES);

for (const [layout, viewport, phone] of [['1440', { width: 1440, height: 900 }, false], ['402', { width: 402, height: 874 }, true]]) {
  const got = {};
  for (const mode of ['dark', 'light']) for (const [which, srv] of [['after', A], ['main', M]]) {
    const ctx = await b.newContext({ viewport, deviceScaleFactor: 2, ...(phone ? { isMobile: true, hasTouch: true } : {}) });
    const p = await ctx.newPage(); p.on('pageerror', e => errors.push(`${which}: ${e.message}`));
    await p.goto(srv.base + `?mode=${mode}&pair`, { waitUntil: 'networkidle' }); await pause(1400);
    await p.screenshot({ path: `${out}/work-${layout}-${mode}-${which}.png` });
    if (phone) { await p.getByRole('button', { name: /^Queued/ }).tap(); await pause(900); await p.screenshot({ path: `${out}/column-${layout}-${mode}-${which}.png` }); }
    else await p.locator('.column').first().screenshot({ path: `${out}/column-${layout}-${mode}-${which}.png` });
    got[`${mode}-${which}`] = await read(p);
    await ctx.close();
  }
  for (const k of Object.keys(SURFACES)) {
    const d = got['dark-after'][k], sub = got['dark-after'].subtle;
    if (d === null) { results.push(`FAIL ${layout} dark: no ${k} found`); continue; }
    const ok = d.includes(sub) && /0px 0px 0px 1px inset/.test(d);
    results.push(`${ok ? 'PASS' : 'FAIL'} ${layout} dark: ${k} has the 1px subtle stroke (${d}; subtle ${sub})`);
    const l = got['light-after'][k], lm = got['light-main'][k];
    results.push(`${l === lm ? 'PASS' : 'FAIL'} ${layout} light: ${k} unchanged from main (${l})`);
  }
}
await b.close(); A.server.close(); M.server.close();
if (errors.length) results.push('FAIL page errors: ' + [...new Set(errors)].join(' | '));
fs.writeFileSync(`${out}/results.txt`, results.join('\n') + '\n');
console.log(results.join('\n'));
process.exit(results.some(r => r.startsWith('FAIL')) ? 1 : 0);
