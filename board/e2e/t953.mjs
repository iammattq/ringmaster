// T953: every way back from an idea's chat to the Ideas list, then a press on a card: the same one, and another. Run from
// board/ on the PC (t953-pc.sh, which builds main's board and this one). `--before` (FIXTURE_DIST: main's build): says
// which ways leave the cards dead there and fails on nothing; after, every one must open its chat.
// A way back is one a finger takes: the Ideas pill, a swipe, the Build and Deploy tab and back, and the ones where the
// slide to the chat never gets there: a finger on the list as it starts, and (`dropped`) a slide the browser drops.
// Pictures at 402 dark: swipe-then-press-402-dark-{before,after}.png, a card pressed as the list settles after a swipe.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import { chromium, webkit } from 'playwright-core';

const out = process.env.HEAVY_OUT, before = process.argv.includes('--before'), side = before ? 'before' : 'after';
const state = JSON.parse(fs.readFileSync('e2e/fixture/ideas.json', 'utf8'));
const [ONE, TWO] = state.ideas.filter(i => i.state === 'active').map(i => i.id);
const pause = ms => new Promise(r => setTimeout(r, ms));
const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const engines = { chromium: await chromium.launch({ executablePath }) };
try { engines.webkit = await webkit.launch(); } catch (e) { console.log(side, 'no webkit here:', e.message.split('\n')[0]); }
const file = `${out}/t953-${side}.json`;
fs.writeFileSync(file, JSON.stringify(state));
const server = spawn(process.execPath, ['e2e/fixture-server.mjs'], { env: { ...process.env, FIXTURE_STATE: file, FIXTURE_NOW: state.recordedAt, FIXTURE_PULSE_MS: '0' }, stdio: ['ignore', 'pipe', 'inherit'] });
const url = String((await once(server.stdout, 'data'))[0]).match(/http:\S+/)[0];
fs.rmSync(file);

async function open(engine, width) {
  const phone = width < 500;
  const ctx = await engines[engine].newContext({ viewport: { width, height: phone ? 874 : 900 }, deviceScaleFactor: 2, colorScheme: 'dark', isMobile: phone, hasTouch: phone });
  const p = await ctx.newPage();
  p.setDefaultTimeout(20000);
  p.on('pageerror', e => { console.error('page error', side, engine, width, e.message); process.exitCode = 1; });
  await p.goto(`${url}/?mode=dark&tab=idea`, { waitUntil: 'load' });
  await p.waitForSelector('#rm-startup', { state: 'detached' });
  await pause(900);
  const s = { p, phone, engine, close: () => ctx.close() };
  s.press = l => (phone ? l.tap() : l.click());
  s.card = id => p.locator(`[data-ideas] [data-id="${id}"] [data-opens]`);
  s.pill = async n => { await s.press(p.locator('[data-pills] button').nth(n)); await pause(900); };
  s.at = () => p.evaluate(() => {
    const strip = document.querySelector('[data-strip]');
    return { page: strip && +(strip.scrollLeft / strip.clientWidth).toFixed(2), pill: document.querySelector('[data-pill][aria-current="true"]')?.dataset.pill, lit: document.querySelector('[data-ideas] [aria-current]')?.dataset.id, chat: document.querySelector('section[data-pane="chat"]')?.dataset.idea };
  });
  s.place = id => s.card(id).evaluate(e => { const r = e.getBoundingClientRect(); return [r.left + 40, r.top + 20]; });
  if (phone && engine === 'chromium') {
    const cdp = await ctx.newCDPSession(p);
    s.touch = (type, x, y = 420) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  }
  await p.evaluate(() => { window.clicked = []; document.addEventListener('click', e => window.clicked.push(e.target.closest('[data-id]')?.dataset.id), true); });
  if (phone) { await s.pill(0); }
  await s.press(s.card(ONE)); await pause(1100);
  return s;
}

/** The ways back to the list, each from ONE's chat. `only`: where it can be done. */
const BACK = {
  'the Ideas pill': { phone: true, go: s => s.pill(0) },
  'a swipe': { phone: true, touch: true, go: async s => {
    await s.touch('touchStart', 60);
    for (let x = 76; x <= 330; x += 16) { await s.touch('touchMove', x); await pause(16); }
    await s.touch('touchEnd'); await pause(1400);
  } },
  'Build and Deploy, then Ideas and its pill': { phone: true, go: async s => {
    const tab = n => s.press(s.p.locator('[data-view-switch] [role="tab"]').nth(n));
    await tab(1); await pause(1500); await tab(0); await pause(1500); await s.pill(0);
  } },
  // the list held, or drawn back, by a finger that lands once the slide to the chat has begun
  ...Object.fromEntries([['held', 0], ['drawn back', 12]].map(([how, dx]) => [`the pill, a card pressed, and the list ${how} by a finger as it slides`, { phone: true, touch: true, go: async s => {
    await s.pill(0);
    const [x, y] = await s.place(TWO), began = s.p.evaluate(() => new Promise(r => { const el = document.querySelector('[data-strip]'), on = () => { if (el.scrollLeft > 4) { el.removeEventListener('scroll', on); r(Math.round(el.scrollLeft)); } }; el.addEventListener('scroll', on); setTimeout(() => r('never'), 3000); }));
    await s.p.touchscreen.tap(x, y);
    s.note = `finger down at ${await began} px`;
    await s.touch('touchStart', 150, 600);
    for (let i = 1; i <= 8; i++) { await s.touch('touchMove', 150 + i * dx, 600); await pause(16); }
    await s.touch('touchEnd'); await pause(1200);
  } }])),
  ...Object.fromEntries([0, 60, 200, 400].map(wait => [`a swipe, and a card pressed ${wait} ms after it, as the list settles`, { phone: true, touch: true, go: async s => {
    await s.touch('touchStart', 60);
    for (let x = 76; x <= 300; x += 16) { await s.touch('touchMove', x); await pause(16); }
    await s.touch('touchEnd'); await pause(wait);
    const [x, y] = await s.place(TWO);
    await s.p.touchscreen.tap(Math.max(4, x), y); await pause(1800);
    s.pressed = TWO;
  } }])),
  'the pill, a card pressed, and its slide dropped by the browser': { phone: true, go: async s => {
    await s.pill(0);
    await s.p.evaluate(() => { const el = document.querySelector('[data-strip]'); el.scrollTo = () => { delete el.scrollTo; }; });
    await s.press(s.card(TWO)); await pause(1400);
  } },
  'the pill, and a card pressed while it slides': { phone: true, go: async s => {
    await s.press(s.p.locator('[data-pills] button').first()); await pause(120);
    const [x, y] = await s.place(TWO);
    await s.p.touchscreen.tap(Math.max(4, x), y); await pause(1200);
    s.pressed = TWO;
  } },
  'New': { desktop: true, go: async s => { await s.press(s.p.locator('[data-new-idea]')); await pause(500); } },
  'Build and Deploy, then Ideas': { desktop: true, go: async s => {
    const tab = n => s.press(s.p.locator('[data-view-switch] [role="tab"]').nth(n));
    await tab(1); await pause(1500); await tab(0); await pause(1500);
  } },
};

const dead = [], cases = [];
for (const engine of Object.keys(engines)) for (const width of [402, 1440]) for (const [name, way] of Object.entries(BACK)) {
  if (width < 500 ? !way.phone : !way.desktop) continue;
  if (engine !== 'chromium' && (way.touch || width > 500)) continue;
  for (const [which, id] of [['the same card', ONE], ['another card', TWO]]) cases.push({ engine, width, name, way, which, id });
}
async function run({ engine, width, name, way, which, id }) {
  let s;
  try {
    s = await open(engine, width);
    await way.go(s);
    const was = await s.at();
    if (/pressed 0 ms.*settles/.test(name) && which === 'another card') await s.p.screenshot({ path: `${out}/swipe-then-press-402-dark-${side}.png`, animations: 'disabled', caret: 'hide' });
    // a card pressed on the way: that press opens its chat too
    // (a tap the browser took as stopping the list's own slide never reached the card: said, not counted)
    if (s.pressed && !(await s.p.evaluate(id => window.clicked?.includes(id), s.pressed))) console.log(`     ${side} ${engine} ${width}: ${name}: the browser kept the tap, no card was pressed`);
    else if (s.pressed && !(was.chat === s.pressed && was.page === 1)) { dead.push(name); console.log(`DEAD ${side} ${engine} ${width}: ${name}: that press left ${JSON.stringify(was)}`); }
    // the way left it on the chat: back by the pill, as a finger would
    if (s.phone && was.page) await s.pill(0);
    await s.press(s.card(id)); await pause(1400);
    const now = await s.at(), ok = now.chat === id && (!s.phone || now.page === 1);
    console.log(`${ok ? 'ok  ' : 'DEAD'} ${side} ${engine} ${width}: ${name}; then ${which}. ${s.note ?? ''} Back at ${JSON.stringify(was)}, pressed ${id} → ${JSON.stringify(now)}`);
    if (!ok) dead.push(name);
  } catch (e) { console.log(`FAIL ${side} ${engine} ${width}: ${name}; then ${which}: ${e.message.split('\n')[0]}`); dead.push(name); }
  await s?.close();
}
// eight pages at a time: each waits mostly on its own slides
await Promise.all(Array.from({ length: 8 }, async () => { for (let c; (c = cases.shift());) await run(c); }));
for (const b of Object.values(engines)) await b.close();
server.kill();
console.log(side, dead.length ? `${dead.length} dead` : 'every card opens');
if (dead.length && !before) process.exitCode = 1;
