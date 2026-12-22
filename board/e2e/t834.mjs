// T834: cards glide along their lanes on the Flow map by how long their stage usually takes, read from the page while
// its clock runs ten times as fast (a clock of this script's own, `__rate`). Run from board/ after pnpm build, on the PC
// (t834-pc.sh; `--only=strip-390,…` takes only those pictures). `--before` (FIXTURE_DIST: main's build) only takes the same pictures; `--check` takes none and runs the
// clock 60 times as fast. `--frames` measures only the phone's frames with 12 cards, alone on the machine. Pictures,
// each {before,after}, at 1440 and 390:
//   strip     Building to Landing CI every 10 s for a minute, ten minutes of the board's time
//   zoomed    PR checks up close, its card overdue
//   real      this project's own board, where T834_LIVE_B64 brings it (t834-pc.sh)
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { gunzipSync } from 'node:zlib';
import { board, look, pan, ringOf, show } from './flow-lib.mjs';

const out = process.env.HEAVY_OUT;
const before = process.argv.includes('--before'), check = process.argv.includes('--check'), timing = process.argv.includes('--frames');
const tag = before ? 'before' : 'after', RATE = check ? 60 : 10;
const only = process.argv.find(a => a.startsWith('--only='))?.slice(7).split(','), wanted = name => !only || only.includes(name);
const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(x => x && fs.existsSync(x));
const browser = await chromium.launch({ executablePath });
const servers = [], files = [];

/** A board with each card's clock: [stage, minutes there, who, holder, tier]. The estimates are this project's own. */
function sample(cards, round) {
  const s = board(cards.map(([stage, , who, held]) => [stage, who, held]));
  const ago = minutes => new Date(Date.parse(s.recordedAt) - minutes * 60000).toISOString();
  s.estimates = { building: 17.3, review: 15.7, checks: 5, landing: 3.2, tiers: { V: 18, H: 4.8, L: 6.2, S: 2.4 } };
  s.progress.facts = {};
  cards.forEach(([stage, minutes, , held, tier], i) => {
    const card = s.progress.started[i], at = ago(minutes), stages = s.progress.stages[card.id];
    card.at = stage === 'building' ? at : ago(minutes + 20);
    if (tier) card.tier = tier;
    if (stage === 'building') stages.step = 0;
    if (stage === 'review') s.progress.facts[card.id] = held === 'you' ? { item: { kind: 'look', at } } : { doneAt: at };
    if (stage === 'checks') s.progress.facts[card.id] = { suite: 'running', at };
    s.holders[card.id].at = at;
  });
  if (round) s.landingProgress = { kind: 'round', cards: round.cards, at: ago(round.minutes), about: round.about, step: 'whole suite', stepAt: ago(round.minutes), stepAbout: round.about };
  return s;
}
const usual = () => sample([
  ['building', 3, 'eng1', undefined, 'V'], ['building', 12, 'eng2', undefined, 'V'], ['building', 1, 'eng3', undefined, 'H'],
  ['review', 2, 'eng4', 'pm'], ['review', 8, 'eng5', 'you'], ['checks', 1, 'eng6'], ['landing', 1, 'eng7'], ['landing', 1, 'eng8'],
], { cards: ['T785'], minutes: .5, about: 480 });
const IDS = ['T779', 'T780', 'T781', 'T782', 'T783', 'T784', 'T785', 'T786'];

// the server's pulse, as often by the page's fast clock as it is by a real one: else the page takes its socket for dead
const PULSE = 3000 / RATE;
async function open(state, width, { reduced = false, pulse = PULSE, settle = 5000, height = width === 390 ? 844 : 900 } = {}) {
  const file = `${out}/t834-${tag}-${files.length}.json`;
  files.push(file);
  fs.writeFileSync(file, JSON.stringify(state));
  const server = spawn(process.execPath, ['e2e/fixture-server.mjs'], { stdio: ['pipe', 'pipe', 'inherit'], env: { ...process.env, T834_LIVE_B64: '', FIXTURE_STATE: file, FIXTURE_PULSE_MS: String(pulse) } });
  servers.push(server);
  const url = String((await once(server.stdout, 'data'))[0]).match(/http:\S+/)[0], phone = width === 390;
  const p = await browser.newPage({ viewport: { width, height }, isMobile: phone, hasTouch: phone, colorScheme: 'dark', reducedMotion: reduced ? 'reduce' : 'no-preference' });
  p.setDefaultTimeout(10000);
  p.on('pageerror', e => { console.error(e); process.exitCode = 1; });
  await p.addInitScript(() => {
    const Real = Date, now = Real.now.bind(Real);
    let from = now(), at = from, rate = 1;
    const clock = () => Math.round(at + (now() - from) * rate);
    window.Date = class extends Real { constructor(...a) { super(...(a.length ? a : [clock()])); } static now() { return clock(); } };
    window.__rate = r => { at = clock(); from = now(); rate = r; };
  });
  await p.route('**/api/flow*', r => r.fulfill({ json: { cards: {}, last: null } }));
  await p.goto(url + '/?mode=dark&tab=project', { waitUntil: 'networkidle' });
  await p.waitForSelector('#rm-startup', { state: 'detached' });
  if (!await p.locator('[data-flow-switch]').count()) await p.getByRole('radio', { name: 'Project' }).click();
  await show(p, 'Flow');
  await p.waitForSelector('.flow-map .stop');
  await p.waitForTimeout(settle); // the trains are in
  return { p, push: (id, stage) => fetch(url + '/__fixture/stage', { method: 'POST', body: JSON.stringify({ id, stage }) }) };
}

/** Reads each card's chip on the map in each frame: its middle in the map's own units, along its lane. */
const watch = (p, ids) => p.evaluate(ids => {
  const svg = document.querySelector('.flow-map > svg');
  window.__seen = [];
  window.__watch = true;
  const read = t => {
    const world = svg.querySelector('g').getScreenCTM().inverse(), cards = {};
    for (const id of ids) {
      const chip = svg.querySelector(`.lane-chip [data-chip="${id}"], .train [data-chip="${id}"]`);
      if (!chip) continue;
      const b = chip.querySelector('rect').getBoundingClientRect(), at = new DOMPoint(b.x + b.width / 2, b.y + b.height / 2).matrixTransform(world);
      cards[id] = { x: at.x, y: at.y, w: b.width * world.a, h: b.height * world.d, over: !!chip.parentElement.querySelector('[data-overdue]') };
    }
    window.__seen.push({ t, cards, caption: svg.querySelector('[data-station="4"] .caption').textContent });
    if (window.__watch) requestAnimationFrame(read);
  };
  requestAnimationFrame(read);
}, ids);
const stop = p => p.evaluate(() => { window.__watch = false; return window.__seen; });

/** Every chip only ever goes forward, a little at a time, and none is ever over another. */
function glides(what, seen, phone, { pushed = [], still = [] } = {}) {
  const ways = {};
  for (const id of Object.keys(seen[0].cards)) {
    const way = !phone && ['T785', 'T786'].includes(id) ? -1 : 1, at = seen.map(f => f.cards[id][phone ? 'y' : 'x'] * way);
    let back = 0, step = 0;
    for (let k = 1; k < at.length; k++) { back = Math.max(back, at[k - 1] - at[k]); step = Math.max(step, at[k] - at[k - 1]); }
    ways[id] = +(at.at(-1) - at[0]).toFixed(1);
    assert.ok(back < .2, `${what}: ${id} goes back ${back}`);
    if (!pushed.includes(id)) assert.ok(step < 4 * RATE / 10, `${what}: ${id} jumps ${step}`);
    if (still.includes(id)) assert.ok(ways[id] < .2, `${what}: ${id} waits at the start, but went ${ways[id]}`);
  }
  for (const f of seen) {
    const all = Object.entries(f.cards);
    all.forEach(([a, p], i) => all.slice(i + 1).forEach(([b, q]) => assert.ok(Math.abs(p.x - q.x) > (p.w + q.w) / 2 - .5 || Math.abs(p.y - q.y) > (p.h + q.h) / 2 - .5, `${what}: ${a} over ${b}`)));
  }
  console.log(tag, what, JSON.stringify({ frames: seen.length, forward: ways, captions: [...new Set(seen.map(f => f.caption))] }));
  return ways;
}

const pad = (p, phone) => p.evaluate(phone => {
  const b = [1, 2, 3, 4, 5].map(i => document.querySelector(`[data-station="${i}"] .ring`).getBoundingClientRect());
  const x = phone ? 0 : Math.max(0, Math.min(...b.map(r => r.left)) - 60), y = phone ? 0 : Math.max(0, Math.min(...b.map(r => r.top)) - 90);
  return { x, y, width: (phone ? innerWidth : Math.min(innerWidth, Math.max(...b.map(r => r.right)) + 60)) - x, height: (phone ? innerHeight : Math.min(innerHeight, Math.max(...b.map(r => r.bottom)) + 90)) - y };
}, phone);

/** The phone's station in the middle of the screen: the page is scrolled, or, with none to scroll (T831), the map is dragged. */
async function middle(p, station) {
  await p.locator(`[data-station="${station}"] .ring`).evaluate(e => e.scrollIntoView({ block: 'center', behavior: 'instant' }));
  const { height } = p.viewportSize(), [, y] = await ringOf(p, station);
  await pan(p, 0, height / 2 - y);
  const [, at] = await ringOf(p, station);
  assert.ok(Math.abs(at - height / 2) < 40, `station ${station} is at ${at}, not the middle`);
}

/** A minute, the board's clock at RATE: the strip and the still, and what every frame held. */
async function minute(width) {
  const phone = width === 390, { p, push } = await open(usual(), width, phone ? { height: 1200 } : {}); // Building to Ready on the one screen
  if (phone) {
    await middle(p, 3);
    await p.waitForTimeout(500);
  }
  const clip = await pad(p, phone), shots = [], every = check ? 1700 : 10000, t0 = Date.now();
  if (!before) await watch(p, IDS);
  await p.evaluate(r => window.__rate(r), RATE);
  for (let k = 0; k <= 6; k++) {
    await p.waitForTimeout(Math.max(0, t0 + k * every - Date.now()));
    if (!check) shots.push(await p.screenshot({ clip }));
    // the server says T779 finished three steps of four: further on than its time
    if (k === 2) await push('T779', { stage: 'building', who: 'eng1', step: 3, steps: 4 });
  }
  if (!before) {
    const seen = await stop(p), ways = glides(`minute-${width}`, seen, phone, { pushed: ['T779'], still: ['T786'] });
    for (const id of IDS.slice(0, -1)) assert.ok(ways[id] > 3, `minute-${width}: ${id} went only ${ways[id]}`);
    assert.match(seen[0].caption, /^Running · about [78] min left · 2 queued$/);
    assert.match(seen.at(-1).caption, /^Running · [123] min over · 2 queued$/);
    const over = IDS.filter(id => seen.at(-1).cards[id].over);
    assert.deepEqual(over, ['T781', 'T784'], `minute-${width}: overdue`);
    assert.ok(!seen[0].cards.T784.over);
  }
  await p.close();
  if (check) return;
  const columns = phone ? 7 : 2, sheet = await browser.newPage({ viewport: { width: Math.round(columns * (clip.width + 12) + 12), height: 400 } });
  await sheet.setContent(`<body style="margin:12px;background:#000;color:#fff;font:14px sans-serif"><div style="display:grid;grid-template-columns:repeat(${columns},${clip.width}px);gap:12px">${shots.map((s, k) =>
    `<div><div style="padding-bottom:4px">${k * 10} s (${(k * 10 * RATE / 60).toFixed(1)} min on the board)</div><img style="display:block;width:${clip.width}px" src="data:image/png;base64,${s.toString('base64')}"></div>`).join('')}</div>`);
  await sheet.waitForTimeout(200);
  await sheet.screenshot({ path: `${out}/strip-${width}-${tag}.png`, fullPage: true });
  await sheet.close();
}

/** PR checks up close, its card past one and a half times the usual. */
async function zoomed(width) {
  const state = sample([['building', 6, 'eng1', undefined, 'V'], ['review', 4, 'eng4', 'pm'], ['checks', 12, 'eng6'], ['checks', 2, 'eng5']]);
  const { p } = await open(state, width);
  await look(p, 3, 3);
  // on along its lane: the same way on both builds
  await pan(p, ...(width === 390 ? [0, -300] : [-300, 0]));
  if (!before) {
    const late = await p.locator('.lane-chip [data-overdue]').evaluateAll(l => l.map(e => ({ text: e.textContent, fill: getComputedStyle(e).fill })));
    const rest = await p.locator('.lane-chip .member > text:not([data-overdue])').first().evaluate(e => getComputedStyle(e).fill);
    assert.deepEqual(late.map(l => l.text), ['12m'], `zoomed-${width}`);
    assert.notEqual(late[0].fill, rest);
  }
  if (!check) await p.screenshot({ path: `${out}/zoomed-${width}-${tag}.png` });
  await p.close();
}

/** Between pushes only the cards' own chips and Landing CI's line change: the map isn't drawn again (no push in these 1.5 s). */
async function alone(width) {
  const { p } = await open(usual(), width, { pulse: 600000, settle: 3500 });
  await p.evaluate(() => {
    window.__changes = [];
    window.__on = new MutationObserver(l => l.forEach(m => {
      const e = m.target.closest ? m.target : m.target.parentElement;
      window.__changes.push(e?.closest('.train, .lane-chip') ? 'a chip' : e?.closest('.caption') ? 'the line' : `${m.type} ${m.attributeName ?? ''} in ${m.target.className?.baseVal ?? m.target.nodeName}`);
    }));
    window.__on.observe(document.querySelector('.flow-map > svg'), { subtree: true, attributes: true, childList: true, characterData: true });
  });
  await p.waitForTimeout(1500);
  const changed = await p.evaluate(() => { window.__on.disconnect(); return window.__changes; });
  assert.ok(changed.includes('a chip'), `alone-${width}: nothing glides`);
  assert.deepEqual([...new Set(changed)].filter(c => c !== 'a chip' && c !== 'the line'), [], `alone-${width}: the map drew again`);
  await p.close();
}

/** This project's own board as it was, at the clock's own speed. */
async function real(width) {
  const { p } = await open(JSON.parse(gunzipSync(Buffer.from(process.env.T834_LIVE_B64, 'base64'))), width);
  if (width === 390) await middle(p, 2);
  await p.waitForTimeout(500);
  await p.screenshot({ path: `${out}/real-${width}-${tag}.png` });
  await p.close();
}

/** A push and a gesture while cards glide: neither starts any over. */
async function kept(width) {
  const phone = width === 390, { p, push } = await open(usual(), width);
  await p.evaluate(r => window.__rate(r), RATE);
  await watch(p, IDS);
  await push('T780', { stage: 'building', who: 'eng2', step: 0, steps: 4 });
  await p.waitForTimeout(600);
  await look(p, 3, 1.8);
  await push('T780', { stage: 'building', who: 'eng2', step: 1, steps: 4 });
  await p.waitForTimeout(600);
  glides(`kept-${width}`, await stop(p), phone, { still: ['T786'] });
  await p.close();
}

/** Landing CI's longest line stays on the page and off everything near it. */
async function line(width) {
  const state = sample([['checks', 2, 'eng6'], ...['eng1', 'eng2', 'eng3'].map(e => ['landing', 1, e])], { cards: ['T780'], minutes: 1, about: 780 });
  const { p } = await open(state, width);
  if (width === 390) await middle(p, 4);
  const { text, box, near, wide } = await p.evaluate(() => {
    const caption = document.querySelector('[data-station="4"] .caption'), of = e => { const b = e.getBoundingClientRect(); return { l: b.left, r: b.right, t: b.top, b: b.bottom }; };
    const seen = e => { for (; e?.tagName !== 'svg'; e = e.parentElement) { const s = getComputedStyle(e); if (+s.opacity < .05 || s.visibility === 'hidden' || s.display === 'none') return false; } return true; };
    return { text: caption.textContent, box: of(caption), wide: innerWidth, near: [...document.querySelectorAll('.flow-map text, .flow-map .car, .flow-map .ring')].filter(e => e !== caption && !caption.contains(e) && seen(e)).map(e => ({ what: e.textContent || e.className.baseVal, ...of(e) })) };
  });
  assert.equal(text, 'Running · about 12 min left · 3 queued');
  assert.ok(box.l >= 0 && box.r <= wide - 4, `line-${width}: ${JSON.stringify(box)} of ${wide}`);
  const over = near.filter(n => n.l < box.r && n.r > box.l && n.t < box.b - 1 && n.b > box.t + 1);
  assert.deepEqual(over, [], `line-${width}: over the line`);
  console.log(tag, `line-${width}`, JSON.stringify({ text, right: Math.round(box.r), wide }));
  await p.close();
}

/** Reduce Motion: a chip is placed when the board hears from the server (a push, its pulse), and never slides between. */
async function reduced(width) {
  const { p, push } = await open(usual(), width, { reduced: true, pulse: 700 });
  // the page's socket is already open: its messages counted from inside the page
  await p.evaluate(() => { window.__heard = 0; const add = JSON.parse; JSON.parse = function (t, ...a) { const v = add.call(this, t, ...a); if (v?.type === 'pulse' || v?.type === 'state') window.__heard++; return v; }; });
  await p.evaluate(() => window.__rate(10));
  await watch(p, IDS);
  await p.waitForTimeout(1200);
  await push('T779', { stage: 'building', who: 'eng1', step: 1, steps: 4 });
  await p.waitForTimeout(1200);
  const seen = await stop(p);
  const heard = await p.evaluate(() => window.__heard);
  const counts = Object.fromEntries(IDS.map(id => [id, new Set(seen.map(f => `${f.cards[id].x.toFixed(2)},${f.cards[id].y.toFixed(2)}`)).size]));
  assert.ok(heard >= 2, 'the board heard nothing');
  for (const id of IDS) assert.ok(counts[id] <= heard + 1, `reduced-${width}: ${id} was in ${counts[id]} places on ${heard} messages`);
  assert.ok(counts.T784 > 1, `reduced-${width}: a push doesn't place it`);
  console.log(tag, `reduced-${width}`, JSON.stringify({ frames: seen.length, heard, places: counts }));
  await p.close();
}

/** The phone with 12 cards, its processor four times slower: the time between frames, at rest and while the map is dragged. */
async function frames() {
  const state = sample([...Array.from({ length: 6 }, (_, i) => ['building', 2 + i, 'eng' + (i + 1), undefined, 'V']),
    ['review', 2, 'eng7', 'pm'], ['review', 5, 'eng8', 'you'], ['checks', 1, 'eng9'], ['checks', 2, 'eng10'], ['landing', 1, 'eng11'], ['landing', 1, 'eng12']], { cards: ['T789'], minutes: .5, about: 300 });
  const { p } = await open(state, 390), cdp = await p.context().newCDPSession(p);
  await cdp.send('Performance.enable');
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  const busy = async () => (await cdp.send('Performance.getMetrics')).metrics.find(m => m.name === 'TaskDuration').value;
  const measure = async (what, during) => {
    await p.evaluate(() => { window.__t = []; window.__watch = true; const f = t => { window.__t.push(t); if (window.__watch) requestAnimationFrame(f); }; requestAnimationFrame(f); });
    const from = await busy(), start = Date.now();
    await during();
    const spent = await busy() - from, took = (Date.now() - start) / 1000;
    const t = await p.evaluate(() => { window.__watch = false; return window.__t; });
    const gaps = t.slice(1).map((x, i) => x - t[i]).sort((a, b) => a - b), at = q => +gaps[Math.floor(q * (gaps.length - 1))].toFixed(1);
    const got = { frames: gaps.length, median: at(.5), p95: at(.95), most: at(1), late: gaps.filter(g => g > 25).length, busy: +(100 * spent / took).toFixed(1) + '%' };
    console.log(tag, 'frames', what, JSON.stringify(got));
    return got;
  };
  const rest = await measure('at rest', () => p.waitForTimeout(5000));
  await look(p, 3, 1.8);
  await measure('at rest, zoomed', () => p.waitForTimeout(5000));
  let [x, y] = [375, 500];
  await p.mouse.move(x, y);
  await p.mouse.down();
  await measure('dragged, zoomed', async () => { for (let k = 0; k < 120; k++) { await p.mouse.move(x -= 3, y += k % 60 < 30 ? -8 : 8); await p.waitForTimeout(16); } });
  await p.mouse.up();
  if (!before) assert.ok(rest.p95 < 20 && rest.late <= 2, 'the glide costs frames');
  await p.close();
}

try {
  if (timing) await frames();
  else await Promise.all([1440, 390].flatMap(w => [...(wanted('strip-' + w) ? [minute(w)] : []), ...(wanted('zoomed-' + w) ? [zoomed(w)] : []),
    ...(process.env.T834_LIVE_B64 && !check && wanted('real-' + w) ? [real(w)] : []), ...(before || only ? [] : [alone(w), kept(w), line(w), reduced(w)])]));
  if (!before) console.log('T834 checks passed');
} finally {
  await browser.close();
  servers.forEach(s => s.kill());
  files.forEach(f => fs.rmSync(f, { force: true }));
}
