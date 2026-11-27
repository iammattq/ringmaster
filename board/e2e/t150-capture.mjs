#!/usr/bin/env node
// T150 (Restart PM shown only at red; its burst thinner and smaller): the same board state before (main) and after, in
// two sample builds. Run by t150-pc.sh:
//   node e2e/t150-capture.mjs <before dist> <after dist> <out>
// Parts (T150_ONLY, comma-separated, default all):
// - burst: Restart PM offered (?pm=red) in the PM strip's head, at 1440 and 402, dark and light, its loop paused at the
//   burst's widest frame (27% of the 4.8 s loop: the rays fully drawn and opaque, in both builds). Per shape and mode, the
//   burst zoomed (burst-<shape>-<mode>-side.png), and the head at its own size (head-<shape>-<mode>-side.png), before beside
//   after. The rays' drawn box and stroke in CSS px go to burst.txt.
// - vitals: ?pm=working&compactions=2 (188k, under red) at 1440 and 402, dark: before shows Restart, after none
//   (vitals-<shape>-side.png); checked, not only shot.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const [beforeDist, afterDist, outArg] = process.argv.slice(2);
if (!beforeDist || !afterDist || !outArg) { console.error('usage: t150-capture.mjs <before dist> <after dist> <out>'); process.exit(2); }
const out = path.resolve(outArg);
fs.mkdirSync(out, { recursive: true });
const only = (process.env.T150_ONLY ?? '').split(',').filter(Boolean), part = n => !only.length || only.includes(n);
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
const results = [], errors = [], notes = [];
const cr = await chromium.launch({ executablePath: exe, headless: true });
const SHAPES = [
  ['phone402', { viewport: { width: 402, height: 874 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true }],
  ['desktop1440', { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 }],
];
const HEAD = '[data-pm-head]';

/** A page on a build, the PM strip showing (the phone taps In progress's pill). */
async function open(build, opts, query, tag) {
  const ctx = await cr.newContext(opts);
  const p = await ctx.newPage(); p.on('pageerror', e => errors.push(`${build} ${tag}: ${e.message}`));
  await p.goto(builds[build].url + '?' + query, { waitUntil: 'networkidle' }); await pause(1200);
  if (opts.hasTouch) { const r = await p.locator('[data-pill="In progress"]').first().boundingBox(); await p.touchscreen.tap(r.x + r.width / 2, r.y + r.height / 2); await pause(800); }
  await p.mouse.move(0, 0);
  await p.locator(HEAD).first().scrollIntoViewIfNeeded(); await pause(300);
  return { ctx, p };
}

/** Before and after side by side, labelled, on the mode's ground: one PNG. */
async function sideBySide(beforeFile, afterFile, file, mode, width) {
  const p = await cr.newPage({ viewport: { width: 400, height: 300 } });
  const img = f => 'data:image/png;base64,' + fs.readFileSync(f).toString('base64');
  const [fg, bg] = mode === 'dark' ? ['#ddd', '#111'] : ['#222', '#f4f4f4'];
  const w = width ? ` style="width:${width}px;image-rendering:pixelated"` : '';
  await p.setContent(`<body style="margin:0;background:${bg};color:${fg};font:600 28px system-ui"><div id="w" style="display:flex;gap:40px;padding:24px;align-items:flex-start;width:max-content">
    <figure style="margin:0"><figcaption style="margin-bottom:12px">Before (main)</figcaption><img${w} src="${img(beforeFile)}"></figure>
    <figure style="margin:0"><figcaption style="margin-bottom:12px">After (T150)</figcaption><img${w} src="${img(afterFile)}"></figure></div></body>`);
  await p.waitForFunction(() => [...document.images].every(i => i.complete));
  await p.locator('#w').screenshot({ path: file });
  await p.close();
}

try {
  if (part('burst')) for (const [shape, opts] of SHAPES) for (const mode of ['dark', 'light']) {
    const tag = `${shape}-${mode}`;
    try {
      const zoom = {}, head = {};
      for (const build of ['before', 'after']) {
        const { ctx, p } = await open(build, opts, `mode=${mode}&pm=red`, `burst ${tag}`);
        const n = await p.locator(`${HEAD} .pm-restart-icon[data-offered]`).count();
        if (n !== 1) throw new Error(`${build}: ${n} offered Restart icons in the head`);
        // the widest frame: every animation of the offer paused at 27% of the loop
        const m = await p.evaluate(() => {
          const b = document.querySelector('[data-pm-head] .pm-restart-icon[data-offered]');
          for (const a of b.getAnimations({ subtree: true })) { a.pause(); a.currentTime = 4800 * 0.27; }
          const svg = b.querySelector('[data-restart-rays]'), ray = svg.querySelector('.ray'), box = svg.getBoundingClientRect();
          const unit = box.width / 16, rays = [...svg.querySelectorAll('.ray')].map(r => r.getBoundingClientRect());
          const ext = { l: Math.min(...rays.map(r => r.left)), r: Math.max(...rays.map(r => r.right)), t: Math.min(...rays.map(r => r.top)), b: Math.max(...rays.map(r => r.bottom)) };
          const cs = getComputedStyle(ray), sw = parseFloat(cs.strokeWidth);
          return { box: box.width, stroke: sw * unit, reach: Math.max(ext.r - ext.l, ext.b - ext.t) + sw * unit, opacity: +cs.opacity, offset: cs.strokeDashoffset };
        });
        notes.push(`${tag} ${build}: rays' box ${m.box.toFixed(1)} px, stroke ${m.stroke.toFixed(2)} px on screen, the burst about ${m.reach.toFixed(1)} px across, ray opacity ${m.opacity}, dashoffset ${m.offset}`);
        await pause(200);
        const r = await p.locator(`${HEAD} .pm-restart-turn`).boundingBox();
        const cx = r.x + r.width / 2, cy = r.y + r.height / 2;
        zoom[build] = `${out}/burst-${tag}-${build}.png`;
        await p.screenshot({ path: zoom[build], clip: { x: cx - 20, y: cy - 20, width: 40, height: 40 } });
        const h = await p.locator(HEAD).first().boundingBox();
        head[build] = `${out}/head-${tag}-${build}.png`;
        await p.screenshot({ path: head[build], clip: { x: h.x, y: h.y - 4, width: h.width, height: h.height + 8 } });
        await ctx.close();
      }
      await sideBySide(zoom.before, zoom.after, `${out}/burst-${tag}-side.png`, mode, 480);
      await sideBySide(head.before, head.after, `${out}/head-${tag}-side.png`, mode);
      results.push(`PASS burst ${tag}: burst-${tag}-side.png, head-${tag}-side.png`);
    } catch (e) { results.push(`FAIL burst ${tag}: ${String(e.message).split('\n')[0]}`); }
  }

  if (part('vitals')) for (const [shape, opts] of SHAPES) {
    const tag = `vitals-${shape}`;
    try {
      const files = {}, count = {};
      for (const build of ['before', 'after']) {
        const { ctx, p } = await open(build, opts, 'mode=dark&pm=working&compactions=2', tag);
        count[build] = await p.locator(`${HEAD} .pm-restart-icon`).count();
        const h = await p.locator(HEAD).first().boundingBox();
        files[build] = `${out}/${tag}-${build}.png`;
        await p.screenshot({ path: files[build], clip: { x: h.x, y: h.y - 4, width: h.width, height: h.height + 8 } });
        await ctx.close();
      }
      await sideBySide(files.before, files.after, `${out}/${tag}-side.png`, 'dark');
      const ok = count.before === 1 && count.after === 0;
      results.push(`${ok ? 'PASS' : 'FAIL'} ${tag}: 188k, two compactions: Restart before ${count.before}, after ${count.after} (${tag}-side.png)`);
    } catch (e) { results.push(`FAIL ${tag}: ${String(e.message).split('\n')[0]}`); }
  }
} finally { await cr.close(); builds.before.server.close(); builds.after.server.close(); }
for (const e of errors) results.push(`FAIL page error: ${e}`);
if (notes.length) fs.writeFileSync(`${out}/burst.txt`, notes.join('\n') + '\n');
console.log([...notes, ...results].join('\n'));
process.exit(results.some(r => r.startsWith('FAIL')) ? 1 : 0);
