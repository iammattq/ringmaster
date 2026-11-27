#!/usr/bin/env node
// T221: a motion look plays its recording in its dialog (muted, looping, inline, Pause/Play, the screenshot its poster).
// The same script makes the before (main's page: no player, the still alone) and the after:
//   node e2e/t221-capture.mjs <out> <dist> [before|after]
// The fixture's look L7 carries `recording`: a 3 s webm this script records first (a box crossing a strip, the kind of
// wipe a motion look shows). Opened at 402 x 874 (an iPhone's user agent, touch) and 1440 x 900, light and dark.
// After: the video is there, muted, looping, playsInline, with the screenshot as poster, and playing (its time moves);
// Pause stops it, Play starts it again. Captures <out>/<w>-<theme>-look-<before|after>.png and (after)
// <out>/<w>-<theme>-look-paused-after.png, plus <out>/look-playing-<w>-dark.{webm,gif}: the dialog recorded as it plays.
// Lines into <out>/results-<phase>.txt. `after` makes the checks FAIL lines; `before` only logs them. Exits non-zero on
// a FAIL or a page error.
import { chromium } from 'playwright-core';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { accept } from '../../core/board/ws.mjs';

const [outArg, distArg, phaseArg = 'after'] = process.argv.slice(2);
if (!outArg || !distArg) { console.error('usage: t221-capture.mjs <out> <dist> [before|after]'); process.exit(2); }
const out = path.resolve(outArg), dist = path.resolve(distArg), after = phaseArg === 'after';
fs.mkdirSync(out, { recursive: true });
const here = path.dirname(new URL(import.meta.url).pathname);
const media = path.join(out, 'media');
fs.mkdirSync(media, { recursive: true });
const FILES = [path.join(here, 'fixture'), media];
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.webm': 'video/webm' };

const raw = JSON.parse(fs.readFileSync(path.join(here, 'fixture', 'state.json'), 'utf8'));
const shift = Date.now() - Date.parse(raw.recordedAt);
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
const moved = v => (typeof v === 'string' && ISO.test(v) ? new Date(Date.parse(v) + shift).toISOString() : Array.isArray(v) ? v.map(moved) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, moved(x)])) : v);
const state = moved(raw);
const L7 = state.queue.look.find(l => l.id === 'L7');
Object.assign(L7, { title: 'Launch screen wipes in', what: 'The launch screen holds, then wipes left to right into the board. The recording plays below.', recording: 'wipe.webm' });

const server = http.createServer((req, res) => {
  const p = new URL(req.url, 'http://x');
  if (p.pathname === '/api/state') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify(state)); }
  if (p.pathname === '/api/file') {
    const name = path.basename(p.searchParams.get('path') ?? '');
    const f = FILES.map(d => path.join(d, name)).find(x => fs.existsSync(x));
    if (!f) { res.writeHead(404); return res.end(); }
    // a video seeks with range requests, as the board's server answers them
    const size = fs.statSync(f).size, m = /bytes=(\d*)-(\d*)/.exec(req.headers.range ?? '');
    const type = TYPES[path.extname(f)] ?? 'application/octet-stream';
    if (m) {
      const start = m[1] ? +m[1] : 0, end = m[2] ? Math.min(+m[2], size - 1) : size - 1;
      res.writeHead(206, { 'content-type': type, 'accept-ranges': 'bytes', 'content-range': `bytes ${start}-${end}/${size}`, 'content-length': end - start + 1 });
      return fs.createReadStream(f, { start, end }).pipe(res);
    }
    res.writeHead(200, { 'content-type': type, 'accept-ranges': 'bytes', 'content-length': size }); return fs.createReadStream(f).pipe(res);
  }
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
const base = `http://127.0.0.1:${server.address().port}/`;

const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const lines = [], errors = [], pause = ms => new Promise(r => setTimeout(r, ms));
const log = l => { lines.push(l); console.log(l); };
const must = (ok, l) => log((ok ? 'PASS ' : after ? 'FAIL ' : 'NOTE (before) ') + l);
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';

const b = await chromium.launch({ executablePath: exe, headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });
const context = (w, h, theme, extra = {}) => b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, ...(w < 600 ? { isMobile: true, hasTouch: true, userAgent: IPHONE } : {}), colorScheme: theme, ...extra });
/** The look's recording as the page has it. */
const videoNow = p => p.evaluate(() => {
  const v = document.querySelector('[data-recording] video');
  if (!v) return null;
  const r = v.getBoundingClientRect();
  return { muted: v.muted, loop: v.loop, inline: v.playsInline, paused: v.paused, t: Math.round(v.currentTime * 100) / 100, poster: v.getAttribute('poster'), src: v.getAttribute('src'), w: Math.round(r.width), h: Math.round(r.height), ready: v.readyState, error: v.error?.code ?? null };
});
// the launch page (index.html's #rm-startup, T185/T208) covers the board for at least one 4.2 s loop and its wipe: wait it out
const ready = async p => { await p.waitForSelector('#rm-startup', { state: 'detached', timeout: 20000 }).catch(() => {}); await pause(300); return p.locator('#rm-startup').count().then(n => n === 0); };
const openLook = async p => { await p.evaluate(() => dispatchEvent(new CustomEvent('rm-open', { detail: 'L7' }))); await pause(1500); };

try {
  // the recording itself: 3 s of a box crossing a strip, recorded by the browser (webm)
  {
    const ctx = await b.newContext({ viewport: { width: 800, height: 500 }, recordVideo: { dir: path.join(media, 'raw'), size: { width: 800, height: 500 } } });
    const p = await ctx.newPage();
    await p.setContent(`<body style="margin:0;background:#101418;display:grid;place-items:center;height:100vh;font:600 28px system-ui;color:#fff">
      <div style="position:absolute;inset:0;background:#3b6cf6;transform-origin:left;animation:w 2.4s ease-in-out infinite"></div><span style="position:relative">Launch screen</span>
      <style>@keyframes w{0%{transform:scaleX(0)}60%{transform:scaleX(1)}100%{transform:scaleX(1);opacity:0}}</style></body>`);
    await pause(3000);
    const v = p.video();
    await ctx.close();
    fs.renameSync(await v.path(), path.join(media, 'wipe.webm'));
    fs.rmSync(path.join(media, 'raw'), { recursive: true, force: true });
    log(`the recording: wipe.webm, ${fs.statSync(path.join(media, 'wipe.webm')).size} bytes`);
  }

  for (const [w, h] of [[402, 874], [1440, 900]]) for (const theme of ['light', 'dark']) {
    const tag = `${w} ${theme}`, shot = (p, n) => p.screenshot({ path: `${out}/${w}-${theme}-${n}-${phaseArg}.png` });
    const ctx = await context(w, h, theme);
    const p = await ctx.newPage();
    p.on('pageerror', e => errors.push(`${tag}: ${e.message}`));
    await p.goto(`${base}?mode=${theme}`, { waitUntil: 'networkidle' });
    must(await ready(p), `${tag}: the launch page has left`);
    await openLook(p);
    const v = await videoNow(p);
    log(`${tag}: ${JSON.stringify(v)}`);
    must(!!v, `${tag}: the look's dialog has its recording`);
    if (v) {
      must(v.muted && v.loop && v.inline, `${tag}: muted, looping, inline`);
      must(/screenshot\.jpg/.test(v.poster ?? ''), `${tag}: the screenshot is its poster`);
      must(v.w > 0 && v.w <= w, `${tag}: the player fits the dialog (${v.w} x ${v.h})`);
      const t0 = v.t; await pause(700);
      const t1 = (await videoNow(p)).t;
      must(!v.paused && t1 !== t0, `${tag}: it plays on open (time ${t0} -> ${t1})`);
    }
    const still = await p.locator('img[alt="This build"]').count();
    must(still === 1, `${tag}: the still is still there as a thumbnail`);
    await shot(p, 'look');
    if (v) {
      const btn = p.getByRole('button', { name: 'Pause' });
      if (w < 600) await btn.tap(); else await btn.click();
      await pause(400);
      const a = await videoNow(p); await pause(500); const c = await videoNow(p);
      must(a.paused && a.t === c.t, `${tag}: Pause stops it (time ${a.t} stays ${c.t})`);
      must(await p.getByRole('button', { name: 'Play' }).count() === 1, `${tag}: the button then says Play`);
      if (after) await shot(p, 'look-paused');
      await p.getByRole('button', { name: 'Play' }).click(); await pause(600);
      must(!(await videoNow(p)).paused, `${tag}: Play starts it again`);
    }
    await ctx.close();
  }

  // the dialog recorded as it plays (after only), for the report
  if (after) for (const [w, h] of [[402, 874], [1440, 900]]) {
    const raw = `${out}/raw-${w}`;
    const ctx = await context(w, h, 'dark', { recordVideo: { dir: raw, size: { width: w, height: h } } });
    const p = await ctx.newPage();
    p.on('pageerror', e => errors.push(`playing ${w}: ${e.message}`));
    await p.goto(`${base}?mode=dark`, { waitUntil: 'networkidle' });
    must(await ready(p), `playing ${w}: the launch page has left`);
    await openLook(p); await pause(3500);
    const video = p.video();
    await ctx.close();
    if (video) {
      const file = `${out}/look-playing-${w}-dark.webm`;
      fs.renameSync(await video.path(), file);
      fs.rmSync(raw, { recursive: true, force: true });
      const gif = spawnSync('ffmpeg', ['-y', '-v', 'error', '-i', file, '-vf', `fps=15,scale=${Math.min(w, 720)}:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=64[p];[b][p]paletteuse`, file.replace(/\.webm$/, '.gif')]);
      log(`playing ${w}: look-playing-${w}-dark.webm${gif.status === 0 ? ' and .gif' : ' (no gif: ffmpeg ' + gif.status + ')'}`);
    }
  }
} finally {
  await b.close(); server.close();
}
for (const e of errors) log(`FAIL page error: ${e}`);
fs.writeFileSync(path.join(out, `results-${phaseArg}.txt`), lines.join('\n') + '\n');
process.exit(lines.some(l => l.startsWith('FAIL')) ? 1 : 0);
