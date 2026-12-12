#!/usr/bin/env node
// T635: the release warning leaves Your work; Done's planned box shows its count, amber with the caution glyph and its
// tooltip past 10 unreleased lines. Before (main) and after.
//   node e2e/t635-capture.mjs <out> <tree> <dist> [before|after]
// Three states from <tree>'s ideas fixture, with 11 lines unreleased: `warn` (as main's server sends it: the W-release
// run in Your work; as this branch's sends it: releases.warning), and `under` (the fixture as it is: under the threshold).
// For 1440 x 900 and 402 x 874 (touch), light and dark:
//   yourwork-<w>-<theme>-<phase>.png   the top of the page: Your work, with the warning (before) and without (after)
//   box-<w>-<theme>-<phase>.png        the planned version's box, warned
//   under-<w>-<theme>-<phase>.png      the same box under the threshold
//   tip-<w>-<theme>-after.png          (after only) the tooltip open: a hover on the laptop, a tap on the phone
//   alt-a-1440-dark-after.png          (after only) option A, a mock: Done's head count amber with the glyph (injected)
// The checks (FAIL in `after`, INFO in `before`): no W-release card in Your work; the count amber with the glyph; the
// tooltip carries the warning's words; Release… still on the version's line (T629); no Prep next release in the box (D-T635prep).
import { chromium, devices } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const [outArg, treeArg, distArg, phase = 'after'] = process.argv.slice(2);
if (!outArg || !treeArg || !distArg) { console.error('usage: t635-capture.mjs <out> <tree> <dist> [before|after]'); process.exit(2); }
const out = path.resolve(outArg), tree = path.resolve(treeArg), dist = path.resolve(distArg), after = phase === 'after';
fs.mkdirSync(out, { recursive: true });
const lines = [], nums = {};
let bad = 0;
const check = (ok, what) => { const l = `${ok ? 'PASS' : after ? 'FAIL' : 'INFO'} ${what}`; lines.push(l); console.log(l); if (!ok && after) bad++; };

const ideas = () => JSON.parse(fs.readFileSync(path.join(tree, 'board/e2e/fixture/ideas.json'), 'utf8'));
const WHAT = "11 done lines haven't shipped since v0.36.0. The PM plans v0.37.0 (11 of them); it asks you to cut it when it's ready.";
const TITLE = '11 features and fixes since v0.36.0', PREP = { version: 'v0.37.0', count: 11 };
const warn = ideas();
// the planned box holds all 11 unreleased lines, so its count is the warning's number (review 1)
{
  const g = warn.doneGroups.find(x => x.version === 'v0.37.0'), v = warn.releases.versions.find(x => x.version === 'v0.37.0');
  const base = g.cards;
  for (let i = base.length; i < 11; i++) g.cards.push({ ...base[i % base.length], id: `T${600 + i}`, text: `Done line ${i + 1}` });
  g.count = g.cards.length;
  if (Array.isArray(v?.lines)) for (let i = v.lines.length; i < 11; i++) v.lines.push(typeof v.lines[0] === 'object' ? { ...v.lines[0], id: `T${600 + i}`, text: `Done line ${i + 1}` } : `T${600 + i}`);
}
warn.releases.count = 11;
// both shapes: main's page reads the run, this branch's the releases' warning (each ignores the other's)
if (after) warn.releases.warning = { title: TITLE, what: WHAT, prep: PREP };
else warn.watch = { ...(warn.watch ?? {}), runs: [{ id: 'W-release', title: TITLE, what: WHAT, commands: [], tone: 'warning', prep: PREP }, ...(warn.watch?.runs ?? [])] };
const files = { warn: path.join(out, `warn-state-${phase}.json`), under: path.join(out, `under-state-${phase}.json`) };
fs.writeFileSync(files.warn, JSON.stringify(warn));
fs.writeFileSync(files.under, JSON.stringify(ideas()));

const children = [];
const serve = env => new Promise((res, rej) => {
  const child = spawn('node', [path.join(tree, 'board/e2e/fixture-server.mjs')], { env: { ...process.env, FIXTURE_DIST: dist, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  children.push(child);
  let s = '';
  child.stdout.on('data', d => { s += d; const m = /localhost:(\d+)/.exec(s); if (m) res(`http://127.0.0.1:${m[1]}/`); });
  child.on('exit', c => rej(new Error('fixture exited ' + c + ': ' + s)));
});
const bases = { warn: await serve({ FIXTURE_STATE: files.warn }), under: await serve({ FIXTURE_STATE: files.under }) };
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const browser = await chromium.launch({ executablePath: exe });
const pause = ms => new Promise(r => setTimeout(r, ms));
const SIZES = [[1440, 900], [402, 874]];
const BOX = '[data-release="v0.37.0"]';

async function open(w, h, theme, which, done = true) {
  const phone = w < 600;
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, colorScheme: theme, deviceScaleFactor: phone ? 2 : 1,
    ...(phone ? { userAgent: devices['iPhone 13'].userAgent, hasTouch: true, isMobile: true } : {}) });
  const page = await ctx.newPage();
  page.on('pageerror', e => check(false, `${w}-${theme}-${which}: page error ${e.message}`));
  await page.goto(`${bases[which]}?mode=${theme}`, { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-shape]', { timeout: 15000 });
  await page.getByText('Connecting to your agents').waitFor({ state: 'detached', timeout: 20000 }).catch(() => {});
  if ((await page.getAttribute('[data-shape]', 'data-view')) !== 'project') {
    await page.locator('[role="tablist"][aria-label="Board"] [role="tab"], [data-view-switch] [role="radio"]').filter({ hasText: /^Project$/ }).first().click();
    await page.waitForSelector('[data-shape][data-view="project"]'); await pause(1000);
  }
  await page.mouse.move(0, 0);
  await pause(800);
  if (done) {
    if (phone) { await page.locator('[data-pills] nav button').filter({ hasText: 'Done' }).first().click(); await pause(900); }
    // the box's top just under the page's sticky top (a box of 11 cards is taller than the window)
    await page.evaluate(([box, top]) => { const b = document.querySelector(box), r = (b.closest('.column') ?? b).getBoundingClientRect(); window.scrollBy(0, r.top - top); }, [BOX, phone ? 330 : 70]);
    await pause(500);
  }
  return { ctx, page };
}
const clipOf = async (page, extra = null) => {
  const r = await page.locator(BOX).boundingBox();
  let x0 = r.x - 12, y0 = r.y - 12, x1 = r.x + r.width + 12, y1 = r.y + Math.min(r.height, 220) + 12;
  if (extra) { x0 = Math.min(x0, extra.x - 8); y0 = Math.min(y0, extra.y - 8); x1 = Math.max(x1, extra.x + extra.width + 8); y1 = Math.max(y1, extra.y + extra.height + 8); }
  const vw = page.viewportSize().width;
  x0 = Math.max(0, x0); x1 = Math.min(vw, x1); y0 = Math.max(0, y0);
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
};
const measure = page => page.evaluate(box => {
  const g = document.querySelector(box), r = el => el && el.getBoundingClientRect();
  const name = r(g.querySelector('.kb-group-name')), btn = g.querySelector('[data-release-open]'), b = r(btn);
  const count = g.querySelector('[data-release-count]');
  return {
    releaseInHead: !!btn?.closest('header'), releaseMidGap: b ? +((b.top + b.height / 2) - (name.top + name.height / 2)).toFixed(1) : null,
    count: count?.textContent ?? null, caution: !!count?.hasAttribute('data-caution'), countColor: count ? getComputedStyle(count).color : null,
    glyph: !!count?.querySelector('[data-release-caution] [data-status="warning"]'), prep: !!g.querySelector('[data-release-prep]'),
    amber: getComputedStyle(document.querySelector('.rmb') ?? document.body).getPropertyValue('--rm-amber').trim(),
  };
}, BOX);

try {
  for (const [w, h] of SIZES) for (const theme of ['light', 'dark']) {
    const tag = `${w}-${theme}`, phone = w < 600;
    // Your work, at the top of the page
    {
      const { ctx, page } = await open(w, h, theme, 'warn', false);
      const cards = await page.locator('[data-stack-card="alarm-W-release"]').count();
      check(after ? cards === 0 : cards > 0, `${tag}: the W-release warning ${cards ? 'is' : 'is not'} in Your work`);
      await page.screenshot({ path: path.join(out, `yourwork-${tag}-${phase}.png`), clip: { x: 0, y: 0, width: w, height: phone ? h : 420 } });
      await ctx.close();
    }
    // the box, warned: its count amber with the glyph; the tooltip
    {
      const { ctx, page } = await open(w, h, theme, 'warn');
      await page.screenshot({ path: path.join(out, `box-${tag}-${phase}.png`), clip: await clipOf(page) });
      const m = await measure(page);
      nums[`${tag}-warn`] = m;
      if (after) {
        check(m.count === '11 cards' && m.caution && m.glyph, `${tag}: the count "${m.count}" (the warning's 11) with the caution glyph`);
        check(m.amber !== '' && m.countColor !== null, `${tag}: the count's colour ${m.countColor} (--rm-amber ${m.amber})`);
        check(m.releaseInHead && Math.abs(m.releaseMidGap) <= 1, `${tag}: Release… still on the version's line (its middle ${m.releaseMidGap}px from the version's)`);
        check(!m.prep, `${tag}: no Prep next release in the box`);
        const icon = page.locator(`${BOX} [data-release-caution]`);
        if (phone) await icon.tap(); else { await icon.hover(); }
        await page.waitForSelector('[data-release-caution-tip]', { timeout: 3000 }).catch(() => {});
        await pause(400);
        const tip = page.locator('[data-release-caution-tip]');
        const words = (await tip.count()) ? await tip.innerText() : '';
        check(words === WHAT, `${tag}: the tooltip (${phone ? 'a tap' : 'a hover'}) reads the warning's words`);
        await page.screenshot({ path: path.join(out, `tip-${tag}-${phase}.png`), clip: await clipOf(page, (await tip.count()) ? await tip.boundingBox() : null) });
        if (!phone) {
          // keyboard focus opens it too
          await page.mouse.move(0, 0); await pause(300);
          await page.keyboard.press('Shift');
          await icon.focus(); await pause(400);
          check((await page.locator('[data-release-caution-tip]').count()) === 1, `${tag}: keyboard focus opens the tooltip`);
        }
      }
      await ctx.close();
    }
    // under the threshold
    {
      const { ctx, page } = await open(w, h, theme, 'under');
      await page.screenshot({ path: path.join(out, `under-${tag}-${phase}.png`), clip: await clipOf(page) });
      const m = await measure(page);
      nums[`${tag}-under`] = m;
      if (after) {
        check(m.count === '2 cards' && !m.caution && !m.glyph && !m.prep, `${tag}: under the threshold the count is plain ("${m.count}"), no glyph, no Prep`);
        check(m.releaseInHead && Math.abs(m.releaseMidGap) <= 1, `${tag}: under the threshold Release… on the version's line (${m.releaseMidGap}px)`);
      }
      await ctx.close();
    }
  }
  if (after) {
    // option A (the PM's alt): Done's head count amber with the glyph, a mock injected over this branch's page
    const { ctx, page } = await open(1440, 900, 'dark', 'warn');
    const ok = await page.evaluate(() => {
      const col = [...document.querySelectorAll('.column')].find(c => c.querySelector('[data-release]'));
      const count = col?.querySelector('.count'), glyph = document.querySelector('[data-release-caution]');
      const head = count;
      if (!head || !count || !glyph) return false;
      count.style.color = 'var(--rm-amber)';
      const g = glyph.cloneNode(true); g.style.marginLeft = '0.25rem'; count.after(g);
      // A has no count in the box: Done's head carries it
      document.querySelector('[data-release="v0.37.0"] [data-release-count]')?.remove();
      return true;
    });
    check(ok, '1440-dark: option A mocked (the Done head count amber with the glyph)');
    const head = await page.locator('.column', { has: page.locator(BOX) }).first().boundingBox();
    const box = await page.locator(BOX).boundingBox();
    if (head && box) await page.screenshot({ path: path.join(out, 'alt-a-1440-dark-after.png'), clip: { x: Math.max(0, head.x - 12), y: Math.max(0, head.y - 12), width: Math.max(head.width, box.width) + 24, height: box.y + Math.min(box.height, 200) - head.y + 24 } });
    await ctx.close();
  }
} finally {
  await browser.close();
  for (const c of children) c.kill();
}
fs.writeFileSync(path.join(out, `results-${phase}.txt`), lines.join('\n') + '\n');
fs.writeFileSync(path.join(out, `results-${phase}.json`), JSON.stringify(nums, null, 1) + '\n');
process.exit(bad ? 1 : 0);
