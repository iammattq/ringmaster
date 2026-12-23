// T878: Arrange on the Flow map: short lines, Building's fan, the PM's stop and a smooth drag. Run from board/ on the PC (t878-pc.sh):
//   node e2e/t878.mjs <main's dist> <before|after|both|check|trace>
// `before`: main's pictures. `after`: this branch's, and the checks. `both`: those two. `check`: the checks, no pictures.
// `trace`: the timed drags of both builds, by turns, as the PC's own speed drifts from one drag to the next.
// Pictures, dark, 1440x900: {default,arrange,short,fan}-1440-{before,after}.png, and this branch's alone fold-1440.png,
// pm-1440.png and one drag, drag-{1,2,3,4}.png.
// The trace: Landing CI dragged by real mouse moves along one path in 4 s, 125 moves a second, as it is and with the
// processor slowed four times. Frame times, the work on the page's thread, how far the ring is behind the pointer, and the same moves with nothing in hand.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import { chromium } from 'playwright-core';
import { board, ringOf, show } from './flow-lib.mjs';

const [, , dist, mode = 'both'] = process.argv, out = process.env.HEAVY_OUT, timed = mode === 'trace', before = timed || mode === 'before' || mode === 'both', after = mode !== 'before', pictures = !timed && mode !== 'check';
const many = (n, stage, from, held) => Array.from({ length: n }, (_, i) => [stage, held ? undefined : 'eng' + (from + i), held]);
const cards = [...many(7, 'building', 1), ...many(2, 'review', 8), ['review', undefined, 'pm'], ...many(2, 'checks', 10), ...many(4, 'landing', 12)];
const state = board(cards), servers = [];
const held = (id, ...after) => ({ id, text: 'Sample card held on ' + after, at: state.recordedAt, hold: { reason: 'needs its code', at: state.recordedAt, after } });
state.next = [held('T901', 'T781'), held('T902', 'T786')];
state.pm ??= null;
const file = `${out}/t878-state.json`;
fs.writeFileSync(file, JSON.stringify(state));
async function serve(dist) {
  const server = spawn(process.execPath, ['e2e/fixture-server.mjs'], { env: { ...process.env, ...(dist && { FIXTURE_DIST: dist }), FIXTURE_STATE: file, FIXTURE_NOW: state.recordedAt, FIXTURE_PULSE_MS: '0' } });
  servers.push(server);
  server.stderr.pipe(process.stderr);
  return String((await once(server.stdout, 'data'))[0]).match(/http:\S+?(?=\/?\s|$)/)[0];
}
const [main, mine] = await Promise.all([before && serve(dist), after && serve()]);
fs.rmSync(file);
const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(x => x && fs.existsSync(x));
const browser = await chromium.launch({ executablePath });
let failed = 0;
const check = async (what, fn) => { try { await fn(); console.log('ok ' + what); } catch (e) { failed++; console.log(`FAIL ${what}: ${e.message.split('\n').slice(0, 12).join(' ')}`); } };

const TODAY = [[104,312],[320,152],[688,152],[1056,152],[1464,344],[1000,488],[620,376],[360,488],[104,488]];
const put = moved => JSON.stringify(TODAY.map((p, i) => moved[i] ?? p));
const LONG = put({ 2: [1000,152], 3: [1464,152], 4: [1464,488] });
async function open(url, { motion = 'reduce', places, still } = {}) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark', reducedMotion: motion });
  const p = await context.newPage();
  p.setDefaultTimeout(10000);
  p.on('pageerror', e => { failed++; console.log(`FAIL page error: ${e.message}`); });
  // to time frames only Date stands still: Playwright's clock would run requestAnimationFrame off a 16 ms timer, not the browser's frames
  if (still) await p.addInitScript(now => { const D = Date; globalThis.Date = class extends D { constructor(...a) { super(...a.length ? a : [now]); } static now() { return now; } }; }, Date.parse(state.recordedAt));
  else await p.clock.setFixedTime(new Date(state.recordedAt));
  if (places) await p.addInitScript(places => { if (!sessionStorage.kept) { localStorage.setItem('rm-flow-stations', places); sessionStorage.kept = 1; } }, places);
  await p.route('**/api/flow*', r => r.fulfill({ json: { cards: {}, last: null } }));
  await p.goto(url + '/?mode=dark', { waitUntil: 'networkidle' });
  await ready(p);
  return p;
}
async function ready(p) {
  await p.waitForSelector('#rm-startup', { state: 'detached' });
  await show(p, 'Flow');
  await p.evaluate(() => document.fonts.ready);
  await p.waitForTimeout(1500);
}
const shoot = (p, name) => pictures && !(mode === 'retake' && /^(default|arrange|pm)-/.test(name)) ? p.screenshot({ path: `${out}/${name}.png` }) : undefined;
const arrange = p => p.getByRole('button', { name: 'Arrange', exact: true }).click();
const words = p => p.locator('.flow-arrange [role=status]').textContent();
/** A point of the map in the window. */
const windowOf = (p, at) => p.locator('.flow-map > svg > g').evaluate((g, [x, y]) => { const m = g.getScreenCTM(); return [m.a * x + m.e, m.d * y + m.f]; }, at);
/** Takes a stop (a station's number, or 'pm') to a point of the map, and holds it there until `drop`. */
async function take(p, stop, to, steps = 12) {
  const end = await windowOf(p, to);
  await p.mouse.move(...stop === 'pm' ? await pmRing(p) : await ringOf(p, stop));
  await p.mouse.down();
  await p.mouse.move(...end, { steps });
  await p.waitForTimeout(150);
}
const pmRing = async p => { const b = await p.locator('.pm-stop .ring').boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };
const drop = async p => { await p.mouse.up(); await p.waitForTimeout(700); };

/** The pictures main has too. */
async function pairs(url, name) {
  const [p, fan] = await Promise.all([open(url), open(url, { places: LONG })]);
  await shoot(p, 'default-1440-' + name);
  await shoot(fan, 'fan-1440-' + name);
  await arrange(p);
  await p.mouse.move(5, 5);
  await shoot(p, 'arrange-1440-' + name);
  await take(p, 4, [1240, 488]);
  const said = await words(p);
  await shoot(p, 'short-1440-' + name);
  await drop(p);
  return { p, fan, said };
}

const PATH = [[1464,344],[1464,600],[1400,632],[1300,632],[1360,560],[1464,480],[1464,344]];
const ms = n => +n.toFixed(1), COSTS = ['TaskDuration', 'ScriptDuration', 'LayoutDuration', 'RecalcStyleDuration', 'LayoutCount', 'RecalcStyleCount'];
/** A page to time drags on: `run` is one, its frames added to `sum`. With nothing in hand it's the browser alone. */
async function stage(url) {
  const p = await open(url, { motion: 'no-preference', still: true });
  await p.waitForTimeout(6000); // Building's trains have arrived
  await arrange(p);
  const cdp = await p.context().newCDPSession(p), path = await Promise.all(PATH.map(at => windowOf(p, at)));
  await cdp.send('Performance.enable');
  const size = path.slice(1).map((q, i) => Math.hypot(q[0] - path[i][0], q[1] - path[i][1])), all = size.reduce((a, b) => a + b);
  const at = u => { let left = u * all, i = 0; while (i < size.length - 1 && left > size[i]) left -= size[i++]; const k = Math.min(1, left / size[i]); return path[i].map((v, j) => v + (path[i + 1][j] - v) * k); };
  const [ox, oy] = await ringOf(p, 4), metrics = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(m => [m.name, m.value]));
  const mouse = (type, x, y, buttons) => cdp.send('Input.dispatchMouseEvent', { type, x, y, button: buttons || type !== 'mouseMoved' ? 'left' : 'none', buttons, clickCount: type === 'mouseMoved' ? 0 : 1, pointerType: 'mouse' });
  return async function run(slow, hold, sum) {
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: slow });
    await mouse('mouseMoved', ox, oy, 0);
    if (hold) await mouse('mousePressed', ox, oy, 1);
    await p.evaluate(() => {
      const t = window.t878 = { frames: [], gaps: [], pointer: undefined, on: true }, ring = document.querySelector('[data-station="4"] .ring');
      addEventListener('pointermove', e => { t.pointer = [e.clientX, e.clientY]; }, true);
      // the ring as this frame left it, against where the pointer was at its start
      const step = now => { if (!t.on) return; t.frames.push(now); const was = t.pointer; const c = new MessageChannel(); c.port1.onmessage = () => { if (was) { const b = ring.getBoundingClientRect(); t.gaps.push(Math.hypot((b.left + b.right) / 2 - was[0], (b.top + b.bottom) / 2 - was[1])); } }; c.port2.postMessage(0); requestAnimationFrame(step); };
      requestAnimationFrame(step);
    });
    const from = await metrics(), sent = [], start = performance.now(), LASTS = 4000;
    await new Promise(done => { const timer = setInterval(() => {
      const u = Math.min(1, (performance.now() - start) / LASTS);
      sent.push(mouse('mouseMoved', ...at(u), hold ? 1 : 0));
      if (u === 1) { clearInterval(timer); done(); }
    }, 8); });
    await Promise.all(sent);
    const to = await metrics(), { frames, gaps } = await p.evaluate(() => { window.t878.on = false; const { frames, gaps } = window.t878; return { frames, gaps }; });
    if (hold) { await p.keyboard.press('Escape'); await mouse('mouseReleased', ...at(1), 0); } // back where it was, for the next run
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    for (const k of COSTS) sum[k] = (sum[k] ?? 0) + to[k] - from[k];
    const deltas = frames.slice(1).map((f, i) => f - frames[i]);
    (sum.deltas ??= []).push(...deltas);
    if (hold) (sum.gaps ??= []).push(...gaps);
    (sum.over ??= []).push(deltas.filter(d => d > 25).length);
  };
}
function told({ deltas, gaps, over, ...cost }) {
  deltas.sort((a, b) => a - b); gaps?.sort((a, b) => a - b);
  const q = (l, u) => l[Math.min(l.length - 1, Math.floor(l.length * u))], a = (...k) => ms(k.reduce((a, k) => a + cost[k], 0) / deltas.length * (k[0].endsWith('Count') ? 1 : 1000));
  return { frames: deltas.length, fps: ms(deltas.length * 1000 / deltas.reduce((a, b) => a + b)), 'ms median': ms(q(deltas, .5)), p95: ms(q(deltas, .95)), p99: ms(q(deltas, .99)), worst: ms(deltas.at(-1)), 'over 25 ms': over.join('+'),
    'work/frame': a('TaskDuration'), script: a('ScriptDuration'), 'style+layout': a('LayoutDuration', 'RecalcStyleDuration'), 'styles': a('RecalcStyleCount'), layouts: a('LayoutCount'), ...gaps && { 'ring behind px': ms(q(gaps, .5)), 'p95 px': ms(q(gaps, .95)) } };
}

try {
  if (before && pictures) console.log('main says of the short line: ' + (await pairs(main, 'before')).said);
  if (after && !timed) await (await import('./t878-checks.mjs')).checks({ pairs, open, mine, check, shoot, arrange, take, drop, words, windowOf, ringOf, pmRing, assert, ready });
  if (timed) {
    const builds = await Promise.all([stage(main), stage(mine)]), sums = {};
    for (const slow of [1, 4]) {
      for (let round = 0; round < 3; round++) for (const i of round % 2 ? [1, 0] : [0, 1]) await builds[i](slow, true, sums[`${['main', 'branch'][i]} /${slow}`] ??= {});
      await builds[1](slow, false, sums[`nothing in hand /${slow}`] = {});
    }
    const rows = Object.fromEntries(Object.entries(sums).map(([k, v]) => [k, told(v)]));
    console.log(Object.entries(rows).map(([k, v]) => k + '  ' + JSON.stringify(v)).join('\n'));
    fs.writeFileSync(`${out}/trace.json`, JSON.stringify(rows, null, 1));
  }
} finally { await browser.close(); for (const s of servers) s.kill(); }
console.log(failed ? `${failed} FAILED` : 'all ok');
process.exitCode = failed ? 1 : 0;
