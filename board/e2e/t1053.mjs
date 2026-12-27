#!/usr/bin/env node
// T1053 on the real board server (core/board/server.mjs) over a scratch project of made-up ideas, with a stand-in for the
// agent: Make a task pressed in a chat's For you window, seen from three tabs at once (a computer, a phone, and one that
// stopped hearing from the board), then a new message and a second task, then two options of one answer. For you lists no
// chat: the window is a question's, open as its third message made it one, so every tab opens it before that message.
//   node board/e2e/t1053.mjs <a tree with board/dist built> [--before]
// --before: a tree without the rule: the same presses, saying how many cards they made. Pictures (HEAVY_OUT): the window
// after the press, `window-<width>-<mode>-before|after.png`. Both from board/e2e/t1053-pc.sh.
import { chromium } from 'playwright-core';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

const tree = path.resolve(process.argv.slice(2).find(a => !a.startsWith('--')) ?? '.'), BEFORE = process.argv.includes('--before'), out = process.env.HEAVY_OUT;
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't1053-live-')), repo = path.join(dir, 'proj'), data = rel => path.join(repo, '.ringmaster', rel), stateDir = path.join(dir, 'state');
const put = (f, v, mode) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === 'string' ? v : JSON.stringify(v, null, 2), { mode }); };
const read = f => JSON.parse(fs.readFileSync(data(f), 'utf8')), cards = () => read('next.json').map(c => c.id);
const ago = m => new Date(Date.now() - m * 60_000).toISOString(), pause = ms => new Promise(r => setTimeout(r, ms));

const KITES = 'Could the kites land on the pier?', TIDE = 'What if the tide turned every few minutes?';
put(data('config.json'), { name: 'proj' });
put(data('team-status.json'), { updated: ago(0), people: [{ who: 'PM', now: 'Reading reports', since: ago(30), next: [] }], done: [] });
put(data('todo.json'), []); put(data('next.json'), []); put(data('taken.json'), []);
put(data('categories.json'), [{ name: 'feature', meaning: 'something new' }, { name: 'research', meaning: 'finding out' }]);
put(data('decisions.json'), { decide: [], run: [], look: [] });
put(data('board-ids.json'), { last: { T: 10, Q: 100, F: 0, D: 0 }, queued: {}, done: {} });
put(data('questions.json'), [{ id: 'Q10', at: ago(9), text: KITES }, { id: 'Q20', at: ago(20), text: TIDE }, { id: 'Q11', at: ago(6), text: 'Do they stay there?', followUp: 'Q10' }, { id: 'Q21', at: ago(16), text: 'How would they see it?', followUp: 'Q20' }]);
put(data('question-answers.json'), {
  Q10: { at: ago(8), text: 'They could. A kite that runs out of wind would glide down and settle on the boards.' },
  Q11: { at: ago(5), text: 'Until the wind picks up again, a minute or two.' },
  Q20: { at: ago(19), text: 'It works if the player can see it coming.' },
  Q21: { at: ago(15), text: 'Foam gathers at the line a moment before it turns.' },
});
put(path.join(dir, 'machine.json'), { designer: 'Sam', projects: [repo] });
put(path.join(repo, 'README.md'), '# proj\n\nA small harbour town you walk through at dusk.\n');
// what the agent would write, in the order it is asked below, a few seconds after each
const GROWS = 'Could someone walking there pick one up?', DARK = 'And once it is dark?', SAID = [
  'Yes. A walker picks one up, holds it to the wind and lets it go again. It gives the pier something to do on a still evening.', 'Kites land on the pier',
  'They could glow a little, enough to follow.', 'Kites glow once it is dark',
  'Both are open.\n\nOptions:\na. Study: how fast the tide turns\nb. Study: how the beach shows it', 'Study: how fast the tide turns', 'Study: how the beach shows it', 'One more'];
put(path.join(dir, 'claude'), `#!/usr/bin/env node
const fs = require('node:fs'), f = ${JSON.stringify(path.join(dir, 'said'))}, SAID = ${JSON.stringify(SAID)};
process.stdin.resume(); process.stdin.on('end', () => setTimeout(() => { fs.appendFileSync(f, '.'); console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: SAID[Math.min(fs.statSync(f).size, SAID.length) - 1], session_id: 's1', total_cost_usd: 0 })); }, 2500));
`, 0o755);
spawnSync('git', ['init', '-q', '-b', 'main', repo]);

const env = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(RINGMASTER_|HEAVY_|CLAUDE_?CODE|INVOCATION_ID$)/.test(k))), RINGMASTER_CONFIG: `${dir}/machine.json`, RINGMASTER_HARNESS: `${dir}/h`, RINGMASTER_STATE: stateDir, RINGMASTER_STATE_ROOT: stateDir, RINGMASTER_NOTIFY: 'off', RINGMASTER_USAGE_DIR: `${dir}/usage`, RINGMASTER_CLAUDE: `${dir}/claude` };
const srv = spawn('node', [path.join(tree, 'core/board/server.mjs')], { env: { ...env, RINGMASTER_BOARD_PORT: '0', RINGMASTER_BOARD_DIST: path.join(tree, 'board/dist') }, stdio: ['ignore', 'pipe', 'inherit'] });
const base = await new Promise((res, rej) => { let said = ''; srv.stdout.on('data', d => { said += d; const port = /localhost:(\d+)/.exec(said)?.[1]; if (port) res(`http://localhost:${port}/`); }); srv.once('exit', () => rej(new Error('server exited: ' + said))); });
const b = await chromium.launch({ executablePath: exe, headless: true });
const until = async (what, f, ms = 15_000) => { for (const end = Date.now() + ms; ;) { let v; try { v = await f(); } catch {} if (v) return v; if (Date.now() > end) throw new Error(`never: ${what}`); await pause(100); } };

/** A tab with question `title`'s For you window open. `deafen()`: it hears nothing more from the board unless it asks. */
async function open(title, width, mode) {
  const phone = width < 500, ctx = await b.newContext({ viewport: { width, height: phone ? 874 : 900 }, deviceScaleFactor: 2, colorScheme: mode, isMobile: phone, hasTouch: phone, reducedMotion: 'reduce' }), p = await ctx.newPage();
  p.setDefaultTimeout(10_000);
  let deaf = false;
  await p.routeWebSocket(/\/api\/live/, ws => { const server = ws.connectToServer(); server.onMessage(m => { if (!deaf) ws.send(m); }); });
  p.on('pageerror', e => { console.error('page error', width, e.message); process.exitCode = 1; });
  await p.goto(new URL(`?mode=${mode}&tab=project`, base).href, { waitUntil: 'load' });
  await p.locator('#rm-startup').waitFor({ state: 'detached' }); await p.evaluate(() => document.fonts.ready);
  await p.addStyleTag({ content: '.fy-bar { animation: none !important; }' }); await pause(900);
  const press = async l => { await (phone ? l.tap() : l.click()); await pause(300); };
  const front = p.locator('.fy-deck-card[data-depth="0"]'), win = p.locator('[role=dialog]:not(.fy-floating, [data-fab-content])').first();
  await press(p.locator('.fy-bar')); await pause(700);
  for (let i = 0; i < 4 && !(await front.innerText()).includes(title); i++) { await p.keyboard.press('ArrowDown'); await pause(400); }
  await press(front.getByText(title).first()); await win.locator('[data-question-foot]').waitFor(); await pause(700);
  const foot = win.locator('[data-question-foot]'), button = name => foot.getByRole('button', { name, exact: true });
  return { p, win, foot, press, button, front, deafen: () => { deaf = true; }, hear: () => { deaf = false; }, close: () => ctx.close(),
    has: async name => (await button(name).count()) > 0, writing: async kind => (await foot.locator(`[data-make-${kind}=writing]`).count()) > 0,
    link: kind => foot.locator(`[data-question-made=${kind}]`), wide: () => p.evaluate(() => document.documentElement.scrollWidth - innerWidth),
    say: async text => { await foot.locator('textarea').fill(text); await press(button('Send')); } };
}
const failed = [];
const step = async (name, f) => { const t = Date.now(); try { await f(); console.log('ok  ', name, `(${((Date.now() - t) / 1000).toFixed(1)}s)`); } catch (e) { failed.push(name); console.error('FAIL', name, '·', e.message.split('\n').slice(0, 8).join(' | ')); } };
/** Says `text` in tab `s`, and waits for its answer in all of `tabs`. */
const says = async (s, tabs, text) => {
  await s.say(text); const q = await until(`${text} kept`, () => read('questions.json').find(x => x.text === text));
  const { text: said } = await until('its answer', () => read('question-answers.json')[q.id]);
  for (const t of tabs) await until('the answer on the page', async () => (await t.win.innerText()).includes(said.split('\n')[0]));
};
const tabs = (...of) => Promise.all(of.map(x => open(...x)));
// each picture's tab is open from the start, as the window is only there from before the question became a chat
const shots = out ? [1440, 402].flatMap(w => ['light', 'dark'].map(m => [KITES, w, m])) : [], framed = await tabs(...shots);
const pictures = () => Promise.all(shots.map(([, w, m], i) => step(`picture window-${w}-${m}`, async () => {
  const s = framed[i]; try { assert.ok(await s.wide() <= 0, 'no sideways scroll'); } finally { await s.p.screenshot({ path: `${out}/window-${w}-${m}-${BEFORE ? 'before' : 'after'}.png` }); }
})));

try {
  if (BEFORE) {
    const [s] = await tabs([KITES, 1440, 'light']), all = [s, ...framed];
    await step('before: the third message makes it a chat; one press', async () => {
      await says(s, all, GROWS); assert.equal(read('questions.json')[0].brainstorm, true);
      await s.press(s.button('Make a task')); await until('its card', () => cards().length === 1); for (const t of all) await until('the button again', () => t.has('Make a task'));
    });
    await pictures();
    await step('before: a second press', async () => { await s.press(s.button('Make a task')); await until('a second card', () => cards().length === 2); console.log('     two presses, no message between: cards', cards().join(', ')); });
  } else {
    const [a, phone, deaf, linked] = await tabs([KITES, 1440, 'light'], [KITES, 402, 'dark'], [KITES, 1440, 'dark'], [KITES, 1440, 'light']), both = [a, phone, linked, ...framed];
    let first;
    await step('the third message makes the question a chat, its window still open everywhere', async () => { await says(a, [...both, deaf], GROWS); assert.equal(read('questions.json')[0].brainstorm, true); });
    await step('one press: Writing… in every tab, then the link in its place, the other kinds staying', async () => {
      deaf.deafen();
      await a.press(a.button('Make a task'));
      await Promise.all(both.map(s => until('Writing…', () => s.writing('task'), 2200)));
      first = (await until('its card', () => cards().length === 1 && cards()))[0];
      for (const s of both) {
        await until('the link', async () => (await s.link('task').innerText()) === `Made into task ${first}`);
        assert.deepEqual([await s.has('Make a task'), await s.writing('task'), await s.has('Make a study'), await s.has('Save for later')], [false, false, true, true]);
        assert.ok(await s.foot.locator('textarea').isEnabled(), 'the box is on'); assert.ok(await s.wide() <= 0, 'no sideways scroll');
      }
    });
    await step('the tab that was not told still has the button: its press makes nothing, and says which card', async () => {
      assert.ok(await deaf.has('Make a task'), 'it still offers it');
      const reply = deaf.p.waitForResponse(r => /\/api\/action/.test(r.url()) && /makeTask/.test(r.request().postData() ?? ''));
      await deaf.press(deaf.button('Make a task'));
      const said = await (await reply).json();
      assert.deepEqual([said.ok, said.error], [false, `Q10 already made task ${first}: write a new message in the chat to make another`]);
      const shown = await until('said in the window', async () => { const t = await deaf.win.locator('[data-answer-failed]').innerText(); return t.includes(`already made task ${first}`) && t; });
      assert.ok(shown.endsWith('to make another.'), 'and stops there');
      console.log('     the second press, in its window:', shown);
      await until('and now it has the link', async () => (await deaf.link('task').count()) === 1 && !(await deaf.has('Make a task')));
      await pause(3000); assert.deepEqual(cards(), [first], 'one card');
    });
    await pictures();
    await step('the link opens its card', async () => {
      const s = linked; await s.press(s.link('task').locator('button'));
      await until('the card', async () => { const t = await s.p.locator('[role=dialog]:not(.fy-floating, [data-fab-content])').last().innerText(); return t.includes(first) && t.includes('Kites land on the pier'); });
    });
    await step('a new message brings the button back in every tab, the refusal gone from the one that had it, and it makes a second card', async () => {
      deaf.hear(); const both = [a, phone, deaf]; await says(phone, both, DARK);
      assert.equal(await deaf.win.locator('[data-answer-failed]').count(), 0, 'the old refusal is gone');
      for (const s of both) await until('the button back', async () => (await s.has('Make a task')) && !(await s.link('task').count()));
      await phone.press(phone.button('Make a task'));
      const [, second] = await until('a second card', () => cards().length === 2 && cards());
      for (const s of both) await until('its link', async () => (await s.link('task').innerText()) === `Made into task ${second}` && !(await s.has('Make a task')));
    });
    await Promise.all([...both, deaf].map(s => s.close()));
    await step('two options of one answer make a card each, and each is then off', async () => {
      const s = await open(TIDE, 1440, 'light'); await says(s, [s], 'Which should we look at first?');
      const letter = l => s.foot.locator(`[data-letter=${l}]`), n = cards().length;
      for (const [i, l] of ['a', 'b'].entries()) {
        assert.ok(await letter(l).isEnabled(), `${l} is on`); await s.press(letter(l));
        const id = (await until(`${l}'s card`, () => cards().length === n + i + 1 && cards())).at(-1);
        await until(`${l} off, naming it`, async () => (await letter(l).isDisabled()) && (await letter(l).getAttribute('aria-label')).startsWith(`Made into study ${id} `));
      }
      assert.equal(await s.has('Make a study'), false); assert.ok(await s.has('Make a task')); await s.close();
    });
  }
  if (failed.length) process.exitCode = 1; else console.log('live ok');
} finally { await b.close(); srv.kill(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); }
