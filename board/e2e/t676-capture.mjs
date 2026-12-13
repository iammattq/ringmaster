// From board/ via t676-pc.sh. Same clock, assignments, chat and Watch stories on both builds.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { chromium } from 'playwright-core';
import { workersFor } from '../../core/board/worker.mjs';
import { holdersFor } from '../../core/board/holder.mjs';

const [base, out, tag] = process.argv.slice(2);
const now = new Date(process.env.FIXTURE_NOW);
const ago = min => new Date(+now - min * 60000).toISOString();
const answer = 'Use the blue marker for a dry input.';
if (base === 'fixture') {
  const s = JSON.parse(fs.readFileSync('e2e/fixture/ideas.json'));
  s.hidden = [];
  s.project.name = s.projects[0].name = 'sample-app';
  for (const line of s.stories.T514) line.text = line.text.replaceAll('eng4', 'eng1');
  const sessions = { members: [], last: {}, history: {} }, events = {};
  function assign(who, id, action, effort = 'medium') {
    const branch = 'feature/' + id.toLowerCase() + '-work';
    const rec = { agent: 'codex', model: 'gpt-6.3-astra', effort, branch, run: id, at: +now - 5000 };
    (sessions.history[who] ??= []).push(rec);
    events[id] = { run: id, action };
    if (action === 'ready') return;
    sessions.members.push({ name: who, started: +now - 10000, branch });
    sessions.last[who] = rec;
    s.watch.people[who] = { agent: 'codex', alive: true, state: 'active', lastSeen: ago(1) };
  }
  // eng1 moved from T514 (medium) to T522 (high).
  s.progress.stages.T514.who = 'eng1';
  s.inReview.find(c => c.id === 'T514').who = 'eng1';
  s.progress.members.eng4 = ['T517'];
  assign('eng1', 'T514', 'ready');
  assign('eng1', 'T522', 'testing', 'high');
  assign('eng3', 'T516', 'editing');
  s.inbox.eng1 = { at: ago(6), kind: 'answer', text: answer };
  s.stories.T522 = [{ at: ago(6), by: 'pm', text: 'PM to eng1: ' + answer }, { at: ago(12), by: 'member', text: 'eng1 started' }];
  for (const [who, id, title, action, kind, text] of [
    ['eng5', 'T525', 'Bridge glow', 'offline', 'blocked', 'PC down'],
    ['eng6', 'T526', 'Quieter mixer clicks', 'waiting', 'question', 'Should the click fade?'],
  ]) {
    s.work.people.push({ who, now: id + ': ' + title, since: ago(20), next: [] });
    s.progress.started.push({ id, text: title, at: ago(20) });
    s.progress.members[who] = [id];
    s.progress.stages[id] = { stage: 'building', who };
    const at = ago(kind === 'question' ? 16 : 3);
    s.inbox[who] = { kind, text, at };
    (s.waiting ??= {})[who] = { kind, text, at, to: kind === 'question' ? 'you' : 'pm' };
    s.stories[id] = [{ at, by: 'member', text: (kind === 'blocked' ? 'Blocked: ' : 'Asked: ') + text }];
    assign(who, id, action);
  }
  s.pool = 6;
  s.workers = workersFor(s.progress, sessions, s.watch, id => events[id]);
  s.holders = holdersFor({ progress: s.progress, waiting: s.waiting, watch: s.watch, inbox: s.inbox });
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
    await page.route('**/api/card-chat?*', r => r.fulfill({ json: { ok: true, id: 'T522', history: [], lines: [{ at: ago(6), from: 'pm', text: answer }] } }));
    const shot = async name => {
      await page.mouse.move(3, height - 3);
      await page.waitForTimeout(800);
      await page.screenshot({ path: `${out}/${name}-${width}-light-${tag}.png` });
      console.log(name, width, tag, await page.locator('[data-worker]:visible').allInnerTexts());
    };
    const close = async () => { await page.keyboard.press('Escape'); await page.waitForTimeout(800); };
    const column = async title => {
      if (phone) { await page.click(`[data-pill="${title}"]`); await page.waitForTimeout(700); }
    };
    await page.goto(base + '?mode=light', { waitUntil: 'networkidle' });
    await page.locator('#rm-startup').waitFor({ state: 'detached' });
    await page.evaluate(() => document.fonts.ready);
    await column('In progress');
    const center = id => page.locator(`[data-id="${id}"] [data-status-line]`).first()
      .evaluate(e => e.scrollIntoView({ block: 'center', inline: 'nearest' }));
    await center('T522');
    await shot('activity');
    await center('T526');
    await shot('waiting');
    for (const [id, flag] of [['T525', 'blocked'], ['T526', 'you']])
      assert.ok(await page.locator(`[data-id="${id}"] .flag.${flag}`).first().isVisible(), id);
    await center('T522');
    if (tag === 'after') for (const [id, action] of Object.entries({ T522: 'Running tests on PC', T516: 'Editing', T525: 'PC down', T526: 'Should the click fade?' }))
      assert.ok((await page.locator(`[data-id="${id}"]`).first().innerText()).includes(action), id);
    await page.getByText('Show the dry input', { exact: true }).first().click();
    await page.locator('.rm-details').first().waitFor();
    if (phone) await page.locator('[data-card-chat-open]').click();
    await page.locator('[data-card-chat-list]').getByText(answer, { exact: false }).first().waitFor();
    await shot('details');
    await close();
    for (const [id, name, expected] of [['T522', 'reused', 'high effort'], ['T525', 'outage', 'PC down'], ['T514', 'completion', 'Ready for review']]) {
      if (id === 'T514') await column('In review');
      await page.locator(`[data-id="${id}"] [data-holder]`).first().click();
      await page.waitForSelector(`[data-story="${id}"] li`);
      if (tag === 'after') assert.ok((await page.locator('[data-watch-card] [data-worker]').innerText()).includes(expected));
      await shot(name);
      await close();
    }
    await page.close();
  }
} finally { await browser.close(); }
