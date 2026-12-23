// T846: Arrange on the Flow map. Run from board/ on the PC (t846-pc.sh, which builds main's board too):
//   node e2e/t846.mjs <main's dist> [--check | --only=<picture>,…]
// Pictures, dark: {default,arranged,refused,reset}-1440-{before,after}.png, phone-390-{before,after}.png and one drag,
// drag-{1-start,2-middle,3-snapped}.png. `--check` takes none, `--only` the ones it names.
// Checks at 1440: the map as it comes is main's, line for line; a drag outside Arrange pans and moves no station; in it
// Review goes below Building and PR checks to the far right, the lines and lanes with them and every card still on its
// lane; the view stays put under a drag; bare map still pans and zooms; a spot too close is refused; a tap opens nothing;
// Escape leaves; a reload keeps the map; Reset brings main's back. At 390 no Arrange, and main's map, arranged or not.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import { chromium } from 'playwright-core';
import { board, ringOf, show, viewOf } from './flow-lib.mjs';

const [, , dist, flag] = process.argv, out = process.env.HEAVY_OUT, only = flag?.match(/^--only=(.+)/)?.[1].split(','), pictures = name => only ? only.includes(name) : flag !== '--check';
const state = board([['building', 'eng1'], ['building', 'eng2'], ['building', 'eng3'], ['building', 'eng4'], ['review', 'eng5'], ['review', undefined, 'pm'],
  ['review', 'eng6', 'you'], ['checks', 'eng7'], ['checks', 'eng8'], ['landing', 'eng9'], ['landing', 'eng10']]);
// T847: two queued cards held on others, one in Building and one in Review
const held = (id, ...after) => ({ id, text: 'Sample card held on ' + after, at: state.recordedAt, hold: { reason: 'needs its code', at: state.recordedAt, after } });
state.next = [held('T901', 'T779'), held('T902', 'T783', 'T786')];
const file = `${out}/t846-state.json`;
fs.writeFileSync(file, JSON.stringify(state));
const servers = [];
async function serve(dist) {
  const server = spawn(process.execPath, ['e2e/fixture-server.mjs'], { env: { ...process.env, ...(dist && { FIXTURE_DIST: dist }), FIXTURE_STATE: file, FIXTURE_NOW: state.recordedAt, FIXTURE_PULSE_MS: '0' } });
  servers.push(server);
  server.stderr.pipe(process.stderr);
  return String((await once(server.stdout, 'data'))[0]).match(/http:\S+?(?=\/?\s|$)/)[0];
}
const [main, mine] = await Promise.all([serve(dist), serve()]);
fs.rmSync(file);
const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(x => x && fs.existsSync(x));
const browser = await chromium.launch({ executablePath });
let failed = 0;
const check = async (what, fn) => { try { await fn(); console.log('ok ' + what); } catch (e) { failed++; console.log(`FAIL ${what}: ${e.message.split('\n').slice(0, 12).join(' ')}`); } };

async function ready(p) {
  await p.waitForSelector('#rm-startup', { state: 'detached' });
  await show(p, 'Flow');
  await p.evaluate(() => document.fonts.ready);
  await p.waitForTimeout(1500);
}
async function open(url, width, motion = 'reduce', places) {
  const phone = width < 768;
  const context = await browser.newContext({ viewport: { width, height: phone ? 844 : 900 }, deviceScaleFactor: phone ? 2 : 1, isMobile: phone, hasTouch: phone, colorScheme: 'dark', reducedMotion: motion });
  const p = await context.newPage();
  p.setDefaultTimeout(10000);
  p.on('pageerror', e => { failed++; console.log(`FAIL ${width}: page error: ${e.message}`); });
  await p.clock.setFixedTime(new Date(state.recordedAt));
  if (places) await p.addInitScript(places => localStorage.setItem('rm-flow-stations', places), places);
  await p.route('**/api/flow*', r => r.fulfill({ json: { cards: {}, last: null } }));
  await p.goto(url + '/?mode=dark', { waitUntil: 'networkidle' });
  await ready(p);
  return p;
}
const shoot = (p, name) => pictures(name) ? p.screenshot({ path: `${out}/${name}.png` }) : undefined;

/** The map as drawn, in its own units: every line, ring, name, chip and count. */
const drawn = p => p.evaluate(() => {
  const svg = document.querySelector('.flow-map > svg'), attrs = (q, ...names) => [...svg.querySelectorAll(q)].map(e => names.map(n => e.getAttribute(n)).join(' ') + (e.style.transform || '') + (e.tagName === 'text' ? e.textContent : ''));
  return { box: svg.getAttribute('viewBox'), view: svg.querySelector('g').getAttribute('transform'), lines: attrs('.rail, .line-reach, .train > path', 'class', 'd'), waits: attrs('[data-waits]', 'd'), rings: attrs('.ring', 'x', 'y', 'width'),
    names: attrs('.station-label', 'transform', 'text-anchor'), lanes: attrs('.lane-chip', 'class'), cars: attrs('.lane-chip > g, .train > g', 'transform'), chips: attrs('.chips .ticket, .more', 'transform') };
});
/** A station's middle on the map. */
const placeOf = (p, i) => p.locator(`[data-station="${i}"] .ring`).evaluate(r => ['x', 'width', 'y', 'height'].map(n => +r.getAttribute(n))).then(([x, w, y, h]) => [x + w / 2, y + h / 2]);
/** A point of the map in the window. */
const windowOf = (p, at) => p.locator('.flow-map > svg > g').evaluate((g, [x, y]) => { const m = g.getScreenCTM(); return [m.a * x + m.e, m.d * y + m.f]; }, at);
/** Drags a station to a point of the map; `held` runs before it is let go. */
async function drag(p, station, to, held = () => {}, steps = 12) {
  const from = await ringOf(p, station), end = await windowOf(p, to);
  await p.mouse.move(...from);
  await p.mouse.down();
  await p.mouse.move(...end, { steps });
  await p.waitForTimeout(80);
  await held();
  await p.mouse.up();
  await p.waitForTimeout(700);
}
/** How far the car farthest from its station's lines is from them, and the lanes that don't run from their station to the next; px. */
const riding = p => p.evaluate(() => {
  const svg = document.querySelector('.flow-map > svg');
  const mid = e => { const b = e.getBoundingClientRect(); return [(b.left + b.right) / 2, (b.top + b.bottom) / 2]; };
  const ring = i => mid(svg.querySelector(`[data-station="${i}"] .ring`));
  const points = path => { const m = path.getScreenCTM(), n = path.getTotalLength(); return Array.from({ length: 401 }, (_, k) => { const q = path.getPointAtLength(n * k / 400); return [m.a * q.x + m.e, m.d * q.y + m.f]; }); };
  const far = ([a, b], [c, d]) => Math.hypot(a - c, b - d);
  let off = 0, cars = 0; const loose = [];
  for (const i of [1, 2, 3, 4]) {
    const lanes = [...svg.querySelectorAll(i === 1 ? '.rail.branch' : `.lane[data-lane="${i}"]`)].map(points);
    lanes.forEach((l, j) => { if (far(l[0], ring(i)) > 1.5 || far(l.at(-1), ring(i + 1)) > 1.5) loose.push(i + '.' + j); });
    for (const car of svg.querySelectorAll(i === 1 ? '.train .car' : `[data-station="${i}"] .lane-chip .car`)) { cars++; off = Math.max(off, Math.min(...lanes.flat().map(q => far(q, mid(car))))); }
  }
  return { cars, off, loose };
});
const allRide = async p => { const r = await riding(p); assert.equal(r.cars, 11); assert.deepEqual(r.loose, []); assert.ok(r.off < 2, `a card is ${r.off} px off its lane`); };
/** The dashed lines (T847) that don't end at a card they wait on, as drawn, or run off the map. */
const waiting = p => p.evaluate(() => {
  const svg = document.querySelector('.flow-map > svg'), mask = svg.querySelector('.flow-waits mask'), lines = [...svg.querySelectorAll('[data-waits]')];
  const mid = e => { const b = e.getBoundingClientRect(); return [(b.left + b.right) / 2, (b.top + b.bottom) / 2]; };
  return { count: lines.length, high: +mask.getAttribute('height') === svg.viewBox.baseVal.height, off: lines.flatMap(path => {
    const [, to] = path.dataset.waits.split(' '), m = path.getScreenCTM(), size = path.getTotalLength(), q = [size, 0].map(n => path.getPointAtLength(n).matrixTransform(m)), box = path.getBBox();
    const from = mid(svg.querySelector('[data-station="0"] .ring')), end = mid(svg.querySelector(`[data-chip="${to}"] > rect`));
    const far = Math.max(Math.hypot(q[0].x - from[0], q[0].y - from[1]), Math.hypot(q[1].x - end[0], q[1].y - end[1]));
    return far > 2 || box.y + box.height > svg.viewBox.baseVal.height ? [path.dataset.waits + ' ' + far.toFixed(1)] : [];
  }) };
});
const allWait = async p => { await p.waitForTimeout(250); assert.deepEqual(await waiting(p), { count: 3, high: true, off: [] }); };
const arrange = p => p.getByRole('button', { name: 'Arrange', exact: true }), words = p => p.locator('.flow-arrange [role=status]').textContent();
const near = (a, b, by = 1) => assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1]) <= by, `${a} is not ${b}`);
const REVIEW = 2, CHECKS = 3, LANDING = 4;

try {
  const [was, p, small, wasSmall, live] = await Promise.all([open(main, 1440), open(mine, 1440), open(mine, 390), open(main, 390), open(mine, 1440, 'no-preference')]);
  const today = await drawn(was), { waits, ...lines } = await drawn(p); // the dashed lines are this branch's own (L-T846)
  const mainsMap = ({ waits, ...map }) => map;
  await check('the map as it comes is main’s', async () => { assert.ok(today.lines.length > 15); assert.deepEqual(lines, mainsMap(today)); assert.equal(waits.length, 3); });
  for (const name of ['default', 'arranged', 'refused', 'reset']) await shoot(was, `${name}-1440-before`);
  await shoot(p, 'default-1440-after');

  await check('a drag from a station outside Arrange pans', async () => {
    const at = await viewOf(p), from = await ringOf(p, REVIEW);
    await p.mouse.move(...from); await p.mouse.down(); await p.mouse.move(from[0] - 120, from[1] + 90, { steps: 8 }); await p.mouse.up();
    await p.waitForTimeout(300);
    const now = await viewOf(p);
    assert.ok(now.x < at.x - 90 && now.y > at.y + 60, JSON.stringify([at, now]));
    assert.deepEqual(await placeOf(p, REVIEW), [688, 152]);
    assert.equal(await p.locator('.flow-panel').count(), 0);
    await p.locator('.flow-map > svg').press('Home');
    await p.waitForTimeout(700);
  });

  await arrange(p).click();
  await check('one drag: Landing CI, its lines after it', async () => {
    const at = await viewOf(p);
    const from = await ringOf(p, LANDING), via = await windowOf(p, [1450, 480]), end = await windowOf(p, [1403, 627]);
    await p.mouse.move(...from); await p.mouse.down();
    await shoot(p, 'drag-1-start');
    await p.mouse.move(...via, { steps: 8 }); await p.waitForTimeout(80);
    await shoot(p, 'drag-2-middle');
    const half = await placeOf(p, LANDING);
    assert.ok(half[1] > 420 && half[1] < 540, 'halfway it is at ' + half);
    await p.mouse.move(...end, { steps: 8 }); await p.waitForTimeout(80);
    assert.deepEqual(await viewOf(p), at, 'the view moved under the drag');
    await p.mouse.up(); await p.waitForTimeout(700);
    assert.deepEqual(await placeOf(p, LANDING), [1400, 632]);
    await allRide(p);
    await shoot(p, 'drag-3-snapped');
    await p.getByRole('button', { name: 'Reset' }).click();
    await p.waitForTimeout(700);
  });
  await check('Review below Building, PR checks far right, every card on its lane', async () => {
    await drag(p, REVIEW, [266, 661]);
    assert.deepEqual(await placeOf(p, REVIEW), [264, 664]);
    await allRide(p);
    await drag(p, CHECKS, [1460, 699]);
    assert.deepEqual(await placeOf(p, CHECKS), [1464, 696]);
    await allRide(p);
  });
  await check('the dashed lines of held cards go to the moved stations', async () => {
    await allWait(p);
    const was = await placeOf(p, 0);
    await drag(p, 0, [840, 312]);
    assert.deepEqual(await placeOf(p, 0), [840, 312]);
    await allWait(p);
    await drag(p, 0, was);
    assert.deepEqual(await placeOf(p, 0), was);
  });
  await check('the whole map shows again once it is higher', async () => {
    const { bottom, height, left, right } = await p.evaluate(() => { const b = [...document.querySelectorAll('.stop')].map(e => e.getBoundingClientRect()); return { bottom: Math.max(...b.map(r => r.bottom)), left: Math.min(...b.map(r => r.left)), right: Math.max(...b.map(r => r.right)), height: innerHeight }; });
    assert.ok(bottom < height && left > 0 && right < 1440, JSON.stringify({ bottom, left, right }));
  });
  await shoot(p, 'arranged-1440-after');
  await check('a tap in Arrange opens nothing', async () => {
    await p.mouse.click(...await ringOf(p, 5));
    await p.mouse.click(...await p.locator('.lane-chip .car').first().boundingBox().then(b => [b.x + b.width / 2, b.y + b.height / 2]));
    await p.waitForTimeout(400);
    assert.equal(await p.locator('.flow-panel, [role=dialog]:not([inert]), [data-flow-pinned]').count(), 0);
  });
  await check('bare map in Arrange still pans, and the wheel zooms', async () => {
    const at = await viewOf(p), [x, y] = await windowOf(p, [800, 200]);
    await p.mouse.move(x, y); await p.mouse.down(); await p.mouse.move(x + 100, y + 40, { steps: 6 }); await p.mouse.up();
    await p.waitForTimeout(200);
    assert.ok((await viewOf(p)).x > at.x + 70, 'it did not pan');
    await p.mouse.wheel(0, -200); await p.waitForTimeout(500);
    assert.ok((await viewOf(p)).scale > at.scale * 1.05, 'it did not zoom');
    // zoomed in and off its place, a station still lands under the hand
    const from = await placeOf(p, 7);
    await drag(p, 7, [from[0] + 50, from[1]]);
    near(await placeOf(p, 7), [from[0] + 50, from[1]], 9);
    await drag(p, 7, from);
    assert.deepEqual(await placeOf(p, 7), from);
    await p.locator('.flow-map > svg').press('Home');
    await p.waitForTimeout(700);
  });
  await check('a spot too close is refused, said in words, and the station stays', async () => {
    const at = await placeOf(p, 7);
    await drag(p, 7, [170, 488], async () => {
      assert.equal(await words(p), 'Deploy and Prod are too close');
      assert.equal(await p.locator('.arrange-grid .refused').count(), 1);
      await shoot(p, 'refused-1440-after');
    }, 1);
    assert.deepEqual(await placeOf(p, 7), at);
    assert.equal(await p.locator('.arrange-grid .refused').count(), 0);
  });
  const mineNow = await drawn(p);
  await check('Escape leaves; a tap opens a station again', async () => {
    await p.keyboard.press('Escape');
    assert.equal(await arrange(p).getAttribute('aria-pressed'), 'false');
    await p.mouse.click(...await ringOf(p, REVIEW));
    await p.waitForSelector('.flow-panel');
    await p.locator('.flow-close').click();
  });
  await check('a reload keeps the map', async () => {
    await p.reload({ waitUntil: 'networkidle' });
    await ready(p);
    assert.deepEqual(await drawn(p), mineNow);
  });
  await check('Reset brings main’s map back, for the next visit too', async () => {
    await arrange(p).click();
    await p.getByRole('button', { name: 'Reset' }).click();
    await p.waitForTimeout(700);
    await arrange(p).click();
    assert.deepEqual(await drawn(p), { ...mainsMap(today), waits });
    await p.mouse.move(5, 5);
    await shoot(p, 'reset-1440-after');
    await p.reload({ waitUntil: 'networkidle' });
    await ready(p);
    assert.deepEqual(await drawn(p), { ...mainsMap(today), waits });
  });

  await check('with motion on, the cards stay on their lanes through a drag', async () => {
    await live.waitForTimeout(6000); // Building's trains have arrived
    await arrange(live).click();
    await drag(live, REVIEW, [264, 664], () => allRide(live), 40);
    await allRide(live);
    await allWait(live);
  });
  await check('390 has no Arrange and main’s map, also with one arranged', async () => {
    const phone = { ...await drawn(wasSmall), waits: (await drawn(small)).waits };
    assert.equal(await small.locator('.flow-arrange').count(), 0);
    assert.deepEqual(await drawn(small), phone);
    // a page of its own, not a reload: with the clock held, a reloaded phone header never fades its menu icon in, main's too
    const kept = await open(mine, 390, 'reduce', await live.evaluate(() => localStorage.getItem('rm-flow-stations')));
    assert.ok(await kept.evaluate(() => localStorage.getItem('rm-flow-stations')));
    assert.equal(await kept.locator('.flow-arrange').count(), 0);
    assert.deepEqual(await drawn(kept), phone);
    await shoot(wasSmall, 'phone-390-before');
    await shoot(kept, 'phone-390-after');
  });
} finally { await browser.close(); for (const s of servers) s.kill(); }
console.log(failed ? `${failed} FAILED` : 'all ok');
process.exitCode = failed ? 1 : 0;
