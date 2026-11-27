#!/usr/bin/env node
// T185: the startup page (Cut) on a built board, against a stand-in server whose /api/state is held until the check
// lets it go (or fails with a 503), at 402 x 874 (touch, 3x) and 1440 x 900 (2x), dark and light:
//   - the first frame, scripts blocked: the startup page as index.html draws it (the ring and the word mark);
//   - scripts on, state held: the same page, the mark not moved by React's mount (within 0.5 px), the loop not restarted,
//     no connecting line at 0.6 s (aria-hidden too), the line at 1.7 s (read out, its own face loaded); then the state let go: the page fades (data-leaving) and is gone
//     within the leave, the board drawn;
//   - the server failing before the first state: the page stays, the error a quiet line under the connecting one;
//   - a crash on the first state (?throw=page, above every column's Guard): the page Guard's message and Reload, the startup page
//     gone (crash-<width>-<mode>.png);
//   - Reduce Motion: no animation on the ring, the ring still as the mark, the line still after a second;
//   - a frame strip of one loop (10 frames, paused and stepped) and two loops recorded (webm, and a gif with ffmpeg).
// Pairs: first-frame, startup (0.6 s), connecting (1.7 s), error, each <frame>-<width>-<mode>-after.png; run with
// `before` on main's build for the -before.png of each (main: a blank first frame, then "Loading the board…"), checks
// skipped there.
//   node e2e/t185-check.mjs <dist> <out> [before]
// PASS/FAIL lines; exits non-zero on a FAIL or a page error (after only).
import { chromium } from 'playwright-core';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const [distArg, outArg, which] = process.argv.slice(2);
if (!distArg || !outArg) { console.error('usage: t185-check.mjs <dist> <out> [before]'); process.exit(2); }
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

// the state's answer: 'hold' (waits until let go), 'fail' (a 503 that isn't JSON) or 'ok'
let answer = 'hold';
const held = new Set();
const letGo = () => { answer = 'ok'; for (const res of held) send(res); held.clear(); };
const send = res => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(state)); };
const server = http.createServer((req, res) => {
  const p = new URL(req.url, 'http://x');
  if (p.pathname === '/api/state') {
    if (answer === 'fail') { res.writeHead(503, { 'content-type': 'text/plain' }); return res.end('not answering'); }
    if (answer === 'hold') return void held.add(res);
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
const LOOP = 2800, FRAMES = 10;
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
/** The mark's boxes (the ring, the word), or null with no startup page. */
const boxes = p => p.evaluate(() => {
  const r = el => { const b = el?.getBoundingClientRect(); return b && { x: b.x, y: b.y, w: b.width, h: b.height }; };
  const s = document.getElementById('rm-startup');
  return s ? { ring: r(s.querySelector('.rm-su-ring')), word: r(s.querySelector('.word')) } : null;
});
const near = (a, c) => a && c && ['x', 'y', 'w', 'h'].every(k => Math.abs(a[k] - c[k]) <= 0.5);
const lineOpacity = p => p.evaluate(() => Number(getComputedStyle(document.querySelector('#rm-startup .line')).opacity));

for (const size of SIZES) {
  for (const mode of ['dark', 'light']) {
    const tag = `${size.width}-${mode}`, url = base + `?mode=${mode}`;

    // 1. the first frame: no script runs (index.html alone, and its CSS)
    let first;
    {
      const ctx = await context(size, { javaScriptEnabled: false });
      const p = await ctx.newPage(); p.on('pageerror', e => errors.push(`${tag} first: ${e.message}`));
      await p.goto(url, { waitUntil: 'load' });
      await p.evaluate(() => document.fonts?.ready).catch(() => {});
      await pause(300);
      await p.screenshot({ path: `${out}/first-frame-${tag}-${side}.png` });
      first = await boxes(p);
      check(!!first?.ring?.w && !!first?.word?.w, `${tag}: the first frame, no script: the ring and the word mark drawn`);
      await ctx.close();
    }

    // 2. scripts on, the state held, then let go
    {
      answer = 'hold';
      const ctx = await context(size);
      const p = await ctx.newPage(); p.on('pageerror', e => errors.push(`${tag} held: ${e.message}`));
      // the startup page's node as the parser adds it, and when: React must keep that node, its loop from then
      await p.addInitScript(() => new MutationObserver((_, o) => { const s = document.getElementById('rm-startup'); if (s) { window.__startup = { node: s, at: performance.now() }; o.disconnect(); } }).observe(document, { childList: true, subtree: true }));
      const t0 = Date.now();
      await p.goto(url, { waitUntil: 'load' });
      await pause(Math.max(0, 600 - (Date.now() - t0)));
      const at600 = await boxes(p);
      if (!before) {
        check(near(at600?.ring, first?.ring) && near(at600?.word, first?.word), `${tag}: React's mount leaves the mark where index.html drew it (${JSON.stringify(at600)} vs ${JSON.stringify(first)})`);
        check((await lineOpacity(p)) === 0, `${tag}: no connecting line before a second (${Date.now() - t0} ms)`);
        check((await p.locator('#rm-startup .line[aria-hidden="true"]').count()) === 1, `${tag}: the line hidden from screen readers before a second`);
        const run = await p.evaluate(() => ({ same: window.__startup?.node === document.getElementById('rm-startup'), at: window.__startup?.at, starts: document.getAnimations().filter(a => a.effect?.target?.closest?.('.rm-su-ring')).map(a => a.startTime) }));
        check(run.same && run.starts.length === 2 && run.starts.every(t => t !== null && t - run.at < 250), `${tag}: React keeps index.html's page, its loop running from the first frame (added at ${Math.round(run.at)} ms, started at ${run.starts.map(Math.round).join(', ')} ms)`);
        check((await p.locator('.rm-startup').count()) === 1, `${tag}: one startup page`);
      }
      await p.screenshot({ path: `${out}/startup-${tag}-${side}.png` });
      await pause(Math.max(0, 1700 - (Date.now() - t0)));
      if (!before) {
        const o = await lineOpacity(p); check(Math.abs(o - 0.55) < 0.02, `${tag}: the connecting line after a second (opacity ${o})`);
        check((await p.locator('#rm-startup .line:not([aria-hidden])').count()) === 1, `${tag}: and read out then (aria-hidden gone)`);
        const fam = await p.evaluate(() => [...document.fonts].some(f => f.family.replace(/["']/g, '') === 'RM Startup' && f.status === 'loaded'));
        check(fam, `${tag}: the line's face (RM Startup, Inter 400) loaded`);
      }
      await p.screenshot({ path: `${out}/connecting-${tag}-${side}.png` });
      letGo();
      if (!before) {
        await p.waitForSelector('#rm-startup[data-leaving]', { timeout: 3000 }).then(() => check(true, `${tag}: the state arrives: the page fades (data-leaving)`), () => check(false, `${tag}: the state arrives: the page fades (data-leaving)`));
        const t1 = Date.now();
        await p.waitForSelector('#rm-startup', { state: 'detached', timeout: 2000 }).catch(() => {});
        const gone = Date.now() - t1;
        check((await p.locator('#rm-startup').count()) === 0 && gone < 600, `${tag}: and is gone after the leave (${gone} ms)`);
        check((await p.locator('#root .card').count()) > 0, `${tag}: the board drawn under it`);
      }
      await pause(400);
      await p.screenshot({ path: `${out}/board-${tag}-${side}.png` });
      await ctx.close();
    }

    // 3. the server failing before the first state
    {
      answer = 'fail';
      const ctx = await context(size);
      const p = await ctx.newPage(); p.on('pageerror', e => errors.push(`${tag} fail: ${e.message}`));
      await p.goto(url, { waitUntil: 'load' });
      await pause(1700);
      if (!before) {
        const note = await p.locator('#rm-startup .note').textContent().catch(() => null);
        check((await p.locator('#rm-startup:not([data-leaving])').count()) === 1 && /isn’t answering/.test(note ?? ''), `${tag}: an error before the first state: the page stays, the note under the line ("${note}")`);
      }
      await p.screenshot({ path: `${out}/error-${tag}-${side}.png` });
      await ctx.close();
    }
    if (before) continue;

    // 3b. a crash on the first state, above every column's Guard (?throw=page: App throws, so its hand-off never runs):
    // the page Guard's fallback clears the startup page, so its bar and Reload show (not 'Connecting…' forever)
    {
      answer = 'ok';
      const ctx = await context(size);
      const p = await ctx.newPage();
      await p.goto(url + '&throw=page', { waitUntil: 'load' });
      await p.waitForSelector('#rm-startup', { state: 'detached', timeout: 3000 }).catch(() => {});
      const shown = await p.evaluate(() => ({ startup: !!document.getElementById('rm-startup'), page: !!document.querySelector('[data-guard="page"]'), reload: [...document.querySelectorAll('[data-guard="page"] button')].some(b => b.textContent === 'Reload') }));
      check(!shown.startup && shown.page && shown.reload, `${tag}: a crash before the board draws: the startup page gives way to the page's message and Reload (${JSON.stringify(shown)})`);
      await p.screenshot({ path: `${out}/crash-${tag}.png` });
      await ctx.close();
    }

    // 4. Reduce Motion
    {
      answer = 'hold';
      const ctx = await context(size, { reducedMotion: 'reduce' });
      const p = await ctx.newPage(); p.on('pageerror', e => errors.push(`${tag} reduce: ${e.message}`));
      await p.goto(url, { waitUntil: 'load' });
      await pause(1700);
      const still = await p.evaluate(() => {
        const ring = document.querySelector('#rm-startup .ring'), stroke = document.querySelector('#rm-startup .stroke');
        const cs = getComputedStyle(ring);
        return { anims: document.getAnimations().filter(a => a.effect?.target?.closest?.('.rm-su-ring')).length, ring: cs.opacity, dash: cs.strokeDasharray, stroke: getComputedStyle(stroke).opacity };
      });
      check(still.anims === 0 && still.ring === '1' && still.stroke === '0' && /23\.333/.test(still.dash), `${tag}: Reduce Motion: the ring still as the mark, no animation (${JSON.stringify(still)})`);
      const o = await lineOpacity(p); check(Math.abs(o - 0.55) < 0.02, `${tag}: Reduce Motion: the connecting line still after a second`);
      await p.screenshot({ path: `${out}/reduced-${tag}.png` });
      letGo();
      await ctx.close();
    }

    // 5. one loop as a strip, two as a recording
    {
      answer = 'hold';
      const ctx = await context(size, { recordVideo: { dir: `${out}/raw-${tag}`, size: { width: size.width, height: size.height } } });
      const p = await ctx.newPage(); p.on('pageerror', e => errors.push(`${tag} strip: ${e.message}`));
      await p.goto(url, { waitUntil: 'load' });
      await pause(1200 + 2 * LOOP + 200);
      const shots = [];
      for (let i = 0; i < FRAMES; i++) {
        const t = Math.round((i * LOOP) / FRAMES);
        await p.evaluate(({ t, LOOP }) => { for (const a of document.getAnimations().filter(a => a.effect?.target?.closest?.('.rm-su-ring'))) { a.pause(); a.currentTime = 4 * LOOP + t; } }, { t, LOOP });
        const clip = await p.evaluate(() => {
          const m = document.querySelector('#rm-startup .mark').getBoundingClientRect(), pad = 24;
          return { x: Math.max(0, m.left - pad), y: Math.max(0, m.top - pad), width: Math.min(innerWidth, m.width + 2 * pad), height: m.height + 2 * pad };
        });
        shots.push({ t, src: 'data:image/png;base64,' + (await p.screenshot({ clip })).toString('base64') });
      }
      const video = p.video();
      letGo();
      await ctx.close();
      const bg = mode === 'dark' ? '#09090a' : '#ffffff', fg = mode === 'dark' ? '#8a8a8f' : '#77777c';
      const sp = await b.newPage({ viewport: { width: 1600, height: 400 } });
      await sp.setContent(`<style>body{margin:0;background:${bg}}#s{display:flex;gap:28px;padding:24px 28px;width:max-content;align-items:flex-end;font:11px system-ui;color:${fg}}
        figure{margin:0;display:flex;flex-direction:column;align-items:center;gap:10px}img{height:220px}</style>
        <div id="s">${shots.map(s => `<figure><img src="${s.src}"><figcaption>${s.t} ms</figcaption></figure>`).join('')}</div>`);
      await sp.waitForFunction(() => [...document.images].every(i => i.complete));
      await sp.locator('#s').screenshot({ path: `${out}/strip-${tag}.png` });
      await sp.close();
      const rawFile = await video.path(), file = `${out}/cut-${tag}.webm`;
      if (!ffmpeg) fs.renameSync(rawFile, file);
      else {
        const dur = (2 * LOOP) / 1000;
        const cut = spawnSync('ffmpeg', ['-y', '-v', 'error', '-ss', '1.3', '-t', dur.toFixed(2), '-i', rawFile, '-c:v', 'libvpx-vp9', '-b:v', '0', '-crf', '30', file]);
        const gif = spawnSync('ffmpeg', ['-y', '-v', 'error', '-ss', '1.3', '-t', dur.toFixed(2), '-i', rawFile, '-vf',
          `fps=25,scale=${Math.min(size.width, 720)}:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=32[p];[b][p]paletteuse`, file.replace(/\.webm$/, '.gif')]);
        check(cut.status === 0 && gif.status === 0, `${tag}: cut-${tag}.webm and .gif`);
      }
      fs.rmSync(`${out}/raw-${tag}`, { recursive: true, force: true });
    }
  }
}
await b.close(); server.close();
if (!before) for (const e of errors) results.push('FAIL page error: ' + e);
else for (const e of errors) results.push('(before) page error: ' + e);
results.push(`t185-check (${side}): ${out}`);
console.log(results.join('\n'));
process.exit(results.some(r => r.startsWith('FAIL')) ? 1 : 0);
