// T901: Arrange's bigger canvas and closer stops on the Flow map. Run from board/ on the PC (t901-pc.sh):
//   node e2e/t901.mjs <main's dist> <before|after|both|check> [the only pictures to take, by name, with commas]
// `before`: main's pictures. `after`: this branch's, and the checks. `both`: those two. `check`: the checks, no pictures.
// Pictures, dark, 1440x900: {default,arrange,far,close}-1440-{before,after}.png, and this branch's alone wide-1440.png,
// names-1440.png and a pan from there to the far corner, pan-{1,2,3,4}.png.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import { chromium } from 'playwright-core';
import { board, key, ringOf, show, viewOf } from './flow-lib.mjs';

const [, , dist, mode = 'both', only = ''] = process.argv, out = process.env.HEAVY_OUT, before = mode === 'before' || mode === 'both', after = mode !== 'before', pictures = mode !== 'check';
const many = (n, stage, from, held) => Array.from({ length: n }, (_, i) => [stage, held ? undefined : 'eng' + (from + i), held]);
const state = board([...many(5, 'building', 1), ...many(2, 'review', 8), ['review', undefined, 'pm'], ...many(2, 'checks', 10), ...many(4, 'landing', 12)]), servers = [];
state.pm ??= null;
const file = `${out}/t901-state.json`;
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
const put = moved => TODAY.map((p, i) => moved[i] ?? p);
const CORNER = [2904, 1608];
/** A composition of the whole field, Landing CI in its far corner. */
const WIDE = [[104,200],[504,200],[1304,200],[2104,200],CORNER,[2104,1608],[1304,1608],[1304,1000],[504,1000]];
/** Deploy and Prod as near each other as main lets them. */
const NEAR = put({ 7: [248, 488] });
async function open(url, places) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark', reducedMotion: 'reduce' });
  const p = await context.newPage();
  p.setDefaultTimeout(10000);
  p.on('pageerror', e => { failed++; console.log(`FAIL page error: ${e.message}`); });
  await p.clock.setFixedTime(new Date(state.recordedAt));
  if (places) await p.addInitScript(places => { if (!sessionStorage.kept) { localStorage.setItem('rm-flow-stations', places); sessionStorage.kept = 1; } }, JSON.stringify(places));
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
const shoot = (p, name) => pictures && (!only || only.split(',').includes(name)) ? p.screenshot({ path: `${out}/${name}.png` }) : undefined;
const arrange = p => p.getByRole('button', { name: 'Arrange', exact: true }).click();
const words = p => p.locator('.flow-arrange [role=status]').textContent();
const kept = p => p.evaluate(() => JSON.parse(localStorage.getItem('rm-flow-stations')));
/** A point of the map in the window. */
const windowOf = (p, at) => p.locator('.flow-map > svg > g').evaluate((g, [x, y]) => { const m = g.getScreenCTM(); return [m.a * x + m.e, m.d * y + m.f]; }, at);
/** Takes a station to a point of the map, and holds it there until `drop`. */
async function take(p, station, to) {
  const end = await windowOf(p, to);
  await p.mouse.move(...await ringOf(p, station));
  await p.mouse.down();
  await p.mouse.move(...end, { steps: 12 });
  await p.waitForTimeout(150);
}
const drop = async p => { await p.mouse.up(); await p.mouse.move(5, 5); await p.waitForTimeout(700); };

/** The pictures main has too. */
async function pairs(url, name) {
  const [p, near] = await Promise.all([open(url), open(url, NEAR)]);
  await shoot(p, 'default-1440-' + name);
  await arrange(p);
  await p.mouse.move(5, 5);
  await p.waitForTimeout(300);
  await shoot(p, 'arrange-1440-' + name);
  await key(p, '-');
  await p.waitForTimeout(600);
  await take(p, 4, [2008, 344]);
  await drop(p);
  await shoot(p, 'far-1440-' + name);
  const loaded = [await ringOf(near, 7), await windowOf(near, NEAR[7])]; // an older save, before it's touched
  await arrange(near);
  await take(near, 7, [200, 488]);
  const said = await words(near);
  await shoot(near, 'close-1440-' + name);
  await drop(near);
  return { p, near, said, loaded };
}
/** The names and captions that lie on each other or on a stop's ring, as drawn, and the widest one in map units. */
const clashes = p => p.evaluate(() => {
  const stops = [...document.querySelectorAll('.flow-map .stop')].map(g => ({ name: g.querySelector('.station-label > text').textContent, ring: g.querySelector('.ring').getBoundingClientRect(),
    texts: [...g.querySelectorAll('.station-label > text')].filter(t => t.textContent).map(t => ({ said: t.textContent, box: t.getBoundingClientRect() })) }));
  const meet = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;
  const bad = [], unit = document.querySelector('.flow-map > svg > g').getScreenCTM().a;
  for (const [i, s] of stops.entries()) for (const t of s.texts) for (const [k, o] of stops.entries()) if (k !== i) {
    if (meet(t.box, o.ring)) bad.push(`"${t.said}" on ${o.name}'s ring`);
    if (k > i) for (const u of o.texts) if (meet(t.box, u.box)) bad.push(`"${t.said}" on "${u.said}"`);
  }
  return { bad, widest: Math.round(Math.max(...stops.flatMap(s => s.texts.map(t => t.box.width))) / unit) };
});

try {
  if (before) console.log('main says of the close pair: ' + (await pairs(main, 'before')).said);
  if (after) await (await import('./t901-checks.mjs')).checks({ pairs, open, mine, check, shoot, arrange, take, drop, words, kept, windowOf, ringOf, viewOf, key, clashes, assert, ready, WIDE, CORNER, TODAY, put });
} finally { await browser.close(); for (const s of servers) s.kill(); }
console.log(failed ? `${failed} FAILED` : 'all ok');
process.exitCode = failed ? 1 : 0;
