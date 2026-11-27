#!/usr/bin/env node
// T208: the launch screen holds one loop, then wipes to the board, on a built board against a stand-in server whose
// /api/state answers at once, is held until the check lets it go, or fails; at 402 x 874 (touch, 3x) and 1440 x 900 (2x),
// dark and light:
//   - the pair: the board 7 s after load on both sides (fast load; the page gone on both):
//     left-<width>-<mode>-<side>.png (main's page for the before: its 240 ms fade the moment the state arrives);
//   - after only: a fast load leaves one whole loop from the loop's start (4200 ms since T210), the board drawn under it before it
//     goes, the page removed after the wipe (600 ms); a slow load (the state let go at 6 s) leaves at the end of the loop
//     in progress (8800 ms); Reduce Motion leaves at once with the fade; an error keeps the page with its note;
//   - a frame strip of the wipe (0, 150, 300, 450, 600 ms of it: the animation paused and pinned, the page kept), and a
//     recording of a fast load (webm, and a gif with ffmpeg); the strip again in WebKit (iPhone emulation, 402).
//   node e2e/t208-capture.mjs <dist> <out> [before]
// PASS/FAIL lines; exits non-zero on a FAIL or a page error (after only).
import { chromium, devices, webkit } from 'playwright-core';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const [distArg, outArg, which] = process.argv.slice(2);
if (!distArg || !outArg) { console.error('usage: t208-capture.mjs <dist> <out> [before]'); process.exit(2); }
const before = which === 'before', side = before ? 'before' : 'after';
const out = path.resolve(outArg), dist = path.resolve(distArg);
fs.mkdirSync(out, { recursive: true });
const here = path.dirname(new URL(import.meta.url).pathname);
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };

const raw = JSON.parse(fs.readFileSync(path.join(here, 'fixture', 'state.json'), 'utf8'));
const shift = Date.now() - Date.parse(raw.recordedAt);
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
const moved = v => (typeof v === 'string' && ISO.test(v) ? new Date(Date.parse(v) + shift).toISOString() : Array.isArray(v) ? v.map(moved) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, moved(x)])) : v);
const state = moved(raw);

// the state's answer: 'ok', 'hold' (waits until let go) or 'fail' (a 503)
let answer = 'ok';
const held = new Set();
const letGo = () => { answer = 'ok'; for (const res of held) send(res); held.clear(); };
const send = res => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(state)); };
const server = http.createServer((req, res) => {
  const p = new URL(req.url, 'http://x');
  if (p.pathname === '/api/state') {
    if (answer === 'hold') return void held.add(res);
    if (answer === 'fail') { res.writeHead(503); return res.end(); }
    return send(res);
  }
  if (p.pathname.startsWith('/api/')) { res.writeHead(404); return res.end(); }
  const f = path.join(dist, decodeURIComponent(p.pathname).replace(/^\/$/, '/index.html'));
  if (!f.startsWith(dist) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
}).listen(0, '127.0.0.1');
server.on('upgrade', (_, socket) => socket.destroy());
await new Promise(r => server.once('listening', r));
const base = `http://127.0.0.1:${server.address().port}/`;
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const pause = ms => new Promise(r => setTimeout(r, ms));
const ffmpeg = spawnSync('ffmpeg', ['-version']).status === 0;
const LOOP = 4200, WIPE = 600, FADE = 240, PAIR_AT = 7000;
const STRIP = [0, 150, 300, 450, 600];
const results = [], errors = [];
const check = (ok, line) => { if (!before) results.push(`${ok ? 'PASS' : 'FAIL'} ${line}`); };
const b = await chromium.launch({ executablePath: exe, headless: true });

const SIZES = [
  { width: 402, height: 874, phone: true },
  { width: 1440, height: 900, phone: false },
];
const context = (size, extra = {}) => b.newContext({
  viewport: { width: size.width, height: size.height }, deviceScaleFactor: size.phone ? 3 : 2,
  hasTouch: size.phone, isMobile: size.phone, ...extra,
});
/** Before any script: note (on performance.now()'s clock) when the page starts leaving, when it's removed, and whether
 *  the board had drawn by the leave. */
const watch = () => {
  window.rmT208 = {};
  new MutationObserver(() => {
    const s = document.getElementById('rm-startup'), w = window.rmT208;
    if (s && s.hasAttribute('data-leaving') && w.leaving === undefined) { w.leaving = performance.now(); w.cardsAtLeave = document.querySelectorAll('#root .card').length; }
    if (!s && w.removed === undefined && w.seen) w.removed = performance.now();
    if (s) w.seen = true;
  }).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-leaving'] });
};
const timings = p => p.evaluate(() => ({ ...window.rmT208 }));
const near = (a, c, by) => Math.abs(a - c) <= by;

/** The share of pixels two same-size PNGs (base64) differ in by more than 24 on any channel. */
async function diff(x, y) {
  const dp = await b.newPage();
  const n = await dp.evaluate(async ([x, y]) => {
    const load = async src => { const i = new Image(); i.src = 'data:image/png;base64,' + src; await i.decode(); return i; };
    const [a, c] = await Promise.all([load(x), load(y)]);
    const px = i => { const cv = document.createElement('canvas'); cv.width = i.width; cv.height = i.height; const g = cv.getContext('2d'); g.drawImage(i, 0, 0); return g.getImageData(0, 0, i.width, i.height).data; };
    const p = px(a), q = px(c);
    let off = 0;
    for (let k = 0; k < p.length; k += 4) if (Math.abs(p[k] - q[k]) > 24 || Math.abs(p[k + 1] - q[k + 1]) > 24 || Math.abs(p[k + 2] - q[k + 2]) > 24) off++;
    return off / (p.length / 4);
  }, [x, y]);
  await dp.close();
  return n;
}
const pct = n => `${(n * 100).toFixed(2)}%`;

/** The wipe as a strip in a context (closed after): a fast load, the page kept and its wipe paused, pinned at each of
 *  STRIP's frames; checks it's one animation with the mask on, and at 300 ms the left quarter is the board (as at 600)
 *  and the right quarter still the page (as at 0). */
async function strip(ctx, size, mode, tag) {
  answer = 'ok';
  const p = await ctx.newPage(); p.on('pageerror', e => errors.push(`${tag} strip: ${e.message}`));
  await p.addInitScript(() => {
    document.addEventListener('DOMContentLoaded', () => {
      const s = document.getElementById('rm-startup');
      s.remove = () => {};
      new MutationObserver(() => { if (s.hasAttribute('data-leaving')) { for (const a of s.getAnimations()) a.pause(); window.rmT208Paused = true; } })
        .observe(s, { attributes: true, attributeFilter: ['data-leaving'] });
    });
  });
  await p.goto(base + `?mode=${mode}`, { waitUntil: 'load' });
  await p.waitForFunction(() => window.rmT208Paused, null, { timeout: LOOP + 3000 });
  const shots = [], q = Math.round(size.width / 4), edges = {};
  for (const ms of STRIP) {
    const n = await p.evaluate(ms => new Promise(r => {
      const s = document.getElementById('rm-startup'), a = s.getAnimations(), cs = getComputedStyle(s);
      for (const x of a) { x.pause(); x.currentTime = ms; }
      requestAnimationFrame(() => requestAnimationFrame(() => r({ n: a.length, mask: cs.maskImage || cs.webkitMaskImage || '' })));
    }), ms);
    if (ms === 0) check(n.n === 1 && n.mask.includes('linear-gradient'), `${tag}: the leave is one animation (the wipe), the mask on: ${n.n}, ${n.mask.slice(0, 40)}`);
    if (ms === 0 || ms === 300 || ms === 600) edges[ms] = {
      left: (await p.screenshot({ clip: { x: 0, y: 0, width: q, height: size.height } })).toString('base64'),
      right: (await p.screenshot({ clip: { x: size.width - q, y: 0, width: q, height: size.height } })).toString('base64'),
    };
    shots.push({ ms, src: 'data:image/png;base64,' + (await p.screenshot()).toString('base64') });
  }
  const [l, r, moved] = [await diff(edges[300].left, edges[600].left), await diff(edges[300].right, edges[0].right), await diff(edges[0].left, edges[600].left)];
  check(l < 0.02 && r < 0.02 && moved > 0.05,
    `${tag}: at 300 ms the left quarter is the board (${pct(l)} off the 600 ms frame) and the right quarter still the page (${pct(r)} off the 0 ms frame; the board against the page: ${pct(moved)})`);
  await ctx.close();
  const bg = mode === 'dark' ? '#09090a' : '#ffffff', fg = mode === 'dark' ? '#8a8a8f' : '#77777c', line = mode === 'dark' ? '#333' : '#ddd';
  const w = size.phone ? size.width : 720, h = Math.round(w * size.height / size.width);
  const sp = await b.newPage({ viewport: { width: 5 * (w + 12) + 24, height: h + 80 } });
  await sp.setContent(`<style>body{margin:0;background:${bg}}#s{display:flex;gap:12px;padding:12px;width:max-content;font:12px system-ui;color:${fg}}
    figure{margin:0}figcaption{padding:0 0 6px}img{width:${w}px;height:${h}px;display:block;outline:1px solid ${line}}</style>
    <div id="s">${shots.map(s => `<figure><figcaption>${tag.startsWith('webkit') ? 'WebKit · ' : ''}wipe ${s.ms} ms</figcaption><img src="${s.src}"></figure>`).join('')}</div>`);
  await sp.waitForFunction(() => [...document.images].every(i => i.complete));
  await sp.locator('#s').screenshot({ path: `${out}/wipe-strip-${tag}.png` });
  await sp.close();
}

for (const size of SIZES) {
  for (const mode of ['dark', 'light']) {
    const tag = `${size.width}-${mode}`, url = base + `?mode=${mode}`;

    // 1. a fast load: the pair (the board just after the page has left); after: the timing, the board under it; recorded
    {
      answer = 'ok';
      const ctx = await context(size, before ? {} : { recordVideo: { dir: `${out}/raw-${tag}`, size: { width: size.width, height: size.height } } });
      const p = await ctx.newPage(); p.on('pageerror', e => errors.push(`${tag} fast: ${e.message}`));
      await p.addInitScript(watch);
      // the loop's start, kept before the page (and its attribute) goes
      await p.addInitScript(() => { document.addEventListener('DOMContentLoaded', () => { window.rmT208.start = Number(document.getElementById('rm-startup')?.getAttribute('data-loop-start')); }); });
      const went = Date.now();
      await p.goto(url, { waitUntil: 'load' });
      await p.waitForSelector('#rm-startup', { state: 'detached', timeout: LOOP + WIPE + 3000 }).catch(() => {});
      // the pair at the same time after load on both sides (main's page leaves at once, the branch's after a loop), so
      // the board's own time-driven lines (the offline notice, the header) match
      await pause(Math.max(300, PAIR_AT - (Date.now() - went)));
      await p.screenshot({ path: `${out}/left-${tag}-${side}.png` });
      if (!before) {
        const t = await timings(p);
        const at = t.leaving - t.start;
        check(near(at, LOOP, 80), `${tag}: fast load: leaves one whole loop from the loop's start (${at.toFixed(0)} ms)`);
        check(t.cardsAtLeave > 0, `${tag}: fast load: the board drawn under the page before it leaves (${t.cardsAtLeave} cards)`);
        check(near(t.removed - t.leaving, WIPE, 80), `${tag}: the page removed after the wipe (${(t.removed - t.leaving).toFixed(0)} ms)`);
      }
      const video = p.video();
      await ctx.close();
      if (video) {
        const rawFile = await video.path(), file = `${out}/load-${tag}.webm`;
        if (!ffmpeg) fs.renameSync(rawFile, file);
        else {
          const cut = spawnSync('ffmpeg', ['-y', '-v', 'error', '-i', rawFile, '-c:v', 'libvpx-vp9', '-b:v', '0', '-crf', '30', file]);
          const gif = spawnSync('ffmpeg', ['-y', '-v', 'error', '-i', rawFile, '-vf',
            `fps=25,scale=${Math.min(size.width, 720)}:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=64[p];[b][p]paletteuse`, file.replace(/\.webm$/, '.gif')]);
          check(cut.status === 0 && gif.status === 0, `${tag}: load-${tag}.webm and .gif`);
        }
        fs.rmSync(`${out}/raw-${tag}`, { recursive: true, force: true });
      }
    }
    if (before) continue;

    // 2. a slow load: the state let go 6 s in, during the second loop: leaves at its end (8800 ms)
    {
      answer = 'hold';
      const ctx = await context(size);
      const p = await ctx.newPage(); p.on('pageerror', e => errors.push(`${tag} slow: ${e.message}`));
      await p.addInitScript(watch);
      await p.goto(url, { waitUntil: 'load' });
      const start = await p.evaluate(() => Number(document.getElementById('rm-startup').getAttribute('data-loop-start')));
      await p.evaluate(s => new Promise(r => setTimeout(r, Math.max(0, s + 6000 - performance.now()))), start);
      letGo();
      await p.waitForSelector('#rm-startup', { state: 'detached', timeout: LOOP + WIPE + 3000 }).catch(() => {});
      const t = await timings(p), at = t.leaving - start;
      check(near(at, 2 * LOOP, 80), `${tag}: slow load (ready at 6000 ms): leaves at the end of the loop in progress (${at.toFixed(0)} ms)`);
      check(t.cardsAtLeave > 0, `${tag}: slow load: the board drawn under the page before it leaves`);
      await ctx.close();
    }

    // 3. Reduce Motion: no loop, so the page leaves as soon as the state arrives, with the fade
    {
      answer = 'hold';
      const ctx = await context(size, { reducedMotion: 'reduce' });
      const p = await ctx.newPage(); p.on('pageerror', e => errors.push(`${tag} reduce: ${e.message}`));
      await p.addInitScript(watch);
      await p.goto(url, { waitUntil: 'load' });
      await pause(500);
      const ready = await p.evaluate(() => performance.now());
      letGo();
      await p.waitForSelector('#rm-startup', { state: 'detached', timeout: 3000 }).catch(() => {});
      const t = await timings(p);
      check(t.leaving - ready < 400, `${tag}: Reduce Motion: leaves at once (${(t.leaving - ready).toFixed(0)} ms after the state)`);
      check(near(t.removed - t.leaving, FADE, 80), `${tag}: Reduce Motion: removed after the fade (${(t.removed - t.leaving).toFixed(0)} ms)`);
      await ctx.close();
    }

    // 4. the wipe as a strip: a fast load, the page kept and its wipe paused, pinned at each frame
    await strip(await context(size), size, mode, tag);
  }
}

// 4b. the wipe in WebKit (iPhone emulation, 402): the -webkit-mask on iOS's engine
if (!before) {
  let wk;
  try { wk = await webkit.launch({ headless: true }); } catch (e) { results.push(`FAIL webkit: no launch (${e.message.split('\n')[0]})`); }
  if (wk) {
    const size = SIZES[0];
    for (const mode of ['dark', 'light']) {
      const ctx = await wk.newContext({ ...devices['iPhone 15 Pro'], viewport: { width: size.width, height: size.height }, deviceScaleFactor: 3 });
      await strip(ctx, size, mode, `webkit-${size.width}-${mode}`);
    }
    await wk.close();
  }
}

// 5. an error before the first state: the page stays, with its note (as before T208)
if (!before) {
  answer = 'fail';
  const ctx = await context(SIZES[1]);
  const p = await ctx.newPage();
  await p.goto(base + '?mode=dark', { waitUntil: 'load' });
  await pause(LOOP + 2000);
  const s = await p.evaluate(() => { const e = document.getElementById('rm-startup'); return e && { leaving: e.hasAttribute('data-leaving'), note: e.querySelector('.note')?.textContent ?? '' }; });
  await p.screenshot({ path: `${out}/error-1440-dark.png` });
  check(!!s && !s.leaving && s.note.length > 0, `an error before the first state: the page stays with its note (${JSON.stringify(s)})`);
  await ctx.close();
}

await b.close(); server.close();
if (!before) for (const e of errors) results.push('FAIL page error: ' + e);
else for (const e of errors) results.push('(before) page error: ' + e);
results.push(`t208-capture (${side}): ${out}`);
console.log(results.join('\n'));
process.exit(results.some(r => r.startsWith('FAIL')) ? 1 : 0);
