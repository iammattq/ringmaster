#!/usr/bin/env node
// T246 rounds 2 and 3: the film in its illustration style (fixture/t246/film.html), rendered on the PC (a headless browser and
// ffmpeg):
//   node e2e/t246-film.mjs <out> [what]      what: all (default) | test | boards | style | film
// 1. <out>/storyboard/: one 1920 x 1080 frame per story beat (NN-<beat>.png), sheet.png, and style.png (the style frame).
// 2. <out>/test/: the snap test, render(t) stepped at 60 fps, piped to ffmpeg with the track (e2e/t246/music.wav) under
//    it: snap-test.mp4, and a few of its frames as PNGs (frame-<t>.png) to look at.
// 3. style: the storyboard, round 3's style frame (style3.png: the music site) and round 2 beside round 3 (compare.png).
// 4. film: <out>/film/: the rough cut, the whole film with the whole track (rough-cut.mp4), 20 stills, the key frames and
//    the key-frame sheet (sheet.png).
// Checks (PASS/FAIL lines, <out>/results.txt): no page errors, every frame written, the mp4 there. Exits non-zero on a FAIL.
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const [outArg, what = 'all'] = process.argv.slice(2);
if (!outArg) { console.error('usage: t246-film.mjs <out> [all|test|boards|style|film]'); process.exit(2); }
const out = path.resolve(outArg);
const here = path.dirname(new URL(import.meta.url).pathname);
const t246 = path.join(here, 'fixture', 't246'), fonts = path.join(here, '..', 'node_modules', '@fontsource', 'inter', 'files');
const music = path.join(here, 't246', 'music.wav');
for (const d of ['storyboard', 'test', 'film']) fs.mkdirSync(path.join(out, d), { recursive: true });
const TYPES = { '.html': 'text/html', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.css': 'text/css', '.ttf': 'font/ttf' };

// the lockup, as the launch page draws it (board/index.html)
const index = fs.readFileSync(path.join(here, '..', 'index.html'), 'utf8');
const RING = /<svg class="rm-su-ring"[\s\S]*?<\/svg>/.exec(index)?.[0], WORD = /<svg class="rm-su-word"[\s\S]*?<\/svg>/.exec(index)?.[0];

const send = (res, f) => {
  if (!fs.existsSync(f)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
};
const server = http.createServer((req, res) => {
  const name = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (name.startsWith('/fonts/')) return send(res, path.join(fonts, path.basename(name)));
  // the serif's TTFs (tracked, OFL, in fixture/t246/fonts); the untracked locals: round 2's frames to compare against
  if (name.startsWith('/local/serif-')) return send(res, path.join(here, 'fixture', 't246', 'fonts', path.basename(name)));
  if (name.startsWith('/local/')) return send(res, path.join(here, 't246', path.basename(name)));
  if (name.startsWith('/out/')) { const f = path.join(out, name.slice(5)); return f.startsWith(out) ? send(res, f) : (res.writeHead(404), res.end()); }
  const f = path.join(t246, path.basename(name));
  if (f.endsWith('film.html')) { res.writeHead(200, { 'content-type': 'text/html' }); return res.end(fs.readFileSync(f, 'utf8').replace('<!--RING-->', RING).replace('<!--WORD-->', WORD)); }
  send(res, f);
}).listen(0, '127.0.0.1');
await new Promise(r => server.once('listening', r));
const base = `http://127.0.0.1:${server.address().port}`;

const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const lines = [], errors = [];
const log = l => { lines.push(l); console.log(l); };
const must = (ok, l) => log((ok ? 'PASS ' : 'FAIL ') + l);
const b = await chromium.launch({ executablePath: exe, headless: true, args: ['--hide-scrollbars', '--font-render-hinting=none'] });
const open = async (url, h = 1080, dsf = 1) => {
  const ctx = await b.newContext({ viewport: { width: 1920, height: h }, deviceScaleFactor: dsf, colorScheme: 'dark' });
  const p = await ctx.newPage();
  p.on('pageerror', e => errors.push(`${url}: ${e.message}`));
  p.on('console', m => { if (m.type() === 'error') errors.push(`${url}: ${m.text()}`); });
  await p.goto(base + url);
  await p.evaluate(async () => { await window.ready; await Promise.all([...document.images].map(i => i.decode().catch(() => {}))); });
  return p;
};
must(RING && WORD, 'the ring and the word mark found in index.html');

if (what === 'all' || what === 'boards' || what === 'style') {
  const FRAMES = ['01-open', '02-mess', '03-push', '04-snap', '05-board', '06-lockup', '07-ch1', '08-ch2', '09-ch3', '10-ch4', '11-ch5', '12-payoff', '13-close'];
  const p = await open('/film.html');
  for (const f of FRAMES) {
    await p.evaluate(n => window.scene(n), f.slice(3));
    await p.waitForTimeout(80);
    const file = path.join(out, 'storyboard', `${f}.png`);
    await p.screenshot({ path: file });
    must(fs.existsSync(file), `storyboard ${f}`);
  }
  await p.context().close();
  for (const s of what === 'style' ? ['style3', 'compare'] : ['sheet', 'style3', 'compare']) {
    const q = await open(`/film.html?scene=${s}`, s === 'compare' ? 1790 : 1080);
    await q.waitForTimeout(300);
    const file = path.join(out, 'storyboard', `${s}.png`);
    await q.screenshot({ path: file, fullPage: true });
    must(fs.existsSync(file), `storyboard ${s}`);
    await q.context().close();
  }
}

if (what === 'all' || what === 'test') {
  const p = await open('/film.html?t=0');
  const { END } = await p.evaluate(() => window.FILM);
  const FPS = 60, n = Math.ceil(END * FPS), mp4 = path.join(out, 'test', 'snap-test.mp4');
  const fade = (END - 0.6).toFixed(3);
  const ff = spawn('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(FPS), '-i', '-', '-i', music,
    '-t', END.toFixed(3), '-map', '0:v', '-map', '1:a', '-c:v', 'libx264', '-preset', 'slow', '-crf', '15', '-pix_fmt', 'yuv420p', '-movflags', '+faststart',
    '-af', `afade=t=out:st=${fade}:d=0.6`, '-c:a', 'aac', '-b:a', '256k', mp4], { stdio: ['pipe', 'inherit', 'inherit'] });
  const done = new Promise(r => ff.on('close', r));
  const keep = new Set([0.6, 2.38, 3.4, 4.7, 5.4, 6.8, 8.2, 8.7, 9.6, 10.3, 10.55, 10.75, 10.95, 11.3, 12.4, 13.2, 13.9, 15.0, 16.2, 18.0].map(s => Math.round(s * FPS)));
  const t0 = Date.now();
  for (let i = 0; i < n; i++) {
    await p.evaluate(t => window.render(t), i / FPS);
    const buf = await p.screenshot({ type: 'png' });
    if (keep.has(i)) fs.writeFileSync(path.join(out, 'test', `frame-${(i / FPS).toFixed(2)}.png`), buf);
    if (!ff.stdin.write(buf)) await new Promise(r => ff.stdin.once('drain', r));
    if (i % 120 === 0) console.log(`frame ${i}/${n} (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
  }
  ff.stdin.end();
  const code = await done;
  must(code === 0 && fs.existsSync(mp4) && fs.statSync(mp4).size > 100000, `snap-test.mp4 (${n} frames, ${END.toFixed(2)} s, ffmpeg ${code})`);
  await p.context().close();
}

if (what === 'film') {
  // round 3, the rough cut: the whole film, 0 to the track's end, render(t) at 60 fps with window.film(true) (the chapters
  // after bar 7), the whole track under it; the 20 stills and the key frames written as it goes, then the key-frame sheet
  const p = await open('/film.html?t=0');
  await p.evaluate(() => window.film(true));
  const { FEND, KEYS, STILLS } = await p.evaluate(() => window.FILM);
  const FPS = 60, n = Math.round(FEND * FPS), mp4 = path.join(out, 'film', 'rough-cut.mp4');
  const ff = spawn('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(FPS), '-i', '-', '-i', music,
    '-t', FEND.toFixed(3), '-map', '0:v', '-map', '1:a', '-c:v', 'libx264', '-preset', 'slow', '-crf', '16', '-pix_fmt', 'yuv420p', '-movflags', '+faststart',
    '-af', `afade=t=out:st=${(FEND - 0.4).toFixed(3)}:d=0.4`, '-c:a', 'aac', '-b:a', '256k', mp4], { stdio: ['pipe', 'inherit', 'inherit'] });
  const done = new Promise(r => ff.on('close', r));
  const still = new Map(STILLS.map((t, k) => [Math.round(t * FPS), `still-${String(k + 1).padStart(2, '0')}-${t.toFixed(2)}s.png`]));
  const key = new Map(KEYS.map(([f, t]) => [Math.round(t * FPS), `key-${f}.png`]));
  const t0 = Date.now();
  for (let i = 0; i < n; i++) {
    await p.evaluate(t => window.render(t), i / FPS);
    const buf = await p.screenshot({ type: 'png' });
    for (const m of [still, key]) if (m.has(i)) fs.writeFileSync(path.join(out, 'film', m.get(i)), buf);
    if (!ff.stdin.write(buf)) await new Promise(r => ff.stdin.once('drain', r));
    if (i % 600 === 0) console.log(`frame ${i}/${n} (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
  }
  ff.stdin.end();
  const code = await done;
  must(code === 0 && fs.existsSync(mp4) && fs.statSync(mp4).size > 1e6, `rough-cut.mp4 (${n} frames, ${FEND.toFixed(2)} s, ffmpeg ${code})`);
  must([...still.values(), ...key.values()].every(f => fs.existsSync(path.join(out, 'film', f))), `${still.size} stills and ${key.size} key frames`);
  await p.context().close();
  const q = await open('/film.html?scene=sheet');
  await q.waitForTimeout(300);
  await q.screenshot({ path: path.join(out, 'film', 'sheet.png') });
  must(fs.existsSync(path.join(out, 'film', 'sheet.png')), 'the key-frame sheet');
  await q.context().close();
}

if (what === 'review') {
  // round 4's polish pass: every cut, frame by frame (two frames before, the cut's frame, two after, and eight after),
  // tiled 3 x 2 per cut into <out>/review/cut-NN.png
  fs.mkdirSync(path.join(out, 'review'), { recursive: true });
  const p = await open('/film.html?t=0');
  await p.evaluate(() => window.film(true));
  const cuts = await p.evaluate(() => [['bar2', at(2)], ['push', at(3, 3)], ['hit', at(4)], ['bar5', at(5)], ['ch1', at(7)], ['ch2', at(10)], ['ch3', at(13)], ['ch4', at(16)],
    ['ch5', at(19)], ['payoff', at(22)], ['close', at(24)], ['black', 73.0]]);
  for (const [name, c] of cuts) {
    const i0 = Math.ceil(c * 60 - 1e-6), fr = [];
    for (const k of [-2, -1, 0, 1, 2, 8]) { await p.evaluate(t => window.render(t), (i0 + k) / 60); const f = path.join(out, 'review', `${name}-${k}.png`); await p.screenshot({ path: f }); fr.push(f); }
    const sheet = path.join(out, 'review', `cut-${name}.png`);
    await new Promise(r => spawn('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', ...fr.flatMap(f => ['-i', f]), '-filter_complex',
      fr.map((_, j) => `[${j}]scale=640:360[s${j}]`).join(';') + ';' + fr.map((_, j) => `[s${j}]`).join('') + 'xstack=inputs=6:layout=0_0|w0_0|w0+w1_0|0_h0|w0_h0|w0+w1_h0', sheet], { stdio: 'inherit' }).on('close', r));
    fr.forEach(f => fs.rmSync(f));
  }
  must(cuts.every(([n]) => fs.existsSync(path.join(out, 'review', `cut-${n}.png`))), `${cuts.length} cut sheets`);
  await p.context().close();
}

if (what === 'look') {
  // round 5's look: the phone chapter at fixed beats (lt from bar 16's downbeat), full size, into <out>/look/after-<lt>.png;
  // the same times are cut from round 4's master for the before
  fs.mkdirSync(path.join(out, 'look'), { recursive: true });
  const p = await open('/film.html?t=0');
  await p.evaluate(() => window.film(true));
  for (const lt of [1, 2.5, 3.5, 6.5, 8.6, 10.5]) {
    const t = await p.evaluate(b => Math.round((at(16) + b * BEAT) * 60) / 60, lt);
    await p.evaluate(t => window.render(t), t); await p.screenshot({ path: path.join(out, 'look', `after-${lt}-${t.toFixed(3)}s.png`) });
  }
  must(fs.readdirSync(path.join(out, 'look')).length === 6, 'six frames of the phone chapter');
  await p.context().close();
}

if (what === 'final') {
  // the masters (rounds 4 and 5): the film rendered once at 3840 x 2160 (the page is laid out at 1920 x 1080 and drawn at device
  // scale 2, so every edge is drawn, not scaled), encoded twice in one ffmpeg: the 4K master and the 1080p master (a
  // lanczos downscale of the 4K frames); the track with a 10 ms fade in (no click) and its own tail held to the end
  const dir = path.join(out, 'final'); fs.mkdirSync(path.join(dir, 'stills'), { recursive: true });
  const p = await open('/film.html?t=0', 1080, 2);
  await p.evaluate(() => window.film(true));
  const { FEND, KEYS, STILLS } = await p.evaluate(() => window.FILM);
  const FPS = 60, n = Math.round(FEND * FPS);
  const m4k = path.join(dir, 'ringmaster-trailer-4k.mp4'), m1080 = path.join(dir, 'ringmaster-trailer-1080p.mp4');
  const af = `afade=t=in:st=0:d=0.01,afade=t=out:st=${(FEND - 0.3).toFixed(3)}:d=0.3`;
  const enc = ['-c:v', 'libx264', '-preset', 'slow', '-crf', '16', '-pix_fmt', 'yuv420p', '-r', String(FPS), '-c:a', 'aac', '-b:a', '320k', '-movflags', '+faststart', '-t', FEND.toFixed(3)];
  const ff = spawn('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(FPS), '-i', '-', '-i', music,
    '-filter_complex', `[0:v]split=2[v4][vx];[vx]scale=1920:1080:flags=lanczos[v1];[1:a]${af},asplit=2[a4][a1]`,
    '-map', '[v4]', '-map', '[a4]', ...enc, '-profile:v', 'high', '-level', '5.2', m4k,
    '-map', '[v1]', '-map', '[a1]', ...enc, '-profile:v', 'high', '-level', '4.2', m1080], { stdio: ['pipe', 'inherit', 'inherit'] });
  const done = new Promise(r => ff.on('close', r));
  const still = new Map(STILLS.map((t, k) => [Math.round(t * FPS), `still-${String(k + 1).padStart(2, '0')}-${t.toFixed(2)}s`]));
  const key = new Map(KEYS.map(([f, t]) => [Math.round(t * FPS), `key-${f}`]));
  const POSTER = Math.round(KEYS.find(k => k[0] === '06-lockup')[1] * FPS);
  const t0 = Date.now(), big = [];
  for (let i = 0; i < n; i++) {
    await p.evaluate(t => window.render(t), i / FPS);
    const buf = await p.screenshot({ type: 'png' });
    for (const m of [still, key]) if (m.has(i)) { const f = path.join(dir, 'stills', `${m.get(i)}@4k.png`); fs.writeFileSync(f, buf); big.push(f); }
    if (i === POSTER) fs.writeFileSync(path.join(dir, 'poster-4k.png'), buf);
    if (!ff.stdin.write(buf)) await new Promise(r => ff.stdin.once('drain', r));
    if (i % 600 === 0) console.log(`frame ${i}/${n} (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
  }
  ff.stdin.end();
  const code = await done;
  must(code === 0 && fs.existsSync(m4k) && fs.existsSync(m1080), `the 4K and 1080p masters (${n} frames, ${FEND.toFixed(2)} s, ffmpeg ${code})`);
  const ffr = a => new Promise(r => spawn('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', ...a], { stdio: 'inherit' }).on('close', r));
  // the stills, the key frames and the poster at 1080p, from the 4K frames
  for (const f of [...big, path.join(dir, 'poster-4k.png')]) await ffr(['-i', f, '-vf', 'scale=1920:1080:flags=lanczos', f.replace('@4k', '').replace('-4k', '')]);
  big.forEach(f => fs.rmSync(f));
  // the web copy: 1080p, under 15 MB (GitHub's limit is 10 MB for free accounts' comments, social sites re-encode anyway)
  const web = path.join(dir, 'ringmaster-trailer-web.mp4');
  for (const crf of [24, 27, 30]) {
    await ffr(['-i', m1080, '-c:v', 'libx264', '-preset', 'slow', '-crf', String(crf), '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', web]);
    if (fs.statSync(web).size < 14.5e6) { log(`web copy at CRF ${crf}: ${(fs.statSync(web).size / 1e6).toFixed(1)} MB`); break; }
  }
  must(fs.existsSync(web) && fs.statSync(web).size < 15e6, 'the web copy under 15 MB');
  must(still.size === 20 && [...still.values()].every(f => fs.existsSync(path.join(dir, 'stills', `${f}.png`))), '20 stills and the key frames at 1080p');
  await p.context().close();
  const q = await open('/film.html?scene=sheet&keys=final/stills');
  await q.waitForTimeout(300);
  await q.screenshot({ path: path.join(dir, 'sheet.png') });
  must(fs.existsSync(path.join(dir, 'sheet.png')), 'the key-frame sheet');
  await q.context().close();
}

await b.close(); server.close();
must(errors.length === 0, `no page errors${errors.length ? ': ' + errors.slice(0, 5).join(' | ') : ''}`);
fs.writeFileSync(path.join(out, 'results.txt'), lines.join('\n') + '\n');
process.exit(lines.some(l => l.startsWith('FAIL')) ? 1 : 0);
