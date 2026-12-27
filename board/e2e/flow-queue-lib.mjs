// What the browser checks of the Flow map's lists share (t1051.mjs, t1059.mjs, t1064.mjs): a made-up queue served as a board, a page
// open on its map with presses, drags and pinches by mouse or finger, a clip of it, and the run of the checks. Run from board/ on
// the PC. Flags: --shots, --clips, --before (main's page, from FIXTURE_DIST), --only=a,b (the names that start so).
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { queueCards } from '../../core/board/pool-why.mjs';

const flag = f => process.argv.includes(f);
export const before = flag('--before'), side = before ? 'before' : 'after';
const only = process.argv.find(a => a.startsWith('--only='))?.slice(7).split(','), picked = n => !only || only.some(o => n.startsWith(o));
const tmp = fs.mkdtempSync((process.env.TMPDIR ?? '/tmp') + '/queue-'), out = process.env.HEAVY_OUT ?? tmp;
export const pause = ms => new Promise(r => setTimeout(r, ms));

const state = JSON.parse(fs.readFileSync('e2e/fixture/ideas-chat.json', 'utf8'));
state.project.name = state.projects[0].name = 'sample-app';
/** The time `m` minutes before the board's own now, and a hold made an hour ago. */
export const at = m => new Date(Date.parse(state.recordedAt) - m * 60_000).toISOString();
export const held = (reason, rest = {}) => ({ reason, at: at(60), ...rest });
/** The board: `queue` is [id, minutes queued, its words, its hold, its brief's title] each, `stages` the cards taken, and any queued one another waits for, `asks` what waits for the designer, `more(state)` the rest of it. */
export function sample({ queue, stages, asks, releases, more }) {
  state.next = queue.map(([id, m, text, hold]) => ({ id, text, at: at(m), category: 'feature', ...(hold && { hold }) }));
  state.taken = Object.keys(stages).filter(id => !queue.some(q => q[0] === id)).map(id => ({ id, text: 'Sample ' + id, at: at(3000) }));
  state.queue.decide = asks.map(([id, title]) => ({ id, title, q: 'Warm or cool.', rec: 'Warm', options: ['Warm', 'Cool'], asked: at(60) }));
  const members = {}; for (const [id, { who }] of Object.entries(stages)) if (who) members[who] = [id];
  state.progress = { ...state.progress, started: state.taken, members, stages };
  if (releases) state.releases = { ...state.releases, versions: releases };
  state.queueCards = queueCards(state.next, state.queue.decide, { taken: state.taken, stages }, Object.fromEntries(queue.flatMap(([id, , , , title]) => (title ? [[id, title]] : []))));
  if (more) Object.assign(state, more(state));
}

const bad = [];
let browser, server, url, history;
async function start(cards) {
  history = { last: null, cards };
  const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
  browser = await chromium.launch({ executablePath });
  const file = `${tmp}/board.json`;
  fs.writeFileSync(file, JSON.stringify(state));
  server = spawn(process.execPath, ['e2e/fixture-server.mjs'], { env: { ...process.env, FIXTURE_STATE: file, FIXTURE_NOW: state.recordedAt, FIXTURE_PULSE_MS: '0' }, stdio: ['ignore', 'pipe', 'inherit'] });
  url = String((await once(server.stdout, 'data'))[0]).match(/http:\S+/)[0];
}

export const PANEL = '.flow-panel', DIALOG = '[role=dialog]:not(.fy-floating, [data-fab-content])';
export async function open(width, mode, { motion = false, high = 0 } = {}) {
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
export const title = p => p.evaluate(() => document.querySelector('.flow-panel h2')?.textContent ?? null);
export const view = p => p.evaluate(() => document.querySelector('.flow-map > svg > g').getAttribute('transform'));
/** A spot on the canvas with nothing of the map, the details or the bar within a finger of it. */
const bare = (p, low) => p.evaluate(low => {
  const map = document.querySelector('.flow-map').getBoundingClientRect(), svg = document.querySelector('.flow-map > svg'), R = 34;
  const clear = (x, y) => [[0, 0], [R, 0], [-R, 0], [0, R], [0, -R], [R, R], [-R, -R], [R, -R], [-R, R]].every(([dx, dy]) => document.elementFromPoint(x + dx, y + dy) === svg);
  const from = map.top + 60, to = Math.min(map.bottom, innerHeight) - 90;
  for (let d = 0; d < to - from; d += 12) for (const y of [low ? to - d : from + d]) for (let x = map.left + 40; x < map.right - 40; x += 12) if (clear(x, y)) return [x, y];
  return null;
}, low);
export const spot = async (p, low = false) => { const b = await bare(p, low); assert.ok(b, 'there is empty canvas to press'); return b; };

/** Records the page while `act` runs. */
export async function clip(s, name, act) {
  const to = path.join(tmp, name), got = []; fs.mkdirSync(to);
  s.cdp.on('Page.screencastFrame', f => { const png = `${to}/${String(got.length).padStart(4, '0')}.png`; fs.writeFileSync(png, Buffer.from(f.data, 'base64')); got.push([png, f.metadata.timestamp]); void s.cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }); });
  await s.cdp.send('Page.startScreencast', { format: 'png' }); await pause(800); await act(); await pause(1200); await s.cdp.send('Page.stopScreencast');
  const end = got.at(-1)[1] + 1;
  fs.writeFileSync(`${to}/list`, got.map(([f, t], n) => `file '${f}'\nduration ${Math.max(0.01, (got[n + 1]?.[1] ?? end) - t).toFixed(3)}`).join('\n') + `\nfile '${got.at(-1)[0]}'\n`);
  const r = spawnSync('ffmpeg', ['-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', `${to}/list`, '-vf', 'fps=60,scale=trunc(iw/2)*2:trunc(ih/2)*2', '-pix_fmt', 'yuv420p', '-crf', '20', '-movflags', '+faststart', `${out}/${name}.mp4`], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr ?? String(r.error));
}
const each = async (list, n, f) => { const left = [...list]; await Promise.all(Array.from({ length: n }, async () => { for (let x; (x = left.shift());) try { await f(x); } catch (e) { bad.push(`${x[0]}: ${e.message.split('\n').slice(0, 12).join(' | ').slice(0, 1500)}`); } })); };

/** The checks, or with --shots the pictures, or with --clips the clips: { name: f(say) } each. `histories`: each card's history. */
export async function run({ checks, shots = {}, clips = {}, histories = {} }) {
  try {
    await start(histories);
    const kind = flag('--shots') ? shots : flag('--clips') ? clips : checks;
    await each(Object.entries(kind).filter(([n]) => picked(n)), 5, async ([n, f]) => { const said = []; try { await f(x => said.push(`     ${x}`)); said.unshift(`ok   ${n}`); } catch (e) { said.unshift(`FAIL ${n}`); throw e; } finally { console.log(said.join('\n')); } });
    if (bad.length) { console.log(`\n${side}: ${bad.length} wrong\n${bad.map(b => '  ' + b).join('\n')}`); process.exitCode = 1; }
  } finally { await browser?.close(); server?.kill(); fs.rmSync(tmp, { recursive: true, force: true }); }
}
/** A picture of the page as it is, <name>-<width>-<mode>-{before,after}.png. */
export const shoot = async (s, name) => { if (!s.phone) await s.p.mouse.move(2, 2); await pause(300); await s.p.screenshot({ path: `${out}/${name}-${s.width}-${s.mode}-${side}.png`, animations: 'disabled', caret: 'hide' }); };
