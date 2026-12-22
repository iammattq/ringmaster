// T840: the PM's log reads newest first, 20 lines in the PM's panel and 5 in In progress's strip, with a clear gap
// between lines. Run from board/ on the PC (t840-pc.sh, which builds both). `--before` (FIXTURE_DIST: main's build)
// takes the before frames alone, with the same board, sizes and theme.
// Frames, each {before,after}, dark, each view as it opens:
//   panel-390 (the sheet, 390 x 844), panel-1440 and strip-1440 (1440 x 900)
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import { chromium } from 'playwright-core';
import { board } from './flow-lib.mjs';

const out = process.env.HEAVY_OUT, before = process.argv.includes('--before'), tag = before ? 'before' : 'after';
const state = board([['building', 'eng1'], ['building', 'eng2'], ['review', 'eng5'], ['checks', 'eng7'], ['landing', 'eng9']]);
const now = Date.parse(state.recordedAt);
// ten lines like the designer's screenshot (one row, two, and too long for two), three times over: the log's 30
const LINES = [
  ['reviewing', 'Reviewing the export guide'],
  ['started', 'Started T832: The text response should match the formatting of the question it answers'],
  ['released', 'Released v0.57.0'],
  ['other', 'Took T830 off the queue: Done by the PM: tagged v0.56.1 directly (answered on the board: Done: I tagged v0.56.1 and pushed it)'],
  ['merged', 'Merged T825: Fix: Release… opens the release window again, on Kanban and Flow'],
  ['started', 'Started T829: The whole app needs to condense, stepping down the font size scale. It is too large today. Spacing too'],
  ['waiting', "Asked the designer D-T829where: Smaller text everywhere (T829): the board only, or Levain's type scale too?"],
  ['started', "Started T827: I can't tap the interview cards on the line"],
  ['back', "Sent eng2's work back: 2dacfb13 passed recheck (merge and the cull rule are sound). The look gate refuses the after capture"],
  ['answered', 'Answered eng3: keep the old export format for now'],
];
state.pmLog = Array.from({ length: 30 }, (_, i) => ({ at: new Date(now - (i * 4 + 1) * 60000).toISOString(), kind: LINES[i % 10][0], text: LINES[i % 10][1] + (i < 10 ? '' : ` (${i})`) }));
state.pm = { state: 'working', since: now - 77000, tokens: 142000, cost: 3.2 };
state.hidden = ['PM'];

const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const browser = await chromium.launch({ executablePath });
const file = `${out}/t840-${tag}.json`;
fs.writeFileSync(file, JSON.stringify(state));
const server = spawn(process.execPath, ['e2e/fixture-server.mjs'], { env: { ...process.env, FIXTURE_STATE: file, FIXTURE_NOW: state.recordedAt } });
server.stderr.pipe(process.stderr);
const url = String((await once(server.stdout, 'data'))[0]).match(/http:\S+/)[0];
fs.rmSync(file);

async function open(width) {
  const phone = width === 390;
  const context = await browser.newContext({ viewport: { width, height: phone ? 844 : 900 }, deviceScaleFactor: 2, isMobile: phone, hasTouch: phone, colorScheme: 'dark' });
  const p = await context.newPage();
  p.setDefaultTimeout(10000);
  p.on('pageerror', e => { console.error(e); process.exitCode = 1; });
  await p.clock.setFixedTime(new Date(state.recordedAt));
  await p.route('**/api/flow*', r => r.fulfill({ json: { cards: {}, last: null } }));
  await p.goto(url + '/?mode=dark&tab=project', { waitUntil: 'networkidle' });
  await p.evaluate(() => document.fonts.ready);
  await p.waitForSelector('#rm-startup', { state: 'detached' });
  if (!await p.locator('[data-flow-switch]').count()) await p.getByRole('radio', { name: 'Project' }).click();
  return p;
}
const view = async (p, flow) => {
  if ((await p.locator('.flow-map').count() > 0) !== flow) await p.locator('[data-flow-switch]').click();
  if (flow) await p.locator('[data-pm-stop]').waitFor();
  await p.waitForTimeout(1500);
};

/** The log as drawn: its lines, the space between one line's words and the next's, a line's own rows, and what's in view. */
async function check(p, root, what, count) {
  const r = await p.locator(`${root} [data-pm-log]`).first().evaluate(log => {
    const items = [...log.querySelector('.pm-lines').children], text = items.map(li => li.querySelector('.pm-text'));
    const box = text.map(t => t.getBoundingClientRect()), row = parseFloat(getComputedStyle(text[0]).lineHeight);
    let s = log; while (s && !(/auto|scroll/.test(getComputedStyle(s).overflowY) && s.scrollHeight > s.clientHeight)) s = s.parentElement;
    const head = log.querySelector('.pm-head').getBoundingClientRect();
    return {
      texts: text.map(t => t.title), rows: box.map(b => Math.round(b.height / row)),
      gaps: box.slice(1).map((b, i) => +(b.top - box[i].bottom).toFixed(1)),
      headToFirst: +(box[0].top - head.bottom).toFixed(1), headInView: head.top >= 0 && head.bottom <= innerHeight,
      scroll: s && s !== document.scrollingElement ? s.scrollTop : 0, wide: log.scrollWidth > log.clientWidth + 1,
      loops: items.map(li => getComputedStyle(li.querySelector('.pm-kind > svg')).animationName),
    };
  });
  console.log(tag, what, JSON.stringify({ lines: r.texts.length, first: r.texts[0], last: r.texts.at(-1), rows: r.rows.join(''), gaps: [...new Set(r.gaps)], headToFirst: r.headToFirst, scroll: r.scroll }));
  if (before) return;
  assert.deepEqual(r.texts, state.pmLog.slice(0, count).map(l => l.text), `${what}: the newest ${count}, newest first`);
  assert.ok(r.rows.includes(2), `${what}: some lines take two rows`);
  assert.ok(r.gaps.every(g => g >= 11.5), `${what}: 12 px or more between lines`);
  assert.ok(r.headInView && r.headToFirst >= 0, `${what}: the PM's status line is over them, in view`);
  assert.equal(r.scroll, 0, `${what}: opens at the top`);
  assert.equal(r.wide, false, `${what}: nothing runs over`);
  assert.notEqual(r.loops[0], 'none', `${what}: the newest line's icon loops`);
  assert.ok(r.loops.slice(1).every(n => n === 'none'), `${what}: the older ones are still`);
}

/** A frame with the newest line's icon at rest (1.5 s into its 3 s loop), not caught mid-blink. */
async function shot(p, name) {
  await p.evaluate(() => { for (const a of document.getAnimations()) if (/^rm-pm-(?!in$)/.test(a.animationName ?? '')) { a.pause(); a.currentTime = 1500; } });
  await p.waitForTimeout(100);
  await p.screenshot({ path: `${out}/${name}-${tag}.png` });
}

try {
  // the two sizes at once
  const done = await Promise.allSettled([390, 1440].map(async width => {
    const p = await open(width), phone = width === 390;
    await view(p, false);
    if (phone) { await p.locator('[data-pill="In progress"]').first().tap(); await p.waitForTimeout(900); }
    await check(p, '[data-column]', `strip ${width}`, 5);
    if (!phone) await shot(p, 'strip-1440');
    await view(p, true);
    if (phone) await p.locator('[data-pm-stop]').tap(); else await p.locator('[data-pm-stop]').click();
    await p.locator('[data-pm-panel]').waitFor();
    await p.waitForTimeout(1200);
    await check(p, '[data-pm-panel]', `panel ${width}`, 20);
    await shot(p, `panel-${width}`);
    await p.context().close();
  }));
  for (const d of done) if (d.status === 'rejected') throw d.reason;
  console.log(`t840 ${tag}: ok`);
} finally {
  await browser.close();
  server.kill();
}
