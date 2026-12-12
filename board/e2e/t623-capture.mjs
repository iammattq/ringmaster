#!/usr/bin/env node
// T623's before and after: the header's project switcher (and, on the phone, the divider left of it) through a scrolled
// view switch (Idea ↔ Project), and the switcher's open-and-close morph, on the sample preview (pnpm build:sample,
// ?projects=3) at 402×874 (phone, touch) and 1440×900, light and dark, plus the morph under Reduce Motion.
//   node e2e/t623-capture.mjs <dist-sample> <out> <before|after>
// Each strip is the screen's own frames (CDP screencast), one every 40 ms, laid side by side in one png. Alongside it,
// every animation frame's measured box of the switcher's button and the divider goes into <name>.json, and the run
// prints how far each moved on the switch (0 px is still). A record for T623's look: it fails only if a capture fails.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const [distArg, outArg, side] = process.argv.slice(2);
if (!distArg || !outArg || !side) { console.error('usage: t623-capture.mjs <dist-sample> <out> <before|after>'); process.exit(2); }
const dist = path.resolve(distArg), out = path.resolve(outArg);
fs.mkdirSync(out, { recursive: true });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png', '.svg': 'image/svg+xml' };
const server = http.createServer((req, res) => {
  const f = path.join(dist, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/$/, '/index.html'));
  if (!f.startsWith(dist) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
}).listen(0, '127.0.0.1');
await new Promise(r => server.once('listening', r));
const base = `http://127.0.0.1:${server.address().port}/`;
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const pause = ms => new Promise(r => setTimeout(r, ms));
const view = (p, v) => p.locator('[role="tablist"][aria-label="Board"] [role="tab"], [data-view-switch] [role="radio"]').filter({ hasText: new RegExp(`^${v}$`) }).first().click();

// a frame every 40 ms: for a view switch 1400 ms after the tap (the old view fades out first; the scroll changes, and
// before T623 the switcher flew, from about 700 ms), for the morph 720 ms
const STEP = 40, SPAN = 1400, MORPH = 720;

/** Record the screen from now: returns stop(), which gives the frames painted, with their times (ms since the tap). */
async function record(p, clip) {
  const cdp = await p.context().newCDPSession(p), frames = [];
  cdp.on('Page.screencastFrame', f => { frames.push({ t: f.metadata.timestamp * 1000, data: f.data }); cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {}); });
  await cdp.send('Page.startScreencast', { format: 'png', everyNthFrame: 1 });
  await pause(150); // the screencast's first frame: the screen before the tap
  return async t0 => {
    await cdp.send('Page.stopScreencast'); await cdp.detach();
    return { frames, t0, clip };
  };
}

/** The frames at 0, 40, 80 … ms after the tap (each the latest painted by then), laid in a row with their times. */
async function strip(b, { frames, t0, clip }, file, title, span = SPAN) {
  const picks = [];
  for (let at = 0; at <= span; at += STEP) {
    const f = [...frames].reverse().find(x => x.t <= t0 + at) ?? frames[0];
    if (f) picks.push({ at, src: 'data:image/png;base64,' + f.data });
  }
  const pg = await b.newPage({ viewport: { width: 400, height: 300 } });
  await pg.setContent(`<style>body{margin:0;background:#888;font:12px system-ui}h1{font-size:13px;margin:6px}
    .row{display:flex;gap:4px;padding:4px;width:max-content}.f{display:flex;flex-direction:column;align-items:center}
    .c{overflow:hidden;width:${clip.width}px;height:${clip.height}px;position:relative}.c img{position:absolute;left:${-clip.x}px;top:${-clip.y}px}</style>
    <div id="s" style="display:inline-block;width:max-content"><h1>${title}</h1><div class="row">${picks.map(x => `<div class="f"><div class="c"><img src="${x.src}"></div><span>${x.at} ms</span></div>`).join('')}</div></div>`);
  await pg.waitForFunction(() => [...document.images].every(i => i.complete));
  await pg.locator('#s').screenshot({ path: file });
  await pg.close();
}

/** Every animation frame's box of the switcher's button and the divider before it, from the tap for SPAN ms. */
const track = p => p.evaluate(span => new Promise(done => {
  const button = document.querySelector('header .switcher-button'), divider = document.querySelector('header .switcher')?.parentElement?.querySelector('[aria-hidden].w-px')
    ?? document.querySelector('header [aria-hidden].w-px');
  const start = performance.now(), rows = [];
  const tick = () => {
    const t = performance.now() - start, b = button?.getBoundingClientRect(), d = divider?.getBoundingClientRect();
    rows.push({ t: Math.round(t), button: b && { x: +b.x.toFixed(1), y: +b.y.toFixed(1) }, divider: d && { x: +d.x.toFixed(1), y: +d.y.toFixed(1) }, scrollY: scrollY });
    if (t < span) requestAnimationFrame(tick); else done(rows);
  };
  window.__t623go = () => requestAnimationFrame(tick);
  window.__t623go();
}), SPAN);
const moved = (rows, k) => {
  const r = rows.filter(x => x[k]); if (!r.length) return '-';
  const dx = Math.max(...r.map(x => Math.abs(x[k].x - r[0][k].x))), dy = Math.max(...r.map(x => Math.abs(x[k].y - r[0][k].y)));
  return `${Math.max(dx, dy).toFixed(1)} px`;
};

const b = await chromium.launch({ executablePath: exe, headless: true });
let failed = 0;
const CONFIGS = [[402, 874, true, 'light'], [402, 874, true, 'dark'], [1440, 900, false, 'light'], [1440, 900, false, 'dark']];
try {
  for (const [w, h, phone, theme, reduce] of [...CONFIGS.map(c => [...c, false]), [402, 874, true, 'dark', true]]) {
    const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1, colorScheme: theme, reducedMotion: reduce ? 'reduce' : 'no-preference', ...(phone ? { isMobile: true, hasTouch: true } : {}) });
    const p = await ctx.newPage(), tag = `${w}-${theme}${reduce ? '-reduce' : ''}`;
    try {
      await p.goto(base + `?projects=3&mode=${theme}`, { waitUntil: 'networkidle' });
      await p.waitForSelector('#rm-startup', { state: 'detached', timeout: 15_000 }).catch(() => {});
      await p.locator('header .switcher-button').waitFor({ timeout: 15_000 });
      await pause(2500); // the phone's logo has slid away (PhoneBrand), so only the switch moves anything
      const headClip = { x: 0, y: 0, width: Math.min(w, 460), height: phone ? 300 : 260 };
      const screen = { x: 0, y: 0, width: w, height: h };
      if (!reduce) {
        // a scrolled view switch, both ways: Idea scrolled down, tap Project (its own scroll, the top); then tap Idea back
        // the longer view scrolled to its foot (the sample's short Idea view may not scroll at all), then the other view, then back
        const room = {};
        for (const v of ['Features', 'Project']) { await view(p, v); await pause(900); room[v] = await p.evaluate(() => document.documentElement.scrollHeight - innerHeight); }
        const [long, short] = room.Features > room.Project ? ['Features', 'Project'] : ['Project', 'Features'];
        await view(p, long); await pause(900);
        for (const [to, name] of [[short, `switch-to-${short.toLowerCase()}-${tag}`], [long, `switch-to-${long.toLowerCase()}-${tag}`]]) {
          // each view at its foot before the tap (the long one far down; the short one as far as it goes)
          await p.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight)); await pause(500);
          const before = await p.evaluate(() => scrollY);
          const stop = await record(p, phone ? screen : { x: 0, y: 0, width: w, height: 420 });
          const t0 = Date.now();
          const rows = track(p);
          await view(p, to);
          const r = await rows, rec = await stop(t0);
          await strip(b, rec, path.join(out, `${name}-${side}.png`), `${name} (${side}) · scrollY ${before} → ${r.at(-1).scrollY}`);
          fs.writeFileSync(path.join(out, `${name}-${side}.json`), JSON.stringify(r, null, 1));
          console.log(`${name} ${side}: scrollY ${before} → ${r.at(-1).scrollY}; switcher moved ${moved(r, 'button')}, divider moved ${moved(r, 'divider')} over ${r.length} frames`);
          await pause(900);
        }
        await p.evaluate(() => window.scrollTo(0, 0)); await pause(400);
      }
      // the switcher's morph: open, then close (a tap on the name each time)
      for (const name of [`morph-open-${tag}`, `morph-close-${tag}`]) {
        const stop = await record(p, headClip);
        const t0 = Date.now();
        await p.locator('header .switcher-button').click();
        await pause(MORPH + 80);
        await strip(b, await stop(t0), path.join(out, `${name}-${side}.png`), `${name} (${side})`, MORPH);
        console.log(`saved ${name}-${side}`);
      }
    } catch (e) { failed++; console.log(`FAIL ${tag}: ${String(e).split('\n')[0]}`); }
    await ctx.close();
  }
} finally { await b.close(); server.close(); }
process.exit(failed ? 1 : 0);
