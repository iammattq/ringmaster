#!/usr/bin/env node
// T307: Keep adding on the release dialog. On a sample build (dist-sample), at 1440×900 (mouse) and 402×874 (touch),
// dark and light: the release dialog open on v0.4.0 ready (?unreleased=15&release), shot as <w>-<mode>-dialog-<tag>.png,
// the same frame from main's build (tag "before") and this branch's ("after").
//   node e2e/t307-check.mjs <out> <dist-sample> <before|after>
// After only, PASS/FAIL into <out>/results-after.txt: Keep adding sits beside Release (side by side, or stacked cleanly
// at 402: no overlap, both inside the dialog, nothing wider than the screen); pressed, the dialog closes and the Cut
// item leaves Your work; Releases lists v0.4.0 as the next version, planned, with Release; that opens the dialog with
// Release and Keep adding; Keep adding again is harmless; Release from there says Releasing. Exits non-zero on a FAIL.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const [outArg, distArg, tag] = process.argv.slice(2);
if (!outArg || !distArg || !['before', 'after'].includes(tag)) { console.error('usage: t307-check.mjs <out> <dist-sample> <before|after>'); process.exit(2); }
const out = path.resolve(outArg), dist = path.resolve(distArg);
fs.mkdirSync(out, { recursive: true });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png', '.svg': 'image/svg+xml' };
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
  for (const [label, w, h, phone] of [['1440', 1440, 900, false], ['402', 402, 874, true]]) {
    for (const mode of ['dark', 'light']) {
      const name = `${label}-${mode}`;
      const check = (n, ok, info) => results.push(`${ok ? 'PASS' : 'FAIL'} ${name}: ${n}${!ok && info !== undefined ? ' ' + JSON.stringify(info) : ''}`);
      const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, ...(phone ? { isMobile: true, hasTouch: true } : {}) });
      const p = await ctx.newPage(); p.on('pageerror', e => errors.push(`${name}: ${e.message}`));
      const tap = l => (phone ? l.tap() : l.click());
      const dialog = p.getByRole('dialog');
      const go = async q => {
        await p.goto(base + `?${q}&mode=${mode}`, { waitUntil: 'networkidle' });
        // the phone's insets stood in for, as t87-check does (headless Chromium has none)
        if (phone) await p.evaluate(() => { document.body.style.setProperty('--rm-top', '99px'); document.body.style.setProperty('--rm-bottom', '34px'); });
        await p.getByRole('dialog').first().waitFor({ timeout: 20000 }).catch(() => errors.push(`${name}: no dialog after 20 s`));
        // the startup page leaves at its loop's end (up to 4.2 s) and is removed once wiped: shoot after that
        await p.waitForFunction(() => !document.getElementById('rm-startup'), null, { timeout: 15000 }).catch(() => errors.push(`${name}: startup page still up after 15 s`));
        await pause(600);
      };
      await go('unreleased=15&release');
      // the frame: the dialog's end, where its actions are
      await dialog.locator('[data-dialog-scroll]').first().evaluate(e => { e.scrollTop = e.scrollHeight; }).catch(() => {});
      await pause(300);
      await p.screenshot({ path: `${out}/${name}-dialog-${tag}.png` });
      if (tag === 'before') { await ctx.close(); continue; }

      const release = dialog.getByRole('button', { name: 'Release v0.4.0' }), keep = dialog.getByRole('button', { name: 'Keep adding' });
      check('the dialog shows Release v0.4.0 and Keep adding', await release.isVisible() && await keep.isVisible());
      const fit = await dialog.evaluate(d => {
        const r = e => e.getBoundingClientRect();
        const rel = [...d.querySelectorAll('button')].find(x => x.textContent.trim() === 'Release v0.4.0'), keep = d.querySelector('[data-keep-adding]');
        const a = r(rel), k = r(keep), box = r(d.querySelector('[data-dialog-actions]'));
        const overlap = !(a.right <= k.left || k.right <= a.left || a.bottom <= k.top || k.bottom <= a.top);
        return { side: Math.abs(a.top - k.top) < 2 && k.left > a.right, stacked: k.top >= a.bottom, overlap,
          inside: [a, k].every(x => x.left >= box.left - 1 && x.right <= box.right + 1), wide: document.documentElement.scrollWidth > innerWidth };
      });
      check(`the two buttons sit ${fit.side ? 'side by side' : 'stacked'}, apart, inside the dialog; nothing wider than the screen`, (fit.side || fit.stacked) && !fit.overlap && fit.inside && !fit.wide, fit);
      if (!phone) check('at 1440 they sit side by side', fit.side, fit);
      await tap(keep); await pause(1000);
      check('Keep adding closes the dialog', (await dialog.count()) === 0 || !(await dialog.first().isVisible().catch(() => false)));
      const s = p.getByRole('button', { name: /^Show all/ }).first();
      if (await s.isVisible().catch(() => false)) { await tap(s); await pause(700); }
      check('…and the Cut item has left Your work', (await p.locator('[data-stack-card="R-cut-v0.4.0"]').count()) === 0);
      if (phone) { await tap(p.locator('header').getByRole('button', { name: 'Menu' })); await pause(800); await tap(p.locator('[data-menu-row="releases"]')); }
      else await p.getByRole('tab', { name: /^Releases/ }).click();
      await pause(900);
      const head = await p.locator('[data-version="v0.4.0"]').innerText().catch(() => '');
      check('Releases lists v0.4.0 first, planned, with its Release', /planned/.test(head) && await p.locator('[data-version="v0.4.0"] [data-release-open]').isVisible()
        && (await p.locator('[data-version]').first().getAttribute('data-version')) === 'v0.4.0', head);
      await p.screenshot({ path: `${out}/${name}-releases-held.png` });
      await tap(p.locator('[data-release-open]')); await pause(1200);
      check('…it opens the dialog with Release and Keep adding', await release.isVisible() && await keep.isVisible());
      await tap(keep); await pause(1000);
      check('Keep adding again is harmless: the dialog closes, v0.4.0 still planned with Release', !(await dialog.first().isVisible().catch(() => false))
        && /planned/.test(await p.locator('[data-version="v0.4.0"]').innerText()) && await p.locator('[data-release-open]').isVisible());
      await tap(p.locator('[data-release-open]')); await pause(1200);
      await tap(release); await pause(400);
      await tap(dialog.getByRole('button', { name: 'Release', exact: true })); await pause(900);
      check('Release from there works as before: "Releasing v0.4.0…"', /Releasing v0\.4\.0…/.test(await dialog.locator('[data-release-actions]').innerText().catch(() => '')));
      check('no Keep adding while releasing', (await keep.count()) === 0);
      await ctx.close();
    }
  }
} catch (e) {
  results.push(`FAIL ${e.message.split('\n')[0]}`);
} finally {
  await b.close();
  server.close();
}
for (const e of errors) results.push(`FAIL page error ${e}`);
if (tag === 'after') fs.writeFileSync(`${out}/results-after.txt`, results.join('\n') + '\n');
console.log(results.join('\n'));
console.log(`t307-check (${tag}): ${results.filter(r => r.startsWith('PASS')).length} passed, ${results.filter(r => r.startsWith('FAIL')).length} failed`);
process.exit(results.some(r => r.startsWith('FAIL')) ? 1 : 0);
