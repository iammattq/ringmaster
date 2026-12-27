#!/usr/bin/env node
// T1030's live check, pictures and clip, on the real board server (core/board/server.mjs) over a scratch project of made-up
// ideas. One idea goes all the way in its chat: a study refined, then approved, another discarded, a build guide asked for,
// changed and queued once, its cards as they go. An idea that is only a study does the same after its first message. What
// was said elsewhere stands in time order, each opening its own place.
//   node board/e2e/t1030.mjs <a tree with board/dist built> [--before] [--shots list-390-dark,…] [--no-clip] [--no-check]
//   node board/e2e/t1030.mjs <tree> --live      the first idea's way with the real agent, no pictures (board/e2e/t1030-pc.sh live)
// The answers are a stand-in's, but with --live. Pictures (HEAVY_OUT): PAIRS below, `-before` from main's tree with --before
// (pictures alone), `-after` from this one, and guide-1440.mp4. RINGMASTER_HARNESS is an empty folder, so with --live the
// asker's hook finds no guard there and refuses every tool.
import { chromium } from 'playwright-core';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { guideOf } from '../../core/board/guide.mjs';

const has = f => process.argv.includes(f), tree = path.resolve(process.argv.slice(2).find(a => !a.startsWith('--')) ?? '.'), out = process.env.HEAVY_OUT;
const LIVE = has('--live'), BEFORE = has('--before'), only = has('--shots') ? process.argv[process.argv.indexOf('--shots') + 1].split(',') : null;
const PAIRS = ['list-1440-light', 'list-390-dark', 'study-390-light', 'foryou-1440-dark', 'guide-1440-light', 'guide-390-dark', 'progress-1440-dark', 'progress-390-light', 'said-1440-light', 'said-390-dark'];
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't1030-live-')), repo = path.join(dir, 'proj'), data = rel => path.join(repo, '.ringmaster', rel), previews = path.join(dir, 'previews'), stateDir = path.join(dir, 'state');
const put = (f, v, mode) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === 'string' ? v : JSON.stringify(v, null, 2), { mode }); };
const read = f => JSON.parse(fs.readFileSync(data(f), 'utf8')), jsonl = v => v.map(x => JSON.stringify(x) + '\n').join('');
const ago = m => new Date(Date.now() - m * 60_000).toISOString(), pause = ms => new Promise(r => setTimeout(r, ms));

const GUIDE = `Here it is. I left open how many lanterns there are at once.

Build guide: Lanterns that drift with the wind

**Goal**

Lit lanterns drift slowly across the harbour, so a still evening has something to follow.

**What was decided**

- They take the long, low path from the study, not the zigzag.
- They turn with the wind, a second or two after it does.

**Boundaries**

- Nothing collides: they pass behind the masts.
- No sound yet.

**Done**

- On the harbour at dusk, five lanterns cross in about a minute.
- With reduced motion on they hang still.`;
const CHANGED = GUIDE.replace('Here it is. I left open how many lanterns there are at once.', 'Changed: three lanterns, and they rise first.').replace('five lanterns cross', 'three lanterns rise, then cross').replace('- They turn', '- Each one rises for a few seconds before it drifts.\n- They turn');
const SNOW = `Here it is.\n\nBuild guide: Snow that settles on the roofs\n\n**Goal**\n\nFalling snow stays on the roofs for a while, so the town turns white.\n\n**Done**\n\n- Roofs are white after a minute of snow.\n- It melts a minute after the snow stops.`;
const PLAIN = 'A slow drift reads best, and it should start low. The study shows three paths; the long one is the calmest.';
// each idea: its chat's first two lines, and its studies as [card, page, title, its look?]
const IDEAS = [
  { id: 'Q10', name: 'Lanterns that drift', text: 'Could the lanterns drift with the wind?', say: 'Yes: a slow drift reads best. Three paths would show it.', studies: [['T10', 'lantern-paths', 'Lantern drift: three paths', true], ['T11', 'lantern-glow', 'Lantern glow at dusk']] },
  { id: 'Q20', name: 'A tide that turns', text: 'What if the tide turned every few minutes?', say: 'It works if the player can see it coming.', studies: [['T20', 'tide-speed', 'Tide: two speeds', true], ['T21', 'tide-line', 'Where the tide line sits', true], ['T22', 'tide-foam', 'Foam on the turn']], guide: 'Q21' },
  { id: 'Q30', name: 'Bridges that sing', text: 'Should a bridge hum when a cart crosses?', say: 'A low note, once per crossing.', studies: [], guide: 'Q31', queued: true },
  { id: 'Q40', name: 'Moths round the lamp', text: 'Moths should gather round a lit lamp.', say: 'A study could show how many before it is too busy.', studies: [['T40', 'moth-count', 'Moths: how many']], cards: [['T41', 'Moths gather round a lit lamp']] },
  { id: 'Q60', name: 'Snow that settles', text: 'Snow should settle on the roofs.', say: 'It can settle for a minute, then melt.', studies: [] },
];
const study = (card, title, id) => ({ id: card, text: `Study: ${title}`, category: 'research', at: ago(80), ...(id ? { question: id } : {}), finished: { at: ago(40), by: 'done' } });
const card = (id, text, question, more = {}) => ({ id, text, category: 'feature', at: ago(45), question, ...more });
const link = n => `http://localhost:4790/${n}/`, ALONE = ['T50', 'kite-sails', 'Kite sails: two shapes', true];
const all = [...IDEAS.flatMap(i => i.studies.map(s => [...s, i.id])), [...ALONE, undefined]];
const TIDE = GUIDE.replaceAll('Lanterns that drift with the wind', 'A tide you can see turn').replace('Lit lanterns drift slowly across the harbour, so a still evening has something to follow.', 'The tide turns every few minutes, and the player sees it coming.').replace('They take the long, low path from the study, not the zigzag.', 'The slow speed from the study.').replace('They turn with the wind, a second or two after it does.', 'Foam gathers at the line a moment before it turns.').replace('Nothing collides: they pass behind the masts.', 'Boats at anchor swing with it; nothing runs aground.').replace('On the harbour at dusk, five lanterns cross in about a minute.', 'The line moves the width of the beach in about a minute.').replace('With reduced motion on they hang still.', 'With reduced motion on it fades from one line to the other.').replace('how many lanterns there are at once', 'how high it comes');
const HUM = `Build guide: A bridge that hums\n\n**Goal**\n\nA cart on a bridge is heard before it is seen.\n\n**Done**\n\n- One low note for each crossing, and never two at once.\n- It can be turned off with the other sounds.`;
put(data('config.json'), { name: 'proj' });
put(data('team-status.json'), { updated: ago(0), people: [{ who: 'PM', now: 'Reading reports', since: ago(30), next: [] }], done: [] });
/** Card `id` merged: its line in done, with its time and cost. */
const lands = (id, text, m = 0) => { const w = JSON.parse(fs.readFileSync(data('team-status.json'), 'utf8')); put(data('team-status.json'), { ...w, done: [`${text} (${id})`, ...w.done] }); put(data(`stats/${id}.json`), { id, from: ago(m + 25), to: ago(m), wallMs: 1_500_000, activeMs: 900_000, tokens: { input: 900, output: 5200, cacheWrite: 21_000, cacheRead: 340_000 }, models: {}, cost: 1.4, sessions: 1, members: ['eng1'], source: 'done', pricesAt: ago(0) }); };
lands('T31', 'A bridge hums as a cart crosses', 20); lands('T41', 'Moths gather round a lit lamp', 12);
put(data('todo.json'), []); put(data('categories.json'), [{ name: 'feature', meaning: 'something new' }, { name: 'research', meaning: 'finding out' }]);
put(data('next.json'), [card('T33', 'The hum can be turned off', 'Q30')]);
put(data('taken.json'), [...all.map(([c, , title, , id]) => study(c, title, id)), card('T31', 'A bridge hums as a cart crosses', 'Q30', { finished: { at: ago(20), by: 'done' } }), card('T32', 'Only one note at a time', 'Q30'), card('T41', 'Moths gather round a lit lamp', 'Q40', { finished: { at: ago(12), by: 'done' } })]);
put(data('board-ids.json'), { last: { T: 100, Q: 400, F: 0, D: 0 }, queued: Object.fromEntries([...read('taken.json'), ...read('next.json')].map((c, n) => [c.text, `Q${300 + n}`])), done: {} });
put(data('questions.json'), IDEAS.flatMap((i, n) => [{ id: i.id, at: ago(90 - n), text: i.text, brainstorm: true, read: ago(0), studies: i.studies.map(s => s[0]) }, ...(i.guide ? [{ id: i.guide, at: ago(60 - n), text: 'Write it up so we can build it.', followUp: i.id, brainstorm: true, read: ago(0) }] : [])]));
put(data('question-answers.json'), Object.fromEntries(IDEAS.flatMap((i, n) => { const g = i.guide && guideOf(i.id === 'Q20' ? TIDE : HUM); return [[i.id, { at: ago(89 - n), text: i.say, name: i.name, stand: 'Being talked through' }], ...(g ? [[i.guide, { at: ago(58 - n), text: g.text, guide: g.guide }]] : [])]; })));
put(data('ideas.json'), { Q30: { guides: [{ on: 'Q31', digest: '0'.repeat(16), at: ago(50), own: [] }] } });
put(data('decided.md'), '# Decided\n\n## Moths\n\n- D-moths · 2026-12-20 · How near do the moths come (Q40)? — Near enough to see their wings, not on the glass [rec: On the glass · against]\n- L-T41 · 2026-12-20 · Moths round the lamp — Fewer of them, and slower [look]\n');
put(data('decisions.json'), { decide: [], run: [], look: all.filter(s => s[3]).map(([c, page, title]) => ({ id: `L-${c}`, title, what: 'Open it and say which way to go', link: link(page), study: true, asked: ago(30) })) });
put(data('card-chats/T41.jsonl'), jsonl([{ at: ago(40), from: 'you', text: 'Do they land on the lamp?' }, { at: ago(39), from: 'host', text: 'No. They circle it and leave when it goes out.' }]));
const SEED = [{ v: 1, at: ago(30), kind: 'answer', id: 'D-moths', text: 'Near enough to see their wings, not on the glass' }, { v: 1, at: ago(20), kind: 'study', name: 'moth-count', text: 'Show seven as well as three' }, { v: 1, at: ago(10), kind: 'answer', id: 'L-T41', text: 'Fewer of them, and slower' }];
put(data('bell.jsonl'), jsonl(SEED));
const bells = how => ['bell.jsonl', 'proj/bell.jsonl'].map(f => path.join(stateDir, f)).concat(data('bell.jsonl')).flatMap(f => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split('\n').filter(Boolean) : [])).map(l => JSON.parse(l)).filter(l => !how || l.how === how);
for (const [, page, title] of all) put(path.join(previews, page, 'index.html'), `<title>${title}</title><h1>${title}</h1>`);
put(path.join(previews, '.studies.json'), Object.fromEntries(all.map(([c, page]) => [page, { project: 'proj', at: ago(35), card: c, study: true }])));
put(path.join(dir, 'machine.json'), { designer: 'Sam', projects: [repo], previewsDir: previews });
put(path.join(repo, 'README.md'), '# proj\n\nA small harbour town you walk through at dusk. Lanterns, boats and weather.\n');
put(path.join(dir, 'claude'), `#!/usr/bin/env node
let s = process.argv.join(' '); process.stdin.on('data', d => { s += d; }); process.stdin.on('end', () => setTimeout(() => {
  const at = w => s.lastIndexOf(w), asked = at('Write it up'), change = at('On the build guide');
  console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: change > asked ? ${JSON.stringify(CHANGED)} : asked > at('One more thing') && asked >= 0 ? (s.includes('Snow should settle') ? ${JSON.stringify(SNOW)} : ${JSON.stringify(GUIDE)}) : ${JSON.stringify(PLAIN)}, session_id: 's1', total_cost_usd: 0 })); }, 1500));
`, 0o755);
spawnSync('git', ['init', '-q', '-b', 'main', repo]);

const env = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(RINGMASTER_|HEAVY_|CLAUDE_?CODE|INVOCATION_ID$)/.test(k))), RINGMASTER_CONFIG: `${dir}/machine.json`, RINGMASTER_HARNESS: `${dir}/h`, RINGMASTER_STATE: stateDir, RINGMASTER_STATE_ROOT: stateDir, RINGMASTER_NOTIFY: 'off', RINGMASTER_USAGE_DIR: `${dir}/usage`, ...(LIVE ? {} : { RINGMASTER_CLAUDE: `${dir}/claude` }) };
const srv = spawn('node', [path.join(tree, 'core/board/server.mjs')], { env: { ...env, RINGMASTER_BOARD_PORT: '0', RINGMASTER_BOARD_DIST: path.join(tree, 'board/dist') }, stdio: ['ignore', 'pipe', 'inherit'] });
const base = await new Promise((res, rej) => { let said = ''; srv.stdout.on('data', d => { said += d; const port = /localhost:(\d+)/.exec(said)?.[1]; if (port) res(`http://localhost:${port}/`); }); srv.once('exit', () => rej(new Error('server exited: ' + said))); });
const b = await chromium.launch({ executablePath: exe, headless: true });
const until = async (what, f, ms = 15_000) => { for (const end = Date.now() + ms; ;) { let v; try { v = await f(); } catch {} if (v) return v; if (Date.now() > end) throw new Error(`never: ${what}`); await pause(150); } };
/** The PM's half, by its own command: a card of idea `id`. */
const pmAdds = (id, text) => { const r = spawnSync('node', [path.join(tree, 'core/next.mjs'), 'add', text, '--category', 'feature', '--idea', id], { encoding: 'utf8', cwd: repo, env: { ...env, RINGMASTER_PROJECT: repo } }); assert.equal(r.status, 0, r.stderr || r.stdout); return read('next.json').at(-1).id; };
/** The PM starts card `id`, and it is done. */
const pmDoes = (id, done) => { const n = read('next.json'), c = n.find(x => x.id === id); if (c) { put(data('taken.json'), [...read('taken.json'), { ...c, takenAt: ago(0), at: ago(0) }]); put(data('next.json'), n.filter(x => x.id !== id)); } if (done) put(data('taken.json'), read('taken.json').map(x => (x.id === id ? { ...x, finished: { at: ago(0), by: 'done' } } : x))); if (done) lands(id, read('taken.json').find(x => x.id === id).text); };

async function open(width, mode, id, { motion = false } = {}) {
  const phone = width < 500, ctx = await b.newContext({ viewport: { width, height: phone ? 844 : 900 }, deviceScaleFactor: 2, colorScheme: mode, isMobile: phone, hasTouch: phone, reducedMotion: motion ? 'no-preference' : 'reduce' }), p = await ctx.newPage();
  p.setDefaultTimeout(10_000);
  await ctx.route('http://localhost:4790/**', r => r.fulfill({ contentType: 'text/html', body: '<h1>A study</h1>' })); // the studies' own address: no server of ours there
  p.on('pageerror', e => { console.error('page error', width, e.message); process.exitCode = 1; });
  await p.goto(new URL(id ? `?mode=${mode}&tab=idea&idea=${encodeURIComponent(id)}` : `?mode=${mode}&tab=project`, base).href, { waitUntil: 'load' });
  await p.locator('#rm-startup').waitFor({ state: 'detached' }); await p.evaluate(() => document.fonts.ready);
  await p.addStyleTag({ content: '.fy-bar { animation: none !important; }' }); await pause(900);
  const press = async l => { await (phone ? l.tap() : l.click()); await pause(400); };
  const s = { p, phone, press, close: () => ctx.close(), wide: () => p.evaluate(() => document.documentElement.scrollWidth - innerWidth) };
  s.list = async () => { if (await p.locator('[data-answer-list=shut]').count()) await press(p.locator('[data-answer-toggle]')); };
  s.row = name => p.locator(`[data-answer-list] [data-prototype-card="${name}"]`);
  s.guide = () => p.locator('[data-answer-list] [data-guide-row]');
  s.send = async (text, slow) => { const box = p.locator('[data-chat-composer] textarea'); await until('the box is on', () => box.isEnabled()); await (slow ? box.pressSequentially(text, { delay: 45 }) : box.fill(text)); await press(p.getByRole('button', { name: 'Send', exact: true })); };
  return s;
}
const failed = [];
const step = async (name, f) => { const t = Date.now(); try { await f(); console.log('ok  ', name, `(${((Date.now() - t) / 1000).toFixed(1)}s)`); } catch (e) { failed.push(name); console.error('FAIL', name, '·', e.message.split('\n').slice(0, 8).join(' | ')); } };
const WAIT = LIVE ? 280_000 : 20_000;
const turns = id => read('questions.json').filter(q => q.id === id || q.followUp === id), answers = () => read('question-answers.json');
/** Waits for the newest turn's answer and gives it. */
const answered = async (id, n) => { const q = await until('the message kept', () => turns(id).length === n && turns(id).at(-1)); const a = await until('its answer', () => answers()[q.id], WAIT); assert.ok(!a.failed, a.text); return { on: q.id, ...a }; };

/** Refine, the PM's next round, Approve: study `name` of idea `id`, in the list of its chat. */
async function approveAfterRefine(s, name, look, title) {
  const row = s.row(name);
  await s.press(row.locator('[data-verdict=refine]')); await row.locator('[data-refine] textarea').fill('Start lower, over the water'); await s.press(row.locator('[data-refine-send]'));
  await until('the refine rung', () => bells().some(l => JSON.stringify(l).includes('Start lower, over the water')));
  await row.locator('[data-verdict-given=refine]').waitFor();
  assert.ok(!read('decisions.json').look.some(l => l.link === link(name)), 'its look is answered');
  const q = read('decisions.json'); put(data('decisions.json'), { ...q, look: [...q.look, { id: look, title, what: 'The next round', link: link(name), study: true, asked: ago(0) }] });
  put(path.join(previews, '.studies.json'), Object.fromEntries(Object.entries(JSON.parse(fs.readFileSync(path.join(previews, '.studies.json'), 'utf8'))).map(([n, v]) => [n, n === name ? { ...v, at: ago(0) } : v])));
  const cards = read('next.json').length;
  await s.press(row.locator('[data-verdict=approve]')); await row.locator('[data-verdict-given=approve]').waitFor();
  assert.equal(read('next.json').length, cards, 'Approve starts nothing');
}
/** Queue pressed on the guide in the list; the same press again, from a page that was not told; then the PM's cards as they go. */
async function queueOnce(s, id, on) {
  const cards = read('next.json').length, rung = () => bells('guide').filter(l => l.id === id);
  const sent = s.p.waitForRequest(r => /\/api\/action/.test(r.url()) && /guide-queue/.test(r.postData() ?? ''));
  await s.press(s.guide().locator('[data-guide-queue]')); const r = await sent;
  await until('queued', () => rung().length === 1); assert.equal(rung()[0].on, on);
  assert.match(await s.guide().locator('[data-guide-stands]').innerText(), /^Queued/);
  const again = await s.p.evaluate(async ([url, method, headers, body]) => (await fetch(url, { method, headers, body })).status, [r.url(), r.method(), Object.fromEntries(Object.entries(r.headers()).filter(([k]) => !/^(host|content-length|cookie|origin|referer|user-agent|sec-|accept-enc)/.test(k))), r.postData()]);
  await pause(300); assert.equal(rung().length, 1, 'rung once'); assert.equal(read('next.json').length, cards, 'the press itself makes no card');
  assert.equal(read('ideas.json')[id].guides.length, 1); assert.equal(await s.guide().locator('[data-guide-discard]').count(), 0);
  const one = pmAdds(id, `The first part of ${id}`), two = pmAdds(id, `The second part of ${id}`);
  await until('both cards under it', async () => (await s.guide().locator('[data-guide-cards]').innerText()).includes(one) && (await s.guide().locator('[data-guide-cards]').innerText()).includes(two));
  const said = [await s.guide().locator('[data-guide-build]').innerText()];
  pmDoes(one, true); await until('one done', async () => { const t = await s.guide().locator('[data-guide-build]').innerText(); return t !== said[0] && said.push(t); });
  console.log('     queued once (the same press again:', again + ') ·', said.join(' → '), '·', (await s.guide().locator('[data-guide-cards]').innerText()).replace(/\n+/g, ' / '));
}

async function allTheWay() {
  await step(`one idea all the way in its chat${LIVE ? ', with the real agent' : ''}`, async () => {
    const s = await open(1440, 'light', 'Q10'), { p, press } = s;
    try {
      await s.list();
      await approveAfterRefine(s, 'lantern-paths', 'L-T10b', 'Lantern drift: lower paths');
      await press(s.row('lantern-glow').locator('[data-verdict=drop]')); await press(p.locator('[data-drop-yes]:enabled'));
      await until('its page gone', () => !fs.existsSync(path.join(previews, 'lantern-glow'))); await s.row('lantern-glow').waitFor({ state: 'detached' });
      const n = turns('Q10').length;
      await s.send(LIVE ? 'The study settled the path: long and low. Write it up so we can build it, short please.' : 'Write it up so we can build it.');
      const one = await answered('Q10', n + 1);
      assert.ok(one.guide, `a guide in: ${one.text}`); if (LIVE) console.log('     --- its answer\n' + one.text + '\n     ---');
      await p.locator(`[data-message] [data-build-guide="${one.on}"] [data-guide-queue]`).waitFor();
      await s.list(); await press(s.guide().locator('[data-guide-refine]')); await s.guide().locator('[data-refine] textarea').fill('Three lanterns, not more, and each one rises before it drifts.'); await press(s.guide().locator('[data-refine-send]'));
      const two = await answered('Q10', n + 2);
      assert.ok(two.guide, `a guide in: ${two.text}`); if (LIVE) console.log('     --- changed\n' + two.text + '\n     ---');
      assert.match(two.text, /three/i); assert.match(two.text, /rise/i);
      await p.locator(`[data-message] [data-build-guide="${two.on}"] [data-guide-queue]`).waitFor();
      assert.match(await p.locator(`[data-message] [data-build-guide="${one.on}"]`).innerText(), /Replaced by a newer guide/);
      assert.equal(bells('guide').length, 0, 'nothing is queued but by the press');
      await queueOnce(s, 'Q10', two.on);
      if (LIVE) { // the agent knows it was queued, and by whom
        await s.send('In one sentence: is that guide queued, and who queued it?'); const last = await answered('Q10', n + 3); console.log('     asked after ·', last.text.split('\n')[0]); assert.match(last.text, /queued/i); assert.ok(!last.guide); assert.equal(bells('guide').length, 1);
      }
    } finally { if (failed.length || process.env.SEE) await p.screenshot({ path: `${out}/last.png` }).catch(() => {}); await s.close(); }
  });
}

/** Opens For you with the item titled `title` in front, then the item itself. */
async function inForYou(s, title) {
  const front = s.p.locator('.fy-deck-card[data-depth="0"]');
  await s.press(s.p.locator('.fy-bar')); await pause(700);
  for (let i = 0; i < 9 && !(await front.innerText()).includes(title); i++) { await s.p.keyboard.press('ArrowDown'); await pause(400); }
  await s.press(front.getByText(title).first()); await pause(900);
  await s.p.locator('[role=dialog]:not(.fy-floating, [data-fab-content])').first().waitFor();
}
// a reader's hand first: the chat holds its newest words in view until then
const see = async (s, l) => { await l.waitFor(); await l.evaluate(e => e.dispatchEvent(new WheelEvent('wheel', { bubbles: true }))); await pause(150); await l.evaluate(e => e.scrollIntoView({ block: 'center' })); await pause(300); };
const SCENES = {
  list: async s => { await s.list(); await pause(300); },
  study: async s => { await see(s, s.p.locator(BEFORE ? '[data-prototype-card]' : '.chat-transcript [data-prototype-card]').first()); },
  foryou: async s => { await inForYou(s, 'Tide: two speeds'); },
  guide: async s => { await see(s, BEFORE ? s.p.locator('[data-message-id="Q21-answer"]') : s.p.locator('[data-message] [data-build-guide=Q21]')); },
  progress: async s => { await s.list(); if (!BEFORE) await s.guide().locator('[data-guide-cards]').waitFor(); await pause(300); },
  said: async s => { if (!BEFORE) await until('the four', async () => (await s.p.locator('[data-said]').count()) === 4); await see(s, s.p.locator(BEFORE ? '[data-message=event]' : '[data-said=decide]').last()); },
};
const OF = { list: 'Q20', study: 'Q20', guide: 'Q20', progress: 'Q30', said: 'Q40' };

try {
  if (!BEFORE && !has('--no-check')) await allTheWay();
  if (!BEFORE && !LIVE && !has('--no-check')) {
    await step('an idea that is only a study: its first message starts its chat, and then the same', async () => {
      const s = await open(390, 'light', 'study:kite-sails');
      try {
        await s.send('One more thing: could there be one kite per pier?');
        const root = await until('its chat', () => read('questions.json').find(q => /one kite per pier/.test(q.text))); await answered(root.id, 1);
        await s.p.locator(`[data-pane=chat][data-idea="${root.id}"]`).waitFor(); await s.list();
        await approveAfterRefine(s, 'kite-sails', 'L-T50b', 'Kite sails: lower');
        await s.send('Write it up so we can build it.'); const g = await answered(root.id, 2); assert.ok(g.guide); await s.list(); await s.guide().locator('[data-guide-queue]').waitFor();
        await queueOnce(s, root.id, g.on); assert.ok(await s.wide() <= 0, 'no sideways scroll');
      } finally { await s.close(); }
    });
    for (const height of [900, 620]) await step(`the open list takes half the chat at most and scrolls inside, over a look that waits, at 1440 by ${height}`, async () => {
      const s = await open(1440, 'light', 'Q20'), { p } = s;
      try {
        await p.setViewportSize({ width: 1440, height }); await s.list(); await pause(300);
        const at = await p.evaluate(() => { const r = q => { const e = document.querySelector(q), b = e.getBoundingClientRect(); return { top: b.top, bottom: b.bottom, height: b.height, more: e.scrollHeight - e.clientHeight }; }; return { pane: r('.chat-pane'), list: r('[data-answer-list]'), ul: r('[data-answer-list] ul'), thread: r('[data-chat-scroll]'), body: r('.chat-body'), needs: r('.chat-needs') }; });
        assert.ok(at.list.height <= at.pane.height / 2 + 1, `the list ${at.list.height} of ${at.pane.height}`); assert.ok(at.ul.bottom <= at.list.bottom + 1 && at.ul.more > 0, 'it scrolls inside');
        assert.ok(at.thread.top >= at.list.bottom - 1 && at.thread.bottom <= at.body.bottom + 1 && at.thread.bottom <= at.needs.top + 1, `the thread's lines stay in it: ${JSON.stringify(at)}`); assert.ok(at.needs.bottom <= at.pane.bottom + 1, 'the foot is in the pane');
        console.log('     list', Math.round(at.list.height), 'of', Math.round(at.pane.height), '· the thread', Math.round(at.thread.height));
      } finally { await s.close(); }
    });
    await step("the phone's arrow is never on an answer's button, wherever the thread is", async () => {
      const s = await open(390, 'light', 'Q20'), { p } = s; let shown = 0, gone = 0;
      try {
        const end = await p.evaluate(() => document.documentElement.scrollHeight - innerHeight);
        for (let y = end; y >= 0; y -= 24) {
          const r = await p.evaluate(async y => { dispatchEvent(new WheelEvent('wheel')); scrollTo(0, y); await new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(ok)));
            const j = document.querySelector('[data-chat-jumps]'); if (!j) return null; const a = j.getBoundingClientRect(), on = [...document.querySelectorAll('.study-acts :is(button, a)')].filter(e => { const b = e.getBoundingClientRect(); return b.width && b.left < a.right && b.right > a.left && b.top < a.bottom && b.bottom > a.top; }).map(e => e.innerText);
            return { seen: j.checkVisibility({ visibilityProperty: true }), on }; }, y);
          if (!r) continue; assert.ok(!(r.seen && r.on.length), `on ${r.on} at ${y}`); if (r.seen) shown++; else gone++;
        }
        assert.ok(shown && gone, `shown ${shown}, gone ${gone}`); console.log('     shown at', shown, 'places, gone over a button at', gone);
      } finally { await s.close(); }
    });
    await step("a queued guide's cards keep their places as they go", async () => {
      const s = await open(1440, 'light', 'Q30');
      try {
        await s.list(); const cards = async () => (await s.guide().locator('[data-guide-cards]').innerText()).match(/T\d+/g); assert.deepEqual(await cards(), ['T31', 'T32', 'T33']);
        const was = await s.guide().locator('[data-guide-cards]').innerText(); pmDoes('T32', true); await until('it is done', async () => (await s.guide().locator('[data-guide-cards]').innerText()) !== was); assert.deepEqual(await cards(), ['T31', 'T32', 'T33']);
        pmDoes('T33', false); await pause(1500); assert.deepEqual(await cards(), ['T31', 'T32', 'T33']); console.log('     ', [was, await s.guide().locator('[data-guide-cards]').innerText()].map(t => t.replace(/\n+/g, ' / ')).join(' → '));
      } finally { await s.close(); }
    });
    for (const width of [1440, 390]) await step(`what was said elsewhere is in time order, each opening its own place, at ${width}`, async () => {
      const s = await open(width, 'dark', 'Q40'), { p, press } = s, rows = p.locator('[data-said]'), dialog = p.locator('[role=dialog]:not(.fy-floating, [data-fab-content])');
      await until('the four', async () => (await rows.count()) === 4);
      assert.deepEqual(await rows.evaluateAll(r => r.map(e => `${e.dataset.said} ${e.dataset.saidId}`)), ['card T41', 'decide D-moths', 'study moth-count', 'look L-T41']);
      const shut = async () => { await press(dialog.first().locator('button[aria-label="Close"]').first()); await until('shut', async () => !(await dialog.count())); };
      await press(p.locator('[data-said=card] [data-said-open]')); await until('the card', async () => /Moths gather round a lit lamp/.test(await dialog.first().innerText())); await shut();
      await press(p.locator('[data-said=decide] [data-said-open]')); assert.match(await p.locator('[data-said-dialog="D-moths"]').innerText(), /see their wings[\s\S]*On the glass/); await shut();
      await press(p.locator('[data-said=look] [data-said-open]')); assert.match(await p.locator('[data-said-dialog="L-T41"]').innerText(), /Fewer of them/); await shut();
      const [page] = await Promise.all([p.context().waitForEvent('page'), press(p.locator('[data-said=study] [data-said-open]'))]); assert.match(page.url(), /moth-count/);
      assert.ok(await s.wide() <= 0, 'no sideways scroll'); await s.close();
    });
  }
  if (out && !LIVE) {
    const left = PAIRS.filter(x => !only || only.includes(x));
    await Promise.all(Array.from({ length: 4 }, async () => { for (let x; (x = left.shift());) await step(`picture ${x}`, async () => {
      const [f, w, m] = x.split('-'), s = await open(+w, m, OF[f] ?? '');
      try { await SCENES[f](s); assert.ok(await s.wide() <= 0, 'no sideways scroll'); } finally { await s.p.screenshot({ path: `${out}/${x}-${BEFORE ? 'before' : 'after'}.png` }); await s.close(); }
    }); }));
    if (!BEFORE && !has('--no-clip')) await step('clip: a guide asked for, then Queue', async () => {
      const s = await open(1440, 'light', 'Q60', { motion: true }), { p } = s, at = path.join(dir, 'clip'), frames = []; fs.mkdirSync(at);
      const cdp = await p.context().newCDPSession(p);
      cdp.on('Page.screencastFrame', f => { const png = `${at}/${String(frames.length).padStart(4, '0')}.png`; fs.writeFileSync(png, Buffer.from(f.data, 'base64')); frames.push([png, f.metadata.timestamp]); void cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }); });
      await cdp.send('Page.startScreencast', { format: 'png' }); await pause(1200);
      await s.send('Write it up so we can build it.', true); const g = await answered('Q60', 2); const mine = p.locator(`[data-message] [data-build-guide="${g.on}"]`);
      await mine.waitFor(); await pause(3000); await mine.locator('[data-guide-queue]').hover(); await pause(700); await s.press(mine.locator('[data-guide-queue]')); await pause(1800);
      const one = pmAdds('Q60', 'Snow settles on the roofs'); pmAdds('Q60', 'It melts after a minute'); await pause(2200); pmDoes(one, false); await pause(1800); pmDoes(one, true); await pause(2500);
      await cdp.send('Page.stopScreencast'); const end = Date.now() / 1000;
      fs.writeFileSync(`${at}/list`, frames.map(([f, t], n) => `file '${f}'\nduration ${Math.max(0.02, (frames[n + 1]?.[1] ?? end) - t).toFixed(3)}`).join('\n') + `\nfile '${frames.at(-1)[0]}'\n`);
      const r = spawnSync('ffmpeg', ['-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', `${at}/list`, '-vf', 'fps=30,scale=trunc(iw/2)*2:trunc(ih/2)*2', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', `${out}/guide-1440.mp4`], { encoding: 'utf8' });
      assert.equal(r.status, 0, r.stderr ?? String(r.error)); await s.close();
    });
  }
  if (failed.length) { process.exitCode = 1; for (const f of fs.readdirSync(dir, { recursive: true }).filter(f => /asker[^/]*\.log$/.test(f))) console.error(fs.readFileSync(path.join(dir, f), 'utf8').slice(-1500)); } else console.log('live ok');
} finally { await b.close(); srv.kill(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); }
