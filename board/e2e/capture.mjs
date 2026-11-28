#!/usr/bin/env node
// Screenshots of the board at desktop and phone width, and a short recording of a drag and a card opening into its
// dialog; the add menu's New idea form (T23, T259) empty and with two images, the card that says so, and its dialog. Run on the PC with the fixture server, through e2e/pc.sh (see README).
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import { openAdd, closeAdd, sendOf } from './add-menu.mjs';
import { openRail } from './rail.mjs';

const [base, out] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser', '/snap/bin/chromium', '/usr/bin/google-chrome'].find(p => p && fs.existsSync(p));
if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
const pause = ms => new Promise(r => setTimeout(r, ms));
// every card fully drawn: wait out the arrivals and morphs still running (an endless one, the active ring, aside)
const settled = async page => { await page.evaluate(() => Promise.all(document.getAnimations().filter(a => a.effect?.getComputedTiming().iterations !== Infinity).map(a => a.finished.catch(() => {})))); await pause(150); };
const browser = await chromium.launch({ executablePath: exe, headless: true, args: ['--ignore-gpu-blocklist', '--enable-gpu', '--use-angle=gl'] });
openRail(browser); // T268: Ideas' column open on desktop, as these checks read it
const errors = [];
try {
  // stills: [name, query, text to click first]
  const shots = [
    ['work', '', ''],
    ['decide', '', 'Primary button colour'],
    ['look', '', 'Onboarding, second pass'],
    ['run', '', 'Rotate the staging key'],
    ['alarm', '', 'silent 25 min'],
    ['completed-upcoming', '?tab=done', ''],
    ['completed-earlier', '?tab=done', 'Earlier releases'],
  ];
  for (const [width, label] of [[1440, 'desktop'], [390, 'phone']]) {
    const page = await browser.newPage({ viewport: { width, height: width > 500 ? 900 : 844 }, deviceScaleFactor: width > 500 ? 1 : 2 });
    page.on('pageerror', e => errors.push(e.message));
    for (const [name, qs, click] of shots) {
      await page.goto(base + qs, { waitUntil: 'networkidle' });
      await pause(800);
      // the designer's work is a stack (D240): fan it out so a card under a pile can be tapped
      if (click && !qs) { await page.getByRole('button', { name: /^Show all/ }).first().click(); await pause(900); }
      if (click) { await page.getByText(click, { exact: false }).first().click(); await pause(1100); }
      const dialog = click && name !== 'completed-earlier';
      await settled(page);
      await page.screenshot({ path: `${out}/${name}-${label}.png`, fullPage: !dialog });
    }
    // the add menu's New idea form (T23, T259): empty; then with two thumbnails beside the existing card dialog; then the card
    { await page.goto(base, { waitUntil: 'networkidle' }); await pause(800);
      if (width < 500) { await page.getByRole('button', { name: /^Ideas/ }).click(); await pause(900); }
      const idea = await openAdd(page, 'idea'); await pause(400); await settled(page);
      await page.screenshot({ path: `${out}/add-todo-empty-${label}.png` });
      const png = Buffer.from(await page.evaluate(async () => { const c = Object.assign(document.createElement('canvas'), { width: 640, height: 400 }); const g = c.getContext('2d'); const gr = g.createLinearGradient(0, 0, 640, 400); gr.addColorStop(0, '#2b6'); gr.addColorStop(1, '#16a'); g.fillStyle = gr; g.fillRect(0, 0, 640, 400); g.fillStyle = '#fff'; g.fillRect(40, 40, 560, 48); g.fillRect(40, 120, 260, 220); const b = await new Promise(r => c.toBlob(r, 'image/png')); return [...new Uint8Array(await b.arrayBuffer())]; }));
      await idea.getByLabel('Idea', { exact: true }).fill('The header wraps on narrow screens: see the two screenshots');
      await idea.locator('input[type="file"]').setInputFiles([{ name: 'a.png', mimeType: 'image/png', buffer: png }, { name: 'b.png', mimeType: 'image/png', buffer: png }]);
      await pause(1200); await settled(page);
      await page.screenshot({ path: `${out}/add-todo-images-${label}.png` });
      await sendOf(page, 'idea').click(); await pause(1300); await settled(page);
      const card = page.getByRole('list', { name: 'Ideas' }).locator('[role="listitem"]').first();
      await card.screenshot({ path: `${out}/todo-card-images-${label}.png` });
      await card.locator('[data-card-title]').click(); await pause(1300); await settled(page);
      await page.screenshot({ path: `${out}/todo-dialog-images-${label}.png` });
      await page.keyboard.press('Escape'); await pause(900); }
    await page.close();
  }

  // the recording: a to-do dragged into Queued, then a card growing into its dialog and back
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, recordVideo: { dir: `${out}/video`, size: { width: 1280, height: 800 } } });
  const p = await ctx.newPage();
  p.on('pageerror', e => errors.push(e.message));
  await p.goto(base, { waitUntil: 'networkidle' });
  await pause(900);
  const item = id => p.locator('[role="listitem"]', { hasText: id }).first();
  const a = await item('T5').boundingBox(), t = await item('T6').boundingBox();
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
  // the add menu opening on New idea and closing back into its button (T23, T259)
  await openAdd(p, 'idea'); await pause(1600);
  await closeAdd(p); await pause(1200);
  await ctx.close();
} finally {
  await browser.close();
}
if (errors.length) console.log('page errors:', [...new Set(errors)].join(' | '));
console.log('captured in', out);
