#!/usr/bin/env node
// T448: on a phone the keyboard covered the answer box in an item's sheet. On the fixture server (fixture-server.mjs,
// FIXTURE_DIST: the build to show; its sample state plus D20, a decide with 4 options, and the pair L8 + D14 of
// fixture/pair.json), the same frames before (main's build) and after (this branch's):
//   node e2e/t448-capture.mjs <out> <dist> [before|after]
//   decide-402-<theme>-<phase>.png    D20's sheet, its own-words box focused and 3 lines typed, the keyboard up
//   run-402-<theme>-<phase>.png       R4's sheet, its notes box, the same
//   pair-402-<theme>-<phase>.png      the pair's step 2 (D14), its own-words box, the same
//   decide-1440-<theme>-<phase>.png   D20's dialog on desktop, the box focused and typed (no keyboard): unchanged
// The keyboard: a headless browser has none, so before the page loads the check puts a visual viewport in
// window.visualViewport that it can shorten, as iOS's keyboard does (the layout viewport keeps its height), and draws
// the covered strip as a grey band: KEYBOARD px, the keyboard and its form bar on a 402 x 874 iPhone. The page sees
// only what Safari gives it: a visualViewport resize event and a shorter height.
// After only, PASS or FAIL each: the box's whole height, and the sheet's top, sit between the screen's top and the
// keyboard; still so after more lines are typed; with the keyboard gone the sheet's bottom inset is back; the desktop
// dialog gets no inset. `before` logs NOTE lines. Exits non-zero on a FAIL or a page error.
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const [outArg, distArg, phaseArg = 'after'] = process.argv.slice(2);
if (!outArg || !distArg) { console.error('usage: t448-capture.mjs <out> <dist> [before|after]'); process.exit(2); }
const out = path.resolve(outArg), after = phaseArg === 'after';
fs.mkdirSync(out, { recursive: true });
const here = path.dirname(new URL(import.meta.url).pathname);
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
const pause = ms => new Promise(r => setTimeout(r, ms));
let fails = 0;
const must = (ok, l, extra) => { if (!ok && after) fails++; console.log((ok ? 'PASS ' : after ? 'FAIL ' : 'NOTE (before) ') + l + (ok || extra === undefined ? '' : ' ' + JSON.stringify(extra))); };

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 't448-'));
const load = f => JSON.parse(fs.readFileSync(path.join(here, 'fixture', f), 'utf8'));
const s = load('state.json'), pair = load('pair.json');
const D20 = {
  id: 'D20', title: 'Live notes on each card: build the notes pane?',
  q: 'Each card could carry a live notes pane the builder reads between steps. Which scope for the first version?',
  rec: 'A: Build the notes pane with a priced Tell the builder button (scope changes confirmed first, waking a cold builder allowed on press); the scoring later',
  options: [
    'A: Build the notes pane with a priced Tell the builder button (scope changes confirmed first, waking a cold builder allowed on press); the scoring later',
    'B: Notes pane only, no line to the builder',
    'C: A, and start the scoring now for the scope check',
    'D: Not now',
  ],
};
s.queue = { ...s.queue, decide: [D20, ...pair.decide, ...s.queue.decide], look: [...pair.look, ...s.queue.look] };
fs.writeFileSync(path.join(tmp, 'state.json'), JSON.stringify(s));

const serve = () => {
  const srv = spawn('node', [path.join(here, 'fixture-server.mjs')], { env: { ...process.env, FIXTURE_DIST: path.resolve(distArg), FIXTURE_STATE: path.join(tmp, 'state.json'), FIXTURE_PULSE_MS: '0' }, stdio: ['ignore', 'pipe', 'inherit'] });
  return new Promise((res, rej) => { srv.stdout.once('data', d => { const port = /localhost:(\d+)/.exec(String(d))?.[1]; port ? res({ srv, base: `http://localhost:${port}/` }) : rej(new Error('no port: ' + d)); }); srv.once('exit', () => rej(new Error('fixture server exited'))); });
};

/** Before the page loads: a visual viewport the check can shorten, as a phone's keyboard does (window.__keyboard(px)). */
const VIEWPORT = () => {
  let kb = 0;
  const v = new EventTarget();
  for (const [k, f] of Object.entries({ height: () => innerHeight - kb, width: () => innerWidth, offsetTop: () => 0, offsetLeft: () => 0, pageTop: () => scrollY, pageLeft: () => scrollX, scale: () => 1 }))
    Object.defineProperty(v, k, { get: f });
  Object.defineProperty(window, 'visualViewport', { get: () => v, configurable: true });
  window.__keyboard = px => {
    kb = px;
    let band = document.getElementById('sim-keyboard');
    if (!band) { band = document.createElement('div'); band.id = 'sim-keyboard'; document.body.append(band); }
    band.style.cssText = `position:fixed;left:0;right:0;bottom:0;height:${px}px;z-index:2147483647;pointer-events:none;background:rgba(128,128,128,.55);display:${px ? 'grid' : 'none'};place-items:center;font:600 14px system-ui;color:#fff`;
    band.textContent = 'keyboard (simulated)';
    v.dispatchEvent(new Event('resize'));
  };
};

const SIZES = { 1440: { w: 1440, h: 900, scale: 2 }, 402: { w: 402, h: 874, scale: 3, phone: true } };
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const KEYBOARD = 386;
const WORDS = 'B, but keep the Tell the builder button on the list for later:\nthe pane alone is enough to try it on two cards first,\nthen we look at what the builder actually reads';
const MORE = '\nand one more line, so the box has to scroll inside itself while the keyboard stays up';
const errors = [];

// each frame: [name, item to open, step region (the pair's) or none, size]
const FRAMES = [['decide', 'D20', null, 402], ['run', 'R4', null, 402], ['pair', 'L8', 'Step 2 of 2: Decide D14', 402], ['decide', 'D20', null, 1440]];

const b = await chromium.launch({ executablePath: exe, headless: true });
try {
  for (const theme of ['dark']) for (const [frame, id, step, size] of FRAMES) {
    const { w, h, scale, phone } = SIZES[size], name = `${frame}-${size}-${theme}`, tag = `${name}`;
    const { srv, base } = await serve();
    const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: scale, ...(phone ? { isMobile: true, hasTouch: true, userAgent: IPHONE } : {}), colorScheme: theme, reducedMotion: 'reduce' });
    await ctx.addInitScript(VIEWPORT);
    const p = await ctx.newPage();
    p.on('pageerror', e => errors.push(`${name}: ${e.message}`));
    const press = l => (phone ? l.tap() : l.click());
    try {
      await p.goto(`${base}?mode=${theme}`, { waitUntil: 'networkidle' });
      await p.locator('#rm-startup').waitFor({ state: 'detached', timeout: 20000 }).catch(() => {});
      await p.evaluate(() => document.fonts.ready); await pause(800);
      if (!phone) await p.mouse.move(w - 4, h - 4);
      await p.evaluate(id => dispatchEvent(new CustomEvent('rm-open', { detail: id })), id); await pause(1200);
      const dialog = p.getByRole('dialog');
      if (step) {
        const s1 = dialog.getByRole('region', { name: 'Step 1 of 2: Look L8' });
        await press(s1.getByRole('group', { name: 'The look' }).getByRole('button', { name: 'Good' })); await pause(300);
        await press(s1.getByRole('button', { name: 'Next', exact: true })); await pause(1200);
      }
      const scope = step ? dialog.getByRole('region', { name: step }) : dialog;
      const box = scope.locator('textarea#comment');
      if (!(await box.count())) { must(false, `${tag}: the answer box is there`); continue; }
      await press(box); await box.fill(WORDS); await pause(200);
      if (phone) { await p.evaluate(px => window.__keyboard(px), KEYBOARD); await pause(600); }
      const top = phone ? h - KEYBOARD : h;
      const at = async () => {
        const r = await box.boundingBox(), sh = await dialog.boundingBox();
        return { boxTop: Math.round(r.y), boxBottom: Math.round(r.y + r.height), sheetTop: Math.round(sh.y), keyboardFrom: top };
      };
      const m = await at();
      await p.screenshot({ path: `${out}/${name}-${phaseArg}.png` });
      if (phone) {
        must(m.boxTop >= 0 && m.boxBottom <= top, `${tag}: with the keyboard up, the whole box is above it (box ${m.boxTop}–${m.boxBottom}, keyboard from ${top})`, m);
        must(m.sheetTop >= 0, `${tag}: …and the sheet's top is on screen (${m.sheetTop})`, m);
        await box.press('End'); await box.type(MORE); await pause(400);
        const m2 = await at();
        must(m2.boxTop >= 0 && m2.boxBottom <= top, `${tag}: …still so with more lines typed (box ${m2.boxTop}–${m2.boxBottom})`, m2);
        const f = await box.evaluate(e => document.activeElement === e);
        must(f, `${tag}: …and the box keeps the focus`);
        await p.evaluate(() => window.__keyboard(0)); await pause(400);
        const gone = await p.evaluate(() => document.documentElement.style.getPropertyValue('--rm-keyboard'));
        must(gone === '', `${tag}: with the keyboard gone, the page's inset is cleared`, gone);
      } else {
        const kb = await p.evaluate(() => document.documentElement.style.getPropertyValue('--rm-keyboard'));
        must(kb === '', `${tag}: desktop: no keyboard inset`, kb);
        console.log(`NOTE ${tag}: dialog top ${m.sheetTop}, box ${m.boxTop}–${m.boxBottom}`);
      }
    } finally { await ctx.close(); srv.kill(); }
  }
  must(errors.length === 0, 'no page errors', errors);
} finally { await b.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
console.log(`t448-capture ${phaseArg}: ${fails ? fails + ' FAIL' : 'all PASS'}`);
process.exit(fails ? 1 : 0);
