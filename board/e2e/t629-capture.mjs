#!/usr/bin/env node
// T629: Done's Release… on the planned version's line (v0.37.0 on the ideas fixture, with a cut), before (main) and after.
//   node e2e/t629-capture.mjs <out> <tree> <dist> [before|after]
// For 1440 x 900 and 402 x 874 (touch), light and dark: box-<w>-<theme>-<phase>.png (the planned version's box, a
// little room round it) and box-<w>-<theme>-releasing-<phase>.png (the version being tagged: the pill says releasing,
// Release… is off). The checks (FAIL in `after`, INFO in `before`): Release… on the version's line (its middle on the
// version text's middle, within 1px), its right edge on the cards' right edge, its size and green the same as main's
// (results-before.json, when there), the cards moved up; numbers in results-<phase>.json. While releasing, a wrap under
// the head (the laptop's narrow column) is INFO, not FAIL: accepted (T629, the PM's pick A).
import { chromium, devices } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const [outArg, treeArg, distArg, phase = 'after'] = process.argv.slice(2);
if (!outArg || !treeArg || !distArg) { console.error('usage: t629-capture.mjs <out> <tree> <dist> [before|after]'); process.exit(2); }
const out = path.resolve(outArg), tree = path.resolve(treeArg), dist = path.resolve(distArg), after = phase === 'after';
fs.mkdirSync(out, { recursive: true });
const lines = [], nums = {};
let bad = 0;
const check = (ok, what) => { const l = `${ok ? 'PASS' : after ? 'FAIL' : 'INFO'} ${what}`; lines.push(l); console.log(l); if (!ok && after) bad++; };
const main = (() => { try { return JSON.parse(fs.readFileSync(path.join(out, 'results-before.json'), 'utf8')); } catch { return null; } })();

// two fixture servers: the ideas board as it is, and the same board with v0.37.0 being tagged (its go set: the pill
// says releasing, Release… is off), served as the default project so the live socket keeps it
const ideas = JSON.parse(fs.readFileSync(path.join(tree, 'board/e2e/fixture/ideas.json'), 'utf8'));
ideas.releases.versions[0].go = ideas.recordedAt;
if (ideas.releases.cut) ideas.releases.cut.go = ideas.recordedAt;
const goFile = path.join(out, 'releasing-state.json');
fs.writeFileSync(goFile, JSON.stringify(ideas));
const children = [];
const serve = env => new Promise((res, rej) => {
  const child = spawn('node', [path.join(tree, 'board/e2e/fixture-server.mjs')], { env: { ...process.env, FIXTURE_DIST: dist, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  children.push(child);
  let s = '';
  child.stdout.on('data', d => { s += d; const m = /localhost:(\d+)/.exec(s); if (m) res(`http://127.0.0.1:${m[1]}/`); });
  child.on('exit', c => rej(new Error('fixture exited ' + c + ': ' + s)));
});
const base = await serve({}), goBase = await serve({ FIXTURE_STATE: goFile });
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const browser = await chromium.launch({ executablePath: exe });
const pause = ms => new Promise(r => setTimeout(r, ms));
const SIZES = [[1440, 900], [402, 874]];
const BOX = '[data-release="v0.37.0"]', BTN = `${BOX} [data-release-open]`;

const measure = page => page.evaluate(([box, btn]) => {
  const r = el => { const b = el.getBoundingClientRect(); return { l: b.left, t: b.top, r: b.right, b: b.bottom, w: b.width, h: b.height }; };
  const g = document.querySelector(box), b = document.querySelector(btn);
  const name = r(g.querySelector('.kb-group-name')), pill = r(g.querySelector('[data-release-pill]')), head = r(g.querySelector('header'));
  const cards = g.querySelector('[role="list"]'), bt = r(b), cs = getComputedStyle(b);
  const cr = cards ? r(cards) : null;
  return {
    head: [head.t, head.h].map(Math.round), name: [name.l, name.t, name.w, name.h].map(v => +v.toFixed(1)), pill: [pill.l, pill.t, pill.r].map(v => +v.toFixed(1)),
    button: [bt.l, bt.t, bt.w, bt.h].map(v => +v.toFixed(1)), inHead: !!b.closest('header'),
    midGap: +((bt.t + bt.h / 2) - (name.t + name.h / 2)).toFixed(1), pillMidGap: +((bt.t + bt.h / 2) - (pill.t + (r(g.querySelector('[data-release-pill]')).h) / 2)).toFixed(1),
    rightGap: cr ? +(cr.r - bt.r).toFixed(1) : null, cardsTop: cr ? Math.round(cr.t - head.t) : null, room: +(bt.l - pill.r).toFixed(1),
    bg: cs.backgroundColor, color: cs.color, opacity: cs.opacity, disabled: b.disabled, pillText: g.querySelector('[data-release-pill]').textContent,
  };
}, [BOX, BTN]);

async function open(w, h, theme, releasing) {
  const phone = w < 600;
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, colorScheme: theme, deviceScaleFactor: phone ? 2 : 1,
    ...(phone ? { userAgent: devices['iPhone 13'].userAgent, hasTouch: true, isMobile: true } : {}) });
  const page = await ctx.newPage();
  page.on('pageerror', e => check(false, `${w}-${theme}: page error ${e.message}`));
  await page.goto(releasing ? `${goBase}?mode=${theme}` : `${base}?fixture=ideas&mode=${theme}`, { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-shape]', { timeout: 15000 });
  await page.getByText('Connecting to your agents').waitFor({ state: 'detached', timeout: 20000 }).catch(() => {});
  if ((await page.getAttribute('[data-shape]', 'data-view')) !== 'project') {
    await page.locator('[role="tablist"][aria-label="Board"] [role="tab"], [data-view-switch] [role="radio"]').filter({ hasText: /^Project$/ }).first().click();
    await page.waitForSelector('[data-shape][data-view="project"]'); await pause(1000);
  }
  if (phone) { await page.locator('[data-pills] nav button').filter({ hasText: 'Done' }).first().click(); await pause(900); }
  await page.locator(BOX).scrollIntoViewIfNeeded();
  await pause(500);
  return { ctx, page };
}
const shotBox = async (page, name) => {
  const r = await page.locator(BOX).boundingBox();
  await page.screenshot({ path: path.join(out, name), clip: { x: Math.max(0, r.x - 12), y: Math.max(0, r.y - 12), width: r.width + 24, height: Math.min(r.height, 220) + 24 } });
};

try {
  for (const [w, h] of SIZES) for (const theme of ['light', 'dark']) for (const releasing of [false, true]) {
    const tag = `${w}-${theme}${releasing ? '-releasing' : ''}`;
    const { ctx, page } = await open(w, h, theme, releasing);
    await page.mouse.move(0, 0);
    await shotBox(page, `box-${tag}-${phase}.png`);
    const m = await measure(page), was = main?.[tag];
    nums[tag] = m;
    const line = m.inHead && Math.abs(m.midGap) <= 1, what = `${tag}: Release… on the version's line (in the head: ${m.inHead}; its middle ${m.midGap}px from the version's, ${m.pillMidGap}px from the pill's)`;
    // while releasing the pill is wider: in the laptop's narrow column the button may wrap under it, still at the right
    // edge (the PM's pick A on T629: accepted, it only lasts while the version is tagged and the button is off)
    if (after && releasing && !line) { const l = `INFO ${what}: wrapped under the head while releasing (accepted, T629 A)`; lines.push(l); console.log(l); }
    else check(line, what);
    check(m.rightGap !== null && Math.abs(m.rightGap) <= 1, `${tag}: its right edge on the cards' right edge (gap ${m.rightGap}px)`);
    if (line) check(m.room >= 8, `${tag}: room between the pill and it, nothing squeezed (${m.room}px)`);
    if (releasing) check(m.disabled && m.opacity === '0.5' && /releasing/.test(m.pillText), `${tag}: releasing: the pill says "${m.pillText}", Release… off and dimmed (opacity ${m.opacity})`);
    if (was) {
      check(m.button[2] === was.button[2] && m.button[3] === was.button[3], `${tag}: its size as main's (${m.button[2]}x${m.button[3]}, main ${was.button[2]}x${was.button[3]})`);
      check(m.bg === was.bg && m.color === was.color, `${tag}: its green as main's (${m.color} on ${m.bg})`);
      check(m.cardsTop < was.cardsTop, `${tag}: the cards moved up (${was.cardsTop}px → ${m.cardsTop}px under the head's top)`);
    }
    if (after && !releasing) {
      await page.keyboard.press('Shift');
      await page.locator(BTN).focus(); await pause(400);
      const fv = await page.locator(BTN).evaluate(b => b.matches(':focus-visible') && getComputedStyle(b).boxShadow !== 'none');
      check(fv, `${tag}: focused by keyboard, its ring shows`);
      await shotBox(page, `box-${tag}-focus-${phase}.png`);
    }
    await ctx.close();
  }
} finally {
  await browser.close();
  for (const c of children) c.kill();
}
fs.writeFileSync(path.join(out, `results-${phase}.txt`), lines.join('\n') + '\n');
fs.writeFileSync(path.join(out, `results-${phase}.json`), JSON.stringify(nums, null, 1) + '\n');
process.exit(bad ? 1 : 0);
