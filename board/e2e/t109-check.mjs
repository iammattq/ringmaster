#!/usr/bin/env node
// T109: the phone's pills are each column's icon and count on levain's ColumnStrip, and every phone column has
// desktop's head. On the PC, through t109.sh:
//   node e2e/t109-check.mjs <out> <dist> [<before's dist>]
// On the sample build (<dist>), at 390×844 and 402×874 with touch, dark and light:
//   - the strip: three pills, each its column's glyph and count and no words (In progress "N / X", no + PM); each
//     named "<Column>, <count>" (In progress by its words); the current pill's icon in --color-text-link, the others
//     muted (--color-text-muted); no + in the pills' row
//   - each column, tapped to by its pill: its head (section[aria-label] > header.col-head) with its glyph (the pill's),
//     its name and count (the pill's number); Ideas' head has no + (T259), In progress's the pool gear; the head's computed
//     type, height and padding equal desktop's head of the same column at 1440
//   - paging: a pill tap moves the column into view and marks the pill current; a swipe pages to the next column
//   - the add menu's New idea opens its form (T259; was the + on Ideas' head)
// Captures into <out>: full page and the strip crop per width and mode (before's too, given <before's dist>); each
// column's phone head beside desktop's head (head-<column>-<mode>.png); the paging in motion, a frame every ~70 ms of a
// pill tap and of a swipe (motion-*/); the Releases page (releases-<w>-<mode>.png). PASS/FAIL into <out>/results.txt.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { openAdd, closeAdd, isOpen, FIELD } from './add-menu.mjs';
import { openRail } from './rail.mjs';

const out = path.resolve(process.argv[2] ?? 't109-out'), dist = path.resolve(process.argv[3] ?? 'dist-sample');
const beforeDist = process.argv[4] ? path.resolve(process.argv[4]) : null;
fs.mkdirSync(out, { recursive: true });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const serve = async root => {
  const server = http.createServer((req, res) => {
    const f = path.join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/$/, '/index.html'));
    if (!f.startsWith(root) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
  }).listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  return { server, base: `http://127.0.0.1:${server.address().port}/` };
};
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const results = [], errors = [], pause = ms => new Promise(r => setTimeout(r, ms));
const check = (n, ok, got) => results.push(`${ok ? 'PASS' : 'FAIL'} ${n}${ok || got === undefined ? '' : ': ' + JSON.stringify(got)}`);
const STILL = '.rmb .rm-ring { animation: none !important; }';
const phoneCtx = w => ({ viewport: { width: w, height: w === 390 ? 844 : 874 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
const DESK = { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 };
const COLUMNS = ['Ideas', 'Queued', 'In progress'];

/** In the page: the pills, as the strip shows and names them. */
const pills = p => p.evaluate(() => {
  // what shows: the text nodes not in a visually hidden (.sr-only) span
  const seen = el => { const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); let t = '', n; while ((n = w.nextNode())) if (!n.parentElement.closest('.sr-only')) t += n.data; return t.replace(/\s+/g, ' ').trim(); };
  const probe = v => { const d = document.createElement('i'); d.style.color = `var(${v})`; document.body.append(d); const c = getComputedStyle(d).color; d.remove(); return c; };
  const link = probe('--color-text-link'), muted = probe('--color-text-muted');
  return { link, muted, plusInRow: !!document.querySelector('[data-pills] [aria-label="Add idea"]'), pills: [...document.querySelectorAll('nav[aria-label="Columns"] [data-pill]')].map(b => {
    const icon = b.querySelector(':scope > svg.st');
    const shown = seen(b);
    return { key: b.dataset.pill, current: b.getAttribute('aria-current') === 'true', glyph: icon?.dataset.status ?? null, colour: icon ? getComputedStyle(icon).color : null, shown };
  }) };
});
/** A column's head: its glyph, name, count, actions and the computed look. */
const head = (p, name) => p.evaluate(n => {
  const seen = el => { if (!el) return undefined; const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); let t = '', x; while ((x = w.nextNode())) if (!x.parentElement.closest('.sr-only')) t += x.data; return t.replace(/\s+/g, ' ').trim(); };
  const h = [...document.querySelectorAll(`section[aria-label="${n}"] > header.col-head`)].find(e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.left > -2 && r.right < innerWidth + 2; });
  if (!h) return null;
  const c = getComputedStyle(h), t = getComputedStyle(h.querySelector('h2')), r = h.getBoundingClientRect();
  return { glyph: h.querySelector('svg.st')?.dataset.status, name: h.querySelector('h2')?.textContent, count: seen(h.querySelector('.count')),
    plus: !!h.querySelector('[aria-label="Add idea"]'), buttons: [...h.querySelectorAll('button')].map(b => b.getAttribute('aria-label') ?? b.textContent.trim()),
    look: { height: r.height, padL: c.paddingLeft, gap: c.columnGap, size: t.fontSize, weight: t.fontWeight, line: t.lineHeight }, box: { x: r.x, y: r.y, width: r.width, height: r.height } };
}, name);
const pill = (p, name) => p.getByRole('navigation', { name: 'Columns' }).getByRole('button', { name: new RegExp('^' + name + ',') });
/** A series of frames while `act` runs: one every ~70 ms for `ms`. */
const film = async (p, dir, act, ms = 900) => {
  fs.mkdirSync(dir, { recursive: true });
  const clip = { x: 0, y: 0, width: p.viewportSize().width, height: Math.min(p.viewportSize().height, 520) };
  const shots = [];
  let stop = false;
  const loop = (async () => { for (let i = 0; !stop; i++) { shots.push(p.screenshot({ path: `${dir}/${String(i).padStart(2, '0')}.png`, clip, scale: 'css' })); await shots.at(-1); await pause(40); } })();
  await pause(60); await act(); await pause(ms); stop = true; await loop; return shots.length;
};

const b = await chromium.launch({ executablePath: exe, headless: true });
openRail(b); // T268: Ideas' column open on desktop, as these checks read it
const after = await serve(dist), before = beforeDist ? await serve(beforeDist) : null;
try {
  // desktop's heads, the reference
  const desk = {};
  for (const mode of ['dark', 'light']) {
    const ctx = await b.newContext(DESK), p = await ctx.newPage();
    p.on('pageerror', e => errors.push(`desktop ${mode}: ${e.message}`));
    await p.goto(after.base + `?mode=${mode}`, { waitUntil: 'networkidle' }); await p.addStyleTag({ content: STILL }); await pause(1000);
    desk[mode] = {};
    for (const n of COLUMNS) {
      desk[mode][n] = await head(p, n);
      const h = desk[mode][n];
      if (h) await p.screenshot({ path: `${out}/head-desktop-${n.replace(' ', '-')}-${mode}.png`, clip: { x: h.box.x - 8, y: h.box.y - 6, width: h.box.width + 16, height: h.box.height + 12 } });
    }
    await ctx.close();
  }

  for (const w of [390, 402]) for (const mode of ['dark', 'light']) {
    const tag = `${w} ${mode}`;
    if (before) {
      const ctx = await b.newContext(phoneCtx(w)), p = await ctx.newPage();
      await p.goto(before.base + `?mode=${mode}`, { waitUntil: 'networkidle' }); await p.addStyleTag({ content: STILL }); await pause(1000);
      await p.screenshot({ path: `${out}/before-${w}-${mode}.png`, fullPage: true });
      const r = await p.locator('[data-pills]').boundingBox();
      await p.screenshot({ path: `${out}/before-${w}-${mode}-strip.png`, clip: { x: 0, y: r.y - 8, width: w, height: r.height + 140 } });
      await ctx.close();
    }
    const ctx = await b.newContext(phoneCtx(w)), p = await ctx.newPage();
    p.on('pageerror', e => errors.push(`${tag}: ${e.message}`));
    await p.goto(after.base + `?mode=${mode}`, { waitUntil: 'networkidle' }); await p.addStyleTag({ content: STILL }); await pause(1200);
    await p.screenshot({ path: `${out}/after-${w}-${mode}.png`, fullPage: true });
    { const r = await p.locator('[data-pills]').boundingBox();
      await p.screenshot({ path: `${out}/after-${w}-${mode}-strip.png`, clip: { x: 0, y: r.y - 8, width: w, height: r.height + 140 } }); }

    // the page is no wider than the phone: the columns out of view are clipped by the strip, with everything in them
    { const wd = await p.evaluate(() => ({ inner: innerWidth, scroll: document.scrollingElement.scrollWidth }));
      check(`${tag}: the page is the phone's width (layout ${wd.inner}, scroll ${wd.scroll})`, wd.inner === w && wd.scroll <= w, wd); }

    // the strip
    const s = await pills(p);
    check(`${tag}: three pills, Ideas, Queued, In progress`, s.pills.map(x => x.key).join('|') === COLUMNS.join('|'), s.pills.map(x => x.key));
    check(`${tag}: no + in the pills' row`, !s.plusInRow);
    check(`${tag}: each pill shows its glyph and only a count (no words)`, s.pills.every((x, i) => x.glyph && (i < 2 ? /^\d+$/.test(x.shown) : /^\d+ \/ \d+$/.test(x.shown))), s.pills);
    for (const [i, n] of COLUMNS.entries()) {
      const h = await (async () => { await pill(p, n).tap(); await pause(1000); return head(p, n); })();
      const now = await pills(p), x = now.pills[i];
      check(`${tag}: ${n}'s pill taps its column into view, marked current`, !!h && h.box.x >= 0 && h.box.x < 40 && x.current && now.pills.filter(y => y.current).length === 1, { head: h?.box, current: now.pills.map(y => y.current) });
      check(`${tag}: ${n}'s current icon is the link blue, the others muted`, x.colour === now.link && now.pills.every((y, j) => j === i || y.colour === now.muted), now.pills.map(y => y.colour));
      const num = x.shown.match(/^\d+/)?.[0];
      const named = i < 2 ? await p.getByRole('button', { name: `${n}, ${num}`, exact: true }).count() : await p.getByRole('button', { name: new RegExp(`^In progress, ${num} workers? working, pool of \\d+`) }).count();
      check(`${tag}: ${n}'s pill is named "${n}, ${i < 2 ? num : num + ' workers working…'}"`, named === 1);
      if (!h) { check(`${tag}: ${n} has its head`, false); continue; }
      check(`${tag}: ${n}'s head: glyph ${h.glyph} (the pill's ${x.glyph}), name "${h.name}", count "${h.count}"`, h.glyph === x.glyph && h.name === n && h.count.startsWith(num));
      if (n === 'Ideas') check(`${tag}: Ideas' head has no + (T259: New idea is in the add menu)`, !h.plus);
      if (n === 'In progress') check(`${tag}: In progress's head has the pool gear, as desktop's (${h.buttons.join(', ')})`, JSON.stringify(h.buttons) === JSON.stringify(desk[mode][n]?.buttons));
      const d = desk[mode][n]?.look;
      check(`${tag}: ${n}'s head looks as desktop's (height, padding, gap, type)`, !!d && JSON.stringify(h.look) === JSON.stringify(d), { phone: h.look, desktop: d });
      if (w === 402) {
        await p.screenshot({ path: `${out}/head-phone-${n.replace(' ', '-')}-${mode}.png`, clip: { x: Math.max(0, h.box.x - 8), y: h.box.y - 6, width: Math.min(w, h.box.width + 16), height: h.box.height + 12 } });
        await p.screenshot({ path: `${out}/after-${w}-${mode}-${n.replace(' ', '-')}.png` });
      }
    }

    // paging: a swipe from Ideas pages to Queued
    await pill(p, 'Ideas').tap(); await pause(1000);
    const cdp = await ctx.newCDPSession(p);
    const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
    const swipe = async () => { const y = (await p.locator('section[aria-label="Ideas"] > header').boundingBox()).y + 120; await touch('touchStart', w - 60, y); for (let i = 1; i <= 10; i++) { await touch('touchMove', w - 60 - i * 25, y + 2); await pause(16); } await touch('touchEnd', 0, 0); };
    if (w === 402) {
      const n1 = await film(p, `${out}/motion-swipe-${mode}`, swipe, 1000);
      check(`${tag}: a swipe pages to Queued (${n1} frames)`, (await pills(p)).pills[1].current);
      const n2 = await film(p, `${out}/motion-pill-${mode}`, () => pill(p, 'In progress').tap(), 1000);
      check(`${tag}: a tap on In progress's pill pages there (${n2} frames)`, (await pills(p)).pills[2].current);
    } else {
      await swipe(); await pause(1000);
      check(`${tag}: a swipe pages to Queued`, (await pills(p)).pills[1].current);
    }

    // the add menu's New idea opens its form (T259; was the + on Ideas' head and its Add idea dialog)
    await pill(p, 'Ideas').tap(); await pause(1000);
    const form = await openAdd(p, 'idea', l => l.tap());
    check(`${tag}: the add menu's New idea opens its form`, await isOpen(p) && await form.locator(FIELD.idea).isVisible());
    await closeAdd(p);

    // the Releases page: no pills, its "← Work board" link (PM: OK)
    await p.getByRole('button', { name: 'More' }).tap(); await pause(400);
    await p.getByText('Releases', { exact: true }).first().tap(); await pause(1000);
    check(`${tag}: the Releases page has no pills and keeps "← Work board"`, (await p.locator('[data-pill]').count()) === 0 && await p.getByRole('button', { name: '← Work board' }).isVisible());
    await p.screenshot({ path: `${out}/releases-${w}-${mode}.png` });
    await p.getByRole('button', { name: '← Work board' }).tap(); await pause(1000);
    check(`${tag}: back from Releases, the pills and columns return`, (await p.locator('[data-pill]').count()) === 3);
    await ctx.close();
  }
} finally { await b.close(); after.server.close(); before?.server.close(); }
for (const e of errors) results.push(`FAIL page error: ${e}`);
fs.writeFileSync(`${out}/results.txt`, results.join('\n') + '\n');
console.log(results.join('\n'));
process.exit(results.some(r => r.startsWith('FAIL')) ? 1 : 0);
