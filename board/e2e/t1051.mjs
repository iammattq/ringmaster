// T1051: the Flow map's Queued is a fan of cards with four things each, a press opens a card's own window, and a press on
// the map's empty canvas closes any station's details. Run from board/ on the PC (t1051-pc.sh, which builds main's board and
// this one). The queue is made up: a card of every kind.
//   (nothing)   every check, no pictures       --shots   the pictures (with --before: main's, from FIXTURE_DIST)
//   --clips     the clip on a phone            --only=a,b   the checks or pictures whose name starts so
// Pictures, <frame>-<width>-<mode>-{before,after}.png in HEAVY_OUT:
//   queue    Queued's details, closed cards    card     one card opened from them
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { queueCards } from '../../core/board/pool-why.mjs';

const flag = f => process.argv.includes(f), before = flag('--before'), side = before ? 'before' : 'after';
const only = process.argv.find(a => a.startsWith('--only='))?.slice(7).split(','), picked = n => !only || only.some(o => n.startsWith(o));
const tmp = fs.mkdtempSync((process.env.TMPDIR ?? '/tmp') + '/t1051-'), out = process.env.HEAVY_OUT ?? tmp;
const pause = ms => new Promise(r => setTimeout(r, ms));

const state = JSON.parse(fs.readFileSync('e2e/fixture/ideas-chat.json', 'utf8'));
state.project.name = state.projects[0].name = 'sample-app';
const at = m => new Date(Date.parse(state.recordedAt) - m * 60_000).toISOString();
const held = (reason, rest = {}) => ({ reason, at: at(60), ...rest });
const LONG = 'renderer/' + 'bridgesAndWiresAndMirrors'.repeat(8);
/** id, minutes queued, its words, its hold, its brief's title. */
const QUEUE = [
  ['T9961', 2900, 'Search: parked ideas', held('T9958 is still moving the search box, and this one would have to be done twice if it went first. Starts the moment that is in.', { after: ['T9958'] }), 'Search finds parked ideas by the words inside them'],
  ['T9962', 1500, 'Dates', undefined, 'Dates read in your own time zone everywhere, also in the weekly mail and on the printed page'],
  ['T9963', 1300, 'Dusk lamp', undefined, 'A lamp that dims at dusk'],
  ['T9964', 1100, 'Tabs in settings', held('Both of the cards before it change the settings page.', { after: ['T9958', 'T9959'] }), 'The settings page in tabs'],
  ['T9965', 800, 'Smaller saves', held('Goes in once v0.79.0 is out, as the save format changes there.'), 'Saved maps take half the space'],
  ['T9966', 400, 'A colour for the grid', held('Your pick between the two: D-T9966'), 'The grid’s own colour'],
  ['T9967', 180, 'Undo should go back ten moves, and say which one it is about to undo, so nobody has to guess what the next press does.\nAlso on a phone, where there is no room for the list.', undefined, undefined],
  ['T9968', 45, LONG, undefined, undefined],
  ['T9969', 9, 'A quieter click', held('after T9958, two harness cards being built', { auto: { after: 'T9958', why: 'H' } }), 'A quieter click for a switch'],
];
state.next = QUEUE.map(([id, m, text, hold]) => ({ id, text, at: at(m), category: 'feature', ...(hold && { hold }) }));
state.taken = ['T9958', 'T9959'].map(id => ({ id, text: id === 'T9958' ? 'The search box moves' : 'Settings open faster', at: at(3000) }));
state.queue.decide = [{ id: 'D-T9966', title: 'Which colour for the grid?', q: 'Warm or cool.', rec: 'Warm', options: ['Warm', 'Cool'], asked: at(60) }];
state.progress = { ...state.progress, started: state.taken, members: { eng1: ['T9958'], eng2: ['T9959'] }, stages: { T9958: { stage: 'building', who: 'eng1' }, T9959: { stage: 'review', who: 'eng2' } } };
state.queueCards = queueCards(state.next, state.queue.decide, { taken: state.taken, stages: state.progress.stages }, Object.fromEntries(QUEUE.flatMap(([id, , , , title]) => (title ? [[id, title]] : []))));
const STATUS = { T9961: 'Waits for T9958', T9962: 'Starts next', T9963: 'Ready', T9964: 'Waits for 2 cards', T9965: 'Waits for v0.79.0', T9966: 'Waits for you', T9967: 'Ready', T9968: 'Ready', T9969: 'Waits its turn' };
const RETURN = 'Made room for a fix';
const history = { last: null, cards: { T9961: { backs: [{ at: at(900), why: RETURN, notice: null }], queue: [], rounds: [] } } };

const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const browser = await chromium.launch({ executablePath }), bad = [];
const file = `${tmp}/board.json`;
fs.writeFileSync(file, JSON.stringify(state));
const server = spawn(process.execPath, ['e2e/fixture-server.mjs'], { env: { ...process.env, FIXTURE_STATE: file, FIXTURE_NOW: state.recordedAt, FIXTURE_PULSE_MS: '0' }, stdio: ['ignore', 'pipe', 'inherit'] });
const url = String((await once(server.stdout, 'data'))[0]).match(/http:\S+/)[0];

const PANEL = '.flow-panel', CARD = '.low-fan .fy-deck-card', DIALOG = '[role=dialog]:not(.fy-floating, [data-fab-content])';
async function open(width, mode, { motion = false, high = 0 } = {}) {
  const phone = width < 500, ctx = await browser.newContext({ viewport: { width, height: high || (phone ? 874 : 900) }, deviceScaleFactor: 2, colorScheme: mode, reducedMotion: motion ? 'no-preference' : 'reduce', isMobile: phone, hasTouch: phone });
  const p = await ctx.newPage();
  p.setDefaultTimeout(8000);
  p.on('pageerror', e => bad.push(`page error ${width} ${mode}: ${e.message}`));
  await p.clock.setFixedTime(new Date(state.recordedAt));
  await p.route('**/api/flow?*', r => r.fulfill({ json: history }));
  await p.goto(`${url}/?mode=${mode}&tab=project`, { waitUntil: 'networkidle' });
  await p.waitForSelector('#rm-startup', { state: 'detached' });
  await p.evaluate(() => document.fonts.ready);
  await p.locator('.flow-map [data-station="0"]').waitFor();
  await pause(800);
  const cdp = await ctx.newCDPSession(p);
  const s = { p, cdp, phone, width, mode, close: () => ctx.close() };
  s.at = async (x, y, ms = 500) => { await (phone ? p.touchscreen.tap(x, y) : p.mouse.click(x, y)); await pause(ms); };
  s.press = async (l, ms = 600) => { const b = await l.boundingBox(); await s.at(b.x + b.width / 2, b.y + Math.min(20, b.height / 2), ms); };
  /** Presses a station, the map moved up first while its circle is under the For you bar or off the canvas. */
  s.station = async i => {
    const ring = () => p.evaluate(i => { const r = document.querySelector(`.flow-map [data-station="${i}"] .ring`).getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2; return { x, y, free: !!document.elementFromPoint(x, y)?.closest(`[data-station="${i}"]`) }; }, i);
    for (let n = 0; n < 6 && !(await ring()).free; n++) { const up = (await ring()).y > 400, [x, y] = await spot(p, up); await s.drag([x, y], [x, y + (up ? -240 : 240)]); }
    const { x, y } = await ring(); await s.at(x, y);
  };
  /** One or more fingers from their first point to their last. */
  s.fingers = async (from, to, steps = 8) => {
    const dots = k => from.map(([x, y], id) => ({ id, x: x + (to[id][0] - x) * k, y: y + (to[id][1] - y) * k }));
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: dots(0) });
    for (let i = 1; i <= steps; i++) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: dots(i / steps) }); await pause(16); }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await pause(600);
  };
  s.drag = async ([x, y], [u, v]) => {
    if (phone) return s.fingers([[x, y]], [[u, v]]);
    await p.mouse.move(x, y); await p.mouse.down(); await p.mouse.move(u, v, { steps: 8 }); await p.mouse.up(); await pause(600);
  };
  return s;
}
const title = p => p.evaluate(() => document.querySelector('.flow-panel h2')?.textContent ?? null);
const front = p => p.locator('.low-fan [data-depth="0"]');
const inFront = p => front(p).getAttribute('data-row');
const view = p => p.evaluate(() => document.querySelector('.flow-map > svg > g').getAttribute('transform'));
/** A spot on the canvas with nothing of the map, the details or the bar within a finger of it. */
const bare = (p, low) => p.evaluate(low => {
  const map = document.querySelector('.flow-map').getBoundingClientRect(), svg = document.querySelector('.flow-map > svg'), R = 34;
  const clear = (x, y) => [[0, 0], [R, 0], [-R, 0], [0, R], [0, -R], [R, R], [-R, -R], [R, -R], [-R, R]].every(([dx, dy]) => document.elementFromPoint(x + dx, y + dy) === svg);
  const from = map.top + 60, to = Math.min(map.bottom, innerHeight) - 90;
  for (let d = 0; d < to - from; d += 12) for (const y of [low ? to - d : from + d]) for (let x = map.left + 40; x < map.right - 40; x += 12) if (clear(x, y)) return [x, y];
  return null;
}, low);
const spot = async (p, low = false) => { const b = await bare(p, low); assert.ok(b, 'there is empty canvas to press'); return b; };

/** Everything each card shows, where it is, and what is wrong with it. */
const measure = p => p.evaluate(sel => {
  const panel = document.querySelector('.flow-panel').getBoundingClientRect();
  return [...document.querySelectorAll(sel)].map(c => {
    const box = e => { const range = document.createRange(); range.selectNodeContents(e); const r = range.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom, w: r.width }; };
    const own = c.getBoundingClientRect(), t = c.querySelector('.low-title');
    return { id: c.dataset.row, depth: +c.dataset.depth, seen: getComputedStyle(c).opacity !== '0', name: c.getAttribute('aria-label'), words: [...c.querySelectorAll('b, .low-time, .low-status, .low-title')].map(e => e.textContent), all: c.textContent,
      own: { l: own.left, r: own.right, t: own.top, b: own.bottom, h: own.height }, id_: box(c.querySelector('b')), time: box(c.querySelector('.low-time')), status: box(c.querySelector('.low-status')), title: box(t),
      lines: Math.round(t.clientHeight / parseFloat(getComputedStyle(t).lineHeight)), cut: t.scrollHeight > t.clientHeight + 1 || t.scrollWidth > t.clientWidth + 1, panel: { l: panel.left, r: panel.right, b: panel.bottom }, amber: getComputedStyle(c.querySelector('.low-status')).color };
  });
}, CARD);
const FULL = Object.fromEntries(QUEUE.map(([id, , text, , t]) => [id, t ?? text.split('\n')[0]]));
/** Every closed card is four things, none cut inside a word or touching another. */
async function faces(s, say) {
  const cards = await measure(s.p);
  assert.equal(cards.length, QUEUE.length);
  for (const c of cards) {
    const [id, time, status, words] = c.words, what = `${id} at ${s.width}`;
    assert.equal(c.all, id + time + status + words, `${what}: nothing but the four`);
    assert.equal(status, STATUS[id], what); assert.match(time, /^\d+[mhd]$/, `${what}: ${time}`);
    assert.ok(c.name.startsWith(id + ', ') && c.name.endsWith(', ' + status), `${what}: named ${c.name}`);
    assert.ok(words.trim() && c.lines <= 2 && !c.cut, `${what}: "${words}" on ${c.lines} lines, cut ${c.cut}`);
    if (words.endsWith('…') && id !== 'T9968') { const kept = words.slice(0, -1); assert.ok(FULL[id].startsWith(kept) && !/[\p{L}\d’]/u.test(FULL[id][kept.length] ?? ' '), `${what}: cut at a word, "${words}"`); }
    assert.ok(c.time.l - c.id_.r >= 4 && c.status.l - c.time.r >= 4, `${what}: number, time and status apart: ${(c.time.l - c.id_.r).toFixed(1)}, ${(c.status.l - c.time.r).toFixed(1)}`);
    assert.ok(c.title.t >= c.status.b - 1 && c.title.l >= c.own.l + 4 && c.title.r <= c.own.r - 4 && c.status.r <= c.own.r - 4 && c.title.b <= c.own.b, `${what}: inside its card`);
    if (c.seen) assert.ok(c.own.l >= c.panel.l && c.own.r <= c.panel.r, `${what}: inside the details`);
  }
  const seen = cards.filter(c => c.seen).sort((a, b) => a.depth - b.depth);
  for (const [i, c] of seen.entries()) {
    const shows = i ? seen[i - 1].own.t - c.own.t : c.own.h;
    assert.ok(shows >= 44, `${c.id} at ${s.width}: ${shows.toFixed(1)}px to press`);
    if (i) assert.ok(c.title.b <= seen[i - 1].own.t + 1, `${c.id} at ${s.width}: its title is over the card before it: ${c.title.b.toFixed(1)}, ${seen[i - 1].own.t.toFixed(1)}`);
  }
  const plain = new Set(cards.filter(c => c.id !== 'T9966').map(c => c.amber));
  assert.ok(plain.size === 1 && !plain.has(cards.find(c => c.id === 'T9966').amber), 'only Waits for you is amber');
  say?.(`${s.width} ${s.mode}: ${seen.length} cards show, ${seen.slice(1).map((c, i) => (seen[i].own.t - c.own.t).toFixed(0)).join(' ')}px of each behind, front ${seen[0].id}`);
}

const checks = {};
for (const [w, m] of [[1440, 'dark'], [1440, 'light'], [402, 'dark'], [402, 'light'], [360, 'dark'], [1024, 'light']]) {
  checks[`faces-${w}-${m}`] = async say => {
    const s = await open(w, m), { p } = s;
    try {
      await s.station(0);
      assert.match(await p.locator(`${PANEL} header`).innerText(), /9 cards/);
      assert.equal(await inFront(p), 'T9962', 'the card that starts next is in front');
      await faces(s, say);
      for (let i = 1; i < QUEUE.length; i++) { await p.keyboard.press('ArrowDown'); await pause(120); await faces(s); } // each one in front in turn
      assert.equal(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0, 'nothing off the side');
    } finally { await s.close(); }
  };
}
for (const w of [1440, 402]) {
  checks[`moves-${w}`] = async say => {
    const s = await open(w, 'dark'), { p } = s;
    try {
      await s.station(0);
      const b = await front(p).boundingBox(), x = b.x + b.width / 2, y = b.y + 30;
      await s.drag([x, y], [x, y + 90]);
      assert.equal(await inFront(p), 'T9963', 'a swipe down: the next');
      await s.drag([x, y], [x, y - 90]);
      assert.equal(await inFront(p), 'T9962', 'a swipe up: the last again');
      await p.keyboard.press('ArrowDown'); await p.keyboard.press('ArrowDown'); await pause(200);
      assert.equal(await inFront(p), 'T9964', '↓');
      if (!s.phone) { await p.mouse.move(x, y); await p.mouse.wheel(0, 100); await pause(400); assert.equal(await inFront(p), 'T9965', 'a wheel'); }
      await s.press(p.locator(`${CARD}[data-row="T9966"]`));
      assert.equal(await inFront(p), 'T9966', 'a press on one behind');
      assert.equal(await p.locator(DIALOG).count(), 0);
      say('swipe, arrows, a press behind' + (s.phone ? '' : ', wheel'));
    } finally { await s.close(); }
  };
  checks[`opens-${w}`] = async say => {
    const s = await open(w, 'dark'), { p } = s;
    try {
      await s.station(0);
      await p.keyboard.press('ArrowUp'); await pause(200);
      assert.equal(await inFront(p), 'T9961');
      await s.press(front(p), 1200);
      const box = p.locator(DIALOG).first(); await box.waitFor();
      const words = await box.innerText();
      for (const part of ['would have to be done twice', 'T9958', 'History · 1 return']) assert.ok(words.includes(part), `the window has "${part}"`);
      const fold = box.locator('details[data-history] > summary'); await fold.scrollIntoViewIfNeeded();
      if (s.phone) assert.ok((await fold.boundingBox()).height >= 44, 'the History is a finger high');
      await s.press(fold);
      assert.ok((await box.innerText()).includes(RETURN), 'and what the History says');
      if (s.phone) await box.locator('button[aria-label="Close"]').first().tap(); else await p.keyboard.press('Escape');
      await box.waitFor({ state: 'detached' }); await pause(300);
      assert.deepEqual([await title(p), await inFront(p)], ['Queued', 'T9961'], 'closed, the same card is in front');
      if (!s.phone) { await p.keyboard.press('Enter'); await box.waitFor(); await p.keyboard.press('Escape'); await box.waitFor({ state: 'detached' }); await pause(300); assert.equal(await inFront(p), 'T9961', 'by the keyboard too'); }
      // T1052: a press beside the window closes the window, and only it
      await s.press(front(p), 1200); await box.waitFor();
      await s.at(12, 300); await box.waitFor({ state: 'detached' }); await pause(300);
      assert.deepEqual([await title(p), await inFront(p)], ['Queued', 'T9961'], 'a press outside the window leaves the details open');
      say('the reason, what it waits on and its History are in the window; the place is kept');
    } finally { await s.close(); }
  };
  checks[`canvas-${w}`] = async say => {
    const s = await open(w, 'dark'), { p } = s;
    try {
      for (let i = 0; i < 9; i++) {
        await s.station(i);
        const name = await title(p); assert.ok(name, `station ${i} opens`);
        await s.at(...await spot(p));
        assert.equal(await title(p), null, `a press on the canvas closes ${name}`);
      }
      await s.station(0);
      const [x, y] = await spot(p), was = await view(p);
      await s.drag([x, y], [x + 30, y + 60]);
      assert.equal(await title(p), 'Queued', 'a drag leaves it open'); assert.notEqual(await view(p), was, 'and moves the map');
      const [u, v] = await spot(p), now = await view(p);
      if (s.phone) await s.fingers([[u - 20, v], [u + 20, v]], [[u - 34, v - 40], [u + 34, v + 40]]);
      else { await p.mouse.move(u, v); await p.keyboard.down('Control'); await p.mouse.wheel(0, -60); await p.keyboard.up('Control'); await pause(500); }
      assert.equal(await title(p), 'Queued', 'a pinch leaves it open'); assert.notEqual(await view(p), now, 'and zooms the map');
      if (!s.phone) { await p.mouse.wheel(0, 60); await pause(500); assert.equal(await title(p), 'Queued', 'a scroll leaves it open'); }
      await s.at(...await spot(p));
      assert.equal(await title(p), null, 'and the next press closes it');
      say(`all nine stations close on a press; ${s.phone ? 'a drag and a pinch' : 'a drag, a pinch and a scroll'} leave them open`);
    } finally { await s.close(); }
  };
}
for (const [w, h] of [[874, 402], [402, 667], [360, 568], [1024, 600]]) checks[`low-${w}-${h}`] = async say => { // a phone on its side, small phones, a low window
  const s = await open(w, 'dark', { high: h }), { p } = s;
  try {
    await s.station(0);
    const room = await p.locator('.flow-panel-body').evaluate(e => [e.scrollHeight, e.clientHeight]);
    assert.ok(room[0] <= room[1], `the whole fan is in the details: ${room.join(' in ')}`);
    await faces(s, say);
    await p.keyboard.press('ArrowDown'); await pause(200); assert.equal(await inFront(p), 'T9963');
  } finally { await s.close(); }
};

// the details' × is a finger wide and high, also in a phone's lowest window (its one-row header)
for (const [w, h] of [[402, 874], [402, 300], [360, 568]]) checks[`close-${w}-${h}`] = async say => {
  const s = await open(w, 'dark', { high: h }), { p } = s;
  try {
    await s.station(h < 400 ? 1 : 0);
    const missed = await p.locator('.flow-close').evaluate(e => { const b = e.getBoundingClientRect(), x = b.x + b.width / 2, y = Math.max(b.y + b.height / 2, e.closest('.flow-panel').getBoundingClientRect().y + 22);
      return [[0, 0], [-21, 0], [21, 0], [0, -20], [0, 20], [-21, 20], [15, -15]].filter(([dx, dy]) => document.elementFromPoint(x + dx, y + dy) !== e); });
    assert.deepEqual(missed, [], 'a press 21px from its middle is still on it (the panel’s own corner is round)');
    say('44px to press');
  } finally { await s.close(); }
};

const shoot = async (s, name) => { if (!s.phone) await s.p.mouse.move(2, 2); await pause(300); await s.p.screenshot({ path: `${out}/${name}-${s.width}-${s.mode}-${side}.png`, animations: 'disabled', caret: 'hide' }); };
const frames = {
  queue: async (w, m) => { const s = await open(w, m); await s.station(0); return s; },
  card: async (w, m) => {
    const s = await open(w, m); await s.station(0);
    if (before) await s.p.locator(`${PANEL} article[data-row="T9961"]`).click(); else { await s.p.keyboard.press('ArrowUp'); await pause(200); await s.press(front(s.p), 1200); }
    await pause(900); return s;
  },
};
const shots = ['queue', 'card'].flatMap(f => [1440, 402].flatMap(w => ['light', 'dark'].map(m => [f, w, m])));

/** Records the page while `act` runs. */
async function clip(s, name, act) {
  const to = path.join(tmp, name), got = []; fs.mkdirSync(to);
  s.cdp.on('Page.screencastFrame', f => { const png = `${to}/${String(got.length).padStart(4, '0')}.png`; fs.writeFileSync(png, Buffer.from(f.data, 'base64')); got.push([png, f.metadata.timestamp]); void s.cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }); });
  await s.cdp.send('Page.startScreencast', { format: 'png' }); await pause(800); await act(); await pause(1200); await s.cdp.send('Page.stopScreencast');
  const end = got.at(-1)[1] + 1;
  fs.writeFileSync(`${to}/list`, got.map(([f, t], n) => `file '${f}'\nduration ${Math.max(0.01, (got[n + 1]?.[1] ?? end) - t).toFixed(3)}`).join('\n') + `\nfile '${got.at(-1)[0]}'\n`);
  const r = spawnSync('ffmpeg', ['-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', `${to}/list`, '-vf', 'fps=60,scale=trunc(iw/2)*2:trunc(ih/2)*2', '-pix_fmt', 'yuv420p', '-crf', '20', '-movflags', '+faststart', `${out}/${name}.mp4`], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr ?? String(r.error));
}
async function phoneClip() {
  const s = await open(402, 'dark', { motion: true }), { p } = s;
  try {
    await clip(s, 'queue-402-dark', async () => {
      await s.station(0); await pause(900);
      const b = await front(p).boundingBox(), x = b.x + b.width / 2, y = b.y + 30;
      for (let i = 0; i < 3; i++) { await s.drag([x, y], [x, y + 90]); await pause(350); }
      await s.press(front(p), 1800);
      await p.locator(`${DIALOG} button[aria-label="Close"]`).first().tap(); await pause(1200);
      await s.at(...await spot(p), 900);
    });
  } finally { await s.close(); }
}

const each = async (list, n, f) => { const left = [...list]; await Promise.all(Array.from({ length: n }, async () => { for (let x; (x = left.shift());) try { await f(x); } catch (e) { bad.push(`${x.slice(0, 3).filter(y => typeof y !== 'function').join('-')}: ${e.message.split('\n').slice(0, 12).join(' | ').slice(0, 1500)}`); } })); };
try {
  if (flag('--shots')) await each(shots.filter(x => picked(x.join('-'))), 4, async ([f, w, m]) => { const s = await frames[f](w, m); try { await shoot(s, f); } finally { await s.close(); } console.log(`picture ${f}-${w}-${m}-${side}`); });
  else if (flag('--clips')) { await phoneClip(); console.log('clip queue-402-dark'); }
  else await each(Object.entries(checks).filter(([n]) => picked(n)), 5, async ([n, f]) => { const said = []; try { await f(x => said.push(`     ${x}`)); said.unshift(`ok   ${n}`); } catch (e) { said.unshift(`FAIL ${n}`); throw e; } finally { console.log(said.join('\n')); } });
  if (bad.length) { console.log(`\n${side}: ${bad.length} wrong\n${bad.map(b => '  ' + b).join('\n')}`); process.exitCode = 1; }
} finally { await browser.close(); server.kill(); fs.rmSync(tmp, { recursive: true, force: true }); }
