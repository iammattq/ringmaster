#!/usr/bin/env node
// T933's live check, on the real board server (core/board/server.mjs) over a scratch project, at 1440 and 390, dark: in an
// idea's chat with a look's amber line up, an option of the newest answer goes as a reply; then the line's Open, and an
// option in the dialog it leads to, opens the prototype's card with its words, and Proceed or Refine there sends them. All
// read back from disk, and the look leaves the page.
// The reply's answer is a stand-in's (RINGMASTER_CLAUDE), so no Claude runs.
//   node board/e2e/t933-live.mjs <this tree's built board/dist>   (board/e2e/t933-pc.sh live)
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

const dist = path.resolve(process.argv[2] ?? 'board/dist'), root = path.resolve(new URL('../..', import.meta.url).pathname);
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't933-live-')), repo = path.join(dir, 'proj'), data = rel => path.join(repo, '.ringmaster', rel), previews = path.join(dir, 'previews');
const put = (f, v, mode) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === 'string' ? v : JSON.stringify(v, null, 2), { mode }); };
const read = f => { try { return JSON.parse(fs.readFileSync(data(f), 'utf8')); } catch { return {}; } };
const ago = m => new Date(Date.now() - m * 60_000).toISOString();
// an idea for each width, so both run at once: [width, its Q, its study's card, the option pressed, the verdict given with it]
const RUNS = [[1440, 'Q1', 'T5', 'a', 'proceed'], [390, 'Q2', 'T6', 'b', 'refine']];
const OPTIONS = ['Use both new bridges', 'Use the long bridge', 'Keep both old bridges', 'Needs work'];
const qs = RUNS.map(([, id, card]) => ({ id, at: ago(90), text: 'Two new bridges?', brainstorm: true, studies: [card] }));
put(data('config.json'), { name: 'proj' });
put(data('decisions.json'), { decide: [], run: [], look: RUNS.map(([, , card]) => ({ id: `L-${card}`, title: `The new bridges (${card})`, what: 'Which pair?', link: `http://localhost:4790/bridges-${card}/`, study: true, asked: ago(30), options: OPTIONS, rec: OPTIONS[0] })) });
put(data('team-status.json'), { updated: ago(0), people: [{ who: 'PM', now: 'Reading reports', since: ago(30), next: [] }], done: [] });
for (const f of ['next.json', 'todo.json']) put(data(f), []);
put(data('taken.json'), RUNS.map(([, , id]) => ({ id, text: 'A study of the bridges', at: ago(80), finished: { at: ago(40), by: 'done' } })));
put(data('ids.json'), { last: { T: 60, Q: 400, F: 0, D: 0 }, queued: {}, done: {} });
put(data('questions.json'), qs);
put(data('question-answers.json'), Object.fromEntries(qs.map(q => [q.id, { at: ago(89), text: 'Both are drawn.\n\nOptions:\na. Show them on a busy map\nb. Show them on a phone', name: 'Bridges', stand: 'Two to look at' }])));
put(data('question-read.json'), {});
for (const [, , card] of RUNS) put(path.join(previews, `bridges-${card}`, 'index.html'), '<title>Bridges</title>');
put(path.join(previews, '.studies.json'), Object.fromEntries(RUNS.map(([, , card]) => [`bridges-${card}`, { project: 'proj', at: ago(35), card }])));
put(path.join(dir, 'machine.json'), { designer: 'Sam', projects: [repo], previewsDir: previews });
put(path.join(dir, 'claude'), `#!/usr/bin/env node
process.stdin.resume(); setTimeout(() => { console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: 'On the map, then.', session_id: 's1', total_cost_usd: 0 })); process.exit(0); }, 800);
`, 0o755);

const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('RINGMASTER_') && k !== 'INVOCATION_ID'));
const srv = spawn('node', [path.join(root, 'core/board/server.mjs')], { env: { ...env, RINGMASTER_CONFIG: dir + '/machine.json', RINGMASTER_HARNESS: dir + '/h', RINGMASTER_STATE: dir + '/state', RINGMASTER_STATE_ROOT: dir + '/state', RINGMASTER_BOARD_PORT: '0', RINGMASTER_BOARD_DIST: dist, RINGMASTER_NOTIFY: 'off', RINGMASTER_CLAUDE: dir + '/claude', RINGMASTER_USAGE_DIR: dir + '/usage' }, stdio: ['ignore', 'pipe', 'inherit'] });
const base = await new Promise((res, rej) => { let said = ''; srv.stdout.on('data', d => { said += d; const port = /localhost:(\d+)/.exec(said)?.[1]; if (port) res(`http://localhost:${port}/`); }); srv.once('exit', () => rej(new Error('server exited: ' + said))); });
const b = await chromium.launch({ executablePath: exe, headless: true });
const until = async (what, f, ms = 10000) => { for (const end = Date.now() + ms; ;) { const v = await f(); if (v) return v; if (Date.now() > end) throw new Error('never: ' + what); await new Promise(r => setTimeout(r, 150)); } };

async function run([width, id, card, letter, how]) {
  const phone = width < 500, ctx = await b.newContext({ viewport: { width, height: phone ? 844 : 900 }, colorScheme: 'dark', isMobile: phone, hasTouch: phone }), p = await ctx.newPage();
  p.setDefaultTimeout(10000);
  p.on('pageerror', e => { console.error('page error', width, e); process.exitCode = 1; });
  await p.goto(new URL(`?mode=dark&tab=idea&idea=${id}`, base).href, { waitUntil: 'load' });
  await p.locator('#rm-startup').waitFor({ state: 'detached' });
  const chat = p.locator(`[data-pane="chat"][data-idea="${id}"]`), press = async l => { await (phone ? l.tap() : l.click()); await p.waitForTimeout(500); };
  await chat.waitFor(); await p.waitForTimeout(1000);
  assert.equal(await chat.locator('.chat-event[data-you]').count(), 1, 'the look’s amber line is up');
  await press(chat.locator('[data-reply-options] [data-option-row="a"] button'));
  const said = await until('the reply on disk', () => (Array.isArray(read('questions.json')) ? read('questions.json') : []).find(q => q.followUp === id));
  assert.equal(said.text, 'a. Show them on a busy map');
  await chat.getByText('On the map, then.').waitFor();
  console.log(`ok   ${width}: in the chat, a → ${said.id} "${said.text}", answered`);
  const dialog = p.locator('[role=dialog]:has([data-dialog-actions])'), words = OPTIONS['abc'.indexOf(letter)], proto = chat.locator('[data-prototype-card]'), box = proto.locator('[data-refine] textarea');
  const option = async l => {
    await press(chat.locator('.chat-event[data-you] button'));
    await dialog.waitFor(); await p.waitForTimeout(500);
    await press(dialog.locator(`[data-option-row="${l}"] button`));
    await dialog.waitFor({ state: 'detached' }); await p.waitForTimeout(400);
    return [await box.inputValue(), await box.evaluate(e => (e === document.activeElement ? 'cursor in it' : 'no cursor'))];
  };
  // Needs work, on a closed box and on one with an option's words: empty, ready to type in
  const tried = [await option('d'), await option('a'), await option('d')];
  console.log(`     ${width}: Needs work, a, Needs work: ${JSON.stringify(tried)}`);
  assert.deepEqual(tried, [['', 'cursor in it'], [OPTIONS[0], 'no cursor'], ['', 'cursor in it']]);
  assert.equal((await option(letter))[0], words);
  assert.ok(!(`L-${card}` in read('decisions-answers.json')), 'nothing is answered until the verdict');
  await p.waitForTimeout(400);
  await press(proto.locator(how === 'proceed' ? '[data-verdict="proceed"]' : '[data-refine-send]'));
  await proto.locator(`[data-verdict-given="${how}"]`).waitFor();
  const got = await until('the verdict on disk', () => read('ideas.json')[id]?.verdict);
  assert.deepEqual([got.how, got.words], [how, words]);
  assert.ok(!read('decisions.json').look.some(l => l.id === `L-${card}`), 'the look is off the queue');
  await until('the amber line gone', async () => !(await chat.locator('.chat-event[data-you]').count()));
  console.log(`ok   ${width}: the amber card's Open, then ${letter}, then the card's ${how} → ${got.how}: "${got.words}"; the card stays with Change, and the line is no longer amber`);
  await ctx.close();
}
try {
  const ended = await Promise.allSettled(RUNS.map(run));
  ended.forEach((r, i) => { if (r.status === 'rejected') { process.exitCode = 1; console.error('FAIL', RUNS[i][0], r.reason.message.split('\n').slice(0, 6).join(' | ')); } });
  if (!process.exitCode) console.log('live ok');
} finally { await b.close(); srv.kill(); fs.rmSync(dir, { recursive: true, force: true }); }
