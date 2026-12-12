#!/usr/bin/env node
// T621: the + hides while switching projects. On the fixture server (<tree>'s board/e2e/fixture-server.mjs, serving
// <dist>): a slow switch sample-app → sample-site (the reply held back 2.5 s, so the loader shows), dark mode.
//   node e2e/t621-capture.mjs <out> <tree> <dist> [before|after]
// For each size (1440 x 900; 402 x 874, touch), the same frames before (main) and after (this branch):
//   - mid-out-<w>-<phase>.png   half way through the wipe-out
//   - loader-<w>-<phase>.png    1 s into the loader
//   - in-<w>-<phase>.png        the new board in, at rest
// and the checks (FAIL in `after`, INFO in `before`): the + gone (opacity 0, not the element under its own centre) at
// mid-out and in the loader; back once the board is in; a refused switch brings it back; Reduce Motion hides it with no
// transition; an open + window is closed by opening the switcher (so it never stays open over the loader).
// Checks into <out>/results-<phase>.txt.
import { chromium, devices } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const [outArg, treeArg, distArg, phase = 'after'] = process.argv.slice(2);
if (!outArg || !treeArg || !distArg) { console.error('usage: t621-capture.mjs <out> <tree> <dist> [before|after]'); process.exit(2); }
const out = path.resolve(outArg), tree = path.resolve(treeArg), dist = path.resolve(distArg), after = phase === 'after';
fs.mkdirSync(out, { recursive: true });
const lines = [];
let bad = 0;
const check = (ok, what) => { const l = `${ok ? 'PASS' : after ? 'FAIL' : 'INFO'} ${what}`; lines.push(l); console.log(l); if (!ok && after) bad++; };

const child = spawn('node', [path.join(tree, 'board/e2e/fixture-server.mjs')], { env: { ...process.env, FIXTURE_DIST: dist }, stdio: ['ignore', 'pipe', 'pipe'] });
const port = await new Promise((res, rej) => {
  let s = '';
  child.stdout.on('data', d => { s += d; const m = /localhost:(\d+)/.exec(s); if (m) res(Number(m[1])); });
  child.on('exit', c => rej(new Error('fixture exited ' + c + ': ' + s)));
});
const base = `http://127.0.0.1:${port}/`;
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const browser = await chromium.launch({ executablePath: exe });
const pause = ms => new Promise(r => setTimeout(r, ms));
const SIZES = [[1440, 900], [402, 874]];
const SLOW = 2500;

async function open(w, h, { slow = SLOW, reduce = false } = {}) {
  const phone = w < 600;
  const ctx = await browser.newContext({
    viewport: { width: w, height: h }, reducedMotion: reduce ? 'reduce' : 'no-preference',
    ...(phone ? { userAgent: devices['iPhone 13'].userAgent, hasTouch: true, isMobile: true, deviceScaleFactor: 2 } : {}),
  });
  const page = await ctx.newPage();
  page.on('pageerror', e => check(false, `${w}: page error ${e.message}`));
  if (slow) await page.route(/\/api\/state\?project=sample-site/, async r => { await pause(slow); await r.continue(); });
  await page.goto(base + '?mode=dark');
  await page.waitForSelector('header .switcher-button', { timeout: 15000 });
  await page.waitForFunction(() => !document.getElementById('rm-startup'), null, { timeout: 15000 });
  await page.waitForSelector('[data-fab-trigger]', { timeout: 15000 });
  await pause(600);
  return { ctx, page, phone };
}
async function pick(page, phone, name) {
  if (!phone) {
    await page.locator('header .switcher-button').first().click();
    await page.locator(`[data-project="${name}"]`).click();
    return;
  }
  await page.locator('[data-menu-button]').first().tap();
  await page.locator('[data-menu-row="projects"]').tap();
  await page.locator(`[data-menu-project="${name}"]`).tap();
}
const pickNow = (page, name) => page.evaluate(n => { const u = new URL(location.href); u.searchParams.set('project', n); history.pushState(null, '', u); window.dispatchEvent(new Event('rm-project')); }, name);
const waitWipe = (page, w, ms = 8000) => page.waitForFunction(x => document.querySelector('[data-wipe]')?.getAttribute('data-wipe') === x, w, { timeout: ms });
const shot = (page, name) => page.screenshot({ path: path.join(out, name) });
/** The +: its painted opacity (the product of its and its ancestors'), and whether a press at its centre reaches it. */
const fab = page => page.evaluate(() => {
  const t = document.querySelector('[data-fab-trigger]');
  if (!t) return { there: false, opacity: 0, pressable: false, open: false };
  let o = 1;
  for (let e = t; e; e = e.parentElement) o *= Number(getComputedStyle(e).opacity);
  const r = t.getBoundingClientRect(), hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
  return { there: true, opacity: +o.toFixed(2), pressable: !!hit && t.contains(hit) || hit === t, open: document.querySelector('[data-fab-menu]')?.dataset.open === 'true', transition: t.closest('[data-fab-wrap]') ? getComputedStyle(t.closest('[data-fab-wrap]')).transition : '' };
});
const gone = f => f.there && f.opacity === 0 && !f.pressable;
const shown = f => f.there && f.opacity === 1 && f.pressable;

try {
  for (const [w, h] of SIZES) {
    const tag = String(w);
    {
      const { ctx, page, phone } = await open(w, h);
      check(shown(await fab(page)), `${tag}: the + shows at rest`);
      await pick(page, phone, 'sample-site');
      await waitWipe(page, 'out');
      await pause(310); // half of the wipe-out (levain's arrival, 620)
      const mid = await fab(page);
      await shot(page, `mid-out-${tag}-${phase}.png`);
      check(gone(mid), `${tag}: mid wipe-out the + is gone (${JSON.stringify(mid)})`);
      await waitWipe(page, 'loader');
      await pause(1000);
      const ld = await fab(page);
      await shot(page, `loader-${tag}-${phase}.png`);
      check(gone(ld), `${tag}: in the loader the + is gone (${JSON.stringify(ld)})`);
      await waitWipe(page, 'idle', 10000);
      await pause(600);
      const rest = await fab(page);
      await shot(page, `in-${tag}-${phase}.png`);
      check(shown(rest), `${tag}: the new board in, the + is back (${JSON.stringify(rest)})`);
      await ctx.close();
    }
    if (!after) continue;

    // a refused switch: the old board wipes back, the + with it
    {
      const { ctx, page } = await open(w, h, { slow: 0 });
      await page.route(/\/api\/state\?project=no-such-project/, async r => { await pause(250); await r.continue(); });
      await pickNow(page, 'no-such-project');
      await waitWipe(page, 'out');
      await pause(120);
      const mid = await fab(page);
      await waitWipe(page, 'idle');
      await pause(400);
      const rest = await fab(page);
      check(gone(mid) && shown(rest), `${tag}: a refused switch hides the + and brings it back with the old board (${mid.opacity} → ${rest.opacity})`);
      await ctx.close();
    }

    // Reduce Motion: hidden at once, shown at once
    {
      const { ctx, page } = await open(w, h, { reduce: true });
      await pickNow(page, 'sample-site');
      await waitWipe(page, 'out');
      const f = await fab(page);
      check(gone(f) && /^(none|all 0s)/.test(f.transition), `${tag}: Reduce Motion: the + goes at once (${JSON.stringify(f)})`);
      await waitWipe(page, 'idle', 10000);
      check(shown(await fab(page)), `${tag}: Reduce Motion: it's back once the board is in`);
      await ctx.close();
    }

    // an open + window: opening the switcher closes it, so it never stays open over the loader
    if (w > 600) {
      const { ctx, page } = await open(w, h);
      await page.locator('[data-fab-trigger]').click();
      await page.waitForFunction(() => document.querySelector('[data-fab-menu]')?.dataset.open === 'true');
      await page.locator('header .switcher-button').first().click();
      await pause(100);
      const f = await fab(page);
      check(!f.open, `${tag}: opening the switcher closes the + window (open: ${f.open})`);
      await page.locator('[data-project="sample-site"]').click();
      await waitWipe(page, 'loader');
      check(!(await fab(page)).open, `${tag}: the + window isn't open over the loader`);
      await ctx.close();
    }
  }
} finally {
  await browser.close();
  child.kill();
}
fs.writeFileSync(path.join(out, `results-${phase}.txt`), lines.join('\n') + '\n');
process.exit(bad ? 1 : 0);
