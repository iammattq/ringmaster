import assert from 'node:assert/strict';
import fs from 'node:fs';
import { chromium } from 'playwright-core';
import { poolWhy } from '../../core/board/pool-why.mjs';
import { openItems } from '../../core/queue-lib.mjs';

const [base, out, tag] = process.argv.slice(2);
if (base === 'fixture') {
  const s = JSON.parse(fs.readFileSync('e2e/fixture/ideas.json'));
  const at = s.recordedAt;
  s.next[0].hold = { at, reason: 'waiting for D-Q715colour' };
  // T523 already waits for T522.
  s.next.push({ id: 'T524', at, text: 'New mixer colours', hold: { at, reason: 'after v1.2.0' } });
  s.queue.decide.push({ id: 'D-tiles', title: 'Keep the tile size?', q: 'Keep it?', options: ['Yes', 'No'], rec: 'Yes' });
  s.answers['D-tiles'] = 'Yes';
  s.next.push({ id: 'T525', at, text: 'Tile size', hold: { at, reason: 'D-tiles' } },
    { id: 'T526', at, text: 'Mixer labels' });
  s.poolSlots = { busy: 2, free: 2 };
  s.poolWhy = poolWhy(s.next, openItems(s.queue, s.answers), { answers: s.answers });
  fs.writeFileSync(out, JSON.stringify(s));
  process.exit(0);
}

const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const browser = await chromium.launch({ executablePath });
try {
  for (const [width, height, mode] of [[402, 874, 'light'], [1440, 900, 'dark']]) {
    const phone = width < 500;
    const page = await browser.newPage({ viewport: { width, height }, isMobile: phone, hasTouch: phone, colorScheme: mode, reducedMotion: 'reduce', timezoneId: 'UTC' });
    page.setDefaultTimeout(8000);
    await page.clock.setFixedTime(new Date(process.env.FIXTURE_NOW));
    await page.goto(base + '?mode=' + mode, { waitUntil: 'networkidle' });
    await page.locator('#rm-startup').waitFor({ state: 'detached' });
    await page.evaluate(() => document.fonts.ready);
    if (phone) await page.locator('[data-pill="In progress"]').first().tap();
    await page.waitForTimeout(900);
    const frame = 'pool-' + width + '-' + mode + '-' + tag;
    await page.screenshot({ path: out + '/' + frame + '.png' });
    if (tag === 'after') {
      const line = page.locator('[data-pool-line]:visible').first();
      console.log(frame, await line.innerText());
      assert.match(await line.innerText(), /^2 busy · 2 free:\s+1 card waits on you \(D-Q715colour\), 1 on T522, 1 on v1\.2\.0, 1 card held for another reason, 1 queued, ready to start$/);
      assert.ok(await line.evaluate(el => el.scrollWidth <= el.clientWidth && document.documentElement.scrollWidth <= innerWidth));
      assert.ok(await line.locator('span span').evaluate(el => el.scrollHeight <= parseFloat(getComputedStyle(el).lineHeight) + 1));
      assert.ok(await line.evaluate(el => el.querySelector('span').getBoundingClientRect().top >= el.querySelector('strong').getBoundingClientRect().bottom));
    }
    await page.close();
  }
} finally {
  await browser.close();
}
