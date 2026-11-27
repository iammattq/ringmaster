#!/usr/bin/env node
// T246: the demo reel's round-1 frames (demo/STORYBOARD.md): the real board on Larkspur's staged states
// (demo/larkspur.mjs), the title frames (fixture/t246/title.html) and the stills composed over the board captures
// (fixture/t246/compose.html). Runs on the PC (a headless browser):
//   node e2e/t246-capture.mjs <out> [dist]
// 1. <out>/app/: Larkspur's plant screen, before and after (fixture/t246/plant-*.html), 1200 x 800 at 2x: the look's images.
// 2. <out>/raw/: the board at 1440 x 810 at 8/3 (3840 x 2160), dark and light, at each step, D1's dialog with its
//    recommended option under the pointer (a pick sends at once), and L1's before/after slider.
// 3. <out>/stills/: the finished stills, 1920 x 1080, dark and light: line, board, question, look.
// 4. <out>/storyboard/: one 1920 x 1080 frame per beat (NN-<beat>.png), and storyboard.png, the sheet with each beat's line.
// Checks (PASS/FAIL lines, <out>/results.txt): no page errors, the launch page gone before every board frame, the
// dialog and the slider there, every frame written. Exits non-zero on a FAIL.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { accept } from '../../core/board/ws.mjs';
import { RECORDED, stateFor } from '../../demo/larkspur.mjs';

const [outArg, distArg = 'dist'] = process.argv.slice(2);
if (!outArg) { console.error('usage: t246-capture.mjs <out> [dist]'); process.exit(2); }
const out = path.resolve(outArg), dist = path.resolve(distArg);
const here = path.dirname(new URL(import.meta.url).pathname);
const t246 = path.join(here, 'fixture', 't246'), fonts = path.join(here, '..', 'node_modules', '@fontsource', 'inter', 'files');
for (const d of ['app', 'raw', 'stills', 'storyboard']) fs.mkdirSync(path.join(out, d), { recursive: true });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' };

// the lockup, as the launch page draws it (board/index.html), for the title frames
const index = fs.readFileSync(path.join(here, '..', 'index.html'), 'utf8');
const RING = /<svg class="rm-su-ring"[\s\S]*?<\/svg>/.exec(index)?.[0], WORD = /<svg class="rm-su-word"[\s\S]*?<\/svg>/.exec(index)?.[0];

// the state served, by step; times shifted so it reads as now
const shift = Date.now() - Date.parse(RECORDED);
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
const moved = v => (typeof v === 'string' && ISO.test(v) ? new Date(Date.parse(v) + shift).toISOString() : Array.isArray(v) ? v.map(moved) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, moved(x)])) : v);
let state = moved(stateFor('quiet'));
const sockets = new Set();

const send = (res, f) => { res.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream' }); fs.createReadStream(f).pipe(res); };
const server = http.createServer((req, res) => {
  const p = new URL(req.url, 'http://x'), name = decodeURIComponent(p.pathname);
  if (name === '/api/state') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify(state)); }
  if (name === '/api/file') {
    const f = path.join(out, 'app', path.basename(p.searchParams.get('path') ?? ''));
    if (!fs.existsSync(f)) { res.writeHead(404); return res.end(); }
    return send(res, f);
  }
  // an action (no frame sends one) answers ok with the state unchanged, so a stray one never draws an error banner
  if (name === '/api/action') { req.resume(); res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ ok: true, state })); }
  if (name.startsWith('/api/')) { res.writeHead(404); return res.end(); }
  if (name.startsWith('/fonts/')) return send(res, path.join(fonts, path.basename(name)));
  if (name.startsWith('/raw/')) return send(res, path.join(out, 'raw', path.basename(name)));
  if (name.startsWith('/frames/')) return send(res, path.join(out, 'storyboard', path.basename(name)));
  if (name.startsWith('/t246/')) {
    const f = path.join(t246, path.basename(name));
    if (!fs.existsSync(f)) { res.writeHead(404); return res.end(); }
    if (f.endsWith('title.html')) { res.writeHead(200, { 'content-type': 'text/html' }); return res.end(fs.readFileSync(f, 'utf8').replace('<!--RING-->', RING).replace('<!--WORD-->', WORD)); }
    return send(res, f);
  }
  const f = path.join(dist, name === '/' ? '/index.html' : name);
  if (!f.startsWith(dist) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) return send(res, path.join(dist, 'index.html'));
  send(res, f);
}).listen(0, '127.0.0.1');
server.on('upgrade', (req, socket) => {
  const c = new URL(req.url, 'http://x').pathname === '/api/live' ? accept(req, socket) : null;
  if (!c) return socket.destroy();
  sockets.add(c); c.onClose(() => sockets.delete(c));
  c.send(JSON.stringify({ type: 'state', state }));
});
setInterval(() => { for (const c of sockets) c.send(JSON.stringify({ type: 'pulse', live: null })); }, 3000).unref();
await new Promise(r => server.once('listening', r));
const base = `http://127.0.0.1:${server.address().port}`;

const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const lines = [], errors = [], pause = ms => new Promise(r => setTimeout(r, ms));
const log = l => { lines.push(l); console.log(l); };
const must = (ok, l) => log((ok ? 'PASS ' : 'FAIL ') + l);
const b = await chromium.launch({ executablePath: exe, headless: true, args: ['--hide-scrollbars', '--font-render-hinting=none'] });
const page = async (w, h, scale, theme) => {
  const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: scale, colorScheme: theme });
  const p = await ctx.newPage();
  p.on('pageerror', e => errors.push(`${theme} ${w}: ${e.message}`));
  return p;
};
const wrote = f => must(fs.existsSync(f) && fs.statSync(f).size > 10000, `wrote ${path.relative(out, f)}`);

try {
  // 1. the look's images: Larkspur's plant screen, before and after
  {
    const p = await page(1200, 800, 2, 'light');
    for (const n of ['before', 'after']) {
      await p.goto(`${base}/t246/plant-${n}.html`, { waitUntil: 'networkidle' }); await p.evaluate(() => document.fonts.ready); await pause(300);
      const f = path.join(out, 'app', `plant-${n}.png`); await p.screenshot({ path: f }); wrote(f);
    }
    await p.context().close();
  }

  // 2. the board: one fresh page per frame (the launch page holds a loop first, then wipes away)
  const focus = {}, ground = {};
  const board = async (step, mode, then) => {
    state = moved(stateFor(step));
    const p = await page(1440, 810, 8 / 3, mode);
    await p.goto(`${base}/?mode=${mode}`, { waitUntil: 'networkidle' });
    await p.locator('#rm-startup').waitFor({ state: 'detached', timeout: 30000 });
    await p.evaluate(() => document.fonts.ready); await pause(1800);
    must(!(await p.locator('#rm-startup').count()), `${step} ${mode}: the launch page has gone`);
    ground[mode] ??= await p.evaluate(() => getComputedStyle(document.body).backgroundColor);
    const name = then ? await then(p) : step;
    const f = path.join(out, 'raw', `${name}-${mode}.png`); await p.screenshot({ path: f }); wrote(f);
    await p.context().close();
  };
  const open = (p, id) => p.evaluate(id => dispatchEvent(new CustomEvent('rm-open', { detail: id })), id);
  /** The open dialog's panel, in % of the frame: the largest visible dialog-like box short of the whole page (a backdrop). */
  const box = p => p.evaluate(() => {
    const all = [...document.querySelectorAll('[role="dialog"], dialog[open], [aria-modal="true"]')].map(e => e.getBoundingClientRect())
      .filter(r => r.width > 100 && r.height > 100 && r.width < innerWidth * 0.9);
    const r = all.sort((a, b) => b.width * b.height - a.width * a.height)[0];
    const pc = (v, of) => Math.round((v / of) * 1000) / 10;
    return r ? { x: pc(r.x + r.width / 2, innerWidth), y: pc(r.y + r.height / 2, innerHeight),
      clip: [pc(r.x, innerWidth), pc(r.y, innerHeight), pc(r.width, innerWidth), pc(r.height, innerHeight)].join(',') } : null;
  });
  for (const mode of ['dark', 'light']) {
    for (const step of ['quiet', 'working', 'asked', 'look', 'merged']) await board(step, mode);
    await board('asked', mode, async p => {
      await open(p, 'D1'); await pause(1400);
      // the option's row (the first of its two buttons; the second is the small letter button)
      const opt = p.getByRole('button', { name: 'Option A: One note at 8:00' }).first();
      must(await opt.count() > 0, `asked ${mode}: D1's dialog shows its options`);
      // a pick answers at once (and leaves): the frame holds the moment before it, the recommended option under the pointer
      // no hover: in light the row's hover fill swallows the Recommended pill's (a board flaw, noted in the report)
      if (await opt.count()) { await p.evaluate(() => document.activeElement?.blur?.()); await p.mouse.move(2, 2); await pause(500); }
      const active = await p.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.tagName);
      must(!/Option B/.test(active ?? ''), `asked ${mode}: option b holds no focus (focus: ${active})`);
      focus[`question-${mode}`] = await box(p);
      must(!!focus[`question-${mode}`]?.clip, `asked ${mode}: the dialog's panel at ${focus[`question-${mode}`]?.clip}`);
      must(!!focus[`question-${mode}`], `asked ${mode}: D1's dialog is open`);
      return 'question';
    });
    await board('released', mode, async p => {
      await p.getByRole('tab', { name: /Releases/ }).click(); await pause(900);
      const earlier = p.getByRole('radio', { name: /Earlier releases/ }).or(p.getByRole('button', { name: /Earlier releases/ })).or(p.getByText(/Earlier releases/)).first();
      must(await earlier.count() > 0, `released ${mode}: Releases shows its Earlier releases control`);
      if (await earlier.count()) { await earlier.click(); await pause(900); }
      must(await p.getByText('v0.2.0').count() > 0, `released ${mode}: v0.2.0 shows on Releases`);
      await p.mouse.move(2, 2); await pause(300);
      return 'releases';
    });
    await board('look', mode, async p => {
      await open(p, 'L1'); await pause(1400);
      const thumb = p.locator('[data-thumb]').first();
      must(await thumb.count() > 0, `look ${mode}: L1's dialog shows its After thumbnail`);
      if (await thumb.count()) { await thumb.click(); await pause(1400); }
      must(await p.locator('[data-image-compare-slider]').count() > 0, `look ${mode}: the before/after slider is open`);
      await p.mouse.move(2, 2); await pause(400);
      return 'slider';
    });
  }

  // 3 and 4. the stills and the storyboard's frames, 1920 x 1080
  const frame = async (url, f, mode) => {
    const p = await page(1920, 1080, 1, mode);
    await p.goto(base + url, { waitUntil: 'networkidle' }); await p.evaluate(() => document.fonts.ready); await pause(400);
    await p.screenshot({ path: f }); wrote(f); await p.context().close();
  };
  const title = (scene, mode) => `/t246/title.html?scene=${scene}&mode=${mode}`;
  const compose = (img, mode, o = {}) => `/t246/compose.html?${new URLSearchParams({ img: `/raw/${img}-${mode}.png`, mode, ground: ground[mode] ?? '', ...o })}`;
  /** The question: the asked board (D1's card in Your work) dimmed and blurred behind D1's dialog, pushed in on it. */
  const question = mode => { const q = focus[`question-${mode}`];
    return compose('question', mode, q?.clip ? { bg: `/raw/asked-${mode}.png`, clip: q.clip, zoom: 1.1, x: q.x, y: q.y } : {}); };
  const CAP4 = 'Your ideas become cards. The team picks them up.';
  for (const mode of ['dark', 'light']) {
    await frame(title('line', mode), path.join(out, 'stills', `1-line-${mode}.png`), mode);
    await frame(compose('asked', mode, { layout: 'inset', caption: CAP4 }), path.join(out, 'stills', `2-board-${mode}.png`), mode);
    await frame(question(mode), path.join(out, 'stills', `3-question-${mode}.png`), mode);
    await frame(compose('slider', mode), path.join(out, 'stills', `4-look-${mode}.png`), mode);
  }
  const BEATS = [
    ['01-open', '0:00–0:05.5', 'Open', 'The ring rides its launch loop and settles; the word mark fades up under it.', title('open', 'dark')],
    ['02-line', '0:05.5–0:10.9', 'The line', 'The lockup eases up and quiets; the line fades in, a phrase at a time.', title('line', 'dark')],
    ['03-quiet', '0:10.9–0:16.4', 'The board, quiet', 'The board\'s own wipe uncovers Larkspur: Ideas full. The window eases up to fill the frame.', compose('quiet', 'dark', { layout: 'inset' })],
    ['04-alive', '0:16.4–0:32.7', 'The board comes alive', 'Cards move to Queued, then In progress as eng1–eng3 take them; dashes fill. Pan right, push in on eng1.', compose('working', 'dark', { layout: 'inset', caption: CAP4 })],
    ['05-question', '0:32.7–0:43.6', 'A question', 'D1 arrives in Your work; its dialog; One note at 8:00 picked, Send; the card leaves.', question('dark')],
    ['06-look', '0:43.6–0:54.5', 'A look', 'L1 opens to its slider; the divider sweeps 80% → 20% → 50%, the plant screen before and after.', compose('slider', 'dark')],
    ['07-light', '0:54.5–1:00.0', 'Light', 'A hard cut on a bar to the board in light: L1 waits in Your work; Good is chosen.', compose('look', 'light', { layout: 'inset' })],
    ['08-team', '1:00.0–1:13.6', 'The team, for real', 'The real run\'s four windows (stand-in shown). A slow drift; one tile fills the frame as a member commits.', '/t246/terminal.html'],
    ['09-release', '1:13.6–1:24.5', 'Merge and release', 'Merges land in the PM\'s log; cut to Releases: v0.2.0 at the top, its lines, cost and time. Ease in on the release row.', compose('releases', 'dark', { layout: 'inset', caption: 'Merged. Released.' })],
    ['10-close', '1:24.5–1:30.0', 'Close', 'The board fades to the ground; the lockup returns with the address under it. Hold to the music\'s end.', title('close', 'dark')],
  ];
  for (const [id, , , , url] of BEATS) await frame(url, path.join(out, 'storyboard', `${id}.png`), url.includes('mode=light') ? 'light' : 'dark');
  // the sheet: two beats a row, each frame with its time, name and motion line
  const sheet = `<!doctype html><meta charset="utf-8"><style>
    @font-face { font-family: 'Inter'; font-weight: 400; src: url('/fonts/inter-latin-400-normal.woff2'); }
    @font-face { font-family: 'Inter'; font-weight: 600; src: url('/fonts/inter-latin-600-normal.woff2'); }
    body { margin: 0; padding: 64px; width: 1792px; background: #f2f2f2; color: #1d1b19; font-family: 'Inter', sans-serif; -webkit-font-smoothing: antialiased; }
    h1 { font-size: 34px; font-weight: 600; letter-spacing: -0.02em; margin: 0 0 6px; } p.sub { margin: 0 0 40px; color: #6b6b70; font-size: 18px; }
    .g { display: grid; grid-template-columns: 1fr 1fr; gap: 44px 40px; }
    img { width: 100%; display: block; border-radius: 10px; box-shadow: 0 0 0 1px rgba(0,0,0,0.08); }
    .m { margin-top: 14px; font-size: 18px; } .m b { font-weight: 600; } .m span { color: #6b6b70; margin-right: 10px; font-variant-numeric: tabular-nums; }
    .l { margin-top: 4px; font-size: 16px; color: #4a4846; line-height: 1.45; }
  </style><h1>Ringmaster · the trailer's storyboard</h1><p class="sub">90 s, cut to the designer's track · Larkspur, the made-up project · round 1</p><div class="g">${
    BEATS.map(([id, t, n, l]) => `<div><img src="/frames/${id}.png"><div class="m"><span>${t}</span><b>${n}</b></div><div class="l">${l}</div></div>`).join('')}</div>`;
  fs.writeFileSync(path.join(out, 'storyboard', 'sheet.html'), sheet);
  {
    const p = await page(1920, 1080, 1, 'light');
    await p.goto(`${base}/frames/sheet.html`, { waitUntil: 'networkidle' }); await p.evaluate(() => document.fonts.ready); await pause(500);
    const f = path.join(out, 'storyboard', 'storyboard.png'); await p.screenshot({ path: f, fullPage: true }); wrote(f);
    await p.context().close();
  }
} catch (e) {
  must(false, `the run threw: ${e.stack ?? e}`);
} finally {
  must(errors.length === 0, `no page errors${errors.length ? ': ' + errors.join(' | ') : ''}`);
  fs.writeFileSync(path.join(out, 'results.txt'), lines.join('\n') + '\n');
  await b.close(); server.close();
  process.exit(lines.some(l => l.startsWith('FAIL')) ? 1 : 0);
}
