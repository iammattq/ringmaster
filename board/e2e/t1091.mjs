// T1091: a train in Building whose card is being worked on surges along its lane; the others stand. Checked in a browser,
// on the full map and zoomed in: who moves and how far, Reduce Motion (also switched on while the map is open),
// arranging, a train hovered, in focus or held open, a push mid-motion, a train on its way in or back, and a tap. Dark.
// Into $HEAVY_OUT, <frame>-{before,after}.png: far-{1440,390}, near-1440, and strip-{1440,390}: one surge in eight
// frames, each train's resting place dashed. Prints each train's travel in pixels, and the page's cost with ten trains.
// Usage: node e2e/t1091.mjs <base's built dist> [picture…]   (from board/ on the PC; t1091-pc.sh builds both). Every check
// runs; pictures named (near-1440-after) are the only ones saved.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import { chromium } from 'playwright-core';
import { holderOf } from '../../core/board/holder.mjs';
import { board, look, mapUp, pan, ringOf } from './flow-lib.mjs';

const out = process.env.HEAVY_OUT, only = process.argv.slice(3);
/** cards: [who, minutes in Building, what is said of it: 'blocked', 'question' or 'job']. */
function sample(cards) {
  const s = board(cards.map(([who]) => ['building', who])), ago = m => new Date(Date.parse(s.recordedAt) - m * 60000).toISOString();
  s.estimates = { building: 130, review: 16, checks: 5, landing: 4, tiers: {} };
  s.waiting = {};
  s.watch.people = {};
  cards.forEach(([who, minutes, said], i) => {
    const t = s.progress.started[i], at = ago(minutes);
    t.at = at;
    Object.assign(s.progress.stages[t.id], { since: at, step: 2, steps: 5 });
    if (said === 'blocked') s.waiting[who] = { kind: 'blocked', text: 'the PC is down', at: ago(4) };
    if (said === 'question') s.waiting[who] = { kind: 'question', to: 'the PM', text: 'Which layout?', at: ago(4) };
    if (said === 'job') s.waiting[who] = { kind: 'pc', working: true, text: 'Tests: sample · about 4 min left' };
    // one with a name of their own has no watch entry
    if (who.startsWith('eng')) s.watch.people[who] = { state: 'active', lastSeen: ago(1), alive: true };
    s.holders[t.id] = holderOf(t.id, { stage: s.progress.stages[t.id], started: at, wait: said === 'blocked' ? s.waiting[who] : null, held: [] });
  });
  return s;
}
// T779 and T783 are green and at work (T783's job on the PC), T780 past its time, T781 stopped, T782 waiting on the PM,
// T784 green, its member without a watch entry
const busy = sample([['eng1', 12], ['eng2', 170], ['eng3', 150, 'blocked'], ['eng4', 22, 'question'], ['eng5', 30, 'job'], ['mira', 18]]);
const MOVING = ['T779', 'T780', 'T783', 'T784'], STILL = ['T781', 'T782'];
const ten = sample(Array.from({ length: 10 }, (_, i) => ['eng' + (i + 1), 10 + i * 14]));

const dir = fs.mkdtempSync((process.env.TMPDIR ?? '/tmp') + '/t1091-'), servers = [];
const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(x => x && fs.existsSync(x));
const browser = await chromium.launch({ executablePath });
let files = 0;
async function open(state, width, { phase = 'after', clock, reduced, feed = {}, init } = {}) {
  const file = `${dir}/${files++}.json`, phone = width === 390;
  fs.writeFileSync(file, JSON.stringify(state));
  const server = spawn(process.execPath, ['e2e/fixture-server.mjs'], { env: { ...process.env, FIXTURE_STATE: file, ...(clock && { FIXTURE_NOW: state.recordedAt }), ...(phase === 'before' && { FIXTURE_DIST: process.argv[2] }) } });
  servers.push(server);
  server.stderr.pipe(process.stderr);
  const url = String((await once(server.stdout, 'data'))[0]).match(/http:\S+/)[0];
  const p = await browser.newPage({ viewport: { width, height: phone ? 844 : 900 }, isMobile: phone, hasTouch: phone, colorScheme: 'dark', reducedMotion: reduced ? 'reduce' : 'no-preference' });
  p.setDefaultTimeout(10000);
  p.on('pageerror', e => { console.error(e); process.exitCode = 1; });
  if (init) await p.addInitScript(init);
  if (clock) await p.clock.install({ time: new Date(state.recordedAt) });
  await p.route('**/api/flow*', r => r.fulfill({ json: { cards: feed, last: null } }));
  await p.goto(url + '/?mode=dark&tab=project', { waitUntil: 'networkidle' });
  await p.waitForSelector('#rm-startup', { state: 'detached' });
  await mapUp(p);
  await p.waitForSelector('.flow-map .train');
  return { p, url, push: (id, stage, start) => fetch(url + '/__fixture/stage', { method: 'POST', body: JSON.stringify({ id, stage, start }) }) };
}
const IN = 5000; // ms: the trains are in
const wanted = name => !only.length || only.includes(name);

/** Each train's chip over `ms`, a sample a frame, on the map's own units, and a unit in pixels. */
const watch = (p, ms) => p.evaluate(ms => new Promise(done => {
  const world = document.querySelector('.flow-map > svg > g'), seen = {}, start = performance.now();
  function frame() {
    const m = world.getScreenCTM();
    for (const g of world.querySelectorAll('.train')) {
      const chip = g.querySelector('[data-chip]'), b = g.querySelector('.car').getBoundingClientRect();
      const q = new DOMPoint(b.x + b.width / 2, b.y + b.height / 2).matrixTransform(m.inverse());
      (seen[chip.dataset.chip] ??= []).push([q.x, q.y]);
    }
    if (performance.now() - start < ms) requestAnimationFrame(frame);
    else done({ seen, unit: m.a });
  }
  frame();
}), ms);
/** How far each went, and its largest step between two frames, in pixels. */
async function travel(p, ms = 2200) {
  const { seen, unit } = await watch(p, ms);
  return Object.fromEntries(Object.entries(seen).map(([id, at]) => {
    const [xs, ys] = [0, 1].map(i => at.map(q => q[i]));
    return [id, { went: +(Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) * unit).toFixed(2),
      most: +(Math.max(...at.slice(1).map((q, k) => Math.hypot(q[0] - at[k][0], q[1] - at[k][1]))) * unit).toFixed(2), frames: at.length }];
  }));
}
/** The ones named move by 3px or more, every other stands (its glide alone: under a fifth of a pixel). */
async function moving(p, ids, say) {
  const got = await travel(p);
  for (const [id, t] of Object.entries(got)) assert.ok(ids.includes(id) ? t.went >= 3 : t.went < .2, `${say}: ${id} went ${t.went}px`);
  return got;
}

async function checks(width) {
  const { p, push } = await open(busy, width), phone = width === 390;
  await p.waitForTimeout(IN);
  const far = await moving(p, MOVING, `${width} whole map`);
  console.log(`travel, whole map at ${width}:`, JSON.stringify(far));
  for (const id of MOVING) assert.ok(far[id].frames > 20 && far[id].most < 3, `${width}: ${id} steps ${far[id].most}px in ${far[id].frames} frames`);

  // a push mid-motion: no train jumps or starts over
  const during = travel(p, 3000);
  await p.waitForTimeout(900);
  await push('T779', { ...busy.progress.stages.T779, since: (await (await fetch(p.url().split('?')[0] + 'api/state')).json()).progress.stages.T779.since, step: 4 });
  const pushed = await during;
  for (const id of MOVING) assert.ok(pushed[id].went >= 3 && pushed[id].most < 3, `${width}: ${id} at a push went ${pushed[id].went}px, ${pushed[id].most} in a frame`);

  // Reduce Motion, switched on and off while the map is open
  await p.emulateMedia({ reducedMotion: 'reduce' });
  await p.waitForTimeout(300);
  await moving(p, [], `${width} Reduce Motion switched on`);
  assert.equal(await p.locator('.surge[transform]').count(), 0);
  await p.emulateMedia({ reducedMotion: 'no-preference' });
  await p.waitForTimeout(IN);
  await moving(p, MOVING, `${width} Reduce Motion off again`);

  // a tap on a moving train holds it open, and it stands still until that goes
  const box = await p.locator('.train [data-chip="T779"]').locator('..').locator('.car').boundingBox();
  const tap = [box.x + box.width / 2, box.y + box.height / 2];
  await (phone ? p.touchscreen.tap(...tap) : p.mouse.click(...tap));
  await p.waitForSelector('[data-flow-pinned]');
  if (!phone) await p.mouse.move(5, 5);
  await p.waitForTimeout(300);
  await moving(p, MOVING.filter(id => id !== 'T779'), `${width} held open`);
  await p.keyboard.press('Escape');
  await p.waitForSelector('[data-flow-pinned]', { state: 'detached' });

  if (!phone) {
    await p.evaluate(() => document.activeElement?.blur());
    const again = await p.locator('.train [data-chip="T783"]').locator('..').locator('.car').boundingBox();
    await p.mouse.move(again.x + again.width / 2, again.y + again.height / 2);
    await p.waitForTimeout(200);
    await moving(p, MOVING.filter(id => id !== 'T783'), 'hovered');
    await p.mouse.move(5, 5);
    await p.waitForTimeout(200);
    await moving(p, MOVING, 'hover gone');

    await p.getByRole('button', { name: 'Arrange' }).click();
    await p.waitForTimeout(800);
    await moving(p, [], 'arranging');
    await p.getByRole('button', { name: 'Arrange' }).click();
    await p.waitForTimeout(800);
  }

  // zoomed in, and in focus by the keyboard there
  await look(p, 1, phone ? 2 : 2.5);
  await p.waitForTimeout(800);
  console.log(`travel, zoomed in at ${width}:`, JSON.stringify(await moving(p, MOVING, `${width} zoomed in`)));
  if (!phone) {
    await p.locator('.flow-map > svg').focus();
    for (let k = 0; k < 40 && await p.evaluate(() => document.activeElement?.getAttribute('data-chip')) !== 'T784'; k++) await p.keyboard.press('Tab');
    assert.equal(await p.evaluate(() => document.activeElement?.getAttribute('data-chip')), 'T784');
    await p.waitForTimeout(400);
    await moving(p, MOVING.filter(id => id !== 'T784'), 'in focus');
  }
  await p.close();
}

/** Every frame from the page's first: each train's place on its way, whether it's on its way back, and its surge. */
const record = () => {
  window.__trains = {};
  const frame = () => {
    for (const g of document.querySelectorAll('.flow-map .train')) {
      const car = g.querySelector(':scope > g'), at = /translate\(([-\d.]+)[ ,]+([-\d.]+)/.exec(car.getAttribute('transform') ?? '');
      (window.__trains[g.querySelector('[data-chip]').dataset.chip] ??= []).push({ t: performance.now(), x: +at?.[1], y: +at?.[2],
        back: car.classList.contains('returning'), arriving: g.hasAttribute('data-arriving'), surge: g.querySelector('.surge').hasAttribute('transform') });
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
};
/** The frames where it travels (more than a unit since the last), is on its way back or has a chip still on the way to it
 *  (from another station), none with a surge, and after them it surges. */
async function arrived(p, id, say, back) {
  const seen = await p.evaluate(id => window.__trains[id], id);
  const going = seen.filter((f, k) => f.back || f.arriving || (k && Math.hypot(f.x - seen[k - 1].x, f.y - seen[k - 1].y) > 1));
  assert.ok(going.length > 10 && (!back || going.some(f => f.back)), `${say}: ${id} was seen on its way in ${going.length} frames`);
  assert.equal(going.filter(f => f.surge).length, 0, `${say}: ${id} surges on its way`);
  assert.ok(seen.at(-1).surge, `${say}: ${id} is there and doesn't surge`);
}

/** A train on its way in from Queued, and one on its way back, stand until they're there. */
async function ways(width) {
  const state = structuredClone(busy);
  state.next = [{ id: 'T900', text: 'Sample new card', at: state.recordedAt }];
  state.watch.people.eng9 = { state: 'active', lastSeen: state.recordedAt, alive: true };
  const feed = { T779: { backs: [{ at: state.recordedAt, why: 'tests', notice: null }], queue: [], rounds: [] } };
  const { p, push } = await open(state, width, { feed, init: record });
  await p.waitForTimeout(IN);
  await arrived(p, 'T779', `${width} on its way back`, true);
  await push('T900', { stage: 'building', who: 'eng9', step: 1, steps: 5 }, true);
  await p.waitForSelector('.train [data-chip="T900"]', { state: 'attached' });
  await p.waitForTimeout(IN);
  await arrived(p, 'T900', `${width} on its way in`);
  await p.close();

  // a wait line to a surging train ends at its place: it isn't redrawn as the train moves
  const stacked = structuredClone(busy);
  stacked.next = [{ id: 'T901', text: 'Sample held card', at: stacked.recordedAt, hold: { after: ['T779'], reason: '' } }];
  const waits = await open(stacked, width);
  await waits.p.waitForTimeout(IN);
  const drawn = await waits.p.evaluate(() => new Promise(done => {
    const seen = new Set(), start = performance.now();
    (function frame() {
      for (const path of document.querySelectorAll('[data-waits]')) seen.add(path.getAttribute('d'));
      if (performance.now() - start < 2200) requestAnimationFrame(frame); else done(seen.size);
    })();
  }));
  assert.equal(drawn, 1, `${width}: one wait line, drawn ${drawn} ways as its trains surge`);
  await waits.p.close();

  const still = await open(busy, width, { reduced: true });
  await still.p.waitForTimeout(1500);
  await moving(still.p, [], `${width} Reduce Motion from the start`);
  await still.p.close();
}

/** The whole map and, on a computer, zoomed in on Building: the two builds at the same moment of the same board. */
async function frames(phase, width) {
  const { p } = await open(busy, width, { phase, clock: true }), phone = width === 390;
  await p.clock.runFor(IN);
  await p.clock.pauseAt(new Date(Date.parse(busy.recordedAt) + 20000));
  await p.clock.runFor(500);
  if (wanted(`far-${width}-${phase}`)) await p.screenshot({ path: `${out}/far-${width}-${phase}.png` });

  // one surge, eight frames a quarter of a second apart, about Building's trains
  const rest = () => p.evaluate(() => [...document.querySelectorAll('.flow-map .train')].map(g => {
    const part = g.querySelector('.surge'), was = part?.getAttribute('transform');
    part?.removeAttribute('transform');
    const b = g.querySelector('.car').getBoundingClientRect();
    if (was) part.setAttribute('transform', was);
    return { x: b.x, y: b.y, w: b.width, h: b.height };
  }));
  const cars = await rest(), pad = phone ? 24 : 40;
  const left = Math.max(0, Math.min(...cars.map(c => c.x)) - pad), top = Math.max(0, Math.min(...cars.map(c => c.y)) - pad);
  const clip = { x: left, y: top, width: Math.min(width - left, Math.max(...cars.map(c => c.x + c.w)) + pad - left), height: Math.max(...cars.map(c => c.y + c.h)) + pad - top };
  const shots = [];
  for (let k = 0; k < 8; k++) {
    shots.push({ png: (await p.screenshot({ clip })).toString('base64'), cars: await rest() });
    await p.clock.runFor(250);
  }
  if (wanted(`strip-${width}-${phase}`)) {
    const zoom = phone ? 1.6 : 1.4, w = clip.width * zoom, sheet = await browser.newPage({ viewport: { width: Math.ceil(4 * (w + 12) + 12), height: 400 } });
    await sheet.setContent(`<body style="margin:12px;background:#000;color:#fff;font:14px sans-serif"><div style="display:grid;grid-template-columns:repeat(4,${w}px);gap:12px">${shots.map((s, k) =>
      `<div><div style="padding-bottom:4px">${(k / 4).toFixed(2)} s</div><div style="position:relative"><img style="display:block;width:${w}px" src="data:image/png;base64,${s.png}">${s.cars.map(c =>
        `<i style="position:absolute;box-sizing:border-box;left:${(c.x - clip.x) * zoom}px;top:${(c.y - clip.y) * zoom}px;width:${c.w * zoom}px;height:${c.h * zoom}px;border:1px dashed #fffc"></i>`).join('')}</div></div>`).join('')}</div>`);
    await sheet.waitForTimeout(200);
    await sheet.screenshot({ path: `${out}/strip-${width}-${phase}.png`, fullPage: true });
    await sheet.close();
  }
  if (!phone && wanted(`near-${width}-${phase}`)) {
    await p.clock.resume();
    await look(p, 1, 2.5);
    const [x] = await ringOf(p, 1);
    await pan(p, 170 - x, 0);
    await p.waitForTimeout(700);
    await p.screenshot({ path: `${out}/near-${width}-${phase}.png` });
  }
  await p.close();
}

/** The page's main thread over ten seconds with ten trains, all at work: its busy time, and frames drawn. */
async function cost(phase, width) {
  const { p } = await open(ten, width, { phase });
  await p.waitForTimeout(IN + 2000);
  const cdp = await p.context().newCDPSession(p);
  await cdp.send('Performance.enable');
  const read = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(m => [m.name, m.value]));
  const a = await read();
  await p.waitForTimeout(10000);
  const b = await read(), ms = k => Math.round((b[k] - a[k]) * 1000);
  console.log(`cost, ten trains, ${phase} at ${width}, ms of each second:`, JSON.stringify({ busy: ms('TaskDuration') / 10, script: ms('ScriptDuration') / 10, layout: ms('LayoutDuration') / 10, style: ms('RecalcStyleDuration') / 10 }));
  await p.close();
}

try {
  const done = await Promise.allSettled([1440, 390].flatMap(w => [checks(w), ways(w), frames('before', w), frames('after', w)]));
  const bad = done.filter(d => d.status === 'rejected');
  bad.forEach(d => console.error(d.reason));
  // one page at a time: nothing else takes its time
  for (const w of [1440, 390]) for (const phase of ['before', 'after']) await cost(phase, w);
  if (bad.length) process.exitCode = 1;
  else console.log('T1091 checks passed');
} finally {
  await browser.close();
  servers.forEach(s => s.kill());
  fs.rmSync(dir, { recursive: true, force: true });
}
