// T784: a card taken over 30 minutes ago with nobody on it leaves the cards in progress for "Taken, nobody on it".
// Run from board/ after pnpm build, on the PC (t784-pc.sh). `--before` (FIXTURE_BASE: main's tree, built) takes the before
// frames, with main's own stages, and the same board, clock, sizes and steps. Frames, each -{before,after}:
//   kanban-{1440,390}-{dark,light}   In progress: two cards being built, and T808, taken 32 minutes ago
//   dialog-1440-dark                 T808's dialog
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { board, show } from './flow-lib.mjs';

const out = process.env.HEAVY_OUT;
const before = process.argv.includes('--before'), tag = before ? 'before' : 'after';
const base = before ? process.env.FIXTURE_BASE : path.resolve('..');
const { progression } = await import(path.join(base, 'core/board/progress.mjs'));

const s = board([['building', 'eng1'], ['building', 'eng2']]);
const now = Date.parse(s.recordedAt), ago = minutes => new Date(now - minutes * 60000).toISOString();
s.progress.started.push({ id: 'T808', text: 'Compare the delete marks', at: ago(32) });
s.work.people = [s.work.people[0], ...['eng1', 'eng2'].map((who, i) => ({ who, now: `T${779 + i}: ${s.progress.started[i].text}`, since: ago(5), next: [] }))];
s.waiting = {};
delete s.poolSlots;
// T808's stage is the server's own rule, each tree's
s.progress.stages.T808 = progression({ now, next: [], taken: s.progress.started, people: s.work.people, registry: [], inbox: {}, queue: { decide: [], look: [] }, briefs: { T808: '# T808: Delete marks\n' }, merges: [] }).stages.T808;
console.log(tag, 'T808 stage', JSON.stringify(s.progress.stages.T808));

const file = `${out}/t784-${tag}.json`;
fs.writeFileSync(file, JSON.stringify(s));
const server = spawn(process.execPath, ['e2e/fixture-server.mjs'], { stdio: ['pipe', 'pipe', 'inherit'],
  env: { ...process.env, FIXTURE_STATE: file, FIXTURE_NOW: s.recordedAt, FIXTURE_DIST: path.join(base, 'board/dist') } });
const url = String((await once(server.stdout, 'data'))[0]).match(/http:\S+/)[0];
const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(x => x && fs.existsSync(x));
const browser = await chromium.launch({ executablePath });

async function frames(width, height, mode) {
  const p = await browser.newPage({ viewport: { width, height }, colorScheme: mode, ...(width < 500 && { deviceScaleFactor: 2, hasTouch: true, isMobile: true }) });
  p.setDefaultTimeout(10000);
  p.on('pageerror', e => { console.error(e); process.exitCode = 1; });
  await p.clock.setFixedTime(new Date(s.recordedAt));
  await p.route('**/api/flow*', r => r.fulfill({ json: { cards: {}, last: null } }));
  await p.goto(`${url}/?mode=${mode}&tab=project`, { waitUntil: 'networkidle' });
  await p.waitForSelector('#rm-startup', { state: 'detached' });
  if (!await p.locator('[data-flow-switch]').count()) await p.getByRole('radio', { name: 'Project' }).click();
  await show(p, 'Kanban');
  await p.waitForTimeout(1500);
  const card = p.locator('.card[data-id="T808"]').first();
  await card.evaluate(e => e.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' }));
  await p.waitForTimeout(700);
  if (width < 500) { // the page's foot, where the card clears the floating buttons
    await p.mouse.move(width / 2, height / 2);
    await p.mouse.wheel(0, 2000);
    await p.waitForTimeout(700);
    const [y, foot, buttons] = [await p.evaluate(() => scrollY), await card.evaluate(e => e.getBoundingClientRect().bottom), await p.getByRole('button', { name: /For you/ }).first().evaluate(e => e.getBoundingClientRect().top)];
    console.log(tag, width, `scrolled ${y}, card ends ${Math.round(foot)}, buttons start ${Math.round(buttons)}`);
    assert.ok(foot < buttons, 'the floating buttons cover the card');
  }
  const text = (await card.innerText()).replace(/\s+/g, ' '), under = p.locator('[data-nobody]');
  console.log(tag, width, mode, '|', text, '| under:', await under.count() ? (await under.innerText()).split('\n')[0] : 'none');
  await p.screenshot({ path: `${out}/kanban-${width}-${mode}-${tag}.png` });
  if (before) assert.equal(await under.count(), 0);
  else {
    assert.ok(text.includes('Not started · taken 32m ago') && !/Started\b/.test(text), text);
    assert.equal(await under.locator('.card').count(), 1);
    assert.equal(await p.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, 'the page scrolls sideways');
  }
  if (width === 1440 && mode === 'dark') {
    await card.click();
    const dialog = p.getByRole('dialog');
    await dialog.waitFor();
    await p.waitForTimeout(900);
    const said = (await dialog.innerText()).replace(/\s+/g, ' ');
    console.log(tag, 'dialog |', said.slice(0, 160));
    if (!before) assert.ok(said.includes('Not started'), 'the dialog says Not started');
    await p.screenshot({ path: `${out}/dialog-1440-dark-${tag}.png` });
  }
  await p.close();
}
try {
  const only = Number(process.env.T784_WIDTH); // one width's frames only
  await Promise.all([[1440, 900], [390, 844]].filter(([w]) => !only || w === only).flatMap(size => ['dark', 'light'].map(mode => frames(...size, mode))));
} finally {
  await browser.close();
  server.kill();
}
