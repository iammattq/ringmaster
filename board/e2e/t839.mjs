// T839: Flow has no top bar. The map starts at the switch row's bottom edge and gains the bar's height; the wheel, a pinch,
// a drag and the keys work it as before, and "History unavailable" sits with the landing line, only while it is so.
// Run from board/ after pnpm build, on the PC (t839-pc.sh). `--before` (FIXTURE_DIST: the base's build) takes the before
// frames and prints its measures, and asserts nothing; `--check` takes no pictures. Frames, dark, each {before,after}:
//   flow-1440, flow-390     the full map under a landing line
//   offline-390             the same with the history unavailable
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { board, details, dragged, key, pinchWheel, ringOf, show, viewOf } from './flow-lib.mjs';

const out = process.env.HEAVY_OUT;
const before = process.argv.includes('--before'), tag = before ? 'before' : 'after';
const landing = 'Landing: T837 · tests running';
const state = board([['building', 'eng1'], ['building', 'eng2'], ['building', 'eng3'], ['review', 'eng5'], ['review', undefined, 'pm'],
  ['checks', 'eng7'], ['landing', 'eng9']]);
state.landing = landing;
const file = `${out}/t839-${tag}.json`;
fs.writeFileSync(file, JSON.stringify(state));
const server = spawn(process.execPath, ['e2e/fixture-server.mjs'], { env: { ...process.env, FIXTURE_STATE: file } });
server.stderr.pipe(process.stderr);
const url = String((await once(server.stdout, 'data'))[0]).match(/http:\S+/)[0];
fs.rmSync(file);
const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(x => x && fs.existsSync(x));
const browser = await chromium.launch({ executablePath });

async function open(width, mode, offline) {
  const phone = width === 390, height = phone ? 844 : 900;
  const p = await browser.newPage({ viewport: { width, height }, isMobile: phone, hasTouch: phone, colorScheme: mode });
  p.setDefaultTimeout(10000);
  p.on('pageerror', e => { console.error(e); process.exitCode = 1; });
  await p.route('**/api/flow*', r => offline ? r.fulfill({ status: 503, body: '' }) : r.fulfill({ json: { cards: {}, last: null } }));
  await p.goto(`${url}/?mode=${mode}&tab=project`, { waitUntil: 'networkidle' });
  await p.waitForSelector('#rm-startup', { state: 'detached' });
  if (!await p.locator('[data-flow-switch]').count()) await p.getByRole('radio', { name: 'Project' }).click();
  await show(p, 'Flow');
  await p.waitForSelector('.flow-map .stop');
  await p.mouse.move(5, 5);
  await p.waitForTimeout(2500);
  return p;
}
async function shot(p, frame) {
  if (process.argv.includes('--check')) return;
  // between For you's nudges (T798: the first 0.7 s of every 7), so a pair shows the bar alike
  await p.waitForFunction(() => document.querySelector('.fy-floating').getAnimations({ subtree: true }).filter(a => a.animationName?.startsWith('fy-nudge')).every(a => {
    const at = (a.currentTime - a.effect.getTiming().delay) % 7000;
    return at > 1000 && at < 6000;
  }));
  await p.screenshot({ path: `${out}/${frame}-${tag}.png` });
}
const measure = p => p.evaluate(() => {
  const map = document.querySelector('.flow-map').getBoundingClientRect();
  const parts = [...document.querySelectorAll('.stop .ring, .stop .station-label > text')].map(e => e.getBoundingClientRect());
  const corner = document.querySelector('.flow-corner')?.getBoundingClientRect();
  return { switch: document.querySelector('[data-view-switch]').getBoundingClientRect().bottom, top: map.top, bottom: map.bottom, window: innerHeight,
    unit: +document.querySelector('.flow-map > svg').getScreenCTM().a.toFixed(4), first: Math.min(...parts.map(b => b.top)), last: Math.max(...parts.map(b => b.bottom)),
    met: !!corner && parts.some(b => b.left < corner.right && corner.left < b.right && b.top < corner.bottom && corner.top < b.bottom),
    corner: [...document.querySelectorAll('.flow-corner > p')].map(e => e.textContent), scrolls: document.documentElement.scrollHeight - innerHeight };
});

try {
  for (const width of [1440, 390]) for (const mode of ['dark', 'light']) for (const offline of [false, true]) {
    if (before && mode === 'light') continue;
    const phone = width === 390, name = `${width} ${mode}${offline ? ' offline' : ''}`;
    const p = await open(width, mode, offline), m = await measure(p);
    console.log(tag, name, JSON.stringify(m));
    if (mode === 'dark' && (phone || !offline)) await shot(p, (offline ? 'offline-' : 'flow-') + width);
    if (before) { await p.close(); continue; }
    assert.ok(Math.abs(m.top - m.switch) < 1 && Math.abs(m.bottom - m.window) < 1, `${name}: the map isn't all the window under the switch row`);
    assert.equal(m.scrolls, 0, name + ': the page scrolls');
    assert.equal(await p.locator('.rm-flow > *').count(), 1, name + ': something beside the map');
    assert.equal(await p.locator('.rm-flow button').count(), 0, name + ': a button over the map');
    assert.deepEqual(m.corner, offline ? [landing, 'History unavailable'] : [landing], name);
    assert.ok(m.first >= m.top && !m.met, name + ': a line or the edge covers a station');
    if (phone && offline) {
      // a station's details, on either side: the landing line gives way, the history's stays whole beside them
      const beside = async side => {
        const got = await p.evaluate(() => {
          const show = e => getComputedStyle(e).visibility, [land, line] = document.querySelectorAll('.flow-corner > p');
          const a = line.getBoundingClientRect(), b = document.querySelector('.flow-panel').getBoundingClientRect();
          return { left: document.querySelector('.flow-panel').hasAttribute('data-left'), shown: [show(land), show(line)], line: [a.left, a.right], panel: [b.left, b.right], window: innerWidth };
        });
        console.log(name, 'details', JSON.stringify(got));
        assert.equal(got.left, side === 'left', name + ': the panel is on the other side');
        assert.deepEqual(got.shown, ['hidden', 'visible'], name + ': the corner beside the details');
        assert.ok(got.line[0] >= 0 && got.line[1] <= got.window && (got.line[1] <= got.panel[0] || got.line[0] >= got.panel[1]), name + ': the details cut the history line');
      };
      await details(p, 1);
      await beside('right');
      await p.locator('.flow-close').click();
      await p.waitForSelector('.flow-panel', { state: 'detached' });
      // the stations swiped to the right, so the details open on the left
      await p.mouse.move(200, 500);
      for (let s = 0; s < 6; s++) await p.mouse.wheel(-30, 0);
      await p.waitForTimeout(500);
      await details(p, 1);
      await beside('left');
    }
    if (mode === 'light' || offline) { await p.close(); continue; }

    // the keys: + + - Home
    for (const [press, scale] of [['+', 1.7], ['+', 2.8], ['-', 1.7], ['Home', 1]]) {
      await key(p, press);
      await p.waitForTimeout(700);
      assert.equal((await viewOf(p)).scale, scale, `${name}: ${press}`);
    }
    assert.deepEqual(await viewOf(p), { x: 0, y: 0, scale: 1 }, name + ': Home');
    // a wheel's notch, a trackpad's pinch, and a pan, about the pointer
    const at = await ringOf(p, 2);
    await p.mouse.move(...at);
    await p.mouse.wheel(0, -120);
    await p.waitForTimeout(500);
    assert.ok(Math.abs((await viewOf(p)).scale - 1.25) < .001, name + ': the wheel');
    await pinchWheel(p, 100 * Math.log(2 / 1.25));
    assert.ok(Math.abs((await viewOf(p)).scale - 2) < .06, name + ': the pinch');
    const held = await ringOf(p, 2);
    assert.ok(Math.hypot(held[0] - at[0], held[1] - at[1]) < 1.5, name + ': the zoom left the pointer');
    const cdp = await p.context().newCDPSession(p);
    const touch = (type, points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], id) => ({ x, y, id: id + 1 })) });
    if (phone) {
      // two fingers in, as far as they spread
      await key(p, 'Home');
      await p.waitForTimeout(700);
      await touch('touchStart', [[195, 380], [195, 460]]);
      for (let s = 1; s <= 10; s++) { await touch('touchMove', [[195, 380 - 4 * s], [195, 460 + 4 * s]]); await p.waitForTimeout(16); }
      await touch('touchEnd', []);
      await p.waitForTimeout(400);
      assert.ok(Math.abs((await viewOf(p)).scale - 2) < .06, name + ': two fingers');
    }
    const from = await viewOf(p), by = phone ? [40, -90] : [-160, 70], [x, y] = [width / 2, 440];
    if (phone) await touch('touchStart', [[x, y]]); else { await p.mouse.move(x, y); await p.mouse.down(); }
    for (let s = 1; s <= 10; s++) { const to = [x + by[0] * s / 10, y + by[1] * s / 10]; if (phone) await touch('touchMove', [to]); else await p.mouse.move(...to); await p.waitForTimeout(12); }
    if (phone) await touch('touchEnd', []); else await p.mouse.up();
    await p.waitForTimeout(400);
    const to = await viewOf(p), want = dragged(by, phone ? 6 : 3);
    assert.ok(Math.hypot((to.x - from.x) * m.unit - want[0], (to.y - from.y) * m.unit - want[1]) < 1, `${name}: the drag moved it ${[(to.x - from.x) * m.unit, (to.y - from.y) * m.unit]}, not ${want}`);
    await key(p, 'Escape');
    await p.waitForTimeout(700);
    assert.deepEqual(await viewOf(p), { x: 0, y: 0, scale: 1 }, name + ': Escape');
    if (!phone) for (const way of ['a click', 'Tab']) {
      // the keys as someone reaches them: a click on the empty map, or Tab on from the switch
      await p.locator('[data-flow-switch] [aria-selected="true"]').focus();
      if (way === 'Tab') await p.keyboard.press('Tab'); else await p.mouse.click(700, 780);
      await p.keyboard.press('+');
      await p.waitForTimeout(700);
      assert.equal((await viewOf(p)).scale, 1.7, `${name}: + after ${way}`);
      await p.keyboard.press('Home');
      await p.waitForTimeout(700);
      assert.deepEqual(await viewOf(p), { x: 0, y: 0, scale: 1 }, `${name}: Home after ${way}`);
    }
    await p.close();
  }
  console.log(tag, 'ok');
} finally {
  await browser.close();
  server.kill();
}
