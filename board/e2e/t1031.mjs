#!/usr/bin/env node
// T1031's live checks and pictures, on the real board server (core/board/server.mjs) over a scratch project of made-up ideas:
// one unread list on two devices, a card's answer opened from it, 44 px to press on a phone, a title of the designer's own, search through messages and by number, a where-is question
// answered with a link, and two ideas joined, taken apart, joined again and dropped.
//   node board/e2e/t1031.mjs <a tree with board/dist built> [--before] [--shots list-390-dark,…] [--no-check]      (board/e2e/t1031-pc.sh)
// Pictures (HEAVY_OUT): <scene>-<width>-<mode>-after.png, and -before from the older tree with --before (pictures alone). The
// answers are a stand-in's; the server, the asker script and the page are the real ones. What changes the project comes after the
// pictures of it as it was; the joined chat's pictures come after the join.
import { chromium } from 'playwright-core';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

const has = f => process.argv.includes(f), tree = path.resolve(process.argv.slice(2).find(a => !a.startsWith('--')) ?? '.'), out = process.env.HEAVY_OUT;
const BEFORE = has('--before'), only = has('--shots') ? process.argv[process.argv.indexOf('--shots') + 1].split(',') : null;
const PICTURES = BEFORE ? ['list-1440-light', 'list-390-dark', 'where-1440-dark', 'where-390-light']
  : ['list-1440-light', 'list-1440-dark', 'list-390-light', 'list-390-dark', 'rename-1440-light', 'rename-390-dark', 'word-1440-dark', 'word-390-light', 'number-1440-light', 'number-390-dark', 'where-1440-dark', 'where-390-light', 'join-1440-light', 'join-390-dark', 'joined-1440-dark', 'joined-390-light', 'answer-1440-light', 'answer-390-dark'];
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't1031-live-')), repo = path.join(dir, 'proj'), data = rel => path.join(repo, '.ringmaster', rel), previews = path.join(dir, 'previews'), stateDir = path.join(dir, 'state');
const put = (f, v, mode) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === 'string' ? v : JSON.stringify(v, null, 2), { mode }); };
const read = f => { try { return JSON.parse(fs.readFileSync(data(f), 'utf8')); } catch { return undefined; } }, jsonl = v => v.map(x => JSON.stringify(x) + '\n').join('');
const ago = m => new Date(Date.now() - m * 60_000).toISOString(), pause = ms => new Promise(r => setTimeout(r, ms));

const LONG = ['What colour is the light?', 'Amber near the water, paler as they climb.', 'How high do they go?', 'About as high as the masts. Above that they fade.', 'Do they bump into each other?', 'No. Each keeps a little room, like leaves on a pond.', 'Could one be tied to a boat?', 'It could. It would follow the boat, and swing when it turns.', 'What happens in the rain?', 'They sink a little and the light goes softer. None go out.', 'Can the player let one go?', 'Yes, from the jetty. It joins the others.'];
// each idea: [who, words]… as pairs; `at`: minutes ago of its first message; `new`: its last answer wasn't read
const IDEAS = [
  { id: 'Q10', name: 'Lanterns that drift', stand: 'Paths settled; how many is open', at: 58, turns: ['Could the lanterns drift with the wind?', 'Yes. A slow drift reads best, a second or two behind the wind.', 'Who lights them?', 'The ferryman, at dusk. He carries a tinderbox and starts at the harbour mouth.', ...LONG] },
  { id: 'Q20', name: 'How a tide is shown', stand: 'A study is ready to look at', at: 57, studies: ['T20'], turns: ['How do other games show that the tide is turning?', 'Mostly with sound and a line of foam. The study shows both.'] },
  { id: 'Q30', name: 'Bridges that sing', stand: 'One low note, once per crossing', at: 50, parked: 45, new: true, turns: ['Should a bridge hum when a cart crosses?', 'A low note, once per crossing. It should be quieter at night.'] },
  { id: 'Q40', name: 'Moths round the lamp', stand: 'Being built', at: 55, turns: ['Moths should gather round a lit lamp.', 'Seven looks right: enough to notice, and the lamp still reads.'] },
  { id: 'Q60', name: 'Snow that settles', stand: 'How long it lies is open', at: 54, new: true, turns: ['Snow should settle on the roofs.', 'It can settle for a minute, then melt from the eaves up.'] },
  { id: 'Q70', name: 'A lamp that draws moths', stand: 'The same lamp, asked again', at: 40, turns: ['Could the harbour lamp pull moths in?', 'Yes, and it would tell the player the lamp is lit.'] },
  { id: 'Q80', name: 'Where the tide study is', stand: 'Told where it is', at: 30, found: 'Q20', turns: ['Where is the tide study?', 'It’s in “How a tide is shown”. The study there is “Tide marks on the wall”, and it’s waiting for your look.'] },
];
const turnId = (i, n) => (n ? `${i.id.slice(0, 2)}${String(n).padStart(2, '0')}` : i.id);
const all = IDEAS.flatMap(i => Array.from({ length: i.turns.length / 2 }, (_, n) => ({ i, n, id: turnId(i, n), you: i.turns[2 * n], agent: i.turns[2 * n + 1], last: 2 * n + 2 === i.turns.length })));
const when = t => t.i.at - t.n;
const ASKED = { id: 'Q50', at: ago(35), text: 'Does the ferry run at night?' };
// the PM's answer to words on a card: no idea has it
const ON_CARD = { id: 'Q90', at: ago(34), text: 'Should the brush leave a mark?', cardAnswer: 'T45' };
const card = (id, text, question, more = {}) => ({ id, text, category: 'feature', at: ago(50), ...(question ? { question } : {}), ...more });
const taken = [card('T20', 'Study: Tide marks on the wall', 'Q20', { category: 'research', finished: { at: ago(48), by: 'done' } }), card('T41', 'Moths gather round a lit lamp', 'Q40'), card('T45', 'Sweep the chimneys on the quay')];
put(data('config.json'), { name: 'proj' });
put(data('team-status.json'), { updated: ago(0), people: [{ who: 'PM', now: 'Reading reports', since: ago(30), next: [] }], done: [] });
put(data('todo.json'), []); put(data('next.json'), [card('T42', 'The lamp goes out at dawn', 'Q40')]); put(data('taken.json'), taken);
put(data('categories.json'), [{ name: 'feature', meaning: 'something new' }, { name: 'research', meaning: 'finding out' }]);
put(data('decisions.json'), { decide: [], run: [], look: [{ id: 'L-T20', title: 'Tide marks on the wall', what: 'Open it and say which way to go', link: 'http://localhost:4790/tide-marks/', study: true, asked: ago(47) }] });
put(data('board-ids.json'), { last: { T: 100, Q: 9900, F: 0, D: 0 }, queued: Object.fromEntries([...taken, ...read('next.json')].map((c, n) => [c.text, `Q${9800 + n}`])), done: {} });
put(data('questions.json'), [...all.map(t => ({ id: t.id, at: ago(when(t)), text: t.you, brainstorm: true, ...(t.n ? { followUp: t.i.id } : { ...(t.i.new ? {} : { read: ago(0) }), ...(t.i.studies ? { studies: t.i.studies } : {}) }) })), ASKED, ON_CARD]);
put(data('question-answers.json'), { ...Object.fromEntries(all.map(t => [t.id, { at: ago(t.i.parked ? 31 : when(t) - 0.4), text: t.agent, ...(t.n ? {} : { name: t.i.name, stand: t.i.stand }), ...(t.i.found ? { found: t.i.found } : {}) }])), Q50: { at: ago(33), text: 'Yes, the last one leaves at midnight.' }, Q90: { at: ago(32), text: 'A faint one. It fades by the next morning.' } });
put(data('ideas.json'), Object.fromEntries(IDEAS.filter(i => i.parked).map(i => [i.id, { parked: { at: ago(i.parked), reason: 'After the harbour' } }])));
put(data('card-chats/T45.jsonl'), jsonl([{ at: ago(38), from: 'you', text: 'How long does one take?' }, { at: ago(37), from: 'host', text: 'About a minute each. The soot falls into a bucket the player can empty.' }]));
put(path.join(previews, 'tide-marks/index.html'), '<title>Tide marks on the wall</title><h1>Tide marks</h1>');
put(path.join(previews, '.studies.json'), { 'tide-marks': { project: 'proj', at: ago(48), card: 'T20', study: true } });
put(path.join(dir, 'machine.json'), { designer: 'Sam', projects: [repo], previewsDir: previews });
put(path.join(repo, 'README.md'), '# proj\n\nA small harbour town you walk through at dusk.\n');
// the stand-in: it answers the newest words it is given, and always offers a name of its own for the idea
put(path.join(dir, 'claude'), `#!/usr/bin/env node
let s = process.argv.join(' '); process.stdin.on('data', d => { s += d; }); process.stdin.on('end', () => setTimeout(() => {
  const at = w => s.lastIndexOf(w), where = at('Where is the moth lamp?'), other = Math.max(at('One more thing'), at('And how loud'));
  console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, session_id: 's1', total_cost_usd: 0,
    result: where > other ? 'It’s in “Moths round the lamp”.\\n\\nWhere it is: T41\\nIdea name: Where the lamp is | Told where it is' : 'A gentle one is enough.\\n\\nIdea name: The agent’s own name | Being talked through' })); }, 1200));
`, 0o755);
spawnSync('git', ['init', '-q', '-b', 'main', repo]);

const env = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(RINGMASTER_|HEAVY_|CLAUDE_?CODE|INVOCATION_ID$)/.test(k))), RINGMASTER_CONFIG: `${dir}/machine.json`, RINGMASTER_HARNESS: `${dir}/h`, RINGMASTER_STATE: stateDir, RINGMASTER_STATE_ROOT: stateDir, RINGMASTER_IDEAS_DIR: `${dir}/ideas`, RINGMASTER_NOTIFY: 'off', RINGMASTER_USAGE_DIR: `${dir}/usage`, RINGMASTER_CLAUDE: `${dir}/claude` };
const srv = spawn('node', [path.join(tree, 'core/board/server.mjs')], { env: { ...env, RINGMASTER_BOARD_PORT: '0', RINGMASTER_BOARD_DIST: path.join(tree, 'board/dist') }, stdio: ['ignore', 'pipe', 'inherit'] });
const base = await new Promise((res, rej) => { let said = ''; srv.stdout.on('data', d => { said += d; const port = /localhost:(\d+)/.exec(said)?.[1]; if (port) res(`http://localhost:${port}/`); }); srv.once('exit', () => rej(new Error('server exited: ' + said))); });
const b = await chromium.launch({ executablePath: exe, headless: true });
const until = async (what, f, ms = 15_000) => { let last; for (const end = Date.now() + ms; ;) { let v; try { v = await f(); last = v; } catch (e) { last = e.message.split('\n')[0]; } if (v) return v; if (Date.now() > end) throw new Error(`never: ${what} (${JSON.stringify(last)})`); await pause(150); } };

async function open(width, mode, id) {
  const phone = width < 500, ctx = await b.newContext({ viewport: { width, height: phone ? 844 : 900 }, deviceScaleFactor: 2, colorScheme: mode, isMobile: phone, hasTouch: phone, reducedMotion: 'reduce' }), p = await ctx.newPage();
  p.setDefaultTimeout(10_000);
  await ctx.route('http://localhost:4790/**', r => r.fulfill({ contentType: 'text/html', body: '<h1>A study</h1>' })); // the studies' own address: no server of ours there
  p.on('pageerror', e => { console.error('page error', width, e.message); process.exitCode = 1; });
  const go = async to => {
    await p.goto(new URL(`?mode=${mode}&tab=idea${to ? `&idea=${encodeURIComponent(to)}` : ''}`, base).href, { waitUntil: 'load' });
    await p.locator('#rm-startup').waitFor({ state: 'detached' }); await p.evaluate(() => document.fonts.ready); await pause(900);
    if (await p.locator('[data-guide-close]').count()) await p.locator('[data-guide-close]').click(); // the start guide, until it is closed once
  };
  await go(id);
  const press = async l => { await (phone ? l.tap() : l.click()); await pause(400); };
  const list = p.locator('[data-pane=ideas]').last(), row = (r, within = list) => within.locator(`li[data-id="${r}"]`);
  const s = { p, phone, press, go, list, row, close: () => ctx.close(), wide: () => p.evaluate(() => document.documentElement.scrollWidth - innerWidth) };
  /** The phone's list is a column beside the chat. */
  s.toList = async () => { if (phone) { await press(p.locator('[data-pills] button').first()); await pause(500); } };
  s.search = async words => { await s.toList(); await list.getByRole('searchbox').fill(words); await pause(700); };
  s.menu = async what => { await press(p.locator('[data-chat-more]').first()); await press(p.locator(`[role=menuitem][data-${what}]`).first()); };
  s.rename = async title => { await s.menu('rename'); await p.locator('[data-renaming] input').fill(title); };
  s.send = async text => { const box = p.locator('[data-chat-composer] textarea'); await until('the box is on', () => box.isEnabled()); await box.fill(text); await press(p.getByRole('button', { name: 'Send', exact: true })); };
  s.unread = async () => { const t = p.locator('[data-unread-only]'); return await t.count() ? Number(/\d+/.exec(await t.innerText())[0]) : 0; };
  /** The dialog of a question no idea has. */
  s.answer = () => p.locator('[role=dialog]:has([data-answer-scroll])');
  s.ids = async group => list.locator(`[data-ideas=${group}] li[data-id]`).evaluateAll(l => l.map(x => x.dataset.id));
  /** Whether message `key` is in view, by most of its height. */
  s.inView = key => p.locator(`[data-message-id="${key}"]`).first().evaluate(e => { const r = e.getBoundingClientRect(); return r.top >= 0 && r.top < innerHeight * 0.85 && r.left >= 0 && r.left < innerWidth; });
  return s;
}
/** What is under 44 px to press round `l`'s middle, and whose reach meets its own (an element's box and the ::after round it). */
const reach = l => l.evaluate(el => {
  const box = e => { const r = e.getBoundingClientRect(), a = getComputedStyle(e, '::after'), own = a.content !== 'none' && a.position === 'absolute' && getComputedStyle(e).position === 'relative';
    const w = own ? Math.max(r.width, parseFloat(a.width)) : r.width, h = own ? Math.max(r.height, parseFloat(a.height)) : r.height, x = (r.left + r.right) / 2, y = (r.top + r.bottom) / 2; return { l: x - w / 2, r: x + w / 2, t: y - h / 2, b: y + h / 2 }; };
  el.scrollIntoView({ block: 'center' });
  const mine = box(el), x = (mine.l + mine.r) / 2, y = (mine.t + mine.b) / 2, off = [[0, -21], [0, 21], [-21, 0], [21, 0]].filter(([dx, dy]) => { const at = document.elementFromPoint(x + dx, y + dy); return !el.contains(at); });
  const near = [...document.querySelectorAll('.rmb :is(button, a, input, textarea, .rm-idea-card)')].filter(e => e !== el && !e.contains(el) && !el.contains(e) && e.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && !e.closest('[data-fab-menu], [role=dialog]'))
    .filter(e => { const o = box(e); return o.r > o.l && o.l < mine.r - 0.5 && o.r > mine.l + 0.5 && o.t < mine.b - 0.5 && o.b > mine.t + 0.5; }).map(e => e.outerHTML.slice(0, 120));
  return { w: Math.round((mine.r - mine.l) * 10) / 10, h: Math.round((mine.b - mine.t) * 10) / 10, off, near };
});
const thumb = async (what, l) => { const r = await reach(l); console.log(`     ${what}: ${r.w} × ${r.h}`); assert.ok(r.w >= 44 && r.h >= 44, `${what} is 44 to press`); assert.deepEqual(r.off, [], `${what}: 21 px from its middle is still its own`); assert.deepEqual(r.near, [], `${what}: no other reach over it`); };
const failed = [];
const step = async (name, f) => { const t = Date.now(); try { await f(); console.log('ok  ', name, `(${((Date.now() - t) / 1000).toFixed(1)}s)`); } catch (e) { failed.push(name); console.error('FAIL', name, '·', e.message.split('\n').slice(0, 8).join(' | ')); } };
const onPage = async (s, name, f) => { try { await f(s); } catch (e) { if (out) await s.p.screenshot({ path: `${out}/failed-${name}.png` }); throw e; } finally { await s.close(); } };
const api = async () => (await fetch(new URL('api/state', base))).json();
const files = ['questions.json', 'question-answers.json', 'taken.json', 'next.json', 'todo.json', 'decisions.json'];

/** The pictures' scenes: where each opens, and what is done there first. None of them reads or changes what another shows, but the join. */
const SCENES = {
  list: ['Q10', async s => { await s.toList(); if (BEFORE) return; await s.press(s.p.locator('[data-unread-only]')); await s.list.locator('[data-ideas=unread] li').first().waitFor(); assert.equal(await s.unread(), 5); }],
  answer: ['Q10', async s => { await SCENES.list[1](s); await s.press(s.row('Q90').getByRole('button').first()); await s.answer().waitFor(); }],
  rename: ['Q10', async s => { await s.rename('Lanterns, and who lights them'); }],
  word: ['Q40', async s => { await s.search('tinderbox'); await s.row('Q10').locator('[data-matched=message]').waitFor(); }],
  number: ['Q10', async s => { await s.search('T42'); await s.row('Q40').locator('[data-matched]').waitFor(); }],
  where: ['Q80', async s => { await s.p.getByText('waiting for your look').first().waitFor(); if (!BEFORE) await s.p.locator('[data-found=Q20]').waitFor(); }],
  join: ['Q70', async s => { await s.menu('join'); await s.p.locator('[data-joining] input').fill('moth'); await s.p.locator('[data-join-to=Q40]').waitFor(); }],
  joined: ['Q40', async s => { await s.p.locator('[data-join-undo]').waitFor(); }],
};
const shoot = x => step(`picture ${x}${BEFORE ? ' before' : ''}`, async () => {
  const [f, w, m] = x.split('-'), s = await open(+w, m, SCENES[f][0]);
  try { await SCENES[f][1](s); await pause(400); assert.ok(await s.wide() <= 0, 'no sideways scroll'); } finally { await s.p.screenshot({ path: `${out}/${x}-${BEFORE ? 'before' : 'after'}.png` }); await s.close(); }
});
const four = async xs => { const left = [...xs]; await Promise.all(Array.from({ length: 4 }, async () => { for (let x; (x = left.shift());) await shoot(x); })); };

/** Q70 joined to Q40 by the chat's own menu. */
const join = async s => { await s.go('Q70'); await s.menu('join'); await s.p.locator('[data-joining] input').fill('moths round'); await s.press(s.p.locator('[data-join-to=Q40]')); await until('kept', () => read('idea-joins.json')?.length === 1); await until('Q70 is no idea of its own', async () => !(await api()).ideas.some(i => i.id === 'Q70')); };

try {
  const pictures = PICTURES.filter(x => !only || only.includes(x)), late = x => x.startsWith('joined');
  if (out) await four(pictures.filter(x => !late(x)));
  const check = !BEFORE && !has('--no-check');
  if (check) {
    await step('a word said only in a message finds its chat, and opens it there', async () => {
      for (const width of [1440, 390]) await onPage(await open(width, 'light', 'Q40'), `word-${width}`, async s => {
        await s.search('tinderbox'); assert.deepEqual(await s.list.locator('li[data-id]').evaluateAll(l => l.map(x => x.dataset.id)), ['Q10']);
        await s.press(s.row('Q10').getByRole('button').first()); await pause(900);
        const key = await s.p.locator('[data-message-id]').filter({ hasText: 'tinderbox' }).first().getAttribute('data-message-id');
        await until(`its message is in view at ${width}`, () => s.inView(key), 4000);
        const end = await s.p.locator('[data-message-id]').last().getAttribute('data-message-id'); assert.ok(!await s.inView(end), 'and the chat’s end is not: it opened at the message');
      });
    });
    await step('a task’s number finds its idea, and a card’s own chat is found and opened at its message', async () => onPage(await open(1440, 'dark', 'Q10'), 'number', async s => {
      await s.search('T42'); await s.row('Q40').waitFor(); assert.ok(!await s.row('Q10').count());
      await s.search('soot'); await s.row('T45').locator('[data-matched=message]').waitFor(); await s.press(s.row('T45').getByRole('button').first());
      await s.p.locator('[data-card-chat=T45]').getByText('The soot falls').waitFor();
    }));
  }
  if (check) await step('on a phone the Unread button and the found idea’s link are 44 px to press', async () => {
    await onPage(await open(390, 'light', 'Q10'), 'touch-unread', async s => { await s.toList(); const b = s.p.locator('[data-unread-only]'); await thumb('Unread', b); await s.press(b); await thumb('Unread, pressed', b); });
    await onPage(await open(390, 'light', 'Q80'), 'touch-found', async s => thumb('the link', s.p.locator('[data-found=Q20]')));
  });
  if (check) await step('an idea, a parked one, a question, an answer on a card and a card’s chat are unread on two devices, and leave both once read', async () => onPage(await open(1440, 'light', 'Q10'), 'unread', async a => onPage(await open(390, 'light', 'Q10'), 'unread-second', async two => {
    // the search above opened T45's chat, which read it: a new answer there makes it unread again
    fs.appendFileSync(data('card-chats/T45.jsonl'), jsonl([{ at: ago(0), from: 'you', text: 'And at night?' }, { at: new Date(Date.now() + 1).toISOString(), from: 'host', text: 'They wait for morning.' }]));
    await two.toList(); for (const s of [a, two]) await until('five unread', async () => await s.unread() === 5);
    for (const s of [a, two]) { await s.press(s.p.locator('[data-unread-only]')); assert.deepEqual((await s.ids('unread')).sort(), ['Q30', 'Q50', 'Q60', 'Q90', 'T45']); }
    let left = 5;
    for (const id of ['Q60', 'Q30', 'Q50', 'Q90', 'T45']) {
      await a.go('Q10'); await a.press(a.p.locator('[data-unread-only]')); await a.press(a.row(id).getByRole('button').first()); left--;
      if (id === 'Q90') { await a.answer().getByText('A faint one.').waitFor(); await a.press(a.answer().getByRole('button', { name: 'Close', exact: true })); }
      await until(`${id} read here`, async () => await a.unread() === left); await until(`${id} read on the second device`, async () => await two.unread() === left);
    }
    await a.go('Q10'); assert.equal(await a.p.locator('[data-unread-only]').count(), 0); await two.p.locator('[data-unread-none]').waitFor();
  })));
  if (check) {
    await step('a title of the designer’s own stays after the agent’s next answer', async () => onPage(await open(1440, 'light', 'Q60'), 'rename', async s => {
      await s.rename('Snow on the harbour roofs'); await s.press(s.p.locator('[data-renaming] button[type=submit]')); await s.row('Q60').getByText('Snow on the harbour roofs').waitFor();
      const before = Object.keys(read('question-answers.json')).length; await s.send('One more thing: does it creak?');
      const last = await until('its answer', () => { const a = Object.values(read('question-answers.json')); return a.length > before && a.at(-1); }, 20_000); assert.equal(last.name, 'The agent’s own name');
      await s.p.getByText('A gentle one is enough.').waitFor(); await pause(500); assert.match(await s.row('Q60').innerText(), /Snow on the harbour roofs/);
    }));
    await step('a where-is question is answered with a link that opens the idea, and has a row of its own as any other', async () => onPage(await open(1440, 'light', 'Q10'), 'where', async s => {
      const active = await s.ids('active');
      await s.press(s.p.locator('[data-new-idea]').first()); await s.send('Where is the moth lamp?');
      const link = s.p.locator('.chat-transcript [data-found]'); await link.waitFor({ timeout: 20_000 }); assert.equal(await link.getAttribute('data-found'), 'Q40'); assert.ok(!/Where it is:/.test(await s.p.locator('.chat-transcript').innerText()));
      const now = await until('its own row, and the others’', async () => { const l = await s.ids('active'); return l.length === active.length + 1 && active.every(x => l.includes(x)) && l; }); await s.press(link);
      await until('the idea is open', () => s.row('Q40').first().getAttribute('aria-current')); console.log('     Active before:', active.join(' '), '· after:', now.join(' '));
    }));
    await step('joined, undone and joined again: nothing lost or doubled', async () => onPage(await open(1440, 'light', 'Q70'), 'join', async s => {
      const before = files.map(f => JSON.stringify(read(f))), count = async () => { const st = await api(), q = st.questions.filter(x => ['Q40', 'Q70'].includes(x.id)); return q.flatMap(x => [x, ...(x.thread ?? [])]).map(x => x.id).sort().join(' '); }, said = await count();
      await join(s); assert.equal(await count(), said, 'each message once'); await s.go('Q40');
      for (const w of ['Moths should gather round a lit lamp.', 'Could the harbour lamp pull moths in?']) assert.equal(await s.p.locator('.chat-transcript [data-message-id]').filter({ hasText: w }).count(), 1, w);
      await onPage(await open(390, 'light', 'Q40'), 'touch-undo', two => thumb('Undo', two.p.locator('[data-join-undo]')));
      await s.press(s.p.locator('[data-join-undo]')); await until('two ideas again', async () => { const i = (await api()).ideas.map(x => x.id); return i.includes('Q70') && i.includes('Q40'); });
      const now = files.map(f => JSON.stringify(read(f))); files.forEach((f, n) => assert.equal(strip(now[n]), strip(before[n]), `${f} is as it was`));
      await join(s); assert.equal(await count(), said);
    }));
  }
  if (out && !BEFORE && pictures.some(late)) {
    if (!check) await step('joined for its pictures', async () => onPage(await open(1440, 'light', 'Q70'), 'join', join));
    await four(pictures.filter(late));
  }
  if (check) await step('dropping a joined idea names both, and deletes both', async () => {
    const taken_ = read('taken.json'), next_ = read('next.json'); // an idea with its cards in the build isn't dropped, so they are taken off first, as the PM would
    put(data('taken.json'), taken_.filter(c => c.question !== 'Q40')); put(data('next.json'), next_.filter(c => c.question !== 'Q40'));
    await onPage(await open(1440, 'dark', 'Q40'), 'drop', async s => {
      await until('no task under it', async () => !(await api()).ideas.find(i => i.id === 'Q40').tasks?.length);
      await s.go('Q40'); await s.press(s.p.locator('[data-chat-more]').first()); await s.press(s.p.getByRole('menuitem', { name: 'Drop', exact: true }));
      await s.p.locator('[data-drop-yes]:enabled').first().waitFor(); const words = (await s.p.locator('[data-drop-confirm]').first().innerText()).replace(/\n+/g, ' / '); console.log('     it says:', words);
      assert.match(words, /“Moths round the lamp” \(Q40\) and “A lamp that draws moths” \(Q70\)/); await s.press(s.p.locator('[data-drop-yes]:enabled').first());
      await until('both gone', () => !read('questions.json').some(q => /^Q[47]0/.test(q.id) || /^Q[47]0/.test(q.followUp ?? '')) && !['Q40', 'Q70'].some(id => read('question-answers.json')[id]), 30_000);
      await s.search('pull moths in'); await s.p.locator('[data-ideas-nomatch]').waitFor();
    });
  });
  if (failed.length) { process.exitCode = 1; for (const f of fs.readdirSync(dir, { recursive: true }).filter(f => /asker[^/]*\.log$/.test(f))) console.error(fs.readFileSync(path.join(dir, f), 'utf8').slice(-1500)); } else console.log('all ok');
} finally { await b.close(); srv.kill(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); }
/** Opening a chat keeps when it was read: no part of a join. */
function strip(s) { return s.replace(/,?"read":"[^"]*"/g, ''); }
