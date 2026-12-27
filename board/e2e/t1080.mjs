// T1080: a card whose Good waits for the PM's turn to end says so. Its face held open on the map, from the ideas sample at
// its own time: T520's look answered Good 2 minutes ago, its act in the doorbell's file (goingCards reads it).
// Run from board/ on the PC (t1080-pc.sh, which builds the before board too): node e2e/t1080.mjs [--before]
// Pictures: face-<width>-<mode>-{before,after}.png in HEAVY_OUT.
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { centre, mapUp } from './flow-lib.mjs';
import { holdersFor } from '../../core/board/holder.mjs';
import { goingCards } from '../../core/board/state.mjs';

const out = process.env.HEAVY_OUT, before = process.argv.includes('--before'), tag = before ? 'before' : 'after', ID = 'T520';
const state = JSON.parse(fs.readFileSync(new URL('fixture/ideas.json', import.meta.url), 'utf8')), NOW = state.recordedAt;
const ago = min => new Date(Date.parse(NOW) - min * 60_000).toISOString();
const { progress, queue } = state, look = queue.look.find(l => l.id === `L-${ID}`);
const pending = [{ act: { kind: 'merge', branch: look.branch, id: look.id, answers: [[look.id, 'Good']] }, at: ago(2) }];
// its look answered: the item is off the board's open ones, and the card is back at its passed checks
progress.stages[ID] = { stage: 'checks', who: progress.stages[ID].who, checks: { state: 'passed', failed: [], pending: [] } };
progress.facts[ID] = { doneAt: ago(60), at: ago(24), going: goingCards(pending, queue.look, [ID], { [look.id]: "Good" })[ID] };
queue.look = queue.look.filter(l => l !== look);
delete state.inReview.find(c => c.id === ID).you;
const holder = holdersFor({ progress, waiting: {}, watch: state.watch, inbox: {}, landing: null, held: [], prs: {} })[ID];
if (holder) state.holders[ID] = holder; else delete state.holders[ID];

const file = `${out}/t1080-${tag}.json`;
fs.writeFileSync(file, JSON.stringify(state));
const server = spawn(process.execPath, ['e2e/fixture-server.mjs'], { env: { ...process.env, FIXTURE_STATE: file, FIXTURE_NOW: NOW } });
server.stderr.pipe(process.stderr);
const url = String((await once(server.stdout, 'data'))[0]).match(/http:\S+/)[0];
fs.rmSync(file);
const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(x => x && fs.existsSync(x));
const browser = await chromium.launch({ executablePath });
try {
  for (const [width, mode] of [[1440, 'dark'], [390, 'light']]) {
    const phone = width < 500;
    const p = await browser.newPage({ viewport: { width, height: phone ? 844 : 900 }, deviceScaleFactor: phone ? 2 : 1, isMobile: phone, hasTouch: phone, colorScheme: mode, reducedMotion: 'reduce' });
    p.setDefaultTimeout(10000);
    p.on('pageerror', e => { console.error('FAIL', e); process.exitCode = 1; });
    await p.clock.setFixedTime(new Date(NOW));
    await p.route('**/api/flow*', r => r.fulfill({ json: { cards: {}, last: null } }));
    await p.goto(`${url}/?mode=${mode}&tab=project`, { waitUntil: 'networkidle' });
    await p.waitForSelector('#rm-startup', { state: 'detached' });
    await mapUp(p);
    await p.waitForTimeout(1500);
    try {
      const car = p.locator(`.flow-map :is(.train, .lane-chip):has([data-chip="${ID}"]) .car`);
      if (phone) { await centre(p, car); await p.waitForTimeout(500); } // it's below the phone's first screen of the map
      await (phone ? car.tap() : car.click());
      const line = p.locator('[data-flow-pinned] [data-status-line]').first();
      await line.waitFor();
      const words = (await line.innerText()).replace(/[\s\u00a0\u202f]+/g, ' ').trim();
      const cut = await line.locator('.status-lead').evaluate(e => e.scrollWidth - e.clientWidth);
      console.log(width, mode, tag, JSON.stringify(words), `cut by ${cut}px`);
      if (!before) assert.equal(words, 'Approved · waiting for the PM · 2 min');
      if (!before) assert.equal(cut, 0, 'the line shows whole');
      await p.waitForTimeout(700);
    } finally { await p.screenshot({ path: `${out}/face-${width}-${mode}-${tag}.png` }); }
    await p.close();
  }
} finally { await browser.close(); server.kill(); }
