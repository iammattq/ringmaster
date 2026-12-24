#!/usr/bin/env node
// T899's pictures and live check, on the real board server (core/board/server.mjs) over a scratch project: a message sent
// in an idea's chat and in a question's dialog, and the waiting line read at each stage of the turn, on a desktop and a
// phone at once. The model is a stand-in (RINGMASTER_CLAUDE) that goes one stage further each time <dir>/stage says so.
//   node board/e2e/t899.mjs <a tree with its board/dist built> [--before] [--only chat|dialog]   (board/e2e/t899-pc.sh)
// chat-{wait,read,grep,write,long}-<width> and dialog-long-<width>, -{before,after}.png: 1440 light, 402 dark.
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

const root = path.resolve(process.argv[2]), before = process.argv.includes('--before'), side = before ? 'before' : 'after', out = process.env.HEAVY_OUT ?? '/tmp';
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't899-')), repo = path.join(dir, 'proj'), data = rel => path.join(repo, '.ringmaster', rel);
const put = (f, v, mode) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === 'string' ? v : JSON.stringify(v, null, 2), { mode }); };
const ago = m => new Date(Date.now() - m * 60_000).toISOString();
const ANSWER = 'Seven feats today, and each one ends a run early.';
const LONG = 'packages/simulation/src/encounters/rewards/feats/long-running-campaign-feat-definitions.generated.ts';
const STAGES = ['wait', 'read', 'grep', 'write', 'long'];
const SAYS = m => ({ read: `${m} is reading knowledge/feats.md`, grep: `${m} is searching for “feat”`, write: `${m} is writing…`, long: `${m} is reading ${LONG}` });

const qs = [
  { id: 'Q1', at: ago(60), text: 'Should a feat end the run early?', brainstorm: true },
  { id: 'Q3', at: ago(55), text: 'Should the map hum?', brainstorm: true },
  { id: 'Q5', at: ago(50), text: 'How many feats are there today?' }];
put(data('config.json'), { name: 'proj' });
put(data('decisions.json'), { decide: [], look: [], run: [] });
put(data('team-status.json'), { updated: ago(0), people: [{ who: 'PM', now: 'Reading reports', since: ago(30), next: [] }], done: [] });
for (const f of ['taken.json', 'next.json', 'todo.json']) put(data(f), []);
put(data('ids.json'), { last: { T: 60, Q: 400, F: 0, D: 0 }, queued: {}, done: {} });
put(data('questions.json'), qs);
put(data('question-answers.json'), Object.fromEntries(qs.map(q => [q.id, { at: new Date(Date.parse(q.at) + 60_000).toISOString(), text: 'It can. A run that ends on a feat reads as a win, and the next one starts sooner.' }])));
put(path.join(dir, 'machine.json'), { designer: 'Sam', projects: [repo], previewsDir: path.join(dir, 'previews') });
put(path.join(dir, 'stage'), '0');
put(path.join(dir, 'claude'), `#!/usr/bin/env node
const fs = require('fs'), stream = process.argv.includes('stream-json'), say = o => { if (stream || o.type === 'result') console.log(JSON.stringify(o)); };
const use = (name, input) => { say({ type: 'stream_event', event: { type: 'content_block_start', content_block: { type: 'tool_use', name, input: {} } } }); say({ type: 'assistant', message: { content: [{ type: 'tool_use', name, input }] } }); };
const stages = [() => {}, () => use('Read', { file_path: ${JSON.stringify(path.join(repo, 'knowledge/feats.md'))} }), () => use('Grep', { pattern: 'feat' }),
  () => say({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Seven' } } }), () => use('Read', { file_path: ${JSON.stringify(path.join(repo, LONG))} }),
  () => { say({ type: 'result', subtype: 'success', is_error: false, result: ${JSON.stringify(ANSWER)}, session_id: 's1', total_cost_usd: 0 }); process.exit(0); }];
let on = 0; process.stdin.resume();
setInterval(() => { const to = Number(fs.readFileSync(${JSON.stringify(path.join(dir, 'stage'))}, 'utf8')) || 0; while (on < to) stages[++on](); }, 50);
`, 0o755);
const stage = n => { fs.writeFileSync(path.join(dir, 'stage.new'), String(n)); fs.renameSync(path.join(dir, 'stage.new'), path.join(dir, 'stage')); };

const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('RINGMASTER_') && k !== 'INVOCATION_ID'));
const srv = spawn('node', [path.join(root, 'core/board/server.mjs')], { env: { ...env, RINGMASTER_CONFIG: dir + '/machine.json', RINGMASTER_HARNESS: dir + '/h', RINGMASTER_STATE: dir + '/state', RINGMASTER_STATE_ROOT: dir + '/state', RINGMASTER_BOARD_PORT: '0', RINGMASTER_BOARD_DIST: path.join(root, 'board/dist'), RINGMASTER_NOTIFY: 'off', RINGMASTER_CLAUDE: dir + '/claude', RINGMASTER_USAGE_DIR: dir + '/usage' }, stdio: ['ignore', 'pipe', 'inherit'] });
const base = await new Promise((res, rej) => { let said = ''; srv.stdout.on('data', d => { said += d; const port = /localhost:(\d+)/.exec(said)?.[1]; if (port) res(`http://localhost:${port}/`); }); srv.once('exit', () => rej(new Error('server exited: ' + said))); });
const b = await chromium.launch({ executablePath: exe, headless: true });
const pause = ms => new Promise(r => setTimeout(r, ms));

async function open(width, query) {
  const phone = width === 402, mode = phone ? 'dark' : 'light';
  const ctx = await b.newContext({ viewport: { width, height: phone ? 874 : 900 }, deviceScaleFactor: 2, colorScheme: mode, reducedMotion: 'reduce', isMobile: phone, hasTouch: phone }), p = await ctx.newPage();
  p.setDefaultTimeout(10_000);
  p.on('pageerror', e => { console.error('page error', width, e.message); process.exitCode = 1; });
  await p.goto(new URL(`?mode=${mode}${query}`, base).href, { waitUntil: 'load' });
  await p.locator('#rm-startup').waitFor({ state: 'detached' });
  return { p, width, phone, press: l => (phone ? l.tap() : l.click()) };
}
/** the waiting line on both screens at stage `name`: its words, one line, cut or whole, the thinking mark whole; its picture */
async function look(screens, scope, frame, name, model, waits) {
  await Promise.all(screens.map(async ({ p, width, phone }) => {
    const at = `${frame}-${name}-${width}`, row = p.locator(`${scope} [data-thread-waiting] p:has([data-thinking])`).last();
    const want = before || name === 'wait' ? waits : SAYS(model)[name];
    await row.filter({ hasText: want }).waitFor();
    await row.scrollIntoViewIfNeeded(); if (!phone) await p.mouse.move(2, 2); await pause(500);
    const r = await row.evaluate(e => { const s = getComputedStyle(e), box = e.getBoundingClientRect(), svg = e.querySelector('svg').getBoundingClientRect(); return { said: e.textContent, lines: box.height / parseFloat(s.lineHeight), cut: e.scrollWidth > e.clientWidth, mark: svg.left >= box.left - 0.5 && svg.top >= box.top - 0.5 && svg.bottom <= box.bottom + 0.5, wide: document.documentElement.scrollWidth - innerWidth, right: box.right <= innerWidth }; });
    console.log(side, at, JSON.stringify(r));
    await p.screenshot({ path: `${out}/${at}-${side}.png`, animations: 'disabled', caret: 'hide' });
    if (before) return;
    assert.equal(r.said, want, at);
    assert.ok(r.lines < 1.5, `${at}: one line`); assert.ok(r.mark, `${at}: the mark whole`); assert.ok(r.wide <= 0 && r.right, `${at}: inside the screen`);
    if (phone && name === 'long') assert.ok(r.cut, `${at}: cut with an ellipsis`);
  }));
}
const failed = [], at = process.argv.indexOf('--only'), only = at < 0 ? '' : process.argv[at + 1];
const step = async (name, f) => { if (!name.includes(only)) return; try { await f(); console.log('ok  ', side, name); } catch (e) { failed.push(name); console.error('FAIL', side, name, '·', e.message.split('\n').slice(0, 6).join(' | ')); } };
const answered = (screens, scope) => Promise.all(screens.map(s => s.p.locator(scope).getByText(ANSWER).first().waitFor()));

try {
  await step('an idea\'s chat', async () => {
    const pane = '[data-pane="chat"][data-idea="Q1"]', screens = await Promise.all([1440, 402].map(w => open(w, '&tab=idea&idea=Q1'))), [desk] = screens;
    await Promise.all(screens.map(s => s.p.locator(pane).waitFor()));
    await desk.p.locator('[data-chat-composer] textarea').fill('How many are there today?');
    await desk.p.getByRole('button', { name: 'Send', exact: true }).click();
    for (const [n, name] of STAGES.entries()) {
      stage(n);
      await look(screens, pane, 'chat', name, 'Opus', 'Waiting for Opus…');
      // a page opened (here: loaded again) mid-turn says it too, from the board's state
      const still = () => desk.p.locator(`${pane} [data-thread-waiting] p`).filter({ hasText: before ? 'Waiting for Opus…' : SAYS('Opus')[name] }).waitFor();
      if (name === 'read') { await desk.p.reload({ waitUntil: 'load' }); await still(); await pause(1200); }
      // another idea and back: the newest line, though the thread wasn't there to hear it
      if (name === 'grep') { await desk.p.getByText('Should the map hum?').first().click(); await desk.p.locator('[data-pane="chat"][data-idea="Q3"]').waitFor(); stage(n + 1); await pause(800);
        await desk.p.getByText('Should a feat end the run early?').first().click(); await desk.p.locator(`${pane} [data-thread-waiting] p`).filter({ hasText: before ? 'Waiting for Opus…' : SAYS('Opus').write }).waitFor(); await pause(1200); }
    }
    stage(STAGES.length); await answered(screens, pane);
    for (const s of screens) assert.equal(await s.p.locator('[data-thread-waiting]').count(), 0, 'the line goes with the answer');
    await Promise.all(screens.map(s => s.p.context().close()));
  });
  stage(0);
  await step('a question\'s dialog', async () => {
    const screens = await Promise.all([1440, 402].map(w => open(w, ''))), [desk] = screens;
    for (const s of screens) { await s.press(s.p.getByRole('button', { name: /^For you/ }).first()); const card = s.p.locator('[data-card-title]').filter({ hasText: 'How many feats are there today?' }).first(); await card.waitFor(); await pause(700); await s.press(card); await s.p.locator('[role="dialog"] textarea[aria-label="Response"]').waitFor(); }
    await desk.p.locator('[role="dialog"] textarea[aria-label="Response"]').fill('And next month?');
    await desk.p.locator('[role="dialog"]').getByRole('button', { name: 'Send', exact: true }).click();
    await Promise.all(screens.map(s => s.p.locator('[role="dialog"] [data-thread-waiting]').waitFor()));
    stage(STAGES.indexOf('long')); await pause(2000);
    await look(screens, '[role="dialog"]', 'dialog', 'long', 'Sonnet', 'Waiting for the PM');
    stage(STAGES.length); await answered(screens, '[role="dialog"]');
  });
  const left = fs.readdirSync(path.join(dir, 'state'), { recursive: true }).filter(f => /stream\/.*\.json$/.test(String(f)));
  assert.deepEqual(left, [], 'no stream file left once every turn is answered');
  if (failed.length) process.exitCode = 1; else console.log(side, 'ok');
} finally { await b.close(); srv.kill(); fs.rmSync(dir, { recursive: true, force: true }); }
