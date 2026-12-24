// T942: on the Flow map a card glides by time only and says its step, and past its stage's usual time the whole card is
// yellow, a stopped one red. A busy map with one card over time and one stopped, on the full map (far) and zoomed in (near), and
// one Building card in five frames a second apart, its member reporting a step after the second. Dark. Into $HEAVY_OUT,
// <frame>-{before,after}.png:
//   {far,near,step}-{1440,390}
// Usage: node e2e/t942.mjs <base's built dist> [picture…]   (from board/ on the PC; t942-pc.sh builds both). Every check runs;
// pictures named (near-390-after) are the only ones saved.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import { chromium } from 'playwright-core';
import { holderOf } from '../../core/board/holder.mjs';
import { board, look, pan, ringOf, show } from './flow-lib.mjs';

const out = process.env.HEAVY_OUT, only = process.argv.slice(3);
/** cards: [stage, minutes there, who, holder, step, steps]. */
function sample(cards, stopped) {
  const s = board(cards.map(([stage, , who, held]) => [stage, who, held])), ago = m => new Date(Date.parse(s.recordedAt) - m * 60000).toISOString();
  s.estimates = { building: 18, review: 16, checks: 5, landing: 4, tiers: {} };
  s.progress.facts = {};
  cards.forEach(([stage, minutes, who, held, step, steps], i) => {
    const t = s.progress.started[i], at = ago(minutes);
    t.at = stage === 'building' ? at : ago(minutes + 20);
    Object.assign(s.progress.stages[t.id], { step, steps });
    if (stage !== 'building') s.progress.facts[t.id] = { doneAt: at, at };
    if (!held) s.holders[t.id] = holderOf(t.id, { stage: s.progress.stages[t.id], fact: s.progress.facts[t.id], started: t.at, wait: who === stopped ? { kind: 'blocked', text: 'the PC is down', at: ago(4) } : null, held: [] });
  });
  if (stopped) s.waiting = { [stopped]: { kind: 'blocked', text: 'the PC is down', at: ago(4) } };
  s.watch.people = Object.fromEntries(Object.keys(s.progress.members).map(who => [who, { state: 'active', lastSeen: ago(1), alive: true }]));
  return s;
}
// T780 is over its 18 minutes, T781 stopped, the rest are on time
const busy = sample([['building', 4, 'eng1', undefined, 1, 5], ['building', 23, 'eng2', undefined, 3, 5], ['building', 9, 'eng3', undefined, 2, 4],
  ['building', 13, 'eng4', undefined, 2], ['review', 5, 'eng5', 'pm'], ['review', 9, 'eng6', 'pm'], ['checks', 2, 'eng7'], ['landing', 1, 'eng8']], 'eng3');
const one = sample([['building', 3, 'eng1', undefined, 1, 5], ['building', 8, 'eng2', undefined, 2, 5]]);

const dir = fs.mkdtempSync((process.env.TMPDIR ?? '/tmp') + '/t942-'), servers = [];
const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(x => x && fs.existsSync(x));
const browser = await chromium.launch({ executablePath });
async function open(name, state, phase, width, still) {
  const file = `${dir}/${name}-${phase}-${width}.json`, phone = width === 390;
  fs.writeFileSync(file, JSON.stringify(state));
  const server = spawn(process.execPath, ['e2e/fixture-server.mjs'], { env: { ...process.env, FIXTURE_STATE: file, ...(still && { FIXTURE_NOW: state.recordedAt }), ...(phase === 'before' && { FIXTURE_DIST: process.argv[2] }) } });
  servers.push(server);
  server.stderr.pipe(process.stderr);
  const url = String((await once(server.stdout, 'data'))[0]).match(/http:\S+/)[0];
  const p = await browser.newPage({ viewport: { width, height: phone ? 844 : 900 }, isMobile: phone, hasTouch: phone, colorScheme: 'dark' });
  p.setDefaultTimeout(10000);
  p.on('pageerror', e => { console.error(e); process.exitCode = 1; });
  if (still) await p.clock.setFixedTime(new Date(state.recordedAt));
  await p.route('**/api/flow*', r => r.fulfill({ json: { cards: {}, last: null } }));
  await p.goto(url + '/?mode=dark&tab=project', { waitUntil: 'networkidle' });
  await p.waitForSelector('#rm-startup', { state: 'detached' });
  await show(p, 'Flow');
  await p.waitForSelector('.flow-map .stop');
  await p.waitForTimeout(3500); // the trains are in
  return { p, push: (id, stage) => fetch(url + '/__fixture/stage', { method: 'POST', body: JSON.stringify({ id, stage }) }) };
}
const wanted = name => !only.length || only.includes(name);
const hex = c => '#' + c.match(/\d+/g).slice(0, 3).map(n => (+n).toString(16).padStart(2, '0')).join('');

/** What each card on a line is painted, and any words over its chip that touch something else. */
const drawn = p => p.evaluate(() => {
  const map = document.querySelector('.flow-map > svg'), box = e => { const b = e.getBoundingClientRect(); return { l: b.left, r: b.right, t: b.top, b: b.bottom }; };
  const seen = e => { for (; e !== map; e = e.parentElement) { const s = getComputedStyle(e); if (+s.opacity < .05 || s.visibility === 'hidden' || s.display === 'none') return false; } return true; };
  const cards = {}, all = [...map.querySelectorAll('.train, .lane-chip')];
  for (const g of all) {
    const chip = g.querySelector('[data-chip]'), rect = chip.querySelector('rect'), who = chip.querySelector('.who text'), css = e => getComputedStyle(e);
    const c = cards[chip.dataset.chip] = { car: css(g.querySelector('.car')).fill, carSeen: seen(g.querySelector('.car')), chip: css(rect).fill, edge: css(rect).stroke, chipSeen: seen(rect), id: css(chip.querySelector('text')).fill, says: who?.textContent, hits: [] };
    if (!who || !seen(who)) continue;
    const w = box(who), over = b => b.l < w.r - .5 && b.r > w.l + .5 && b.t < w.b - .5 && b.b > w.t + .5;
    for (const e of map.querySelectorAll('text, .ticket > rect, .ring, circle')) if (e !== who && seen(e) && e.getBoundingClientRect().width && over(box(e))) c.hits.push(e.textContent || e.className.baseVal || e.nodeName);
    for (const l of map.querySelectorAll('path')) {
      const s = css(l);
      if (l.closest('.ticket') || !seen(l) || s.stroke === 'none' || !parseFloat(s.strokeWidth)) continue;
      const m = l.getScreenCTM(), long = l.getTotalLength();
      for (let x = 0; x <= long; x += 1) { const q = l.getPointAtLength(x).matrixTransform(m); if (over({ l: q.x, r: q.x, t: q.y, b: q.y })) { c.hits.push('a line'); break; } }
    }
  }
  return cards;
});

async function map(phase, width) {
  const { p } = await open('busy', busy, phase, width, true), phone = width === 390;
  for (const zoom of ['far', 'near']) {
    if (zoom === 'near') {
      await look(p, 1, phone ? 2 : 2.5);
      const [x, y] = await ringOf(p, 1);
      await pan(p, ...(phone ? [0, 150 - y] : [170 - x, 0])); // on along the lanes
      await p.waitForTimeout(700);
    }
    const name = `${zoom}-${width}-${phase}`, cards = await drawn(p);
    if (wanted(name)) await p.screenshot({ path: `${out}/${name}.png` });
    console.log(name, JSON.stringify(Object.fromEntries(Object.entries(cards).map(([id, c]) => [id, [c.carSeen && 'car ' + hex(c.car), c.chipSeen && 'chip ' + c.chip + ' edge ' + hex(c.edge), c.says, ...c.hits].filter(Boolean).join(', ')]))));
    if (phase === 'before') continue;
    const { T779, T780, T781, T782 } = cards, paint = c => zoom === 'far' ? c.car : c.edge;
    assert.equal(hex(paint(T780)), '#f2af48', `${name}: the card over time isn't yellow`);
    if (zoom === 'near') { assert.equal(T780.chip, T780.edge, `${name}: its chip isn't filled`); assert.notEqual(T781.chip, T781.edge); }
    assert.equal(new Set([T779, T780, T781].map(paint)).size, 3, `${name}: on time, over and stopped look alike`);
    for (const id of ['T782', 'T783', 'T784', 'T785', 'T786']) assert.equal(paint(cards[id]), paint(T779), `${name}: ${id} isn't as T779`);
    assert.deepEqual([T779, T780, T781, T782].map(c => c.says), ['eng1 · step 1 of 5', 'eng2 · step 3 of 5', 'eng3 · step 2 of 4', 'eng4'], name);
    if (zoom === 'near') for (const [id, c] of Object.entries(cards)) assert.deepEqual(c.hits, [], `${name}: ${id}'s words are over something`);
  }
  await p.close();
}

/** Five frames, a second apart; T779's fourth step is reported just after the second. */
async function step(phase, width) {
  const { p, push } = await open('one', one, phase, width), phone = width === 390, name = `step-${width}-${phase}`;
  await look(p, 1, 2);
  const [x, y] = await ringOf(p, 1);
  await pan(p, ...(phone ? [0, 150 - y] : [170 - x, 0]));
  await p.waitForTimeout(700);
  await p.evaluate(() => {
    window.__at = [];
    const world = document.querySelector('.flow-map > svg > g'), f = () => {
      const c = document.querySelector('[data-chip="T779"]'), b = c.querySelector('rect').getBoundingClientRect(), q = new DOMPoint(b.x + b.width / 2, b.y + b.height / 2).matrixTransform(world.getScreenCTM().inverse());
      window.__at.push([q.x, q.y, c.querySelector('.who text')?.textContent]);
      requestAnimationFrame(f);
    };
    f();
  });
  const c = await p.locator('[data-chip="T779"] > rect').first().boundingBox(), clip = phone ? { x: 0, y: 90, width: 390, height: 640 } : { x: 60, y: c.y - 120, width: 1100, height: 300 };
  const shots = [], t0 = Date.now();
  for (let k = 0; k < 5; k++) {
    await p.waitForTimeout(Math.max(0, t0 + k * 1000 - Date.now()));
    shots.push(await p.screenshot({ clip }));
    if (k === 1) await push('T779', { stage: 'building', who: 'eng1', step: 4, steps: 5 });
  }
  const seen = await p.evaluate(() => window.__at), i = phone ? 1 : 0, went = seen.at(-1)[i] - seen[0][i];
  const most = Math.max(...seen.slice(1).map((s, k) => Math.abs(s[i] - seen[k][i])));
  console.log(name, JSON.stringify({ frames: seen.length, went: +went.toFixed(2), most: +most.toFixed(2), says: [...new Set(seen.map(s => s[2]))] }));
  if (phase === 'after') {
    assert.ok(went > 0 && went < 1 && most < .3, `${name}: went ${went}, ${most} in a frame`);
    assert.deepEqual([...new Set(seen.map(s => s[2]))], ['eng1 · step 1 of 5', 'eng1 · step 4 of 5'], name);
  }
  await p.close();
  if (!wanted(name)) return;
  const at = phone ? c.y + c.height / 2 - clip.y : c.x + c.width / 2 - clip.x, columns = phone ? 5 : 1;
  const sheet = await browser.newPage({ viewport: { width: columns * (clip.width + 12) + 12, height: 400 } });
  await sheet.setContent(`<body style="margin:12px;background:#000;color:#fff;font:14px sans-serif"><div style="display:grid;grid-template-columns:repeat(${columns},${clip.width}px);gap:12px">${shots.map((s, k) =>
    `<div><div style="padding-bottom:4px">${k} s${k === 2 ? ' · step 4 of 5 just reported' : ''}</div><div style="position:relative"><img style="display:block;width:${clip.width}px" src="data:image/png;base64,${s.toString('base64')}"><i style="position:absolute;${phone ? `left:0;right:0;top:${at}px;border-top` : `top:0;bottom:0;left:${at}px;border-left`}:1px dashed #fff8"></i></div></div>`).join('')}</div>`);
  await sheet.waitForTimeout(200);
  await sheet.screenshot({ path: `${out}/${name}.png`, fullPage: true });
  await sheet.close();
}

try {
  const done = await Promise.allSettled(['before', 'after'].flatMap(phase => [1440, 390].flatMap(w => [map(phase, w), step(phase, w)])));
  const bad = done.filter(d => d.status === 'rejected');
  bad.forEach(d => console.error(d.reason));
  if (bad.length) process.exitCode = 1;
  else console.log('T942 checks passed');
} finally {
  await browser.close();
  servers.forEach(s => s.kill());
  fs.rmSync(dir, { recursive: true, force: true });
}
