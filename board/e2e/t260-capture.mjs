#!/usr/bin/env node
// T260: switching projects, a 45° blur wipe with the launch loop's ring as the loader. On the fixture server (<tree>'s
// board/e2e/fixture-server.mjs, serving <dist>): sample-app → sample-site.
//   node e2e/t260-capture.mjs <out> <tree> <dist> [before|after] [only]
// `only` (a comma list: wipe, loader, all) runs part of it, for the early frames sent to the PM.
// For each size (1440 x 900; 402 x 874, touch) and mode (dark, light):
//   - rest-<w>-<mode>-<phase>.png   sample-site's board at rest after a switch (the look: before = main, after = this)
//   after only:
//   - fast-<w>-<mode>.webm          a recording of a fast switch (the reply as the server gives it)
//   - slow-<w>-<mode>.webm          a slow one (the reply to the new project's state held back 1.5 s)
//   - mid-out-<w>-<mode>.png, loader-<w>-<mode>.png, mid-in-<w>-<mode>.png   stills (the loader's taken 2 s in, at
//     the loop's held logo, timed from outside: the page has no hook for it)
//   - dark only: refused-<w>-dark.png (the old board back), refused-note-<w>-dark.png (the bell open on the note),
//     reduce-loader-<w>-dark.png
//   and the checks: the bar never moves; the switcher shows the new name from the pick; no loader on a fast switch, the
//   loader on a slow one; a refused switch wipes the old board back, the name returns and the note waits in the bell; a
//   second pick retargets; Back and Forward (to the bare address and to ?project=) name the project at once and wipe;
//   Reduce Motion cross-fades with no mask and the still ring; the frame rate during a wipe.
// Checks into <out>/results-<phase>.txt (FAIL lines in `after`, INFO in `before`).
import { chromium, devices } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const [outArg, treeArg, distArg, phaseArg = 'after', onlyArg = 'all'] = process.argv.slice(2);
if (!outArg || !treeArg || !distArg) { console.error('usage: t260-capture.mjs <out> <tree> <dist> [before|after] [only]'); process.exit(2); }
const out = path.resolve(outArg), tree = path.resolve(treeArg), dist = path.resolve(distArg), phase = phaseArg, after = phase === 'after';
const only = new Set(onlyArg.split(','));
const want = k => only.has('all') || only.has(k);
fs.mkdirSync(out, { recursive: true });
const lines = [];
let bad = 0;
const check = (ok, what) => { const l = `${ok ? 'PASS' : after ? 'FAIL' : 'INFO'} ${what}`; lines.push(l); console.log(l); if (!ok && after) bad++; };
const info = what => { lines.push(`INFO ${what}`); console.log(`INFO ${what}`); };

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
const MODES = ['dark', 'light'];

/** A page at sample-app in `mode`; `slow` holds the reply to sample-site's state back that long. */
async function open(w, h, mode, { slow = 0, reduce = false, video = null } = {}) {
  const phone = w < 600;
  const ctx = await browser.newContext({
    viewport: { width: w, height: h }, reducedMotion: reduce ? 'reduce' : 'no-preference',
    ...(phone ? { userAgent: devices['iPhone 13'].userAgent, hasTouch: true, isMobile: true, deviceScaleFactor: 2 } : {}),
    ...(video ? { recordVideo: { dir: path.join(out, '.video'), size: { width: w, height: h } } } : {}),
  });
  const page = await ctx.newPage();
  page.on('pageerror', e => check(false, `${w} ${mode}: page error ${e.message}`));
  if (slow) await page.route(/\/api\/state\?project=sample-site/, async r => { await pause(slow); await r.continue(); });
  await page.goto(base + `?mode=${mode}`);
  await page.waitForSelector('header .switcher-button', { timeout: 15000 });
  await page.waitForFunction(() => !document.getElementById('rm-startup'), null, { timeout: 15000 });
  await pause(600);
  // a record of each frame: the wipe's phase, the loader, the bar's box, the switcher's name
  await page.evaluate(() => {
    window.__frames = [];
    const t0 = performance.now();
    const tick = () => {
      const area = document.querySelector('[data-wipe]'), bar = document.querySelector('header'), b = bar?.getBoundingClientRect();
      window.__frames.push({ t: Math.round(performance.now() - t0), wipe: area?.getAttribute('data-wipe') ?? null, loader: !!document.querySelector('[data-wipe-loader]'),
        bar: b ? `${Math.round(b.x)},${Math.round(b.y)},${Math.round(b.width)},${Math.round(b.height)}` : '', name: document.querySelector('header .switcher-button .truncate')?.textContent ?? '' });
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await page.waitForFunction(() => window.__frames.length > 2);
  return { ctx, page, phone };
}
/** Picks `name`: the switcher's menu on desktop, the phone menu's Projects on the phone. */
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
/** A switch as a notification's tap or Back would make it (api.ts listens for the same event). */
const pickNow = (page, name) => page.evaluate(n => { const u = new URL(location.href); u.searchParams.set('project', n); history.pushState(null, '', u); window.dispatchEvent(new Event('rm-project')); }, name);
const frames = page => page.evaluate(() => window.__frames);
const waitWipe = (page, w, ms = 8000) => page.waitForFunction(x => document.querySelector('[data-wipe]')?.getAttribute('data-wipe') === x, w, { timeout: ms });
/** Frames per second over a run of frames, and the longest gap between two of them. */
function rate(list) {
  const ts = list.map(x => x.t), gaps = ts.slice(1).map((t, i) => t - ts[i]), span = ts.length > 1 ? ts.at(-1) - ts[0] : 0;
  return `${list.length} frames over ${span} ms (${span ? Math.round((list.length - 1) * 1000 / span) : '-'} fps), longest gap ${gaps.length ? Math.max(...gaps) : '-'} ms`;
}
/** A switch measured clean (no screenshots, no recording, which take frames of their own): fps per leg. */
async function measure(w, h, mode, tag, slow) {
  const { ctx, page, phone } = await open(w, h, mode, slow ? { slow: 1500 } : {});
  await pick(page, phone, 'sample-site');
  await waitWipe(page, 'out');
  await waitWipe(page, 'idle', 10000);
  await pause(300);
  const f = await frames(page), leg = p => f.filter(x => x.wipe === p);
  info(`${tag}: ${slow ? 'slow' : 'fast'} switch, measured clean: out ${rate(leg('out'))}${slow ? `; loader ${rate(leg('loader'))}` : ''}; in ${rate(leg('in'))}`);
  await ctx.close();
}
const shot = (page, name) => page.screenshot({ path: path.join(out, name) });
async function saveVideo(ctx, page, name) {
  const v = page.video();
  await ctx.close();
  if (v) fs.renameSync(await v.path(), path.join(out, name));
}

try {
  for (const [w, h] of SIZES) for (const mode of MODES) {
    const tag = `${w}-${mode}`;
    // the look at rest: sample-site after a switch, the same frame on main and here
    if (want('all')) {
      const { ctx, page, phone } = await open(w, h, mode);
      await pickNow(page, 'sample-site');
      await page.waitForFunction(() => document.querySelector('header .switcher-button .truncate')?.textContent === 'sample-site', null, { timeout: 8000 });
      await pause(2500);
      await shot(page, `rest-${tag}-${phase}.png`);
      void phone;
      await ctx.close();
    }
    if (!after) continue;

    // a fast switch, recorded
    if (want('all') || want('wipe')) {
      const { ctx, page, phone } = await open(w, h, mode, { video: true });
      const bar0 = (await frames(page)).at(-1).bar;
      await pick(page, phone, 'sample-site');
      await waitWipe(page, 'out');
      await pause(200);
      await shot(page, `mid-out-${tag}.png`);
      await waitWipe(page, 'in');
      await pause(200);
      await shot(page, `mid-in-fast-${tag}.png`);
      await waitWipe(page, 'idle');
      await pause(600);
      const f = await frames(page), during = f.filter(x => x.wipe && x.wipe !== 'idle');
      check(during.length > 0 && !during.some(x => x.loader), `${tag}: a fast switch wipes out and in with no loader (${during.length} frames in the switch)`);
      check(f.every(x => x.bar === bar0), `${tag}: the bar never moves (${bar0})`);
      check(f.filter(x => x.wipe === 'out').every(x => x.name === 'sample-site'), `${tag}: the switcher shows sample-site through the wipe-out`);
      info(`${tag}: fast switch while recorded, ${rate(during)}`);
      await saveVideo(ctx, page, `fast-${tag}.webm`);
      await measure(w, h, mode, tag, false);
    }

    // a slow switch, recorded: the loader, then the wipe-in over it
    if (want('all') || want('loader')) {
      const { ctx, page, phone } = await open(w, h, mode, { slow: 1500, video: true });
      const bar0 = (await frames(page)).at(-1).bar;
      await pick(page, phone, 'sample-site');
      await page.waitForFunction(() => document.querySelector('header .switcher-button .truncate')?.textContent === 'sample-site', null, { timeout: 2000 });
      check(true, `${tag}: the switcher shows sample-site at once, while its reply is held back`);
      await waitWipe(page, 'loader');
      await waitWipe(page, 'in');
      await pause(200);
      await shot(page, `mid-in-${tag}.png`);
      await waitWipe(page, 'idle');
      await pause(600);
      const f = await frames(page);
      const shownAt = f.find(x => x.wipe === 'loader')?.t, inAt = f.find(x => x.wipe === 'in' && x.t > (shownAt ?? 0))?.t;
      check(f.some(x => x.loader), `${tag}: a slow switch shows the loader`);
      check(shownAt !== undefined && inAt !== undefined && inAt - shownAt >= 1450, `${tag}: the loader stays until the line fills the ring (${inAt - shownAt} ms)`);
      check(f.every(x => x.bar === bar0), `${tag}: the bar never moves through a slow switch`);
      info(`${tag}: slow switch while recorded, ${rate(f.filter(x => x.wipe && x.wipe !== 'idle'))}`);
      await saveVideo(ctx, page, `slow-${tag}.webm`);
      await measure(w, h, mode, tag, true);

      // the loader's still, at the loop's hold (the line has filled the ring: 1.5 s to 2.5 s into a loop): the reply held
      // 3.5 s so the loader is still up 2 s in; timed on the page's own clock, no hook in the page
      const l = await open(w, h, mode, { slow: 3500 });
      await pick(l.page, l.phone, 'sample-site');
      await waitWipe(l.page, 'loader');
      const upAt = await l.page.evaluate(() => performance.now());
      await l.page.waitForFunction(t => performance.now() - t >= 2000, upAt, { polling: 'raf' });
      await shot(l.page, `loader-${tag}.png`);
      const into = await l.page.evaluate(t => Math.round(performance.now() - t), upAt);
      const still = await l.page.evaluate(() => document.querySelector('[data-wipe]')?.getAttribute('data-wipe'));
      check(still === 'loader' && into >= 1500 && into < 2500, `${tag}: the loader's still is at the loop's hold (${into} ms in, ${still})`);
      await l.ctx.close();
    }

    // a refused switch, and a second pick retargeting: one size and mode is enough for the logic
    if (mode === 'dark' && want('all')) {
      const { ctx, page } = await open(w, h, mode);
      // the fixture refuses at once, sometimes before the wipe's first frame; held back, the refusal comes mid wipe-out
      await page.route(/\/api\/state\?project=no-such-project/, async r => { await pause(250); await r.continue(); });
      await pickNow(page, 'no-such-project');
      await page.waitForFunction(() => document.querySelector('header .switcher-button .truncate')?.textContent === 'no-such-project', null, { timeout: 2000 }).catch(() => {});
      await waitWipe(page, 'idle');
      await pause(400);
      const f = await frames(page);
      check(f.some(x => x.wipe === 'out' || x.wipe === 'back'), `${tag}: a refused switch starts the wipe and wipes the old board back (${[...new Set(f.map(x => x.wipe))].join(' ')})`);
      check(f.at(-1).name === 'sample-app' && new URL(page.url()).searchParams.get('project') !== 'no-such-project', `${tag}: refused, the switcher says sample-app again and the address is back`);
      await shot(page, `refused-${tag}.png`);
      // the refusal's note: as today, a card in the bell (its dot on the bell in the frame above); opened, the note itself
      const notes = (await page.locator('header [data-notify]').first().getAttribute('data-notices')) ?? '';
      check(notes.split(' ').includes('error'), `${tag}: refused, the note waits in the bell (notices: ${notes || 'none'})`);
      await page.locator('header [data-notify] > button').first().click();
      await page.locator('[data-notice="error"]').first().waitFor({ timeout: 3000 });
      await pause(500);
      const said = await page.locator('[data-notice="error"]').first().innerText();
      check(/no such project/.test(said), `${tag}: the bell's note says why (${said.replace(/\s+/g, ' ').trim()})`);
      await shot(page, `refused-note-${tag}.png`);
      await ctx.close();

      // Back and Forward (popstate): to the bare address (the server's default, no ?project=) and to a named project.
      // Every reply held 800 ms, so the name must change at the pick, before the board
      const b = await open(w, h, mode);
      await b.page.route(/\/api\/state(\?|$)/, async r => { await pause(800); await r.continue(); });
      await pickNow(b.page, 'sample-site');
      await b.page.waitForFunction(() => document.querySelector('[data-wipe]')?.getAttribute('data-wipe') !== 'idle');
      await waitWipe(b.page, 'idle', 10000);
      await pause(300);
      for (const [step, to, q] of [['Back', 'sample-app', null], ['Forward', 'sample-site', 'sample-site']]) {
        const n0 = (await frames(b.page)).length;
        await b.page.evaluate(s => (s === 'Back' ? history.back() : history.forward()), step);
        await b.page.waitForFunction(x => document.querySelector('header .switcher-button .truncate')?.textContent === x, to, { timeout: 400 })
          .then(() => check(true, `${tag}: ${step} to ${q ? '?project=' + q : 'the bare address'}: the switcher says ${to} at once, before its board`))
          .catch(() => check(false, `${tag}: ${step} to ${q ? '?project=' + q : 'the bare address'}: the switcher didn't say ${to} within 400 ms`));
        await waitWipe(b.page, 'idle', 10000);
        await pause(300);
        const f = (await frames(b.page)).slice(n0), ran = [...new Set(f.map(x => x.wipe))];
        const at = new URL(b.page.url()).searchParams.get('project');
        check(ran.includes('out') && ran.includes('in') && f.at(-1).name === to && at === q,
          `${tag}: ${step}: the wipe runs (${ran.join(' ')}) and lands on ${to} (address ${at === null ? 'bare' : '?project=' + at})`);
      }
      await b.ctx.close();

      const r = await open(w, h, mode, { slow: 1500 });
      await pickNow(r.page, 'sample-site');
      await waitWipe(r.page, 'loader');
      await pickNow(r.page, 'sample-app');
      await waitWipe(r.page, 'idle');
      await pause(2200);
      const g = await frames(r.page);
      check(g.at(-1).name === 'sample-app' && new URL(r.page.url()).searchParams.get('project') === 'sample-app', `${tag}: a second pick (back to sample-app) during the loader wins; the held-back reply doesn't switch the board`);
      await r.ctx.close();

      // a slow switch's wipe-in turned back by a second pick: the loader stays up through the retreat (one element, its
      // loop running on), not a blank area and a loop from 0
      const t = await open(w, h, mode, { slow: 1500 });
      await pickNow(t.page, 'sample-site');
      await waitWipe(t.page, 'loader');
      const ring0 = await t.page.evaluate(() => { const e = document.querySelector('[data-wipe-loader]'); e.__first = true; return !!e; });
      await waitWipe(t.page, 'in');
      await pause(150);
      await pickNow(t.page, 'sample-app');
      await waitWipe(t.page, 'retreat', 2000).catch(() => {});
      const same = await t.page.evaluate(() => !!document.querySelector('[data-wipe-loader]')?.__first);
      await waitWipe(t.page, 'idle', 10000);
      const h2 = await frames(t.page), back = h2.filter(x => x.wipe === 'retreat');
      check(ring0 && back.length > 0 && back.every(x => x.loader) && same,
        `${tag}: a wipe-in turned back keeps the loader up (${back.length} retreat frames, all with the ring; the same element: ${same})`);
      check(h2.at(-1).name === 'sample-app', `${tag}: and lands on the newest pick, sample-app`);
      await t.ctx.close();
    }

    // Reduce Motion: a cross-fade, no mask, the still ring
    if (mode === 'dark' && want('all')) {
      const { ctx, page } = await open(w, h, mode, { slow: 1500, reduce: true });
      await pickNow(page, 'sample-site');
      await waitWipe(page, 'loader');
      const masked = await page.evaluate(() => getComputedStyle(document.querySelector('[data-wipe]')).maskImage);
      const still = await page.evaluate(() => !!document.querySelector('[data-wipe-loader] .still') && !document.querySelector('[data-wipe-loader] .loop'));
      const blur = await page.evaluate(() => !!document.querySelector('[data-wipe-blur]'));
      check(masked === 'none' && still && !blur, `${tag}: Reduce Motion: no mask (${masked}), no blur, the still ring`);
      await shot(page, `reduce-loader-${tag}.png`);
      await waitWipe(page, 'idle');
      await ctx.close();
    }
  }
} finally {
  await browser.close();
  child.kill();
  fs.rmSync(path.join(out, '.video'), { recursive: true, force: true });
}
fs.writeFileSync(path.join(out, `results-${phase}.txt`), lines.join('\n') + '\n');
process.exit(bad ? 1 : 0);
