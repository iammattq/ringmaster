#!/usr/bin/env node
// T61: the release warning's two actions on the sample preview (dist-sample), at 1440 and 402, dark and light.
//   ?unreleased=12  the dialog has Prep next release and Not now; Prep says it asked (dialog line, Prep disabled) and
//                   the card's line reads "Asked the PM to prep v0.4.0"; Not now still hides it
//   ?unreleased=22  past 20, nothing ready: Prep and Not now (T197: always dismissable)
//   ?unreleased=23  past 20, v0.4.0 ready: no Prep (its Cut item is in Your work), only Not now
// Shots into <out>/<name>-<label>-<mode>.png; PASS/FAIL per check into <out>/results.txt; exits non-zero on a FAIL.
// Run by t61-pc.sh on the PC (browsers never run on the laptop).
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const here = path.dirname(new URL(import.meta.url).pathname), dist = path.join(here, '..', 'dist-sample');
const out = path.resolve(process.argv[2] ?? 't61-out');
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
if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
const pause = ms => new Promise(r => setTimeout(r, ms));
const results = [];
const settled = async p => { await p.evaluate(() => Promise.all(document.getAnimations().filter(a => a.effect?.getComputedTiming().iterations !== Infinity).map(a => a.finished.catch(() => {})))); await pause(150); };
const b = await chromium.launch({ executablePath: exe, headless: true });
try {
  for (const [label, viewport, phone] of [['desktop', { width: 1440, height: 900 }, false], ['phone', { width: 402, height: 874 }, true]]) {
    for (const mode of ['dark', 'light']) {
      const check = (n, ok, got) => results.push(`${ok ? 'PASS' : 'FAIL'} ${label} ${mode}: ${n}${ok || got === undefined ? '' : ' (got ' + JSON.stringify(got).slice(0, 300) + ')'}`);
      const shot = (name) => `${out}/${name}-${label}-${mode}.png`;
      const ctx = await b.newContext({ viewport, ...(phone ? { deviceScaleFactor: 3, isMobile: true, hasTouch: true } : {}) });
      const p = await ctx.newPage();
      const errors = []; p.on('pageerror', e => errors.push(e.message));
      const open = async (q) => { await p.goto(base + `?mode=${mode}&${q}`, { waitUntil: 'networkidle' }); await pause(1300); await settled(p); };
      const tap = async (l) => { const r = await l.boundingBox(); const x = r.x + r.width / 2, y = r.y + r.height / 2; await (phone ? p.touchscreen.tap(x, y) : p.mouse.click(x, y)); await pause(1100); await settled(p); };
      const stack = p.locator(`[data-stack="${phone ? 'pile' : 'row'}"]`);
      const warning = () => stack.locator('[data-stack-card="alarm-W-release"]').first();
      const dlg = p.getByRole('dialog');
      const buttons = async () => dlg.getByRole('button').evaluateAll(bs => bs.filter(x => /^(Prep next release|Not now)$/.test(x.textContent.trim())).map(x => x.textContent.trim() + (x.disabled ? ' (disabled)' : '')));
      // the dialog's actions fit its width (no button clipped or wider than the sheet)
      const fits = async () => dlg.evaluate(d => { const r = d.getBoundingClientRect(); return [...d.querySelectorAll('button')].filter(x => /^(Prep next release|Not now)$/.test(x.textContent.trim())).every(x => { const q = x.getBoundingClientRect(); return q.left >= r.left - 0.5 && q.right <= r.right + 0.5; }); });

      // ---- 12: both actions; Prep asks; Not now still hides ----
      await open('unreleased=12');
      await tap(warning().locator('[data-card-title]').first());
      check('at 12 the dialog has Prep next release and Not now', (await buttons()).join() === 'Prep next release,Not now', await buttons());
      check('…they fit the dialog', await fits());
      await p.screenshot({ path: shot('warning-12-open') });
      await tap(dlg.getByRole('button', { name: 'Prep next release' }));
      const asked = await dlg.locator('[data-prep-asked]').innerText().catch(() => '');
      check('Prep says it asked, in the dialog', /^Asked the PM to prep v0\.4\.0: "Cut v0\.4\.0" comes to Your work when it's ready\.$/.test(asked), asked);
      check('…and Prep is disabled, Not now still there', (await buttons()).join() === 'Prep next release (disabled),Not now', await buttons());
      await p.screenshot({ path: shot('warning-12-asked') });
      await p.keyboard.press('Escape'); await pause(900); await settled(p);
      const line = await warning().locator('[data-prep-asked]').innerText().catch(() => '');
      check('the card reads "Asked the PM to prep v0.4.0"', line === 'Asked the PM to prep v0.4.0', line);
      await warning().screenshot({ path: shot('warning-12-asked-card') });
      await tap(warning().locator('[data-card-title]').first());
      await dlg.getByRole('button', { name: 'Not now' }).click(); await pause(1200); await settled(p);
      check('Not now still hides it', (await stack.locator('[data-stack-card="alarm-W-release"]').count()) === 0);

      // ---- 22: past 20, nothing ready: Prep and Not now (T197) ----
      await open('unreleased=22');
      await tap(warning().locator('[data-card-title]').first());
      const t22 = await dlg.innerText();
      check('at 22 Prep and Not now show', (await buttons()).join() === 'Prep next release,Not now', await buttons());
      check('…with no "past 20" note', !/Past 20/.test(t22), t22);
      await p.screenshot({ path: shot('warning-22-open') });
      await tap(dlg.getByRole('button', { name: 'Prep next release' }));
      check('…and Prep asks past 20 too', (await buttons()).join() === 'Prep next release (disabled),Not now' && (await dlg.locator('[data-prep-asked]').count()) === 1, await buttons());
      await p.screenshot({ path: shot('warning-22-asked') });
      await p.keyboard.press('Escape'); await pause(900); await settled(p);

      // ---- 23: past 20, v0.4.0 ready: no Prep, only Not now (T197) ----
      await open('unreleased=23');
      await tap(warning().locator('[data-card-title]').first());
      const t23 = await dlg.innerText();
      check('at 23 (v0.4.0 ready) only Not now shows; the warning points at the Cut item', (await buttons()).join() === 'Not now' && /"Cut v0\.4\.0" in Your work/.test(t23), { buttons: await buttons(), t23 });
      await p.screenshot({ path: shot('warning-23-open') });
      await p.keyboard.press('Escape'); await pause(900);

      check('no sideways scroll', await p.evaluate(() => document.scrollingElement.scrollWidth <= innerWidth + 1));
      check('no page errors', errors.length === 0, errors);
      await ctx.close();
    }
  }
} finally { await b.close(); server.close(); }
fs.writeFileSync(`${out}/results.txt`, results.join('\n') + '\n');
console.log(results.join('\n'));
process.exit(results.some(r => r.startsWith('FAIL')) ? 1 : 0);
