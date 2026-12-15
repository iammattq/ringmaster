// Feed identical raw queue and inbox data through each build's own board modules.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { chromium } from 'playwright-core';

const [base, out, tag] = process.argv.slice(2);
// T696 checks both waits in the same column on both builds.
const waits = process.env.T696_WAITS === '1';
const now = new Date(process.env.FIXTURE_NOW);
const ago = min => new Date(+now - min * 60000).toISOString();
if (base === 'fixture') {
  const { progression } = await import(tag + '/core/board/progress.mjs');
  const { ideasOf } = await import(tag + '/core/board/ideas.mjs');
  const { holdersFor } = await import(tag + '/core/board/holder.mjs');
  const s = JSON.parse(fs.readFileSync('e2e/fixture/ideas.json'));
  const taken = s.progress.started.filter(t => ['T522', 'T516'].includes(t.id));
  const held = [
    { id: 'T522', at: ago(12), waiting: waits ? { on: 'conflict', files: ['app.ts'] } : { on: 'card', card: 'T514' } },
    { id: 'T516', at: ago(22), waiting: { on: 'release', versions: ['v0.53.0'] } },
  ];
  const inbox = {
    eng1: [{ at: ago(45), kind: 'done', text: 'T522 done' }, { at: ago(40), kind: 'answer', back: true, text: 'Fix the label' }],
    eng3: [{ at: ago(42), kind: 'progress', text: 'T516 faster loading' }],
  };
  const progress = progression({ taken, people: s.work.people, inbox, held });
  Object.assign(s.progress.stages, progress.stages);
  for (const { id } of taken) s.progress.facts[id] = progress.facts[id];
  if (waits) s.inReview = [];
  s.inReview.unshift(...ideasOf({ progress, taken }, +now).inReview);
  s.holders = holdersFor({ progress: s.progress, held });
  fs.writeFileSync(out, JSON.stringify(s));
  process.exit(0);
}

const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const browser = await chromium.launch({ executablePath });
try {
  for (const [width, height] of [[1440, 900], waits ? [390, 844] : [402, 874]]) {
    const phone = width < 500;
    const page = await browser.newPage({ viewport: { width, height }, isMobile: phone, hasTouch: phone, colorScheme: 'light', reducedMotion: 'reduce', timezoneId: 'UTC' });
    page.setDefaultTimeout(8000);
    await page.clock.setFixedTime(now);
    await page.goto(base + '?mode=light', { waitUntil: 'networkidle' });
    await page.locator('#rm-startup').waitFor({ state: 'detached' });
    await page.evaluate(() => document.fonts.ready);
    if (phone) await page.click(`[data-pill="${!waits && tag === 'before' ? 'In progress' : 'In review'}"]`);
    await page.waitForTimeout(900);
    if (waits) {
      const cards = page.locator('[data-review-card]');
      // Align the first card even if the longer holder changes the maximum scroll.
      await cards.first().evaluate((el, top) => {
        let scroller = el.parentElement;
        while (scroller && !/(auto|scroll)/.test(getComputedStyle(scroller).overflowY)) scroller = scroller.parentElement;
        (scroller || document.scrollingElement).scrollBy(0, el.getBoundingClientRect().top - top);
      }, phone ? 440 : 90);
      await page.waitForTimeout(400);
      await page.screenshot({ path: `${out}/waits-${width}-light-${tag}.png` });
      for (const [id, reason] of [['T522', 'main conflict'], ['T516', 'v0.53.0']]) {
        const card = page.locator(`[data-review-card="${id}"]:visible`).first();
        const text = await card.innerText();
        console.log(width, id, text);
        assert.equal(text.split(reason).length - 1, id === 'T522' && tag === 'before' ? 2 : 1);
        const holder = card.locator('.kb-holder');
        const box = await holder.boundingBox();
        assert.ok(box && box.y >= 0 && box.y + box.height <= height);
        if (tag === 'after') assert.ok(await holder.evaluate(el => {
          // The phone button extends its tap target to 44px. Measure just the text.
          const bounds = el.getBoundingClientRect();
          const range = document.createRange();
          range.selectNodeContents(el);
          return parseFloat(getComputedStyle(el.querySelector('.status-age')).paddingLeft) > 0 &&
            getComputedStyle(el.querySelector('.status-lead')).overflow === 'visible' &&
            [...range.getClientRects()].every(r => r.left >= bounds.left - 1 && r.right <= bounds.right + 1 &&
              r.top >= bounds.top - 1 && r.bottom <= bounds.bottom + 1);
        }));
      }
      await page.close();
      continue;
    }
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
