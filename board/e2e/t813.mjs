// T813: with nothing waiting the For you bar slides off the screen's bottom and is gone; an arrival slides it back up
// and nudges. Empty at load it's simply not there; reduced motion fades in place. Checks the after build and shoots
// matched before (main) / after frames into $HEAVY_OUT, dark theme, 1440x900 and 390x844:
//   {desktop,phone}-empty-{before,after}   loaded with nothing waiting: main's "Nothing waiting" bar / no bar
//   {desktop,phone}-off-after              one strip: D12 (the only item) answered from the open stack, the stack
//                                          closed with the bar empty, then the slide off frozen at 0–220 ms
//   {desktop,phone}-up-after               one strip: a decide arrives; the slide up frozen at 0–280 ms, then the nudge
//                                          at 0–700 ms into it (main has no slide: its empty frame is the before)
//   desktop-reduced-after                  reduced motion: the same off and up as a fade, frozen at 0, ½ and the end
//   {desktop,phone}-dropped-after          a press held on the only item, answered elsewhere meanwhile: T804's line stays
//                                          on the bar 3 s on, though nothing waits (main has no such line: no before)
// The bar's own transitions and animations are paused the moment `data-gone` flips (a MutationObserver) and set to each
// frame's time through the Web Animations API, so the frames are exact.
// Every check runs each time; a frames list (e.g. "dropped") writes only the pictures whose name holds one of its words.
// Usage: node board/e2e/t813.mjs <main's built board/dist> [frames, comma-separated] (board/e2e/t813-pc.sh builds both).
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { show } from './flow-lib.mjs';

const [base, only] = process.argv.slice(2);
const wanted = name => !only || only.split(',').some(w => name.includes(w));
const out = process.env.HEAVY_OUT;
const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const browser = await chromium.launch({ executablePath });
const OFF = [0, 55, 110, 165, 220], UP = [0, 70, 140, 210, 280, 380, 480, 630, 980];

const state = JSON.parse(fs.readFileSync(new URL('./fixture/state.json', import.meta.url)));
state.watch.runs = [];
state.queue.run = [];
state.queue.look = [];
state.questions = [];
const one = { ...state, queue: { ...state.queue, decide: state.queue.decide.filter(d => d.id === 'D12') } };
const none = { ...state, queue: { ...state.queue, decide: [] } };

const open = async (url, width, reduce) => {
  const phone = width === 390;
  const page = await browser.newPage({ viewport: { width, height: phone ? 844 : 900 }, isMobile: phone, hasTouch: phone,
    colorScheme: 'dark', reducedMotion: reduce ? 'reduce' : 'no-preference' });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(8000);
  await page.clock.setFixedTime(new Date(state.recordedAt));
  await page.goto(url + '/?mode=dark&tab=project', { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);
  await page.locator('#rm-startup').waitFor({ state: 'detached', timeout: 12000 });
  await show(page, 'Kanban');
  return { page, phone, errors };
};

// the bar's animations paused as `data-gone` next flips; `at(t)` sets them all to t ms on
const arm = page => page.evaluate(() => {
  const layer = document.querySelector('.fy-floating'), bar = layer.querySelector('.fy-bar');
  window.__t813 = null;
  const was = layer.hasAttribute('data-gone');
  const mo = new MutationObserver(() => {
    if (layer.hasAttribute('data-gone') === was) return;
    mo.disconnect();
    const anims = bar.getAnimations({ subtree: true });
    anims.forEach(a => { a.pause(); a.currentTime = 0; });
    window.__t813 = anims.map(a => a.transitionProperty ?? a.animationName);
  });
  mo.observe(layer, { attributes: true, attributeFilter: ['data-gone'] });
});
const flipped = page => page.waitForFunction(() => window.__t813).then(h => h.jsonValue());
const at = (page, t) => page.evaluate(t => document.querySelector('.fy-bar').getAnimations({ subtree: true }).forEach(a => { a.currentTime = t; }), t);

async function strip(name, frames) {
  if (!wanted(name)) return;
  const page = await browser.newPage({ viewport: { width: 1600, height: 400 }, colorScheme: 'dark' });
  await page.setContent(`<body style="margin:0;background:#111;color:#aaa;font:13px system-ui;display:flex;flex-direction:column;gap:8px;padding:12px;width:max-content">${
    frames.map(([label, b]) => `<figure style="margin:0;display:flex;align-items:center;gap:12px"><span style="width:150px;text-align:right">${label}</span><img src="data:image/png;base64,${b}" style="outline:1px solid #333"></figure>`).join('')}</body>`);
  await page.locator('body').screenshot({ path: path.join(out, name) });
  console.log(name);
  await page.close();
}

async function empty(url, phase, width) {
  const { page, phone, errors } = await open(url, width);
  const bar = page.locator('.fy-bar');
  if (phase === 'after') {
    assert.equal(await page.locator('.fy-floating').getAttribute('data-gone'), 'true', 'gone at load');
    assert.equal(await bar.isVisible(), false, 'no bar on screen');
    assert.equal(await bar.evaluate(el => el.getAnimations().length), 0, 'no slide on first load');
    if (!phone) console.log('room gone', await page.locator('.rm-shell').evaluate(el => getComputedStyle(el).paddingBottom));
  } else assert.match(await bar.textContent(), /Nothing waiting/);
  const name = `${phone ? 'phone' : 'desktop'}-empty-${phase}.png`;
  if (wanted(name)) { await page.screenshot({ path: path.join(out, name) }); console.log(name); }
  assert.deepEqual(errors, []);
  await page.close();
}

async function slides(url, width, reduce = false) {
  const { page, phone, errors } = await open(url, width, reduce);
  const layer = page.locator('.fy-floating'), bar = page.locator('.fy-bar');
  const { height } = page.viewportSize();
  const clip = phone ? { x: 0, y: height - 150, width, height: 150 } : { x: 0, y: height - 150, width: 820, height: 150 };
  const grab = async () => (await page.screenshot({ clip })).toString('base64');
  const room = () => page.locator('.rm-shell').evaluate(el => getComputedStyle(el).paddingBottom);
  assert.equal(await layer.getAttribute('data-gone'), null);
  assert.equal(await bar.locator('.fy-bar-n').textContent(), '1');
  const roomShown = phone ? '' : await room();
  // the only item answered from the open stack: it goes 5 s on, the stack closes, then the bar slides off
  await bar.click();
  await page.waitForTimeout(800);
  const front = page.locator('.fy-deck-card[data-depth="0"]');
  assert.equal(await front.locator('[data-stack-card]').getAttribute('data-stack-card'), 'D12');
  await arm(page);
  await front.locator('button.fy-more-opt[data-letter="b"]').click();
  await page.waitForFunction(() => document.querySelector('.fy-bar')?.dataset.empty === 'true', null, { timeout: 9000 });
  await page.waitForTimeout(450);
  assert.equal(await layer.getAttribute('data-open'), 'false', 'the stack closes first');
  assert.equal(await layer.getAttribute('data-gone'), null, 'the bar waits the second out');
  const off = [['answered, closed', await grab()]];
  console.log('off', await flipped(page));
  const ends = reduce ? [0, 110, 220] : OFF;
  for (const t of ends) { await at(page, t); await page.waitForTimeout(80); off.push([`off ${t} ms`, await grab()]); }
  await page.evaluate(() => document.querySelector('.fy-bar').getAnimations({ subtree: true }).forEach(a => a.finish()));
  await page.waitForTimeout(300);
  assert.equal(await bar.isVisible(), false, 'gone');
  if (!phone) { const r = await room(); console.log('room', roomShown, '->', r); assert.notEqual(r, roomShown, 'the room goes with the bar'); }
  // a decide arrives: the bar slides back up and nudges as it lands
  await arm(page);
  await fetch(url + '/__fixture/pair', { method: 'POST' });
  const names = await flipped(page);
  console.log('up', names);
  if (!reduce) assert.ok(names.includes('fy-nudge'), 'the nudge plays on arrival');
  assert.equal(await bar.evaluate(el => el.classList.contains('fy-pulse')), false, 'no pulse over the slide');
  const up = [];
  for (const t of reduce ? [0, 140, 280] : UP) { await at(page, t); await page.waitForTimeout(80); up.push([t > 280 ? `nudge ${t - 280} ms` : `up ${t} ms`, await grab()]); }
  if (!phone) { const r = await room(); console.log('room back', r); assert.equal(r, roomShown, 'the room comes back'); }
  await strip(reduce ? 'desktop-reduced-after.png' : `${phone ? 'phone' : 'desktop'}-off-after.png`, reduce ? [...off, ...up] : off);
  if (!reduce) await strip(`${phone ? 'phone' : 'desktop'}-up-after.png`, up);
  assert.deepEqual(errors, []);
  await page.close();
}

async function dropped(url, width) {
  const { page, phone, errors } = await open(url, width);
  const layer = page.locator('.fy-floating'), bar = page.locator('.fy-bar');
  await bar.click();
  await page.waitForTimeout(800);
  await page.locator('.fy-deck-card[data-depth="0"] button.fy-more-opt[data-letter="b"]').click();
  await page.waitForTimeout(500);
  await fetch(url + '/__fixture/withdraw', { method: 'POST', body: JSON.stringify({ id: 'D12', why: 'settled elsewhere' }) });
  await bar.locator('[data-stack-note]').waitFor();
  await page.waitForTimeout(3000);
  assert.equal(await layer.getAttribute('data-gone'), null, 'the bar stays while it has a line to show');
  assert.equal(await bar.isVisible(), true);
  console.log('line', await bar.locator('[data-stack-note]').textContent());
  const name = `${phone ? 'phone' : 'desktop'}-dropped-after.png`;
  if (wanted(name)) { await page.screenshot({ path: path.join(out, name) }); console.log(name); }
  await page.waitForFunction(() => document.querySelector('.fy-floating').hasAttribute('data-gone'), null, { timeout: 9000 });
  await page.waitForTimeout(400);
  assert.equal(await bar.isVisible(), false, 'gone once the line clears');
  assert.deepEqual(errors, []);
  await page.close();
}

const serve = async (st, dist, run) => {
  const file = path.resolve(out, `state-t813-${st.queue.decide.length}.json`);
  fs.writeFileSync(file, JSON.stringify(st));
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
  } finally { server.kill(); }
};

try {
  for (const [phase, dist] of [['before', base], ['after', 'board/dist']]) await serve(none, dist, async url => {
    for (const width of [1440, 390]) await empty(url, phase, width);
  });
  await serve(one, 'board/dist', async url => {
    for (const [width, reduce] of [[1440, false], [390, false], [1440, true]]) {
      await fetch(url + '/__fixture/reset', { method: 'POST' });
      await slides(url, width, reduce);
    }
    for (const width of [1440, 390]) {
      await fetch(url + '/__fixture/reset', { method: 'POST' });
      await dropped(url, width);
    }
  });
} finally { await browser.close(); }
