#!/usr/bin/env node
// T73: a merge decide (and the look paired with it) shows the designer's card it came from. On the PC, through t73.sh:
//   node e2e/t73-check.mjs <out> <dist-sample>
// On the sample preview with ?origin (e2e/fixture/origin.json: D15 with its look L9 for card B5, which has a screenshot;
// D16 a bundle of B3 and B4), at 1440 and 402, dark and light:
//   - closed: the pair's card reads "From your card B5" under its title, D16's "From your cards B3, B4"; D12 (no code)
//     keeps its own line
//   - the pair's look step and its decide step each show "From your card B5 · Jan 15", the card's words and its
//     screenshot as a thumbnail; the thumbnail opens the image full size in a new tab (larger than the thumbnail)
//   - D16's dialog shows both cards, B3 then B4; D12's dialog has no origin section
//   - captures at 2x: Your work closed, the look step, the decide step, D16's dialog (<what>-<layout>-<mode>.png)
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const out = path.resolve(process.argv[2] ?? 't73-out');
const dist = path.resolve(process.argv[3] ?? 'dist-sample');
fs.mkdirSync(out, { recursive: true });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png', '.svg': 'image/svg+xml' };
const server = http.createServer((req, res) => {
  const f = path.join(dist, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/$/, '/index.html'));
  if (!f.startsWith(dist) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
}).listen(0, '127.0.0.1');
await new Promise(r => server.once('listening', r));
const base = `http://127.0.0.1:${server.address().port}/`;
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const results = [], errors = [], pause = ms => new Promise(r => setTimeout(r, ms));
const check = (name, ok, got) => results.push(`${ok ? 'PASS' : 'FAIL'} ${name}${ok || got === undefined ? '' : ': ' + JSON.stringify(got)}`);
const settled = async p => { await p.evaluate(() => Promise.all(document.getAnimations().filter(a => a.effect?.getComputedTiming().iterations !== Infinity).map(a => a.finished.catch(() => {})))); await pause(150); };
const b = await chromium.launch({ executablePath: exe, headless: true });

try {
  for (const mode of ['dark', 'light']) {
    for (const [layout, viewport, phone] of [['desktop', { width: 1440, height: 900 }, false], ['phone', { width: 402, height: 874 }, true]]) {
      const tag = `${layout} ${mode}`;
      const ctx = await b.newContext({ viewport, deviceScaleFactor: 2, ...(phone ? { isMobile: true, hasTouch: true } : {}) });
      const p = await ctx.newPage(); p.on('pageerror', e => errors.push(`${tag}: ${e.message}`));
      await p.goto(base + `?mode=${mode}&origin`, { waitUntil: 'networkidle' }); await pause(1400); await settled(p);
      const section = p.locator('section[aria-label="Your work"]').first();
      const press = loc => (phone ? loc.tap() : loc.click());
      const dialog = p.getByRole('dialog');
      const close = async () => { await p.keyboard.press('Escape'); await pause(900); };
      const lineOf = id => section.locator(`[data-stack-card="${id}"] .card.compact`).first().locator('.line').innerText();
      // the phone's pile shows its top card: swipe it along until `id` is on top
      const toTop = async id => {
        if (!phone) return;
        for (let i = 0; i < 8 && (await section.locator('[role="list"]').first().getAttribute('data-top')) !== id; i++) {
          const top = await section.locator('[role="list"]').first().getAttribute('data-top'), bb = await section.locator(`[data-stack-card="${top}"]`).boundingBox();
          const cdp = await ctx.newCDPSession(p), y = bb.y + bb.height / 2;
          const touch = (type, x) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
          await touch('touchStart', bb.x + bb.width / 2); for (let k = 1; k <= 8; k++) { await touch('touchMove', bb.x + bb.width / 2 - k * 28); await pause(16); } await touch('touchEnd', 0); await pause(900);
        }
        await settled(p);
      };
      const originText = loc => loc.locator('[data-origins]').innerText().catch(() => '');

      // closed: one quiet line under the title
      check(`${tag}: the pair's card reads "From your card B5"`, (await lineOf('L9')) === 'From your card B5', await lineOf('L9'));
      check(`${tag}: D16's card reads "From your cards B3, B4"`, (await lineOf('D16')) === 'From your cards B3, B4', await lineOf('D16'));
      check(`${tag}: D12 (no code) keeps its own line`, !/From your card/.test(await lineOf('D12')), await lineOf('D12'));
      const clip = await section.evaluate(e => { const c = e.getBoundingClientRect(); return { x: c.x, y: c.y, width: c.width, height: Math.min(c.height, 520) }; });
      await p.screenshot({ path: `${out}/closed-${layout}-${mode}.png`, clip });

      // the pair: the look's step, then the decide's
      await press(section.locator('[data-stack-card="L9"] .pair > .card.compact [data-card-title]')); await pause(1100); await settled(p);
      const look = await originText(dialog);
      check(`${tag}: the look's step shows B5's card, its date and words`, /^From your card B5 · \w{3} \d{1,2}/.test(look) && /spins for a second on every letter/.test(look), look);
      const thumb = dialog.locator('[data-origins] a[data-thumb]');
      check(`${tag}: B5's screenshot shows as one thumbnail`, (await thumb.count()) === 1 && (await thumb.locator('img').evaluate(i => i.complete && i.naturalWidth > 0)), await thumb.count());
      await p.screenshot({ path: `${out}/look-${layout}-${mode}.png` });
      const thumbBox = await thumb.locator('img').boundingBox();
      const [tab] = await Promise.all([ctx.waitForEvent('page'), press(thumb)]);
      await tab.waitForLoadState('load');
      const full = await tab.evaluate(() => { const i = document.querySelector('img'); return i ? { w: i.naturalWidth, h: i.naturalHeight } : null; });
      check(`${tag}: the thumbnail opens the image full size in a new tab`, !!full && full.w > (thumbBox?.width ?? 0) * 2, { full, thumb: thumbBox?.width });
      await tab.close(); await p.bringToFront();
      await press(dialog.getByRole('group', { name: 'The look' }).getByRole('button', { name: 'Good' }));
      await press(dialog.getByRole('button', { name: 'Next', exact: true })); await pause(400); await settled(p);
      const decide = await originText(dialog);
      check(`${tag}: the decide's step shows B5's card too`, /^From your card B5 · /.test(decide), decide);
      await p.screenshot({ path: `${out}/decide-${layout}-${mode}.png` });
      await close();

      // the bundle: both cards, in order
      if (phone) { await p.reload({ waitUntil: 'networkidle' }); await pause(1400); }
      await toTop('D16');
      await press(section.locator('[data-stack-card="D16"] [data-card-title]')); await pause(1100); await settled(p);
      const bundle = await originText(dialog);
      check(`${tag}: D16's dialog shows B3's card, then B4's`, /From your card B3 · [\s\S]*grouped and searchable[\s\S]*From your card B4 · [\s\S]*any word in its label/.test(bundle), bundle);
      await p.screenshot({ path: `${out}/bundle-${layout}-${mode}.png` });
      await close();

      // no code: no section
      if (phone) { await p.reload({ waitUntil: 'networkidle' }); await pause(1400); }
      await toTop('D12');
      await press(section.locator('[data-stack-card="D12"] [data-card-title]')); await pause(1100); await settled(p);
      check(`${tag}: D12's dialog has no origin section`, (await dialog.count()) === 1 && (await dialog.locator('[data-origins]').count()) === 0);
      await close();
      await ctx.close();
    }
  }
} catch (e) {
  results.push('FAIL the check stopped: ' + (e?.stack ?? e));
} finally { await b.close(); server.close(); }
if (errors.length) results.push('FAIL page errors: ' + [...new Set(errors)].join(' | '));
fs.writeFileSync(`${out}/results.txt`, results.join('\n') + '\n');
console.log(results.join('\n'));
process.exit(results.some(r => r.startsWith('FAIL')) ? 1 : 0);
