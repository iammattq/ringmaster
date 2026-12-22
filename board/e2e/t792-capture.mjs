import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';

const [base, stage] = process.argv.slice(2);
const out = process.env.HEAVY_OUT;
const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const browser = await chromium.launch({ executablePath });

async function check(url, phase, width, count, now) {
  const phone = width === 390, after = phase === 'after';
  const page = await browser.newPage({ viewport: { width, height: phone ? 844 : 900 }, isMobile: phone, hasTouch: phone, colorScheme: 'dark' });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(6000);
  await page.clock.setFixedTime(new Date(now));
  await page.goto(url + '/?mode=dark&tab=project', { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);
  await page.locator('#rm-startup').waitFor({ state: 'detached', timeout: 12000 });
  const bar = page.locator('.fy-bar');
  const shot = async frame => {
    const name = [phone ? 'phone' : 'desktop', frame, phase].join('-') + '.png';
    if (stage === 'check') return;
    if (!fs.existsSync(path.join(out, name))) await page.screenshot({ path: path.join(out, name) });
    console.log(name);
  };
  if (count === 3) {
    // Main has no pulse or sheet. Its settled three-card row is the same baseline for all three frames.
    const pause = after && await page.addStyleTag({ content: '.fy-pulse, .fy-pulse::after, .fy-pulse .fy-bar-n { animation-play-state:paused!important; animation-delay:-105ms!important }' });
    const top = () => page.locator('[data-view-switch]').evaluate(el => el.getBoundingClientRect().top);
    const y = await top();
    await page.request.post(url + '/__fixture/pair');
    await page.locator(after ? '.fy-pulse' : '[data-pair="D14"]').first().waitFor({ state: 'attached' });
    await page.waitForTimeout(800);
    if (after) {
      assert.equal(await top(), y);
      console.log('ring', await bar.evaluate(el => getComputedStyle(el, '::after').boxShadow));
      await shot('pulse');
      await pause.evaluate(el => el.remove());
      await page.waitForTimeout(800);
    }
    await shot('rest');
  }
  if (after) {
    assert.equal(await bar.locator('.fy-bar-n').textContent(), String(count));
    const b = await bar.boundingBox(), add = await page.locator('[data-fab-trigger]').boundingBox();
    console.log('bar', b, 'add', add);
    assert(b.x + b.width < add.x);
    if (!count) assert(await bar.isDisabled());
    else {
      await bar.click();
      await page.waitForTimeout(800);
      const front = page.locator('.fy-deck-card[data-depth="0"]');
      const box = await front.boundingBox(), trigger = await bar.boundingBox();
      console.log('card', box, 'trigger', trigger);
      assert.equal(box.width, trigger.width);
      assert.equal(box.x, trigger.x);
      assert(box.y > 0 && box.y + box.height < trigger.y);
    }
  }
  if (count !== 3 || after) await shot(count ? 'open-' + count : 'empty');
  if (after && count && stage !== 'bar') {
    const front = page.locator('.fy-deck-card[data-depth="0"] [data-stack-card]');
    const id = () => front.getAttribute('data-stack-card');
    const start = await id();
    const swipe = async (x, y, dx, dy) => {
      const cdp = await page.context().newCDPSession(page);
      const send = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
      await send('touchStart', [{ x, y }]);
      for (let i = 1; i <= 8; ++i) await send('touchMove', [{ x: x + dx*i/8, y: y + dy*i/8 }]);
      await send('touchEnd', []);
      await cdp.detach();
    };
    if (phone) await swipe(150, 540, 0, 118);
    else await page.keyboard.press('ArrowDown');
    await page.waitForTimeout(650);
    assert.notEqual(await id(), start);
    if (phone) await swipe(150, 540, 0, -118);
    else await page.mouse.wheel(0, -100);
    await page.waitForTimeout(650);
    assert.equal(await id(), start);
    if (phone) await front.tap(); else await front.click();
    const dialog = page.locator('[role=dialog]:not(.fy-floating)').filter({ hasText: 'Primary button colour' }).first();
    await dialog.waitFor();
    await page.waitForTimeout(700);
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    await page.waitForTimeout(700);
    assert.equal(await bar.getAttribute('aria-expanded'), 'true');
    assert.equal(await id(), start);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(500);
    assert.equal(await bar.getAttribute('aria-expanded'), 'false');
    await bar.click();
    await page.waitForTimeout(550);
    await page.mouse.click(width - 8, 80);
    assert.equal(await bar.getAttribute('aria-expanded'), 'false');
    await page.waitForTimeout(500);
    await page.locator('[data-notify] > button').first().click();
    await page.locator('[data-notify-foot]').first().waitFor();
    await page.keyboard.press('Escape');
    await page.waitForTimeout(550);
    if (phone) {
      await swipe(330, 410, -260, 0);
      await page.waitForTimeout(950);
      console.log('column after swipe', await page.locator('[data-pill][aria-current=true]').first().getAttribute('data-pill'));
    }
    await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
    await page.waitForTimeout(500);
    const bottom = await page.evaluate(() => Math.max(...Array.from(document.querySelectorAll('.fab-room .card')).map(el => el.getBoundingClientRect()).filter(r => r.x >= 0 && r.x < innerWidth/2).map(r => r.bottom)));
    console.log('last card', bottom, 'bar', (await bar.boundingBox()).y);
    assert(bottom <= (await bar.boundingBox()).y);
  }
  assert.deepEqual(errors, []);
  await page.close();
}

try {
  for (const count of stage === 'bar' ? [3] : [3, 12, 0]) {
    const state = JSON.parse(fs.readFileSync(new URL('./fixture/state.json', import.meta.url)));
    state.questions = [];
    state.watch.runs = [];
    state.queue.run = [];
    if (count === 3) state.queue.look = [];
    if (!count) state.queue.look = state.queue.decide = [];
    while (count > 3 && state.queue.decide.length + state.queue.look.length < count) {
      const id = 'D' + (20 + state.queue.decide.length);
      state.queue.decide.push({ ...state.queue.decide[1], id, title: 'Layout review ' + id });
    }
    const file = path.resolve(out, 'state-' + count + '.json');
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
        for (const width of [1440, 390]) {
          await pageReset(url);
          await check(url, phase, width, count, state.recordedAt);
        }
      } finally { server.kill(); }
    }
  }
} finally { await browser.close(); }

async function pageReset(url) {
  await fetch(url + '/__fixture/reset', { method: 'POST' });
}
