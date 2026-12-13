// Run with t674-pc.sh. Check the untouched trigger and the explicit Sonnet label.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { chromium } from 'playwright-core';
import { FIELD, openAdd } from './add-menu.mjs';

const [base, out, tag] = process.argv.slice(2);
const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const browser = await chromium.launch({ executablePath });
try {
  for (const [width, height] of [[1440, 900], [390, 844]]) {
    const phone = width === 390;
    const page = await browser.newPage({ viewport: { width, height }, isMobile: phone, hasTouch: phone, colorScheme: 'dark', reducedMotion: 'reduce' });
    const press = l => phone ? l.tap() : l.click();
    await fetch(base + '__fixture/reset', { method: 'POST' });
    await page.goto(base + '?mode=dark', { waitUntil: 'networkidle' });
    await page.locator('#rm-startup').waitFor({ state: 'detached' });
    await page.evaluate(() => document.fonts.ready);
    const form = await openAdd(page, 'task', press);
    await page.locator(FIELD.task).fill('Check the project worker');
    const trigger = form.locator('[data-task-pick-trigger]');
    await press(trigger);
    const sonnet = page.locator('[data-pick-model="sonnet"]');
    await sonnet.waitFor();
    await page.mouse.move(4, height - 4);
    await page.waitForTimeout(600);
    await page.screenshot({ path: `${out}/picker-${width}-dark-${tag}.png` });
    console.log(tag, width, await trigger.textContent());
    assert.equal(await trigger.textContent(), tag === 'before' ? 'Opus' : 'Codex · Default');
    await press(sonnet);
    assert.equal(await trigger.textContent(), 'Sonnet');
    await page.close();
  }
} finally { await browser.close(); }
