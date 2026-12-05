#!/usr/bin/env node
// T420 (D-imgproc rule 4, review 1): an image card's look shows its phone capture and its still beside the
// reference/result pair. On the fixture server (fixture-server.mjs) with one look added, L20: its After the fixture's
// screenshot, its target the fixture's target marked `reference`, `phone` a portrait capture and `still` a static image
// (both drawn by the browser first and served by this script). One frame: L20's window open, the same on both sides:
//   node e2e/t420-capture.mjs <out> <dist> [before|after]
//   look-<w>-<theme>-<phase>.png   at 1440 x 900 (2x) and 402 x 874 (3x, a phone), dark and light
// Checks as PASS/FAIL lines (after only; `before`, main's page, logs NOTE lines); exits non-zero on a FAIL or a page error.
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const [outArg, distArg, phaseArg = 'after'] = process.argv.slice(2);
if (!outArg || !distArg) { console.error('usage: t420-capture.mjs <out> <dist> [before|after]'); process.exit(2); }
const out = path.resolve(outArg), after = phaseArg === 'after';
fs.mkdirSync(out, { recursive: true });
const here = path.dirname(new URL(import.meta.url).pathname);
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
const pause = ms => new Promise(r => setTimeout(r, ms));
let fails = 0;
const must = (ok, l, extra) => { if (!ok && after) fails++; console.log((ok ? 'PASS ' : after ? 'FAIL ' : 'NOTE (before) ') + l + (extra === undefined ? '' : ' ' + JSON.stringify(extra))); };
const b = await chromium.launch({ executablePath: exe, headless: true });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 't420-'));

// the phone capture (portrait: the picture in a card at phone size) and the still, drawn by the browser
const draw = async (file, w, h, html) => {
  const ctx = await b.newContext({ viewport: { width: w, height: h } });
  const p = await ctx.newPage();
  await p.setContent(`<body style="margin:0;height:100vh;font:600 22px system-ui">${html}</body>`);
  await p.screenshot({ path: file });
  await ctx.close();
};
const phonePng = path.join(tmp, 'phone.png'), stillPng = path.join(tmp, 'still.png');
await draw(phonePng, 390, 844, `<div style="background:#1b1712;color:#f3e7d3;height:100%;display:grid;grid-template-rows:auto 1fr auto;padding:24px;box-sizing:border-box;gap:16px">
  <span>Curiosities</span><div style="border-radius:16px;background:radial-gradient(circle at 40% 35%,#e9b45c,#7a3d1c 60%,#24140c)"></div><span style="font-weight:400;font-size:17px">The boombox, in the card at phone size</span></div>`);
await draw(stillPng, 800, 500, `<div style="height:100%;background:radial-gradient(circle at 45% 40%,#e9b45c,#7a3d1c 55%,#1b1712);color:#fff;display:grid;place-items:end start;padding:24px;box-sizing:border-box">A still of the page</div>`);

const s = JSON.parse(fs.readFileSync(path.join(here, 'fixture', 'state.json'), 'utf8'));
const L7 = s.queue.look.find(l => l.id === 'L7');
s.queue = { ...s.queue, look: [{ ...L7, id: 'L20', title: 'Boombox, in the phoenix style', what: 'The boombox redrawn from the designer\'s reference: the reference beside it, the picture in the card at phone size, and a still of the page.', target: 'target.jpg', reference: true, phone: 'phone.png', still: 'still.png', link: 'http://localhost:5173/demos/curiosities/', links: [] }, ...s.queue.look] };
fs.writeFileSync(path.join(tmp, 'state.json'), JSON.stringify(s));

const serve = () => {
  const srv = spawn('node', [path.join(here, 'fixture-server.mjs')], { env: { ...process.env, FIXTURE_DIST: path.resolve(distArg), FIXTURE_STATE: path.join(tmp, 'state.json'), FIXTURE_PULSE_MS: '0' }, stdio: ['ignore', 'pipe', 'inherit'] });
  return new Promise((res, rej) => { srv.stdout.once('data', d => { const port = /localhost:(\d+)/.exec(String(d))?.[1]; port ? res({ srv, base: `http://localhost:${port}/` }) : rej(new Error('no port: ' + d)); }); srv.once('exit', () => rej(new Error('fixture server exited'))); });
};
const SIZES = { 1440: { w: 1440, h: 900, scale: 2 }, 402: { w: 402, h: 874, scale: 3, phone: true } };
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const errors = [];
try {
  for (const theme of ['dark', 'light']) for (const size of [1440, 402]) {
    const { w, h, scale, phone } = SIZES[size], name = `${size}-${theme}`;
    const { srv, base } = await serve();
    const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: scale, ...(phone ? { isMobile: true, hasTouch: true, userAgent: IPHONE } : {}), colorScheme: theme, reducedMotion: 'reduce' });
    await ctx.route(/\/api\/file\?.*phone\.png/, r => r.fulfill({ path: phonePng, contentType: 'image/png' }));
    await ctx.route(/\/api\/file\?.*still\.png/, r => r.fulfill({ path: stillPng, contentType: 'image/png' }));
    const p = await ctx.newPage();
    p.on('pageerror', e => errors.push(`${name}: ${e.message}`));
    try {
      await p.goto(`${base}?mode=${theme}`, { waitUntil: 'networkidle' });
      await p.locator('#rm-startup').waitFor({ state: 'detached', timeout: 20000 }).catch(() => {});
      await p.evaluate(() => document.fonts.ready); await pause(800);
      if (!phone) await p.mouse.move(w - 4, h - 4);
      await p.evaluate(() => dispatchEvent(new CustomEvent('rm-open', { detail: 'L20' }))); await pause(1200);
      await p.evaluate(() => Promise.all([...document.querySelectorAll('[role="dialog"] img')].map(i => i.decode().catch(() => {}))));
      await pause(300);
      const m = await p.evaluate(() => {
        const d = [...document.querySelectorAll('[role="dialog"]')].at(-1);
        const img = alt => { const e = d?.querySelector(`img[alt="${alt}"]`); if (!e) return null; const r = e.getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height), loaded: e.complete && e.naturalWidth > 0 }; };
        const img2 = alt => { const e = d?.querySelector(`img[alt="${alt}"]`); return e ? { ...img(alt), top: Math.round(e.getBoundingClientRect().top), bottom: Math.round(e.getBoundingClientRect().bottom), aspect: +(e.naturalWidth / e.naturalHeight).toFixed(3), shown: +(e.getBoundingClientRect().width / e.getBoundingClientRect().height).toFixed(3), fit: getComputedStyle(e).objectFit } : null; };
        // review 2: is what's below the fold scrolled (the body scrolls, data-dialog-scroll) or clipped (overflow hidden)?
        const box = d?.querySelector('[data-dialog-scroll]'), br = box?.getBoundingClientRect();
        const checked = [...(d?.querySelectorAll('p') ?? [])].find(e => /^Checked on /.test(e.textContent ?? ''));
        const cr = checked?.getBoundingClientRect();
        return { dialog: !!d, after: img('After'), phone: img2('Phone'), still: img2('Still'), pair: !!d?.querySelector('[aria-label="View After"]'), pageWide: document.documentElement.scrollWidth > innerWidth,
          body: box && { overflowY: getComputedStyle(box).overflowY, scrollHeight: box.scrollHeight, clientHeight: box.clientHeight, top: Math.round(br.top), bottom: Math.round(br.bottom) },
          checked: cr && { top: Math.round(cr.top), bottom: Math.round(cr.bottom) } };
      });
      await p.screenshot({ path: `${out}/look-${name}-${phaseArg}.png` });
      console.log(`${name}: ${JSON.stringify(m)}`);
      must(m.dialog && !!m.after?.loaded, `${name}: L20 opened with its After`);
      must(m.pair, `${name}: the After still opens the reference/result pair`);
      must(!!m.phone?.loaded && !!m.still?.loaded, `${name}: the phone capture and the still show beside it`, { phone: m.phone, still: m.still });
      must(!m.pageWide, `${name}: the page never scrolls sideways`);
      // review 2: Phone and Still whole (shown at their own aspect, not cropped), and at 1440 everything in frame
      const whole = x => !!x && Math.abs(x.aspect - x.shown) / x.aspect < 0.03;
      must(whole(m.phone) && whole(m.still), `${name}: the phone capture and the still are shown whole, not cropped`, { phone: m.phone, still: m.still });
      if (!phone) {
        const inBody = x => !!x && !!m.body && x.top >= m.body.top && x.bottom <= m.body.bottom;
        must(inBody(m.still) && inBody(m.phone), `${name}: the Phone and the Still are in frame without scrolling`, { body: m.body, still: m.still });
        must(inBody(m.checked), `${name}: the Checked-on line is in frame without scrolling`, { body: m.body, checked: m.checked });
      }
    } finally { await ctx.close(); srv.kill(); }
  }
  must(errors.length === 0, 'no page errors', errors);
} finally { await b.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
console.log(`t420-capture ${phaseArg}: ${fails ? fails + ' FAIL' : 'all PASS'}`);
process.exit(fails ? 1 : 0);
