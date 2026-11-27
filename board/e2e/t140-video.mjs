#!/usr/bin/env node
// T140: the thinking mark moving on the real board, recorded: the sample build's Assessing… line (?assess: T10) at 1440,
// light and dark, two loops (5.6 s) each; and the same zoomed to 4x (CSS zoom on the page, the layout kept at 1440 by a
// min-width, scrolled to the line), so the mark fills the frame. Playwright's webm per recording; where the machine has
// ffmpeg, each is trimmed to its last two loops (after the page settles) into a .webm and a .gif beside it.
// Run by t140-pc.sh: node e2e/t140-video.mjs <dist> <out>
import { chromium } from 'playwright-core';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const [dist, outArg] = process.argv.slice(2);
if (!dist || !outArg) { console.error('usage: t140-video.mjs <dist> <out>'); process.exit(2); }
const out = path.resolve(outArg);
fs.mkdirSync(out, { recursive: true });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png', '.svg': 'image/svg+xml' };
const root = path.resolve(dist);
const server = http.createServer((req, res) => {
  const f = path.join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/$/, '/index.html'));
  if (!f.startsWith(root) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
}).listen(0, '127.0.0.1');
await new Promise(r => server.once('listening', r));
const base = `http://127.0.0.1:${server.address().port}/`;
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const pause = ms => new Promise(r => setTimeout(r, ms));
const LOOPS = 2, LOOP = 2800, SETTLE = 2000;
const ffmpeg = spawnSync('ffmpeg', ['-version']).status === 0;
const results = [], errors = [];
const b = await chromium.launch({ executablePath: exe, headless: true });
const viewport = { width: 1440, height: 900 };

for (const mode of ['light', 'dark']) {
  for (const zoom of [1, 4]) {
    const name = `assessing-1440-${mode}${zoom > 1 ? '-zoom4x' : ''}`;
    const ctx = await b.newContext({ viewport, recordVideo: { dir: `${out}/raw-${name}`, size: viewport } });
    const p = await ctx.newPage(); p.on('pageerror', e => errors.push(`${name}: ${e.message}`));
    await p.goto(base + `?mode=${mode}&assess`, { waitUntil: 'networkidle' });
    const line = p.locator('.card[data-id="T10"] [data-assess="assessing"]').first();
    if (zoom > 1) {
      // the page drawn 4x larger, its layout still 1440 wide (the desktop's), scrolled so the line sits mid-frame
      await p.evaluate(z => { document.documentElement.style.zoom = String(z); document.body.style.minWidth = '1440px'; }, zoom);
      await pause(300);
      await line.evaluate(el => el.scrollIntoView({ block: 'center', inline: 'center' }));
    }
    await p.mouse.move(0, 0);
    const n = await line.locator('svg[data-thinking="moving"]').count();
    results.push(`${n === 1 ? 'PASS' : 'FAIL'} ${name}: the moving mark on T10's Assessing…`);
    const t0 = Date.now();
    await pause(SETTLE + LOOPS * LOOP + 300);
    const video = p.video();
    await ctx.close();
    const raw = await video.path(), file = `${out}/${name}.webm`;
    if (!ffmpeg) { fs.renameSync(raw, file); results.push(`PASS ${name}: ${file} (no ffmpeg: untrimmed, the loops start after the page settles)`); continue; }
    // the last LOOPS loops: from the recording's end back
    const dur = (LOOPS * LOOP) / 1000, total = (Date.now() - t0) / 1000;
    const probe = spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', raw], { encoding: 'utf8' });
    const len = Number(probe.stdout) || total, start = Math.max(0, len - dur - 0.15);
    const cut = spawnSync('ffmpeg', ['-y', '-v', 'error', '-ss', start.toFixed(2), '-t', dur.toFixed(2), '-i', raw, '-c:v', 'libvpx-vp9', '-b:v', '0', '-crf', '30', file]);
    const gif = spawnSync('ffmpeg', ['-y', '-v', 'error', '-ss', start.toFixed(2), '-t', dur.toFixed(2), '-i', raw, '-vf',
      `fps=25,scale=1440:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=64[p];[b][p]paletteuse`, file.replace(/\.webm$/, '.gif')]);
    results.push(`${cut.status === 0 && gif.status === 0 ? 'PASS' : 'FAIL'} ${name}: ${file} and .gif, ${dur}s (${LOOPS} loops)${cut.status || gif.status ? ' ffmpeg: ' + String(cut.stderr || gif.stderr).trim().split('\n')[0] : ''}`);
  }
}
await b.close(); server.close();
for (const e of errors) results.push('FAIL page error: ' + e);
console.log(results.join('\n'));
process.exit(results.some(r => r.startsWith('FAIL')) ? 1 : 0);
