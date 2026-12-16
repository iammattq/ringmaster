// From the root after building both boards, pass the output folder and main's board/dist.
// Serve the returned state.json with FIXTURE_STATE for the interactive preview.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';

const [out, base] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const state = JSON.parse(fs.readFileSync(new URL('./fixture/state.json', import.meta.url)));
state.questions = [];
state.ideas = ['Account settings', 'Onboarding'].map((title, i) => ({
  id: 'Q' + (i + 1), title, state: 'active', from: 'brainstorm', at: state.recordedAt,
  cards: i ? ['T7'] : [], messages: 0, track: {}, events: [],
}));
state.cardIdea = { T7: 'Q2' };
state.watch.runs = [];
state.queue.decide = [];
state.queue.run = [];
const look = state.queue.look[0];
look.id = 'L-T7';
look.what = 'Check the new heading and rounded button.';
delete look.links;
delete look.link;
const file = path.resolve(out, 'state.json');
fs.writeFileSync(file, JSON.stringify(state));
const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const browser = await chromium.launch({ executablePath });

async function check(url, phase, width, height) {
  const phone = width < 768;
  const page = await browser.newPage({ viewport: { width, height }, isMobile: phone, hasTouch: phone, colorScheme: 'light' });
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.clock.setFixedTime(new Date(state.recordedAt));
  await page.goto(url + '/?mode=light&tab=project&idea=Q1', { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);
  const card = page.locator('[data-stack-card="L-T7"]');
  const dialog = page.getByRole('dialog').filter({ hasText: look.title });
  const tab = page.locator('[data-view-switch] [aria-checked=true]');
  const shot = async frame => {
    const name = (phone ? 'phone' : 'desktop') + '-' + frame + '-' + phase + '.png';
    await page.waitForTimeout(950);
    const active = await tab.textContent();
    console.log(name, active);
    assert.equal(active.trim(), phase === 'before' ? 'Features' : 'Project');
    await page.screenshot({ path: path.join(out, name) });
  };
  if (phone) await card.tap(); else await card.click();
  await dialog.waitFor();
  await shot('open');
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  await shot('dismissed');

  if (phase === 'after' && phone) {
    // A notification can arrive far below Your work. Stay on the chosen column at its scroll position.
    await page.setViewportSize({ width, height: 620 });
    await page.locator('[data-pill="In progress"]').first().click();
    await page.waitForTimeout(900);
    const position = () => page.evaluate(() => [document.querySelector('[data-pill][aria-current=true]')?.dataset.pill, scrollY]);
    await page.evaluate(() => scrollTo(0, 150));
    await page.waitForTimeout(350);
    const start = await position();
    console.log('phone position', start);
    assert.equal(start[0], 'In progress');
    assert.ok(start[1] > 0);
    await page.evaluate(id => window.dispatchEvent(new CustomEvent('rm-open', { detail: id })), look.id);
    await dialog.waitFor();
    await page.waitForTimeout(800);
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    await page.waitForTimeout(900);
    assert.deepEqual(await position(), start);
  }
  assert.deepEqual(errors, []);
  await page.close();
}

try {
  for (const [phase, dist] of [['before', base], ['after', 'board/dist']]) {
    const server = spawn('node', ['board/e2e/fixture-server.mjs'], { stdio: ['ignore', 'pipe', 'inherit'],
      env: { ...process.env, FIXTURE_STATE: file, FIXTURE_NOW: state.recordedAt, FIXTURE_DIST: dist } });
    try {
      const url = await new Promise((resolve, reject) => {
        server.stdout.on('data', chunk => {
          const port = /localhost:(\d+)/.exec(chunk);
          if (port) resolve('http://127.0.0.1:' + port[1]);
        });
        server.on('exit', code => reject(new Error('Fixture exited ' + code)));
      });
      await check(url, phase, 1440, 1000);
      await check(url, phase, 430, 980);
    } finally { server.kill(); }
  }
} finally { await browser.close(); }
