// T798: For you's bar nudges (a small shake and pulse every 7 s) while it holds unread items, and stops once they're
// read (opened, or the open stack's front card), across a reload; reduced motion shows a still dot on the count.
// Checks the after build and shoots matched before (main) / after frames into $HEAVY_OUT, dark theme:
//   {desktop,phone}-rest-{before,after}     the bar at rest with 2 unread items
//   desktop-strip-after                      one nudge, frozen at 0–700 ms into the cycle (the bar, cropped, one
//                                            picture); main has no nudge: its rest frame is the before for this and
//   {desktop,phone}-read-after               the bar after both items were read (no motion), and
//   desktop-reduced-after                    reduced motion, 2 unread: the dot on the count
// T805, three items with D12 read: unread cards wear an amber edge and come first; the order holds while open.
//   {desktop,phone}-open-{before,after}      the open stack, its front card unread, D12 (read) at the back
// Usage: node board/e2e/t798-capture.mjs <main's built board/dist> (board/e2e/t798-pc.sh builds both).
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';

const [base] = process.argv.slice(2);
// SHOTS: the frames to shoot, by name without .png (none given: all); every check runs either way
const only = process.env.SHOTS?.split(',');
const wanted = name => !only || only.includes(name.replace('.png', ''));
const out = process.env.HEAVY_OUT;
const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const browser = await chromium.launch({ executablePath });
const STRIP = [0, 100, 250, 400, 550, 700];

async function check(url, phase, width, now, reduce = false) {
  const phone = width === 390, after = phase === 'after';
  const page = await browser.newPage({ viewport: { width, height: phone ? 844 : 900 }, isMobile: phone, hasTouch: phone,
    colorScheme: 'dark', reducedMotion: reduce ? 'reduce' : 'no-preference' });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(6000);
  await page.clock.setFixedTime(new Date(now));
  const load = async () => {
    await page.goto(url + '/?mode=dark&tab=project', { waitUntil: 'networkidle' });
    await page.evaluate(() => document.fonts.ready);
    await page.locator('#rm-startup').waitFor({ state: 'detached', timeout: 12000 });
  };
  await load();
  const bar = page.locator('.fy-bar');
  const anim = () => bar.evaluate(el => getComputedStyle(el).animationName);
  // a frame held still: the nudge frozen `at` ms into its cycle (none given: at rest, between nudges)
  // (the bar's own animations, held through the Web Animations API: currentTime counts its 1.2 s delay too)
  const freeze = at => bar.evaluate((el, t) => el.getAnimations({ subtree: true }).map(a => { a.pause(); a.currentTime = 1200 + t; return a.animationName; }), at ?? 3000);
  const thaw = () => bar.evaluate(el => el.getAnimations({ subtree: true }).forEach(a => a.play()));
  const shot = async (frame, clip) => {
    const name = [phone ? 'phone' : 'desktop', frame, phase].join('-') + '.png';
    if (!wanted(name)) return;
    await page.screenshot({ path: path.join(out, name), clip });
    console.log(name);
  };
  assert.equal(await bar.locator('.fy-bar-n').textContent(), '2');
  if (reduce) {
    if (after) {
      assert.equal(await bar.getAttribute('data-unread'), 'true');
      assert.equal(await anim(), 'none');
      assert.notEqual(await bar.locator('.fy-bar-n').evaluate(el => getComputedStyle(el, '::after').content), 'none');
    }
    // let the page settle as the other frames do (the theme switch's knob, the header's icons)
    await page.waitForTimeout(1500);
    if (after) await shot('reduced');
    await page.close();
    return assert.deepEqual(errors, []);
  }
  if (after) {
    assert.equal(await bar.getAttribute('data-unread'), 'true');
    assert.equal(await anim(), 'fy-nudge');
  }
  console.log('held', await freeze());
  await page.waitForTimeout(300);
  await shot('rest');
  if (after && !phone && wanted('desktop-strip-after')) {
    const b = await bar.boundingBox();
    const clip = { x: Math.max(0, b.x - 24), y: b.y - 24, width: b.width + 48, height: b.height + 48 };
    // one picture: the frames side by side, each labelled with its time into the cycle
    const frames = [];
    for (const ms of STRIP) {
      await freeze(ms);
      await page.waitForTimeout(150);
      frames.push([ms, (await page.screenshot({ clip })).toString('base64')]);
    }
    const strip = await browser.newPage({ viewport: { width: 1400, height: 400 }, colorScheme: 'dark' });
    await strip.setContent(`<body style="margin:0;background:#111;color:#aaa;font:13px system-ui;display:flex;flex-direction:column;gap:8px;padding:12px;width:max-content">${
      frames.map(([ms, b]) => `<figure style="margin:0;display:flex;align-items:center;gap:12px"><span style="width:56px;text-align:right">${ms} ms</span><img src="data:image/png;base64,${b}"></figure>`).join('')}</body>`);
    await strip.locator('body').screenshot({ path: path.join(out, 'desktop-strip-after.png') });
    console.log('desktop-strip-after.png');
    await strip.close();
  }
  await thaw();
  // read both: open the stack (the front card is read), step to the second, close
  await bar.click();
  await page.waitForTimeout(700);
  if (after) assert.equal(await anim(), 'none', 'no nudge while the stack is open');
  await page.keyboard.press('ArrowDown');
  await page.waitForTimeout(700);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(700);
  assert.equal(await bar.getAttribute('aria-expanded'), 'false');
  // the frame before the reload: a reloaded page's phone header fades its menu button in on its own clock
  // the Escape gave focus back to the bar: its ring is the keyboard's, not the read state's, so it's let go first
  await page.evaluate(() => document.activeElement?.blur());
  await page.mouse.move(width / 2, 200);
  await page.waitForTimeout(1500);
  if (after) await shot('read');
  if (after) {
    assert.equal(await bar.getAttribute('data-unread'), 'false');
    assert.equal(await anim(), 'none');
    await load();
    assert.equal(await bar.getAttribute('data-unread'), 'false', 'read items stay read across a reload');
    assert.equal(await anim(), 'none');
    console.log('stored', await page.evaluate(() => Object.entries(localStorage).filter(([k]) => k.startsWith('rm-foryou-read:'))));
  }
  assert.deepEqual(errors, []);
  await page.close();
}

async function opened(url, phase, width, now) {
  const phone = width === 390, after = phase === 'after';
  const page = await browser.newPage({ viewport: { width, height: phone ? 844 : 900 }, isMobile: phone, hasTouch: phone, colorScheme: 'dark' });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(6000);
  await page.clock.setFixedTime(new Date(now));
  await page.addInitScript(() => localStorage.setItem('rm-foryou-read:sample-app', '["D12"]'));
  await page.goto(url + '/?mode=dark&tab=project', { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);
  await page.locator('#rm-startup').waitFor({ state: 'detached', timeout: 12000 });
  const bar = page.locator('.fy-bar');
  assert.equal(await bar.locator('.fy-bar-n').textContent(), '3');
  const deck = () => page.locator('.fy-deck-card').evaluateAll(cs => cs.map(c => [c.querySelector('[data-stack-card]')?.getAttribute('data-stack-card'), +c.dataset.depth, c.hasAttribute('data-unread')]).sort((a, b) => a[1] - b[1]));
  await bar.click();
  await page.waitForTimeout(800);
  if (after) {
    const order = await deck();
    console.log('open order', JSON.stringify(order));
    assert.equal(order.at(-1)[0], 'D12', 'the read card goes to the back');
    assert.deepEqual(order.map(o => o[2]), [true, true, false], 'unread cards marked');
    const edge = await page.locator('.fy-deck-card[data-depth="0"] .card.compact').first().evaluate(el => getComputedStyle(el).boxShadow);
    console.log('front edge', edge);
    assert.match(edge, /0px 0px 0px 2px inset/);
  }
  const name = [phone ? 'phone' : 'desktop', 'open', phase].join('-') + '.png';
  if (wanted(name)) { await page.screenshot({ path: path.join(out, name) }); console.log(name); }
  if (after) {
    // reading the front card moves nothing while open, and its edge stays until the next open
    const was = (await deck()).map(o => o[0]);
    await page.keyboard.press('ArrowDown');
    await page.waitForTimeout(700);
    const now2 = await deck();
    assert.deepEqual(now2.map(o => o[2]).sort(), [false, true, true], 'edges hold while open');
    assert.deepEqual([...now2.map(o => o[0]).slice(-1), ...now2.map(o => o[0]).slice(0, -1)], was, 'the order holds while open');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(600);
    // both unread were the front card in turn: read, so the bar is still and the next open has no edges
    assert.equal(await bar.getAttribute('data-unread'), 'false');
    await bar.click();
    await page.waitForTimeout(800);
    const again = await deck();
    console.log('reopened', JSON.stringify(again));
    assert.deepEqual(again.map(o => o[2]), [false, false, false], 'no edges once read');
  }
  assert.deepEqual(errors, []);
  await page.close();
}

const serve = async (file, now, dist, run) => {
  const server = spawn('node', ['board/e2e/fixture-server.mjs'], { stdio: ['ignore', 'pipe', 'inherit'],
    env: { ...process.env, FIXTURE_STATE: file, FIXTURE_NOW: now, FIXTURE_DIST: dist } });
  try {
    const url = await new Promise((resolve, reject) => {
      server.stdout.on('data', chunk => {
        const port = /localhost:(\d+)/.exec(chunk);
        if (port) resolve('http://127.0.0.1:' + port[1]);
      });
      server.on('exit', reject);
    });
    await run(url);
  } finally { server.kill(); }
};

try {
  const state = JSON.parse(fs.readFileSync(new URL('./fixture/state.json', import.meta.url)));
  state.questions = [];
  state.watch.runs = [];
  state.queue.run = [];
  const three = path.resolve(out, 'state-3.json');
  fs.writeFileSync(three, JSON.stringify(state));
  for (const [phase, dist] of [['before', base], ['after', 'board/dist']]) await serve(three, state.recordedAt, dist, async url => {
    for (const width of [1440, 390]) {
      await fetch(url + '/__fixture/reset', { method: 'POST' });
      await opened(url, phase, width, state.recordedAt);
    }
  });
  state.queue.look = [];
  const file = path.resolve(out, 'state-2.json');
  fs.writeFileSync(file, JSON.stringify(state));
  for (const [phase, dist] of [['before', base], ['after', 'board/dist']]) {
    const server = spawn('node', ['board/e2e/fixture-server.mjs'], { stdio: ['ignore', 'pipe', 'inherit'],
      env: { ...process.env, FIXTURE_STATE: file, FIXTURE_NOW: state.recordedAt, FIXTURE_DIST: dist } });
    try {
      const url = await new Promise((resolve, reject) => {
        server.stdout.on('data', chunk => {
          const port = /localhost:(\d+)/.exec(chunk);
          if (port) resolve('http://127.0.0.1:' + port[1]);
        });
        server.on('exit', reject);
      });
      for (const [width, reduce] of [[1440, false], [390, false], [1440, true]]) {
        await fetch(url + '/__fixture/reset', { method: 'POST' });
        await check(url, phase, width, state.recordedAt, reduce);
      }
    } finally { server.kill(); }
  }
} finally { await browser.close(); }
