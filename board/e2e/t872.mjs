// T872: the prototype's card and side threads. Run from board/ on the PC (t872-pc.sh, which builds the base's board and this
// one). `--before` (FIXTURE_DIST: the base's build) takes the before frames alone. <frame>-<width>-<mode>-{before,after}.png,
// each at 1440 and 402, light and dark:
//   card    a study's chat: its bar of buttons before, the prototype's card with its four verdicts after
//   side    a side thread open on a line of the chat (before: the chat alone)
//   look    a prototype's look pressed in For you: its dialog before, the idea at the card after
//   nolook  an open study with no look up: its card, with Drop alone (after, light only); nolook-why: Drop's reason box open (1440)
// `--shots card,look-402`: only frames whose name starts with one. What needs a hand or a server is t872-live.mjs's.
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

const STUDY = 'study:wire-colours', url0 = '/api/study?name=ideas-chat--wire-colours';
const idea = id => state.ideas.find(i => i.id === id), talk = id => state.questions.find(q => q.id === id);
const look = (id, title, link) => ({ id, title, what: 'Three on one map, side by side. Open it and say which way to go.', link, links: [{ name: 'The prototype', url: link }], study: true, asked: ago(30) });
const SOUND = 'Three ways a wire could hum', soundUrl = '/api/study?name=ideas-chat--wire-hum';
idea(STUDY).prototype = { study: 'wire-colours', title: 'Wire colours: three palettes', url: url0, look: 'L-colours' };
idea('Q930').prototype = { study: 'wire-hum', title: SOUND, url: soundUrl, look: 'L-hum' };
Object.assign(talk('Q930'), { at: ago(52), answer: { at: ago(50), text: 'It fits: a wire you can hear is a wire you needn’t look for. I made three to compare, one with a pitch for each length, one with a pitch for each colour, and one single soft hum.' } });
state.queue = { ...state.queue, look: [look('L-hum', SOUND, soundUrl)] };
const first = talk('Q925').answer.text.split('\n').find(l => l.trim()).replace(/[*_`#]/g, '').trim();
talk('Q925').sides = [{ id: 'Q1301', at: ago(20), on: 'Q925', by: 'answer', line: first, turns: [
  { id: 'Q1302', at: ago(20), text: 'Does that hold for bridges too?', answer: { at: ago(19), text: 'Mostly. A bridge crosses other wires, so it fades one step later than the wire under it, or the crossing reads as a gap.' } },
  { id: 'Q1303', at: ago(12), text: 'And on a short bridge?', answer: { at: ago(11), text: 'Then both fade together. Under three tiles nobody sees the difference.' } }] }];

const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const browser = await chromium.launch({ executablePath });
const tmp = fs.mkdtempSync('/tmp/t872-'), servers = [];
async function serve(name, state) {
  const file = `${tmp}/${name}.json`;
  fs.writeFileSync(file, JSON.stringify(state));
  const server = spawn(process.execPath, ['e2e/fixture-server.mjs'], { env: { ...process.env, FIXTURE_STATE: file, FIXTURE_NOW: state.recordedAt, FIXTURE_PULSE_MS: '0' }, stdio: ['ignore', 'pipe', 'inherit'] });
  servers.push(server);
  return String((await once(server.stdout, 'data'))[0]).match(/http:\S+/)[0];
}
// `nolook` has a board of its own: the same study before its look is up
const [url, bare] = await Promise.all([serve('state', state), serve('nolook', { ...state, ideas: state.ideas.map(i => (i.id === STUDY ? { ...i, prototype: undefined } : i)) })]);

const oneRow = async p => { const ys = await p.locator('[data-verdict]').evaluateAll(els => els.map(e => Math.round(e.getBoundingClientRect().top))); assert.equal(ys.length, 4, 'four verdicts'); assert.equal(new Set(ys).size, 1, `in one row (${ys})`); };
const FRAMES = {
  nolook: [STUDY, 'idea', async s => { assert.deepEqual(await s.p.locator('[data-prototype-card] button').allInnerTexts(), ['Drop']); }],
  'nolook-why': [STUDY, 'idea', async s => { await s.press(s.p.locator('[data-study-drop]')); await s.p.locator('[data-study-drop-why]').waitFor(); }],
  card: [STUDY, 'idea', async s => { if (!before) await oneRow(s.p); }],
  side: ['Q925', 'idea', async s => { if (before) return;
    await s.press(s.p.locator('[data-side-open="Q1301"]')); await s.p.locator('[data-side-thread="Q1301"]').waitFor(); }],
  look: ['Q925', 'project', async s => {
    await s.press(s.p.locator('.fy-bar')); await s.press(s.p.locator('[data-depth="0"] [data-stack-card="L-hum"]'));
    if (before) return void await s.p.getByRole('dialog').filter({ hasText: SOUND }).last().waitFor();
    await s.p.locator('[data-pane="chat"][data-idea="Q930"] [data-prototype-card]').waitFor(); await pause(600); await oneRow(s.p);
    const box = await s.p.locator('[data-prototype-card]').boundingBox(); assert.ok(box.y >= 0 && box.y + box.height <= (s.phone ? 874 : 900), `the card is in sight (${Math.round(box.y)}, ${Math.round(box.height)} tall)`); }],
};
const SHOTS = Object.keys(FRAMES).flatMap(f => [1440, 402].flatMap(w => ['light', 'dark'].map(m => [f, w, m]))).filter(([f, w, m]) => !f.startsWith('nolook') || (!before && m === 'light' && (f === 'nolook' || w === 1440)));

async function shot([frame, width, mode]) {
  const name = `${frame}-${width}-${mode}`, [id, tab, then] = FRAMES[frame], phone = width < 500;
  if (only && !only.some(o => name.startsWith(o))) return;
  const ctx = await browser.newContext({ viewport: { width, height: phone ? 874 : 900 }, deviceScaleFactor: 2, colorScheme: mode, reducedMotion: 'reduce', isMobile: phone, hasTouch: phone });
  try {
    const p = await ctx.newPage();
    p.setDefaultTimeout(8000);
    p.on('pageerror', e => { console.error('page error', name, e.message); process.exitCode = 1; });
    await p.clock.setFixedTime(new Date(state.recordedAt));
    await p.goto(`${frame.startsWith('nolook') ? bare : url}/?mode=${mode}&tab=${tab}&idea=${encodeURIComponent(id)}`, { waitUntil: 'networkidle' });
    await p.evaluate(() => document.fonts.ready);
    await p.waitForSelector('#rm-startup', { state: 'detached' });
    if (tab === 'idea') await p.locator(`[data-pane="chat"][data-idea="${id}"]`).waitFor();
    await pause(900);
    await then({ p, phone, press: async l => { await (phone ? l.tap() : l.click()); await pause(700); } });
    if (!phone) await p.mouse.move(2, 2);
    await pause(400);
    const [wide, view] = await p.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
    if (!before) assert.ok(wide <= view, `${name}: nothing runs off the side (${wide} of ${view})`);
    await p.screenshot({ path: `${out}/${name}-${side}.png`, animations: 'disabled', caret: 'hide' });
  } catch (e) {
    await ctx.pages()[0]?.screenshot({ path: `${out}/failed-${name}-${side}.png` }).catch(() => {});
    throw e;
  } finally { await ctx.close(); }
}
try {
  const left = [...SHOTS];
  await Promise.all(Array.from({ length: 4 }, async () => { for (let x; (x = left.shift());) try { await shot(x); } catch (e) { process.exitCode = 1; console.error('FAILED', side, x, e.message.split('\n').slice(0, 6).join(' | ')); } }));
} finally { await browser.close(); servers.forEach(s => s.kill()); fs.rmSync(tmp, { recursive: true, force: true }); }
