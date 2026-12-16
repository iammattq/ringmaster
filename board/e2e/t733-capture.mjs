import assert from 'node:assert/strict';
import fs from 'node:fs';
import { chromium } from 'playwright-core';
import { workerStatuses } from '../../core/board/pool-slots.mjs';

const [base, out, tag] = process.argv.slice(2);
if (base === 'fixture') {
  const s = JSON.parse(fs.readFileSync('e2e/fixture/ideas.json'));
  s.pool = 10;
  // All taken cards are now in review. Two new assignments have no taken row yet.
  s.progress.started = s.progress.started.filter(c => s.inReview.some(r => r.id === c.id));
  s.progress.stages.T531 = { stage: 'building', who: 'eng6' };
  s.progress.stages.T530 = { stage: 'building', who: 'eng5' };
  const people = [{ who: 'eng1', now: 'T522 Show the dry input' }, { who: 'eng3', now: 'T516 Faster level load' }, { who: 'eng5', now: 'T530: Resize tiles' },
    { who: 'eng6', now: 'T531: Align wire ends' }];
  const watch = { people: { eng3: { busy: true, job: 'PC', pcJob: { state: 'waiting', kind: 'suite', label: 'level-load', place: 2 } } } };
  const inbox = { eng2: { kind: 'done' }, eng5: { kind: 'question', text: 'Which tile size?', at: process.env.FIXTURE_NOW } };
  s.poolSlots = workerStatuses(s.pool, { eng1: true, eng3: true }, { people, progress: s.progress, inReview: s.inReview, watch, inbox });
  s.poolWhy = '1 card waits on T522';
  if (tag === 'failed') s.poolSlots = null;
  console.log(s.poolSlots);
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
    const head = page.locator('[data-column-head]:visible').filter({ hasText: 'In progress' }).first();
    const button = head.locator('[data-worker-count] button');
    const list = page.locator('.kb-workers:visible').first();
    if (tag === 'failed') {
      assert.match(await head.innerText(), /— \/ 10/);
      if (phone) assert.match(await page.locator('[data-pill="In progress"]:visible').first().innerText(), /— \/ 10/);
      await page.close();
      continue;
    }
    if (phone) {
      await page.evaluate(() => window.scrollTo(0, 190));
      await page.waitForTimeout(300);
    }
    if (tag === 'after') {
      assert.ok(await button.evaluate(el => parseFloat(getComputedStyle(el).paddingLeft) > 0));
      if (phone) assert.ok((await button.boundingBox()).height >= 44);
    }
    for (const view of ['closed', 'open']) {
      const frame = 'workers-' + width + '-' + mode + '-' + view + '-' + tag;
      if (view === 'open' && tag === 'after') {
        await button.press('Enter');
        await list.waitFor();
        console.log(await list.innerText());
        assert.match(await list.innerText(), /T522 · Show the dry input/);
        assert.match(await list.innerText(), /T530 · Resize tiles/);
        assert.equal(await list.locator('li').count(), 7);
        for (const word of ['working', 'waiting', 'in review', 'blocked', 'stopped', '4 free']) assert.ok((await list.innerText()).includes(word));
        assert.ok(await list.evaluate(el => el.scrollWidth <= el.clientWidth));
        assert.ok(await list.locator('li').first().evaluate(el =>
          getComputedStyle(el).borderTopColor !== getComputedStyle(el.closest('.column')).backgroundColor));
        const stopped = list.locator('li').filter({ hasText: 'stopped' });
        const box = await stopped.boundingBox();
        console.log('stopped', box);
        assert.ok(box.y + box.height <= height);
      }
      console.log(frame, await head.innerText());
      assert.ok(await head.evaluate(el => {
        const box = el.getBoundingClientRect();
        return box.top >= 0 && box.bottom <= innerHeight && box.left >= 0 && box.right <= innerWidth && document.documentElement.scrollWidth <= innerWidth;
      }));
      await page.screenshot({ path: out + '/' + frame + '.png' });
      assert.match(await head.innerText(), tag === 'after' ? /6\s*\/\s*10/ : /0\s*\/\s*10/);
    }
    if (tag === 'after') {
      await page.keyboard.press('Escape');
      await list.waitFor({ state: 'hidden' });
      await page.locator('[data-pool-line]:visible').first().click();
      await list.waitFor();
      await page.keyboard.press('Escape');
      await list.waitFor({ state: 'hidden' });
    }
    await page.close();
  }
} finally {
  await browser.close();
}
