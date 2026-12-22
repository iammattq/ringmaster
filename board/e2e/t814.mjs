// T814: For you is a compact yellow button that unfolds the first unread card's title on hover (or keyboard focus) and
// folds on mouse off. Checks the after build and shoots matched before (main) / after frames into $HEAVY_OUT:
//   {desktop,phone}-rest-{before,after}     dark, 1440x900 and 390x844, nothing hovered
//   desktop-hover-{before,after}            the pointer on it
//   {desktop,phone}-open-{before,after}     the open stack, opened by a click or a tap
//   desktop-strip-after                     the expansion frozen at 0–240 ms and the collapse at 0–200 ms
//   desktop-nudge-after                     T798's nudge on the yellow button, frozen at 0–700 ms
//   desktop-note-after                      a dropped press's line (T804) unfolds the button with no hover
//   desktop-light-after                     the light theme, hovered
// Transitions are held through the Web Animations API as they start, so the strip's frames are exact.
// Usage: node board/e2e/t814.mjs <main's built board/dist> [frames,motion,note]
// (board/e2e/t814-pc.sh builds both; the list picks the scenarios to run, all by default).
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { show } from './flow-lib.mjs';

const [base, only = 'frames,motion,note'] = process.argv.slice(2);
const wants = name => only.split(',').includes(name);
const out = process.env.HEAVY_OUT;
const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const browser = await chromium.launch({ executablePath });
const state = JSON.parse(fs.readFileSync(new URL('./fixture/state.json', import.meta.url)));
state.questions = [];
state.watch.runs = [];
state.queue.run = [];

const open = async (url, width, { reduce = false, mode = 'dark' } = {}) => {
  const phone = width === 390;
  const page = await browser.newPage({ viewport: { width, height: phone ? 844 : 900 }, isMobile: phone, hasTouch: phone,
    colorScheme: mode, reducedMotion: reduce ? 'reduce' : 'no-preference' });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(8000);
  await page.clock.setFixedTime(new Date(state.recordedAt));
  await page.goto(url + `/?mode=${mode}&tab=project`, { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);
  await page.locator('#rm-startup').waitFor({ state: 'detached', timeout: 12000 });
  await show(page, 'Kanban');
  await page.waitForTimeout(800); // the cards' entrance, 0.4 s, before anything is measured (T848)
  const bar = page.locator('.fy-bar');
  return { page, phone, bar, errors,
    width: () => bar.evaluate(el => el.offsetWidth),
    lead: () => bar.locator('.fy-bar-lead').evaluate(el => ({ text: el.textContent, fits: el.scrollWidth <= el.clientWidth, over: el.scrollWidth - el.clientWidth, right: el.getBoundingClientRect().right })),
    shot: async name => { await page.screenshot({ path: path.join(out, name + '.png') }); console.log(name); } };
};
// T798's nudge held between shakes, `t` ms into its cycle
const nudge = (bar, t = 3000) => bar.evaluate((el, t) => el.getAnimations({ subtree: true }).filter(a => /^fy-nudge/.test(a.animationName)).map(a => { a.pause(); a.currentTime = 1200 + t; return a.animationName; }), t);
// every transition in the bar held at 0 as the next one starts, then all set to `t`
const hold = bar => bar.evaluate(el => {
  window.__t814 = null;
  const on = () => {
    el.removeEventListener('transitionrun', on);
    window.__t814 = el.getAnimations({ subtree: true }).filter(a => a.transitionProperty).map(a => { a.pause(); a.currentTime = 0; return a.transitionProperty; });
  };
  el.addEventListener('transitionrun', on);
});
const at = (bar, t) => bar.evaluate((el, t) => el.getAnimations({ subtree: true }).forEach(a => { if (a.transitionProperty) a.currentTime = t; }), t);
const finish = bar => bar.evaluate(el => el.getAnimations({ subtree: true }).forEach(a => { if (a.transitionProperty) a.finish(); }));

async function strip(name, frames) {
  const page = await browser.newPage({ viewport: { width: 1600, height: 400 }, colorScheme: 'dark' });
  await page.setContent(`<body style="margin:0;background:#111;color:#aaa;font:13px system-ui;display:flex;flex-direction:column;gap:8px;padding:12px;width:max-content">${
    frames.map(([label, b]) => `<figure style="margin:0;display:flex;align-items:center;gap:12px"><span style="width:120px;text-align:right">${label}</span><img src="data:image/png;base64,${b}" style="outline:1px solid #333"></figure>`).join('')}</body>`);
  await page.locator('body').screenshot({ path: path.join(out, name + '.png') });
  console.log(name);
  await page.close();
}
const clip = { x: 0, y: 900 - 130, width: 700, height: 130 };
const grab = async page => (await page.screenshot({ clip })).toString('base64');

async function frames(url, phase, width) {
  const after = phase === 'after', b = await open(url, width), { page, bar, phone } = b;
  const kind = phone ? 'phone' : 'desktop';
  await nudge(bar);
  await page.waitForTimeout(300);
  await b.shot(`${kind}-rest-${phase}`);
  const rest = await b.width();
  console.log(phase, kind, 'rest', rest);
  if (after) {
    assert.ok(rest < (phone ? 170 : 220), 'compact at rest: ' + rest);
    assert.equal(await bar.evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(242, 175, 72)');
    assert.equal(await bar.evaluate(el => getComputedStyle(el).color), 'rgb(26, 20, 8)');
  }
  if (!phone) {
    await page.mouse.move(80, 845);
    await page.waitForTimeout(700);
    await nudge(bar);
    await b.shot(`desktop-hover-${phase}`);
    if (after) {
      const lead = await b.lead(), wide = await b.width();
      console.log('hovered', wide, lead);
      assert.ok(wide > rest + 60 && wide <= 620, 'unfolds within the old bar');
      assert.ok(lead.fits, 'the title fits');
      await page.mouse.move(720, 300);
      await page.waitForTimeout(500);
      assert.equal(await b.width(), rest, 'folds back on mouse off');
    }
  }
  // the lead names the card the stack opens on
  const title = await bar.locator('.fy-bar-lead').textContent();
  await (phone ? bar.tap() : bar.click());
  await page.waitForTimeout(900);
  assert.equal(await bar.getAttribute('aria-expanded'), 'true');
  assert.match(await page.locator('.fy-deck-card[data-depth="0"]').textContent(), new RegExp(title));
  await b.shot(`${kind}-open-${phase}`);
  if (after) {
    const [w, deck] = [await b.width(), await page.locator('.fy-deck').evaluate(el => el.offsetWidth)];
    assert.equal(w, deck, 'the open button matches the stack');
    if (!phone) await page.mouse.move(1300, 60);
    const scrim = page.locator('.fy-scrim');
    await (phone ? scrim.tap({ position: { x: 200, y: 40 } }) : scrim.click({ position: { x: 1300, y: 60 } }));
    await page.waitForTimeout(900);
    assert.equal(await b.width(), rest, 'folded once closed, though the button has the focus back');
  }
  assert.deepEqual(b.errors, []);
  await page.close();
}

async function motion(url) {
  const b = await open(url, 1440), { page, bar } = b;
  await nudge(bar);
  // what sits around the button must not move with it
  const around = () => page.evaluate(() => [...document.querySelectorAll('.rm-shell, .rmb .card, .rmb [data-column-head], .rmb button:not(.fy-floating *)')].map(e => {
    const r = e.getBoundingClientRect();
    return `${e.className} ${e.textContent.slice(0, 30)}: ${[r.x, r.y, r.width, r.height].map(Math.round)}`;
  }));
  const still = await around(), list = [], widths = [];
  for (const [label, x, y, times] of [['expand', 80, 845, [0, 60, 120, 180, 240]], ['collapse', 720, 20, [0, 50, 100, 150, 200]]]) {
    await hold(bar);
    await page.mouse.move(x, y);
    const props = await page.waitForFunction(() => window.__t814).then(h => h.jsonValue());
    console.log(label, props);
    assert.ok(props.includes('grid-template-columns') && props.includes('opacity'), 'width and fade together');
    const run = [];
    for (const t of times) {
      await at(bar, t);
      await page.waitForTimeout(80);
      run.push(await b.width());
      list.push([`${label} ${t} ms`, await grab(page)]);
    }
    console.log(label, run);
    assert.deepEqual(run, [...run].sort((p, q) => (label === 'expand' ? p - q : q - p)), 'one way');
    assert.equal(new Set(run).size, run.length, 'every frame moves');
    widths.push(run);
    await finish(bar);
    await page.waitForTimeout(400);
  }
  assert.equal(widths[0][0], widths[1].at(-1), 'back to rest');
  const moved = (await around()).filter((e, i) => e !== still[i]);
  assert.ok(still.length > 10);
  assert.deepEqual(moved, [], 'nothing around it moves');
  await strip('desktop-strip-after', list);
  const shake = [];
  for (const t of [0, 100, 250, 400, 550, 700]) {
    assert.deepEqual(await nudge(bar, t), ['fy-nudge', 'fy-nudge-ring']);
    await page.waitForTimeout(100);
    shake.push([`nudge ${t} ms`, await grab(page)]);
  }
  await strip('desktop-nudge-after', shake);
  // keyboard focus unfolds it the same way
  const rest = await b.width();
  for (let i = 0; i < 80 && !(await bar.evaluate(el => el === document.activeElement)); i++) await page.keyboard.press('Tab');
  assert.ok(await bar.evaluate(el => el === document.activeElement), 'Tab reaches it');
  await page.waitForTimeout(500);
  assert.equal(await b.width(), widths[0].at(-1), 'focus unfolds as hover does');
  await page.keyboard.press('Tab');
  await page.waitForTimeout(500);
  assert.equal(await b.width(), rest, 'and folds when it leaves');
  assert.deepEqual(b.errors, []);
  await page.close();
  // reduced motion: swapped at once
  const r = await open(url, 1440, { reduce: true });
  const was = await r.width();
  await r.page.mouse.move(80, 845);
  assert.deepEqual(await r.bar.evaluate(el => [el.offsetWidth, el.getAnimations({ subtree: true }).length]), [widths[0].at(-1), 0], 'reduced motion: no width animation');
  await r.page.mouse.move(720, 20);
  assert.equal(await r.width(), was);
  await r.page.close();
  const l = await open(url, 1440, { mode: 'light' });
  await l.page.mouse.move(80, 845);
  await l.page.waitForTimeout(700);
  await nudge(l.bar);
  await l.shot('desktop-light-after');
  await l.page.close();
}

// a press held on D12, answered from another screen meanwhile: the bar's line shows with nothing hovered (T804)
async function note(url) {
  const b = await open(url, 1440), { page, bar } = b;
  const rest = await b.width();
  await bar.click();
  await page.waitForTimeout(800);
  const front = page.locator('.fy-deck-card[data-depth="0"]');
  assert.equal(await front.locator('[data-stack-card]').getAttribute('data-stack-card'), 'D12');
  await front.locator('button.fy-more-opt[data-letter="a"]').click();
  await front.locator('[data-pending]').waitFor();
  const r = await (await fetch(url + '/api/action?project=sample-app', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'answer', id: 'D12', text: 'Ink' }) })).json();
  assert.equal(r.ok, true);
  await page.locator('[data-stack-note]').waitFor();
  await page.locator('.fy-scrim').click({ position: { x: 1300, y: 60 } });
  await page.waitForTimeout(900);
  const lead = await b.lead(), wide = await b.width();
  console.log('note', wide, lead);
  assert.match(lead.text, /not sent: D12 was answered elsewhere/);
  assert.ok(wide > rest + 60 && wide <= 620, 'the line shows with nothing hovered');
  await nudge(bar);
  await b.shot('desktop-note-after');
  await page.waitForTimeout(8000);
  assert.equal(await b.width(), rest, 'and folds away with it');
  assert.deepEqual(b.errors, []);
  await page.close();
}

let served = 0;
const serve = async (dist, run) => {
  const file = path.resolve(out, `state-t814-${served++}.json`);
  fs.writeFileSync(file, JSON.stringify(state));
  const server = spawn('node', ['board/e2e/fixture-server.mjs'], { stdio: ['ignore', 'pipe', 'inherit'],
    env: { ...process.env, FIXTURE_STATE: file, FIXTURE_NOW: state.recordedAt, FIXTURE_DIST: dist } });
  try {
    const url = await new Promise((resolve, reject) => {
      server.stdout.on('data', chunk => {
        const port = /localhost:(\d+)/.exec(chunk);
        if (port) resolve('http://127.0.0.1:' + port[1]);
      });
      server.on('exit', reject);
    });
    await run(url);
  } finally { server.kill(); fs.rmSync(file, { force: true }); }
};

try {
  // each scenario on a server of its own (note answers a card), so they run side by side
  await Promise.all([
    ...(wants('frames') ? [['before', base], ['after', 'board/dist']] : []).map(([phase, dist]) => serve(dist, url => Promise.all([1440, 390].map(width => frames(url, phase, width))))),
    wants('motion') && serve('board/dist', motion),
    wants('note') && serve('board/dist', note),
  ]);
} finally { await browser.close(); }
