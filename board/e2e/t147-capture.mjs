#!/usr/bin/env node
// T147 (a held Queued card's footer: the stage, what it waits for and why as three distinct things): the same board state
// before and after, side by side. Two sample builds with the same patched fixture (t147-pc.sh): T6 held after B2 (merged)
// and B3 (in progress · eng1) with a long reason, like T145's card; T7 unheld (Next up); T8 an old hold with no after;
// T9 held after B2 alone (all merged). Desktop 1440 and the phone at 402 (Queued's pill tapped), dark and light, on one
// held clock with motion reduced. Each scene: both shots of the Queued cards and a side-by-side (before left, after
// right) into <out>. On the after build it also checks the structure: the held part sits in one container
// ([data-hold-box]) under the strip, only on a held card; no "Waiting:" prefix; the chips and the reason inside it, the
// chips on their own row above the reason; nothing past the card's edge; nothing wider than the screen.
// Run by t147-pc.sh: node e2e/t147-capture.mjs <before dist> <after dist> <out>
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const [beforeDist, afterDist, outArg] = process.argv.slice(2);
if (!beforeDist || !afterDist || !outArg) { console.error('usage: t147-capture.mjs <before dist> <after dist> <out>'); process.exit(2); }
const out = path.resolve(outArg);
fs.mkdirSync(out, { recursive: true });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png', '.svg': 'image/svg+xml' };
async function serve(dir) {
  const root = path.resolve(dir);
  const server = http.createServer((req, res) => {
    const f = path.join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/$/, '/index.html'));
    if (!f.startsWith(root) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
  }).listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  return { server, url: `http://127.0.0.1:${server.address().port}/` };
}
const builds = { before: await serve(beforeDist), after: await serve(afterDist) };
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const pause = ms => new Promise(r => setTimeout(r, ms));
const NOW = Date.parse('2026-11-24T12:00:00Z');
const CARDS = ['T6', 'T7', 'T8', 'T9'];
const results = [], errors = [];
const b = await chromium.launch({ executablePath: exe, headless: true });

/** The after build's structure, from the page: per card, its held container and what's in it. */
const structure = () => [...document.querySelectorAll('article[data-id]')].filter(a => ['T6', 'T7', 'T8', 'T9'].includes(a.dataset.id)).map(a => {
  const held = a.querySelector('[data-hold-box]'), strip = a.querySelector('.strip'), card = a.closest('.card') ?? a, cb = card.getBoundingClientRect();
  const r = el => el?.getBoundingClientRect();
  const chips = held ? [...held.querySelectorAll('.wait')] : [], reason = held?.querySelector('[data-reason]');
  const inside = (el, box, pad = 0.5) => { const e = r(el); return e.left >= box.left - pad && e.right <= box.right + pad; };
  return {
    id: a.dataset.id, held: !!held, text: a.textContent.replace(/\s+/g, ' '),
    label: held?.querySelector('[data-hold-label]')?.textContent.trim() ?? null,
    belowStrip: held && strip ? r(held).top >= r(strip).bottom : null,
    chips: chips.length, chipsAboveReason: chips.length && reason ? chips.every(c => r(c).bottom <= r(reason).top + 0.5) : null,
    reason: reason?.textContent.trim() ?? null,
    within: held ? inside(held, cb) && chips.every(c => inside(c, r(held))) && (!reason || inside(reason, r(held))) : null,
    nextUp: [...a.querySelectorAll('p.line')].some(p => p.textContent.trim() === 'Next up'),
  };
});

/** One scene in one build: its shot's path (and, on the after build, the checks). */
async function shoot(build, tag, viewport, phone, mode) {
  const ctx = await b.newContext({ viewport, reducedMotion: 'reduce', ...(phone ? { deviceScaleFactor: 3, isMobile: true, hasTouch: true } : { deviceScaleFactor: 2 }) });
  const p = await ctx.newPage(); p.on('pageerror', e => errors.push(`${build} ${tag}: ${e.message}`));
  await p.clock.setFixedTime(NOW);
  await p.goto(builds[build].url + `?mode=${mode}`, { waitUntil: 'networkidle' }); await pause(1500);
  if (phone) { await p.getByRole('button', { name: /^Queued/ }).first().tap(); await pause(900); }
  await p.mouse.move(0, 0); await pause(300);
  if (build === 'after') {
    const check = (n, ok, info) => results.push(`${ok ? 'PASS' : 'FAIL'} ${tag}: ${n}${!ok && info !== undefined ? ' ' + JSON.stringify(info) : ''}`);
    const s = Object.fromEntries((await p.evaluate(structure)).map(c => [c.id, c]));
    const { T6, T7, T8, T9 } = s;
    check('no card reads "Waiting:"', CARDS.every(id => s[id] && !s[id].text.includes('Waiting:')), CARDS.map(id => s[id]?.text));
    check('T6: one container under the strip, "Waiting for", its two chips on their row above the reason, all inside the card',
      T6?.held && T6.label === 'Waiting for' && T6.belowStrip && T6.chips === 2 && T6.chipsAboveReason && T6.reason?.startsWith('after B2 and B3') && T6.within, T6);
    check('T7 (not held): no container, "Next up" as before', T7 && !T7.held && T7.nextUp, T7);
    check('T8 (an old hold, no after): the container, "Waiting", the reason alone', T8?.held && T8.label === 'Waiting' && T8.chips === 0 && T8.reason === "waiting on the designer's copy for the empty state" && T8.within, T8);
    check('T9 (all merged): the container, "Waiting for", all merged, the reason', T9?.held && T9.label === 'Waiting for' && T9.chips === 1 && /all merged/.test(T9.text) && T9.reason === 'after B2, same list' && T9.within, T9);
    const wide = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    check('nothing wider than the screen', wide <= 0, wide);
  }
  // the four cards, with a margin: one clip
  const boxes = (await Promise.all(CARDS.map(id => p.locator(`article[data-id="${id}"]`).first().boundingBox().catch(() => null)))).filter(Boolean);
  if (phone) { const h = await p.evaluate(() => document.documentElement.scrollHeight); if (h > viewport.height) { await p.setViewportSize({ width: viewport.width, height: h }); await pause(300); } }
  const scroll = await p.evaluate(() => ({ x: scrollX, y: scrollY }));
  const x = Math.max(0, Math.min(...boxes.map(r => r.x)) + scroll.x - 16), y = Math.max(0, Math.min(...boxes.map(r => r.y)) + scroll.y - 16);
  const clip = { x, y, width: Math.max(...boxes.map(r => r.x + r.width)) + scroll.x + 16 - x, height: Math.max(...boxes.map(r => r.y + r.height)) + scroll.y + 16 - y };
  const file = `${out}/${tag}-${build}.png`;
  await p.screenshot({ path: file, fullPage: true, clip, animations: 'disabled', caret: 'hide' });
  await ctx.close();
  return file;
}

/** Before and after side by side, labelled, on the mode's ground: one PNG. */
async function sideBySide(beforeFile, afterFile, file, mode, scale) {
  const p = await b.newPage({ viewport: { width: 400, height: 300 } });
  const img = f => 'data:image/png;base64,' + fs.readFileSync(f).toString('base64');
  const [fg, bg] = mode === 'dark' ? ['#ddd', '#111'] : ['#222', '#f4f4f4'];
  await p.setContent(`<body style="margin:0;background:${bg};color:${fg};font:600 ${14 * scale}px system-ui"><div id="w" style="display:flex;gap:${20 * scale}px;padding:${12 * scale}px;align-items:flex-start;width:max-content">
    <figure style="margin:0"><figcaption style="margin-bottom:${6 * scale}px">Before</figcaption><img src="${img(beforeFile)}"></figure>
    <figure style="margin:0"><figcaption style="margin-bottom:${6 * scale}px">After (T147)</figcaption><img src="${img(afterFile)}"></figure></div></body>`);
  await p.waitForFunction(() => [...document.images].every(i => i.complete));
  await p.locator('#w').screenshot({ path: file });
  await p.close();
}

try {
  const shapes = [['desktop1440', { width: 1440, height: 900 }, false, 2], ['phone402', { width: 402, height: 874 }, true, 3]];
  for (const [label, viewport, phone, scale] of shapes) {
    for (const mode of ['dark', 'light']) {
      const tag = `${label}-${mode}`;
      try {
        const before = await shoot('before', tag, viewport, phone, mode), after = await shoot('after', tag, viewport, phone, mode);
        await sideBySide(before, after, `${out}/${tag}-side.png`, mode, scale);
        results.push(`PASS ${tag}: ${tag}-side.png`);
      } catch (e) { results.push(`FAIL ${tag}: couldn't take the shots (${String(e.message).split('\n')[0]})`); }
    }
  }
} finally { await b.close(); builds.before.server.close(); builds.after.server.close(); }
for (const e of errors) results.push(`FAIL page error: ${e}`);
fs.writeFileSync(`${out}/results.txt`, results.join('\n') + '\n');
console.log(results.join('\n'));
console.log(`t147-capture: ${results.filter(r => r.startsWith('PASS')).length} passed, ${results.filter(r => r.startsWith('FAIL')).length} failed`);
process.exit(results.some(r => r.startsWith('FAIL')) ? 1 : 0);
