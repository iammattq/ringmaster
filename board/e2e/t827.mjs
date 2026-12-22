// T827: a tap or a click on any card on a Flow lane opens that card, on the whole map (a small car) and zoomed in (a
// chip), up to 16 px off its middle: its dialog, or its preview pinned where its member has finished and the board has no
// dialog for it. On the empty line it opens the station's details; a drag that sets out from a card pans and opens nothing.
// Chromium and WebKit, 390×844 by touch and 1440×900 by mouse, a page for each scale, all at once. Playwright can't move a
// finger in WebKit: there the drags are the events Safari sends, made by hand (as T831's check does).
// Run from board/ after pnpm build, on the PC (t827-pc.sh). `--before` (FIXTURE_DIST: the base's build) only says what each
// tap opens there, and takes the before frame. NOPICS=1 takes none. `--engine=webkit` and `--width=390` run one engine, one width.
import { chromium, devices, webkit } from 'playwright-core';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { board, key, show, viewOf } from './flow-lib.mjs';

const out = process.env.HEAVY_OUT;
const before = process.argv.includes('--before'), tag = before ? 'before' : 'after';
const only = process.argv.find(a => a.startsWith('--engine='))?.slice(9);
const wide = +(process.argv.find(a => a.startsWith('--width='))?.slice(8) ?? 0);
const file = `${out}/t827-${only ?? 'all'}-${wide || 'all'}-${tag}.json`;
const cards = [['building', 'eng1'], ['building', 'eng2'], ['building', 'eng3'], ['review', 'eng5'], ['review', undefined, 'pm'],
  ['review', 'eng6', 'you'], ['checks', 'eng7'], ['checks', 'eng8'], ['landing', 'eng9']];
const stationOf = { building: 1, review: 2, checks: 3, landing: 4 };
// as on a real board: some cards' members have finished (T782, T786), and nobody has T783
const gone = ['T782', 'T783', 'T786'];
const ids = cards.map(([stage], i) => ({ id: 'T' + (779 + i), station: stationOf[stage] })).map(c => ({ ...c, want: (gone.includes(c.id) ? 'preview ' : 'dialog ') + c.id }));
const names = { 1: 'Building', 2: 'Review', 3: 'PR checks', 4: 'Landing CI' };
const state = board(cards), at = state.recordedAt;
for (const [i, [, who]] of cards.entries()) if (who && !gone.includes(ids[i].id) && !state.work.people.some(x => x.who === who))
  state.work.people.push({ who, now: `${ids[i].id} Sample card`, since: at, next: [] });
fs.writeFileSync(file, JSON.stringify(state));
const server = spawn(process.execPath, ['e2e/fixture-server.mjs'], { env: { ...process.env, FIXTURE_STATE: file } });
server.stderr.pipe(process.stderr);
const url = String((await once(server.stdout, 'data'))[0]).match(/http:\S+/)[0];
fs.rmSync(file);
const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(x => x && fs.existsSync(x));

/** WebKit's finger: the pointer and touch events Safari sends for it. */
const finger = () => {
  Element.prototype.setPointerCapture = () => {}; // no real finger to hold
  let on = null;
  window.__touch = (type, [point]) => {
    on ??= document.elementFromPoint(...point);
    const [clientX, clientY] = point ?? window.__last;
    window.__last = [clientX, clientY];
    const name = { touchStart: 'pointerdown', touchMove: 'pointermove', touchEnd: 'pointerup' }[type];
    on.dispatchEvent(new PointerEvent(name, { clientX, clientY, pointerId: 90, isPrimary: true, pointerType: 'touch', bubbles: true, cancelable: true }));
    const e = new Event(type.toLowerCase(), { bubbles: true, cancelable: true });
    Object.defineProperty(e, 'touches', { value: point ? [{ target: on, clientX, clientY, identifier: 0 }] : [] });
    on.dispatchEvent(e);
    if (!point) on = null;
  };
};

async function run(name, engine, width, scale) {
  const phone = width === 390, height = phone ? 844 : 900, who = `${name} ${width} at ${Math.round(scale * 100)}%`;
  const safari = phone && name === 'webkit'; // no wheel there: the buttons' stops, and a finger to pan
  const { defaultBrowserType, ...iphone } = devices['iPhone 13'];
  const context = await engine.newContext({ ...(safari ? iphone : { isMobile: phone, hasTouch: phone }), viewport: { width, height }, screen: { width, height },
    deviceScaleFactor: phone ? 2 : 1, colorScheme: 'dark', serviceWorkers: 'block' });
  const lines = [], wrong = [];
  const say = text => lines.push(`${tag} ${who} ${text}`);
  const p = await context.newPage();
  p.setDefaultTimeout(20000);
  p.on('pageerror', e => { say('page error: ' + e); wrong.push('page error'); });
  await p.addInitScript(() => addEventListener('click', e => { window.__hit = `${e.target.tagName}.${e.target.getAttribute('class')} at ${e.clientX},${e.clientY}`; }, true));
  // what happened last, for a press that opens the wrong thing: clicks, Escape, dialogs and previews as they come and go
  await p.addInitScript(() => {
    const log = window.__log = [], t = () => Math.round(performance.now()), note = text => { log.push(t() + ' ' + text); if (log.length > 40) log.shift(); };
    for (const type of ['pointerdown', 'pointerup', 'click', 'keydown']) addEventListener(type, e => note(`${type} ${e.key ?? ''} ${e.target.tagName}.${String(e.target.getAttribute?.('class')).slice(0, 24)} ${e.clientX ?? ''},${e.clientY ?? ''} made ${Math.round(e.timeStamp)}`), true);
    let was = '';
    new MutationObserver(() => {
      const now = [...document.querySelectorAll('[role="dialog"]:not([inert]), [data-flow-pinned], [data-flow-peek]')].map(e => e.dataset.flowPinned ? 'pinned ' + e.dataset.flowPinned : e.dataset.flowPeek ? 'peek ' + e.dataset.flowPeek : 'dialog ' + (e.textContent.match(/T\d+/)?.[0] ?? '?')).join(' + ');
      if (now !== was) note(`shows ${was = now}`);
    }).observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ['role', 'inert'] });
  });
  if (safari) await p.addInitScript(finger);
  await p.route('**/api/flow*', r => r.fulfill({ json: { cards: {}, last: null } }));
  await p.goto(url + '/?mode=dark&tab=project', { waitUntil: 'networkidle' });
  await p.waitForSelector('#rm-startup', { state: 'detached' });
  await show(p, 'Flow');
  await p.waitForSelector('.flow-map .stop');
  const wait = ms => p.waitForTimeout(ms);
  await wait(6000); // Building's trains have arrived
  const cdp = name === 'chromium' ? await context.newCDPSession(p) : null;
  const touch = (type, points) => cdp ? cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], id) => ({ x, y, id: id + 1 })) })
    : p.evaluate(([t, q]) => window.__touch(t, q), [type, points]);
  const drag = async (from, by, finger = phone) => {
    if (finger) { await touch('touchStart', [from]); for (let i = 1; i <= 8; i++) await touch('touchMove', [[from[0] + by[0] * i / 8, from[1] + by[1] * i / 8]]); await touch('touchEnd', []); }
    else { await p.mouse.move(...from); await p.mouse.down(); for (let i = 1; i <= 8; i++) await p.mouse.move(from[0] + by[0] * i / 8, from[1] + by[1] * i / 8); await p.mouse.up(); }
    await wait(400);
  };
  const chip = id => p.locator(`.flow-map :is(.train, .lane-chip) [data-chip="${id}"] > rect`);
  const middle = async id => { const b = await chip(id).boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };
  const press = at => phone ? p.touchscreen.tap(...at) : p.mouse.click(...at);
  /** Drags a card to the middle of the map, until it is there or the map's end stops it. Never by a few px: such a drag is
   *  a click on the card under it (flow-lib's `centre` ends in one). */
  const centre = async id => {
    const mid = phone ? [195, 420] : [719, 490], most = phone ? 150 : 300;
    for (let k = 0, was; k < 40; k++) {
      const now = await middle(id), by = [0, 1].map(i => Math.max(-most, Math.min(most, mid[i] - now[i])));
      if (Math.hypot(...by) < 12 || was && Math.hypot(now[0] - was[0], now[1] - was[1]) < 2) return;
      was = now;
      // the mouse but in Safari's phone: Chromium makes no click of a tap that soon after a swipe
      await drag([mid[0] - by[0] / 2, mid[1] - by[1] / 2], by, safari);
      if (!safari) await p.mouse.move(5, 5);
    }
  };
  /** A point of the canvas clear of the bars, the landing line and +. */
  const clear = ([x, y]) => p.evaluate(([x, y]) => !!document.elementFromPoint(x, y)?.closest('.flow-map > svg'), [x, y]);
  /** What is at a point, and what could hold the map: for a card the check can't get to. */
  const under = async at => JSON.stringify({ at: at.map(Math.round), view: await viewOf(p), ...await p.evaluate(([x, y]) => {
    const e = document.elementFromPoint(x, y), m = document.elementFromPoint(innerWidth / 2, innerHeight / 2), name = e => e && `${e.tagName}.${e.getAttribute('class')}`.slice(0, 80);
    return { there: name(e), middle: name(m), inert: [...document.querySelectorAll('[inert]')].map(name), dialogs: document.querySelectorAll('[role="dialog"]').length, log: window.__log.splice(0) };
  }, at) });
  /** A point of the bare canvas, away from every card, line and station. */
  const empty = () => p.evaluate(() => {
    const svg = document.querySelector('.flow-map > svg');
    for (let y = 230; y < innerHeight - 130; y += 20) for (let x = innerWidth - 30; x > 30; x -= 20)
      if ([[0, 0], [24, 0], [-24, 0], [0, 24], [0, -24]].every(([dx, dy]) => document.elementFromPoint(x + dx, y + dy) === svg) && ![...document.querySelectorAll('.car')].some(c => { const b = c.getBoundingClientRect(); return Math.hypot(Math.max(b.left - x, 0, x - b.right), Math.max(b.top - y, 0, y - b.bottom)) < 40; })) return [x, y];
    return null;
  });
  const look = expected => p.evaluate(id => {
    const dialog = document.querySelector('[role="dialog"]:not([inert])'), pinned = document.querySelector('[data-flow-pinned]'), panel = document.querySelector('.flow-panel h2');
    if (pinned && (dialog || panel)) return 'a preview and more';
    if (pinned) { const b = pinned.getBoundingClientRect(); return b.left < 0 || b.top < 0 || b.right > innerWidth || b.bottom > innerHeight ? 'a preview off the screen' : 'preview ' + pinned.dataset.flowPinned; }
    return dialog ? 'dialog ' + (id && dialog.textContent.includes(id) ? id : dialog.textContent.slice(0, 60)) : panel ? 'station ' + panel.textContent : 'nothing';
  }, expected);
  /** What a press opened: a card's dialog, its preview, a station's details or nothing. */
  async function opened(act, id) {
    const rest = await viewOf(p);
    await act();
    let seen = 'nothing';
    for (let t = 0; t < 1200 && seen === 'nothing'; t += 100) { await wait(100); seen = await look(id); }
    await wait(250); // a dialog's words come with it, and the map would have moved
    if (seen.startsWith('dialog')) seen = await look(id);
    const now = await viewOf(p);
    return { seen, moved: Math.hypot(now.x - rest.x, now.y - rest.y) > .01 || now.scale !== rest.scale };
  }
  async function shut() {
    if (await p.locator('.flow-panel').count()) await p.locator('.flow-close').evaluate(e => e.click());
    if (await p.locator('[role="dialog"]:not([inert]), [data-flow-pinned]').count()) await p.keyboard.press('Escape');
    await p.waitForFunction(() => !document.querySelector('[role="dialog"]:not([inert]), .flow-panel, [data-flow-pinned]'));
    // Escape gives the focus back as a key does, which opens the chip's preview: over the map, it would take the next swipe
    await p.evaluate(() => document.activeElement?.blur());
    // a click on a held preview leaves the mouse on the map under it: over another card's chip, that one's hover preview comes
    if (!phone) {
      await wait(300);
      const under = await p.evaluate(() => document.querySelector('[data-flow-peek]')?.dataset.flowPeek);
      if (under) say(`the mouse rests on ${under}: its hover preview`);
      await p.mouse.move(5, 5);
    }
    await p.waitForFunction(() => !document.querySelector('[data-flow-peek]'));
    await wait(100);
  }
  async function expect(what, act, want, keep) {
    const { seen, moved } = await opened(act, want.match(/T\d+/)?.[0]), fine = seen === want && !moved;
    const hit = fine ? '' : await p.evaluate(() => window.__hit);
    say(`${what}: ${seen}${moved ? ', and the map moved' : ''}${fine ? '' : ` (should be ${want}; the click was ${hit})`}`);
    if (!fine) { wrong.push(what); say('  before that: ' + await p.evaluate(() => window.__log.splice(0).join(' | '))); }
    if (!keep) await shut();
  }
  try {
    if (safari) for (let k = 0; k < { 1: 0, 1.7: 1, 2.8: 2 }[scale]; k++) { await key(p, '+'); await wait(600); }
    else {
      await p.mouse.move(width / 2, 400);
      await p.keyboard.down('Control');
      // a busy machine loses a step now and then: what is left is read off the map
      for (let k = 0, left; k < 12 && (left = 100 * Math.log(scale / (await viewOf(p)).scale), Math.abs(left) > 1); k++) { await p.mouse.wheel(0, -Math.max(-40, Math.min(40, left))); await wait(200); }
      await p.keyboard.up('Control');
      await wait(300);
    }
    const got = (await viewOf(p)).scale;
    assert.ok(Math.abs(got / scale - 1) < .03, `${who}: the map is at ${got}`);
    const see = async id => { if (phone || scale > 1) await centre(id); return middle(id); };
    let tried = 0;
    for (const { id, station, want } of ids) {
      const at = await see(id);
      if (!await clear(at)) { say(`${id} is out of reach: ${await under(at)}`); continue; }
      tried++;
      await expect(`${names[station]} ${id}`, () => press(at), want);
      // the lanes either side are nearer across; along its own it is alone
      const off = phone ? [at[0], at[1] + 15] : [at[0] + 15, at[1]];
      if (id === 'T782' || id === 'T784') await expect(`${names[station]} ${id}, 15 px off along its lane`, () => press(off), want);
    }
    if (tried < ids.length) wrong.push(`only ${tried} of ${ids.length} cards tried`);
    // the bare lines, past the cards
    for (const [i, id] of [[1, 'T779'], [2, 'T782'], [3, 'T785'], [4, 'T787']]) {
      await see(id);
      const spots = await p.locator(i === 1 ? '.rail.branch' : `.lane[data-lane="${i}"]`).first().evaluate(e => [.2, .3, .7, .75, .8].map(u => {
        const q = e.getPointAtLength(e.getTotalLength() * u), m = e.getScreenCTM(); return [m.a * q.x + m.e, m.d * q.y + m.f]; }));
      // clear of every card's reach and of the stations' own circles and names
      const bare = [];
      for (const at of spots) if (await p.evaluate(([x, y]) => { const el = document.elementFromPoint(x, y);
        return !!el?.closest('.flow-map > svg') && !el.closest('.stop') && ![...document.querySelectorAll('.car')].some(c => { const b = c.getBoundingClientRect(); return Math.hypot(Math.max(b.left - x, 0, x - b.right), Math.max(b.top - y, 0, y - b.bottom)) < 20; }); }, at)) bare.push(at);
      if (!bare.length) { say(`${names[i]}'s bare line is out of reach`); wrong.push(`${names[i]}'s line not tried`); continue; }
      await expect(`${names[i]}'s empty line`, () => press(bare[0]), 'station ' + names[i]);
    }
    // a drag from a card
    const from = await see('T783'), rest = await viewOf(p);
    await drag(from, [48, -40]);
    const now = await viewOf(p), open = await look();
    const panned = now.x - rest.x > 20 && now.y - rest.y < -15;
    say(`a drag from T783: ${panned ? 'pans' : 'does not pan'}, opens ${open}`);
    if (!panned || open !== 'nothing') { wrong.push('a drag from T783'); await shut(); }
    const to = await see('T783');
    if (phone && cdp) await expect('Review T783 with a wobble', async () => { await touch('touchStart', [to]); await touch('touchMove', [[to[0] + 3, to[1] + 3]]); await touch('touchEnd', []); }, 'preview T783');
    if (!before) {
      // a pinned preview goes on a second tap, a tap away, a tap on it, Escape (the map stays) and a drag
      await expect('T783, for a second tap', () => press(to), 'preview T783', true);
      await expect('the second tap', () => press(to), 'nothing');
      await expect('T783, for a tap away', () => press(to), 'preview T783', true);
      const away = await empty();
      assert.ok(away, 'no bare canvas to tap');
      await expect('a tap away', () => press(away), 'nothing');
      await expect('T783, for a tap on its preview', () => press(to), 'preview T783', true);
      const face = await p.locator('[data-flow-pinned]').boundingBox();
      await expect('a tap on its preview', () => press([face.x + face.width / 2, face.y + face.height / 2]), 'nothing');
      await expect('T783, for Escape', () => press(to), 'preview T783', true);
      await expect('Escape', () => p.keyboard.press('Escape'), 'nothing');
      await expect('T783, for a drag', () => press(to), 'preview T783', true);
      await drag(to, [48, -40]);
      if (await look() !== 'nothing') wrong.push('a drag leaves the preview');
    }
    if (name === 'chromium' && scale === 1) {
      // the pair: the whole map, a finger on a Review car (the ring), and what it opened
      await key(p, 'Home');
      await wait(700);
      const at = await middle('T782');
      await p.evaluate(([x, y]) => { const e = document.createElement('i'); e.id = 'finger'; e.style.cssText = `position:fixed;left:${x - 16}px;top:${y - 16}px;width:32px;height:32px;border:2px solid #fff;border-radius:50%;z-index:99999;pointer-events:none`; document.body.append(e); }, at);
      await press(at);
      await wait(1000);
      if (!process.env.NOPICS && (phone || !before)) await p.screenshot({ path: `${out}/tap-car-${width}-${tag}.png` });
    }
  } catch (e) { say('stopped: ' + e.message); wrong.push('stopped'); }
  await context.close();
  console.log([...lines, `${tag} ${who} ${wrong.length ? wrong.length + ' wrong: ' + wrong.join('; ') : 'ok'}`].join('\n'));
  return wrong.length;
}

const engines = [['chromium', () => chromium.launch({ executablePath })], ['webkit', () => webkit.launch()]].filter(([n]) => !only || n === only);
let bad = 0;
try {
  for (const [name, launch] of engines) {
    const engine = await launch();
    const jobs = [390, 1440].filter(w => !wide || w === wide).flatMap(w => (w === 390 && name === 'webkit' ? [1, 1.7, 2.8] : [.6, 1, 1.35, 1.7, 2.8]).map(scale => run(name, engine, w, scale)));
    bad += (await Promise.all(jobs)).filter(Boolean).length;
    await engine.close();
  }
} finally { server.kill(); }
if (bad && !before) process.exitCode = 1;
console.log(tag, before ? 'logged' : bad ? 'FAILED' : 'ok');
