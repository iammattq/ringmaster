import assert from 'node:assert/strict';
import fs from 'node:fs';
import { chromium } from 'playwright-core';

const [base, out, tag, input] = process.argv.slice(2);
// T711 reuses the T710 runner's build and fixture slots on both revisions.
const phase = process.env.T711 ? ({ near: 'no-history', over: 'together' }[input] ?? input) : input;
const seconds = { 'no-history': 180, together: 180, third: 180, near: 515, over: 660, rerun: 660 }[phase];
const now = new Date(process.env.FIXTURE_NOW);
if (base === 'fixture') {
  const { landingLine, landingProgress } = await import(tag + '/core/landing-line.mjs');
  const s = JSON.parse(fs.readFileSync('e2e/fixture/ideas.json'));
  const at = new Date(Date.parse(s.recordedAt) - seconds * 1000).toISOString();
  const round = { state: 'running', cards: ['T449'], step: 'whole suite', at, stepAt: at, about: 540, stepAbout: 540 };
  if (phase === 'no-history') {
    const { stepSecs } = await import(tag + '/core/suite.mjs');
    round.about = round.stepAbout = stepSecs(round.step, 1, [], () => []);
  }
  if (phase === 'together') round.cards.push('T450');
  if (phase === 'rerun') Object.assign(round, { step: 'rerun', stepAt: new Date(Date.parse(s.recordedAt) - 5000).toISOString(), stepAbout: 25 });
  s.landing = landingLine(round, [], Date.parse(s.recordedAt));
  s.landingProgress = landingProgress?.(round);
  fs.writeFileSync(out, JSON.stringify(s));
  process.exit(0);
}

const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const browser = await chromium.launch({ executablePath });
try {
  for (const [width, height] of [[1440, 900], [390, 844]]) for (const mode of ['light', 'dark']) {
    const phone = width < 500;
    const page = await browser.newPage({ viewport: { width, height }, isMobile: phone, hasTouch: phone, colorScheme: mode, reducedMotion: 'reduce', timezoneId: 'UTC' });
    page.setDefaultTimeout(8000);
    await page.clock.setFixedTime(now);
    await page.goto(base + '?mode=' + mode, { waitUntil: 'networkidle' });
    await page.locator('#rm-startup').waitFor({ state: 'detached' });
    await page.evaluate(() => document.fonts.ready);
    if (phone) await page.click('[data-pill="In review"]');
    const line = page.locator('[data-landing-strip]');
    await line.waitFor();
    await page.waitForTimeout(700);
    const frame = phase + '-' + width + '-' + mode + '-' + tag;
    console.log(frame, await line.innerText());
    await page.screenshot({ path: out + '/' + frame + '.png' });
    if (tag === 'after') {
      const bar = line.getByRole('meter');
      if (phase === 'no-history') {
        assert.equal(await bar.count(), 0);
        assert.equal(await line.locator('.landing-timer').innerText(), 'Landing: T449 · 3:00');
        await page.clock.setFixedTime(new Date(+now + 1000));
        await line.getByText('3:01', { exact: true }).waitFor();
        await page.close();
        continue;
      }
      if (phase === 'together') assert.match(await line.innerText(), /T449, T450 tested together\s+3:00/);
      const expected = phase === 'rerun' ? 20 : Math.min(97, seconds / 5.4);
      assert.ok(Math.abs(Number(await bar.getAttribute('aria-valuenow')) - expected) < 1);
      if (phase === 'rerun') assert.match(await line.innerText(), /11:00\s+rerun: 0:05 of about 0:25/);
      assert.ok(await line.locator('.landing-timer *').evaluateAll(nodes => nodes.every(n => getComputedStyle(n).transitionDuration === '0s')));
      if (phase === 'over') assert.match(await line.innerText(), /11:00\s+2:00 over the usual 9:00/);
      if (phase === 'third' && !phone && mode === 'light') {
        for (let i = 0; i < 4; i++) {
          await page.clock.setFixedTime(new Date(+now + i * 1000));
          await line.getByText('3:0' + i, { exact: true }).waitFor();
          await line.screenshot({ path: out + '/../tick' + i + '.png' });
        }
      }
    }
    await page.close();
  }
} finally { await browser.close(); }
