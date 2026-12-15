// From the root, supply the published T712 folder as study/ and its snapshot.json in input.
// node board/e2e/t740-capture.mjs out input after=board/dist [before=...]
import { execFileSync } from 'node:child_process';
import { preview } from 'vite';
import { chromium } from 'playwright-core';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';

const [out, input, ...builds] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const json = path => JSON.parse(readFileSync(path, 'utf8'));
const { month, landed, selected } = json(input + '/snapshot.json');
const state = json('board/e2e/fixture/state.json');
state.project.name = state.projects[0].name = landed.name;
state.metrics = json('board/e2e/fixture/metrics.json');
const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && existsSync(p));
const browser = await chromium.launch({ executablePath });
const errors = [];
async function serve(dir, run) {
  const server = await preview({ configFile: false, build: { outDir: resolve(dir) }, preview: { host: '127.0.0.1', port: 0 } });
  try { await run(server.resolvedUrls.local[0]); } finally { await server.close(); }
}
const desktop = { width: 1440, height: 900 };
try {
  await serve(input + '/study', async url => {
    const page = await browser.newPage({ viewport: desktop });
    await page.goto(url + '?day=' + selected[0]);
    await page.locator('.proposal').waitFor({ timeout: 5000 });
    await page.evaluate(() => document.fonts.ready);
    await page.locator('.proposal').screenshot({ path: out + '/dec12-study.png' });
    await page.close();
  });
  for (const build of builds) {
    const [label, dir] = build.split('=');
    const after = label === 'after';
    await serve(dir, async url => {
      for (const [viewport, theme] of [[desktop, 'light'], [desktop, 'dark'], [{ width: 390, height: 844 }, 'light']]) {
        const phone = viewport.width === 390;
        const page = await browser.newPage({ viewport, hasTouch: phone, isMobile: phone, colorScheme: theme, reducedMotion: 'reduce' });
        page.setDefaultTimeout(6000);
        page.on('pageerror', e => { errors.push(e.message); console.error(e.message); });
        await page.routeWebSocket('**/api/live*', ws => ws.send(JSON.stringify({ type: 'state', state })));
        await page.route('**/api/**', route => {
          const key = new URL(route.request().url()).pathname.split('/').at(-1);
          return route.fulfill({ json: { state, month, landed }[key] ?? {} });
        });
        await page.goto(url + '?mode=' + theme + '&tab=metrics&metrics=month', { waitUntil: 'networkidle' });
        const group = page.locator('[data-month] [role=group]').first();
        const panel = page.locator('.month-day');
        const row = page.locator('.month-strip button');
        const summary = panel.locator('summary');
        const tag = viewport.width + '-' + theme;
        async function pick(day) {
          await page.mouse.move(1, 1);
          await group.press('Home');
          for (let i = 0; i < month.days.findIndex(d => d.day === day); i++) await group.press('ArrowRight');
          await group.evaluate(el => el.blur());
          await page.evaluate(() => { scrollTo(0, 0); return document.fonts.ready; });
          await page.waitForTimeout(300);
        }
        async function shot(frame) {
          const file = frame + '-' + tag + '-' + label;
          console.log(file, await page.evaluate(() => [scrollY, innerWidth, document.documentElement.scrollWidth]));
          await page.screenshot({ path: out + '/' + file + '.png' });
          assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth &&
            [...document.querySelectorAll('.month-day article,.model-chart,.month-strip button')].every(el => el.scrollWidth <= el.clientWidth + 1)));
        }
        await page.waitForTimeout(1500);
        await pick(selected[0]);
        await shot('month');
        if (after) {
          assert.deepEqual(await panel.locator('strong').allInnerTexts(), ['188.8', '150', '$1,160', '55 min']);
          assert.deepEqual(await panel.locator('.heading>span').allInnerTexts(), ['+294%', '+362%', '+210%', 'At median']);
          assert.ok(await panel.locator('.model-chart .mix i').evaluateAll(els => els.length === 5 && els.every(el => el.getBoundingClientRect().width >= 3)));
          assert.equal(await panel.locator('article .mix i').count(), 4);
          assert.ok(await page.locator('[data-chart=cards]').isVisible());
          if (!phone && theme === 'light') await panel.screenshot({ path: out + '/dec12-live.png' });
          await summary.click();
          await page.mouse.move(1, 1);
          const text = await panel.innerText();
          for (const n of (await page.locator('[data-readout]').textContent()).match(/\d+(?:[.,]\d+)*(?:[kMB])?/g)) assert.ok(text.includes(n), n);
        }
        await page.evaluate(y => scrollTo(0, y), phone ? 580 : 100);
        await shot('notes');
        if (after) await summary.click();
        await page.mouse.move(1, 1);
        if (after && !phone && theme === 'light') {
          const frames = [];
          for (let i = 0; i <= 45; i++) {
            await page.evaluate(y => scrollTo(0, y), i * 24);
            frames.push(await page.screenshot({ type: 'jpeg', quality: 90 }));
          }
          execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'image2pipe', '-framerate', '15', '-i', '-',
            '-vf', 'tpad=stop_mode=clone:stop_duration=1', '-pix_fmt', 'yuv420p', out + '/scroll.mp4'], { input: Buffer.concat(frames) });
        }
        await page.evaluate(() => scrollTo(0, 1080));
        await page.waitForTimeout(300);
        await shot('stuck');
        if (after) {
          assert.equal(await row.locator('.completed').innerText(), '150 cards completed');
          assert.ok(await row.evaluate(el => Math.abs(el.getBoundingClientRect().top - parseFloat(getComputedStyle(el.parentElement).top)) < 2));
          await group.press('ArrowLeft');
          assert.match(await row.innerText(), /Dec 11/);
          await row.click();
          await row.waitFor({ state: 'hidden' });
        }
        await pick(selected[1]);
        await shot('missing');
        if (after) {
          assert.equal(await panel.locator('.heading>span').count(), 2);
          assert.equal(await panel.locator('strong').nth(1).innerText(), '—');
          assert.match(await panel.innerText(), /Nov 24/);
          assert.match(await panel.innerText(), /flagged.*Fable/);
          await page.evaluate(() => scrollTo(0, 1080));
          await row.waitFor();
          assert.equal(await row.locator('.completed').innerText(), '— cards completed');
        }
        await page.close();
      }
    });
  }
  assert.deepEqual(errors, []);
} finally { await browser.close(); }
