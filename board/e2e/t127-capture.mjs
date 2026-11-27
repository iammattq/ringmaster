#!/usr/bin/env node
// T127 (one card per code): the same board state before and after, side by side. Two sample builds (the before one is
// main before T127 with this branch's fixture copied in, so both draw the same facts), on one held clock: desktop 1440
// (the whole board), the phone at 390 and 402 (the Queued tab, then the In progress tab), dark and light. The before
// build's started fold is shown both ways: as it opens by default (folded) and open, where each running code is drawn
// twice. Each scene: both shots and a side-by-side image (before left, after right) into <out>; the page's errors fail it.
// Run by t127-pc.sh: node e2e/t127-capture.mjs <before dist> <after dist> <out>
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const [beforeDist, afterDist, outArg] = process.argv.slice(2);
if (!beforeDist || !afterDist || !outArg) { console.error('usage: t127-capture.mjs <before dist> <after dist> <out>'); process.exit(2); }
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
const only = (process.env.T127_SHOTS ?? '').split(',').filter(Boolean);
const NOW = Date.parse('2026-11-24T12:00:00Z');
const results = [], errors = [];
const b = await chromium.launch({ executablePath: exe, headless: true });

/** One scene in one build: its shot's path. `open`: the before build's started fold open (rm-started-open). */
async function shoot(build, tag, viewport, phone, mode, tab, open) {
  const ctx = await b.newContext({ viewport, reducedMotion: 'reduce', ...(phone ? { deviceScaleFactor: 3, isMobile: true, hasTouch: true } : { deviceScaleFactor: 2 }) });
  if (open) await ctx.addInitScript(() => { try { localStorage.setItem('rm-started-open', '1'); } catch {} });
  const p = await ctx.newPage(); p.on('pageerror', e => errors.push(`${build} ${tag}: ${e.message}`));
  await p.clock.setFixedTime(NOW);
  await p.goto(builds[build].url + `?mode=${mode}`, { waitUntil: 'networkidle' }); await pause(1500);
  if (tab) { await p.getByRole('button', { name: new RegExp('^' + tab) }).tap(); await pause(1000); }
  await p.mouse.move(0, 0); await pause(300);
  const file = `${out}/${tag}-${build}.png`;
  await p.screenshot({ path: file, fullPage: true, animations: 'disabled', caret: 'hide' });
  await ctx.close();
  return file;
}

/** Before and after side by side, labelled, on the mode's ground: one PNG. */
async function sideBySide(beforeFile, afterFile, file, mode) {
  const p = await b.newPage({ viewport: { width: 400, height: 300 } });
  const img = f => 'data:image/png;base64,' + fs.readFileSync(f).toString('base64');
  const [fg, bg] = mode === 'dark' ? ['#ddd', '#111'] : ['#222', '#f4f4f4'];
  await p.setContent(`<body style="margin:0;background:${bg};color:${fg};font:600 28px system-ui"><div id="w" style="display:flex;gap:40px;padding:24px;align-items:flex-start;width:max-content">
    <figure style="margin:0"><figcaption style="margin-bottom:12px">Before</figcaption><img src="${img(beforeFile)}"></figure>
    <figure style="margin:0"><figcaption style="margin-bottom:12px">After (T127)</figcaption><img src="${img(afterFile)}"></figure></div></body>`);
  await p.waitForFunction(() => [...document.images].every(i => i.complete));
  await p.locator('#w').screenshot({ path: file });
  await p.close();
}

try {
  const shapes = [['desktop1440', { width: 1440, height: 900 }, false], ['phone390', { width: 390, height: 844 }, true], ['phone402', { width: 402, height: 874 }, true]];
  for (const [label, viewport, phone] of shapes) {
    for (const mode of ['dark', 'light']) {
      for (const tab of phone ? ['Queued', 'In progress'] : ['']) {
        for (const open of [false, true]) {
          const tag = [label, mode, tab.replace(' ', '-').toLowerCase(), open ? 'fold-open' : ''].filter(Boolean).join('-');
          if (only.length && !only.includes(tag)) continue;
          try {
            const before = await shoot('before', tag, viewport, phone, mode, tab, open), after = await shoot('after', tag, viewport, phone, mode, tab, open);
            await sideBySide(before, after, `${out}/${tag}-side.png`, mode);
            results.push(`PASS ${tag}: ${tag}-side.png`);
          } catch (e) { results.push(`FAIL ${tag}: couldn't take the shots (${String(e.message).split('\n')[0]})`); }
        }
      }
    }
  }
} finally { await b.close(); builds.before.server.close(); builds.after.server.close(); }
for (const e of errors) results.push(`FAIL page error: ${e}`);
console.log(results.join('\n'));
process.exit(results.some(r => r.startsWith('FAIL')) ? 1 : 0);
