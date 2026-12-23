// T856: the worker settings in the PM's panel (a computer) and sheet (the phone). Run from board/ on the PC (t856-pc.sh,
// which builds both). `--before` (FIXTURE_DIST: main's build) takes the before frames alone: main's panel has no row to
// open, so its settings frame is its panel as it stands. Frames, each {before,after}:
//   panel-1440, settings-1440, sheet-390, settings-390 (light); panel-1440-dark
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import { chromium } from 'playwright-core';
import { board, show } from './flow-lib.mjs';

const out = process.env.HEAVY_OUT, before = process.argv.includes('--before'), tag = before ? 'before' : 'after';
const state = board([['building', 'eng1'], ['building', 'eng2'], ['review', 'eng5'], ['checks', 'eng7'], ['landing', 'eng9']]);
const now = Date.parse(state.recordedAt);
const LINES = [['reviewing', 'Reviewing the export guide'], ['started', 'Started B4: saved searches, briefed for eng2'], ['released', 'Released v0.5.0'],
  ['merged', 'Merged B7: the audit log'], ['back', "Sent eng2's work back: the date filter needs the time zone"], ['answered', 'Answered eng3: keep the old export format for now']];
state.pmLog = Array.from({ length: 30 }, (_, i) => ({ at: new Date(now - (i * 4 + 1) * 60000).toISOString(), kind: LINES[i % 6][0], text: LINES[i % 6][1] }));
state.pm = { state: 'working', since: now - 77000, tokens: 142000, cost: 3.2, harness: 'claude' };
state.hidden = ['PM'];
state.pool = 7;
state.workerHarness = 'pm';
state.harnesses = { claude: true, agy: true, codex: true };

const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const browser = await chromium.launch({ executablePath });

/** A board of its own (its changes stay its own), the PM's panel open. */
async function run(width, theme, fn) {
  const phone = width === 390, file = `${out}/t856-${tag}-${width}-${theme}.json`;
  fs.writeFileSync(file, JSON.stringify(state));
  const server = spawn(process.execPath, ['e2e/fixture-server.mjs'], { env: { ...process.env, FIXTURE_STATE: file, FIXTURE_NOW: state.recordedAt } });
  server.stderr.pipe(process.stderr);
  const url = String((await once(server.stdout, 'data'))[0]).match(/http:\S+/)[0];
  fs.rmSync(file);
  const context = await browser.newContext({ viewport: { width, height: phone ? 844 : 900 }, deviceScaleFactor: 2, isMobile: phone, hasTouch: phone, colorScheme: theme });
  const p = await context.newPage();
  p.setDefaultTimeout(10000);
  p.on('pageerror', e => { console.error(e); process.exitCode = 1; });
  try {
    await p.clock.setFixedTime(new Date(state.recordedAt));
    await p.route('**/api/flow*', r => r.fulfill({ json: { cards: {}, last: null } }));
    await p.goto(`${url}/?mode=${theme}&tab=project`, { waitUntil: 'networkidle' });
    await p.evaluate(() => document.fonts.ready);
    await p.waitForSelector('#rm-startup', { state: 'detached' });
    await openPanel(p, phone);
    await fn(p, phone);
  } finally { await context.close(); server.kill(); }
}
async function openPanel(p, phone) {
  await show(p, 'Flow');
  const stop = p.locator('[data-pm-stop]');
  await stop.waitFor(); await p.waitForTimeout(1200);
  await (phone ? stop.tap() : stop.click());
  await p.locator('[data-pm-panel]').waitFor(); await p.waitForTimeout(1200);
}
/** The newest line's icon at rest, not caught mid-blink. */
async function shot(p, name) {
  await p.evaluate(() => { for (const a of document.getAnimations()) if (/^rm-pm-(?!in$)/.test(a.animationName ?? '')) { a.pause(); a.currentTime = 1500; } });
  await p.waitForTimeout(100);
  await p.screenshot({ path: `${out}/${name}-${tag}.png` });
}
const box = l => l.boundingBox();

try {
  // the three pages at once
  const done = await Promise.allSettled([...[1440, 390].map(width => run(width, 'light', async (p, phone) => {
    const head = await box(p.locator('[data-pm-panel] .pm-head'));
    console.log(tag, width, 'the head is', head.height, 'px tall');
    await shot(p, `${phone ? 'sheet' : 'panel'}-${width}`);
    if (before) return shot(p, `settings-${width}`);
    const row = p.locator('[data-pm-panel] [data-pool-row]'), fields = p.locator('[data-pool-fields]'), press = l => (phone ? l.tap() : l.click());
    const reads = async t => assert.equal(await row.innerText().then(s => s.replace(/\s+/g, ' ')), t);
    await reads('Workers 7 · Claude');
    const r = await box(row), first = await box(p.locator('[data-pm-panel] .pm-lines li').first());
    assert.ok(r.y >= head.y + head.height - 1 && r.y + r.height <= first.y + 1, `${width}: between the head and the lines`);
    assert.ok(r.height >= (phone ? 44 : 32), `${width}: ${r.height} px tall`);
    await press(row); await p.waitForTimeout(900);
    const f = await box(fields);
    assert.ok(f.x >= 0 && f.x + f.width <= width && f.y >= r.y && f.y + f.height <= (phone ? 844 : 900), `${width}: the fields are all on screen`);
    assert.equal(await fields.evaluate(e => !!e.closest('[data-pm-panel]')), phone, `${width}: ${phone ? 'in the sheet' : 'over the panel'}`);
    await shot(p, `settings-${width}`);
    // both change, the panel stays
    if (phone) { // a tap near the slider's end
      const s = await box(fields.locator('input[type=range]'));
      await p.touchscreen.tap(s.x + s.width - 3, s.y + s.height / 2);
    } else { await fields.locator('input[type=range]').focus(); for (let i = 0; i < 3; i++) await p.keyboard.press('ArrowRight'); }
    await press(fields.locator('[data-worker-harness="agy"]')); await p.waitForTimeout(700);
    await reads('Workers 10 · Gemini');
    if (phone) await p.locator('[data-sheet-overlay] button[aria-label="Close"]').tap();
    else {
      await p.keyboard.press('Escape'); await p.waitForTimeout(500);
      assert.equal(await fields.count(), 0, 'Escape shuts the popover');
      assert.equal(await p.locator('[data-pm-panel]').count(), 1, 'and leaves the panel');
      await p.keyboard.press('Escape');
    }
    await p.locator('[data-pm-panel]').waitFor({ state: 'detached' }); await p.waitForTimeout(500);
    // In progress's button shows it, and what it changes shows in the panel
    await show(p, 'Kanban');
    if (phone) { await p.locator('[data-pill="In progress"]').first().tap(); await p.waitForTimeout(900); }
    const menu = p.locator('[data-pool-menu]:has([data-worker-harness])');
    await press(p.locator('.pool-button[aria-label="Workers"]').first()); await p.waitForTimeout(900);
    assert.equal(await menu.locator('input[type=range]').inputValue(), '10');
    assert.equal(await menu.locator('[data-worker-harness="agy"]').getAttribute('aria-pressed'), 'true');
    await menu.locator('input[type=range]').focus(); await p.keyboard.press('Home'); await p.waitForTimeout(700);
    await p.keyboard.press('Escape'); await p.waitForTimeout(700);
    await openPanel(p, phone);
    await reads('Workers 1 · Gemini');
  })), run(1440, 'dark', p => shot(p, 'panel-1440-dark'))]);
  for (const d of done) if (d.status === 'rejected') throw d.reason;
  console.log(`t856 ${tag}: ok`);
} finally { await browser.close(); }
