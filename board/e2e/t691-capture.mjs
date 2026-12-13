// Feed identical raw queue and inbox data through each build's own board modules.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { chromium } from 'playwright-core';

const [base, out, tag] = process.argv.slice(2);
const now = new Date(process.env.FIXTURE_NOW);
const ago = min => new Date(+now - min * 60000).toISOString();
if (base === 'fixture') {
  const { progression } = await import(tag + '/core/board/progress.mjs');
  const { ideasOf } = await import(tag + '/core/board/ideas.mjs');
  const { holdersFor } = await import(tag + '/core/board/holder.mjs');
  const s = JSON.parse(fs.readFileSync('e2e/fixture/ideas.json'));
  const taken = s.progress.started.filter(t => ['T522', 'T516'].includes(t.id));
  const held = [
    { id: 'T522', at: ago(12), waiting: { on: 'card', card: 'T514' } },
    { id: 'T516', at: ago(22), waiting: { on: 'release', versions: ['v0.53.0'] } },
  ];
  const inbox = {
    eng1: [{ at: ago(45), kind: 'done', text: 'T522 done' }, { at: ago(40), kind: 'answer', back: true, text: 'Fix the label' }],
    eng3: [{ at: ago(42), kind: 'progress', text: 'T516 faster loading' }],
  };
  const progress = progression({ taken, people: s.work.people, inbox, held });
  Object.assign(s.progress.stages, progress.stages);
  for (const { id } of taken) s.progress.facts[id] = progress.facts[id];
  s.inReview.unshift(...ideasOf({ progress, taken }, +now).inReview);
  s.holders = holdersFor({ progress: s.progress, held });
  fs.writeFileSync(out, JSON.stringify(s));
  process.exit(0);
}

const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const browser = await chromium.launch({ executablePath });
try {
  for (const [width, height] of [[1440, 900], [402, 874]]) {
    const phone = width === 402;
    const page = await browser.newPage({ viewport: { width, height }, isMobile: phone, hasTouch: phone, colorScheme: 'light', reducedMotion: 'reduce', timezoneId: 'UTC' });
    page.setDefaultTimeout(8000);
    await page.clock.setFixedTime(now);
    await page.goto(base + '?mode=light', { waitUntil: 'networkidle' });
    await page.locator('#rm-startup').waitFor({ state: 'detached' });
    await page.evaluate(() => document.fonts.ready);
    if (phone) await page.click(`[data-pill="${tag === 'before' ? 'In progress' : 'In review'}"]`);
    await page.waitForTimeout(900);
    await page.screenshot({ path: `${out}/approved-${width}-light-${tag}.png` });
    for (const [id, old, wait] of [['T522', 'sent back', 'T514'], ['T516', 'no word for', 'v0.53.0']]) {
      const card = page.locator(`[data-id="${id}"]:visible`).first();
      const text = await card.innerText();
      console.log(width, id, text);
      assert.ok(text.includes(tag === 'before' ? old : 'Approved · landing · waits for ' + wait));
    }
    await page.close();
  }
} finally {
  await browser.close();
}
