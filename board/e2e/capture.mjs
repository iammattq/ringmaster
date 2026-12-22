#!/usr/bin/env node
// Screenshots of the board at desktop and phone width, and a short recording of a drag and a card opening into its
// dialog; the + window's New task form (T23, T482) empty and with two images, the queued card, and its dialog showing them.
// T541: the board's one shape, Project view (where it opens); Done by release replaces the Releases page's two shots.
// Run on the PC with the fixture server, through e2e/pc.sh (see README).
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import { openAdd, closeAdd, sendOf } from './add-menu.mjs';
import { show } from './flow-lib.mjs';

const [base, out] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser', '/snap/bin/chromium', '/usr/bin/google-chrome'].find(p => p && fs.existsSync(p));
if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
const pause = ms => new Promise(r => setTimeout(r, ms));
// every card fully drawn: wait out the arrivals and morphs still running (an endless one, the active ring, aside)
const settled = async page => { await page.evaluate(() => Promise.all(document.getAnimations().filter(a => a.effect?.getComputedTiming().iterations !== Infinity).map(a => a.finished.catch(() => {})))); await pause(150); };
const browser = await chromium.launch({ executablePath: exe, headless: true, args: ['--ignore-gpu-blocklist', '--enable-gpu', '--use-angle=gl'] });
const errors = [];
try {
  // stills: [name, query, text to click first]
  const shots = [
    ['work', '', ''],
    ['decide', '', 'Primary button colour'],
    ['look', '', 'Onboarding, second pass'],
    ['run', '', 'Rotate the staging key'],
    ['alarm', '', 'silent 25 min'],
    ['idea', '?tab=idea', ''],
  ];
  for (const [width, label] of [[1440, 'desktop'], [390, 'phone']]) {
    const page = await browser.newPage({ viewport: { width, height: width > 500 ? 900 : 844 }, deviceScaleFactor: width > 500 ? 1 : 2 });
    page.on('pageerror', e => errors.push(e.message));
    for (const [name, qs, click] of shots) {
      await page.goto(base + qs, { waitUntil: 'networkidle' }); await show(page, 'Kanban');
      await pause(800);
      // the designer's work is a stack (D240): fan it out so a card under a pile can be tapped
      if (click && !qs) { await page.getByRole('button', { name: /^Show all/ }).first().click(); await pause(900); }
      if (click) { await page.getByText(click, { exact: false }).first().click(); await pause(1100); }
      const dialog = !!click;
      await settled(page);
      await page.screenshot({ path: `${out}/${name}-${label}.png`, fullPage: !dialog });
    }
    // the + window's New task form (T23, T482): empty; then with two thumbnails; then the queued card and its dialog
    { await page.goto(base, { waitUntil: 'networkidle' }); await show(page, 'Kanban'); await pause(800);
      const task = await openAdd(page, 'task'); await pause(400); await settled(page);
      await page.screenshot({ path: `${out}/add-task-empty-${label}.png` });
      const png = Buffer.from(await page.evaluate(async () => { const c = Object.assign(document.createElement('canvas'), { width: 640, height: 400 }); const g = c.getContext('2d'); const gr = g.createLinearGradient(0, 0, 640, 400); gr.addColorStop(0, '#2b6'); gr.addColorStop(1, '#16a'); g.fillStyle = gr; g.fillRect(0, 0, 640, 400); g.fillStyle = '#fff'; g.fillRect(40, 40, 560, 48); g.fillRect(40, 120, 260, 220); const b = await new Promise(r => c.toBlob(r, 'image/png')); return [...new Uint8Array(await b.arrayBuffer())]; }));
      await page.locator('#add-task-text').fill('The header wraps on narrow screens: see the two screenshots');
      await task.locator('input[type="file"]').setInputFiles([{ name: 'a.png', mimeType: 'image/png', buffer: png }, { name: 'b.png', mimeType: 'image/png', buffer: png }]);
      await pause(1200); await settled(page);
      await page.screenshot({ path: `${out}/add-task-images-${label}.png` });
      await sendOf(page, 'task').click(); await pause(1300); await settled(page);
      const card = page.locator('[role="listitem"]', { hasText: 'The header wraps on narrow screens' }).first();
      await card.scrollIntoViewIfNeeded(); await card.screenshot({ path: `${out}/task-card-images-${label}.png` });
      await card.locator('[data-card-title]').click(); await pause(1300); await settled(page);
      await page.screenshot({ path: `${out}/task-dialog-images-${label}.png` });
      await page.keyboard.press('Escape'); await pause(900); }
    await page.close();
  }

  // the recording: a ready card (T8) dragged up Queued, then a card growing into its dialog and back
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, recordVideo: { dir: `${out}/video`, size: { width: 1280, height: 800 } } });
  const p = await ctx.newPage();
  p.on('pageerror', e => errors.push(e.message));
  await p.goto(base, { waitUntil: 'networkidle' }); await show(p, 'Kanban');
  await pause(900);
  const item = id => p.locator('[role="listitem"]', { hasText: id }).first();
  const a = await item('T8').boundingBox(), t = await item('T7').boundingBox();
  const from = { x: a.x + a.width / 2, y: a.y + 14 }, to = { x: t.x + t.width / 2, y: t.y + 8 };
  await p.mouse.move(from.x, from.y); await p.mouse.down(); await pause(120);
  for (let i = 1; i <= 45; i++) {
    const k = i / 45, e = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2;
    await p.mouse.move(from.x + (to.x - from.x) * e, from.y + (to.y - from.y) * e - Math.sin(k * Math.PI) * 50);
    await pause(16);
  }
  await pause(400); await p.mouse.up(); await pause(1200);
  await p.getByText('Primary button colour', { exact: false }).first().click(); await pause(1600);
  await p.keyboard.press('Escape'); await pause(1200);
  // the + window opening on New task and closing back into its button (T23, T482)
  await openAdd(p, 'task'); await pause(1600);
  await closeAdd(p); await pause(1200);
  await ctx.close();
} finally {
  await browser.close();
}
if (errors.length) console.log('page errors:', [...new Set(errors)].join(' | '));
console.log('captured in', out);
