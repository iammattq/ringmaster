#!/usr/bin/env node
// T626: Done's Release… box (the planned version v0.37.0 on the ideas fixture, with a cut), before (main) and after.
//   node e2e/t626-capture.mjs <out> <tree> <dist> [before|after]
// For 1440 x 900 and 402 x 874 (touch), light and dark: box-<w>-<theme>-<phase>.png (the planned version's box, a
// little room round it). After only: -hover, -focus and -disabled frames, and the checks (FAIL in `after`, INFO in
// `before`): the button's right edge on the box's content edge; its text past 4.5:1 on its green; the green past 3:1 on
// the box's ground; the header's and the button's top unmoved from main's (numbers in results-<phase>.json).
import { chromium, devices } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const [outArg, treeArg, distArg, phase = 'after'] = process.argv.slice(2);
if (!outArg || !treeArg || !distArg) { console.error('usage: t626-capture.mjs <out> <tree> <dist> [before|after]'); process.exit(2); }
const out = path.resolve(outArg), tree = path.resolve(treeArg), dist = path.resolve(distArg), after = phase === 'after';
fs.mkdirSync(out, { recursive: true });
const lines = [], nums = {};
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
const BOX = '[data-release="v0.37.0"]', BTN = `${BOX} [data-release-open]`;

// the measures: the box's content edge, the header's and the button's place, and the colours (computed, composited
// over the nearest painted ground for the box)
const measure = page => page.evaluate(([box, btn]) => {
  const rgb = c => { const m = c.match(/[\d.]+/g).map(Number); return { r: m[0], g: m[1], b: m[2], a: m[3] ?? 1 }; };
  const lum = ({ r, g, b }) => { const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return +((x + 0.05) / (y + 0.05)).toFixed(2); };
  const ground = el => { for (let e = el; e; e = e.parentElement) { const c = rgb(getComputedStyle(e).backgroundColor); if (c.a > 0.5) return c; } return rgb('rgb(255,255,255)'); };
  const g = document.querySelector(box), b = document.querySelector(btn);
  const gr = g.getBoundingClientRect(), br = b.getBoundingClientRect(), hr = g.querySelector('header').getBoundingClientRect();
  const row = b.closest('[data-release] > div'), rs = getComputedStyle(row), gs = getComputedStyle(g);
  const bs = getComputedStyle(b);
  const contentRight = row.getBoundingClientRect().right - parseFloat(rs.paddingRight);
  return {
    box: [gr.left, gr.top, gr.width, gr.height].map(Math.round), header: [hr.left, hr.top, hr.width, hr.height].map(Math.round),
    button: [br.left, br.top, br.width, br.height].map(Math.round), rightGap: +(contentRight - br.right).toFixed(1), leftGap: +(br.left - row.getBoundingClientRect().left - parseFloat(rs.paddingLeft)).toFixed(1),
    bg: bs.backgroundColor, color: bs.color, textRatio: ratio(rgb(bs.color), ground(b)), greenOnBox: ratio(ground(b), ground(g)), boxGround: `rgb(${Object.values(ground(g)).slice(0, 3).join(',')})`, groupPad: gs.paddingRight,
  };
}, [BOX, BTN]);

async function open(w, h, theme) {
  const phone = w < 600;
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, colorScheme: theme, deviceScaleFactor: phone ? 2 : 1,
    ...(phone ? { userAgent: devices['iPhone 13'].userAgent, hasTouch: true, isMobile: true } : {}) });
  const page = await ctx.newPage();
  page.on('pageerror', e => check(false, `${w}-${theme}: page error ${e.message}`));
  await page.goto(`${base}?fixture=ideas&mode=${theme}`, { waitUntil: 'networkidle' });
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
  for (const [w, h] of SIZES) for (const theme of ['light', 'dark']) {
    const tag = `${w}-${theme}`;
    const { ctx, page } = await open(w, h, theme);
    await page.mouse.move(0, 0);
    await shotBox(page, `box-${tag}-${phase}.png`);
    const m = await measure(page);
    nums[tag] = m;
    check(Math.abs(m.rightGap) <= 1, `${tag}: Release… sits on the box's right content edge (gap ${m.rightGap}px; left gap ${m.leftGap}px)`);
    check(m.textRatio >= 4.5, `${tag}: its text on its ground ${m.textRatio}:1 (${m.color} on ${m.bg})`);
    check(m.greenOnBox >= 3, `${tag}: its ground on the box's ${m.greenOnBox}:1 (${m.bg} on ${m.boxGround})`);
    if (after) {
      await page.hover(BTN); await pause(400);
      await shotBox(page, `box-${tag}-hover-${phase}.png`);
      await page.mouse.move(0, 0);
      await page.keyboard.press('Shift');
      await page.locator(BTN).focus(); await pause(400);
      const fv = await page.locator(BTN).evaluate(b => b.matches(':focus-visible') && getComputedStyle(b).boxShadow !== 'none');
      check(fv, `${tag}: focused by keyboard, its ring shows`);
      await shotBox(page, `box-${tag}-focus-${phase}.png`);
      await page.locator(BTN).evaluate(b => { b.blur(); b.disabled = true; }); await pause(400);
      const op = await page.locator(BTN).evaluate(b => getComputedStyle(b).opacity);
      check(op === '0.5', `${tag}: disabled, it's dimmed (opacity ${op})`);
      await shotBox(page, `box-${tag}-disabled-${phase}.png`);
    }
    await ctx.close();
  }
} finally {
  await browser.close();
  child.kill();
}
fs.writeFileSync(path.join(out, `results-${phase}.txt`), lines.join('\n') + '\n');
fs.writeFileSync(path.join(out, `results-${phase}.json`), JSON.stringify(nums, null, 1) + '\n');
process.exit(bad ? 1 : 0);
