#!/usr/bin/env node
// T636: the Cut card leaves Your work; the release box's pill reads ready (its Mac check while that runs or when it went
// down) and the Cut card's eval offer moves to the Release dialog. Before (main) and after.
//   node e2e/t636-capture.mjs <out> <tree> <dist> [before|after]
// States from <tree>'s ideas fixture (v0.37.0 ready; main's fixture also queues its Cut run): `ready` with the eval offer
// on releases.cut (as releasesFor sends it when one is due), `running` and `failed` (v0.37.0's Mac check).
// For 1440 x 900 and 402 x 874 (touch), light and dark:
//   yourwork-<w>-<theme>-<phase>.png   the top of the page: Your work, with the Cut card (before) and without (after)
//   box-<w>-<theme>-<phase>.png        the ready version's box: its pill and Release… on the version's line
//   running-<w>-<theme>-<phase>.png    the same box while its Mac check runs ("Mac check" with the thinking mark)
//   failed-<w>-<theme>-<phase>.png     the same box with its Mac check failed
//   releasing-<w>-<theme>-<phase>.png  the same box once the designer said go (T629's pill, unchanged)
//   dialog-<w>-<theme>-<phase>.png     the Release dialog from the box's Release…, the eval offer under the command
// The checks (FAIL in `after`, INFO in `before`): no Cut card in Your work; the pill reads ready / Mac check (with the
// thinking mark) / Mac check failed; Release… on the version's line; the dialog carries the eval offer.
import { chromium, devices } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const [outArg, treeArg, distArg, phase = 'after'] = process.argv.slice(2);
if (!outArg || !treeArg || !distArg) { console.error('usage: t636-capture.mjs <out> <tree> <dist> [before|after]'); process.exit(2); }
const out = path.resolve(outArg), tree = path.resolve(treeArg), dist = path.resolve(distArg), after = phase === 'after';
fs.mkdirSync(out, { recursive: true });
const lines = [], nums = {};
let bad = 0;
const check = (ok, what) => { const l = `${ok ? 'PASS' : after ? 'FAIL' : 'INFO'} ${what}`; lines.push(l); console.log(l); if (!ok && after) bad++; };

const ideas = () => JSON.parse(fs.readFileSync(path.join(tree, 'board/e2e/fixture/ideas.json'), 'utf8'));
const EVAL = 'Eval due: 9 cards since the last run (v0.35.0). Run it before the tag: ringmaster eval run ideas.';
const mac = state => s => { s.releases.versions[0].mac = { state, sha: '0000000', url: 'https://github.com/x/ideas/actions/runs/1', at: new Date().toISOString() }; return s; };
const STATES = { ready: s => s, running: mac('running'), failed: mac('failed'), releasing: s => { s.releases.versions[0].go = new Date().toISOString(); return s; } };
const files = {};
for (const [k, f] of Object.entries(STATES)) {
  const s = f(ideas());
  if (s.releases.cut) s.releases.cut.eval = EVAL;
  files[k] = path.join(out, `${k}-state-${phase}.json`);
  fs.writeFileSync(files[k], JSON.stringify(s));
}

const children = [];
const serve = env => new Promise((res, rej) => {
  const child = spawn('node', [path.join(tree, 'board/e2e/fixture-server.mjs')], { env: { ...process.env, FIXTURE_DIST: dist, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  children.push(child);
  let s = '';
  child.stdout.on('data', d => { s += d; const m = /localhost:(\d+)/.exec(s); if (m) res(`http://127.0.0.1:${m[1]}/`); });
  child.on('exit', c => rej(new Error('fixture exited ' + c + ': ' + s)));
});
const bases = {};
for (const k of Object.keys(files)) bases[k] = await serve({ FIXTURE_STATE: files[k] });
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
    await page.locator(BOX).scrollIntoViewIfNeeded();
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
  const pill = g.querySelector('[data-release-pill]');
  return {
    status: g.getAttribute('data-release-status'), pill: pill?.textContent ?? null, mark: (pill?.children.length ?? 0) > 0,
    // the head's room: its width less its items' (a negative or wrapped head is a line lost, T629)
    head: Math.round(r(g.querySelector('header')).width), pillWidth: pill ? Math.round(r(pill).width) : null, slack: (() => { const h = g.querySelector('header'), cs = getComputedStyle(h); return Math.round(h.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - [...h.children].reduce((a, c) => a + c.getBoundingClientRect().width, 0) - parseFloat(cs.columnGap || '0') * (h.children.length - 1)); })(),
    releaseInHead: !!btn?.closest('header'), releaseOn: !!btn && !btn.disabled, releaseMidGap: b ? +((b.top + b.height / 2) - (name.top + name.height / 2)).toFixed(1) : null,
  };
}, BOX);
const PILL = { ready: 'ready', running: 'Mac check', failed: 'Mac check failed', releasing: 'releasing' };

try {
  for (const [w, h] of SIZES) for (const theme of ['light', 'dark']) {
    const tag = `${w}-${theme}`, phone = w < 600;
    // Your work, at the top of the page
    {
      const { ctx, page } = await open(w, h, theme, 'ready', false);
      const cards = await page.locator('[data-stack-card^="R-cut-"]').count();
      nums[`${tag}-yourwork`] = { cut: cards, stack: await page.locator('[data-stack-card]').count() };
      check(after ? cards === 0 : cards > 0, `${tag}: the Cut card ${cards ? 'is' : 'is not'} in Your work (${nums[`${tag}-yourwork`].stack} cards)`);
      await page.screenshot({ path: path.join(out, `yourwork-${tag}-${phase}.png`), clip: { x: 0, y: 0, width: w, height: phone ? h : 420 } });
      await ctx.close();
    }
    // the box, in each state
    for (const k of Object.keys(STATES)) {
      const { ctx, page } = await open(w, h, theme, k);
      await page.screenshot({ path: path.join(out, `${k === 'ready' ? 'box' : k}-${tag}-${phase}.png`), clip: await clipOf(page) });
      const m = await measure(page);
      nums[`${tag}-${k}`] = m;
      check(m.pill === PILL[k] && m.mark === (k === 'running' || k === 'releasing'), `${tag} ${k}: the pill reads "${m.pill}"${m.mark ? ' with the thinking mark' : ''} (data-release-status ${m.status})`);
      check(m.releaseInHead && m.releaseOn === (k !== 'releasing') && Math.abs(m.releaseMidGap) <= 1, `${tag} ${k}: Release… on the version's line (${m.releaseMidGap}px; pill ${m.pillWidth}px, ${m.slack}px to spare), ${m.releaseOn ? 'on' : 'off'}`);
      if (k === 'ready') {
        await page.locator(`${BOX} [data-release-open]`).click();
        await page.waitForSelector('[data-release-command]', { timeout: 5000 }).catch(() => {});
        await pause(700);
        const ev = page.locator('[data-release-eval]');
        const words = (await ev.count()) ? await ev.innerText() : '';
        check(words === EVAL, `${tag}: the Release dialog carries the eval offer`);
        if (await ev.count()) await ev.scrollIntoViewIfNeeded();
        await pause(300);
        await page.screenshot({ path: path.join(out, `dialog-${tag}-${phase}.png`) });
      }
      await ctx.close();
    }
  }
} finally {
  await browser.close();
  for (const c of children) c.kill();
}
fs.writeFileSync(path.join(out, `results-${phase}.txt`), lines.join('\n') + '\n');
fs.writeFileSync(path.join(out, `results-${phase}.json`), JSON.stringify(nums, null, 1) + '\n');
process.exit(bad ? 1 : 0);
