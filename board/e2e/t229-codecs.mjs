#!/usr/bin/env node
// T229's stop check: which recordings the PC's Chromium plays as the board would (a <video> on a page served over http,
// with Range): an iPhone-style HEVC .mov (hvc1), an H.264 .mov, an H.264 .mp4 and a VP9 .webm (test/fixtures/t229).
// Prints one line per clip: canPlayType, and whether its first frame decoded (loadeddata with a size) or the error.
// Run on the PC (browsers never run on the laptop):
//   ringmaster heavy t229-codecs --kind capture --on pc node board/e2e/t229-codecs.mjs
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const here = path.dirname(new URL(import.meta.url).pathname), dir = path.join(here, '..', '..', 'test', 'fixtures', 't229');
const CLIPS = { 'hevc.mov': 'video/quicktime', 'h264.mov': 'video/quicktime', 'clip.mp4': 'video/mp4', 'clip.webm': 'video/webm' };
const server = http.createServer((req, res) => {
  const name = decodeURIComponent(new URL(req.url, 'http://x').pathname.slice(1));
  if (name === '') { res.writeHead(200, { 'content-type': 'text/html' }); return res.end('<!doctype html><body></body>'); }
  if (!CLIPS[name]) { res.writeHead(404); return res.end(); }
  const f = path.join(dir, name), size = fs.statSync(f).size;
  const m = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '');
  if (m) {
    const start = Number(m[1]), end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
    res.writeHead(206, { 'content-type': CLIPS[name], 'accept-ranges': 'bytes', 'content-range': `bytes ${start}-${end}/${size}`, 'content-length': end - start + 1 });
    return fs.createReadStream(f, { start, end }).pipe(res);
  }
  res.writeHead(200, { 'content-type': CLIPS[name], 'accept-ranges': 'bytes', 'content-length': size });
  fs.createReadStream(f).pipe(res);
}).listen(0, '127.0.0.1');
await new Promise(r => server.once('listening', r));
const base = `http://127.0.0.1:${server.address().port}/`;
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const b = await chromium.launch({ executablePath: exe, headless: true });
console.log(`chromium ${b.version()} (${exe})`);
try {
  const p = await b.newPage();
  await p.goto(base);
  for (const [name, type] of Object.entries(CLIPS)) {
    const r = await p.evaluate(async ([src, type]) => {
      const v = document.createElement('video');
      v.muted = true; v.preload = 'auto';
      const codecs = { 'hevc.mov': 'video/mp4; codecs="hvc1"', 'h264.mov': 'video/mp4; codecs="avc1.42E01E"' }[src];
      const can = `${type}: "${v.canPlayType(type)}"` + (codecs ? `, ${codecs}: "${v.canPlayType(codecs)}"` : '');
      const got = await new Promise(res => {
        v.onloadeddata = () => res(`decoded ${v.videoWidth}x${v.videoHeight}, ${v.duration.toFixed(2)} s`);
        v.onerror = () => res(`error ${v.error?.code}: ${v.error?.message}`);
        setTimeout(() => res(`no frame after 5 s (readyState ${v.readyState}, ${v.videoWidth}x${v.videoHeight})`), 5000);
        v.src = '/' + src;
        document.body.append(v);
      });
      return `${can}; ${got}`;
    }, [name, type]);
    console.log(`${name}: ${r}`);
  }
} finally {
  await b.close();
  server.close();
}
