#!/usr/bin/env node
// T312: the open add menu's row highlight is a lighter tint of its own fill (a lighter cream on the cream, a lighter blue
// on light theme's blue), not levain light mode's canvas; its forms' text box, focused (each form opens so), has a
// subtler edge, the fill's text mixed into it to 4.5:1, not light mode's near-black (D-T312A; WCAG 1.4.11's 3:1 kept). The same script makes the before (main's page) and the after, on the fixture
// server (fixture-server.mjs):
//   node e2e/t312-capture.mjs <out> <dist> [before|after]
//   menu-<w>-<theme>-<phase>.png                 the open menu, New idea under the pointer (desktop: hovered)
//   menu-focus-<w>-<theme>-<phase>.png           the open menu, New idea focused from the keyboard (its ring)
//   form-<id>-<w>-<theme>-<state>-<phase>.png    each form (task, idea, question), its text box focused and unfocused;
//                                                desktop also form-idea-…-error-focused (past the cap, focused)
//   back-hover-<w>-<theme>-<phase>.png           desktop: the idea form, its back arrow hovered
// The panel alone (16 px round it), 1440 x 900 at 2x or 402 x 874 at 3x (touch). Measures, as JSON lines, every colour
// and contrast the brief names; checks as PASS/FAIL lines (after only; `before` logs NOTE lines). Exits non-zero on a
// FAIL or a page error.
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { openAdd, closeAdd, FIELD, MENU, TRIGGER } from './add-menu.mjs';

const [outArg, distArg, phaseArg = 'after'] = process.argv.slice(2);
if (!outArg || !distArg) { console.error('usage: t312-capture.mjs <out> <dist> [before|after]'); process.exit(2); }
const out = path.resolve(outArg), after = phaseArg === 'after';
fs.mkdirSync(out, { recursive: true });
const here = path.dirname(new URL(import.meta.url).pathname);
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
const pause = ms => new Promise(r => setTimeout(r, ms));
let fails = 0;
const must = (ok, l, extra) => { if (!ok && after) fails++; console.log((ok ? 'PASS ' : after ? 'FAIL ' : 'NOTE (before) ') + l + (extra === undefined ? '' : ' ' + JSON.stringify(extra))); };

const serve = () => {
  const srv = spawn('node', [path.join(here, 'fixture-server.mjs')], { env: { ...process.env, FIXTURE_DIST: path.resolve(distArg) }, stdio: ['ignore', 'pipe', 'inherit'] });
  return new Promise((res, rej) => { srv.stdout.once('data', d => { const port = /localhost:(\d+)/.exec(String(d))?.[1]; port ? res({ srv, base: `http://localhost:${port}/` }) : rej(new Error('no port: ' + d)); }); srv.once('exit', () => rej(new Error('fixture server exited'))); });
};
const errors = [];
const b = await chromium.launch({ executablePath: exe, headless: true });
const SIZES = { 1440: { w: 1440, h: 900, scale: 2 }, 402: { w: 402, h: 874, scale: 3, phone: true } };

// WCAG relative luminance and contrast, from sRGB [r, g, b] (0-255)
const lum = c => { const [r, g, bl] = c.map(v => v / 255).map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * bl; };
const ratio = (a, c) => { const [x, y] = [lum(a), lum(c)].sort((p, q) => q - p); return Math.round(((x + 0.05) / (y + 0.05)) * 100) / 100; };
const hex = c => !c ? 'none' : '#' + c.map(v => v.toString(16).padStart(2, '0')).join('');

/** In the page: an element's computed colours as sRGB (through a canvas, so oklch and color-mix resolve). */
const colours = (p, sel, props) => p.evaluate(({ sel, props }) => {
  const el = typeof sel === 'string' ? document.querySelector(sel) : document.activeElement;
  if (!el) return null;
  const cs = getComputedStyle(el), cx = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  // [r, g, b], or null for none (transparent)
  const rgb = v => { cx.clearRect(0, 0, 1, 1); cx.fillStyle = '#000'; cx.fillStyle = v; cx.fillRect(0, 0, 1, 1); const d = cx.getImageData(0, 0, 1, 1).data; return d[3] === 0 ? null : [...d.slice(0, 3)]; };
  const o = {};
  for (const k of props) o[k] = k.startsWith('--') ? rgb(cs.getPropertyValue(k).trim() || 'transparent') : rgb(cs[k]);
  return o;
}, { sel, props });

const fresh = async ({ size, theme }, act) => {
  const { w, h, scale, phone } = SIZES[size];
  const { srv, base } = await serve();
  const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: scale, isMobile: !!phone, hasTouch: !!phone, colorScheme: theme, reducedMotion: 'no-preference' });
  const p = await ctx.newPage();
  p.on('pageerror', e => errors.push(e.message));
  try {
    await p.goto(`${base}?mode=${theme}`, { waitUntil: 'networkidle' });
    await p.locator('#rm-startup').waitFor({ state: 'detached', timeout: 20000 }).catch(() => {});
    await p.evaluate(() => document.fonts.ready); await pause(1200);
    await act(p, { w, h, phone });
  } finally { await ctx.close(); srv.kill(); }
};
/** The open panel alone, 16 px round it. */
const shot = async (p, name, w, h) => {
  const r = await p.locator(MENU).boundingBox();
  const x = Math.max(0, r.x - 16), y = Math.max(0, r.y - 16);
  await p.screenshot({ path: `${out}/${name}-${phaseArg}.png`, clip: { x, y, width: Math.min(w - x, r.width + 32), height: Math.min(h - y, r.height + 32) } });
};

const numbers = {};
try {
  for (const theme of ['dark', 'light']) {
    for (const size of [1440, 402]) {
      const name = `${size}-${theme}`;
      await fresh({ size, theme }, async (p, { w, h, phone }) => {
        const n = (numbers[name] = {});
        const press = l => (phone ? l.tap() : l.click());
        await press(p.locator(TRIGGER)); await pause(800);
        const fill = (await colours(p, MENU, ['backgroundColor'])).backgroundColor;
        n.fill = hex(fill);

        // the list, New idea under the pointer: the highlight is hover's, (hover: hover) only, so on the phone there is none
        const idea = p.locator('[data-fab-item="idea"]');
        await idea.hover(); await pause(400);
        await shot(p, `menu-${name}`, w, h);
        const row = await colours(p, '[data-fab-item="idea"]', ['backgroundColor', 'color']);
        const quiet = await colours(p, '[data-fab-item="task"]', ['color']);
        n.highlight = hex(row.backgroundColor); n.rowText = hex(row.color); n.restText = hex(quiet.color);
        // with no highlight (touch) the row is on the fill
        const under = row.backgroundColor ?? fill;
        n.highlightVsFill = ratio(under, fill);
        n.textOnHighlight = ratio(row.color, under);
        n.restTextOnFill = ratio(quiet.color, fill);
        if (!phone) {
          const [fr, fg, fb] = fill;
          const tint = row.backgroundColor ?? fill;
          must(tint.join() !== fill.join(), `${name}: the hovered row shows a highlight`, n.highlight);
          must(lum(tint) > lum(fill), `${name}: the highlight is lighter than the fill`, { highlight: n.highlight, fill: n.fill });
          // a tint of the fill's own hue: its channels keep the fill's order (cream: r > g > b; blue: b > g > r)
          const order = c => [0, 1, 2].sort((i, j) => c[j] - c[i]).join();
          must(order(tint) === order([fr, fg, fb]), `${name}: the highlight is the fill's own hue, not white or grey`, { highlight: n.highlight, fill: n.fill });
          must(n.textOnHighlight >= 4.5, `${name}: the row's text on the highlight is AA`, n.textOnHighlight);
        } else must(!row.backgroundColor, `${name}: no highlight sticks on touch (hover is (hover: hover) only)`, n.highlight);
        must(n.restTextOnFill >= 4.5, `${name}: the rows' text on the fill is AA`, n.restTextOnFill);

        // New idea from the keyboard: the ring (the panel's text colour on a fill, levain's ringOnFill) stays clear
        if (!phone) await p.mouse.move(10, 10);
        await p.keyboard.press('Shift');
        await idea.evaluate(e => e.focus()); await pause(300);
        await shot(p, `menu-focus-${name}`, w, h);
        const ring = await colours(p, '[data-fab-item="idea"]', ['--color-border-focus', 'backgroundColor']);
        n.ring = hex(ring['--color-border-focus']);
        n.ringVsFill = ratio(ring['--color-border-focus'], fill);
        n.ringVsHighlight = ratio(ring['--color-border-focus'], under);
        must(await idea.evaluate(e => e.matches(':focus-visible')), `${name}: the focused row shows its focus ring`);
        must(n.ringVsFill >= 3 && n.ringVsHighlight >= 3, `${name}: the focus ring is 3:1 on the fill and on the highlight`, { fill: n.ringVsFill, highlight: n.ringVsHighlight });

        // each form, its box focused (it opens so), then not
        for (const id of ['task', 'idea', 'question']) {
          await openAdd(p, id, press); await pause(300);
          const box = FIELD[id];
          const focused = await p.evaluate(s => document.activeElement === document.querySelector(s), box);
          await shot(p, `form-${id}-${name}-focused`, w, h);
          const f = await colours(p, box, ['borderTopColor', 'backgroundColor', 'color']);
          await p.locator(box).evaluate(e => e.blur()); await pause(300);
          await shot(p, `form-${id}-${name}-unfocused`, w, h);
          const u = await colours(p, box, ['borderTopColor', 'backgroundColor']);
          const k = (n[id] = { focused, focusBorder: hex(f.borderTopColor), border: hex(u.borderTopColor), boxBg: hex(u.backgroundColor) });
          k.borderVsFill = ratio(u.borderTopColor, fill);
          k.borderVsBox = ratio(u.borderTopColor, u.backgroundColor);
          k.focusBorderVsFill = ratio(f.borderTopColor, fill);
          k.textOnBox = ratio(f.color, f.backgroundColor);
          must(focused, `${name} ${id}: the form opens with its box focused`);
          // D-T312A: the focused edge is the subtler one, the fill's text mixed in to 4.5:1 (main's: 16:1); the unfocused
          // border is levain's, unchanged (logged in the numbers)
          must(k.focusBorderVsFill >= 4.5 && k.focusBorderVsFill < 5, `${name} ${id}: the focused box's border is 4.5:1 against the fill (not near-black)`, k.focusBorderVsFill);
          must(k.textOnBox >= 4.5, `${name} ${id}: the box's text is AA`, k.textOnBox);
        }
        // desktop: the back arrow hovered (its hover is the canvas too), and the idea's box in error, focused (its red stays)
        if (!phone) {
          await openAdd(p, 'idea', press); await pause(300);
          const back = p.locator('[data-fab-level="idea"] [data-fab-back]');
          await back.hover(); await pause(400);
          await shot(p, `back-hover-${name}`, w, h);
          const bk = await colours(p, '[data-fab-level="idea"] [data-fab-back]', ['backgroundColor', 'color']);
          n.backHover = hex(bk.backgroundColor);
          must(!!bk.backgroundColor && n.backHover === n.highlight, `${name}: the back arrow's hover is the row highlight`, { back: n.backHover, highlight: n.highlight });
          must(ratio(bk.color, bk.backgroundColor ?? fill) >= 4.5, `${name}: the back arrow's text on its hover is AA`);
          await p.mouse.move(10, 10);
          await p.locator(FIELD.idea).fill('x'.repeat(2001)); await pause(300);
          await p.locator(FIELD.idea).focus(); await pause(300);
          await p.locator(FIELD.idea).evaluate(e => e.scrollTo(0, 0));
          await shot(p, `form-idea-${name}-error-focused`, w, h);
          const e = await colours(p, FIELD.idea, ['borderTopColor', '--color-error']);
          n.errorBorder = hex(e.borderTopColor); n.error = hex(e['--color-error']);
          must(await p.locator(FIELD.idea).getAttribute('aria-invalid') === 'true', `${name}: past the cap the box is in error`);
          must(n.errorBorder === n.error, `${name}: the box in error, focused, keeps levain's red edge`, { border: n.errorBorder, error: n.error });
          await p.locator(FIELD.idea).fill(''); await pause(200);
        }
        await closeAdd(p);
        console.log(`${name}-${phaseArg}: ${JSON.stringify(n)}`);
      });
    }
  }
  must(errors.length === 0, 'no page errors', errors);
} finally { await b.close(); }
fs.writeFileSync(`${out}/numbers-${phaseArg}.json`, JSON.stringify(numbers, null, 2) + '\n');
console.log(`t312-capture ${phaseArg}: ${fails ? fails + ' FAIL' : 'all PASS'}`);
process.exit(fails ? 1 : 0);
