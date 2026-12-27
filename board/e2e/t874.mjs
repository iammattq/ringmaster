// T874: sending from the reader. Run from board/ on the PC (t874-pc.sh, which builds main's board and this one).
// `--before` (FIXTURE_DIST: main's build) takes the before frames alone. <frame>-<width>-{before,after}.png, light:
//   pick   words selected in a rule and its menu; on a phone, a rule tapped and its bar
//   box    the same rule, the box open with a half-written line
//   sent   what was sent, under its section (a phone's is under Contents)
//   card   a sent task's card in Build and Deploy: its rule, and the way back
//   link   the reader opened from a link at its rule
// `--shots box,sent-390`: only frames whose name starts with one. The round trip on the real server is t874-live.mjs's.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import { chromium } from 'playwright-core';
import { parseDoc, passageText } from '../../core/knowledge-docs.mjs';
import { details } from './flow-lib.mjs';

const out = process.env.HEAVY_OUT ?? '/tmp', before = process.argv.includes('--before'), side = before ? 'before' : 'after';
const at = process.argv.indexOf('--shots'), only = at < 0 ? null : process.argv[at + 1].split(',');
const state = JSON.parse(fs.readFileSync('e2e/fixture/ideas.json', 'utf8'));
const documents = fs.readdirSync('e2e/fixture/knowledge').sort().map(f => parseDoc(fs.readFileSync(`e2e/fixture/knowledge/${f}`, 'utf8'), f.slice(0, -3)));
const DOC = 'light-and-mirrors', doc = documents.find(d => d.slug === DOC), PICKED = 'fixed-mirrors', LINKED = 'lamps-block';
const ago = min => new Date(Date.parse(state.recordedAt) - min * 60000).toISOString(), pause = ms => new Promise(r => setTimeout(r, ms));
// what was sent, as the server keeps it (T873): the words, and the rule after them
const from = (rule, text) => { const p = { doc: DOC, rule, subject: doc.subject, words: doc.rules.find(r => r.name === rule).text, link: `/?project=ideas&tab=knowledge&doc=${DOC}&rule=${rule}` }; return { text: `${text}\n\n${passageText(p)}`, passage: { doc: DOC, rule } }; };
state.next = [...(state.next ?? []), { id: 'T9001', at: ago(30), ...from(PICKED, 'Draw the bolt bigger, it is easy to miss on a small screen') }];
state.questions = [...(state.questions ?? []),
  { id: 'Q9002', at: ago(25), ...from('no-stacking', 'What happens to the beam while a mirror is being dragged?'), answer: { at: ago(24), text: 'It is worked out as if the mirror had been lifted off the level.' } },
  { id: 'Q9003', at: ago(20), ...from(LINKED, 'Lamps you can walk past'), brainstorm: true, answer: { at: ago(19), text: 'What would walking past one change?' } }];
state.ideas = [{ id: 'Q9003', title: 'Lamps you can walk past', state: 'active', from: 'brainstorm', at: ago(19), badge: 'Talking', cards: [], messages: 2, track: {}, events: [] }, ...(state.ideas ?? [])];

const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const browser = await chromium.launch({ executablePath });
const tmp = fs.mkdtempSync('/tmp/t874-'), file = `${tmp}/state.json`;
fs.writeFileSync(file, JSON.stringify(state));
const server = spawn(process.execPath, ['e2e/fixture-server.mjs'], { env: { ...process.env, FIXTURE_STATE: file, FIXTURE_NOW: state.recordedAt, FIXTURE_PULSE_MS: '0' }, stdio: ['ignore', 'pipe', 'inherit'] });
const url = String((await once(server.stdout, 'data'))[0]).match(/http:\S+/)[0];

/** Words of a rule selected with the mouse, as a hand does it; on a phone, the rule tapped. */
async function pick({ p, phone }, rule) {
  const spot = () => p.evaluate(rule => {
    const li = document.querySelector(`[data-doc-rule="${rule}"]`), r = document.createRange();
    li.scrollIntoView({ block: 'center' });
    const n = document.createTreeWalker(li, NodeFilter.SHOW_TEXT).nextNode(), box = i => { r.setStart(n, i); r.setEnd(n, i + 1); return r.getBoundingClientRect(); };
    const a = box(0), z = box(Math.min(n.data.length, 34) - 1);
    return { x1: a.left + 1, y1: a.top + a.height / 2, x2: z.right - 1, y2: z.top + z.height / 2 };
  }, rule);
  await spot(); await pause(300);
  const s = await spot();
  if (phone) await p.touchscreen.tap(s.x1 + 30, s.y1);
  else { await p.mouse.move(s.x1, s.y1); await p.mouse.down(); await p.mouse.move(s.x2, s.y2, { steps: 6 }); await p.mouse.up(); }
  await pause(500);
}
const offer = ({ p, phone }, name) => (phone ? p.locator('.rm-doc-foot button', { hasText: new RegExp(`^${name}$`) }) : p.locator('[role=menuitem]', { hasText: new RegExp(`^${name}$`) }));
const read = async s => { await s.press(s.p.locator(`[data-doc-row="${DOC}"] [data-opens]`)); await s.p.locator('[data-doc-reader]').waitFor(); };
const FRAMES = {
  pick: ['&tab=knowledge', async s => { await read(s); await pick(s, PICKED); if (!before) await offer(s, 'Idea').waitFor(); }],
  box: ['&tab=knowledge', async s => { await read(s); await pick(s, PICKED); if (before) return; await s.press(offer(s, 'Task')); await s.p.locator('[data-rule-box] textarea').fill('Draw the bolt bigger'); }],
  sent: ['&tab=knowledge', async s => { await read(s); if (s.phone) await s.press(s.p.locator('[data-doc-tabs] [role=tab]', { hasText: 'Contents' })); if (!before) assert.equal(await s.p.locator('[data-sent]').count(), 3); }],
  card: ['&tab=project', async s => { await details(s.p, 0); await s.press(s.p.locator('.flow-panel [data-row]', { hasText: 'Draw the bolt bigger' }).first()); await s.p.getByRole('dialog').first().waitFor(); if (!before) await s.p.locator('[data-from-rule] a').waitFor(); }],
  link: [`&tab=knowledge&doc=${DOC}&rule=${LINKED}`, async s => { if (before) return; await s.p.locator('[data-doc-reader]').waitFor(); assert.equal(await s.p.evaluate(() => document.activeElement?.dataset.docRule), LINKED); assert.equal(await s.p.evaluate(() => CSS.highlights.get('rm-rule')?.size), 1); }],
};
async function shot([frame, width]) {
  const name = `${frame}-${width}`, [search, then] = FRAMES[frame], phone = width < 500;
  if (only && !only.some(o => name.startsWith(o))) return;
  const ctx = await browser.newContext({ viewport: { width, height: phone ? 844 : 900 }, deviceScaleFactor: 2, colorScheme: 'light', reducedMotion: 'reduce', isMobile: phone, hasTouch: phone });
  try {
    const p = await ctx.newPage();
    p.setDefaultTimeout(8000);
    p.on('pageerror', e => { console.error('page error', name, e.message); process.exitCode = 1; });
    await p.route('**/api/knowledge-docs*', r => r.fulfill({ json: { ok: true, documents } }));
    await p.clock.setFixedTime(new Date(state.recordedAt));
    await p.goto(`${url}/?mode=light${search}`, { waitUntil: 'load' });
    await p.evaluate(() => document.fonts.ready);
    await p.waitForSelector('#rm-startup', { state: 'detached' });
    await pause(900);
    await then({ p, phone, press: async l => { await (phone ? l.tap() : l.click()); await pause(700); } });
    await pause(400);
    const [wide, view] = await p.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
    if (!before) assert.ok(wide <= view, `${name}: nothing runs off the side (${wide} of ${view})`);
    await p.screenshot({ path: `${out}/${name}-${side}.png`, animations: 'disabled', caret: 'hide' });
  } finally { await ctx.close(); }
}
try {
  const left = Object.keys(FRAMES).flatMap(f => [[f, 1440], [f, 390]]);
  await Promise.all(Array.from({ length: 4 }, async () => { for (let x; (x = left.shift());) try { await shot(x); } catch (e) { process.exitCode = 1; console.error('FAILED', side, x.join('-'), e.message.split('\n').slice(0, 6).join(' | ')); } }));
} finally { await browser.close(); server.kill(); fs.rmSync(tmp, { recursive: true, force: true }); }
