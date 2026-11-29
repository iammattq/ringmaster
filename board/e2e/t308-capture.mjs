#!/usr/bin/env node
// T308: the ring and the word mark centred on one line. On the fixture server (fixture-server.mjs; its sample state with
// sample-site working and nothing waiting, so the switcher's mark is the ring), it measures each mark against its drawn
// pixels and the frames for the look:
//   node e2e/t308-capture.mjs <out> <dist> <tag> [<y>]
// <tag> names the frames (before, after, or a reading). <y> (optional) forces the reading: the word mark's margins set to
// a ring-tall band around y <y> of its 184 box (main's way), so a frame shows where the ring would sit on that y.
// Where (each in dark and light):
//   desktop  1440 x 900 at 1x and 2x: the header's ring and word mark; the switcher's ring and the project's name
//   phone    402 x 874 at 3x (touch): the header's ring and word mark on load (its slide held), the menu's top row, the
//            switcher's ring and name after the slide
// For each pair, in CSS px from the top of the page: the ring's middle (its circle's centre, and its ink on a pixel scan
// of a 1x/2x/3x shot), the word mark's box (its flex box: the svg less its margins) and its ink (the path's bbox and the
// pixel scan), and the name's line box, ink and x-height middle (its baseline less half an x). Into <out>/measure-<tag>.json
// and as lines on stdout. After only: PASS/FAIL lines, the 0.5 px checks of the brief (the boxes hug their drawings,
// the ring's middle on the word's y 73.4 (D-T308) and on the name's x-height middle).
// Zoom frames at 6x (a pixel shows), the look's: zoom-header-<theme>-<tag>.png (desktop: the ring to the switcher's
// chevron) and zoom-phone-<theme>-<tag>.png (the phone header on load), each a fixed clip, the same before and after.
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const [outArg, distArg, tag, yArg] = process.argv.slice(2);
if (!outArg || !distArg || !tag) { console.error('usage: t308-capture.mjs <out> <dist> <tag> [<y>]'); process.exit(2); }
const out = path.resolve(outArg), after = tag === 'after';
fs.mkdirSync(out, { recursive: true });
const here = path.dirname(new URL(import.meta.url).pathname);
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
const pause = ms => new Promise(r => setTimeout(r, ms));
const lines = [], errors = [], all = {};
let fails = 0;
const must = (ok, l, extra) => { if (!after) return; if (!ok) fails++; lines.push((ok ? 'PASS ' : 'FAIL ') + l + (extra === undefined ? '' : ' ' + JSON.stringify(extra))); };

// the state: sample-site working and nothing waiting there, so the mark beside the name is the ring (T76: working)
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 't308-'));
const s = JSON.parse(fs.readFileSync(path.join(here, 'fixture', 'state.json'), 'utf8'));
s.projects = s.projects.map(p => (p.name === 'sample-site' ? { ...p, waiting: 0, blocked: 0, working: true } : p));
fs.writeFileSync(path.join(tmp, 'state.json'), JSON.stringify(s));
const serve = () => {
  const srv = spawn('node', [path.join(here, 'fixture-server.mjs')], { env: { ...process.env, FIXTURE_DIST: path.resolve(distArg), FIXTURE_STATE: path.join(tmp, 'state.json'), FIXTURE_PULSE_MS: '0' }, stdio: ['ignore', 'pipe', 'inherit'] });
  return new Promise((res, rej) => { srv.stdout.once('data', d => { const port = /localhost:(\d+)/.exec(String(d))?.[1]; port ? res({ srv, base: `http://localhost:${port}/` }) : rej(new Error('no port: ' + d)); }); srv.once('exit', () => rej(new Error('fixture server exited'))); });
};
// a reading: main's margins, set to a 1.25rem band (the ring) around y of the 1.75rem word mark's 184 box
const ring = 184 * 1.25 / 1.75;
const reading = yArg === undefined ? '' : `.rmb .wordmark { margin-top: calc(var(--h) * ${-(+yArg - ring / 2)} / 184) !important; margin-bottom: calc(var(--h) * ${-(184 - +yArg - ring / 2)} / 184) !important; }`;
// the phone's logo holds 1 s (PhoneMenu LOGO_HOLD) and then slides away; held here so a 3x and a 6x shot can be taken
const HOLD = `{ const st = window.setTimeout; window.setTimeout = (f, ms, ...a) => (ms === 1000 && window.__holdLogo ? 0 : st(f, ms, ...a)); }`;

/** Each mark's box and drawing, in CSS px; `scope` is the brand's row. */
const geometry = (p, scope) => p.evaluate(sel => {
  const root = document.querySelector(sel);
  if (!root) return null;
  const R = e => { const r = e.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, mid: (r.top + r.bottom) / 2 }; };
  const o = {};
  const logo = root.querySelector('svg.logo'), wm = root.querySelector('svg.wordmark');
  if (logo) o.ring = { box: R(logo), circle: R(logo.querySelector('circle')), stroke: parseFloat(getComputedStyle(logo).strokeWidth) };
  if (wm) {
    const b = R(wm), cs = getComputedStyle(wm), mt = parseFloat(cs.marginTop), mb = parseFloat(cs.marginBottom);
    const vb = wm.viewBox.baseVal, k = (b.bottom - b.top) / vb.height;
    o.word = { svg: b, flex: { top: b.top - mt, bottom: b.bottom + mb, mid: (b.top - mt + b.bottom + mb) / 2 }, path: R(wm.querySelector('path')),
      viewBox: [vb.x, vb.y, vb.width, vb.height], k, at: y => b.top + (y - vb.y) * k };
    // where main's comment puts the word's middle (y 68.6), the cap band's (58.7) and the x-height's (91.5), on screen
    o.word.y = Object.fromEntries([['68.6', 68.6], ['58.7', 58.7], ['91.5', 91.5]].map(([n, y]) => [n, b.top + (y - vb.y) * k]));
    delete o.word.at;
  }
  const others = root.querySelector('.others svg'), name = root.querySelector('.switcher-button .truncate');
  if (others) o.others = { box: R(others), circle: R(others.querySelector('circle') ?? others) };
  if (name) {
    // the baseline: a probe on it; the x-height from the font's own metrics
    const probe = document.createElement('span'); probe.style.cssText = 'display:inline-block;width:0;height:0;vertical-align:baseline';
    name.appendChild(probe); const base = probe.getBoundingClientRect().bottom; probe.remove();
    // the x's and the H's drawn heights: each glyph drawn 10x on a canvas, its inked rows counted (measureText's
    // bounding box comes back rounded to whole pixels)
    const cs = getComputedStyle(name), big = parseFloat(cs.fontSize) * 10;
    const drawn = ch => {
      const cv = document.createElement('canvas'); cv.width = big * 2; cv.height = big * 2;
      const c = cv.getContext('2d'); c.font = `${cs.fontWeight} ${big}px ${cs.fontFamily}`; c.fillText(ch, big / 2, big * 1.5);
      const d = c.getImageData(0, 0, cv.width, cv.height).data; let top = -1;
      for (let Y = 0; Y < cv.height && top < 0; Y++) for (let X = 0; X < cv.width; X++) if (d[(Y * cv.width + X) * 4 + 3] > 127) { top = Y; break; }
      return (big * 1.5 - top) / 10;
    };
    const x = drawn('x'), cap = drawn('H');
    o.name = { box: R(name), text: name.textContent, baseline: base, xHeight: x, xMid: base - x / 2, capMid: base - cap / 2, font: `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}` };
  }
  return o;
}, scope);

/** The ink rows (CSS px, from the page's top) of each x-range [left, right] in a shot of `clip` at `scale`. */
const ink = async (p, clip, scale, ranges) => {
  const png = await p.screenshot({ clip, scale: 'device' });
  const scan = await p.context().browser().newContext().then(c => c.newPage());
  const r = await scan.evaluate(async ([u, ranges, scale]) => {
    const i = new Image(); await new Promise((ok, no) => { i.onload = ok; i.onerror = no; i.src = u; });
    const c = new OffscreenCanvas(i.width, i.height), x = c.getContext('2d'); x.drawImage(i, 0, 0);
    const d = x.getImageData(0, 0, i.width, i.height).data, px = (X, Y) => d.subarray((Y * i.width + X) * 4, (Y * i.width + X) * 4 + 3);
    return ranges.map(([l, rr]) => {
      const x0 = Math.max(0, Math.floor(l * scale)), x1 = Math.min(i.width, Math.ceil(rr * scale));
      // the ground: the range's most common colour (the bar's background)
      const count = new Map();
      for (let Y = 0; Y < i.height; Y++) for (let X = x0; X < x1; X++) { const k = px(X, Y).join(); count.set(k, (count.get(k) ?? 0) + 1); }
      const bg = [...count].sort((a, b) => b[1] - a[1])[0][0].split(',').map(Number);
      // a row is inked where any pixel strays more than 24/255 from the ground (antialiased edges included)
      let top = -1, bottom = -1;
      for (let Y = 0; Y < i.height; Y++) {
        let hit = false;
        for (let X = x0; X < x1 && !hit; X++) { const q = px(X, Y); hit = Math.max(Math.abs(q[0] - bg[0]), Math.abs(q[1] - bg[1]), Math.abs(q[2] - bg[2])) > 24; }
        if (hit) { if (top < 0) top = Y; bottom = Y + 1; }
      }
      return top < 0 ? null : { top: top / scale, bottom: bottom / scale };
    });
  }, ['data:image/png;base64,' + png.toString('base64'), ranges.map(([l, rr]) => [l - clip.x, rr - clip.x]), scale]);
  await scan.context().close();
  return r.map(v => v && { top: v.top + clip.y, bottom: v.bottom + clip.y, mid: (v.top + v.bottom) / 2 + clip.y });
};

/** Measure a row: the ring and the word mark, or the switcher's ring and the name. */
const measure = async (p, sel, scale, at) => {
  const g = await geometry(p, sel);
  if (!g) { lines.push(`NOTE ${tag} ${at}: no ${sel}`); return null; }
  const rowBox = await p.locator(sel).first().boundingBox();
  // on whole CSS px, so the shot's first row is the clip's top at every scale
  const clip = { x: Math.max(0, Math.floor(rowBox.x) - 4), y: Math.max(0, Math.floor(rowBox.y) - 8), width: Math.ceil(rowBox.width) + 8, height: Math.ceil(rowBox.height) + 16 };
  const pairs = [];
  if (g.ring && g.word) {
    // the ring's ink up to the word's left edge; the word's from there on (the ring's box holds its whole drawing)
    const [ri, wi] = await ink(p, clip, scale, [[g.ring.box.left - 2, g.word.svg.left - 0.5], [g.word.svg.left, g.word.svg.right + 2]]);
    pairs.push({ what: 'brand', ring: { box: g.ring.box, circle: g.ring.circle, stroke: g.ring.stroke, ink: ri }, word: { ...g.word, ink: wi } });
  }
  if (g.others && g.name) {
    const [ri, ni] = await ink(p, clip, scale, [[g.others.box.left - 1, g.others.box.right + 1], [g.name.box.left, g.name.box.right]]);
    pairs.push({ what: 'switcher', ring: { box: g.others.box, circle: g.others.circle, ink: ri }, name: { ...g.name, ink: ni } });
  }
  all[`${at}`] = pairs;
  for (const q of pairs) {
    const f = n => (n == null ? '-' : n.toFixed(2));
    if (q.what === 'brand') {
      const r = q.ring, w = q.word;
      lines.push(`${tag} ${at} brand: ring box ${f(r.box.top)}-${f(r.box.bottom)} (mid ${f(r.box.mid)}), circle mid ${f(r.circle.mid)}, ink ${f(r.ink?.top)}-${f(r.ink?.bottom)} (mid ${f(r.ink?.mid)}) | word flex box ${f(w.flex.top)}-${f(w.flex.bottom)} (mid ${f(w.flex.mid)}), svg ${f(w.svg.top)}-${f(w.svg.bottom)}, path ${f(w.path.top)}-${f(w.path.bottom)} (mid ${f(w.path.mid)}), ink ${f(w.ink?.top)}-${f(w.ink?.bottom)} (mid ${f(w.ink?.mid)}), y58.7 ${f(w.y['58.7'])} y68.6 ${f(w.y['68.6'])} y91.5 ${f(w.y['91.5'])}`);
      lines.push(`${tag} ${at} brand offsets (ring mid minus): word flex box ${f(r.circle.mid - w.flex.mid)}, word ink ${f(r.circle.mid - w.path.mid)}; the ring's middle on the word: y ${f(w.viewBox[1] + (r.circle.mid - w.svg.top) / w.k)} of 184; ring ink past its box ${f(r.box.top - (r.ink?.top ?? r.box.top))} top, ${f((r.ink?.bottom ?? r.box.bottom) - r.box.bottom)} bottom; word ink past its flex box ${f(w.flex.top - w.path.top)} top, ${f(w.path.bottom - w.flex.bottom)} bottom, past its svg box ${f(w.svg.top - w.path.top)} top, ${f(w.path.bottom - w.svg.bottom)} bottom`);
    } else {
      const r = q.ring, n = q.name;
      lines.push(`${tag} ${at} switcher: ring box ${f(r.box.top)}-${f(r.box.bottom)} (mid ${f(r.box.mid)}), circle mid ${f(r.circle.mid)}, ink ${f(r.ink?.top)}-${f(r.ink?.bottom)} (mid ${f(r.ink?.mid)}) | name "${n.text}" line ${f(n.box.top)}-${f(n.box.bottom)} (mid ${f(n.box.mid)}), ink ${f(n.ink?.top)}-${f(n.ink?.bottom)}, baseline ${f(n.baseline)}, x-height ${f(n.xHeight)}, x mid ${f(n.xMid)}, cap mid ${f(n.capMid)}`);
      lines.push(`${tag} ${at} switcher offsets (ring mid minus): name line box ${f(r.circle.mid - n.box.mid)}, x mid ${f(r.circle.mid - n.xMid)}, cap mid ${f(r.circle.mid - n.capMid)}`);
    }
  }
  return pairs;
};

const b = await chromium.launch({ executablePath: exe, headless: true });
try {
  for (const theme of ['dark', 'light']) {
    const { srv, base } = await serve();
    try {
      // desktop at 1x and 2x, measured; at 6x, the zoom
      for (const scale of [1, 2, 6]) {
        const at = `1440@${scale}x-${theme}`;
        const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: scale, colorScheme: theme, reducedMotion: 'reduce' });
        const p = await ctx.newPage();
        p.on('pageerror', e => errors.push(`${at}: ${e.message}`));
        await p.goto(`${base}?mode=${theme}`, { waitUntil: 'networkidle' });
        await p.locator('#rm-startup').waitFor({ state: 'detached', timeout: 20000 }).catch(() => {});
        if (reading) await p.addStyleTag({ content: reading });
        await p.evaluate(() => document.fonts.ready); await pause(800);
        await p.mouse.move(1436, 896);
        if (scale < 6) await measure(p, 'header :has(> svg.logo)', scale, at);
        else {
          const hb = await p.locator('header').first().boundingBox();
          await p.screenshot({ path: `${out}/zoom-header-${theme}-${tag}.png`, clip: { x: hb.x, y: hb.y, width: 300, height: hb.height } });
        }
        await ctx.close();
      }
      // the phone at 3x (measured) and 6x (the zoom): the header on load, its logo held; then (3x) the slide let go, for
      // the switcher's ring beside the name and the menu's top row (its ring and word mark)
      const phone = async (scale, hold, at) => {
        const ctx = await b.newContext({ viewport: { width: 402, height: 874 }, deviceScaleFactor: scale, colorScheme: theme, reducedMotion: 'reduce', isMobile: true, hasTouch: true });
        if (hold) await ctx.addInitScript(`window.__holdLogo = true; ${HOLD}`);
        const p = await ctx.newPage();
        p.on('pageerror', e => errors.push(`${at}: ${e.message}`));
        await p.goto(`${base}?mode=${theme}`, { waitUntil: 'networkidle' });
        await p.locator('#rm-startup').waitFor({ state: 'detached', timeout: 20000 }).catch(() => {});
        if (reading) await p.addStyleTag({ content: reading });
        await p.locator(`[data-phone-brand="${hold ? 'logo' : 'menu'}"]`).waitFor({ timeout: 10000 });
        await p.evaluate(() => document.fonts.ready); await pause(900);
        return { ctx, p };
      };
      for (const scale of [3, 6]) {
        const at = `402@${scale}x-${theme}`;
        const { ctx, p } = await phone(scale, true, at);
        if (scale === 3) await measure(p, 'header [data-phone-brand]', scale, `${at} header`);
        else {
          const hb = await p.locator('header').first().boundingBox();
          await p.screenshot({ path: `${out}/zoom-phone-${theme}-${tag}.png`, clip: { x: hb.x, y: hb.y, width: 260, height: Math.min(hb.height, 64) } });
        }
        await ctx.close();
      }
      {
        const at = `402@3x-${theme}`;
        const { ctx, p } = await phone(3, false, at);
        await measure(p, 'header [data-phone-brand]', 3, `${at} switcher`);
        const mb = await p.getByRole('button', { name: 'Menu' }).boundingBox();
        await p.touchscreen.tap(mb.x + mb.width / 2, mb.y + mb.height / 2); await pause(1000);
        await measure(p, '[data-menu-row="top"]', 3, `${at} menu`);
        await ctx.close();
      }
    } finally { srv.kill(); }
  }
} finally { await b.close(); }

// the brief's checks (after only), every place, both themes: each box hugs its drawing (within 0.5 px each side: the
// path's own bbox for the word, the circle's bbox and its stroke for the ring), the ring's middle
// on the word's pin (y 73.4) and on the name's x-height middle, within 0.5 px
const hugs = (box, ink) => Math.abs(box.top - ink.top) <= 0.5 && Math.abs(box.bottom - ink.bottom) <= 0.5;
for (const [at, pairs] of Object.entries(all)) for (const q of pairs) {
  if (q.what === 'brand') {
    const pin = q.word.svg.top + (73.4 - q.word.viewBox[1]) * q.word.k;
    must(Math.abs(q.ring.circle.mid - pin) <= 0.5, `${at}: the ring's middle is the word mark's y 73.4`, { ring: q.ring.circle.mid, pin, onWord: q.word.viewBox[1] + (q.ring.circle.mid - q.word.svg.top) / q.word.k });
    must(hugs(q.word.svg, q.word.path), `${at}: the word mark's box is its drawing`, { box: q.word.svg, path: q.word.path });
    // the ring: its circle and half its stroke each way. Its pixels sit up to 0.4 px lower at the top, where its gap is
    // (the arcs end 18 degrees either side of the top), and a 1x or 2x scan rounds to whole device pixels; both logged
    const stroke = { top: q.ring.circle.top - q.ring.stroke / 2, bottom: q.ring.circle.bottom + q.ring.stroke / 2 };
    must(hugs(q.ring.box, stroke), `${at}: the ring's box is its drawing (its circle, stroked)`, { box: q.ring.box, stroke, pixels: q.ring.ink });
  } else must(Math.abs(q.ring.circle.mid - q.name.xMid) <= 0.5, `${at}: the switcher's ring centres on the name's x-height`, { ring: q.ring.circle.mid, x: q.name.xMid });
}
fs.writeFileSync(path.join(out, `measure-${tag}.json`), JSON.stringify(all, null, 1));
for (const l of lines) console.log(l);
for (const e of errors) console.log(`FAIL page error: ${e}`);
console.log(`t308-capture ${tag}: ${fails + errors.length ? `${fails + errors.length} FAIL` : 'done'}`);
process.exit(fails || errors.length ? 1 : 0);
