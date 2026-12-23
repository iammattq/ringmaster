// T828: a tap or a click on a card on the Flow map holds its kanban face open, and one on the face opens its details;
// closing them leaves the map where it was. A drag, a pinch and Ctrl and the wheel that set out from the face move the map.
// A stuck card whose member has left opens a small dialog that says why it stopped, from the map and from the Kanban.
// 390×844 by touch and 1440×900 by mouse, side by side; Chromium. Run from board/ after pnpm build, on the PC (t828-pc.sh).
// `--before` (FIXTURE_DIST: main's build) presses the same things, says what opened and takes the before frames. Frames,
// dark, each -{390,1440}-{before,after}:
//   tap       a Review chip, pressed (a ring marks where)
//   kanban    the stuck card, pressed on the Kanban
// and, after only: details (the held face, pressed), stuck (the stuck card's details, from the map)
// SHOTS: only those, "tap-390 details-390"
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { board, centre, look, show, viewOf } from './flow-lib.mjs';

const out = process.env.HEAVY_OUT;
const only = process.env.SHOTS?.split(' ');
const before = process.argv.includes('--before'), tag = before ? 'before' : 'after';
// T780's member, eng2, has left it blocked; T783's, eng7, left with its checks failed; the PM alone has T782
const s = board([['building', 'eng1'], ['building', 'eng2'], ['review', 'eng5'], ['review', undefined, 'pm'], ['checks', 'eng7']]);
const ago = minutes => new Date(Date.parse(s.recordedAt) - minutes * 60000).toISOString();
const words = 'needs the sign-in key for the test account';
s.progress.facts = { T781: { doneAt: ago(8) }, T782: { doneAt: ago(12) }, T783: { doneAt: ago(30), at: ago(6) } };
s.progress.stages.T783.checks = { state: 'failed' };
s.waiting = { eng2: { kind: 'blocked', text: words, at: ago(12) } };
s.inbox = {};
s.work.people = [s.work.people[0], ...[['eng1', 'T779'], ['eng5', 'T781']].map(([who, id]) => ({ who, now: `${id}: ${s.progress.started.find(t => t.id === id).text}`, since: ago(20), next: [] }))];
s.watch.people = { eng1: { state: 'active', lastSeen: ago(1), alive: true }, eng5: { state: 'active', lastSeen: ago(1), alive: true } };
const title = id => s.progress.started.find(t => t.id === id).text;

const file = `${out}/t828-${tag}.json`;
fs.writeFileSync(file, JSON.stringify(s));
const server = spawn(process.execPath, ['e2e/fixture-server.mjs'], { stdio: ['pipe', 'pipe', 'inherit'], env: { ...process.env, FIXTURE_STATE: file, FIXTURE_NOW: s.recordedAt } });
const url = String((await once(server.stdout, 'data'))[0]).match(/http:\S+/)[0];
fs.rmSync(file);
const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(x => x && fs.existsSync(x));
const browser = await chromium.launch({ executablePath });

async function run(width) {
  const phone = width === 390, height = phone ? 844 : 900;
  const context = await browser.newContext({ viewport: { width, height }, isMobile: phone, hasTouch: phone, colorScheme: 'dark' });
  const p = await context.newPage(), cdp = await context.newCDPSession(p);
  p.setDefaultTimeout(10000);
  p.on('pageerror', e => { console.error(e); process.exitCode = 1; });
  await p.clock.setFixedTime(new Date(s.recordedAt));
  await p.route('**/api/flow*', r => r.fulfill({ json: { cards: {}, last: null } }));
  await p.goto(url + '/?mode=dark&tab=project', { waitUntil: 'networkidle' });
  await p.waitForSelector('#rm-startup', { state: 'detached' });
  const wait = ms => p.waitForTimeout(ms), say = (...text) => console.log(tag, width, ...text);
  const press = ([x, y]) => phone ? p.touchscreen.tap(x, y) : p.mouse.click(x, y);
  const middle = async l => { const b = await l.boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };
  const dialog = p.locator('[role="dialog"][aria-modal="true"]'), face = p.locator('[data-flow-pinned]');
  const shot = name => (!only || only.includes(`${name}-${width}`)) && p.screenshot({ path: `${out}/${name}-${width}-${tag}.png` });
  const opened = async () => await dialog.count() ? 'dialog: ' + (await dialog.innerText()).replace(/\s+/g, ' ').slice(0, 90) : await face.count() ? 'face: ' + await face.getAttribute('data-flow-pinned')
    : await p.locator('.flow-panel').count() ? 'station details' : 'nothing';
  const shut = async () => { await p.keyboard.press('Escape'); await dialog.waitFor({ state: 'detached' }); await p.evaluate(() => document.activeElement?.blur()); await wait(200); };

  // the Kanban's stuck card, its member gone
  await show(p, 'Kanban');
  const alone = p.locator('[data-alone="T780"]');
  await alone.evaluate(e => e.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' }));
  await wait(700);
  await press(await middle(alone));
  await wait(900);
  say('the Kanban\'s T780 opens', await opened());
  await shot('kanban');
  const stopped = async (id, reason) => {
    const text = await dialog.innerText();
    assert.ok(text.includes(id) && text.includes(title(id)), `${width}: ${id}'s dialog says ${text}`);
    assert.equal(await dialog.locator('[data-stopped] > p').first().textContent(), reason, `${width}: ${id}'s stopped box`);
  };
  if (!before) { await stopped('T780', 'eng2 blocked · ' + words); await shut(); }

  await show(p, 'Flow');
  await p.waitForSelector('.flow-map .stop');
  await wait(3000);
  const chip = id => p.locator(`.flow-map :is(.train, .lane-chip) [data-chip="${id}"] > rect`);
  const see = async (id, station) => { await look(p, station, 2.9); await centre(p, chip(id)); await wait(500); };
  const holdOpen = async id => {
    await press(await middle(chip(id)));
    await face.waitFor();
    await wait(300);
    assert.equal(await opened(), 'face: ' + id, `${width}`);
    return middle(face);
  };

  // a Review chip, its member live
  await see('T781', 2);
  const rest = await viewOf(p), at = await middle(chip('T781'));
  await p.evaluate(([x, y]) => { const e = document.createElement('i'); e.id = 'finger'; e.style.cssText = `position:fixed;left:${x - 16}px;top:${y - 16}px;width:32px;height:32px;border:2px solid #fff;border-radius:50%;z-index:99999;pointer-events:none`; document.body.append(e); }, at);
  await press(at);
  await wait(1000);
  say('Review\'s T781 opens', await opened());
  await shot('tap');
  await p.evaluate(() => document.getElementById('finger').remove());
  if (before) return context.close();
  assert.equal(await opened(), 'face: T781');
  const said = await face.innerText();
  assert.ok(said.includes('T781') && said.includes(title('T781')), `${width}: the face says ${said}`);
  const b = await face.boundingBox();
  assert.ok(b.x >= 0 && b.x + b.width <= width && b.y >= 0 && b.y + b.height <= height, `${width}: the face is off the screen`);
  assert.deepEqual(await viewOf(p), rest, `${width}: the press moved the map`);
  // how much of its neighbour the face hides
  say('the face hides', JSON.stringify(await p.evaluate(() => {
    const f = document.querySelector('[data-flow-pinned]').getBoundingClientRect(), chip = document.querySelector('.flow-map :is(.train, .lane-chip) [data-chip="T782"]');
    const hid = e => { const r = e.getBoundingClientRect(); return Math.round(100 * Math.max(0, Math.min(r.right, f.right) - Math.max(r.left, f.left)) * Math.max(0, Math.min(r.bottom, f.bottom) - Math.max(r.top, f.top)) / (r.width * r.height)) + '%'; };
    return { chip: hid(chip.querySelector('rect')), PM: hid(chip.querySelector('.who')) };
  })), 'of T782');
  // a second press on the chip puts it away; the face again, and its details
  await press(at);
  await wait(300);
  assert.equal(await opened(), 'nothing', `${width}: the second press`);
  await press(await holdOpen('T781'));
  await dialog.waitFor();
  await wait(700);
  const text = await dialog.innerText();
  assert.ok(text.includes('T781') && text.includes(title('T781')), `${width}: its details say ${text}`);
  assert.equal(await face.count(), 0);
  await shot('details');
  await shut();
  assert.deepEqual(await viewOf(p), rest, `${width}: closing the details moved the map`);
  say('the face opens T781\'s details; the map stays');

  // the stuck cards whose members have left, and one nobody has
  for (const [id, station, reason] of [['T780', 1, 'eng2 blocked · ' + words], ['T783', 3, 'PR checks failed'], ['T782', 2]]) {
    await see(id, station);
    const was = await viewOf(p);
    await press(await holdOpen(id));
    await dialog.waitFor();
    await wait(700);
    if (reason) await stopped(id, reason);
    else assert.ok((await dialog.innerText()).includes(title(id)) && !await dialog.locator('[data-stopped]').count(), `${width}: ${id}'s dialog`);
    if (id === 'T780') await shot('stuck');
    await shut();
    assert.deepEqual(await viewOf(p), was, `${width}: ${id}'s details moved the map`);
  }
  say('T780 and T783 say why they stopped, T782 has no stopped box; the map stays');

  // gestures that set out from the face
  const touch = (type, points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], id) => ({ x, y, id: id + 1 })) });
  const page = () => p.evaluate(() => [scrollX, scrollY, visualViewport.scale, devicePixelRatio]);
  const still = await page();
  const gesture = async (name, act, ok) => {
    await see('T781', 2);
    const was = await viewOf(p), [x, y] = await holdOpen('T781');
    await act(x, y);
    await wait(500);
    const now = await viewOf(p), moved = { x: Math.round(now.x - was.x), y: Math.round(now.y - was.y), scale: +(now.scale / was.scale).toFixed(2) };
    assert.ok(ok(moved), `${width}: ${name} on the face moved the map ${JSON.stringify(moved)}`);
    assert.equal(await opened(), 'nothing', `${width}: after ${name}`);
    assert.deepEqual(await page(), still, `${width}: ${name} moved the page`);
    say(name, 'from the face moves the map', JSON.stringify(moved));
  };
  if (phone) {
    await gesture('a drag', async (x, y) => { await touch('touchStart', [[x, y]]); for (let i = 1; i <= 8; i++) { await touch('touchMove', [[x + i * 8, y - i * 8]]); await wait(16); } await touch('touchEnd', []); }, m => m.x > 5 && m.y < -5 && m.scale === 1);
    await gesture('a pinch', async (x, y) => { await touch('touchStart', [[x - 30, y], [x + 30, y]]); for (let i = 1; i <= 8; i++) { await touch('touchMove', [[x - 30 + i * 2, y], [x + 30 - i * 2, y]]); await wait(16); } await touch('touchEnd', []); }, m => m.scale < .7);
  } else {
    await gesture('a drag', async (x, y) => { await p.mouse.move(x, y); await p.mouse.down(); for (let i = 1; i <= 8; i++) await p.mouse.move(x + i * 8, y - i * 8); await p.mouse.up(); }, m => m.x > 5 && m.y < -5 && m.scale === 1);
    await gesture('Ctrl and the wheel', async (x, y) => { await p.mouse.move(x, y); await p.keyboard.down('Control'); await p.mouse.wheel(0, 40); await wait(50); await p.mouse.wheel(0, 40); await p.keyboard.up('Control'); }, m => m.scale < .7);
  }
  await context.close();
}

try {
  const runs = await Promise.allSettled([390, 1440].map(run));
  for (const r of runs) if (r.reason) { console.error(r.reason); process.exitCode = 1; }
} finally {
  await browser.close();
  server.kill();
}
