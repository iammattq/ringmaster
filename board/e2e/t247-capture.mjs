#!/usr/bin/env node
// T247: the README's pictures, all from the fixture's sample project (fixture/state.json: invented, no real names), in the
// board's default mode (dark). Run by t247-pc.sh:
//   node e2e/t247-capture.mjs <out> <dist>
// Into <out>:
//   board-1440.png   Build and Deploy at 1440 x 900: For you, then the Flow map;
//   decide-1440.png  For you's decide D12 open in its dialog, at 900 high and the first width down from 1440 where no line
//                    of the board behind is cut by the dialog's top or bottom edge;
//   look-1440.png    the look L7 open on its before/after slider: a pair made here (look-before.png, look-after.png: a
//                    sign-up hero, same layout, restyled), centred so the divider splits the change;
//   phone-402.png    the board at 402 x 874 (an iPhone's user agent, touch): the same;
//   launch/f000.png… the launch loop (index.html's startup page), one loop frame by frame at 25 fps: the loop pinned at
//                    each frame's time (window.rmSuAt), starting with the ring drawn (START), so the last frame runs
//                    into the first; framed close on the mark.
// The fixture's state is patched in memory only (the files stay as the other checks read them): the watchdog's alarm
// gone, so For you leads with a decide; the PM at work; every queued card with a category; L7 on this script's pair; the
// sentence over the map worked out from the rest, as the server does it. The map's history is served empty.
// Each shot waits for the startup page to leave and the fonts to load; exits non-zero on a page error or a missing frame.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { nowLine } from '../../core/board/now-line.mjs';
import { accept } from '../../core/board/ws.mjs';

const [outArg, distArg] = process.argv.slice(2);
if (!outArg || !distArg) { console.error('usage: t247-capture.mjs <out> <dist>'); process.exit(2); }
const out = path.resolve(outArg), dist = path.resolve(distArg);
fs.mkdirSync(path.join(out, 'launch'), { recursive: true });
const here = path.dirname(new URL(import.meta.url).pathname);
const FILES = [out, path.join(here, 'fixture')];
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };

// the fixture's times, shifted to read as now (fixture-server.mjs's rule)
const raw = JSON.parse(fs.readFileSync(path.join(here, 'fixture', 'state.json'), 'utf8'));
const shift = Date.now() - Date.parse(raw.recordedAt);
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
const moved = v => (typeof v === 'string' && ISO.test(v) ? new Date(Date.parse(v) + shift).toISOString() : Array.isArray(v) ? v.map(moved) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, moved(x)])) : v);
const state = moved(raw);
state.watch.runs = [];
state.pm = { state: 'working', since: Date.now() - 4 * 60_000, tokens: null, cost: null };
for (const c of state.next) if (!c.category) { c.category = 'feature'; state.categories.of[c.id] = 'feature'; }
Object.assign(state.queue.look.find(l => l.id === 'L7'), {
  title: 'Sign-up hero, restyled',
  what: 'The sign-up hero restyled: the product name in teal, a deeper ground, and the button a teal pill. Same layout and copy. Drag the divider to compare.',
  screenshot: 'look-after.png', target: 'look-before.png',
});

state.watch.at = new Date().toISOString();
state.nowLine = nowLine({ project: state.project.name, progress: state.progress, next: state.next, inReview: state.inReview, waiting: state.waiting, holders: state.holders, watch: state.watch, landing: state.landing, now: Date.now() });

const server = http.createServer((req, res) => {
  const p = new URL(req.url, 'http://x');
  if (p.pathname === '/api/state') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify(state)); }
  if (p.pathname === '/api/file') {
    const name = path.basename(p.searchParams.get('path') ?? '');
    const f = FILES.map(d => path.join(d, name)).find(x => fs.existsSync(x));
    if (!f) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream' }); return fs.createReadStream(f).pipe(res);
  }
  if (p.pathname === '/api/flow') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end('{"cards":{},"last":null}'); }
  if (p.pathname.startsWith('/api/')) { res.writeHead(404); return res.end(); }
  const f = path.join(dist, decodeURIComponent(p.pathname).replace(/^\/$/, '/index.html'));
  if (!f.startsWith(dist) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
}).listen(0, '127.0.0.1');
server.on('upgrade', (req, socket) => {
  const c = new URL(req.url, 'http://x').pathname === '/api/live' ? accept(req, socket) : null;
  if (!c) return socket.destroy();
  c.send(JSON.stringify({ type: 'state', state }));
});
await new Promise(r => server.once('listening', r));
const base = `http://127.0.0.1:${server.address().port}/?mode=dark&tab=project`;

const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
const errors = [], made = [], pause = ms => new Promise(r => setTimeout(r, ms));
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const b = await chromium.launch({ executablePath: exe, headless: true });

const page = async (w, h, tag) => {
  const phone = w < 600;
  const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, colorScheme: 'dark', ...(phone ? { isMobile: true, hasTouch: true, userAgent: IPHONE } : {}) });
  const p = await ctx.newPage();
  p.on('pageerror', e => errors.push(`${tag}: ${e.message}`));
  return { ctx, p };
};
/** The board under no launch screen, its fonts and images in. */
const ready = async p => {
  await p.locator('#rm-startup').waitFor({ state: 'detached', timeout: 20000 });
  await p.evaluate(() => document.fonts.ready);
  await p.waitForLoadState('networkidle');
  await pause(1500);
};
const shot = async (p, name) => { await p.screenshot({ path: path.join(out, name) }); made.push(name); };
const openItem = async (p, id) => { await p.evaluate(id => dispatchEvent(new CustomEvent('rm-open', { detail: id })), id); await pause(1500); };

/** The look's pair: one hero, before and after the restyle, same layout, copy and type (every line sits at the same
 *  place), only the colours and the button's shape change; centred, so the slider's divider at the middle splits the
 *  heading and the button. */
const HERO = after => `<!doctype html><meta charset="utf-8"><style>
  html,body{margin:0;height:100%}
  body{display:flex;align-items:center;justify-content:center;font-family:Inter,'Helvetica Neue',Arial,sans-serif;
    background:${after ? 'radial-gradient(120% 90% at 50% 0%,#17343a 0%,#0e1a22 55%,#0b1117 100%)' : '#1b2129'};color:#e9eef2}
  main{text-align:center;max-width:1100px;padding:0 60px}
  .eyebrow{font-size:22px;letter-spacing:.18em;text-transform:uppercase;color:${after ? '#5fd3c2' : '#8a96a3'};margin:0 0 28px}
  h1{margin:0;font-size:96px;line-height:1.05;letter-spacing:-0.02em;font-weight:700}
  h1 em{font-style:normal;${after ? 'background:linear-gradient(90deg,#5fd3c2,#8be8a8);-webkit-background-clip:text;background-clip:text;color:transparent' : ''}}
  p{font-size:32px;line-height:1.4;color:${after ? '#b5c3cc' : '#9aa5b1'};margin:32px auto 56px;max-width:820px}
  a{display:inline-block;font-size:30px;font-weight:600;text-decoration:none;padding:24px 60px;
    border-radius:${after ? '999px' : '4px'};color:${after ? '#06201c' : '#e9eef2'};
    background:${after ? 'linear-gradient(180deg,#6fe0cf,#3fbfad)' : '#3a4450'};${after ? 'box-shadow:0 18px 50px -12px rgba(63,191,173,.65)' : ''}}
</style><main><div class="eyebrow">sample-app</div><h1>Welcome to <em>sample-app</em></h1>
<p>Plan, track and ship with your team. Three steps and you're in.</p><a href="#">Get started →</a></main>`;

try {
  // the look's pair, made here: 1600 x 1000
  {
    const ctx = await b.newContext({ viewport: { width: 1600, height: 1000 } });
    const p = await ctx.newPage();
    for (const [name, a] of [['look-before.png', false], ['look-after.png', true]]) {
      await p.setContent(HERO(a)); await p.evaluate(() => document.fonts.ready); await pause(300);
      await p.screenshot({ path: path.join(out, name) }); made.push(name);
    }
    await ctx.close();
  }
  // the whole board, a decide open, a look's slider: 1440 x 900
  {
    const { ctx, p } = await page(1440, 900, 'desktop');
    await p.goto(base, { waitUntil: 'networkidle' }); await ready(p);
    await shot(p, 'board-1440.png');
    await openItem(p, 'D12');
    // a width where the dialog's top and bottom edges cut no line of text behind it, nor sit against one (a sliver of a
    // title reads as broken)
    let fit = 0;
    for (let w = 1440; w >= 1280 && !fit; w -= 20) {
      await p.setViewportSize({ width: w, height: 900 }); await pause(700);
      const cut = await p.evaluate(() => {
        // the window itself: the widest box round its text field that isn't as wide as the page (+'s own is there too, folded)
        let w = [...document.querySelectorAll('[role="dialog"] textarea')].sort((a, b) => b.offsetWidth - a.offsetWidth)[0];
        while (w?.parentElement && w.parentElement.getBoundingClientRect().width < innerWidth * 0.9) w = w.parentElement;
        const d = w?.getBoundingClientRect();
        if (!d) return ['no dialog'];
        const ROOM = 12, hits = [], walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        for (let n = walk.nextNode(); n; n = walk.nextNode()) {
          if (!n.textContent.trim() || n.parentElement.closest('[role="dialog"]')) continue;
          const r = document.createRange(); r.selectNodeContents(n);
          // the map's words are SVG, whose text a Range finds no box for
          for (const q of n.parentElement instanceof SVGElement ? [n.parentElement.getBoundingClientRect()] : r.getClientRects()) {
            if (q.right <= d.left || q.left >= d.right) continue;
            if ((q.top < d.top && q.bottom > d.top - ROOM) || (q.top < d.bottom + ROOM && q.bottom > d.bottom)) hits.push(n.textContent.trim().slice(0, 30));
          }
        }
        return hits;
      });
      if (!cut.length) fit = w; else console.log(`decide at ${w}: cut ${JSON.stringify(cut)}`);
    }
    if (!fit) errors.push('decide: no width from 1440 to 1280 leaves the dialog clear');
    else console.log(`decide: clear at ${fit} x 900`);
    await shot(p, 'decide-1440.png');
    for (let i = 0; i < 3; i++) { await p.keyboard.press('Escape'); await pause(400); }
    await p.setViewportSize({ width: 1440, height: 900 }); await pause(700);
    await openItem(p, 'L7');
    await p.locator('[data-thumb]').first().click(); await pause(1500);
    if (!(await p.locator('[data-image-compare-slider]').count())) errors.push('look: the slider did not open');
    await shot(p, 'look-1440.png');
    await ctx.close();
  }
  // the phone: 402 x 874
  {
    const { ctx, p } = await page(402, 874, 'phone');
    await p.goto(base, { waitUntil: 'networkidle' }); await ready(p);
    await shot(p, 'phone-402.png');
    await ctx.close();
  }
  // the launch loop: the state never answers so the page stays; the connecting line (shown after a second, while the
  // board waits) is kept off, as on a normal open the board arrives first
  {
    const { ctx, p } = await page(1440, 900, 'launch');
    await p.route('**/api/state**', () => {});
    await p.route('**/api/live**', () => {});
    await p.addInitScript(() => { window.rmSuAt = 0; });
    await p.goto(base, { waitUntil: 'domcontentloaded' });
    await p.locator('#rm-startup .rm-su-ring').waitFor();
    await p.evaluate(() => document.fonts.ready);
    await pause(1500);
    await p.evaluate(() => { const s = document.getElementById('rm-startup'); s.removeAttribute('data-late'); s.querySelector('.line').style.display = 'none'; });
    const box = await p.locator('#rm-startup .mark').boundingBox();
    // 16:9 around the mark, wide enough for both tunnels' mouths (the word mark's edges)
    const W = 400, H = 225, cx = box.x + box.width / 2, cy = box.y + box.height / 2;
    const clip = { x: Math.round(cx - W / 2), y: Math.round(cy - H / 2), width: W, height: H };
    // START: the middle of the loop's hold (1500-2500: the line fills the ring, the still logo), so the GIF's first frame,
    // the one shown before it plays, is the whole mark; the last frame is one step before it
    const LOOP = 4200, START = 2000, FPS = 25, N = Math.round((LOOP / 1000) * FPS);
    for (let i = 0; i < N; i++) {
      await p.evaluate(t => { window.rmSuAt = t; return new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))); }, (START + (i * LOOP) / N) % LOOP);
      await p.screenshot({ path: path.join(out, 'launch', `f${String(i).padStart(3, '0')}.png`), clip });
    }
    made.push(`launch/f000-f${String(N - 1).padStart(3, '0')}.png (${N} frames, ${FPS} fps, clip ${W}x${H} css at 2x)`);
    await ctx.close();
  }
} catch (e) { errors.push(String(e?.stack ?? e)); }
finally { await b.close(); server.close(); }

for (const m of made) console.log(`MADE ${m}`);
for (const e of errors) console.log(`ERROR ${e}`);
process.exit(errors.length ? 1 : 0);
