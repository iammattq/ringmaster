// T847: on the Flow map a card held on another is red with a thin dashed line to it, at every zoom and as the cards move.
// Run from board/ after pnpm build, on the PC (t847-pc.sh). `--before` (FIXTURE_DIST: the base's build) only takes the
// before frames, with the same board, clock, sizes, themes and steps; `--frames=` takes only the ones it names
// (map-dark-1440), or none. Frames, each -{before,after}:
//   map-{dark,light}-{1440,390}    the full map
//   queued-{dark,light}-1440       zoomed in on Queued
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { board, centre, key, look, openCard, show } from './flow-lib.mjs';

const out = process.env.HEAVY_OUT;
const before = process.argv.includes('--before'), only = process.argv.find(a => a.startsWith('--frames='))?.slice(9).split(',');
const tag = before ? 'before' : 'after';

// T817 and T818 in Building, T831 in Review, T834 in PR checks. Queued: a card held for the freeze, the chain
// T820 → T819 → T817, one held on two cards, one held on a card that has landed, one ready.
const names = { T779: 'T817', T780: 'T818', T781: 'T831', T782: 'T834' };
const s = JSON.parse(JSON.stringify(board([['building', 'eng1'], ['building', 'eng2'], ['review', 'eng3', 'pm'], ['checks', 'eng4']])).replace(/T779|T780|T781|T782/g, id => names[id]));
const ago = minutes => new Date(Date.parse(s.recordedAt) - minutes * 60000).toISOString();
const queued = (id, text, reason, after) => ({ id, text, at: ago(30), ...(reason && { hold: { reason, at: ago(20), ...(after && { after }) } }) });
s.next = [
  queued('T765', 'Sample card held for the freeze', 'waits for the freeze to end'),
  queued('T819', 'Sample intake routes', 'needs the intake from T817', ['T817']),
  queued('T820', 'Sample intake page', 'needs the routes from T819', ['T819']),
  queued('T846', 'Sample station layout', 'builds on both canvases', ['T831', 'T834']),
  queued('T850', 'Sample card whose blocker landed', 'needs the merged fix', ['T700']),
  queued('T851', 'Sample card ready to start'),
];
const ORDER = ['T819', 'T820', 'T846', 'T850', 'T765', 'T851']; // Queued's chips: held on a card first
const LINES = ['T819 T817', 'T820 T819', 'T846 T831', 'T846 T834'], RED = ['T819', 'T820', 'T846', 'T850'];

const file = `${out}/t847-${tag}.json`;
fs.writeFileSync(file, JSON.stringify(s));
const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(x => x && fs.existsSync(x));
const browser = await chromium.launch({ executablePath });

/** As painted: each line's ends against the chips it joins (px), the chips' and the ring's colours, the line's own look, and
 *  where a line shows on a station's name or caption. `arc`: between two queued cards, from edge to edge; how high it rises. */
const drawn = p => p.evaluate(() => {
  const map = document.querySelector('.flow-map > svg'), paint = (e, of) => getComputedStyle(e)[of];
  const middle = e => { const b = e.getBoundingClientRect(); return [(b.left + b.right) / 2, (b.top + b.bottom) / 2]; };
  const items = +map.style.getPropertyValue('--items');
  const spot = id => {
    const chip = map.querySelector(`[data-moving="${id}"] rect`) ?? map.querySelector(`[data-chip="${id}"] > rect`);
    return middle(chip.closest('.chips') && !items ? map.querySelector('[data-station="0"] .ring') : chip);
  };
  const lines = [...map.querySelectorAll('[data-waits]')].map(path => {
    const [from, to] = path.dataset.waits.split(' '), edged = items && map.querySelector(`[data-station="0"] [data-chip="${from}"] > rect`), m = path.getScreenCTM(), size = path.getTotalLength();
    const own = { key: path.dataset.waits, stroke: paint(path, 'stroke'), width: paint(path, 'strokeWidth'), dash: paint(path, 'strokeDasharray'),
      fixed: paint(path, 'vectorEffect'), events: paint(path, 'pointerEvents'), seen: +paint(path, 'opacity') };
    const queued = [from, to].map(id => map.querySelector(`[data-station="0"] [data-chip="${id}"] > rect`));
    if (queued.every(Boolean)) {
      if (!size) return { ...own, arc: true, off: 0, size: 0, rise: 0 };
      const boxes = queued.map(e => e.getBoundingClientRect()), ends = [0, size].map(at => path.getPointAtLength(at).matrixTransform(m));
      return { ...own, arc: true, size: size * m.a, rise: (boxes[0].top - path.getBoundingClientRect().top) / m.a,
        off: Math.max(...ends.map((q, i) => Math.hypot(q.x - (boxes[i].left + boxes[i].right) / 2, q.y - boxes[i].top))) };
    }
    // drawn from the card waited on; zoomed in, its second piece is from the held card's own chip
    const second = path.getAttribute('d').split('M')[2]?.trim().split(/[ ,]/).map(Number);
    const off = [[second ? new DOMPoint(...second.slice(0, 2)) : path.getPointAtLength(size), from], [path.getPointAtLength(0), to]].map(([at, id]) => { const q = at.matrixTransform(m); let [x, y] = spot(id);
      if (edged && id === from) { const b = edged.getBoundingClientRect(); y = q.y < y ? b.top : b.bottom; } // it leaves its chip's own edge
      return Math.hypot(q.x - x, q.y - y); });
    return { ...own, off: Math.max(...off), size: size * m.a };
  });
  // every point of a line that lies on a name or caption you see must be in the mask's gaps
  const gaps = map.querySelector('[data-gaps]'), crossed = new Set(), shows = [];
  const cut = {}; // how much of each line is lost to a gap
  const labels = [...map.querySelectorAll('.station-label > text, .compact')].filter(e => +paint(e.closest('.station-label') ?? e, 'opacity') > 0 && e.textContent);
  for (const path of map.querySelectorAll('[data-waits]')) {
    const m = path.getScreenCTM(), size = path.getTotalLength();
    for (let at = 0; size && at <= size; at += 1.5 / m.a) {
      const q = path.getPointAtLength(at), { x, y } = q.matrixTransform(m);
      for (const e of labels) {
        const b = e.getBoundingClientRect();
        if (x < b.left || x > b.right || y < b.top || y > b.bottom) continue;
        crossed.add(e.textContent);
        cut[path.dataset.waits] = (cut[path.dataset.waits] ?? 0) + 1.5;
        if (!gaps.isPointInFill(q)) shows.push(path.dataset.waits + ' on ' + e.textContent);
      }
    }
  }
  // zoomed in, a line enters no chip of Queued's, its own too: one behind another chip looks like that chip's
  const behind = new Set();
  if (items) for (const path of map.querySelectorAll('[data-waits]')) {
    const m = path.getScreenCTM(), size = path.getTotalLength();
    for (let at = 0; size && at <= size; at += 1 / m.a) {
      const { x, y } = path.getPointAtLength(at).matrixTransform(m);
      for (const e of map.querySelectorAll('[data-station="0"] .chips [data-chip]')) {
        const b = e.querySelector('rect').getBoundingClientRect();
        if (x > b.left + 1 && x < b.right - 1 && y > b.top + 1 && y < b.bottom - 1) behind.add(path.dataset.waits + ' behind ' + e.dataset.chip);
      }
    }
  }
  // it keeps by the subway line, and behind no card of the lanes but its own
  const lanes = [...map.querySelectorAll('.rail, .lane, .train > path')].flatMap(e => { const n = e.getTotalLength?.() ?? 0; return Array.from({ length: Math.ceil(n / 4) }, (_, i) => { const q = e.getPointAtLength(i * 4); return [q.x, q.y]; }); });
  const cars = [...map.querySelectorAll('.lanes .car, .lane-chip .car, .train .car')].filter(e => e.getBoundingClientRect().width).map(e => [e.parentElement.querySelector('[data-chip]')?.dataset.chip, e.getBoundingClientRect()]);
  const stray = {}, under = new Set();
  for (const path of map.querySelectorAll('[data-waits]')) {
    const m = path.getScreenCTM(), size = path.getTotalLength(), [, to] = path.dataset.waits.split(' ');
    if (map.querySelector(`[data-station="0"] [data-chip="${to}"]`)) continue;
    let far = 0;
    for (let at = 0; at <= size; at += 3) {
      const q = path.getPointAtLength(at), { x, y } = q.matrixTransform(m);
      if (!items) far = Math.max(far, Math.min(...lanes.map(([lx, ly]) => Math.hypot(q.x - lx, q.y - ly))));
      for (const [id, b] of cars) if (id !== to && x > b.left && x < b.right && y > b.top && y < b.bottom) under.add(path.dataset.waits + ' behind ' + id);
    }
    stray[path.dataset.waits] = Math.round(far);
  }
  // the mask covers the whole map: one that starts elsewhere cuts lines off at the map's far side
  const whole = gaps.closest('mask'), covers = [whole.x, whole.y, whole.width, whole.height].map(v => v.baseVal.value).join(' ') === map.getAttribute('viewBox');
  const order = [...map.querySelectorAll('[data-station="0"] .chips [data-chip]')].map(e => e.dataset.chip);
  const chips = [...map.querySelectorAll('.ticket[data-chip]')].map(e => ({ id: e.dataset.chip, stroke: paint(e.querySelector('rect'), 'stroke'), label: e.getAttribute('aria-label') }));
  const first = map.querySelector('.flow-waits'), over = [...map.querySelectorAll('.station-label, .ring, .car')].filter(e => first.compareDocumentPosition(e) & Node.DOCUMENT_POSITION_PRECEDING).length;
  return { items, covers, stray, under: [...under], cars: cars.length, behind: [...behind], lines, chips, order, crossed: [...crossed], cut, shows: [...new Set(shows)], masked: paint(gaps.closest('.flow-waits').querySelector(':scope > g'), 'mask'), over, stop: paint(first, 'color'), ring: paint(map.querySelector('[data-station="0"] .ring'), 'stroke'), caption: map.querySelector('[data-station="0"] .caption').textContent };
});

/** T846: Review below Building and PR checks far right, so the line from Queued runs through Building's lanes. */
const PLACES = JSON.stringify([[104,312],[320,152],[264,664],[1464,696],[1464,344],[1000,488],[620,376],[360,488],[104,488]]);
async function run(width, mode, places) {
  const phone = width === 390, where = `${width} ${mode}${places ? ' arranged' : ''}`;
  // its own server: the check moves a card
  const server = spawn(process.execPath, ['e2e/fixture-server.mjs'], { stdio: ['pipe', 'pipe', 'inherit'], env: { ...process.env, FIXTURE_STATE: file, FIXTURE_NOW: s.recordedAt } });
  try {
    const url = String((await once(server.stdout, 'data'))[0]).match(/http:\S+/)[0];
    const p = await browser.newPage({ viewport: { width, height: phone ? 844 : 900 }, isMobile: phone, hasTouch: phone, colorScheme: mode });
    p.setDefaultTimeout(10000);
    p.on('pageerror', e => { console.error(e); process.exitCode = 1; });
    await p.clock.setFixedTime(new Date(s.recordedAt));
    if (places) await p.addInitScript(places => localStorage.setItem('rm-flow-stations', places), places);
    await p.route('**/api/flow*', r => r.fulfill({ json: { cards: {}, last: null } }));
    await p.goto(url + '/?mode=' + mode + '&tab=project', { waitUntil: 'networkidle' });
    await p.waitForSelector('#rm-startup', { state: 'detached' });
    if (!await p.locator('[data-flow-switch]').count()) await p.getByRole('radio', { name: 'Project' }).click();
    await show(p, 'Flow');
    await p.waitForSelector('.flow-map .stop');
    await p.waitForTimeout(4000);
    if (places) {
      const d = await drawn(p), review = await p.locator('[data-station="2"] .ring').evaluate(e => +e.getAttribute('y') + +e.getAttribute('height') / 2);
      assert.equal(review, 664, `${where}: Review is at ${review}`);
      assert.deepEqual(Object.keys(d.stray), LINES.filter(l => l !== 'T820 T819'), `${where}: the lines`);
      for (const [line, far] of Object.entries(d.stray)) assert.ok(far <= 24, `${where}: ${line} is ${far} units off the subway line`);
      for (const l of d.lines) if (!l.arc) assert.ok(l.off < 2 && l.size > 20, `${where}: ${l.key} ends ${l.off.toFixed(1)} px from its card`);
      console.log(where, d.lines.map(l => `${l.key} ${Math.round(l.size)}px`).join(', '), '· off the line', JSON.stringify(d.stray));
      return await p.close();
    }
    const shot = frame => { const name = `${frame}-${mode}-${width}`; return (!only || only.includes(name)) && p.screenshot({ path: `${out}/${name}-${tag}.png` }); };

    const check = async (zoom, gone) => {
      const d = await drawn(p);
      assert.deepEqual(d.lines.map(l => l.key), LINES.filter(l => !l.startsWith(gone + ' ')), `${where} ${zoom}: the lines`);
      assert.deepEqual(d.order, ORDER.filter(id => id !== gone), `${where} ${zoom}: Queued's chips`);
      assert.match(d.masked, /url/);
      assert.ok(d.covers, `${where} ${zoom}: the mask leaves a part of the map out`);
      assert.deepEqual(d.shows, [], `${where} ${zoom}: a line shows on a name`);
      assert.ok(d.cars >= 4, `${where} ${zoom}: ${d.cars} cards on the lanes`);
      assert.deepEqual(d.under, [], `${where} ${zoom}: a line runs behind a card it doesn't wait on`);
      for (const [line, far] of Object.entries(d.stray)) assert.ok(far <= (phone ? 32 : 24), `${where} ${zoom}: ${line} is ${far} units off the subway line`);
      assert.deepEqual(d.behind, [], `${where} ${zoom}: a line runs behind a chip`);
      for (const l of d.lines) {
        assert.equal(!!l.arc, !gone && l.key === 'T820 T819', `${where} ${zoom}: ${l.key}`);
        if (!l.arc) assert.ok(l.seen === 1 && l.size > 20, `${where} ${zoom}: ${l.key} doesn't show`);
        else {
          assert.equal(l.size > 0, d.items > 0, `${where} ${zoom}: the arc`);
          if (d.items) assert.ok(l.seen === 1 && l.rise > 3 && l.rise < 8, `${where} ${zoom}: the arc rises ${l.rise}`);
        }
        assert.ok(l.off < 2, `${where} ${zoom}: ${l.key} ends ${l.off.toFixed(1)} px from its card`);
        assert.deepEqual([l.stroke, l.width, l.fixed, l.events], [d.stop, '1.5px', 'non-scaling-stroke', 'none'], `${where} ${zoom}: ${l.key}`);
        assert.notEqual(l.dash, 'none');
      }
      assert.equal(d.over, 0, `${where} ${zoom}: a line is over a car, a ring or a name`);
      assert.deepEqual(d.chips.filter(c => c.stroke === d.stop).map(c => c.id).sort(), RED.filter(id => id !== gone), `${where} ${zoom}: the red chips`);
      for (const c of d.chips) assert.equal(/Waits for/.test(c.label), c.id !== gone && RED.includes(c.id), `${where}: ${c.label}`);
      assert.notEqual(d.ring, d.stop, `${where}: Queued is red`);
      console.log(where, zoom, d.caption, d.lines.map(l => `${l.key} ${Math.round(l.size)}px`).join(', '), '· off the line', JSON.stringify(d.stray), '· cut at', d.crossed.join(', ') || 'no name', JSON.stringify(d.cut));
    };

    if (!before) await check('full');
    await shot('map');
    await look(p, 0, 2.9);
    await p.waitForTimeout(500);
    if (!before) await check('zoomed');
    if (!phone) await shot('queued');

    if (!before) {
      const chip = p.locator('.flow-map [data-chip="T819"] > rect'), peek = p.locator('[role="tooltip"][data-flow-peek="T819"]');
      await centre(p, chip);
      await p.waitForTimeout(700);
      await chip.hover();
      await peek.locator('.card').waitFor();
      assert.equal(await peek.locator('.flow-reason').textContent(), 'Waits for T817', `${where}: its preview`);
      // opened, it says the same, over the hold's own reason
      await openCard(p, chip, phone);
      const opened = p.locator('[role="dialog"] [data-waits-for]');
      await opened.waitFor();
      assert.equal(await opened.textContent(), 'Waits for T817', `${where}: the opened card`);
      assert.match(await p.locator('[role="dialog"] [data-hold]').textContent(), /needs the intake from T817/);
      await p.keyboard.press('Escape');
      await opened.waitFor({ state: 'detached' });
      await p.mouse.move(5, 5);
      // T817 goes on to Review: its line stays with it at each frame of the way
      await key(p, 'Home');
      await p.waitForTimeout(800);
      const far = p.evaluate(() => new Promise(done => {
        const map = document.querySelector('.flow-map > svg'), start = performance.now(), offs = [];
        requestAnimationFrame(function step() {
          const chip = map.querySelector('[data-moving="T817"] rect'), path = map.querySelector('[data-waits="T819 T817"]');
          if (chip) {
            const b = chip.getBoundingClientRect(), q = path.getPointAtLength(0).matrixTransform(path.getScreenCTM());
            offs.push(Math.hypot(q.x - (b.left + b.right) / 2, q.y - (b.top + b.bottom) / 2));
          }
          if (performance.now() - start < 4500) requestAnimationFrame(step); else done(offs);
        });
      }));
      await fetch(url + '/__fixture/stage', { method: 'POST', body: JSON.stringify({ id: 'T817', stage: { stage: 'review', who: 'eng1' } }) });
      const offs = (await far).slice(8); // the first tenth of a second is the line's own wait
      assert.ok(offs.length > 20, `${where}: T817 wasn't seen moving (${offs.length} frames)`);
      assert.ok(Math.max(...offs) < 12, `${where}: the line was ${Math.max(...offs).toFixed(1)} px behind its card`);
      await p.waitForTimeout(500);
      await check('after T817 moved');
      // T819 starts: T820's arc becomes a line to Building, on the full map too, and T819 waits on nothing
      await fetch(url + '/__fixture/stage', { method: 'POST', body: JSON.stringify({ id: 'T819', start: true, stage: { stage: 'building', who: 'eng5' } }) });
      await p.locator('.flow-map .train [data-chip="T819"]').waitFor({ state: 'attached' });
      await p.waitForTimeout(6000);
      await check('after T819 started', 'T819');
      console.log(where, `the line kept within ${Math.max(...offs).toFixed(1)} px of T817 on its way, ${offs.length} frames`);
    }
    await p.close();
  } finally {
    server.kill();
  }
}

try {
  // each to its end, so one that fails hides none of the others
  const runs = await Promise.allSettled([...[1440, 390].flatMap(width => ['dark', 'light'].map(mode => run(width, mode))), ...before ? [] : [run(1440, 'dark', PLACES)]]);
  for (const { reason } of runs.filter(r => r.status === 'rejected')) { console.error(reason); process.exitCode = 1; }
  console.log(`t847 ${tag}: ${runs.filter(r => r.status === 'fulfilled').length} of ${runs.length} passed, ${Math.round(performance.now() / 1000)} s`);
} finally {
  await browser.close();
}
