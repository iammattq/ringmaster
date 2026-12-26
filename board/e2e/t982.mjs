// T982: an idea whose badge says a look or decide needs the designer shows that item when it is opened. Run from board/
// on the PC (t982-pc.sh). One idea, with a chat that went on after the item was asked, and in turn waiting on it: a study
// look (its page listed), a study look whose page the board doesn't list, a look at built work, and a decide. The idea is worked
// out by core/board/ideas.mjs itself (T982_CORE: the base's), never written by hand. Opened from the Ideas list:
//   first   its first open            again   the phone: back to the list from an older message, and opened once more
//   folded  its chat folded to a summary made after the item was asked
// For each, what there is to press for the item, and whether it is in view with no scroll. Fails (but with `--before`) unless
// something is, and unless pressing it brings the item's answer buttons. Pictures: <item>-<open>-<width>-<mode>-{before,after}.png.
// `--site=<dir>`: no pictures, the boards to press on a phone: the study look's in <dir>, the look's and the decide's in
// <dir>/look and <dir>/decide, each the demo build (dist-demo) with its state. T982_PAGE: the page the study look links to.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';

const out = process.env.HEAVY_OUT;
if (!out) throw new Error('HEAVY_OUT: where the pictures go (ringmaster heavy --kind capture sets it)');
const before = process.argv.includes('--before'), side = before ? 'before' : 'after';
const pictures = process.argv.find(a => a.startsWith('--shots='))?.slice(8).split(',') ?? [];
const { ideasOf } = await import(path.resolve(process.env.T982_CORE ?? '../core', 'board/ideas.mjs'));
const ID = 'Q925', PAGE = process.env.T982_PAGE ?? 'http://localhost:4790/add-computer/', STUDY = PAGE.split('/').at(-2);

function sample(kind, folded) {
  const state = JSON.parse(fs.readFileSync('e2e/fixture/ideas-chat.json', 'utf8'));
  state.project.name = state.projects[0].name = 'sample-app';
  const at = m => new Date(Date.parse(state.recordedAt) - m * 60_000).toISOString();
  const q = state.questions.find(x => x.id === ID);
  for (const k of ['reviews', 'jobs', 'conclusion']) delete q[k];
  const options = l => `\n\nOptions:\n${l.map((o, i) => `${'abcd'[i]}. ${o}`).join('\n')}`;
  Object.assign(q, { at: at(200), text: 'How can we add other computers to our network?', read: at(1) });
  q.answer = { at: at(199), text: `The reason to build this is other people's setups, which makes easy adding matter more than clever job sharing.${options(['Study: Plan how a list of machines would work', 'It is for me: more power for my own projects', 'It is for everyone'])}` };
  q.thread = [
    { id: 'Q1200', at: at(180), followUp: ID, brainstorm: true, text: 'Make it super easy. Can it scan the network and let me pick?', tasks: ['T931'],
      answer: { at: at(179), text: 'It can. Finding a computer is quick; approving it is the part that has to be right.' } },
    { id: 'Q1201', at: at(40), followUp: ID, brainstorm: true, text: 'This is excellent. Can we do a security review of this plan, so the steps never make people open their computers up?', tasks: ['T932'],
      answer: { at: at(39), name: 'Add computer flow', stand: 'The plan needs a security review before it is built', text: `Yes, and it should come before any of it is built.\n\nThe plan's riskiest part is the pasted line: it turns on remote login. That should answer on the private network alone, with this host's key and no password.\n\nTwo parts of the plan can go. The network scan names what it finds only some of the time, and a typed address invites people to open a port.${options(['Study: Do a security review of the plan and publish a corrected one: try to break the pasted line, remote login, joining, approval and removal, and say what goes wrong and the fix for each', 'Task: Update the plan and its screens to require the private network, and drop the scan and the typed address', 'Explain how access rules would keep a new computer from reaching my other devices'])}` } },
  ];
  state.taken = [{ id: 'T931', text: 'Study: an Add computer flow', at: at(170), question: 'Q1200' }, { id: 'T932', text: 'Study: a security review of the Add computer plan', at: at(38), question: 'Q1201' }];
  state.progress.stages = { ...state.progress.stages, T931: { stage: 'review', who: 'eng2' }, T932: { stage: 'building', who: 'eng1' } };
  state.studies = [...(kind === 'unlisted' ? [] : [{ name: STUDY, title: 'Add a computer (T931)', card: 'T931', at: at(62), path: `/p/${STUDY}/index.html`, url: PAGE }]), ...state.studies];
  const study = { id: 'L-T931', study: true, title: 'Add a computer: find it from the board, or start on it', what: 'Starting on the new computer is easier: one short line there, then approve it on the board.', link: PAGE, asked: at(60) };
  if (kind === 'study' || kind === 'unlisted') state.queue.look = [study];
  if (kind === 'look') state.queue.look = [{ id: 'L-T931', title: 'The Computers page, first pass', what: 'The page as built: each computer with its jobs.', branch: 'feature/t931-computers', verifiedAt: at(60), screenshot: 'screenshot.jpg', target: 'target.jpg' }];
  if (kind === 'decide') state.queue.decide = [{ id: 'D-T931', title: 'Drop the network scan?', q: 'The scan names what it finds only some of the time. Drop it, or keep it as a second way?', rec: 'Drop it', options: ['Drop it', 'Keep it'], asked: at(60) }];
  const made = ideasOf({ ...state, questionsFrom: '2026-01-01T00:00:00.000Z', marks: {}, summaries: folded ? { [ID]: { at: at(5), upTo: at(39), summary: 'Adding a computer to the network, easily and safely.', decisions: [], topics: [] } } : {} }, Date.parse(state.recordedAt));
  const idea = made.ideas.find(i => i.id === ID);
  assert.equal(idea.badge, kind === 'decide' ? 'Needs you: a decide' : 'Needs you: a look');
  state.ideas = state.ideas.map(i => (i.id === ID ? idea : i));
  Object.assign(state, { cardIdea: made.cardIdea, itemIdea: made.itemIdea, inReview: made.inReview });
  return state;
}

const site = process.argv.find(a => a.startsWith('--site='))?.slice(7);
if (site) {
  for (const [kind, dir] of [['study', site], ['look', `${site}/look`], ['decide', `${site}/decide`]]) {
    fs.cpSync('dist-demo', dir, { recursive: true });
    fs.mkdirSync(`${dir}/demo`, { recursive: true });
    fs.writeFileSync(`${dir}/demo/state.json`, JSON.stringify(sample(kind, false)));
    for (const f of ['screenshot.jpg', 'target.jpg']) fs.copyFileSync(`e2e/fixture/${f}`, `${dir}/${f}`);
  }
  process.exit();
}

const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const browser = await chromium.launch({ executablePath });
const tmp = fs.mkdtempSync((process.env.TMPDIR ?? '/tmp') + '/t982-'), bad = [], said = [];

/** What there is to press for the item in the opened idea: each, and whether it's in view with nothing over it. */
const seen = p => p.evaluate(() => [...document.querySelectorAll('[data-pane="chat"] :is([data-needs-you] :is(button, a), [data-prototype-card] :is([data-verdict], a), .chat-event[data-you] button), [data-chat-foot] [data-needs-you] :is(button, a)')]
  .filter((e, i, all) => all.indexOf(e) === i).map(e => {
    const r = e.getBoundingClientRect(), top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return { says: (e.getAttribute('aria-label') ?? e.innerText).trim().slice(0, 60), where: e.closest('[data-needs-you]') ? 'bar' : e.closest('[data-prototype-card]') ? 'card' : 'line', view: !!top && e.contains(top), y: Math.round(r.top) };
  }));

async function run(kind, how, width, mode) {
  const phone = width < 500, name = `${kind}-${how}-${width}-${mode}`;
  const state = sample(kind, how === 'folded'), file = `${tmp}/${name}.json`;
  fs.writeFileSync(file, JSON.stringify(state));
  const server = spawn(process.execPath, ['e2e/fixture-server.mjs'], { env: { ...process.env, FIXTURE_STATE: file, FIXTURE_NOW: state.recordedAt, FIXTURE_PULSE_MS: '0' }, stdio: ['ignore', 'pipe', 'inherit'] });
  const url = String((await once(server.stdout, 'data'))[0]).match(/http:\S+/)[0];
  const ctx = await browser.newContext({ viewport: { width, height: phone ? 844 : 900 }, deviceScaleFactor: phone ? 3 : 2, colorScheme: mode, reducedMotion: 'reduce', isMobile: phone, hasTouch: phone });
  try {
    const p = await ctx.newPage();
    p.setDefaultTimeout(8000);
    p.on('pageerror', e => bad.push(`${name}: page error ${e.message}`));
    // a clock that runs: a held one stops the prototype card part way as it slides to its place
    await p.clock.install({ time: new Date(state.recordedAt) });
    const press = l => (phone ? l.tap() : l.click());
    const list = async () => { if (phone) { await press(p.locator('[data-pills] button').first()); await p.waitForTimeout(700); } };
    const row = p.locator(`[data-ideas=active] [data-id="${ID}"]`).first();
    await p.goto(`${url}/?mode=${mode}&tab=idea&idea=Q930`, { waitUntil: 'networkidle' });
    await p.waitForSelector('#rm-startup', { state: 'detached' });
    await p.waitForTimeout(800);
    const open = async () => { await list(); await press(row); await p.locator(`[data-pane="chat"][data-idea="${ID}"], [data-pane="chat"] [data-chat-title]:text("Add computer flow")`).first().waitFor(); await p.waitForTimeout(1200); };
    await open();
    if (how === 'again') {
      // reading the older messages, then away and back
      await p.locator('[data-message-id]').nth(2).evaluate(e => e.scrollIntoView({ block: 'center' }));
      await p.waitForTimeout(400);
      await open();
    }
    const got = await seen(p);
    said.push(`${side} ${name}: ${got.length ? got.map(g => `${g.view ? 'IN VIEW' : `off screen (y ${g.y})`} ${g.where} "${g.says}"`).join('; ') : 'NOTHING for the item'}`);
    if (pictures.some(s => name.startsWith(s))) await p.screenshot({ path: `${out}/${name}-${side}.png`, animations: 'disabled', caret: 'hide' });
    if (!got.some(g => g.view)) bad.push(`${name}: nothing to press for the item in view`);
    if (before) return;
    // the bar brings the item's answer buttons: a prototype's on its card, any other's in its dialog
    await press(p.locator('[data-needs-you] button'));
    await p.waitForTimeout(900);
    const answers = p.locator(kind === 'study' ? '[data-prototype-card] [data-verdict]' : '[role="dialog"] button').filter({ hasText: kind === 'study' ? /./ : kind === 'decide' ? /Drop it|Keep it/ : /^(Good|Needs work)$/ });
    // Needs work is off until it has words, and an off button lets the point through: seen is what counts here
    const n = await answers.count(), clear = await answers.evaluateAll(l => l.filter(e => { e.style.pointerEvents = 'auto'; const r = e.getBoundingClientRect(), top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !!top && e.contains(top); }).length);
    const link = kind === 'unlisted' ? await p.locator(`[role="dialog"] a[href*="/${STUDY}/"]`).count() : 1;
    said.push(`${side} ${name}: pressed, ${clear} of ${n} answer buttons in view${link ? '' : ', NO link to the page'}`);
    if (!n || clear < n || !link) bad.push(`${name}: pressing the bar brings ${clear} of ${n} answer buttons in view${link ? '' : ', and no link to the page'}`);
  } finally { await ctx.close(); server.kill(); }
}

try {
  const runs = [];
  for (const kind of ['study', 'unlisted', 'look', 'decide']) for (const how of ['first', 'again', 'folded']) for (const width of [402, 1440]) for (const mode of ['dark', 'light']) {
    const shot = pictures.some(s => `${kind}-${how}-${width}-${mode}`.startsWith(s));
    if (!(how === 'again' && width > 500) && (mode === 'dark' || shot)) runs.push([kind, how, width, mode]);
  }
  for (let i = 0; i < runs.length; i += 4) await Promise.all(runs.slice(i, i + 4).map(r => run(...r).catch(e => bad.push(`${r.join('-')}: ${e.message.split('\n').slice(0, 4).join(' | ')}`))));
  console.log(said.sort().join('\n'));
  if (bad.length) console.log(`\n${side}: ${bad.length} wrong\n${bad.map(b => '  ' + b).join('\n')}`);
  if (!before) assert.deepEqual(bad, []);
} finally { await browser.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
