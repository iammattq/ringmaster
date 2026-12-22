// T826: with a station's details open, every station name on the Flow map reads cleanly: no rail through or behind the
// letters, nothing knocked out of them. In WebKit too: Safari cut the names where Chromium drew them whole.
// Run from board/ after pnpm build, on the PC (t826-pc.sh). `--before` (FIXTURE_DIST: the base's build) takes the before
// frames and must find the fault this card fixes. Frames, each {before,after}, Release's details open:
//   panel-390-{dark,light}, panel-700-dark   2.8 times in, the phone's map (a window under 768 px has it too), WebKit
//   panel-1440-{dark,light}                  the full map
//   open-390-{100,170}-dark                  the phone's map whole, and one step in, where the panel used to cover the names
//   crop-{390,1440}-{ready,release}          those two names at the screen's own pixels, dark
// `--frames=390,700` takes only those widths' frames (`100`, `170`: the open- ones); every check still runs.
import { chromium, webkit } from 'playwright-core';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { board, key, ringOf, viewOf } from './flow-lib.mjs';

const out = process.env.HEAVY_OUT, before = process.argv.includes('--before'), tag = before ? 'before' : 'after';
const only = process.argv.find(a => a.startsWith('--frames='))?.slice(9).split(',');
const cards = [['building', 'eng1'], ['building', 'eng2'], ['building', 'eng3'], ['review', 'eng5'], ['review', undefined, 'pm'],
  ['checks', 'eng7'], ['landing', 'eng9']];
const state = board(cards);
// ten cards each in Building, PR checks and Landing CI, those seven where they were
let eng = 9;
const ten = board([...cards, ...[['building', 7], ['checks', 9], ['landing', 9]].flatMap(([stage, n]) => Array.from({ length: n }, () => [stage, 'eng' + ++eng]))]);
const servers = [];
async function serve(name, s) {
  const file = `${out}/t826-${tag}-${name}.json`;
  fs.writeFileSync(file, JSON.stringify(s));
  const server = spawn(process.execPath, ['e2e/fixture-server.mjs'], { env: { ...process.env, FIXTURE_STATE: file } });
  servers.push(server);
  server.stderr.pipe(process.stderr);
  const url = String((await once(server.stdout, 'data'))[0]).match(/http:\S+/)[0];
  fs.rmSync(file);
  return url;
}
const url = await serve('seven', state), tenUrl = await serve('ten', ten);
const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(x => x && fs.existsSync(x));
const engines = { webkit: await webkit.launch(), chromium: await chromium.launch({ executablePath }) };

async function open(engine, width, height, theme) {
  const phone = width === 390;
  const context = await engines[engine].newContext({ viewport: { width, height }, deviceScaleFactor: phone ? 3 : 2, isMobile: phone, hasTouch: phone, colorScheme: theme, serviceWorkers: 'block' });
  const p = await context.newPage();
  p.setDefaultTimeout(15000);
  p.on('pageerror', e => { console.error(engine, width, theme, e); process.exitCode = 1; });
  await p.route('**/api/flow*', r => r.fulfill({ json: { cards: {}, last: null } }));
  let live;
  await p.routeWebSocket('**/api/live*', socket => { live = socket; socket.connectToServer(); });
  await p.goto(`${url}/?mode=${theme}&tab=project`, { waitUntil: 'networkidle' });
  await p.waitForSelector('#rm-startup', { state: 'detached' });
  if (!await p.locator('[data-flow-switch]').count()) await p.getByRole('radio', { name: 'Project' }).click();
  await p.getByRole('tab', { name: 'Flow', exact: true }).click();
  await p.waitForSelector('.flow-map .stop');
  await p.waitForTimeout(2000);
  return { p, push: async from => live.send(JSON.stringify({ type: 'state', state: { ...await (await p.request.get(from + '/api/state')).json(), at: new Date(Date.now() + 1000).toISOString() } })) };
}
const press = async (p, name) => { await key(p, name); await p.waitForTimeout(600); };
/** Drags the zoomed map until Release's ring is at (x, y): its rail left of the open panel, as in the designer's picture. */
async function place(p, x, y) {
  const { height } = p.viewportSize(), map = await p.locator('.flow-map > svg').boundingBox(), step = v => Math.max(-200, Math.min(200, v));
  for (let i = 0; i < 16; i++) { // T831: each drag loses the 3 px it starts after
    const [rx, ry] = await ringOf(p, 6), dx = step(x - rx), dy = step(y - ry);
    if (Math.hypot(dx, dy) < 4) return;
    const by = 40 + i % 3 * 30, from = [dx < 0 ? map.x + map.width - by : map.x + by, height / 2 - dy / 2];
    await p.mouse.move(...from);
    await p.mouse.down();
    await p.mouse.move(from[0] + dx, from[1] + dy, { steps: 6 });
    await p.mouse.up();
    await p.waitForTimeout(350);
  }
  assert.fail(`Release is at ${await ringOf(p, 6)}, not ${[x, y]}`);
}
/** Every name and caption that shows, anywhere on the map, whose box a rail's painted line meets. */
const crossed = p => p.evaluate(() => {
  const lines = [...document.querySelectorAll('.flow-map .rail')].map(path => {
    const m = path.getScreenCTM(), half = parseFloat(getComputedStyle(path).strokeWidth) / 2 * m.a, length = path.getTotalLength(), points = [];
    for (let d = 0; d <= length; d += .5) { const q = path.getPointAtLength(d); points.push([m.a * q.x + m.e, m.d * q.y + m.f]); }
    return { half, points };
  });
  const names = [...document.querySelectorAll('.stop .compact, .stop .station-label > text')].filter(t => t.textContent && +getComputedStyle(t).opacity * +getComputedStyle(t.parentElement).opacity > 0);
  const met = names.filter(t => {
    const b = t.getBoundingClientRect();
    return lines.some(({ half, points }) => points.some(([x, y]) => Math.hypot(Math.max(b.left - x, 0, x - b.right), Math.max(b.top - y, 0, y - b.bottom)) < half));
  });
  return { seen: names.length, met: met.map(t => t.textContent) };
});
/** The names wholly on the screen with nothing over them, and where. */
const readable = p => p.evaluate(() => [...document.querySelectorAll('.stop .compact, .stop .station-label > text:not(.caption)')].flatMap(t => {
  if (+getComputedStyle(t).opacity * +getComputedStyle(t.parentElement).opacity < 1) return [];
  const b = t.getBoundingClientRect(), map = document.querySelector('.flow-map').getBoundingClientRect();
  if (b.left < 0 || b.right > innerWidth || b.top < map.top || b.bottom > innerHeight) return [];
  const over = [...document.querySelectorAll('.flow-panel, .fy-bar')].some(e => { const o = e.getBoundingClientRect(); return o.left < b.right && b.left < o.right && o.top < b.bottom && b.top < o.bottom; });
  return over ? [] : [{ name: t.textContent, x: Math.ceil(b.left), y: Math.ceil(b.top), width: Math.floor(b.right) - Math.ceil(b.left), height: Math.floor(b.bottom) - Math.ceil(b.top) }];
}));
/** The readable names that paint differently from the same letters alone: no rails, no halo. Three goes at each, for a
 *  train passing or the page still settling. */
async function harmed(p) {
  const all = await readable(p);
  let left = all;
  for (let i = 0; i < 3 && left.length; i++) { if (i) await p.waitForTimeout(400); left = await differ(p, left); }
  return { names: all.map(n => n.name), harmed: left.map(n => n.name) };
}
async function differ(p, names) {
  const shoot = async () => { const all = []; for (const { name, ...clip } of names) all.push(await p.screenshot({ clip })); return all; };
  const drawn = await shoot();
  const bare = await p.addStyleTag({ content: '.flow-map .rail { visibility:hidden } .flow-map .stop text { stroke:none !important }' });
  const alone = await shoot();
  await bare.evaluate(e => e.remove());
  return names.filter((_, i) => !drawn[i].equals(alone[i]));
}

/** The stations' names that reach the open panel's side of the phone's map: panned up or down, it covers them. */
const covered = p => p.evaluate(() => {
  const edge = document.querySelector('.flow-panel').getBoundingClientRect().left;
  return [...document.querySelectorAll('.stop[data-station] .compact, .stop[data-station] .station-label > text:not(.caption)')]
    .filter(t => +getComputedStyle(t).opacity * +getComputedStyle(t.parentElement).opacity > 0 && t.getBoundingClientRect().right > edge).map(t => t.textContent);
});

const views = [['webkit', 390, 844, 'dark', true], ['webkit', 390, 844, 'light', true], ['webkit', 700, 900, 'dark', true], ['webkit', 700, 900, 'light'], ['chromium', 390, 844, 'dark'],
  ['chromium', 1440, 900, 'dark', true], ['chromium', 1440, 900, 'light', true], ['webkit', 1440, 900, 'dark']];
let faults = 0;
async function view([engine, width, height, theme, frames]) {
  const { p, push } = await open(engine, width, height, theme), phone = width < 768, say = `${tag} ${engine} ${width} ${theme}`;
  const look = async (at, clear) => {
    const lines = await crossed(p), paint = await harmed(p), under = clear ? await covered(p) : [];
    console.log(`${say} ${at} (${Math.round((await viewOf(p)).scale * 100)}%): ${lines.seen} names and captions, on a rail: ${lines.met.join(', ') || 'none'}; painted, of ${paint.names.join(', ') || 'none'}, not clean: ${paint.harmed.join(', ') || 'none'}${clear ? `; reach the panel: ${under.join(', ') || 'none'}` : ''}`);
    faults += lines.met.length + paint.harmed.length + under.length;
    if (!before) assert.deepEqual([lines.met, paint.harmed, under], [[], [], []], `${say} ${at}`);
    return paint.names;
  };
  const middle = async i => {
    await p.locator(`[data-station="${i}"] .ring`).evaluate(e => e.scrollIntoView({ block: 'center', behavior: 'instant' }));
    // T831: no page to scroll, there the map is dragged, as far as its end lets it (a build before that is there already)
    for (let n = 0, last; n < 12; n++) {
      const [, y] = await ringOf(p, i), dy = Math.max(-200, Math.min(200, height / 2 - y));
      if (Math.abs(dy) < 40 || y === last) return;
      last = y;
      await p.mouse.move(width - 12, height / 2 - dy / 2);
      await p.mouse.down();
      await p.mouse.move(width - 12, height / 2 + dy / 2, { steps: 6 });
      await p.mouse.up();
      await p.waitForTimeout(350);
    }
  };
  const details = async (i = 6) => {
    await p.locator(`[data-station="${i}"] .ring`).evaluate(e => e.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    await p.waitForSelector('.flow-panel');
    await p.mouse.move(width - 3, 60); // off the chips: no preview over the names
    await p.waitForTimeout(500);
  };
  const close = async () => { await p.locator('.flow-close').click(); await p.waitForSelector('.flow-panel', { state: 'detached' }); };
  const shot = async (name, key) => { if (frames && (!only || only.includes(key))) await p.screenshot({ path: `${out}/${name}-${tag}.png` }); };
  if (phone) {
    const x = width === 390 ? 52 : 80, y = height * .54; // the ring whole, left of the panel, as in the designer's picture
    await middle(6);
    await details();
    await look('Release open', true);
    if (width === 390 && theme === 'dark') await shot('open-390-100-dark', '100');
    await close();
    await press(p, '+');
    await place(p, x, y);
    await details();
    await look('Release open', true);
    if (width === 390 && theme === 'dark') await shot('open-390-170-dark', '170');
    await close();
    await press(p, '+');
    await place(p, x, y);
  }
  await details();
  const seen = await look('Release open', phone);
  for (const name of ['Ready', 'Release']) assert.ok(seen.includes(name), `${say}: ${name} is cut off or covered`);
  await shot(`panel-${width}-${theme}`, String(width));
  if (frames && theme === 'dark' && width !== 700 && (!only || only.includes(String(width)))) for (const n of (await readable(p)).filter(n => ['Ready', 'Release'].includes(n.name)))
    await p.screenshot({ path: `${out}/crop-${width}-${n.name.toLowerCase()}-${tag}.png`, clip: { x: Math.max(0, n.x - 22), y: n.y - 21, width: n.width + 44, height: n.height + 42 } });
  // every other zoom stop, and ten members' lanes
  await push(tenUrl);
  await p.waitForFunction(() => document.querySelectorAll('.flow-map .train').length === 10);
  await p.waitForTimeout(600);
  await look('ten members');
  for (let last = (await viewOf(p)).scale;;) {
    await press(p, '+');
    const { scale } = await viewOf(p);
    if (scale === last) break;
    last = scale;
    await look('ten members');
  }
  await press(p, 'Home');
  await p.waitForTimeout(400);
  await look('ten members', phone);
  // each station's own panel, on the phone's whole map with ten members
  const painted = new Set();
  if (phone) for (let i = 0; i < 9; i++) {
    await close();
    await middle(i);
    await details(i);
    for (const name of await look(`station ${i} open, ten members`, true)) painted.add(name);
  }
  if (phone && !before) assert.equal([...painted].filter(n => n !== 'PM').length, 9, `${say}: only ${[...painted].join(', ')} were seen whole`);
  await p.context().close();
}
const done = await Promise.allSettled(views.map(view));
for (const [i, r] of done.entries()) if (r.status === 'rejected') { console.error('FAIL', views[i].join(' '), r.reason.message); process.exitCode = 1; }
await Promise.all(Object.values(engines).map(b => b.close()));
for (const server of servers) server.kill();
if (before && !faults) { console.error('FAIL the base shows no fault: this check proves nothing'); process.exitCode = 1; }
console.log(tag, process.exitCode ? 'FAILED' : 'ok', faults, 'faults');
