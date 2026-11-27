#!/usr/bin/env node
// T137 sent back: the phone switcher's close timing (sample-check's morph scene, phone 402), run alone N times per build,
// so a build's own cost shows apart from sample-check's load (it runs 4 scenes at a time). Each run: a fresh context, the
// page settled, the switcher opened, then closed with Escape while each animation frame records the menu's width; PASS
// as sample-check's: at 100 ms the width is at least 20 px under its start, and gone by 300 ms. Also counted during the
// 800 ms: the page's DOM mutations outside the menu (what ticks while it closes: timers, ages) and its long tasks.
//   node e2e/t137-switcher.mjs <out file> <runs> <label>=<dist> [<label>=<dist> …]   (builds alternate, run by run)
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const [outFile, runsArg, ...pairs] = process.argv.slice(2);
if (!outFile || !pairs.length) { console.error('usage: t137-switcher.mjs <out file> <runs> <label>=<dist> …'); process.exit(2); }
const runs = Number(runsArg) || 10;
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
const builds = [];
for (const p of pairs) { const [label, dist] = p.split('='); builds.push({ label, ...(await serve(dist)), rows: [] }); }
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const pause = ms => new Promise(r => setTimeout(r, ms));
const b = await chromium.launch({ executablePath: exe, headless: true });
const lines = [];

async function once(build) {
  const viewport = { width: 402, height: 874 };
  const ctx = await b.newContext({ viewport, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
  const p = await ctx.newPage();
  await p.goto(build.url + '?mode=dark', { waitUntil: 'networkidle' }); await pause(1500);
  const btn = await p.locator('header .switcher-button').first().boundingBox();
  await p.touchscreen.tap(btn.x + btn.width / 2, btn.y + btn.height / 2); await pause(500);
  await p.evaluate(() => {
    window.__rows = []; window.__muts = 0; window.__long = [];
    new MutationObserver(ms => { for (const m of ms) if (!(m.target instanceof Element && m.target.closest('[data-switcher-menu]'))) window.__muts++; })
      .observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true });
    try { new PerformanceObserver(l => { for (const e of l.getEntries()) window.__long.push(Math.round(e.duration)); }).observe({ type: 'longtask' }); } catch {}
    const t0 = performance.now();
    const tick = () => { const t = Math.round(performance.now() - t0), e = document.querySelector('[data-switcher-menu]');
      window.__rows.push(e ? [t, Math.round(e.getBoundingClientRect().width), Math.round(+getComputedStyle(e).opacity * 100) / 100] : [t, null, 0]);
      if (t < 800) requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
  });
  await p.keyboard.press('Escape'); await pause(1000);
  const { rows, muts, long } = await p.evaluate(() => ({ rows: window.__rows, muts: window.__muts, long: window.__long }));
  await ctx.close();
  const w0 = rows[0]?.[1], at100 = rows.find(r => r[0] >= 100), gone = rows.find(r => r[2] === 0);
  const ok = !!at100 && at100[1] !== null && at100[1] < w0 - 20 && !!gone && gone[0] <= 300;
  const gap = Math.max(...rows.slice(1).map((r, i) => r[0] - rows[i][0]));
  return { ok, w0, w100: at100?.[1] ?? '-', t100: at100?.[0], gone: gone?.[0], frames: rows.length, gap, muts, long: long.join('+') || '0' };
}

try {
  for (let i = 1; i <= runs; i++) for (const build of builds) {
    const r = await once(build); build.rows.push(r);
    lines.push(`${r.ok ? 'PASS' : 'FAIL'} ${build.label} #${i}: width ${r.w0} → ${r.w100} px at ${r.t100} ms, gone by ${r.gone} ms; ${r.frames} frames, longest gap ${r.gap} ms; ${r.muts} DOM mutations outside the menu; long tasks ${r.long} ms`);
  }
} finally { await b.close(); for (const x of builds) x.server.close(); }
for (const x of builds) {
  const pass = x.rows.filter(r => r.ok).length, w = x.rows.map(r => r.w100).filter(Number.isFinite).sort((a, c) => a - c);
  lines.push(`${x.label}: ${pass}/${x.rows.length} pass; width at 100 ms median ${w[Math.floor(w.length / 2)]} px (range ${w[0]}–${w.at(-1)}); DOM mutations median ${x.rows.map(r => r.muts).sort((a, c) => a - c)[Math.floor(x.rows.length / 2)]}`);
}
fs.writeFileSync(outFile, lines.join('\n') + '\n');
console.log(lines.join('\n'));
