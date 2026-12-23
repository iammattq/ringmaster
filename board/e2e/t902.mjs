// T902: a stopped or blocked card says why, in a few words, and who it waits on: on the Flow map's hover card and on the kanban card.
// Run from board/ after pnpm build, on the PC (t902-pc.sh). `--before` (FIXTURE_BASE: main's tree, built) takes the before
// frames, with main's own holder rule, and the same board, clock, size and steps. Frames, 1440 dark, each -{before,after}:
//   kanban, kanban-end                              In progress, from its first cards, and scrolled to its last (T783, T784)
//   hover-{question,designer,blocker,limit,unknown,resumed}   that card's preview on the Flow map
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { board, centre, look, show } from './flow-lib.mjs';

const out = process.env.HEAVY_OUT;
const before = process.argv.includes('--before'), tag = before ? 'before' : 'after';
const base = before ? process.env.FIXTURE_BASE : path.resolve('..');
const { holdersFor } = await import(path.join(base, 'core/board/holder.mjs'));
const { waitsOf } = await import(path.join(base, 'core/board/waiting.mjs'));

// Six cards in Building. The waits and the holders are the server's own rules, from the inbox and the watchdog's snapshot.
const s = board(['eng1', 'eng2', 'eng3', 'eng4', 'eng5', 'eng6'].map(who => ['building', who]));
const now = Date.parse(s.recordedAt), ago = minutes => new Date(now - minutes * 60000).toISOString();
const cases = [
  { name: 'question', line: ['question', 4, 'should the artifact hunt cover the two old captures as well, or only the ones from this week?'], ended: 4, codex: 'Awaiting an answer',
    says: 'eng1 waiting on PM · should the artifact hunt', red: false },
  { name: 'designer', line: ['question', 22, 'which of the two card layouts should it use?'], says: 'Waiting on you · question', red: false },
  { name: 'blocker', line: ['blocked', 12, 'the PC is down, so its browser check can’t run; it needs the PC started or a go to finish without the pictures'],
    says: 'eng3 blocked · the PC is down', red: true },
  { name: 'limit', line: ['blocked', 8, 'Codex reports its Weekly (7-day) limit is used up (100%): no Codex run starts until it resets, Mon, Dec 21, 4:06 pm. Give the task to a Claude member, or wait for the reset.'], ended: 8, codex: 'Blocked',
    says: 'eng4 stopped · hit its usage limit', red: true },
  { name: 'unknown', line: ['progress', 9, 'step 2: the lanes'], ended: 3, codex: 'Working', says: 'eng5 stopped · reason unknown', red: true },
  // T881: the snapshot still has the run that ended with a question; the answer came and the worker is back since
  { name: 'resumed', line: ['progress', 1, 'resumed in its slot'], ended: 4, codex: 'Working', says: 'eng6 building', red: false },
].map((c, i) => ({ ...c, id: 'T' + (779 + i), who: 'eng' + (i + 1) }));
const titles = ['Find the artifact in the glow', 'Compare the two card layouts', 'Check the map in the browser', 'Assign team members', 'Build the Flow view', 'Keep the lanes apart'];
s.workers = {};
s.inbox = {};
s.progress.facts = {};
s.watch.at = ago(3);
s.watch.people = {};
for (const [i, c] of cases.entries()) {
  const [kind, min, text] = c.line, t = s.progress.started[i];
  Object.assign(t, { text: titles[i], at: ago(40 + i * 5) });
  s.inbox[c.who] = { kind, text, at: ago(min) };
  s.progress.facts[c.id] = { last: { text: 'step 2: the lanes', at: ago(9) } };
  s.watch.people[c.who] = c.ended ? { state: 'stopped', lastSeen: ago(c.ended), alive: false } : { state: 'active', lastSeen: ago(1), alive: true };
  if (c.codex) s.workers[c.id] = { who: c.who, agent: 'Codex', model: 'gpt-5.6-sol', effort: 'high', action: c.codex };
}
s.work.people = [s.work.people[0], ...cases.map((c, i) => ({ who: c.who, now: `${c.id}: ${titles[i]}`, since: s.progress.started[i].at, next: [] }))];
s.waiting = waitsOf(s.work.people, { inbox: s.inbox, watch: s.watch, codes: s.progress.members, now });
s.holders = holdersFor({ progress: s.progress, waiting: s.waiting, watch: s.watch, inbox: s.inbox });

const file = `${out}/t902-${tag}.json`;
fs.writeFileSync(file, JSON.stringify(s));
const server = spawn(process.execPath, ['e2e/fixture-server.mjs'], { stdio: ['pipe', 'pipe', 'inherit'],
  env: { ...process.env, FIXTURE_STATE: file, FIXTURE_NOW: s.recordedAt, FIXTURE_DIST: path.join(base, 'board/dist') } });
const url = String((await once(server.stdout, 'data'))[0]).match(/http:\S+/)[0];
const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(x => x && fs.existsSync(x));
const browser = await chromium.launch({ executablePath });

try {
  const p = await browser.newPage({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' });
  p.setDefaultTimeout(10000);
  p.on('pageerror', e => { console.error(e); process.exitCode = 1; });
  await p.clock.setFixedTime(new Date(s.recordedAt));
  await p.route('**/api/flow*', r => r.fulfill({ json: { cards: {}, last: null } }));
  await p.goto(url + '/?mode=dark&tab=project', { waitUntil: 'networkidle' });
  await p.waitForSelector('#rm-startup', { state: 'detached' });
  if (!await p.locator('[data-flow-switch]').count()) await p.getByRole('radio', { name: 'Project' }).click();
  const shot = name => p.screenshot({ path: `${out}/${name}-1440-dark-${tag}.png` });
  const redOf = e => e.evaluate(x => { const probe = document.createElement('i'); probe.style.color = 'var(--rm-red)'; x.append(probe); const red = getComputedStyle(probe).color; probe.remove();
    return [x, ...x.querySelectorAll('*')].some(y => y.textContent && getComputedStyle(y).color === red); });

  await show(p, 'Kanban');
  await p.waitForTimeout(1500);
  await p.locator('.card[data-id="T781"]').first().evaluate(e => e.scrollIntoView({ block: 'center', behavior: 'instant' }));
  await p.waitForTimeout(500);
  await shot('kanban');
  await p.locator('.card[data-id="T784"]').first().evaluate(e => e.scrollIntoView({ block: 'center', behavior: 'instant' }));
  await p.waitForTimeout(500);
  await shot('kanban-end');
  console.log(tag, 'kanban-end scrolled to', await p.evaluate(() => [scrollY, ...[...document.querySelectorAll('.card[data-id="T783"], .card[data-id="T784"]')].map(e => Math.round(e.getBoundingClientRect().top))].join(' ')));
  for (const c of cases) {
    const card = p.locator(`.card[data-id="${c.id}"]`).first(), text = (await card.innerText()).replace(/\s+/g, ' ');
    console.log(tag, 'kanban', c.name, '|', text);
    if (before) continue;
    assert.ok(text.includes(c.says), `kanban ${c.name}: no "${c.says}"`);
    assert.equal(await redOf(card), c.red, `kanban ${c.name}: red`);
    if (c.name !== 'resumed') assert.ok(!/Working/.test(text), `kanban ${c.name}: says Working`);
  }

  await show(p, 'Flow');
  await p.waitForSelector('.flow-map .stop');
  await p.waitForTimeout(3000);
  await look(p, 1, 2.9);
  for (const c of cases) {
    const chip = p.locator(`.train [data-chip="${c.id}"] > rect`), peek = p.locator(`[role="tooltip"][data-flow-peek="${c.id}"]`);
    await centre(p, chip);
    await p.waitForTimeout(700);
    await chip.hover();
    await peek.locator('.card').waitFor();
    await p.waitForTimeout(500);
    await shot('hover-' + c.name);
    const text = (await peek.innerText()).replace(/\s+/g, ' ');
    console.log(tag, 'hover', c.name, '|', text);
    if (!before) {
      assert.equal(text.split(c.says).length, 2, `hover ${c.name}: "${c.says}" isn't there once`);
      assert.equal(await redOf(peek), c.red, `hover ${c.name}: red`);
      assert.ok(!text.includes('Blocked:'), `hover ${c.name}: says "Blocked:"`);
      if (c.name !== 'resumed') assert.ok(!/Working/.test(text), `hover ${c.name}: says Working`);
    }
    await p.mouse.move(5, 5);
    await peek.waitFor({ state: 'detached' });
  }
} finally {
  await browser.close();
  server.kill();
}
