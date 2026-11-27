#!/usr/bin/env node
// T93: every board dialog on the phone is a bottom sheet that fits the screen; desktop keeps its dialog. On the PC,
// through t93-pc.sh, on a sample build (pnpm build:sample):
//   node e2e/t93-check.mjs <out> <dist> [before]
// At 390 and 402 (touch), dark and light, each dialog is opened, measured and shot whole (<out>/<case>-<w>-<mode>.png):
// it is levain's sheet (data-sheet, a dialog), docked to the bottom edge, inside the screen with the page peeking above
// it, and Escape closes it. At 1440 the same dialogs are levain's centred dialog, no sheet. Then the look and its decide
// open together (two sheets, the decide's peeking above the look's), and frame series of a sheet rising, swiping
// closed by its handle, and the pair's Next (<out>/frames-*). With `before` (main's build) it only shoots and notes
// each dialog's size against the screen, and exits 0: the before captures.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const out = path.resolve(process.argv[2] ?? 't93-out'), dist = path.resolve(process.argv[3] ?? 'dist-sample'), before = process.argv[4] === 'before';
fs.mkdirSync(out, { recursive: true });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const server = http.createServer((req, res) => {
  const f = path.join(dist, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/$/, '/index.html'));
  if (!f.startsWith(dist) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
}).listen(0, '127.0.0.1');
await new Promise(r => server.once('listening', r));
const base = `http://127.0.0.1:${server.address().port}/`;
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const results = [], errors = [], pause = ms => new Promise(r => setTimeout(r, ms));
const check = (n, ok, info) => { const line = `${ok ? 'PASS' : 'FAIL'} ${n}${!ok && info !== undefined ? ' ' + JSON.stringify(info) : ''}`; results.push(line); console.log(line); };
const note = n => { results.push('NOTE ' + n); console.log('NOTE ' + n); };
const settled = async p => { await p.evaluate(() => Promise.all(document.getAnimations().filter(a => a.effect?.getComputedTiming().iterations !== Infinity).map(a => a.finished.catch(() => {})))).catch(() => {}); await pause(150); };

const phoneCtx = w => ({ viewport: { width: w, height: w === 390 ? 844 : 874 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const DESK = { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 };

/** The front dialog: its box, whether it is levain's sheet, and the screen. */
const measure = p => p.evaluate(() => {
  const ds = [...document.querySelectorAll('[role="dialog"]')].filter(d => !d.closest('[data-pm-pop], .pool-menu, .switcher'));
  const d = ds.find(x => x.getAttribute('aria-modal') === 'true') ?? ds[0] ?? [...document.querySelectorAll('h4')].find(h => /Restart the PM\?/.test(h.textContent))?.closest('.rounded-lg');
  if (!d) return null;
  const r = d.getBoundingClientRect(), body = d.querySelector('[data-sheet-body]');
  return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, height: r.height, sheet: d.hasAttribute('data-sheet'), w: innerWidth, h: innerHeight,
    sheets: document.querySelectorAll('[data-sheet]').length, scrolls: body ? body.scrollHeight > body.clientHeight + 1 : null, label: d.getAttribute('aria-label') };
});

/** Phone: step the pile until `id` is on top (a swipe left on the top card), as pair-check does. */
const toTop = async (p, id) => {
  const list = p.getByRole('region', { name: 'Your work' }).first().locator('[role="list"]').first();
  for (let i = 0; i < 10 && (await list.getAttribute('data-top')) !== id; i++) {
    const top = await list.getAttribute('data-top'), bb = await p.locator(`[data-stack-card="${top}"]`).first().boundingBox();
    const cdp = await p.context().newCDPSession(p), y = bb.y + bb.height / 2;
    const touch = (type, x) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
    await touch('touchStart', bb.x + bb.width / 2); for (let k = 1; k <= 8; k++) { await touch('touchMove', bb.x + bb.width / 2 - k * 28); await pause(16); } await touch('touchEnd', 0); await pause(900);
  }
};
const page = async (p, phone, name) => { if (phone) { await p.evaluate(() => scrollTo(0, 0)); await p.getByRole('button', { name: new RegExp('^' + name) }).first().tap(); await pause(900); } };
const press = async (p, phone, l, position) => { await l.scrollIntoViewIfNeeded(); await (phone ? l.tap({ position }) : l.click({ position })); };
const stackCard = async (p, phone, id) => {
  if (phone) await toTop(p, id);
  else { const all = p.getByRole('button', { name: /^Show all/ }); if (await all.count()) { await all.first().click(); await pause(1100); } }
  await press(p, phone, p.locator(`[data-stack-card="${id}"] [data-card-title]`).first());
};

// Every board dialog (the release dialog is T87's, the image viewer T111's). [name, query, open]
const CASES = [
  ['card', '', async (p, phone) => {
    const id = phone ? await p.getByRole('region', { name: 'Your work' }).first().locator('[role="list"]').first().getAttribute('data-top') : 'D13';
    await stackCard(p, phone, id);
  }],
  ['look', '', (p, phone) => stackCard(p, phone, 'L7')],
  ['alarm', 'context', (p, phone) => stackCard(p, phone, 'alarm-W-pm-context')],
  ['answer', 'questions=t69', (p, phone) => stackCard(p, phone, 'answer-Q67')],
  ['todo', '', async (p, phone) => { await page(p, phone, 'Ideas'); await press(p, phone, p.getByRole('list', { name: 'Ideas' }).locator('[data-card-title]').first()); }],
  ['add-idea', '', async (p, phone) => { await page(p, phone, 'Ideas'); await press(p, phone, p.getByRole('button', { name: 'Add idea' }).first()); }],
  ['ask', 'questions', async (p, phone) => { await page(p, phone, 'Ideas'); await press(p, phone, p.locator('[data-questions-head]').getByRole('button', { name: 'Ask a question' }).first()); }],
  ['question', 'questions', async (p, phone) => { await page(p, phone, 'Ideas'); await press(p, phone, p.locator('section[aria-label="Questions"]').getByRole('listitem').first()); }],
  ['ticket', '', async (p, phone) => { await page(p, phone, 'Queued'); await press(p, phone, p.getByRole('list', { name: 'Queued' }).locator('[data-card-title]').first()); }],
  ['agent', '', async (p, phone) => { await page(p, phone, 'In progress'); await press(p, phone, p.getByRole('region', { name: 'In progress', exact: true }).locator('article', { hasText: 'eng1' }).first(), { x: 40, y: 24 }); }],
  // T87's release dialog (changed here by the pin alone) and a long decide (T91)
  ['release', 'unreleased=15&release', async () => {}],
  ['long', 'long', (p, phone) => stackCard(p, phone, 'D90')],
  ['completed', 'tab=done', async (p, phone) => { await press(p, phone, p.getByRole('button', { name: /^Settings sections collapse/ }).first()); }],
  ['restart', 'pm=red', async (p, phone) => {
    if (phone) { await press(p, phone, p.locator('header [data-pm-icon]').first()); await pause(700); await press(p, phone, p.locator('[data-pm-pop] [role="dialog"] .pm-restart button').first()); }
    else await press(p, phone, p.locator('header [data-pm-centre] > [data-pm-vitals] .pm-restart button').first());
  }],
];

const b = await chromium.launch({ executablePath: exe, headless: true });
try {
  for (const mode of ['dark', 'light']) {
    for (const [label, opts, phone] of [['390', phoneCtx(390), true], ['402', phoneCtx(402), true], ['1440', DESK, false]]) {
      if (before && !phone) continue;
      for (const [name, query, open] of CASES) {
        const tag = `${name} ${label} ${mode}`;
        const ctx = await b.newContext(opts);
        const p = await ctx.newPage(); p.setDefaultTimeout(10_000); p.on('pageerror', e => errors.push(`${tag}: ${e.message}`));
        try {
          await p.goto(base + `?mode=${mode}${query ? '&' + query : ''}`, { waitUntil: 'networkidle' }); await pause(1200);
          await open(p, phone); await pause(1300); await settled(p);
          const m = await measure(p);
          await p.screenshot({ path: `${out}/${name}-${label}-${mode}.png` });
          if (!m) { check(`${tag}: the dialog opens`, before, 'no dialog'); continue; }
          if (before) { note(`${tag}: ${Math.round(m.height)} px tall on a ${m.h} px screen, top ${Math.round(m.top)}, bottom ${Math.round(m.bottom)}${m.bottom > m.h + 1 || m.top < -1 ? ' (past the screen)' : ''}`); continue; }
          if (phone) {
            check(`${tag}: a bottom sheet (levain's, a dialog)`, m.sheet, m);
            check(`${tag}: the whole sheet inside the screen, docked to its bottom, the page above it (top ${Math.round(m.top)}, ${Math.round(m.height)} of ${m.h} px${m.scrolls ? ', its body scrolls' : ''})`,
              m.top >= 16 && Math.abs(m.bottom - m.h) <= 1 && m.left >= -0.5 && m.right <= m.w + 0.5, m);
          } else {
            check(`${tag}: a dialog, not a sheet`, !m.sheet && m.sheets === 0, m);
          }
          await p.keyboard.press('Escape'); await pause(900); await settled(p);
          const gone = await p.evaluate(() => !document.querySelector('[aria-modal="true"], [data-sheet]'));
          if (name !== 'restart' || phone) check(`${tag}: Escape closes it`, gone);
        } catch (e) { check(`${tag}: ran`, false, String(e).split('\n')[0]); }
        finally { await ctx.close(); }
      }
    }
    // the look and its decide together: two sheets, the decide's peeking above the look's; Next brings the decide forward
    for (const w of [390, 402]) {
      const tag = `pair ${w} ${mode}`;
      const ctx = await b.newContext(phoneCtx(w));
      const p = await ctx.newPage(); p.setDefaultTimeout(10_000); p.on('pageerror', e => errors.push(`${tag}: ${e.message}`));
      try {
        await p.goto(base + `?mode=${mode}&pair`, { waitUntil: 'networkidle' }); await pause(1200);
        await toTop(p, 'L8');
        await press(p, true, p.locator('[data-stack-card="L8"] .pair > .card.compact [data-card-title]').first()); await pause(1400); await settled(p);
        const s = await p.evaluate(() => [...document.querySelectorAll('[data-sheet]')].map(d => { const r = d.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, front: d.getAttribute('role') === 'dialog', label: d.getAttribute('aria-label') }; }));
        await p.screenshot({ path: `${out}/pair-${w}-${mode}.png` });
        if (before) { note(`${tag}: ${s.length} sheets; ${await p.getByRole('dialog').count()} dialog(s)`); continue; }
        const front = s.find(x => x.front), back = s.find(x => !x.front);
        check(`${tag}: two sheets, the look in front and the decide behind, peeking above it`, s.length === 2 && !!front && !!back && back.top < front.top, s);
        check(`${tag}: both inside the screen`, s.every(x => x.top >= 0 && x.bottom <= (w === 390 ? 844 : 874) + 1), s);
        if (w === 402) {
          // frames of Next: the look goes, the decide comes forward
          const dialog = p.getByRole('dialog');
          await dialog.getByRole('button', { name: 'Needs work', exact: true }).first().tap().catch(() => {});
          const next = dialog.getByRole('button', { name: 'Next', exact: true });
          if (await next.isEnabled().catch(() => false)) {
            await next.tap();
            for (let i = 0; i < 12; i++) { await p.screenshot({ path: `${out}/frames-pair-next-${mode}-${String(i).padStart(2, '0')}.png` }); await pause(50); }
            await settled(p);
            const n = await p.evaluate(() => document.querySelectorAll('[data-sheet]').length);
            check(`${tag}: Next leaves the decide's sheet alone in front`, n === 1, n);
          }
        }
      } catch (e) { check(`${tag}: ran`, false, String(e).split('\n')[0]); }
      finally { await ctx.close(); }
    }
    // frames: a sheet rising, then swiped closed by its handle (402, touch through CDP)
    if (!before) {
      const ctx = await b.newContext(phoneCtx(402));
      const p = await ctx.newPage(); p.setDefaultTimeout(10_000); p.on('pageerror', e => errors.push(`frames ${mode}: ${e.message}`));
      try {
        await p.goto(base + `?mode=${mode}`, { waitUntil: 'networkidle' }); await pause(1200);
        await page(p, true, 'Ideas');
        const card = p.getByRole('list', { name: 'Ideas' }).locator('[data-card-title]').first();
        await card.tap();
        for (let i = 0; i < 10; i++) { await p.screenshot({ path: `${out}/frames-open-${mode}-${String(i).padStart(2, '0')}.png` }); await pause(45); }
        await settled(p);
        const handle = await p.locator('[data-sheet-handle]').boundingBox();
        const cdp = await ctx.newCDPSession(p), x = handle.x + handle.width / 2, y0 = handle.y + handle.height / 2;
        const touch = (type, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
        await touch('touchStart', y0);
        for (let k = 1; k <= 10; k++) { await touch('touchMove', y0 + k * 40); await pause(24); if (k % 3 === 0) await p.screenshot({ path: `${out}/frames-swipe-${mode}-${String(k).padStart(2, '0')}.png` }); }
        await touch('touchEnd', 0);
        for (let i = 0; i < 8; i++) { await p.screenshot({ path: `${out}/frames-swipe-${mode}-${String(20 + i).padStart(2, '0')}.png` }); await pause(45); }
        await settled(p); await pause(300);
        check(`swipe ${mode}: a swipe down by the handle closes the sheet`, (await p.locator('[data-sheet]').count()) === 0);
      } catch (e) { check(`frames ${mode}: ran`, false, String(e).split('\n')[0]); }
      finally { await ctx.close(); }
    }
  }
} finally { await b.close(); server.close(); }
for (const e of errors) results.push('FAIL page error: ' + e);
fs.writeFileSync(`${out}/results.txt`, results.join('\n') + '\n');
const failed = results.filter(r => r.startsWith('FAIL'));
console.log(`t93-check${before ? ' (before)' : ''}: ${results.filter(r => r.startsWith('PASS')).length} passed, ${failed.length} failed`);
process.exit(before || !failed.length ? 0 : 1);
