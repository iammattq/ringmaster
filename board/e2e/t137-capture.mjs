#!/usr/bin/env node
// T137 (the PM's strip at the top of In progress, no PM card, no + PM; T139: the vitals and Restart in the strip's head,
// none in the header): the same board state before and after, side by side. Two sample builds (the before one is main
// before T137 with this branch's fixture copied in, so both draw the same facts), on one held clock: desktop 1440 and the
// phone at 402 (In progress's pill tapped), dark and light; the sample as it is (the PM working), Restart offered (?pm=red,
// still: the shots reduce motion), and no PM running (?pm=none). Each scene: both shots and a side-by-side image (before
// left, after right) into <out>; the page's errors fail it. L-T137b adds the icons' motion as frame sheets (below).
// Run by t137-pc.sh: node e2e/t137-capture.mjs <before dist> <after dist> <out>
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const [beforeDist, afterDist, outArg] = process.argv.slice(2);
if (!beforeDist || !afterDist || !outArg) { console.error('usage: t137-capture.mjs <before dist> <after dist> <out>'); process.exit(2); }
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
const only = (process.env.T137_SHOTS ?? '').split(',').filter(Boolean);
const NOW = Date.parse('2026-11-24T12:00:00Z');
const results = [], errors = [];
const b = await chromium.launch({ executablePath: exe, headless: true });

/** One scene in one build: its shot's path. `query`: extra search params (the PM's reading). */
async function shoot(build, tag, viewport, phone, mode, query) {
  const ctx = await b.newContext({ viewport, reducedMotion: 'reduce', ...(phone ? { deviceScaleFactor: 3, isMobile: true, hasTouch: true } : { deviceScaleFactor: 2 }) });
  const p = await ctx.newPage(); p.on('pageerror', e => errors.push(`${build} ${tag}: ${e.message}`));
  await p.clock.setFixedTime(NOW);
  await p.goto(builds[build].url + `?mode=${mode}${query}`, { waitUntil: 'networkidle' }); await pause(1500);
  if (phone) { await p.locator('[data-pill="In progress"]').first().tap(); await pause(900); }
  await p.mouse.move(0, 0); await pause(300);
  // a page taller than the phone's viewport: grow the viewport to it first. The full-page shot would otherwise resize the
  // emulated phone itself, and Chromium reports (hover: hover) during that resize, so the cards' hover-only Queue
  // (.reveal) fades out in the shot though it shows on a phone (T136 review)
  if (phone) { const h = await p.evaluate(() => document.documentElement.scrollHeight); if (h > viewport.height) { await p.setViewportSize({ width: viewport.width, height: h }); await pause(300); } }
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
    <figure style="margin:0"><figcaption style="margin-bottom:12px">After (T137)</figcaption><img src="${img(afterFile)}"></figure></div></body>`);
  await p.waitForFunction(() => [...document.images].every(i => i.complete));
  await p.locator('#w').screenshot({ path: file });
  await p.close();
}

try {
  const shapes = [['desktop1440', { width: 1440, height: 900 }, false], ['phone402', { width: 402, height: 874 }, true]];
  for (const [label, viewport, phone] of shapes) {
    for (const mode of ['dark', 'light']) {
      for (const [state, query] of [['sample', ''], ['restart', '&pm=red'], ['nopm', '&pm=none']]) {
        const tag = `${label}-${mode}-${state}`;
        if (only.length && !only.includes(tag)) continue;
        try {
          const before = await shoot('before', tag, viewport, phone, mode, query), after = await shoot('after', tag, viewport, phone, mode, query);
          await sideBySide(before, after, `${out}/${tag}-side.png`, mode);
          results.push(`PASS ${tag}: ${tag}-side.png`);
        } catch (e) { results.push(`FAIL ${tag}: couldn't take the shots (${String(e.message).split('\n')[0]})`); }
      }
    }
  }
  // L-T137b, the icons' motion as frames (the after build, desktop, dark and light): the log's icons held at set times by
  // pausing their animations (deterministic, no timing). motion-<mode>-loop.png: every line's icon given its kind's loop
  // (in the board only the newest line's loops; here all 5 kinds at once, to show each), at 0 to 720 ms of the 4.8 s
  // cycle (the move is in its first ~770 ms, then still). motion-<mode>-arrive.png: a line's icon easing in, 0 to 200 ms.
  for (const mode of ['dark', 'light']) {
    if (only.length && !only.includes(`motion-${mode}`)) continue;
    try {
      const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 3 });
      const p = await ctx.newPage(); p.on('pageerror', e => errors.push(`after motion-${mode}: ${e.message}`));
      await p.clock.setFixedTime(NOW);
      await p.goto(builds.after.url + `?mode=${mode}`, { waitUntil: 'networkidle' }); await pause(1500); await p.mouse.move(0, 0);
      const lines = p.locator('[data-pm-log] .pm-lines').first();
      const frames = async (name, sel, times) => {
        const shots = [];
        for (const t of times) {
          await p.evaluate(([sel, t]) => { for (const e of document.querySelectorAll(sel)) for (const a of e.getAnimations()) { a.pause(); a.currentTime = t; } }, [sel, t]);
          shots.push([t, (await lines.screenshot()).toString('base64')]);
        }
        const s = await b.newPage({ viewport: { width: 400, height: 300 } });
        const [fg, bg] = mode === 'dark' ? ['#ddd', '#111'] : ['#222', '#f4f4f4'];
        await s.setContent(`<body style="margin:0;background:${bg};color:${fg};font:600 28px system-ui"><div id="w" style="display:flex;flex-wrap:wrap;gap:24px 40px;padding:24px;width:2600px">${
          shots.map(([t, d]) => `<figure style="margin:0"><figcaption style="margin-bottom:8px">${t} ms</figcaption><img style="width:1200px" src="data:image/png;base64,${d}"></figure>`).join('')}</div></body>`);
        await s.waitForFunction(() => [...document.images].every(i => i.complete));
        await s.locator('#w').screenshot({ path: `${out}/motion-${mode}-${name}.png` }); await s.close();
      };
      await p.addStyleTag({ content: '.rmb .pm-lines li .pm-kind > .lucide { animation: var(--rm-pm-loop, none) 4800ms var(--rm-ease-out) 0ms infinite !important; }' });
      await pause(200);
      await frames('loop', '[data-pm-log] .pm-kind > .lucide', [0, 80, 160, 240, 320, 400, 480, 560, 640, 720]);
      await frames('arrive', '[data-pm-log] .pm-kind', [0, 50, 100, 150, 200]);
      await ctx.close();
      results.push(`PASS motion-${mode}: motion-${mode}-loop.png, motion-${mode}-arrive.png`);
    } catch (e) { results.push(`FAIL motion-${mode}: couldn't take the frames (${String(e.message).split('\n')[0]})`); }
  }
} finally { await b.close(); builds.before.server.close(); builds.after.server.close(); }
for (const e of errors) results.push(`FAIL page error: ${e}`);
console.log(results.join('\n'));
process.exit(results.some(r => r.startsWith('FAIL')) ? 1 : 0);
