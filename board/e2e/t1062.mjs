// T1062: one plain sentence over the Flow map says what is happening, and the stations say Waiting when their cards wait.
// Run from board/ on the PC (t1062-pc.sh). The board, its cards, projects and people are made up, and the sentence comes
// from the rule itself (core/board/now-line.mjs).
//   (nothing)   every check, at four sizes, no pictures      --shots   the pictures (with --before: FIXTURE_DIST's page, the wait only)
//   --only=a,b  the moments whose name starts so
// Pictures: <moment>-<width>-<mode>-{before,after}.png in HEAVY_OUT.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import { chromium } from 'playwright-core';
import { nowLine, nowWords } from '../../core/board/now-line.mjs';
import { queueCards } from '../../core/board/pool-why.mjs';

const flag = f => process.argv.includes(f), before = flag('--before'), shots = flag('--shots');
const only = process.argv.find(a => a.startsWith('--only='))?.slice(7).split(','), picked = n => !only || only.some(o => n.startsWith(o));
const tmp = fs.mkdtempSync((process.env.TMPDIR ?? '/tmp') + '/now-'), out = process.env.HEAVY_OUT ?? tmp;
const pause = ms => new Promise(r => setTimeout(r, ms));
const base = JSON.parse(fs.readFileSync('e2e/fixture/ideas-chat.json', 'utf8')), now = Date.parse(base.recordedAt);
const at = m => new Date(now - m * 60_000).toISOString();
/** as the board's computer writes its own times */
const local = m => new Date(now - m * 60_000 - 5 * 3600_000).toISOString().slice(0, 19) + '-05:00';

const TITLES = { T9951: 'Search finds parked ideas', T9952: 'A lamp that dims at dusk', T9953: 'The settings page in tabs', T9954: 'Undo goes back ten moves', T9955: 'Saved maps take half the space', T9956: 'Dates in your own time zone' };
const job = (id, who, more = {}) => ({ tree: '/work', machine: 'pc', kind: 'suite', label: 'tests', state: 'waiting', since: local(20), project: 'sample-app', member: who, branch: `feature/${id.toLowerCase()}-sample`, ...more });
const landing = more => job('', undefined, { main: true, label: 'landing T9954', branch: 'main', ...more });
const timing = { ...job('', 'w1', { kind: 'bench', label: 'speed', state: 'running', project: 'lanternfish', branch: 'main' }), since: local(31), startedAt: local(30), usual: 85 * 60 };
/** What the board's server would say at a moment: `stages` as [stage, worker, minutes in it] by card. */
function moment({ stages, jobs = [], asks = [], landed, waiting = {} }) {
  const s = structuredClone(base), ids = Object.keys(stages);
  s.project.name = s.projects[0].name = 'sample-app';
  s.next = [['T9955', 'Saved maps'], ['T9956', 'Dates']].map(([id, text]) => ({ id, text, at: at(900), category: 'feature' }));
  s.taken = ids.map(id => ({ id, text: TITLES[id], at: at(3000) }));
  s.queue.decide = asks.map(([id, title]) => ({ id, title, q: 'Warm or cool.', rec: 'Warm', options: ['Warm', 'Cool'], asked: at(60) }));
  s.watch = { ...s.watch, at: local(2) };
  s.progress = { ...s.progress, started: s.taken, members: Object.fromEntries(ids.map(id => [stages[id][1], [id]])),
    stages: Object.fromEntries(ids.map(id => [id, { stage: stages[id][0], who: stages[id][1], since: at(stages[id][2]), ...(stages[id][0] === 'checks' ? { checks: { state: 'running' } } : {}) }])),
    facts: Object.fromEntries(ids.map(id => [id, { at: at(stages[id][2]), ...(stages[id][0] === 'review' ? { doneAt: at(stages[id][2]) } : {}) }])) };
  s.queueCards = queueCards(s.next, s.queue.decide, { taken: s.taken, stages: s.progress.stages }, TITLES);
  if (landed) s.landingProgress = { cards: ['T9954'], at: at(landed), stepAt: at(landed), step: 'whole suite', about: 540, stepAbout: 540 };
  s.nowLine = nowLine({ project: 'sample-app', progress: s.progress, next: s.next, waiting, watch: s.watch, now, jobs, landing: { state: landed ? 'running' : 'idle', cards: landed ? ['T9954'] : [] } });
  return s;
}
const WAITS = { T9951: ['building', 'eng1', 100], T9952: ['building', 'eng2', 45], T9953: ['checks', 'eng3', 30], T9954: ['landing', 'eng4', 25] };
const waitJobs = [timing, job('T9951', 'eng1'), job('T9952', 'eng2'), job('T9953', 'eng3'), landing()];
const long = 'Which of the two warm colours should the grid on the settings page have when the lamp is off';
/** Each moment: its board, its sentence, and what stations 1 to 4 say. The last is the longest a sentence gets, only checked. */
const MOMENTS = {
  normal: [moment({ stages: { ...WAITS, T9953: ['review', 'eng3', 12] }, landed: 4, jobs: [landing({ state: 'running', startedAt: local(4) })] }), 0,
    'Work is moving: things are being built, reviewed and tested. Nothing needs you.', [/^In progress · /, /^Being reviewed · /, /^Idle/, /^Running · about 5 min left/]],
  wait: [moment({ stages: WAITS, landed: 25, jobs: waitJobs }), 0,
    "Waiting for your PC: Lanternfish's timing runs have it until about 11 am. Nothing needs you.", [/^Waiting for the PC$/, /^Idle/, /^Waiting for the PC$/, /^Waiting for the PC · 1 queued$/]],
  needs: [moment({ stages: { ...WAITS, T9953: ['you', 'eng3', 60] }, landed: 4, jobs: [landing({ state: 'running', startedAt: local(4) })], asks: [['D-T9953', 'The settings page in tabs']] }), 1,
    'Work is moving: things are being built and tested. The settings page in tabs needs your answer.', [/^In progress · /, /^Waiting for you/, /^Idle/, /^Running · /]],
  long: [moment({ stages: { ...WAITS, T9951: ['you', 'eng1', 60] }, landed: 25, jobs: waitJobs, asks: [['D-T9951', long]] }), 1, null, []],
  many: [moment({ stages: { ...WAITS, T9951: ['you', 'eng1', 60] }, landed: 25, jobs: waitJobs, asks: Array.from({ length: 12 }, (_, i) => [`D-T99${i + 60}`, `Pick ${i}`]) }), 12, null, []],
};

const bad = [], browser = await chromium.launch({ executablePath: [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p)) }), servers = [];
async function serve(name) {
  const file = `${tmp}/${name}.json`;
  fs.writeFileSync(file, JSON.stringify(MOMENTS[name][0]));
  const server = spawn(process.execPath, ['e2e/fixture-server.mjs'], { env: { ...process.env, FIXTURE_STATE: file, FIXTURE_NOW: base.recordedAt, FIXTURE_PULSE_MS: '0' }, stdio: ['ignore', 'pipe', 'inherit'] });
  servers.push(server);
  return String((await once(server.stdout, 'data'))[0]).match(/http:\S+/)[0];
}
async function open(url, width, height, mode) {
  const phone = width < 500, ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, colorScheme: mode, reducedMotion: 'reduce', isMobile: phone, hasTouch: phone });
  const p = await ctx.newPage();
  p.setDefaultTimeout(8000);
  p.on('pageerror', e => bad.push(`page error ${width} ${mode}: ${e.message}`));
  await p.clock.setFixedTime(new Date(now));
  await p.route('**/api/flow?*', r => r.fulfill({ json: { last: null, cards: {} } }));
  await p.goto(`${url}/?mode=${mode}&tab=project`, { waitUntil: 'networkidle' });
  await p.waitForSelector('#rm-startup', { state: 'detached' });
  await p.evaluate(() => document.fonts.ready);
  await p.locator('.flow-map [data-station="0"]').waitFor();
  await pause(800);
  return { p, phone, close: () => ctx.close() };
}

/** Where the sentence, the map, its stations and the bar are, and how the sentence reads. */
const measure = p => p.evaluate(() => {
  const paint = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  const light = c => { paint.clearRect(0, 0, 1, 1); paint.fillStyle = c; paint.fillRect(0, 0, 1, 1); const [r, g, b] = [...paint.getImageData(0, 0, 1, 1).data].map(v => (v / 255 <= .04045 ? v / 255 / 12.92 : ((v / 255 + .055) / 1.055) ** 2.4)); return .2126 * r + .7152 * g + .0722 * b; };
  const contrast = (a, b) => { const [x, y] = [light(a), light(b)].sort((m, n) => n - m); return (x + .05) / (y + .05); };
  const edges = r => ({ l: r.left, r: r.right, t: r.top, b: r.bottom, h: r.height }), box = e => edges(e.getBoundingClientRect());
  const line = document.querySelector('.now-line'), needs = line.querySelector('.now-needs'), words = document.createRange(), style = getComputedStyle(line), ground = getComputedStyle(document.body).backgroundColor;
  words.selectNodeContents(line);
  const bar = document.querySelector('.fy-bar'), map = document.querySelector('.flow-map');
  return {
    says: line.textContent, lines: new Set([...words.getClientRects()].map(r => Math.round((r.top + r.bottom) / 2 / 8))).size, own: box(line), ink: edges(words.getBoundingClientRect()), wide: document.documentElement.scrollWidth - innerWidth,
    reads: [style.color, ...(needs ? [getComputedStyle(needs).color] : [])].map(c => contrast(c, ground)), box: [style.backgroundColor, style.borderTopWidth, style.boxShadow].join(' '),
    tabs: document.querySelector('[data-view-switch]').firstElementChild.getBoundingClientRect().left, map: box(map), bar: box(bar), empty: bar.disabled, name: bar.getAttribute('aria-label'), high: innerHeight,
    stops: [...map.querySelectorAll('[data-station]')].map(s => ({ i: +s.dataset.station, name: s.getAttribute('aria-label') ?? '', caption: s.querySelector('.caption')?.textContent ?? '', parts: [s.querySelector('.ring'), ...s.querySelectorAll('text')].filter(e => e?.getBoundingClientRect().width && !e.closest('.ticket, .member') && e.checkVisibility({ opacityProperty: true, visibilityProperty: true })).map(box) })),
  };
});
const over = (a, b) => a.l < b.r && a.r > b.l && a.t < b.b && a.b > b.t;
async function check(name, url, [width, height], mode) {
  const s = await open(url, width, height, mode), what = `${name} ${width}x${height} ${mode}`, [state, count, says, captions] = MOMENTS[name];
  try {
    const m = await measure(s.p), want = nowWords(state.nowLine, { count, title: state.queue.decide[0]?.title }, now);
    assert.equal(m.says, says ?? `${want.happening} ${want.needs}`, what);
    assert.ok(m.says.length <= 110, `${what}: ${m.says.length} characters`);
    assert.ok(m.lines <= (s.phone ? 2 : 1), `${what}: ${m.lines} lines, "${m.says}"`);
    assert.ok(m.ink.l >= 12 && m.ink.r <= width - 12 && m.wide <= 0, `${what}: inside the page ${JSON.stringify([m.ink, m.wide])}`);
    assert.ok(m.own.b <= m.map.t + .5 && m.map.b <= m.high + .5, `${what}: the map starts under it and ends in the window ${JSON.stringify([m.own, m.map])}`);
    assert.ok(m.reads.every(r => r >= 4.5), `${what}: reads at ${m.reads}`);
    assert.equal(m.box, 'rgba(0, 0, 0, 0) 0px none', `${what}: no box`);
    assert.match(m.name, count ? new RegExp(`^For you, ${count} items?\\b`) : /^For you, nothing/, what);
    for (const [i, c] of captions.entries()) { const st = m.stops.find(x => x.i === i + 1); assert.match(st.caption, c, `${what}: station ${i + 1} says "${st.caption}"`); if (st.caption.startsWith('Waiting for the PC')) assert.match(st.name, /Waiting for the PC/, `${what}: its name`); }
    // what the first view holds, whole and clear of the bar: every station; the phone's first three, as its map runs on
    // below the screen and is moved by a finger (its fourth was under the bar before there was a sentence)
    assert.ok(Math.abs(m.ink.l - m.tabs) <= 1, `${what}: starts where the tabs do, ${m.ink.l} ${m.tabs}`);
    const cut = m.stops.filter(st => !s.phone || st.i < 3).flatMap(st => st.parts.filter(b => b.t < m.map.t - 1 || b.b > m.map.b + 1 || b.l < -1 || b.r > width + 1 || (!m.empty && over(b, m.bar))).map(b => [st.i, b]));
    assert.deepEqual(cut, [], `${what}: nothing cut or under For you (bar ${JSON.stringify(m.bar)})`);
    if (count) {
      const r = await s.p.locator('.now-needs').evaluate(e => { const r = [...e.getClientRects()].at(-1); return { x: r.left + Math.min(30, r.width / 2), t: r.top, b: r.bottom }; });
      if (s.phone) assert.ok(r.b - r.t >= 38, `${what}: room for a finger, ${r.b - r.t}`);
      const y = r.b - 4; // in the padding, over the map's edge
      await (s.phone ? s.p.touchscreen.tap(r.x, y) : s.p.mouse.click(r.x, y));
      await pause(500);
      assert.equal(await s.p.locator('.fy-floating').getAttribute('data-open'), 'true', `${what}: its press opens For you`);
    }
    return `${m.lines} line(s), ${Math.round(m.own.h)} px, the map ${Math.round(m.map.b - m.map.t)}`;
  } finally { await s.close(); }
}
async function shoot(name, url, [width, height], mode) {
  const s = await open(url, width, height, mode);
  if (!s.phone) await s.p.mouse.move(2, height - 2);
  await pause(300);
  await s.p.screenshot({ path: `${out}/${name}-${width}-${mode}-${before ? 'before' : 'after'}.png`, animations: 'disabled', caret: 'hide' });
  await s.close();
}

try {
  const jobs = [];
  for (const name of Object.keys(MOMENTS).filter(n => picked(n) && (!shots || !['long', 'many'].includes(n)) && (!before || n === 'wait'))) {
    const url = await serve(name);
    for (const size of shots ? [[1440, 900], [390, 844]] : [[1440, 900], [1024, 768], [390, 844], [360, 640]]) for (const mode of before ? ['dark'] : ['dark', 'light']) jobs.push([name, url, size, mode]);
  }
  await Promise.all(Array.from({ length: 6 }, async () => {
    for (let j; (j = jobs.shift());) {
      const what = `${j[0]} ${j[2].join('x')} ${j[3]}`;
      try { console.log(`ok   ${what}  ${(await (shots ? shoot : check)(...j)) ?? ''}`); } catch (e) { console.log(`FAIL ${what}`); bad.push(`${what}: ${e.message.split('\n').slice(0, 14).join(' | ').slice(0, 1200)}`); }
    }
  }));
  if (bad.length) { console.log(`\n${bad.length} wrong\n${bad.map(b => '  ' + b).join('\n')}`); process.exitCode = 1; }
} finally { await browser.close(); for (const s of servers) s.kill(); fs.rmSync(tmp, { recursive: true, force: true }); }
