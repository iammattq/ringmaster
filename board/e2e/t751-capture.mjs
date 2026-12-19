// Run from the root with a built board and the main commit as argv[2].
// The browser bundle is unchanged. Feed it the same inbox through each revision's readers.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { resolve } from 'node:path';
import { chromium } from 'playwright-core';
import { preview } from 'vite';

const out = process.env.HEAVY_OUT;
const base = process.argv[2];
const original = fs.mkdtempSync(resolve('.t751-'));
fs.mkdirSync(out, { recursive: true });
const cases = ['building', 'sent-back', 'review'];
const at = minute => '2026-12-07T14:' + minute + ':00.000Z';
const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const browser = await chromium.launch({ executablePath });
const server = await preview({ configFile: false, build: { outDir: resolve('board/dist') }, preview: { host: '127.0.0.1', port: 0 } });
try {
  execFileSync('tar', ['-x', '-C', original], { input: execFileSync('git', ['archive', base, 'core'], { maxBuffer: 64 << 20 }) });
  for (const [tag, root] of [['before', original], ['after', resolve('.')]]) {
    const { progression } = await import(root + '/core/board/progress.mjs');
    const { holdersFor } = await import(root + '/core/board/holder.mjs');
    const { ideasOf } = await import(root + '/core/board/ideas.mjs');
    const { workerStatuses } = await import(root + '/core/board/pool-slots.mjs');
    for (const frame of cases) {
      const s = JSON.parse(fs.readFileSync('board/e2e/fixture/ideas.json'));
      const branch = 'feature/t522-dry-input';
      const lines = [];
      if (frame !== 'building') lines.push({ kind: 'done', at: at(45), text: 'T522 ready', branch });
      if (frame === 'sent-back') lines.push({ kind: 'answer', at: at(49), text: 'Fix the input label', back: true, branch });
      if (frame !== 'review') lines.push({ kind: 'progress', at: at(54), text: 'T522 step 2: testing the input label' });
      lines.push({ kind: 'answer', at: at(55), notice: 'rebase', back: true, branch, text: 'main moved' },
        { kind: 'rebased', at: at(58), text: 'T522 merged main in, checks green' });
      const people = s.work.people.filter(p => p.who === 'eng1');
      const taken = s.progress.started.filter(t => t.id === 'T522');
      const progress = progression({ people, taken, inbox: { eng1: lines } });
      const expected = tag === 'before' || frame === 'review' ? 'review' : 'building';
      assert.equal(progress.stages.T522.stage, expected);
      for (const key of ['stages', 'facts']) Object.assign(s.progress[key], progress[key]);
      s.inbox.eng1 = lines.at(-1);
      s.holders.T522 = holdersFor({ progress, inbox: s.inbox }).T522;
      s.inReview = ideasOf({ progress: s.progress, taken: s.progress.started, queue: s.queue }, Date.parse(s.at)).inReview;
      s.poolSlots = workerStatuses(s.pool, { eng1: true, eng3: true }, { ...s, people: s.work.people });
      const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, colorScheme: 'light', reducedMotion: 'reduce', timezoneId: 'UTC' });
      page.setDefaultTimeout(8000);
      await page.clock.setFixedTime(new Date(s.at));
      await page.routeWebSocket('**/api/live*', ws => ws.send(JSON.stringify({ type: 'state', state: s })));
      await page.route('**/api/**', r => r.fulfill({ json: new URL(r.request().url()).pathname.endsWith('/state') ? s : {} }));
      await page.goto(server.resolvedUrls.local[0] + '?mode=light', { waitUntil: 'networkidle' });
      await page.locator('#rm-startup').waitFor({ state: 'detached' });
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(900);
      const card = page.locator('article.card:visible').filter({ hasText: 'Show the dry input' }).first();
      console.log(frame, tag, s.holders.T522.lead, await card.innerText());
      const box = await card.boundingBox();
      assert.ok(box && box.y + box.height <= 1000);
      await page.screenshot({ path: out + '/' + frame + '-' + tag + '.png' });
      await page.close();
    }
  }
  fs.writeFileSync(out + '/index.html', `<!doctype html><html lang="en"><meta charset="utf-8"><title>T751 · After merging main</title>
<style>body{font:16px system-ui;margin:2rem;background:#f6f7fa;color:#182737}section{display:flex;gap:1rem}a{flex:1;color:inherit}img{width:100%;margin-top:.5rem}</style>
<h1>T751 · After merging main</h1><p>Follow T522, Show the dry input. Select a picture for full size.</p>
${cases.map((frame,i) => '<h2>' + ['First build', 'Sent back for fixes', 'Already in review'][i] + '</h2><section>' +
    ['before','after'].map(tag => `<a href="${frame}-${tag}.png">${tag}<img alt="${frame} ${tag}" src="${frame}-${tag}.png"></a>`).join('') + '</section>').join('')}</html>`);
} finally {
  await browser.close();
  await server.close();
  fs.rmSync(original, { recursive: true, force: true });
}
