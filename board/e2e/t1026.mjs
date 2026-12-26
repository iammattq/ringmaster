// T1026: Ideas with everything made from an idea on that idea. Run from board/ on the PC (t1026-pc.sh). A made-up board:
// one chat made a study, the study a task, the task a second study; beside it another chat, a saved note and a study with
// nothing above it. The rows are worked out by core/board/ideas.mjs itself (T1026_CORE: the base's), never written by hand.
// Before, the second study is a row of its own; after, it is on the chat, and the study with nothing above it keeps its row.
//   ideas-{1440,390}-light-{before,after}.png
// `--rows`: no browser, just the rows and each card's idea.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';

const before = process.argv.includes('--before'), side = before ? 'before' : 'after';
const { ideasOf } = await import(path.resolve(process.env.T1026_CORE ?? '../core', 'board/ideas.mjs'));
const ID = 'Q940', SECOND = 'study:t943-mirror-sounds', ALONE = 'study:t950-tile-colours';

const state = JSON.parse(fs.readFileSync('e2e/fixture/ideas-chat.json', 'utf8'));
state.project.name = state.projects[0].name = 'sample-app';
const at = h => new Date(Date.parse(state.recordedAt) - h * 3_600_000).toISOString();
const page = (card, name, title, h, note) => ({ name, title, card, note, at: at(h), path: `/p/${name}/index.html`, url: `http://localhost:4790/${name}/` });
state.questions = [
  { id: ID, at: at(90), read: at(1), brainstorm: true, text: 'Should a mirror tile turn with a tap?', tasks: ['T941'],
    answer: { at: at(89), text: 'A tap turning it a quarter is the quickest to learn. A study can show it beside a drag.' }, thread: [] },
  { id: 'Q960', at: at(30), read: at(1), brainstorm: true, text: 'Could a level start with the light already on?', tasks: ['T961'],
    answer: { at: at(29), text: 'It could, for the first three levels: it shows the goal before the first move.' }, thread: [] },
];
state.studies = [
  page('T941', 't941-mirror-turns', 'Turning a mirror: a tap beside a drag', 80, 'A tap is quicker to learn'),
  page('T943', 't943-mirror-sounds', 'The sound of a mirror turning', 50, 'Three short clicks to choose from'),
  page('T950', 't950-tile-colours', 'Tile colours in low light', 60, 'Two of the five are hard to tell apart'),
];
state.taken = [
  { id: 'T941', text: 'Study: turning a mirror', at: at(88), question: ID },
  { id: 'T942', text: 'A tap turns a mirror a quarter', at: at(70), from: 'T941' },
  { id: 'T943', text: 'Study: the sound of a turn', at: at(60), from: 'T942' },
  { id: 'T950', text: 'Study: tile colours in low light', at: at(65) },
  { id: 'T961', text: 'The first three levels start lit', at: at(28), question: 'Q960' },
];
state.todo = [{ id: 'T955', text: 'A hint after two minutes without a move', at: at(100) }];
state.next = [];
state.queue = { ...state.queue, look: [], decide: [] };
state.progress = { ...state.progress, stages: { T942: { stage: 'building', who: 'eng2' }, T961: { stage: 'building', who: 'eng1' } } };
const made = ideasOf({ ...state, questionsFrom: '2026-01-01T00:00:00.000Z', marks: {}, summaries: {} }, Date.parse(state.recordedAt));
Object.assign(state, { ideas: made.ideas, cardIdea: made.cardIdea, itemIdea: made.itemIdea, inReview: made.inReview });
console.log(`${side} rows: ${made.ideas.map(i => `${i.id} ${i.state}${i.badge ? ` (${i.badge})` : ''}`).join(', ')}\n${side} cards: ${JSON.stringify(made.cardIdea)}`);
const has = id => made.ideas.some(i => i.id === id);
assert.deepEqual([has(ID), has(SECOND), has(ALONE)], [true, before, true]);
if (process.argv.includes('--rows')) process.exit();

const out = process.env.HEAVY_OUT;
if (!out) throw new Error('HEAVY_OUT: where the pictures go (ringmaster heavy --kind capture sets it)');
const { chromium } = await import('playwright-core');
const tmp = fs.mkdtempSync((process.env.TMPDIR ?? '/tmp') + '/t1026-'), file = `${tmp}/state.json`;
fs.writeFileSync(file, JSON.stringify(state));
const server = spawn(process.execPath, ['e2e/fixture-server.mjs'], { env: { ...process.env, FIXTURE_STATE: file, FIXTURE_NOW: state.recordedAt, FIXTURE_PULSE_MS: '0' }, stdio: ['ignore', 'pipe', 'inherit'] });
const browser = await chromium.launch({ executablePath: [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p)) });
try {
  const url = String((await once(server.stdout, 'data'))[0]).match(/http:\S+/)[0];
  for (const [width, height] of [[1440, 900], [390, 844]]) {
    const phone = width < 500;
    const p = await (await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, colorScheme: 'light', reducedMotion: 'reduce', isMobile: phone, hasTouch: phone })).newPage();
    p.setDefaultTimeout(8000);
    await p.clock.install({ time: new Date(state.recordedAt) });
    await p.goto(`${url}/?mode=light&tab=idea&idea=${ID}`, { waitUntil: 'networkidle' });
    await p.waitForSelector('#rm-startup', { state: 'detached' });
    await p.waitForTimeout(800);
    if (phone) { await p.locator('[data-pills] button').first().tap(); await p.waitForTimeout(800); }
    const shown = await p.locator('[data-ideas] [data-id]').evaluateAll(l => l.map(e => e.getAttribute('data-id')));
    console.log(`${side} ${width}: ${shown.join(', ')}`);
    assert.deepEqual([shown.includes(ID), shown.includes(SECOND), shown.includes(ALONE)], [true, before, true]);
    await p.screenshot({ path: `${out}/ideas-${width}-light-${side}.png`, animations: 'disabled', caret: 'hide' });
  }
} finally { await browser.close(); server.kill(); fs.rmSync(tmp, { recursive: true, force: true }); }
