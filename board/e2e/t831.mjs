// T831: Flow is one fixed canvas. The page never scrolls under it, and a finger, a pinch, a mouse and a wheel move the map
// by exactly their own movement at every scale: each painted frame's place and scale is read off the drawn stations and
// held against the fingers'. Chromium and WebKit, 390×844 (touch) and 1440×900.
// Chromium's fingers are the browser's own (CDP), so it scrolls the page where the page may scroll. Playwright gives
// WebKit no way to move a finger: there the page gets the same pointer and touch events from this script, and its taps, mouse
// and wheel are real.
// Run from board/ after pnpm build, on the PC (t831-pc.sh). `--before` (FIXTURE_DIST: the base's build) measures and takes
// the before frames, and asserts nothing. `--engine=webkit` and `--width=390` run one engine, one width.
import { chromium, devices, webkit } from 'playwright-core';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { board, key, show } from './flow-lib.mjs';

const out = process.env.HEAVY_OUT;
const before = process.argv.includes('--before'), tag = before ? 'before' : 'after';
const only = process.argv.find(a => a.startsWith('--engine='))?.slice(9);
const wide = +(process.argv.find(a => a.startsWith('--width='))?.slice(8) ?? 0);
const part = `${only ?? 'all'}-${wide || 'all'}-${tag}`, file = `${out}/t831-${part}.json`;
fs.writeFileSync(file, JSON.stringify(board([['building', 'eng1'], ['building', 'eng2'], ['building', 'eng3'], ['review', 'eng5'],
  ['review', undefined, 'pm'], ['checks', 'eng7'], ['landing', 'eng9']])));
const server = spawn(process.execPath, ['e2e/fixture-server.mjs'], { env: { ...process.env, FIXTURE_STATE: file } });
server.stderr.pipe(process.stderr);
const url = String((await once(server.stdout, 'data'))[0]).match(/http:\S+/)[0];
fs.rmSync(file);
const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(x => x && fs.existsSync(x));
const log = {};
const ok = (value, what) => { if (before) { if (!value) console.log('  before:', what); } else assert.ok(value, what); };

/** In the page: where the map is drawn, from two stations' rings, and what the fingers did, for each painted frame. */
const inPage = phone => {
  const [a, b] = phone ? [[0, 86, 52], [8, 86, 1516]] : [[0, 104, 312], [4, 1464, 344]];
  const middle = i => { const r = document.querySelector(`[data-station="${i}"] .ring`).getBoundingClientRect(); return [(r.left + r.right) / 2, (r.top + r.bottom) / 2]; };
  window.__map = () => {
    const [x, y] = middle(a[0]), [x2, y2] = middle(b[0]);
    const k = Math.hypot(x2 - x, y2 - y) / Math.hypot(b[1] - a[1], b[2] - a[2]);
    return { x: x - a[1] * k, y: y - a[2] * k, k, page: scrollY };
  };
  // one finger or the mouse by its pointer events, two by their touch events: Chromium keeps a touch's first moves from the
  // touch events, not from the pointer events
  let finger = null, touches = 0;
  const hear = e => {
    if (e.touches) touches = e.touches.length; else if (!e.isPrimary || touches > 1) return;
    const [t, u = t] = e.touches ?? [e];
    if (e.touches && touches < 2) return;
    finger = { x: (t.clientX + u.clientX) / 2, y: (t.clientY + u.clientY) / 2, span: Math.hypot(t.clientX - u.clientX, t.clientY - u.clientY) };
  };
  for (const type of ['pointermove', 'pointerdown', 'touchstart', 'touchmove', 'touchend']) addEventListener(type, hear, { capture: true, passive: true });
  window.__watch = () => {
    const frames = window.__frames = [];
    finger = null;
    window.__on = true;
    const painted = new MessageChannel();
    painted.port1.onmessage = e => { frames.push({ ...e.data, ...window.__map() }); };
    const next = at => { if (!window.__on) return; painted.port2.postMessage({ at, finger }); requestAnimationFrame(next); };
    requestAnimationFrame(next);
  };
  window.__scrolls = () => {
    const page = document.scrollingElement, found = [];
    if (page.scrollHeight !== page.clientHeight) found.push(`the page: ${page.scrollHeight} of ${page.clientHeight}`);
    if (page.scrollWidth !== page.clientWidth) found.push(`the page sideways: ${page.scrollWidth} of ${page.clientWidth}`);
    if (scrollX || scrollY) found.push(`the page is at ${scrollX},${scrollY}`);
    if (Math.abs((visualViewport?.scale ?? 1) - 1) > .001) found.push('the page is zoomed ' + visualViewport.scale);
    for (const e of document.querySelectorAll('.rm-flow, .rm-flow *')) {
      const { overflowX, overflowY } = getComputedStyle(e);
      if (/auto|scroll/.test(overflowX + overflowY) && (e.scrollHeight > e.clientHeight || e.scrollWidth > e.clientWidth)) found.push(`${e.className}: ${e.scrollHeight} of ${e.clientHeight}`);
    }
    return found;
  };
  // WebKit's fingers: the pointer events of the first, the touch events of both, as Safari sends them
  let down = [];
  window.__touch = (type, points) => {
    const was = down, target = was[0]?.target ?? document.elementFromPoint(...points[0]);
    down = points.map(([x, y], i) => ({ target: was[i]?.target ?? document.elementFromPoint(x, y), clientX: x, clientY: y, identifier: i }));
    const [name, all] = type === 'touchStart' ? ['pointerdown', down.slice(was.length)] : type === 'touchMove' ? ['pointermove', down] : ['pointerup', was.slice(down.length)];
    for (const t of all) t.target.dispatchEvent(new PointerEvent(name, { clientX: t.clientX, clientY: t.clientY, pointerId: 90 + t.identifier, isPrimary: !t.identifier, pointerType: 'touch', bubbles: true, cancelable: true }));
    const e = new Event(type.toLowerCase(), { bubbles: true, cancelable: true });
    Object.defineProperty(e, 'touches', { value: down });
    target.dispatchEvent(e);
  };
};

/** The map's movement that isn't the fingers' own, the most in any one frame, in px. Between two frames a point of the map
 *  under the fingers may go as far as they did, or less (a drag not yet a drag, the end of the zoom): anything else counts. */
function astray(frames, point) {
  let most = 0;
  const past = (moved, own) => { const t = own[0] ** 2 + own[1] ** 2; const u = t ? Math.min(1, Math.max(0, (moved[0] * own[0] + moved[1] * own[1]) / t)) : 0; return Math.hypot(moved[0] - own[0] * u, moved[1] - own[1] * u); };
  for (let i = 1; i < frames.length; i++) {
    const [f, g] = [frames[i - 1], frames[i]], on = v => [v.x + point[0] * v.k, v.y + point[1] * v.k], [p, q] = [on(f), on(g)];
    const own = f.finger && g.finger ? [g.finger.x - f.finger.x, g.finger.y - f.finger.y] : [0, 0];
    // a scale's step, as what it does 200 px out
    const grown = Math.log(g.k / f.k) * 200, spread = f.finger?.span && g.finger?.span ? Math.log(g.finger.span / f.finger.span) * 200 : 0;
    most = Math.max(most, past([q[0] - p[0], q[1] - p[1]], own), past([grown, 0], [spread, 0]));
  }
  return +most.toFixed(3);
}

/** How far the map is behind the fingers in the worst painted frame, in px: from where a drag has begun, `slop` px on, the
 *  point under them stays there, and the scale is the one their span asks for, up to its ends. */
function lag(frames, point, slop) {
  const held = frames.filter(f => f.finger), first = held[0], ks = held.map(f => f.k), [least, most] = [Math.min(...ks), Math.max(...ks)];
  let worst = 0;
  for (const f of held) {
    worst = Math.max(worst, Math.hypot(f.x + point[0] * f.k - f.finger.x, f.y + point[1] * f.k - f.finger.y) - slop);
    if (first.finger.span) worst = Math.max(worst, Math.abs(Math.log(f.k / Math.min(most, Math.max(least, first.k * f.finger.span / first.finger.span)))) * 200);
  }
  return +worst.toFixed(3);
}

async function run(name, engine, width) {
  const phone = width === 390, height = phone ? 844 : 900, who = `${name} ${width}`;
  const { defaultBrowserType, ...iphone } = devices['iPhone 13'];
  const context = await engine.newContext({ ...(phone && name === 'webkit' ? iphone : { isMobile: phone, hasTouch: phone }), viewport: { width, height }, screen: { width, height }, deviceScaleFactor: phone ? 2 : 1, colorScheme: 'dark',
    // Playwright's desktop WebKit hangs on the board's service worker, whatever the page shows
    serviceWorkers: 'block' });
  const p = await context.newPage();
  p.setDefaultTimeout(15000);
  p.on('pageerror', e => { console.error(who, e); process.exitCode = 1; });
  p.on('requestfailed', q => console.log(who, 'request failed', new URL(q.url()).pathname, q.failure()?.errorText));
  await p.route('**/api/flow*', r => r.fulfill({ json: { cards: {}, last: null } }));
  // a pointer of this script's own can't be captured
  if (name === 'webkit' && phone) await p.addInitScript(() => { Element.prototype.setPointerCapture = () => {}; });
  await p.goto(url + '/?mode=dark&tab=project', { waitUntil: 'networkidle' });
  await p.waitForSelector('#rm-startup', { state: 'detached' }).catch(async e => {
    throw new Error(`${e.message.split('\n')[0]}: ${await p.evaluate(() => document.getElementById('rm-startup')?.cloneNode().outerHTML + ' ' + document.getElementById('rm-startup')?.textContent.trim() + ' at ' + performance.now())}`);
  });
  if (!await p.locator('[data-flow-switch]').count()) await p.getByRole('radio', { name: 'Project' }).click();
  await p.evaluate(inPage, phone);
  const wait = ms => p.waitForTimeout(ms);
  const heads = () => p.evaluate(() => ['header', '[data-view-switch]'].map(q => { const b = document.querySelector(q).getBoundingClientRect(); return [b.left, b.top, b.width, b.height]; }));
  await show(p, 'Kanban');
  const kanban = await p.evaluate(() => { scrollTo({ top: 240, behavior: 'instant' }); return scrollY; });
  await wait(300);
  const pinned = await heads();
  await show(p, 'Flow');
  await p.waitForSelector('.flow-map .stop');
  await wait(2500);

  const cdp = name === 'chromium' ? await context.newCDPSession(p) : null;
  const frame2 = () => p.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r)))));
  const touch = (type, points) => cdp ? cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], id) => ({ x, y, id: id + 1 })) }) : p.evaluate(([t, q]) => window.__touch(t, q), [type, points]);
  const seen = () => p.evaluate(() => window.__map());
  const fit = await seen(), unit = fit.k;
  const small = frames => [frames.map(f => +f.x.toFixed(2)), frames.map(f => +f.y.toFixed(2)), frames.map(f => +(f.k / unit).toFixed(4))];
  const quiet = async what => { const found = await p.evaluate(() => window.__scrolls()); ok(!found.length, `${who} ${what}: ${found.join('; ')}`); };
  const cells = [];
  /** A gesture, step by step: every painted frame is logged, also after it is let go, and `shots` steps are pictured. */
  async function gesture(what, points, { shots = [], mouse = false } = {}) {
    const from = await seen(), c = points[0], centre = c.length === 2 ? [(c[0][0] + c[1][0]) / 2, (c[0][1] + c[1][1]) / 2] : c[0];
    const point = [(centre[0] - from.x) / from.k, (centre[1] - from.y) / from.k], row = [];
    if (mouse) await p.mouse.move(...c[0]);
    await p.evaluate(() => window.__watch());
    if (mouse) await p.mouse.down(); else await touch('touchStart', c);
    for (const [i, q] of points.entries()) {
      if (i) { if (mouse) await p.mouse.move(...q[0]); else await touch('touchMove', q); }
      await frame2();
      if (shots.includes(i)) row.push([`${what} · step ${i} · ${Math.round((await seen()).k / unit * 100)}%`, (await p.screenshot({ type: 'jpeg', quality: 88 })).toString('base64')]);
    }
    await wait(80);
    const held = await seen();
    if (mouse) await p.mouse.up(); else await touch('touchEnd', []);
    await wait(700);
    const { frames, page } = await p.evaluate(() => { window.__on = false; return { frames: window.__frames, page: scrollY }; });
    const to = await seen(), fingers = points.at(-1), end = fingers.length === 2 ? [(fingers[0][0] + fingers[1][0]) / 2, (fingers[0][1] + fingers[1][1]) / 2] : fingers[0];
    const at = [to.x + point[0] * to.k - centre[0], to.y + point[1] * to.k - centre[1]], own = [end[0] - centre[0], end[1] - centre[1]];
    const gaps = frames.slice(1).map((f, i) => f.at - frames[i].at).sort((a, b) => a - b);
    const result = { frames: frames.length, from: +(from.k / unit).toFixed(3), to: +(to.k / unit).toFixed(3), finger: own.map(Math.round), map: at.map(n => +n.toFixed(1)), astray: astray(frames, point), lag: lag(frames, point, c.length === 2 ? 0 : mouse ? 3 : 6),
      let_go: +Math.hypot(to.x - held.x, to.y - held.y).toFixed(2), page, ms: gaps.length ? [+gaps[gaps.length >> 1].toFixed(1), +gaps.at(-1).toFixed(1)] : [] };
    console.log(`${tag} ${who} ${what}: ${JSON.stringify(result)}`);
    log[`${who} ${what}`] = { ...result, transforms: small(frames) };
    ok(result.astray < .5, `${who} ${what}: the map moved ${result.astray} px in a frame that the fingers did not`);
    ok(result.lag < .5, `${who} ${what}: the map was ${result.lag} px behind the fingers in a frame`);
    ok(result.let_go < .5, `${who} ${what}: the map moved ${result.let_go} px as it was let go`);
    ok(Math.hypot(at[0] - own[0], at[1] - own[1]) <= (c.length === 2 ? 1 : mouse ? 3.5 : 6.5), `${who} ${what}: the fingers went ${own}, the map ${at}`);
    await quiet(what);
    cells.push(...row);
    return { ...result, all: frames, end: to };
  }
  const line = (from, by, steps = 24) => Array.from({ length: steps + 1 }, (_, i) => [[from[0] + by[0] * i / steps, from[1] + by[1] * i / steps]]);
  /** Two fingers up and down from a point, `span` apart, by each factor in turn. */
  const pinch = ([x, y], span, factors, steps = 24) => {
    const all = [[[x, y - span / 2], [x, y + span / 2]]];
    let now = span;
    for (const f of factors) { for (let i = 1; i <= steps; i++) { const s = now * f ** (i / steps); all.push([[x, y - s / 2], [x, y + s / 2]]); } now *= f; }
    return all;
  };
  const home = async () => { await key(p, 'Home'); await wait(700); await p.evaluate(() => scrollTo({ top: 0, behavior: 'instant' })); await wait(100); };
  const scaleTo = async scale => {
    if (scale === 1) return;
    if (phone) { const s = scale > 1 ? 150 : 300; await touch('touchStart', pinch([200, 420], s, [scale])[0]); for (const q of pinch([200, 420], s, [scale]).slice(1)) await touch('touchMove', q); await touch('touchEnd', []); }
    else { await p.mouse.move(700, 480); await p.keyboard.down('Control'); for (let i = 0; i < 10; i++) await p.mouse.wheel(0, -10 * Math.log(scale)); await p.keyboard.up('Control'); }
    await wait(500);
    // it is there (desktop WebKit's wheel lands within a step), so no end below it passes for one
    const got = (await seen()).k / unit;
    assert.ok(Math.abs(got / scale - 1) < .1, `${who}: asked for ${scale}, got ${got}`);
    // the phone's line, held at its left edge by a zoom about the middle, back where a gesture has room both ways
    if (phone && scale === 2) { const path = line([200, 500], [110, 0], 10); await touch('touchStart', path[0]); for (const q of path.slice(1)) await touch('touchMove', q); await touch('touchEnd', []); await wait(300); }
  };
  const strip = async (frame, title, columns, cell) => {
    if (!cells.length || !wanted(`${frame}-${name}`)) return void cells.splice(0);
    const q = await context.browser().newPage({ viewport: { width: columns * (cell + 12) + 12, height: 600 } });
    await q.setContent(`<style>body{margin:0;padding:12px 0 0 12px;background:#444;color:#fff;font:14px sans-serif}h1{font-size:18px;margin:0 0 8px}
      div{display:grid;grid-template-columns:repeat(${columns},${cell}px);gap:12px;margin-bottom:12px}img{display:block;width:100%}</style><h1>${title}</h1><div>`
      + cells.splice(0).map(([label, f]) => `<span>${label}<img src="data:image/jpeg;base64,${f}"></span>`).join('') + '</div>');
    await q.evaluate(() => Promise.all([...document.images].map(i => i.decode())));
    // a window as high as the strip: WebKit leaves what a small one hasn't painted blank
    await q.setViewportSize({ width: q.viewportSize().width, height: await q.evaluate(() => document.documentElement.scrollHeight) });
    await q.waitForTimeout(500);
    await q.screenshot({ path: `${out}/${frame}-${name}-${width}-${tag}.png` });
    await q.close();
  };
  const pictured = name === 'chromium';
  // FRAMES: only these, "rest-390 drag-webkit-390-after", for a retake
  const wanted = frame => !process.env.FRAMES || process.env.FRAMES.split(' ').some(f => `${frame}-${width}-${tag}`.startsWith(f));
  // a finger's small move first: the page's scroll bar shows for a moment after, where there is one. It ends 6 px short, the
  // wobble a drag starts after, so the map is back where it was
  const shot = async frame => {
    if (!pictured || !wanted(frame)) return;
    // between For you's nudges (T798: the first 0.7 s of every 7), so a pair shows the bar alike
    await p.waitForFunction(() => document.querySelector('.fy-floating').getAnimations({ subtree: true }).filter(a => a.animationName?.startsWith('fy-nudge')).every(a => {
      const at = (a.currentTime - a.effect.getTiming().delay) % 7000;
      return at > 1000 && at < 5000;
    }));
    if (phone) { await touch('touchStart', [[300, 600]]); for (let i = 1; i <= 6; i++) await touch('touchMove', [[300, 600 - 5 * i]]); for (let i = 5; i >= 0; i--) await touch('touchMove', [[300, 594 - 24 * i / 6]]); await touch('touchEnd', []); await wait(120); }
    await p.screenshot({ path: `${out}/${frame}-${width}-${tag}.png` });
  };

  // at rest: the canvas is all the window under the board's switch row, and nothing scrolls
  await quiet('at rest');
  const box = await p.evaluate(() => { const m = document.querySelector('.flow-map').getBoundingClientRect(), b = (document.querySelector('.flow-bar') ?? document.querySelector('[data-view-switch]')).getBoundingClientRect(); return { top: m.top, bottom: m.bottom, width: m.width, above: b.bottom, height: innerHeight }; });
  ok(Math.abs(box.top - box.above) < 1 && Math.abs(box.bottom - box.height) < 1 && box.width === width, `${who}: the canvas isn't the rest of the window: ${JSON.stringify(box)}`);
  const said = await heads();
  ok(said.every((b, i) => b.every((n, k) => Math.abs(n - pinned[i][k]) < 1)) || !phone, `${who}: the header moved: ${JSON.stringify([pinned, said])}`);
  const place = await p.evaluate(() => {
    const parts = [...document.querySelectorAll('.stop .ring, .stop .station-label > text')].map(e => e.getBoundingClientRect());
    return { left: Math.min(...parts.map(b => b.left)), right: Math.max(...parts.map(b => b.right)), top: Math.min(...parts.map(b => b.top)), bottom: Math.max(...parts.map(b => b.bottom)) };
  });
  ok(place.left >= 0 && place.right <= width && place.top >= box.top && (phone || place.bottom <= height), `${who}: the fitted map isn't in view: ${JSON.stringify(place)}`);
  if (phone) ok(Math.abs(unit - 1) < .01, `${who}: the fitted map isn't the phone's width: ${unit}`);
  await shot('rest');
  await home();
  await scaleTo(.6);
  await shot('out60');
  await home();

  const shots = [0, 8, 16, 24];
  if (phone) {
    for (const scale of [.6, 1, 2]) {
      await home(); await scaleTo(scale);
      await gesture(`drag at ${scale * 100}%`, line([200, 560], [-60, -170]), { shots });
      // and a slow one: a pixel or two at a time
      await gesture(`slow drag at ${scale * 100}%`, line([150, 420], [22, 40], 26));
    }
    await strip('drag', `${tag}: one finger at 60%, 100% and 200%, each up and left by 60,170 px (${name})`, 4, 250);
    await home(); await scaleTo(2);
    await gesture('pinch 200% to the least and back', pinch([200, 420], 330, [.12, 1 / .12], 30), { shots: [0, 8, 12, 16, 20, 30, 40, 44, 48, 60] });
    await strip('pinch', `${tag}: a pinch from 200% to the least scale and back (${name})`, 5, 250);
    // slowly over 100%, both ways, the fingers' middle moving
    await home(); await scaleTo(1.3);
    const cross = pinch([200, 420], 240, [.62, 1 / .62], 40).map((q, i) => q.map(([x, y]) => [x + i / 4, y + i / 3]));
    await gesture('pinch over 100% and back, moving', cross);
    // one finger lifts, the other goes on
    await home(); await scaleTo(1.2);
    await p.evaluate(() => window.__watch());
    const two = pinch([200, 420], 240, [.7], 16);
    await touch('touchStart', two[0]);
    for (const q of two.slice(1)) { await touch('touchMove', q); await frame2(); }
    const both = await seen(), [left, right] = two.at(-1);
    // Chromium's protocol names the finger that lifts, this script's own those that stay
    if (cdp) await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [{ x: right[0], y: right[1], id: 2 }] }); else await touch('touchEnd', [left]);
    await frame2();
    const one = await seen();
    for (let i = 1; i <= 12; i++) { await touch('touchMove', [[left[0], left[1] + 5 * i]]); await frame2(); }
    await touch('touchEnd', []); await wait(400);
    const last = await seen();
    ok(Math.hypot(one.x - both.x, one.y - both.y) < .5 && Math.abs(last.y - one.y - 60) < 1 && Math.abs(last.x - one.x) < 1, `${who}: the map jumped as one of two fingers lifted: ${JSON.stringify([both, one, last])}`);
  } else {
    for (const scale of [.6, 1, 2]) {
      await home(); await scaleTo(scale);
      await gesture(`mouse drag at ${scale * 100}%`, line([700, 480], [-260, 90]), { mouse: true, shots: scale === .6 ? shots : [] });
    }
    // a mouse wheel's notches from 200% to the least and back: the point under the pointer stays there on every frame
    await home(); await scaleTo(2);
    await p.mouse.move(620, 420);
    const from = await seen(), point = [(620 - from.x) / from.k, (420 - from.y) / from.k];
    await p.evaluate(() => window.__watch());
    for (let i = 0; i < 16; i++) {
      await p.mouse.wheel(0, i < 8 ? 120 : -120);
      await wait(90);
      // the ease over, so the caption, the bar and the picture say the same scale
      if ([0, 3, 5, 7].includes(i)) await p.waitForFunction(() => { const k = window.__map().k, still = k === window.__k; window.__k = k; return still; }, null, { polling: 250 });
      if ([0, 3, 5, 7].includes(i)) cells.push([`wheel · notch ${i + 1} · ${Math.round((await seen()).k / unit * 100)}%`, (await p.screenshot({ type: 'jpeg', quality: 88 })).toString('base64')]);
    }
    await wait(500);
    const frames = await p.evaluate(() => { window.__on = false; return window.__frames; });
    const off = frames.map(f => Math.hypot(f.x + point[0] * f.k - 620, f.y + point[1] * f.k - 420)), ks = frames.map(f => f.k / unit), low = ks.indexOf(Math.min(...ks));
    const back = Math.max(0, ...ks.slice(1).map((k, i) => i + 1 <= low ? k - ks[i] : ks[i] - k));
    const result = { frames: frames.length, least: +Math.min(...ks).toFixed(3), to: +ks.at(-1).toFixed(3), astray: +Math.max(...off.slice(1).map((o, i) => Math.abs(o - off[i]))).toFixed(3), left_the_pointer: +Math.max(...off).toFixed(2), back: +back.toFixed(4) };
    console.log(`${tag} ${who} wheel: ${JSON.stringify(result)}`);
    log[`${who} wheel`] = { ...result, transforms: small(frames) };
    ok(result.left_the_pointer < .5 && back < .001, `${who}: the wheel's zoom left the pointer: ${JSON.stringify(result)}`);
    await quiet('wheel');
    if (pictured) await strip('mouse', `${tag}: a mouse drag at 60%, then a wheel out from 200%`, 4, 480);
    cells.length = 0;
  }

  if (!before) {
    // dragged far past its ends: the map stops there and never comes back against the hand, and a line or a ring shows,
    // its drawn stroke and not its box: as soon as it is zoomed, after each drag, and on the phone in every frame
    for (const scale of [.6, 1, 2, 2.8, 4]) for (const [dx, dy] of phone ? [[1, 1], [-1, -1], [-1, 1], [1, -1]] : [[1, 1], [-1, -1]]) {
      await home(); await scaleTo(scale);
      let frames = [];
      const shows = () => p.evaluate(() => {
        const m = document.querySelector('.flow-map').getBoundingClientRect(), bar = document.querySelector('.fy-bar')?.getBoundingClientRect().top ?? m.bottom;
        const seen = ([x, y]) => x > m.left + 4 && x < m.right - 4 && y > m.top + 4 && y < Math.min(m.bottom, bar) - 4;
        return [...document.querySelectorAll('.flow-map .rail, .flow-map .ring')].filter(e => {
          const t = e.getScreenCTM(), n = e.getTotalLength(), steps = Math.max(24, Math.ceil(n / 4));
          for (let i = 0; i <= steps; i++) { const q = e.getPointAtLength(n * i / steps).matrixTransform(t); if (seen([q.x, q.y])) return true; }
          return false;
        }).length;
      });
      const places = [await shows()];
      const [w, h] = phone ? [300, 380] : [1100, 560];
      for (let k = 0; k < 6; k++) {
        const start = [dx > 0 ? (width - w) / 2 : (width + w) / 2, (phone ? 420 : 460) - dy * h / 2];
        await p.evaluate(() => window.__watch());
        const path = line(start, [dx * w, dy * h], 10);
        if (phone) { await touch('touchStart', path[0]); for (const q of path.slice(1)) { await touch('touchMove', q); await frame2(); } await touch('touchEnd', []); }
        else { await p.mouse.move(...path[0][0]); await p.mouse.down(); for (const q of path.slice(1)) await p.mouse.move(...q[0]); await p.mouse.up(); }
        await wait(150);
        frames.push(...await p.evaluate(() => { window.__on = false; return window.__frames; }));
        places.push(await shows());
      }
      const against = Math.max(0, ...frames.slice(1).map((f, i) => Math.max((frames[i].x - f.x) * dx, (frames[i].y - f.y) * dy)));
      console.log(`${tag} ${who} end at ${scale} (${dx},${dy}): back ${against.toFixed(2)} px, lines and rings in view ${places}`);
      // the way to the PM's stop runs along the top row, names and cards but no line: only there may both be out of view
      const row = phone && dx < 0 && dy > 0;
      assert.ok(against < .5 && places.every((n, i) => n || row && i && i < places.length - 1), `${who} at its end at ${scale} (${dx},${dy}): back ${against} px, lines and rings in view ${places}`);
      // on the phone, in every frame: the line, or the top row's rings by their height
      const lost = phone ? frames.filter(f => f.x + 86 * f.k < 15 && f.y + 52 * f.k < box.top + 15) : [];
      assert.equal(lost.length, 0, `${who} at ${scale} (${dx},${dy}): ${lost.length} of ${frames.length} frames have neither the line nor the top row: ${JSON.stringify(lost[0])}`);
      await quiet('at its end');
    }
    // the last station can be panned clear of the For you bar at 100%
    await home();
    if (phone) for (let k = 0; k < 3; k++) await gesture('to the end ' + k, line([200, 640], [0, -330], 12));
    if (phone) { const [end, bar] = await p.evaluate(() => [document.querySelector('[data-station="8"] .ring').getBoundingClientRect().bottom, document.querySelector('.fy-bar').getBoundingClientRect().top]);
      assert.ok(end < bar, `${who}: Prod can't be panned clear of For you: ${end}, ${bar}`); }

    // a tap opens a station's details at any scale, one with a small wobble too; the end of a drag opens nothing
    for (const scale of [.6, 1, 2]) {
      await home(); await scaleTo(scale);
      const target = await p.evaluate(() => { const map = document.querySelector('.flow-map').getBoundingClientRect(), bar = document.querySelector('.fy-bar').getBoundingClientRect().top - 20;
        const e = [...document.querySelectorAll('.stop .ring')].find(r => { const b = r.getBoundingClientRect(); return b.left > map.left + 8 && b.right < map.right - 8 && b.top > map.top + 8 && b.bottom < bar; }); const b = e.getBoundingClientRect(); return { at: [b.left + b.width / 2, b.top + b.height / 2], name: e.closest('.stop').getAttribute('aria-label').split(',')[0] }; });
      const rest = await seen();
      const taps = [() => phone ? p.touchscreen.tap(...target.at) : p.mouse.click(...target.at)];
      if (!phone) taps.push(async () => { await p.mouse.move(...target.at); await p.mouse.down(); await p.mouse.move(target.at[0] + 2, target.at[1] + 1); await p.mouse.up(); });
      else if (cdp) taps.push(async () => { await touch('touchStart', [target.at]); await touch('touchMove', [[target.at[0] + 3, target.at[1] + 2]]); await touch('touchEnd', []); });
      for (const tap of taps) {
        await tap();
        await p.waitForSelector('.flow-panel');
        assert.equal(await p.locator('.flow-panel h2').textContent(), target.name);
        const panel = await p.locator('.flow-panel').boundingBox(), end = await p.evaluate(() => document.querySelector('.fy-bar').getBoundingClientRect().top);
        assert.ok(panel.y >= box.top && panel.y + panel.height <= end, `${who}: the panel leaves the canvas: ${JSON.stringify([panel, end])}`);
        assert.deepEqual((await p.evaluate(() => window.__scrolls())).filter(s => !s.startsWith('flow-panel-body')), []);
        await p.locator('.flow-close').evaluate(e => e.click());
        await p.waitForSelector('.flow-panel', { state: 'detached' });
        await wait(300);
      }
      const still = await seen();
      assert.ok(Math.hypot(still.x - rest.x, still.y - rest.y) < .5, `${who}: a tap moved the map`);
      if (cdp || !phone) {
        const path = line(target.at, [30, 24], 6);
        if (phone) { await touch('touchStart', path[0]); for (const q of path.slice(1)) await touch('touchMove', q); await touch('touchEnd', []); }
        else { await p.mouse.move(...target.at); await p.mouse.down(); for (const q of path.slice(1)) await p.mouse.move(...q[0]); await p.mouse.up(); }
        await wait(300);
        assert.equal(await p.locator('.flow-panel').count(), 0, `${who}: a drag from a station opened it`);
      }
    }
    // the kanban scrolls as before, and comes back where it was
    await show(p, 'Kanban');
    await wait(700);
    const again = await p.evaluate(() => ({ at: scrollY, room: document.scrollingElement.scrollHeight - innerHeight, touch: getComputedStyle(document.querySelector('[data-shape]')).touchAction }));
    assert.ok(Math.abs(again.at - kanban) <= 1 && again.room >= kanban && again.touch === 'auto', `${who}: the kanban was at ${kanban}, came back ${JSON.stringify(again)}`);
    assert.deepEqual(await heads(), pinned);
  }
  console.log(tag, who, 'ok');
  await context.close();
}

const engines = [['chromium', () => chromium.launch({ executablePath, ignoreDefaultArgs: ['--hide-scrollbars'] })], ['webkit', () => webkit.launch()]].filter(([n]) => !only || n === only);
const failed = [];
try {
  for (const [name, launch] of engines) {
    const engine = await launch();
    console.log(tag, name, engine.version());
    // one page at a time: their frames are timed
    for (const width of [390, 1440]) if (!wide || width === wide) await run(name, engine, width).catch(e => { failed.push(`${name} ${width}: ${e.message}`); console.error(`FAIL ${tag} ${name} ${width}:`, e.message); });
    await engine.close();
  }
} finally {
  server.kill();
  fs.writeFileSync(`${out}/transforms-${part}.json`, JSON.stringify(log));
}
if (failed.length) process.exitCode = 1;
console.log(tag, failed.length ? 'FAILED' : 'ok');
