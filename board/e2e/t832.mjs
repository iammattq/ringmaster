// T832: a look and a decide written with paragraphs, bold and a list, and a decide of one plain paragraph: each opened from
// its For you card, on main's build and this branch's, at 1440x900 and 390x844, dark. Checks the opened text (its Markdown
// on this branch only; the plain one the same box on both) and the card's preview (no marks). Frames into $HEAVY_OUT:
//   {look,decide,plain}-{1440,390}-{before,after}   the opened item
//   card-{1440,390}-{before,after}                  the look's For you card
//   run-390-{before,after}                          a run with a list, and a note with one
// Usage: node e2e/t832.mjs <main's built dist>   (from board/ on the PC; t832-pc.sh builds both)
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import { chromium } from 'playwright-core';

const out = process.env.HEAVY_OUT;
const LOOK = `The Flow map now runs to the **bottom of the window**, and For you and + float over it, as on the kanban.

When For you has nothing waiting and slides away, the map eases down into that space. What moved:

- **Landing paused…** sits in the map's top left corner, shown whole
- The map gains the 48 px landing row and the 88 px band under it
- On the phone the page still scrolls with the map`;
const DECIDE = `The map can keep its **landing line** in the corner, or drop it while nothing is paused.

Keeping it means one steady place to look. Dropping it means:

- a cleaner map on most days
- the line **appears** only when landing stops`;
const PLAIN = 'Should the settings header keep the title and the search on one line, or stack the search under the title? One line saves a row; stacked gives the search the full width on small screens.';
const RUN = `The map preview needs a **restart** to show the new build:

- it stops for a few seconds
- open pages reload by themselves`;
const NOTE = `Checked on the PC. If it doesn't come back:

- run it **once** more`;
const items = {
  look: { look: [{ id: 'L20', title: 'Flow map: the empty space at the bottom is gone', what: LOOK, branch: 'feat/map', verifiedAt: '9b2e7d41', screenshot: 'screenshot.jpg', target: 'target.jpg' }] },
  decide: { decide: [{ id: 'D20', title: 'Keep the landing line on the map?', q: DECIDE, rec: 'Keep it', options: ['Keep it', 'Only when paused'] }] },
  plain: { decide: [{ id: 'D21', title: 'Settings header layout', q: PLAIN, rec: 'One line', options: ['One line', 'Stacked'] }] },
  run: { run: [{ id: 'R20', title: 'Restart the map preview', what: RUN, note: NOTE, commands: ['systemctl --user restart map-preview'] }] },
};
const STARTS = { look: /^The Flow map now/, decide: /^The map can keep/, plain: /^Should the settings/, run: /^The map preview needs/ };
const MARKS = { look: { strong: 2, li: 3 }, decide: { strong: 2, li: 2 }, plain: { strong: 0, li: 0 }, run: { strong: 2, li: 3 } };
const state = JSON.parse(fs.readFileSync(new URL('./fixture/state.json', import.meta.url)));
state.watch.runs = [];
state.questions = [];

const dir = fs.mkdtempSync('/tmp/t832-');
const servers = [];
async function serve(name, phase) {
  const file = `${dir}/${name}.json`;
  fs.writeFileSync(file, JSON.stringify({ ...state, queue: { ...state.queue, decide: [], look: [], run: [], ...items[name] } }));
  const env = { ...process.env, FIXTURE_STATE: file, ...(phase === 'before' && { FIXTURE_DIST: process.argv[2] }) };
  const server = spawn(process.execPath, ['e2e/fixture-server.mjs'], { env });
  servers.push(server);
  server.stderr.pipe(process.stderr);
  return String((await once(server.stdout, 'data'))[0]).match(/http:\S+/)[0];
}

const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const browser = await chromium.launch({ executablePath });
/** One item on one build at one size: its card, then the opened item. Returns where its text sits. */
async function run(name, phase, width, url) {
  const phone = width === 390, tag = `${width}-${phase}`;
  const page = await browser.newPage({ viewport: { width, height: phone ? 844 : 900 }, isMobile: phone, hasTouch: phone, colorScheme: 'dark' });
  page.setDefaultTimeout(8000);
  page.on('pageerror', e => { console.error(e); process.exitCode = 1; });
  await page.clock.setFixedTime(new Date(state.recordedAt));
  await page.goto(url + '/?mode=dark&tab=project', { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);
  await page.locator('#rm-startup').waitFor({ state: 'detached', timeout: 12000 });
  await page.locator('.fy-bar').click();
  await page.waitForTimeout(800);
  const front = page.locator('.fy-deck-card[data-depth="0"]');
  const line = await front.locator('.line').textContent();
  if (phase === 'after') assert.ok(!line.includes('**') && !line.includes('\n- '), `${name} ${tag}: marks on the card: ${line}`);
  if (name === 'look') await page.screenshot({ path: `${out}/card-${tag}.png` });
  await front.locator('[data-card-title]').click();
  const dialog = page.getByRole('dialog').filter({ hasText: name === 'plain' ? 'Settings header layout' : /map/ }).last();
  const text = dialog.locator('p').filter({ hasText: STARTS[name] }).first();
  await text.waitFor();
  await page.waitForTimeout(1200);
  const marks = await dialog.evaluate(d => ({ strong: d.querySelectorAll('.md strong').length, li: d.querySelectorAll('.md li').length }));
  const want = phase === 'before' ? MARKS.plain : MARKS[name];
  assert.deepEqual(marks, want, `${name} ${tag}`);
  await page.screenshot({ path: `${out}/${name}-${tag}.png` });
  const box = await text.evaluate(el => { const r = el.getBoundingClientRect(), s = getComputedStyle(el); return [r.x, r.y, r.width, r.height, s.font, s.color]; });
  const next = await text.evaluate(el => { const root = el.closest('.md') ?? el; return root.nextElementSibling?.getBoundingClientRect().y; });
  await page.close();
  console.log('ok', name, tag);
  return [...box, next];
}

try {
  await Promise.all(Object.keys(items).map(async name => {
    const urls = [await serve(name, 'before'), await serve(name, 'after')];
    await Promise.all((name === 'run' ? [390] : [1440, 390]).map(async width => {
      const [before, after] = await Promise.all([run(name, 'before', width, urls[0]), run(name, 'after', width, urls[1])]);
      if (name === 'plain') { assert.deepEqual(after, before, `plain ${width}: moved`); console.log('ok plain', width, 'sits the same on both:', JSON.stringify(after)); }
    }));
  }));
} finally {
  await browser.close();
  for (const s of servers) s.kill();
  fs.rmSync(dir, { recursive: true, force: true });
}
