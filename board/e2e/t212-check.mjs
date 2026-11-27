#!/usr/bin/env node
// T212: on the phone, sliding from an empty Queued column to In progress (cards) and back must never show a blank
// column. A fixture server (fixture-server.mjs, the sample state with Queued emptied: next = []) serves FIXTURE_DIST (or
// ../dist); at 402 x 874 with touch, Chromium and WebKit (iPhone emulation), dark and light:
//   - swipe (Chromium only, CDP touch): a finger fling from Queued to In progress, then back
//   - pill (both engines): a tap on In progress's pill (the strip's smooth scroll), then on Queued's
// Per rAF during each slide: for each column in view, the px of it that should show (its content, to the screen's bottom)
// but don't (clipped by its section or the strip): "blank". A slide with a frame over 2 px blank FAILs.
// Frames: Chromium's CDP screencast (every painted frame, ~16 ms apart), WebKit's screenshots as fast as they come; each
// slide's frames also as one contact sheet, <tag>-<engine>-<theme>-<how>-<dir>-strip.png. Into <out>:
//   <tag>-<engine>-<theme>-<how>-<dir>/NNN-<ms>ms.(jpg|png), trace.txt, the strip, and results.txt (PASS/FAIL lines).
//   node e2e/t212-check.mjs <out> [before|after]       (after the page is built: pnpm build; FIXTURE_DIST for another build)
import { chromium, webkit, devices } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const here = path.dirname(new URL(import.meta.url).pathname);
const out = path.resolve(process.argv[2] ?? 't212-out'), tag = process.argv[3] ?? 'after';
fs.mkdirSync(out, { recursive: true });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 't212-'));
const state = JSON.parse(fs.readFileSync(path.join(here, 'fixture', 'state.json'), 'utf8'));
state.next = [];
const stateFile = path.join(tmp, 'state.json');
fs.writeFileSync(stateFile, JSON.stringify(state));

const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const pause = ms => new Promise(r => setTimeout(r, ms));
const W = 402, H = 874;
const lines = [];
const srv = spawn('node', [path.join(here, 'fixture-server.mjs')], { env: { ...process.env, FIXTURE_STATE: stateFile }, stdio: ['ignore', 'pipe', 'inherit'] });
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { srv.kill(); process.exit(1); });
const port = await new Promise((res, rej) => { srv.stdout.once('data', d => res(/localhost:(\d+)/.exec(String(d))?.[1] ?? rej(new Error('no port: ' + d)))); srv.once('exit', () => rej(new Error('fixture server exited'))); });
const base = `http://localhost:${port}/`;

const engines = { chromium: await chromium.launch({ executablePath: exe, headless: true }), webkit: await webkit.launch({ headless: true }) };
const IPHONE = devices['iPhone 15 Pro'] ?? {};

// the per-frame trace, installed in the page: __go starts it, __rows holds it
const TRACE = () => {
  window.__rows = []; window.__go = false;
  const tick = () => {
    if (window.__go) {
      const strip = document.querySelector('[data-strip]'), sr = strip.getBoundingClientRect();
      const row = [Math.round(performance.now()), Math.round(strip.scrollLeft)];
      let worst = 0;
      for (const s of document.querySelectorAll('[data-strip] section[data-column]')) {
        const r = s.getBoundingClientRect();
        if (r.right <= 1 || r.left >= innerWidth - 1 || r.top >= innerHeight) continue;
        // what should show: its content, down to the screen's bottom; what does: down to its own clip and the strip's
        const want = Math.min(r.top + s.scrollHeight, innerHeight) - r.top;
        const shown = Math.max(0, Math.min(r.bottom, sr.bottom, innerHeight) - r.top);
        const blank = Math.max(0, Math.round(want - shown));
        worst = Math.max(worst, blank);
        row.push(`${s.dataset.column}:x${Math.round(r.left)},h${Math.round(r.height)},content${s.scrollHeight},blank${blank}`);
      }
      row.splice(2, 0, worst);
      window.__rows.push(row.join(' '));
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
};

/** a contact sheet of a slide's frames: the first 24, 6 a row, each labelled with its time */
async function sheet(browser, frames, file, title) {
  if (!frames.length) return;
  const pick = frames.slice(0, 24);
  const cells = pick.map(f => `<figure><img src="data:image/${f.type};base64,${f.data}"><figcaption>${f.ms} ms</figcaption></figure>`).join('');
  const p = await browser.newPage({ viewport: { width: 6 * 210 + 20, height: 400 } });
  await p.setContent(`<style>body{margin:10px;background:#888;font:12px system-ui}h1{font-size:14px;margin:0 0 6px}div{display:grid;grid-template-columns:repeat(6,200px);gap:10px}figure{margin:0}img{width:200px;display:block}figcaption{text-align:center}</style><h1>${title}</h1><div>${cells}</div>`);
  await p.waitForLoadState('load');
  await p.screenshot({ path: file, fullPage: true });
  await p.close();
}

let bad = 0;
try {
  for (const [engine, br] of Object.entries(engines)) for (const theme of ['dark', 'light']) {
    const ctx = await br.newContext({
      ...(engine === 'webkit' ? { userAgent: IPHONE.userAgent } : {}),
      viewport: { width: W, height: H }, deviceScaleFactor: 3, isMobile: true, hasTouch: true,
    });
    const p = await ctx.newPage();
    p.on('pageerror', e => lines.push(`FAIL page error ${engine} ${theme}: ${e.message}`));
    await p.goto(`${base}?mode=${theme}`, { waitUntil: 'networkidle' }); await pause(1200);
    await p.evaluate(TRACE);
    const cdp = engine === 'chromium' ? await ctx.newCDPSession(p) : null;
    const pillBox = async k => { const r = await p.locator(`[data-pill="${k}"]`).boundingBox(); return [r.x + r.width / 2, r.y + r.height / 2]; };
    const rest = async k => {
      for (let i = 0; i < 40; i++) {
        const ok = await p.evaluate(k => {
          const s = document.querySelector('[data-strip]'), cur = document.querySelector('[data-pill][aria-current="true"]')?.dataset.pill;
          return cur === k && Math.abs(s.scrollLeft / s.clientWidth - Math.round(s.scrollLeft / s.clientWidth)) < 0.002;
        }, k);
        if (ok) break;
        await pause(100);
      }
      await pause(700);
    };
    // to Queued first, at rest: the strip's height is the empty column's
    await p.touchscreen.tap(...await pillBox('Queued')); await rest('Queued');
    const empty = await p.evaluate(() => document.querySelector('section[data-column="Queued"]').offsetHeight);
    lines.push(`  ${engine} ${theme}: Queued (empty) column ${empty} px tall`);

    const hows = engine === 'chromium' ? ['swipe', 'pill'] : ['pill'];
    for (const how of hows) for (const [from, to, dir] of [['Queued', 'In progress', 'fwd'], ['In progress', 'Queued', 'back']]) {
      const name = `${tag}-${engine}-${theme}-${how}-${dir}`, dir_ = path.join(out, name);
      fs.mkdirSync(dir_, { recursive: true });
      const frames = [];
      let t0 = 0;
      if (cdp) {
        cdp.removeAllListeners('Page.screencastFrame');
        cdp.on('Page.screencastFrame', f => { frames.push({ t: f.metadata.timestamp, data: f.data, type: 'jpeg' }); cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {}); });
        await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 70, everyNthFrame: 1 });
        await pause(150);
      }
      await p.evaluate(() => { window.__rows = []; window.__go = true; });
      t0 = Date.now() / 1000;
      let shooting = false, shots;
      if (how === 'swipe') {
        // a fling: 8 moves 16 ms apart across 300 px, lifted while moving
        const y = (await p.evaluate(() => document.querySelector('[data-strip]').getBoundingClientRect().top)) + 40;
        const sx = dir === 'fwd' ? W - 50 : 50, step = dir === 'fwd' ? -40 : 40;
        const touch = (type, x) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
        await touch('touchStart', sx);
        for (let i = 1; i <= 8; i++) { await touch('touchMove', sx + i * step); await pause(16); }
        await touch('touchEnd', 0);
      } else {
        const at = await pillBox(to);
        if (!cdp) {
          // WebKit: screenshots as fast as the engine gives them, while the strip slides
          shooting = true;
          shots = (async () => {
            const start = Date.now();
            while (shooting && Date.now() - start < 1500) {
              const buf = await p.screenshot({ scale: 'css', animations: 'allow' });
              frames.push({ t: (Date.now() - start) / 1000 + t0, data: buf.toString('base64'), type: 'png' });
            }
          })();
        }
        await p.touchscreen.tap(...at);
      }
      await rest(to);
      shooting = false; await shots;
      if (cdp) await cdp.send('Page.stopScreencast');
      const rows = await p.evaluate(() => { window.__go = false; return window.__rows; });
      fs.writeFileSync(`${dir_}/trace.txt`, 'ms scrollLeft worstBlank columns...\n' + rows.join('\n') + '\n');
      const first = frames[0]?.t ?? t0;
      frames.forEach((f, i) => { f.ms = Math.round((f.t - first) * 1000); fs.writeFileSync(`${dir_}/${String(i).padStart(3, '0')}-${f.ms}ms.${f.type === 'jpeg' ? 'jpg' : 'png'}`, Buffer.from(f.data, 'base64')); });
      // the sheet: from the frame before the strip moved
      const moving = frames.length > 30 ? frames.slice(Math.max(0, frames.findIndex(f => f.t >= t0) - 1)) : frames;
      await sheet(engines.chromium, moving, path.join(out, `${name}-strip.png`), `${name}: ${from} → ${to}`);
      const worst = Math.max(0, ...rows.map(r => +r.split(' ')[2]));
      const blankFrames = rows.filter(r => +r.split(' ')[2] > 2).length;
      const ok = worst <= 2;
      if (!ok) bad++;
      lines.push(`${ok ? 'PASS' : 'FAIL'} ${engine} ${theme} ${how} ${from} → ${to}: worst blank ${worst} px, ${blankFrames} of ${rows.length} frames blank, ${frames.length} frames captured`);
      // at rest, the strip has nothing to scroll up and down into (levain's reason for the clip)
      const over = await p.evaluate(() => { const s = document.querySelector('[data-strip]'); return [s.scrollHeight, s.clientHeight, s.scrollTop]; });
      const flat = over[0] - over[1] <= 1 && over[2] === 0;
      if (!flat) bad++;
      lines.push(`${flat ? 'PASS' : 'FAIL'} ${engine} ${theme} ${how} at ${to}: the strip scrolls nowhere up and down (scrollHeight ${over[0]}, clientHeight ${over[1]}, scrollTop ${over[2]})`);
    }
    await ctx.close();
  }
} catch (e) { bad++; lines.push(`FAIL ${String(e.stack ?? e.message).split('\n').slice(0, 3).join(' | ')}`); }
finally { for (const b of Object.values(engines)) await b.close(); srv.kill(); fs.rmSync(tmp, { recursive: true, force: true }); }
if (lines.some(l => l.startsWith('FAIL page error'))) bad++;
fs.writeFileSync(`${out}/results.txt`, lines.join('\n') + '\n');
console.log(lines.join('\n'));
process.exit(bad ? 1 : 0);
