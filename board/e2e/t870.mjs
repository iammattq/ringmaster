// T870: pick up where you left off, keep lines. Run from board/ on the PC (t870-pc.sh, which builds T868's board and this
// one). `--before` (FIXTURE_DIST: T868's build) takes the before frames alone. <frame>-<width>-<mode>-{before,after}.png:
//   fold    an idea come back to: its summary, the older messages folded, one newer (1440 and 402, light and dark)
//   kept    a kept line in its message (1440 and 402, light and dark)
//   about   This idea: the topics with their kept lines (1440 dark, 402 light)
//   cards   the ideas' names and lines (1440 light, 402 dark)
// `--shots fold,kept-402`: only frames whose name starts with one. What needs a hand or a server is t870-live.mjs's.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import { chromium } from 'playwright-core';

const out = process.env.HEAVY_OUT ?? '/tmp', before = process.argv.includes('--before'), side = before ? 'before' : 'after';
const at = process.argv.indexOf('--shots'), only = at < 0 ? null : process.argv[at + 1].split(',');
const state = JSON.parse(fs.readFileSync('e2e/fixture/ideas-chat.json', 'utf8'));
const ago = min => new Date(Date.parse(state.recordedAt) - min * 60000).toISOString();
const pause = ms => new Promise(r => setTimeout(r, ms));

const talk = (id, n) => ({ id, at: ago(1500), brainstorm: true, text: 'Should each wire hum at its own pitch?\n\nI keep losing track of which wires are lit when the map gets busy.',
  answer: { at: ago(1498), text: 'It could, and pitch is the easiest thing to hear on a busy map.\n\n- **Short wires** high, **long ones** low\n- A wire that goes dark stops at once\n- Six pitches at most, or it turns to noise' },
  thread: [
    { id: `Q${n + 1}`, at: ago(1470), followUp: id, brainstorm: true, text: 'Six sounds right. What would we try first?', answer: { at: ago(1469), text: 'Three pitches on one map, so you can hear whether length reads at all before the other three are tuned.' } },
    { id: `Q${n + 2}`, at: ago(20), followUp: id, brainstorm: true, text: 'I tried it with the music on. The low one gets lost.', answer: { at: ago(19), text: 'Then lift the low pitch by a third, and duck the music a little while a long wire is lit. Both are small, and either can be heard on the same map.' } }] });
const idea = (id, rest) => ({ id, from: 'brainstorm', state: 'active', title: 'Should each wire hum at its own pitch?', at: ago(19), badge: 'Talking', cards: [], messages: 6, track: { Talk: [{ text: 'This chat', line: '6 messages' }] }, events: [], ...rest });
const keep = (id, on, by, text, note) => ({ id, at: ago(10), on, by, text, ...(note ? { note } : {}) });
const FIRST = 'Three pitches on one map, so you can hear whether length reads at all', NOTE = 'the test to build';
state.questions.push(talk('Q941', 1200), talk('Q942', 1210));
state.ideas.unshift(
  // come back to: a summary of its first two turns, a third since
  idea('Q942', { name: 'Wires that hum', stand: 'Three pitches to try, the low one too quiet under the music',
    kept: [keep('K2', 'Q942', 'answer', 'Six pitches at most, or it turns to noise'), keep('K3', 'Q1211', 'answer', FIRST, NOTE)],
    summary: { at: ago(1430), upTo: ago(1469), text: 'You want to hear which wires are lit when the map is too busy to see it. Each wire hums at a pitch set by its length, short ones high and long ones low, and stops the moment it goes dark.\n\nThe first build is three pitches on one map, to find out whether length reads by ear.',
      decisions: [{ on: 'Q1211', quote: 'Six sounds right', what: 'Six pitches at most' }], topics: [{ on: 'Q942', title: 'A pitch for each length' }, { on: 'Q1211', title: 'What to try first' }, { on: 'Q1212', title: 'The low pitch under the music' }] } }),
  // no summary, so it opens whole on both boards, at its newest
  idea('Q941', { kept: [keep('K1', 'Q1201', 'answer', FIRST, NOTE)] }));
Object.assign(state.ideas.find(i => i.id === 'Q930'), { name: 'Quieter map sounds', stand: 'Waiting on which sounds stay' });

const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const browser = await chromium.launch({ executablePath });
const tmp = fs.mkdtempSync('/tmp/t870-'), file = `${tmp}/state.json`;
fs.writeFileSync(file, JSON.stringify(state));
const server = spawn(process.execPath, ['e2e/fixture-server.mjs'], { env: { ...process.env, FIXTURE_STATE: file, FIXTURE_NOW: state.recordedAt, FIXTURE_PULSE_MS: '0' }, stdio: ['ignore', 'pipe', 'inherit'] });
const url = String((await once(server.stdout, 'data'))[0]).match(/http:\S+/)[0];

const FRAMES = {
  fold: ['Q942', async s => { if (!before) assert.equal(await s.p.locator('[data-chat-fold]').count(), 1, 'folded'); }],
  kept: ['Q941', async s => { if (!before) assert.equal(await s.p.evaluate(() => CSS.highlights.get('rm-kept')?.size), 1, 'one tint'); }],
  about: ['Q942', async s => { await s.press(s.p.locator('[data-this-idea]')); await s.p.locator('[data-side-panel]').waitFor();
    if (!before && !s.phone) assert.equal(await s.p.locator('[data-outline] [aria-current]').count(), 1, 'the topic in sight is marked'); }],
  cards: ['Q942', async s => { if (s.phone) await s.press(s.p.locator('[data-pills] button').first()); }],
};
const SHOTS = [...['fold', 'kept'].flatMap(f => [1440, 402].flatMap(w => ['light', 'dark'].map(m => [f, w, m]))),
  ['about', 1440, 'dark'], ['about', 402, 'light'], ['cards', 1440, 'light'], ['cards', 402, 'dark']];

async function shot([frame, width, mode]) {
  const name = `${frame}-${width}-${mode}`, [id, then] = FRAMES[frame], phone = width < 500;
  if (only && !only.some(o => name.startsWith(o))) return;
  const ctx = await browser.newContext({ viewport: { width, height: phone ? 874 : 900 }, deviceScaleFactor: 2, colorScheme: mode, reducedMotion: 'reduce', isMobile: phone, hasTouch: phone });
  try {
    const p = await ctx.newPage();
    p.setDefaultTimeout(8000);
    p.on('pageerror', e => { console.error('page error', name, e.message); process.exitCode = 1; });
    await p.clock.setFixedTime(new Date(state.recordedAt));
    await p.goto(`${url}/?mode=${mode}&tab=idea&idea=${id}`, { waitUntil: 'networkidle' });
    await p.evaluate(() => document.fonts.ready);
    await p.waitForSelector('#rm-startup', { state: 'detached' });
    await p.locator(`[data-pane="chat"][data-idea="${id}"]`).waitFor(); await pause(900);
    await then({ p, phone, press: async l => { await (phone ? l.tap() : l.click()); await pause(700); } });
    if (!phone) await p.mouse.move(2, 2);
    await pause(400);
    const [wide, view] = await p.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
    if (!before) assert.ok(wide <= view, `${name}: nothing runs off the side (${wide} of ${view})`);
    await p.screenshot({ path: `${out}/${name}-${side}.png`, animations: 'disabled', caret: 'hide' });
  } finally { await ctx.close(); }
}
try {
  const left = [...SHOTS];
  await Promise.all(Array.from({ length: 4 }, async () => { for (let x; (x = left.shift());) try { await shot(x); } catch (e) { process.exitCode = 1; console.error('FAILED', side, x, e.message.split('\n').slice(0, 6).join(' | ')); } }));
} finally { await browser.close(); server.kill(); fs.rmSync(tmp, { recursive: true, force: true }); }
