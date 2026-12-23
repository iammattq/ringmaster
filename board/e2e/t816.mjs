// T816: the Flow map runs down to the board's bottom, the For you bar and + floating over it. What the map gains, that no
// station hides behind either at the fitted view, and T813's bar leaving and coming back: the full
// map eases to its new fit, a zoomed one stays put.
// Run from board/ after pnpm build, on the PC (t816-pc.sh). `--before` (FIXTURE_DIST: the base's build) takes only the
// before frames, with the same boards, sizes, theme and gestures. Frames, each {before,after}:
//   rest-1440, gone-1440    the full map, with items waiting and with none
//   zoomed-1440             1.7 times in at Deploy, with items waiting
//   top-390                 the phone's page at its top, with items waiting
//   rest-390, gone-390      the phone's page at its end, with items waiting and with none
//   long-1024, long-375     the top of the map while the landing line is long, three cards sent back
// `--frames=top-390,long-375` takes only those.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { board, centre, dragged, key, pinchWheel, ringOf, viewOf } from './flow-lib.mjs';

const out = process.env.HEAVY_OUT;
const before = process.argv.includes('--before');
const tag = before ? 'before' : 'after';
const frames = process.argv.find(a => a.startsWith('--frames='))?.slice(9).split(',');
const landing = 'Landing paused: freeze until 2026-12-25 (D-freeze, 7 days from v0.56.0)';
const state = board([['building', 'eng1'], ['building', 'eng2'], ['building', 'eng3'], ['review', 'eng5'], ['review', undefined, 'pm'],
  ['checks', 'eng7'], ['landing', 'eng9']]);
state.landing = landing; // T842: nowhere on the map, however long (t842.mjs)
state.questions = [];
state.watch = { ...state.watch, runs: [] };
state.queue = { ...state.queue, run: [], look: [], decide: state.queue.decide.slice(0, 1) };
const only = state.queue.decide[0].id;
// as core/landing-line.mjs writes it
const long = 'Landed T310, T313 (a flake on the way: test/board-server.test.ts) · T311 sent back: 2 tests failed (the queue keeps its order; a held card waits) · T312 sent back: it conflicts with main in board/src/flow/Flow.tsx · T314 sent back: the typecheck fails in core/suite.mjs';
const wordy = { ...state, landing: long };
const none = { ...state, queue: { ...state.queue, decide: [] } };
const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(x => x && fs.existsSync(x));
const browser = await chromium.launch({ executablePath });
const servers = [];
async function serve(name, s) {
  const file = `${out}/t816-${name}-${tag}.json`;
  fs.writeFileSync(file, JSON.stringify(s));
  const server = spawn(process.execPath, ['e2e/fixture-server.mjs'], { env: { ...process.env, FIXTURE_STATE: file } });
  servers.push(server);
  server.stderr.pipe(process.stderr);
  const url = String((await once(server.stdout, 'data'))[0]).match(/http:\S+/)[0];
  fs.rmSync(file);
  return url;
}
async function open(url, width, height) {
  const phone = width <= 390;
  const p = await browser.newPage({ viewport: { width, height }, isMobile: phone, hasTouch: phone, colorScheme: 'dark' });
  p.setDefaultTimeout(10000);
  p.on('pageerror', e => { console.error(e); process.exitCode = 1; });
  await p.route('**/api/flow*', r => r.fulfill({ json: { cards: {}, last: null } }));
  await p.goto(url + '/?mode=dark&tab=project', { waitUntil: 'networkidle' });
  await p.waitForSelector('#rm-startup', { state: 'detached' });
  if (!await p.locator('[data-flow-switch]').count()) await p.getByRole('radio', { name: 'Project' }).click();
  await p.getByRole('tab', { name: 'Flow', exact: true }).click();
  await p.waitForSelector('.flow-map .stop');
  await p.waitForTimeout(2500);
  return p;
}
// the map's last station: the old page's end, or (T831) swiped to the middle of the canvas
const end = async p => {
  if (before) await p.evaluate(() => scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }));
  else await centre(p, p.locator('[data-station="8"] .ring'));
  await p.waitForTimeout(500);
};
async function shot(p, frame, width) {
  if (frames && !frames.includes(`${frame}-${width}`)) return;
  // between For you's nudges (T798: the first 0.7 s of every 7), so a pair shows the bar alike
  await p.waitForFunction(() => document.querySelector('.fy-floating').getAnimations({ subtree: true }).filter(a => a.animationName?.startsWith('fy-nudge')).every(a => {
    const at = (a.currentTime - a.effect.getTiming().delay) % 7000;
    return at > 1000 && at < 6000;
  }));
  await p.screenshot({ path: `${out}/${frame}-${width}-${tag}.png` });
}
/** The page and the map, as they are drawn. */
const measure = p => p.evaluate(() => {
  const box = e => { const b = e.getBoundingClientRect(); return { left: b.left, right: b.right, top: b.top, bottom: b.bottom }; };
  const map = document.querySelector('.flow-map'), page = document.documentElement;
  const drawn = [...map.querySelectorAll('.stop .ring, .stop .station-label > text')].map(e => ({ what: e.textContent || 'ring ' + e.closest('.stop').dataset.station, ...box(e) }));
  return { height: innerHeight, scrolls: page.scrollHeight - page.clientHeight, wide: page.scrollWidth - page.clientWidth, map: box(map), unit: map.querySelector('svg').getScreenCTM().a, drawn,
    bar: box(document.querySelector('.fy-bar')), gone: document.querySelector('.fy-floating').hasAttribute('data-gone'), add: box(document.querySelector('[data-t816-add]')) };
});
const meet = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
/** The + is the round button at the bottom right. */
const markAdd = p => p.evaluate(() => {
  let e = document.elementFromPoint(innerWidth - 45, innerHeight - 52);
  e = e?.closest('button');
  e?.setAttribute('data-t816-add', '');
  return !!e;
});

async function check(p, width, height, waiting) {
  assert.ok(await markAdd(p), 'no + at the bottom right');
  const phone = width === 390, name = `${width}x${height} ${waiting ? 'waiting' : 'nothing waiting'}`;
  const m = await measure(p);
  console.log(tag, name, JSON.stringify({ mapTop: m.map.top, mapBottom: m.map.bottom, mapHeight: m.map.bottom - m.map.top, below: m.height - m.map.bottom, unit: +m.unit.toFixed(3), scrolls: m.scrolls }));
  if (before) return;
  assert.equal(m.gone, !waiting, name);
  assert.ok(Math.abs(m.map.bottom - m.height) < 1, `${name}: the map ends at ${m.map.bottom} of ${m.height}`);
  // T831: the canvas is what the window has left, however little: the page never scrolls
  assert.equal(m.scrolls, 0, `${name}: the page scrolls ${m.scrolls}`);
  assert.equal(m.wide, 0, name + ': the page scrolls sideways');
  for (const part of m.drawn) {
    assert.ok(!waiting || !meet(part, m.bar), `${name}: For you covers ${part.what}`);
    assert.ok(!meet(part, m.add), `${name}: + covers ${part.what}`);
    assert.ok(part.bottom <= m.height, `${name}: ${part.what} is off the map`);
  }
  assert.equal(await p.locator('.flow-landing, .flow-corner').count(), 0, name + ': a notice over the map');
  assert.equal(await p.locator('.flow-map + *').count(), 0, 'a row under the map');
}

try {
  const [busy, idle, chatty] = await Promise.all([serve('waiting', state), serve('none', none), serve('long', wordy)]);
  await Promise.all([1440, 390].map(async width => {
    const phone = width === 390, height = phone ? 844 : 900;
    for (const [url, frame, waiting] of [[busy, 'rest', true], [idle, 'gone', false]]) {
      const p = await open(url, width, height);
      if (phone && waiting) await shot(p, 'top', width);
      if (phone) await end(p);
      await check(p, width, height, waiting);
      await shot(p, frame, width);
      if (!phone && waiting) {
        await p.mouse.move(...await ringOf(p, 7));
        await pinchWheel(p, 100 * Math.log(1.7));
        await p.mouse.move(5, 5);
        await p.waitForTimeout(600);
        await shot(p, 'zoomed', width);
        if (!before) await key(p, 'Home');
      }
      if (!before) {
        // a station's details end above the bar and +, on either side
        await p.waitForTimeout(800);
        for (const station of phone ? [6, 8] : [0, 4, 8]) {
          await p.locator(`[data-station="${station}"] .ring`).evaluate(el => el.dispatchEvent(new MouseEvent('click', { bubbles: true })));
          const panel = await p.locator('.flow-panel').boundingBox(), m = await measure(p);
          const box = { left: panel.x, right: panel.x + panel.width, top: panel.y, bottom: panel.y + panel.height };
          assert.ok(!meet(box, m.add) && !(waiting && meet(box, m.bar)), `${width}: station ${station}'s details run under For you or +: ${JSON.stringify([box, m.bar, m.add])}`);
          await p.locator('.flow-close').evaluate(e => e.click());
        }
      }
      await p.close();
    }
  }));
  await Promise.all([[375, 667], [1024, 768]].map(async ([width, height]) => {
    if (frames && !frames.includes('long-' + width)) return;
    const p = await open(chatty, width, height);
    // the old row was under the map
    if (before) await p.locator('.flow-status').last().evaluate(e => e.scrollIntoView({ block: 'center' }));
    await p.waitForTimeout(300);
    await shot(p, 'long', width);
    await p.close();
  }));
  if (!before) {
    // other windows: one short enough that the map's height sets its fit, a narrow one and a big one
    await Promise.all([[1440, 640], [1024, 768], [1920, 1200]].map(async ([width, height]) => { for (const [url, waiting] of [[busy, true], [idle, false]]) {
      const p = await open(url, width, height);
      await check(p, width, height, waiting);
      await p.close();
    } }));
    // a zoomed map stays where it is behind the kanban and back
    await Promise.all([[1440, 900], [1440, 640]].map(async ([width, height]) => {
      const p = await open(busy, width, height);
      await p.mouse.move(...await ringOf(p, 7));
      await pinchWheel(p, 100 * Math.log(1.7));
      await p.waitForTimeout(600);
      const from = await ringOf(p, 7);
      for (let i = 0; i < 6; i++) { await p.getByRole('tab', { name: i % 2 ? 'Flow' : 'Kanban', exact: true }).click(); await p.waitForTimeout(400); }
      await p.waitForTimeout(600);
      const to = await ringOf(p, 7), back = Math.hypot(to[0] - from[0], to[1] - from[1]);
      console.log(`${width}x${height} zoomed: Deploy ${back.toFixed(1)} px off after the kanban and back three times`);
      assert.ok(back < 1, 'the zoomed map moved behind the kanban');
      await p.close();
    }));
    // the last item leaves and another comes, live: at 900 px the width sets the fit, at 640 the height
    const post = (url, path, body = {}) => fetch(url + '/__fixture/' + path, { method: 'POST', body: JSON.stringify(body) });
    await Promise.all([900, 640].map(async height => { for (const zoomed of [false, true]) {
      const live = await serve(`live-${height}-${zoomed}`, state), p = await open(live, 1440, height);
      if (zoomed) {
        await p.mouse.move(...await ringOf(p, 7));
        await pinchWheel(p, 100 * Math.log(1.7));
      }
      for (const [change, gone] of [[() => post(live, 'withdraw', { id: only, why: 'not needed' }), true], [() => post(live, 'pair'), false]]) {
        const from = await ringOf(p, 7), scale = (await viewOf(p)).scale;
        await p.evaluate(() => {
          window.__ys = [];
          const ring = document.querySelector('[data-station="7"] .ring');
          // read after the frame is painted: the camera's own correction comes between a frame's callbacks and its paint
          const painted = new MessageChannel();
          painted.port1.onmessage = () => { const b = ring.getBoundingClientRect(); window.__ys.push((b.top + b.bottom) / 2); };
          const next = () => { painted.port2.postMessage(0); window.__raf = requestAnimationFrame(next); };
          next();
        });
        await change();
        await p.waitForFunction(g => document.querySelector('.fy-floating').hasAttribute('data-gone') === g, gone);
        await p.waitForTimeout(900);
        const ys = await p.evaluate(() => { cancelAnimationFrame(window.__raf); return window.__ys; });
        const to = await ringOf(p, 7), step = Math.max(...ys.slice(1).map((y, i) => Math.abs(y - ys[i])));
        console.log(`1440x${height} ${zoomed ? 'zoomed' : 'full'}, bar ${gone ? 'leaves' : 'comes'}: Deploy ${from.map(Math.round)} to ${to.map(Math.round)}, most in a frame ${step.toFixed(1)} px, ${new Set(ys.map(y => y.toFixed(1))).size} places; scale ${scale.toFixed(2)} to ${(await viewOf(p)).scale.toFixed(2)}`);
        if (zoomed) {
          assert.ok(Math.hypot(to[0] - from[0], to[1] - from[1]) < 1 && step < 1, 'the zoomed map moved with the bar');
        } else {
          assert.ok(gone ? to[1] > from[1] + 10 : to[1] < from[1] - 10, 'the full map kept its old fit');
          assert.ok(new Set(ys.map(y => y.toFixed(1))).size > 4, 'the full map jumped to its new fit');
          assert.deepEqual(await viewOf(p), { x: 0, y: 0, scale: 1 });
        }
      }
      if (zoomed) {
        // the bar leaves under a drag: the map stays with the pointer
        await post(live, 'reset');
        await p.waitForTimeout(600);
        const from = await ringOf(p, 7);
        await p.mouse.move(700, 400);
        await p.mouse.down();
        await p.mouse.move(730, 380, { steps: 4 });
        await post(live, 'withdraw', { id: only, why: 'not needed' });
        await p.waitForFunction(() => document.querySelector('.fy-floating').hasAttribute('data-gone'));
        await p.waitForTimeout(600);
        await p.mouse.move(760, 360, { steps: 4 });
        await p.waitForTimeout(100);
        const to = await ringOf(p, 7);
        await p.mouse.up();
        console.log(`1440x${height} dragged by 60,-40 as the bar leaves: Deploy by ${to.map((n, i) => (n - from[i]).toFixed(1))}`);
        const by = dragged([60, -40], 3);
        assert.ok(Math.hypot(to[0] - from[0] - by[0], to[1] - from[1] - by[1]) < 1, 'the map left the pointer as the bar left');
      }
      await p.close();
    } }));
  }
} finally {
  await browser.close();
  for (const s of servers) s.kill();
}
console.log(tag, 'ok');
