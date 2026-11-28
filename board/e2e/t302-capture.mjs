#!/usr/bin/env node
// T302 (D-T302): on a large screen a look's window is wider and its pictures bigger; the phone is unchanged. On the
// fixture server (fixture-server.mjs, FIXTURE_STATE: its sample state with the pair L8 + D14 of fixture/pair.json and a
// look with a recording, L10), each frame is one dialog open, the same look in the same state on both sides:
//   node e2e/t302-capture.mjs <out> <dist> [before|after]
//   look-<w>-<theme>-<phase>.png         L7 alone: its After thumbnail (it opens its Before on the slider)
//   look-rec-<w>-<theme>-<phase>.png     L10 alone: its recording (paused on its poster: reduced motion) and its After
//   pair-look-<w>-<theme>-<phase>.png    L8, step 1 of the pair, Good picked
//   pair-decide-<w>-<theme>-<phase>.png  D14, step 2, after Next
// Sizes 1440 x 900, 1920 x 1080 (2x) and 402 x 874 (3x, a phone), dark and light. Reduced motion, so the recording
// shows its poster and nothing is mid-motion. The recording is a 2 s webm the script records first and serves itself
// (the fixture server has no video). Each frame's sizes go into <out>/sizes-<phase>.json; checks as PASS/FAIL lines
// (after only; `before` logs NOTE lines); exits non-zero on a FAIL or a page error.
//   node e2e/t302-capture.mjs <out> --diff     compares each before/after pair of <out> pixel by pixel (the 402s must match,
//                                              within NOISE: Chromium's run-to-run rasterising of a scaled image)
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const [outArg, distArg, phaseArg = 'after'] = process.argv.slice(2);
if (!outArg || !distArg) { console.error('usage: t302-capture.mjs <out> <dist> [before|after] | <out> --diff'); process.exit(2); }
const out = path.resolve(outArg), after = phaseArg === 'after';
fs.mkdirSync(out, { recursive: true });
const here = path.dirname(new URL(import.meta.url).pathname);
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
const pause = ms => new Promise(r => setTimeout(r, ms));
let fails = 0;
const must = (ok, l, extra) => { if (!ok && after) fails++; console.log((ok ? 'PASS ' : after ? 'FAIL ' : 'NOTE (before) ') + l + (extra === undefined ? '' : ' ' + JSON.stringify(extra))); };
const b = await chromium.launch({ executablePath: exe, headless: true });

/** The largest channel difference (of 255) still the same frame: rasterising noise. */
const NOISE = 8;
if (distArg === '--diff') {
  // every <frame>-before.png with its -after.png: how many pixels differ (a canvas in the browser, no image library here)
  const p = await (await b.newContext()).newPage();
  const lines = [];
  for (const f of fs.readdirSync(out).filter(f => f.endsWith('-before.png')).sort()) {
    const a = path.join(out, f), z = path.join(out, f.replace('-before.png', '-after.png'));
    if (!fs.existsSync(z)) continue;
    const url = x => 'data:image/png;base64,' + fs.readFileSync(x).toString('base64');
    const d = await p.evaluate(async ([u, v]) => {
      const load = s => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = s; });
      const [i, j] = await Promise.all([load(u), load(v)]);
      if (i.width !== j.width || i.height !== j.height) return { size: [i.width, i.height, j.width, j.height] };
      const px = img => { const c = new OffscreenCanvas(img.width, img.height), x = c.getContext('2d'); x.drawImage(img, 0, 0); return x.getImageData(0, 0, img.width, img.height).data; };
      const m = px(i), n = px(j); let diff = 0, box = null, max = 0;
      for (let k = 0; k < m.length; k += 4) if (m[k] !== n[k] || m[k + 1] !== n[k + 1] || m[k + 2] !== n[k + 2] || m[k + 3] !== n[k + 3]) {
        diff++;
        max = Math.max(max, Math.abs(m[k] - n[k]), Math.abs(m[k + 1] - n[k + 1]), Math.abs(m[k + 2] - n[k + 2]), Math.abs(m[k + 3] - n[k + 3]));
        const x = (k / 4) % i.width, y = Math.floor(k / 4 / i.width);
        box = box ? [Math.min(box[0], x), Math.min(box[1], y), Math.max(box[2], x), Math.max(box[3], y)] : [x, y, x, y];
      }
      // where they differ, in image pixels: [left, top, right, bottom]
      return diff ? { diff, of: m.length / 4, box, max } : { diff, of: m.length / 4 };
    }, [url(a), url(z)]);
    const frame = f.replace('-before.png', '');
    lines.push(`${frame}: ${JSON.stringify(d)}`);
    // the phone's frame is main's: no pixel differs by more than NOISE on any channel. Chromium rasterises a scaled
    // image (the JPEG thumbnail, the video's poster) and the sheets' shadows and scrim up to 5 levels apart from run to
    // run, in a different frame each run (T302 report); a layout or colour change is far more than that
    if (/-402-/.test(frame)) { const ok = !d.size && (d.max ?? 0) <= NOISE; fails += ok ? 0 : 1; console.log((ok ? 'PASS ' : 'FAIL ') + `${frame}: the phone's frame is main's (${d.diff ? `${d.diff} px differ by at most ${d.max}/255` : 'pixel for pixel'})`, JSON.stringify(d)); }
    else console.log(`${frame}: ${JSON.stringify(d)}`);
  }
  const phones = lines.filter(l => /-402-/.test(l)).length;
  if (phones !== 8) { fails++; console.log(`FAIL the phone's 8 frames (4 dialogs, 2 themes) each have a before and an after: ${phones}`); }
  fs.writeFileSync(path.join(out, 'diff.txt'), lines.join('\n') + '\n');
  await b.close();
  console.log(`t302-capture diff: ${fails ? fails + ' FAIL' : 'all PASS'}`);
  process.exit(fails ? 1 : 0);
}

// the state: the sample, with the pair first and L10, a look with a recording
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 't302-'));
const load = f => JSON.parse(fs.readFileSync(path.join(here, 'fixture', f), 'utf8'));
const s = load('state.json'), pair = load('pair.json');
const L7 = s.queue.look.find(l => l.id === 'L7');
s.queue = { ...s.queue, decide: [...pair.decide, ...s.queue.decide], look: [...pair.look, ...s.queue.look,
  { ...L7, id: 'L10', title: 'Launch screen wipes in', what: 'The launch screen holds, then wipes left to right into the board. The recording plays below.', recording: 'wipe.webm', target: undefined, noBefore: 'a new motion' }] };
fs.writeFileSync(path.join(tmp, 'state.json'), JSON.stringify(s));

// the recording: 2 s of a box crossing a strip, recorded by the browser
const webm = path.join(tmp, 'wipe.webm');
{
  const ctx = await b.newContext({ viewport: { width: 800, height: 450 }, recordVideo: { dir: path.join(tmp, 'raw'), size: { width: 800, height: 450 } } });
  const p = await ctx.newPage();
  await p.setContent(`<body style="margin:0;background:#101418;display:grid;place-items:center;height:100vh;font:600 28px system-ui;color:#fff">
    <div style="position:absolute;inset:0;background:#3b6cf6;transform-origin:left;animation:w 1.6s ease-in-out infinite"></div><span style="position:relative">Launch screen</span>
    <style>@keyframes w{0%{transform:scaleX(0)}100%{transform:scaleX(1)}}</style></body>`);
  await pause(2000);
  const v = p.video();
  await ctx.close();
  fs.renameSync(await v.path(), webm);
}

const serve = () => {
  const srv = spawn('node', [path.join(here, 'fixture-server.mjs')], { env: { ...process.env, FIXTURE_DIST: path.resolve(distArg), FIXTURE_STATE: path.join(tmp, 'state.json'), FIXTURE_PULSE_MS: '0' }, stdio: ['ignore', 'pipe', 'inherit'] });
  return new Promise((res, rej) => { srv.stdout.once('data', d => { const port = /localhost:(\d+)/.exec(String(d))?.[1]; port ? res({ srv, base: `http://localhost:${port}/` }) : rej(new Error('no port: ' + d)); }); srv.once('exit', () => rej(new Error('fixture server exited'))); });
};
const errors = [], sizes = {};
const SIZES = { 1440: { w: 1440, h: 900, scale: 2 }, 1920: { w: 1920, h: 1080, scale: 2 }, 402: { w: 402, h: 874, scale: 3, phone: true } };
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';

/** The front dialog and its pictures, measured. */
const measure = p => p.evaluate(() => {
  const r = e => { if (!e) return null; const x = e.getBoundingClientRect(); return { w: Math.round(x.width), h: Math.round(x.height) }; };
  const d = document.querySelector('[data-dialog-stack] [data-stack-depth="0"]') ?? [...document.querySelectorAll('[role="dialog"]')].at(-1);
  // T302 review 1: does the window show everything at once? `scroll`: how far its scroller scrolls (0 = all in view);
  // `room`: how much taller the window could grow before it hits its max-height; `inView`: the "Checked on" line, the
  // Staging link and the Send button each wholly inside the scroller's visible box at the top of the scroll.
  const scrollers = d ? [d, ...d.querySelectorAll('*')].filter(e => /auto|scroll/.test(getComputedStyle(e).overflowY) && e.scrollHeight > e.clientHeight + 1) : [];
  const seen = e => {
    if (!e) return null;
    const x = e.getBoundingClientRect(), s = scrollers.find(c => c.contains(e)), box = s?.getBoundingClientRect() ?? { top: 0, bottom: innerHeight };
    return x.top >= Math.max(0, box.top) - 1 && x.bottom <= Math.min(innerHeight, box.bottom) + 1;
  };
  const leaf = re => d && [...d.querySelectorAll('p, span, a, button, div')].find(e => re.test(e.textContent ?? '') && ![...e.children].some(c => re.test(c.textContent ?? '')));
  const maxH = d ? parseFloat(getComputedStyle(d).maxHeight) : NaN;
  return { dialog: r(d), after: r(d?.querySelector('img[alt="After"]')), recording: r(d?.querySelector('[data-recording] video')),
    shot: r(d?.querySelector('img')), pageWide: document.documentElement.scrollWidth > innerWidth,
    scroll: scrollers.reduce((n, e) => n + e.scrollHeight - e.clientHeight, 0),
    room: d && Number.isFinite(maxH) ? Math.round(maxH - d.getBoundingClientRect().height) : null,
    inView: { checked: seen(leaf(/^Checked on/)), staging: seen(leaf(/Staging/)), send: seen(leaf(/^Send$/)) } };
});

try {
  for (const theme of ['dark', 'light']) for (const size of [1440, 1920, 402]) {
    const { w, h, scale, phone } = SIZES[size], name = `${size}-${theme}`;
    const { srv, base } = await serve();
    const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: scale, ...(phone ? { isMobile: true, hasTouch: true, userAgent: IPHONE } : {}), colorScheme: theme, reducedMotion: 'reduce' });
    await ctx.route(/\/api\/file\?.*wipe\.webm/, r => r.fulfill({ path: webm, contentType: 'video/webm' }));
    const p = await ctx.newPage();
    p.on('pageerror', e => errors.push(`${name}: ${e.message}`));
    const press = l => (phone ? l.tap() : l.click());
    const open = async id => {
      await p.goto(`${base}?mode=${theme}`, { waitUntil: 'networkidle' });
      await p.locator('#rm-startup').waitFor({ state: 'detached', timeout: 20000 }).catch(() => {});
      await p.evaluate(() => document.fonts.ready); await pause(800);
      if (!phone) await p.mouse.move(w - 4, h - 4);
      await p.evaluate(id => dispatchEvent(new CustomEvent('rm-open', { detail: id })), id); await pause(1200);
      await p.evaluate(() => Promise.all([...document.querySelectorAll('[role="dialog"] img')].map(i => i.decode().catch(() => {}))));
      await pause(300);
    };
    const shot = async frame => { const m = await measure(p); sizes[`${frame}-${name}`] = m; await p.screenshot({ path: `${out}/${frame}-${name}-${phaseArg}.png` }); return m; };
    try {
      await open('L7');
      const look = await shot('look');
      await open('L10');
      const rec = await shot('look-rec');
      await open('L8');
      const dialog = p.getByRole('dialog');
      await press(dialog.getByRole('group', { name: 'The look' }).getByRole('button', { name: 'Good' })); await pause(300);
      const pl = await shot('pair-look');
      await press(dialog.getByRole('button', { name: 'Next', exact: true })); await pause(1200);
      const pd = await shot('pair-decide');
      console.log(`${name}: ${JSON.stringify({ look, rec, pl, pd })}`);
      must(!!look.dialog && !!look.after && !!rec.recording && !!pl.dialog && !!pd.dialog, `${name}: each dialog opened, with its pictures`);
      must(![look, rec, pl, pd].some(m => m.pageWide), `${name}: the page never scrolls sideways`);
      if (phone) {
        // the whole frame against main's is the --diff step
        must(look.after.w === 128 && look.after.h === 96 && rec.recording.w <= 576, `${name}: the phone's thumbnail is 128 x 96 and the recording within max-w-xl, as on main`, { after: look.after, rec: rec.recording });
      } else {
        const want = size === 1920 ? 1280 : 1024;
        must([look, rec, pl, pd].every(m => m.dialog.w === want), `${name}: a lone look and both steps of the pair are ${want} px wide`, [look, rec, pl, pd].map(m => m.dialog.w));
        must(look.after.w > 400 && Math.abs(look.after.w / look.after.h - 1.6) < 0.02, `${name}: the After is the image whole at its aspect (1200 x 750), not the 128 px thumbnail`, look.after);
        must(look.after.h <= h - 544 + 1, `${name}: no taller than the screen less 34rem`, look.after);
        must(look.scroll === 0 && Object.values(look.inView).every(Boolean), `${name}: a lone look shows its picture, the Checked-on line, its links and Send without scrolling`, { scroll: look.scroll, room: look.room, inView: look.inView });
        // a recording look: at 1920 it fits, as on main; at 1440 main's scrolls too, and its recording stays at least main's 324 px tall
        if (size === 1920) must(rec.scroll === 0 && Object.values(rec.inView).every(Boolean), `${name}: a look with a recording shows everything without scrolling, as on main`, { scroll: rec.scroll, room: rec.room, inView: rec.inView });
        else must(rec.recording.h >= 324, `${name}: a look with a recording keeps its recording at least main's 324 px tall (its window scrolls, as main's does here)`, { recording: rec.recording, scroll: rec.scroll });
        console.log(`${name}: the pair's look step (reported, not required): ${JSON.stringify({ scroll: pl.scroll, room: pl.room, inView: pl.inView })}`);
        must(rec.after.w === 128 && rec.after.h === 96, `${name}: a look with a recording keeps its screenshot a 128 x 96 thumbnail`, rec.after);
        must(rec.recording.w > 576, `${name}: the recording is wider than main's max-w-xl (576 px)`, rec.recording);
        must(pd.shot === null || pd.shot.w <= 128, `${name}: the decide's step keeps its own pictures as they were`, pd.shot);
      }
    } finally { await ctx.close(); srv.kill(); }
  }
  must(errors.length === 0, 'no page errors', errors);
} finally { await b.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
fs.writeFileSync(path.join(out, `sizes-${phaseArg}.json`), JSON.stringify(sizes, null, 1));
console.log(`t302-capture ${phaseArg}: ${fails ? fails + ' FAIL' : 'all PASS'}`);
process.exit(fails ? 1 : 0);
