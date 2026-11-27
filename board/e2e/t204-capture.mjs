#!/usr/bin/env node
// SUPERSEDED by t210-capture.mjs (T210: the line rides a roller-coaster loop out of and into soft tunnels, LOOP 4200).
// Kept for T204's record only: its curl strip, HELD path and LOOP 4400 no longer match index.html; don't run it.
// T204: the launch screen (the thin ring above T201's word mark, the ring curling in from a line) on a built board,
// against a stand-in server whose /api/state is held until the check lets it go, at 402 x 874 (touch, 3x) and
// 1440 x 900 (2x), dark and light:
//   - the still pair: Reduce Motion, the connecting line shown (1.7 s): launch-<width>-<mode>-<side>.png (main's page
//     for the before: its heavy ring above the plain word);
//   - after only: the first frame with no script (the still mark); scripts on: React's mount leaves the mark where
//     index.html drew it, the loop keeps running (the path changes), the line never reaches the word (sampled every 50 ms
//     of a loop, pinned with rmSuAt), the hold is the still mark, the state let go fades the page and the board draws;
//     Reduce Motion: the path never changes from index.html's;
//   - a frame strip of one loop (entering, curling, holding, uncurling, leaving: pinned with rmSuAt), the full width, and
//     two loops recorded (webm, and a gif with ffmpeg).
//   node e2e/t204-capture.mjs <dist> <out> [before]
// PASS/FAIL lines; exits non-zero on a FAIL or a page error (after only).
import { chromium } from 'playwright-core';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const [distArg, outArg, which] = process.argv.slice(2);
if (!distArg || !outArg) { console.error('usage: t204-capture.mjs <dist> <out> [before]'); process.exit(2); }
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

// the state's answer: 'hold' (waits until let go) or 'ok'
let answer = 'hold';
const held = new Set();
const letGo = () => { answer = 'ok'; for (const res of held) send(res); held.clear(); };
const send = res => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(state)); };
const server = http.createServer((req, res) => {
  const p = new URL(req.url, 'http://x');
  if (p.pathname === '/api/state') { if (answer === 'hold') return void held.add(res); return send(res); }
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
const LOOP = 4400;
const CLOSED = 'M 8 1.5 A 6.5 6.5 0 0 0 8 14.5 A 6.5 6.5 0 0 0 8 1.5', HELD = 'M 8.000 1.500 A 6.500 6.500 0 0 0 8.000 14.500 A 6.500 6.500 0 0 0 8.000 1.500';
const STRIP = [['entering', 250], ['entering', 700], ['curling', 1050], ['curling', 1250], ['curling', 1450], ['holding', 2200], ['uncurling', 2900], ['uncurling', 3150], ['uncurling', 3400], ['leaving', 3900], ['leaving', 4250]];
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
const ringD = p => p.evaluate(() => document.querySelector('#rm-startup .ring')?.getAttribute('d') ?? null);
/** The mark's boxes: the ring's svg, the word mark (main: .word). */
const boxes = p => p.evaluate(() => {
  const r = el => { const b = el?.getBoundingClientRect(); return b && { x: b.x, y: b.y, w: b.width, h: b.height }; };
  const s = document.getElementById('rm-startup');
  return s ? { ring: r(s.querySelector('.rm-su-ring')), word: r(s.querySelector('.rm-su-word, .word')) } : null;
});
const near = (a, c) => a && c && ['x', 'y', 'w', 'h'].every(k => Math.abs(a[k] - c[k]) <= 0.5);
/** Pin the loop at t ms and wait two frames for it to draw there. */
const pin = (p, t) => p.evaluate(t => new Promise(r => { window.rmSuAt = t; requestAnimationFrame(() => requestAnimationFrame(r)); }), t);

for (const size of SIZES) {
  for (const mode of ['dark', 'light']) {
    const tag = `${size.width}-${mode}`, url = base + `?mode=${mode}`;

    // 1. the still pair: Reduce Motion, the connecting line shown
    {
      answer = 'hold';
      const ctx = await context(size, { reducedMotion: 'reduce' });
      const p = await ctx.newPage(); p.on('pageerror', e => errors.push(`${tag} reduce: ${e.message}`));
      await p.goto(url, { waitUntil: 'load' });
      await p.evaluate(() => document.fonts?.ready).catch(() => {});
      const d0 = await ringD(p);
      await pause(1700);
      await p.screenshot({ path: `${out}/launch-${tag}-${side}.png` });
      if (!before) {
        const d1 = await ringD(p), m = await boxes(p);
        check(d0 === CLOSED && d1 === CLOSED, `${tag}: Reduce Motion: the still ring, never moved (${d1})`);
        check(m.word.w > 0 && m.ring.y + m.ring.h < m.word.y && Math.abs(m.ring.w / m.word.h - 5 / 7) < 0.01, `${tag}: the ring above the word mark, 5/7 of its height (${JSON.stringify(m)})`);
        check(Math.abs(m.ring.x + m.ring.w / 2 - (m.word.x + m.word.w / 2)) < 0.5, `${tag}: the ring centred over the word`);
      }
      letGo();
      await ctx.close();
    }
    if (before) continue;

    // 2. the first frame: no script runs (index.html alone, and its CSS): the still mark
    let first;
    {
      const ctx = await context(size, { javaScriptEnabled: false });
      const p = await ctx.newPage();
      await p.goto(url, { waitUntil: 'load' });
      await pause(300);
      await p.screenshot({ path: `${out}/first-frame-${tag}.png` });
      first = await boxes(p);
      check((await ringD(p)) === CLOSED && first?.word?.w > 0, `${tag}: no script: the still ring above the word mark`);
      await ctx.close();
    }

    // 3. scripts on, the state held: the mark where index.html drew it, the loop running; the geometry; then let go
    {
      answer = 'hold';
      const ctx = await context(size);
      const p = await ctx.newPage(); p.on('pageerror', e => errors.push(`${tag} held: ${e.message}`));
      const t0 = Date.now();
      await p.goto(url, { waitUntil: 'load' });
      await pause(Math.max(0, 600 - (Date.now() - t0)));
      const at600 = await boxes(p);
      check(near(at600?.ring, first?.ring) && near(at600?.word, first?.word), `${tag}: React's mount leaves the mark where index.html drew it`);
      const a = await ringD(p); await pause(120); const c = await ringD(p);
      check(a !== c && a !== CLOSED, `${tag}: the loop runs (the path moves)`);
      // every 50 ms of a loop: the curve (and its stroke) clear of the word, inside the screen's band; the hold the mark
      const clear = [];
      for (let t = 0; t < LOOP; t += 50) {
        await pin(p, t);
        clear.push(await p.evaluate(t => {
          const s = document.getElementById('rm-startup'), path = s.querySelector('.ring'), svg = s.querySelector('.rm-su-ring');
          const r = path.getBoundingClientRect(), w = s.querySelector('.rm-su-word').getBoundingClientRect();
          const stroke = 1.2 * svg.getBoundingClientRect().width / 16;
          return { t, bottom: r.bottom + stroke / 2, word: w.top, left: r.left, right: r.right };
        }, t));
      }
      const worst = clear.reduce((m, x) => (x.word - x.bottom < m.word - m.bottom ? x : m));
      check(clear.every(x => x.bottom < x.word), `${tag}: the line never reaches the word (closest at ${worst.t} ms: ${(worst.word - worst.bottom).toFixed(1)} px above it)`);
      await pin(p, LOOP - 1);
      const end = await p.evaluate(() => document.querySelector('#rm-startup .ring').getBoundingClientRect().left);
      check(clear[0].right < 0 && end > size.width, `${tag}: it starts off the left edge and ends off the right (${clear[0].right.toFixed(0)}, ${end.toFixed(0)})`);
      await pin(p, 2200);
      check((await ringD(p)) === HELD, `${tag}: the hold is the still ring`);
      await p.evaluate(() => { delete window.rmSuAt; });
      letGo();
      await p.waitForSelector('#rm-startup', { state: 'detached', timeout: 3000 }).then(() => check(true, `${tag}: the state arrives: the page leaves`), () => check(false, `${tag}: the state arrives: the page leaves`));
      check((await p.locator('#root .card').count()) > 0, `${tag}: the board drawn under it`);
      await ctx.close();
    }

    // 4. one loop as a strip (pinned), two as a recording
    {
      answer = 'hold';
      const ctx = await context(size, { recordVideo: { dir: `${out}/raw-${tag}`, size: { width: size.width, height: size.height } } });
      const p = await ctx.newPage(); p.on('pageerror', e => errors.push(`${tag} strip: ${e.message}`));
      await p.goto(url, { waitUntil: 'load' });
      await p.evaluate(() => document.fonts?.ready).catch(() => {});
      await pause(1700 + 2 * LOOP);
      const video = p.video();
      const band = await p.evaluate(() => {
        const s = document.getElementById('rm-startup'), r = s.querySelector('.rm-su-ring').getBoundingClientRect(), l = s.querySelector('.lines').getBoundingClientRect();
        return { top: Math.max(0, r.top - r.height * 0.6), bottom: l.bottom + 16 };
      });
      const shots = [];
      for (const [what, t] of STRIP) {
        await pin(p, t);
        shots.push({ what, t, src: 'data:image/png;base64,' + (await p.screenshot({ clip: { x: 0, y: band.top, width: size.width, height: band.bottom - band.top } })).toString('base64') });
      }
      letGo();
      await ctx.close();
      const bg = mode === 'dark' ? '#09090a' : '#ffffff', fg = mode === 'dark' ? '#8a8a8f' : '#77777c', line = mode === 'dark' ? '#222' : '#e6e6e6';
      const sp = await b.newPage({ viewport: { width: size.width + 140, height: 400 } });
      await sp.setContent(`<style>body{margin:0;background:${bg}}#s{display:flex;flex-direction:column;width:max-content;font:12px system-ui;color:${fg}}
        figure{margin:0;display:flex;align-items:center;border-bottom:1px solid ${line}}figcaption{width:140px;padding-left:16px;box-sizing:border-box}img{width:${size.width}px;display:block}</style>
        <div id="s">${shots.map(s => `<figure><figcaption>${s.what}<br>${s.t} ms</figcaption><img src="${s.src}"></figure>`).join('')}</div>`);
      await sp.waitForFunction(() => [...document.images].every(i => i.complete));
      await sp.locator('#s').screenshot({ path: `${out}/strip-${tag}.png` });
      await sp.close();
      const rawFile = await video.path(), file = `${out}/loop-${tag}.webm`;
      if (!ffmpeg) fs.renameSync(rawFile, file);
      else {
        const dur = (2 * LOOP) / 1000;
        const cut = spawnSync('ffmpeg', ['-y', '-v', 'error', '-ss', '1.5', '-t', dur.toFixed(2), '-i', rawFile, '-c:v', 'libvpx-vp9', '-b:v', '0', '-crf', '30', file]);
        const gif = spawnSync('ffmpeg', ['-y', '-v', 'error', '-ss', '1.5', '-t', dur.toFixed(2), '-i', rawFile, '-vf',
          `fps=25,scale=${Math.min(size.width, 720)}:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=32[p];[b][p]paletteuse`, file.replace(/\.webm$/, '.gif')]);
        check(cut.status === 0 && gif.status === 0, `${tag}: loop-${tag}.webm and .gif`);
      }
      fs.rmSync(`${out}/raw-${tag}`, { recursive: true, force: true });
    }
  }
}
await b.close(); server.close();
if (!before) for (const e of errors) results.push('FAIL page error: ' + e);
else for (const e of errors) results.push('(before) page error: ' + e);
results.push(`t204-capture (${side}): ${out}`);
console.log(results.join('\n'));
process.exit(results.some(r => r.startsWith('FAIL')) ? 1 : 0);
