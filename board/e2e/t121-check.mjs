#!/usr/bin/env node
// T121's check: the board's held-slots row. On the sample preview with ?slots (eng3's suite on the PC 40 minutes,
// eng2's bench on the laptop 2h10), at 1440×900 (mouse) and 390×844 (touch), dark and light:
//   the PM's card's dialog has "Held slots" with both jobs (member, label, kind, machine, age);
//   eng3's has "Held slot" with its own job only; eng1's has no such row.
// Shots into <out>/<width>-<mode>-<who>.png; PASS/FAIL into <out>/results.txt.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const here = path.dirname(new URL(import.meta.url).pathname), dist = path.join(here, '..', 'dist-sample');
const out = path.resolve(process.argv[2] ?? 't121-out');
fs.mkdirSync(out, { recursive: true });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png' };
const server = http.createServer((req, res) => {
  const f = path.join(dist, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/$/, '/index.html'));
  if (!f.startsWith(dist) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
}).listen(0, '127.0.0.1');
await new Promise(r => server.once('listening', r));
const base = `http://127.0.0.1:${server.address().port}/`;
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const results = [], errors = [], pause = ms => new Promise(r => setTimeout(r, ms));

const b = await chromium.launch({ executablePath: exe, headless: true });
try {
  for (const [label, w, h, phone] of [['1440', 1440, 900, false], ['390', 390, 844, true]]) {
    for (const mode of ['dark', 'light']) {
      const tag = `${label}-${mode}`;
      const check = (n, ok, info) => results.push(`${ok ? 'PASS' : 'FAIL'} ${tag}: ${n}${!ok && info !== undefined ? ' ' + JSON.stringify(info) : ''}`);
      const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, ...(phone ? { isMobile: true, hasTouch: true } : {}) });
      const p = await ctx.newPage(); p.on('pageerror', e => errors.push(`${tag}: ${e.message}`));
      const tap = l => (phone ? l.tap() : l.click());
      const dialog = p.getByRole('dialog');
      const open = async who => {
        await p.goto(base + `?slots&mode=${mode}`, { waitUntil: 'networkidle' }); await pause(1400);
        if (phone) { const t = p.getByRole('tab', { name: /In progress/ }).first(); if (await t.isVisible().catch(() => false)) { await tap(t); await pause(700); } }
        const card = p.locator(`[role="button"][aria-label^="${who}:"], [role="button"][aria-label^="${who} "]`).first();
        if (!(await card.count())) return false;
        await card.scrollIntoViewIfNeeded(); await (phone ? card.tap({ position: { x: 40, y: 24 } }) : card.click({ position: { x: 40, y: 24 } })); await pause(1200);
        return dialog.isVisible();
      };
      const row = async name => {
        const t = dialog.locator('dt', { hasText: new RegExp(`^${name}$`) });
        return (await t.count()) ? (await t.first().locator('xpath=following-sibling::dd[1]').innerText()) : null;
      };

      check("the PM's card opens", await open('PM'));
      const all = await row('Held slots');
      check("the PM's dialog: Held slots lists eng3's PC suite and eng2's laptop bench, each with its age", !!all && /eng3: t52-suite \(suite, PC\)/.test(all) && /eng2: perf-bench \(bench, laptop\)/.test(all) && /40|min/.test(all) && /2|h/.test(all), all);
      const dd = dialog.locator('dt', { hasText: /^Held slots$/ });
      if (await dd.count()) await dd.first().scrollIntoViewIfNeeded();
      await dialog.first().screenshot({ path: `${out}/${tag}-PM.png` });

      check("eng3's card opens", await open('eng3'));
      const own = await row('Held slot');
      check("eng3's dialog: Held slot has its own suite only, no member name", !!own && /^t52-suite \(suite, PC\)/.test(own) && !/perf-bench/.test(own), own);
      await dialog.first().screenshot({ path: `${out}/${tag}-eng3.png` });

      const one = await open('eng1');
      check("eng1's card opens", one);
      check("eng1's dialog has no held-slot row", one && (await row('Held slot')) === null && (await row('Held slots')) === null);
      await ctx.close();
    }
  }
} finally {
  await b.close(); server.close();
}
for (const e of errors) results.push(`FAIL page error ${e}`);
fs.writeFileSync(`${out}/results.txt`, results.join('\n') + '\n');
const failed = results.filter(r => r.startsWith('FAIL'));
console.log(results.join('\n'));
console.log(`t121-check: ${results.length - failed.length} passed, ${failed.length} failed`);
process.exit(failed.length ? 1 : 0);
