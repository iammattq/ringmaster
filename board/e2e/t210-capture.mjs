#!/usr/bin/env node
// T210 (D-T218read): the launch loop comes out of a soft tunnel by the word mark's left edge, rides one roller-coaster
// loop up into the ring, pauses, rides it down and goes into a soft tunnel by the word mark's right edge,
// not across the screen; on a built board against a stand-in server whose /api/state is held (or, for the leave,
// answers at once), at 402 x 874 (touch, 3x)
// and 1440 x 900 (2x), dark and light:
//   - the pair: the loop pinned mid-emerge (rmSuAt 350 ms), the whole screen: emerge-<width>-<mode>-<side>.png (the
//     before is main with T208, the same script: its line on its way in from the screen's left edge);
//   - after only: every 50 ms of a loop (pinned), the ink on screen (read from a screenshot) stays between the tunnels'
//     mouths (40 of the ring's units either side of its centre), never near the screen's edges, and never reaches the
//     word; the hold is the still ring; Reduce Motion: the still ring, never moved, no gradient (reduce-<tag>.png);
//     a fast load's wipe (T208) starts one whole loop (4200 ms) from the loop's start, the line in the right tunnel;
//   - a frame strip of one loop every 100 ms (D-T218read: riding up out of the left tunnel and round the loop, the
//     pause as the ring, riding down round it and into the right tunnel), pinned; two loops recorded at full speed and
//     one at a quarter (webm, and a gif with ffmpeg).
//   node e2e/t210-capture.mjs <dist> <out> [before]
// PASS/FAIL lines; exits non-zero on a FAIL or a page error (after only).
import { chromium } from 'playwright-core';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const [distArg, outArg, which] = process.argv.slice(2);
if (!distArg || !outArg) { console.error('usage: t210-capture.mjs <dist> <out> [before]'); process.exit(2); }
const before = which === 'before', side = before ? 'before' : 'after';
const out = path.resolve(outArg), dist = path.resolve(distArg);
fs.mkdirSync(out, { recursive: true });
const here = path.dirname(new URL(import.meta.url).pathname);
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };

// the state: held (the launch page stays), or answered at once for the leave's check
const state = fs.readFileSync(path.join(here, 'fixture', 'state.json'), 'utf8');
let hold = true;
const server = http.createServer((req, res) => {
  const p = new URL(req.url, 'http://x');
  if (p.pathname === '/api/state') { if (hold) return; res.writeHead(200, { 'content-type': 'application/json' }); return res.end(state); }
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
const LOOP = 4200, MOUTH = 40, EMERGE = 350;
const CLOSED = 'M 8 1.5 A 6.5 6.5 0 0 0 8 14.5 A 6.5 6.5 0 0 0 8 1.5', HELD = 'M 8.000 14.500 A 6.500 6.500 0 0 0 8.000 1.500 A 6.500 6.500 0 0 0 8.000 14.500';
// the strip: every 100 ms of one loop; what the line is doing then (index.html's timeline)
const STRIP = Array.from({ length: LOOP / 100 }, (_, i) => i * 100);
const phase = t => (t < 1500 ? 'riding up' : t < 2500 ? 'pause' : t < 4000 ? 'riding down' : 'gone');
const results = [], errors = [];
const check = (ok, line) => { if (!before) results.push(`${ok ? 'PASS' : 'FAIL'} ${line}`); };
const b = await chromium.launch({ executablePath: exe, headless: true });
// a page that reads a screenshot's pixels (a canvas), for where the ink is
const reader = await b.newPage();

const SIZES = [
  { width: 402, height: 874, phone: true },
  { width: 1440, height: 900, phone: false },
];
const context = (size, extra = {}) => b.newContext({
  viewport: { width: size.width, height: size.height }, deviceScaleFactor: size.phone ? 3 : 2,
  hasTouch: size.phone, isMobile: size.phone, ...extra,
});
const ringD = p => p.evaluate(() => document.querySelector('#rm-startup .ring')?.getAttribute('d') ?? null);
/** Pin the loop at t ms and wait two frames for it to draw there. */
const pin = (p, t) => p.evaluate(t => new Promise(r => { window.rmSuAt = t; requestAnimationFrame(() => requestAnimationFrame(r)); }), t);
/** The band the line moves in (CSS px): above the word, the ring's height and some; the ring's centre and unit. */
const geometry = p => p.evaluate(() => {
  const s = document.getElementById('rm-startup'), r = s.querySelector('.rm-su-ring').getBoundingClientRect(), w = s.querySelector('.rm-su-word').getBoundingClientRect();
  return { cx: r.left + r.width / 2, u: r.width / 16, top: Math.max(0, Math.ceil(r.top - r.height * 0.5)), bottom: Math.floor(w.top - 1), word: { left: w.left, right: w.right, top: w.top } };
});
/** The leftmost and rightmost column (CSS px) in the band where any pixel differs from the ground. */
const inkSpan = async (png, scale, band, ground) => reader.evaluate(async ({ src, scale, band, ground }) => {
  const img = new Image(); img.src = src; await img.decode();
  const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
  const g = c.getContext('2d'); g.drawImage(img, 0, 0);
  // the clip's first and last pixel rows left out (a fractional edge can blend with what's outside it)
  const y0 = Math.round(band.top * scale) + 1, y1 = Math.round(band.bottom * scale) - 1;
  const d = g.getImageData(0, y0, img.width, y1 - y0).data;
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < d.length; i += 4) {
    if (Math.abs(d[i] - ground[0]) + Math.abs(d[i + 1] - ground[1]) + Math.abs(d[i + 2] - ground[2]) <= 6) continue;
    const x = (i / 4) % img.width; if (x < lo) lo = x; if (x > hi) hi = x;
  }
  return { lo: lo / scale, hi: hi / scale };
}, { src: 'data:image/png;base64,' + png.toString('base64'), scale, band, ground });

for (const size of SIZES) {
  const scale = size.phone ? 3 : 2;
  for (const mode of ['dark', 'light']) {
    const tag = `${size.width}-${mode}`, url = base + `?mode=${mode}`, ground = mode === 'dark' ? [9, 9, 10] : [255, 255, 255];

    // 1. the pair: mid-emerge, the whole screen
    {
      const ctx = await context(size);
      const p = await ctx.newPage(); p.on('pageerror', e => errors.push(`${tag} pair: ${e.message}`));
      await p.goto(url, { waitUntil: 'load' });
      await p.evaluate(() => document.fonts?.ready).catch(() => {});
      await pause(1200); // the connecting line shown, as in the strip
      await pin(p, EMERGE);
      await p.screenshot({ path: `${out}/emerge-${tag}-${side}.png` });
      await ctx.close();
    }
    if (before) continue;

    // 2. Reduce Motion: the still ring, never moved, its plain stroke
    {
      const ctx = await context(size, { reducedMotion: 'reduce' });
      const p = await ctx.newPage(); p.on('pageerror', e => errors.push(`${tag} reduce: ${e.message}`));
      await p.goto(url, { waitUntil: 'load' });
      await p.evaluate(() => document.fonts?.ready).catch(() => {});
      const d0 = await ringD(p);
      await pause(1700);
      await p.screenshot({ path: `${out}/reduce-${tag}.png` });
      const d1 = await ringD(p), stroke = await p.evaluate(() => document.querySelector('#rm-startup .ring').style.stroke);
      check(d0 === CLOSED && d1 === CLOSED && stroke === '', `${tag}: Reduce Motion: the still ring, never moved, its plain stroke (${d1}, "${stroke}")`);
      await ctx.close();
    }

    // 3. the loop, every 50 ms (pinned): the ink between the tunnels' mouths, clear of the word and the screen's edges
    {
      const ctx = await context(size);
      const p = await ctx.newPage(); p.on('pageerror', e => errors.push(`${tag} loop: ${e.message}`));
      await p.goto(url, { waitUntil: 'load' });
      await p.evaluate(() => document.fonts?.ready).catch(() => {});
      const a = await ringD(p); await pause(120); const c = await ringD(p);
      check(a !== c, `${tag}: the loop runs (the path moves)`);
      check((await p.evaluate(() => document.querySelector('#rm-startup .ring').style.stroke)).includes('rm-su-tunnel'), `${tag}: the line is stroked with the tunnels' gradient`);
      const g = await geometry(p);
      const left = g.cx - MOUTH * g.u, right = g.cx + MOUTH * g.u;
      const spans = [];
      for (let t = 0; t < LOOP; t += 50) {
        await pin(p, t);
        const png = await p.screenshot({ clip: { x: 0, y: g.top, width: size.width, height: g.bottom - g.top } });
        const s = await inkSpan(png, scale, { top: 0, bottom: g.bottom - g.top }, ground);
        const r = await p.evaluate(() => { const s = document.getElementById('rm-startup'); return s.querySelector('.ring').getBoundingClientRect().bottom + 1.2 * s.querySelector('.rm-su-ring').getBoundingClientRect().width / 32; });
        spans.push({ t, ...s, bottom: r });
      fs.writeFileSync(`${out}/spans-${tag}.json`, JSON.stringify({ left, right, word: g.word, spans }, null, 1));
      }
      const inked = spans.filter(s => Number.isFinite(s.lo));
      const wide = inked.reduce((m, s) => ({ lo: Math.min(m.lo, s.lo), hi: Math.max(m.hi, s.hi) }), { lo: Infinity, hi: -Infinity });
      check(inked.every(s => s.lo >= left - 1 && s.hi <= right + 1), `${tag}: the ink stays between the tunnels' mouths (${left.toFixed(0)}-${right.toFixed(0)} px; widest ${wide.lo.toFixed(0)}-${wide.hi.toFixed(0)} px)`);
      check(wide.lo > 8 && wide.hi < size.width - 8, `${tag}: never at the screen's edges (0, ${size.width})`);
      check(Math.abs(left - g.word.left) < 4 * g.u && Math.abs(right - g.word.right) < 4 * g.u, `${tag}: the mouths by the word mark's edges (word ${g.word.left.toFixed(0)}-${g.word.right.toFixed(0)} px)`);
      const first = spans[0], gone = spans.filter(s => s.t >= 4000);
      check(!Number.isFinite(first.lo) && gone.every(s => !Number.isFinite(s.lo)), `${tag}: unseen at the loop's start and after 4000 ms (in the tunnels)`);
      check(spans.every(s => s.bottom < g.word.top), `${tag}: the line never reaches the word`);
      await pin(p, 1900);
      check((await ringD(p)) === HELD, `${tag}: the pause is the line filling the loop (the ring)`);
      await ctx.close();
    }

    // 4. T208's leave follows the shorter loop: a fast load leaves one whole loop (LOOP) from the loop's start, the line
    //    unseen (in the right tunnel) as the wipe starts
    {
      hold = false;
      const ctx = await context(size);
      await ctx.addInitScript(() => {
        new MutationObserver(() => {
          const s = document.getElementById('rm-startup');
          if (s?.hasAttribute('data-leaving') && window.rmT210Leave === undefined) window.rmT210Leave = { at: performance.now() - Number(s.getAttribute('data-loop-start')), d: s.querySelector('.ring').getAttribute('d') };
        }).observe(document, { subtree: true, attributes: true, attributeFilter: ['data-leaving'] });
      });
      const p = await ctx.newPage(); p.on('pageerror', e => errors.push(`${tag} leave: ${e.message}`));
      await p.goto(url, { waitUntil: 'load' });
      await p.waitForFunction(() => window.rmT210Leave, null, { timeout: LOOP + 3000 }).catch(() => {});
      const leave = await p.evaluate(() => window.rmT210Leave ?? null);
      const n = leave && leave.d.match(/-?\d+(\.\d+)?/g).map(Number);
      check(leave && Math.abs(leave.at - LOOP) <= 80, `${tag}: fast load: the wipe starts one whole loop from the loop's start (${leave?.at.toFixed(0)} ms of ${LOOP})`);
      check(n && leave.d.includes(' L ') && n[0] - 0.6 >= 8 + MOUTH, `${tag}: the line in the right tunnel as the wipe starts (${leave?.d})`);
      hold = true;
      await ctx.close();
    }

    // 5. one loop as a strip, every 100 ms (pinned; the tunnels' span and the word), two loops recorded at full speed
    //    and one at a quarter (the loop's clock driven at 0.25 through rmSuAt)
    {
      const ctx = await context(size, { recordVideo: { dir: `${out}/raw-${tag}`, size: { width: size.width, height: size.height } } });
      const p = await ctx.newPage(); p.on('pageerror', e => errors.push(`${tag} strip: ${e.message}`));
      await p.goto(url, { waitUntil: 'load' });
      await p.evaluate(() => document.fonts?.ready).catch(() => {});
      await pause(1200 + 2 * LOOP);
      const video = p.video();
      const g = await geometry(p);
      const clip = await p.evaluate(({ cx, u }) => {
        const s = document.getElementById('rm-startup'), r = s.querySelector('.rm-su-ring').getBoundingClientRect(), w = s.querySelector('.rm-su-word').getBoundingClientRect();
        const x = Math.max(0, Math.floor(cx - 48 * u)), x2 = Math.min(innerWidth, Math.ceil(cx + 48 * u)), y = Math.max(0, Math.floor(r.top - r.height * 0.3));
        return { x, y, width: x2 - x, height: Math.ceil(w.bottom + 8) - y };
      }, { cx: g.cx, u: g.u });
      const shots = [];
      for (const t of STRIP) {
        await pin(p, t);
        shots.push({ what: phase(t), t, src: 'data:image/png;base64,' + (await p.screenshot({ clip })).toString('base64') });
      }
      await ctx.close();
      const bg = mode === 'dark' ? '#09090a' : '#ffffff', fg = mode === 'dark' ? '#8a8a8f' : '#77777c', line = mode === 'dark' ? '#222' : '#e6e6e6';
      const cols = 6, w = Math.round(clip.width);
      const sp = await b.newPage({ viewport: { width: cols * w + 40, height: 400 } });
      await sp.setContent(`<style>body{margin:0;background:${bg}}#s{display:grid;grid-template-columns:repeat(${cols},${w}px);width:max-content;font:11px system-ui;color:${fg};padding:8px}
        figure{margin:0;border:1px solid ${line};margin:-1px 0 0 -1px}figcaption{padding:4px 6px}img{width:${w}px;display:block}</style>
        <div id="s">${shots.map(s => `<figure><figcaption>${s.t} ms · ${s.what}</figcaption><img src="${s.src}"></figure>`).join('')}</div>`);
      await sp.waitForFunction(() => [...document.images].every(i => i.complete));
      await sp.locator('#s').screenshot({ path: `${out}/strip-${tag}.png` });
      await sp.close();
      const rawFile = await video.path();
      // a quarter speed: one loop, the clock driven at 0.25 from the page's first frame
      const slow = await context(size, { recordVideo: { dir: `${out}/raw-slow-${tag}`, size: { width: size.width, height: size.height } } });
      await slow.addInitScript(() => { const t0 = performance.now(); const tick = () => { window.rmSuAt = (performance.now() - t0) / 4; requestAnimationFrame(tick); }; tick(); });
      const q = await slow.newPage(); q.on('pageerror', e => errors.push(`${tag} slow: ${e.message}`));
      const q0 = Date.now();
      await q.goto(url, { waitUntil: 'load' });
      await pause(4 * LOOP + 600);
      const slowVideo = q.video();
      await slow.close();
      const slowRaw = await slowVideo.path(), lead = Math.max(0, (Date.now() - q0 - 4 * LOOP - 600) / 1000);
      const clips = [[rawFile, `${out}/loop-${tag}`, 1.2, 2 * LOOP], [slowRaw, `${out}/loop-${tag}-quarter`, lead, 4 * LOOP]];
      for (const [src, name, ss, ms] of clips) {
        if (!ffmpeg) { fs.renameSync(src, `${name}.webm`); continue; }
        const dur = (ms / 1000).toFixed(2), from = ss.toFixed(2);
        const cut = spawnSync('ffmpeg', ['-y', '-v', 'error', '-ss', from, '-t', dur, '-i', src, '-c:v', 'libvpx-vp9', '-b:v', '0', '-crf', '30', `${name}.webm`]);
        const gif = spawnSync('ffmpeg', ['-y', '-v', 'error', '-ss', from, '-t', dur, '-i', src, '-vf',
          `fps=25,scale=${Math.min(size.width, 720)}:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=64[p];[b][p]paletteuse`, `${name}.gif`]);
        check(cut.status === 0 && gif.status === 0, `${tag}: ${path.basename(name)}.webm and .gif`);
      }
      fs.rmSync(`${out}/raw-${tag}`, { recursive: true, force: true });
      fs.rmSync(`${out}/raw-slow-${tag}`, { recursive: true, force: true });
    }
  }
}
await b.close(); server.close();
if (!before) for (const e of errors) results.push('FAIL page error: ' + e);
else for (const e of errors) results.push('(before) page error: ' + e);
results.push(`t210-capture (${side}): ${out}`);
console.log(results.join('\n'));
process.exit(results.some(r => r.startsWith('FAIL')) ? 1 : 0);
