// T903: the Flow map's grid under a pinch, a wheel and a pan. Run from board/ on the PC (t903-pc.sh):
//   node e2e/t903.mjs <main's dist> <before|after|check|time>
// `before`: main's pictures and where its grid is. `after`: this branch's, and the checks, all at once. `check`: only the
// checks. `time`: both builds' frame times under a pinch, by turns, with nothing else running. Pictures, dark: {phone,desk}-{least,1,most,corner}-{before,after}.png, phone-pinch-{before,after}.png (a pinch
// from the least scale to the most at 0, 250, 500, 750 and 1000 ms), desk-arrange-* and phone-light-*.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import { chromium } from 'playwright-core';
import { board, key, pinchWheel, show, viewOf } from './flow-lib.mjs';

const [, , dist, mode = 'after'] = process.argv, out = process.env.HEAVY_OUT, time = mode === 'time', before = mode === 'before' || time, after = mode !== 'before', pictures = mode === 'before' || mode === 'after';
const many = (n, stage, from) => Array.from({ length: n }, (_, i) => [stage, 'eng' + (from + i)]);
const state = board([...many(4, 'building', 1), ...many(2, 'review', 8), ...many(1, 'checks', 10), ...many(2, 'landing', 12)]), servers = [];
state.pm ??= null;
const file = `${out}/t903-state.json`;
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

async function open(url, phone, theme = 'dark') {
  const context = await browser.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 900 }, deviceScaleFactor: phone ? 2 : 1, isMobile: phone, hasTouch: phone, colorScheme: theme, reducedMotion: 'reduce' });
  const p = await context.newPage();
  p.setDefaultTimeout(10000);
  p.on('pageerror', e => { failed++; console.log(`FAIL page error: ${e.message}`); });
  await p.clock.setFixedTime(new Date(state.recordedAt));
  await p.route('**/api/flow*', r => r.fulfill({ json: { cards: {}, last: null } }));
  await p.goto(`${url}/?mode=${theme}`, { waitUntil: 'networkidle' });
  await p.waitForSelector('#rm-startup', { state: 'detached' });
  await show(p, 'Flow');
  await p.evaluate(() => document.fonts.ready);
  await p.waitForTimeout(1500);
  return p;
}
const shoot = (p, name) => pictures ? p.screenshot({ path: `${out}/${name}.png` }) : undefined;

/** Two fingers, one over the other about `x`,`y`: `to(ratio)` spreads them, `lift` ends it. */
async function fingers(p, x, y, span) {
  const cdp = await p.context().newCDPSession(p), at = s => [{ x, y: y - s / 2, id: 0 }, { x, y: y + s / 2, id: 1 }];
  const send = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
  await send('touchStart', at(span));
  return { to: async ratio => { await send('touchMove', at(span * ratio)); await p.waitForTimeout(60); }, lift: async () => { await send('touchEnd', []); await p.waitForTimeout(400); } };
}
async function pinch(p, ratio) {
  const hand = await fingers(p, 195, 400, ratio > 1 ? 60 : 560);
  for (let i = 1; i <= 8; i++) await hand.to(ratio ** (i / 8));
  await hand.lift();
}
async function swipe(p, dx, dy) {
  const cdp = await p.context().newCDPSession(p), [x, y] = [dx < 0 ? 340 : 50, dy < 0 ? 640 : 160];
  const send = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
  await send('touchStart', [{ x, y }]);
  for (let i = 1; i <= 5; i++) await send('touchMove', [{ x: x + dx * i / 5, y: y + dy * i / 5 }]);
  await send('touchEnd', []);
  await p.waitForTimeout(400);
}
async function drag(p, dx, dy) {
  const [x, y] = [dx < 0 ? 1300 : 140, dy < 0 ? 760 : 200];
  await p.mouse.move(x, y); await p.mouse.down(); await p.mouse.move(x + dx, y + dy, { steps: 5 }); await p.mouse.up(); await p.mouse.move(5, 5);
  await p.waitForTimeout(400);
}
/** To the least scale, the most, or a corner of the map from its full view. */
const go = {
  least: (p, phone) => phone ? pinch(p, 1 / 9) : p.mouse.move(700, 450).then(() => pinchWheel(p, -200)).then(() => p.mouse.move(5, 5)),
  most: (p, phone) => phone ? pinch(p, 9) : p.mouse.move(700, 450).then(() => pinchWheel(p, 300)).then(() => p.mouse.move(5, 5)),
  whole: async p => { await key(p, 'Home'); await p.waitForTimeout(500); },
  corner: async (p, phone) => { for (let i = 0; i < 4; i++) await (phone ? swipe(p, -280, -440) : drag(p, -1000, -480)); },
};
async function views(p, phone, each) {
  await each('1');
  await go.least(p, phone); await each('least');
  await go.most(p, phone); await each('most');
  await go.whole(p); await go.corner(p, phone); await each('corner');
}
/** The pinch's frames side by side, in one picture. */
async function strip(p, name) {
  await go.whole(p); await go.least(p, true);
  const hand = await fingers(p, 195, 400, 60), shots = [];
  for (const ms of [0, 250, 500, 750, 1000]) { await hand.to(9.3 ** (ms / 1000)); shots.push([ms, (await viewOf(p)).scale, (await p.screenshot()).toString('base64')]); }
  await hand.lift();
  const sheet = await browser.newPage({ viewport: { width: 5 * 390 + 6 * 16, height: 844 + 60 }, deviceScaleFactor: 2 });
  await sheet.setContent(`<body style="margin:16px;display:flex;gap:16px;background:#888;font:14px sans-serif">${shots.map(([ms, scale, png]) => `<figure style="margin:0">${ms} ms · ${scale.toFixed(2)}×<br><img width="390" src="data:image/png;base64,${png}"></figure>`).join('')}`);
  await sheet.waitForTimeout(300);
  await sheet.screenshot({ path: `${out}/${name}.png` });
  await sheet.close();
}
const pictured = (url, name) => Promise.all([
  open(url, true).then(async p => { await views(p, true, at => shoot(p, `phone-${at}-${name}`)); await strip(p, 'phone-pinch-' + name); }),
  open(url, false).then(async p => {
    await views(p, false, at => shoot(p, `desk-${at}-${name}`));
    await go.whole(p);
    await p.getByRole('button', { name: 'Arrange', exact: true }).click();
    await p.mouse.move(5, 5);
    await p.waitForTimeout(300);
    await shoot(p, 'desk-arrange-' + name);
  }),
  open(url, true, 'light').then(p => shoot(p, 'phone-light-' + name)),
]);

/** The dots as the screen has them, all else hidden: by the map's own place in the window and the rule (a step of 16, doubled
 *  till it's 12 px or more), there's one at every spot they should be, right up to the canvas's four edges, and none between. */
async function dotted(p, what) {
  const hide = await p.addStyleTag({ content: '.flow-map > svg > g, .flow-map > :not(svg), .rmb :not(.flow-map, .flow-map *, :has(.flow-map)) { visibility:hidden !important }' });
  await p.waitForTimeout(60);
  const m = await p.evaluate(() => {
    const m = document.querySelector('.flow-map > svg > g').getScreenCTM(), { left, top, right, bottom } = document.querySelector('.flow-map').getBoundingClientRect();
    return { a: m.a, e: m.e, f: m.f, left, top: Math.max(0, top), right, bottom: Math.min(innerHeight, bottom), dpr: devicePixelRatio };
  });
  const png = (await p.screenshot()).toString('base64');
  await hide.evaluate(e => e.remove());
  let step = 16;
  while (step * m.a < 12) step *= 2;
  const gap = step * m.a;
  const got = await p.evaluate(async ({ png, m, gap }) => {
    const img = await createImageBitmap(await (await fetch('data:image/png;base64,' + png)).blob()), c = new OffscreenCanvas(img.width, img.height).getContext('2d');
    c.drawImage(img, 0, 0);
    const { data } = c.getImageData(0, 0, img.width, img.height);
    const px = (x, y) => { const i = (Math.floor(y) * img.width + Math.floor(x)) * 4; return data[i] + data[i + 1] + data[i + 2]; };
    const from = (o, edge) => o + 8 * m.a + Math.ceil((edge + 2 - o - 8 * m.a) / gap) * gap;
    const ground = px((from(m.e, m.left) + gap / 2) * m.dpr, (from(m.f, m.top) + gap / 2) * m.dpr);
    let dots = 0, missing = 0, stray = 0, first, last;
    for (let y = from(m.f, m.top); y < m.bottom - 2; y += gap) for (let x = from(m.e, m.left); x < m.right - 2; x += gap) {
      dots++; first ??= [x, y]; last = [x, y];
      if (Math.abs(px(x * m.dpr, y * m.dpr) - ground) < 12) missing++;
      if (x + gap / 2 < m.right && Math.abs(px((x + gap / 2) * m.dpr, y * m.dpr) - ground) > 3) stray++;
    }
    return { dots, missing, stray, first, last };
  }, { png, m, gap });
  console.log(`   ${what}: ${m.a.toFixed(3)} px a unit, every ${step}, ${gap.toFixed(1)} px apart, ${got.dots} dots, ${got.missing} missing, ${got.stray} stray`);
  assert.ok(got.dots > 50 && !got.missing && !got.stray, `${what}: ${JSON.stringify(got)}`);
  assert.ok(gap >= 12 && got.first[0] - m.left < gap + 2 && got.first[1] - m.top < gap + 2 && m.right - got.last[0] < gap + 2 && m.bottom - got.last[1] < gap + 2, `${what}: short of an edge`);
}

/** Pinches from the least scale to the most and back for 4 s, a move a frame, on a phone's page slowed 4 times. */
async function timed(p, name) {
  await p.bringToFront();
  await go.whole(p); await go.least(p, true);
  const cdp = await p.context().newCDPSession(p);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await cdp.send('Performance.enable');
  const metrics = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(m => [m.name, m.value]));
  const from = await metrics();
  const frames = await p.evaluate(() => new Promise(done => {
    const svg = document.querySelector('.flow-map > svg'), frames = [];
    const send = (type, s) => svg.dispatchEvent(new TouchEvent(type, { bubbles: true, cancelable: true, touches: s ? [-1, 1].map((k, i) => new Touch({ identifier: i, target: svg, clientX: 195, clientY: 400 + k * s / 2 })) : [] }));
    let start;
    send('touchstart', 60);
    requestAnimationFrame(function tick(now) {
      start ??= now;
      frames.push(now);
      const t = (now - start) / 1000;
      if (t >= 4) { send('touchend'); return done(frames); }
      send('touchmove', 60 * 9.3 ** (1 - Math.abs(1 - t % 2)));
      requestAnimationFrame(tick);
    });
  }));
  const to = await metrics(), d = frames.slice(1).map((f, i) => f - frames[i]).sort((a, b) => a - b), q = f => d[Math.floor((d.length - 1) * f)].toFixed(1), each = k => ((to[k] - from[k]) * 1000 / d.length).toFixed(2);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  console.log(`   ${name}: ${d.length} frames, median ${q(.5)} ms, p95 ${q(.95)}, worst ${q(1)}; a frame's work ${each('TaskDuration')} ms (script ${each('ScriptDuration')}, layout ${each('LayoutDuration')})`);
}

async function dots(phone) {
  const p = await open(mine, phone), on = phone ? 'phone' : 'desk';
  await views(p, phone, at => dotted(p, `${on} ${at}`));
  await go.whole(p);
  for (let i = 0; i < 4; i++) { await key(p, '+'); await p.waitForTimeout(100); }
  assert.equal((await viewOf(p)).scale, 4);
  for (const [dx, dy, to] of [[1, 1, 'top left'], [-1, -1, 'bottom right']]) {
    for (let i = 0; i < 12; i++) await (phone ? swipe(p, dx * 280, dy * 440) : drag(p, dx * 1100, dy * 500));
    await dotted(p, `${on} at 4, ${to}`);
  }
  if (phone) return;
  await go.whole(p);
  await p.getByRole('button', { name: 'Arrange', exact: true }).click();
  await go.least(p, false);
  for (let i = 0; i < 4; i++) await drag(p, -1000, -480);
  await dotted(p, 'desk least, arranging, the field\'s far corner');
}

try {
  if (time) {
    const pages = await Promise.all([main, mine].map(url => open(url, true)));
    console.log('a pinch, by turns:');
    for (let i = 0; i < 3; i++) for (const k of i % 2 ? [1, 0] : [0, 1]) await timed(pages[k], ['main       ', 'this branch'][k]);
  } else await Promise.all([
    pictures && pictured(before ? main : mine, mode),
    before && open(main, true).then(async p => {
      const grid = [];
      await views(p, true, async at => grid.push(`${at} (${(await viewOf(p)).scale.toFixed(2)}x): ` + await p.locator('.flow-map').evaluate(e => { const s = getComputedStyle(e); return `${s.backgroundSize.split(',')[0]} from ${s.backgroundPosition.split(',')[0]}`; })));
      console.log('main\'s grid on the phone:\n   ' + grid.join('\n   '));
    }),
    ...after ? [true, false].map(phone => check(`the dots are under the map's own spots and reach every edge, ${phone ? 'phone' : 'computer'}`, () => dots(phone))) : [],
  ]);
} finally { await browser.close(); for (const s of servers) s.kill(); }
console.log(failed ? `${failed} FAILED` : 'all ok');
process.exitCode = failed ? 1 : 0;
