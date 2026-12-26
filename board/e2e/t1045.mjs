// T1045: a For you item opens over the section you are in; the +, the approvals and For you are 44px; and For you is on
// Ideas: the bar on a phone's list, a circle over a chat's box with the approvals standing on it. Run from board/ on the
// PC (t1045-pc.sh, which builds main's board and this one). The board is a sample's; the approvals are pressed in For you
// and the script answers for the server that each needs the key (428), so they wait in the tray as real ones do.
//   (nothing)   every check, no pictures       --shots   the pictures (with --before: main's, from FIXTURE_DIST)
//   --clips     the two clips                  --only=a,b   the checks, pictures or clips whose name starts so
// Pictures, <frame>-<width>-<mode>-{before,after}.png in HEAVY_OUT:
//   open     a decide opened from For you on Build and Deploy          look     a prototype's look, the same way
//   buttons  the three at rest on Build and Deploy, approvals waiting  chat     an idea's chat at its end, both waiting
//   list     Ideas on a phone                                          (after alone:) alone, box, amber, plus, cards,
//   low      a chat on a phone on its side, 874x402, both waiting
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { ideasOf } from '../../core/board/ideas.mjs';
import { parseDoc } from '../../core/knowledge-docs.mjs';

const flag = f => process.argv.includes(f), before = flag('--before'), side = before ? 'before' : 'after';
const only = process.argv.find(a => a.startsWith('--only='))?.slice(7).split(','), picked = n => !only || only.some(o => n.startsWith(o));
const tmp = fs.mkdtempSync((process.env.TMPDIR ?? '/tmp') + '/t1045-'), out = process.env.HEAVY_OUT ?? tmp;
const pause = ms => new Promise(r => setTimeout(r, ms));
const LOOKED = 'Q925', ASKED = 'Q926', STUDY = 'hum-by-length';
const CARD = 'Hum by length: three pitches', DECIDE = 'Should bridges fade on their own timer?';

function sample({ quiet = false, drop = false } = {}) {
  const s = JSON.parse(fs.readFileSync('e2e/fixture/ideas-chat.json', 'utf8'));
  s.project.name = s.projects[0].name = 'sample-app';
  const at = m => new Date(Date.parse(s.recordedAt) - m * 60_000).toISOString(), q = id => s.questions.find(x => x.id === id);
  for (const id of [LOOKED, ASKED]) for (const k of ['reviews', 'jobs', 'conclusion']) delete q(id)[k];
  Object.assign(q(LOOKED), { at: at(200), text: 'Should a wire hum by its length?', read: at(1),
    answer: { at: at(199), text: 'It could, and pitch is the easiest thing to hear on a busy map.\n\n- **Short wires** high, **long ones** low\n- A wire that goes dark stops at once\n- Six pitches at most, or it turns to noise' },
    thread: [
      { id: 'Q1200', at: at(180), followUp: LOOKED, brainstorm: true, text: 'Six sounds right. What would we try first?', tasks: ['T931'], answer: { at: at(179), text: 'Three pitches on one map, so you can hear whether length reads at all before there are six.' } },
      { id: 'Q1201', at: at(120), followUp: LOOKED, brainstorm: true, text: 'And with the music on?', answer: { at: at(119), name: 'Wires hum by length', stand: 'Three pitches to try', text: 'Duck the music by a third while a wire is lit. The hum stays under it otherwise.' } },
    ] });
  Object.assign(q(ASKED), { at: at(90), read: at(1), answer: { at: at(89), text: 'It doubles the tuning, so it needs a reason. '.repeat(3).trim() },
    thread: [{ id: 'Q1210', at: at(80), followUp: ASKED, brainstorm: true, text: 'Then let’s ask it as a question of its own.', tasks: ['T940'], answer: { at: at(79), text: 'It’s in For you: their own timer, or the wires’.' } }] });
  if (drop) { delete q(ASKED).read; delete q(ASKED).brainstorm; /* (a Brainstorm's answer waits in its chat, not in For you) */ q(ASKED).thread[0].answer.text = 'It may not be worth it.\n\nOptions:\na. Drop: it doubles the tuning\nb. Keep talking'; }
  s.taken = [{ id: 'T931', text: `Study: ${CARD}`, at: at(170), question: 'Q1200' }, { id: 'T940', text: 'Study: bridges on a timer', at: at(78), question: 'Q1210' }];
  s.progress.stages = { T931: { stage: 'review', who: 'eng2' }, T940: { stage: 'review', who: 'eng1' } };
  s.studies = [{ name: STUDY, title: CARD, card: 'T931', at: at(62), path: `/p/${STUDY}/index.html`, url: `http://localhost:4790/${STUDY}/` }, ...s.studies];
  const merge = (n, title, branch) => ({ id: `D-T${n}m`, title, q: `T${n} passed its review.`, rec: 'Merge', options: ['Merge', 'Hold'], branch, head: `${n}23456789abcdef0123456789abcdef01234567`.slice(0, 40), asked: at(30) });
  if (!quiet) {
    s.queue.look = [{ id: 'L-T931', study: true, title: CARD, what: 'Which of the three reads best with the music on?', link: `http://localhost:4790/${STUDY}/`, asked: at(60) }];
    s.queue.decide = [{ id: 'D-T940', title: DECIDE, q: 'Their own timer keeps a bridge lit a little longer. The wires’ timer is one thing less to tune.', rec: 'Their own', options: ['Their own', 'The wires’'], asked: at(50) },
      merge(41, 'Merge T41: the header keeps its height?', 'feature/t41-header'), merge(42, 'Merge T42: search finds parked ideas?', 'feature/t42-search')];
  }
  const cards = ['Mirror tiles bounce light back', 'A map of every wire that is lit', 'Pools ripple when light reaches them', 'A quieter click for a switch', 'Save a map as a picture', 'Undo the last ten moves', 'A lamp that dims at dusk', 'Name a map as you save it', 'Fewer steps to start a new map', 'A hint when a wire is one tile short', 'Sort maps by when they were played', 'Dates in the reader’s own time', 'The settings page in tabs', 'A search on the settings page'];
  s.next = cards.map((text, i) => ({ id: `T${950 + i}`, text, at: at(300 + i), category: ['feature', 'fix', 'polish'][i % 3] }));
  const made = ideasOf({ ...s, questionsFrom: '2026-01-01T00:00:00.000Z', marks: {}, summaries: {} }, Date.parse(s.recordedAt));
  s.ideas = s.ideas.map(i => ([LOOKED, ASKED].includes(i.id) ? made.ideas.find(x => x.id === i.id) : i));
  return Object.assign(s, { cardIdea: made.cardIdea, itemIdea: made.itemIdea, inReview: made.inReview });
}

const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const browser = await chromium.launch({ executablePath }), servers = [];
/** A board of its own for every page: an answer given on one doesn't reach another. */
async function serve(name, state) {
  const file = `${tmp}/${name}.json`;
  fs.writeFileSync(file, JSON.stringify(state));
  const server = spawn(process.execPath, ['e2e/fixture-server.mjs'], { env: { ...process.env, FIXTURE_STATE: file, FIXTURE_NOW: state.recordedAt, FIXTURE_PULSE_MS: '0' }, stdio: ['ignore', 'pipe', 'inherit'] });
  servers.push(server);
  return { url: String((await once(server.stdout, 'data'))[0]).match(/http:\S+/)[0], stop: () => server.kill() };
}
const state = sample();
const documents = fs.readdirSync('e2e/fixture/knowledge').sort().map(f => parseDoc(fs.readFileSync(`e2e/fixture/knowledge/${f}`, 'utf8'), f.slice(0, -3)));
const parked = state.ideas.find(i => i.state === 'parked')?.id;
const bad = [];
let pages = 0;

const FORYOU = '.fy-bar', FAB = '.tray-fab button', PLUS = '[data-fab-menu] [data-fab-trigger]', FOOT = '[data-chat-foot]';
const DIALOG = '[role=dialog]:not(.fy-floating, [data-fab-content])';
async function open(width, mode, { tab = 'project', idea = '', quiet = false, motion = false, nudge = false, high = 0, market = false, drop = false } = {}) {
  const phone = width < 500, ctx = await browser.newContext({ viewport: { width, height: high || (phone ? 874 : 900) }, deviceScaleFactor: 2, colorScheme: mode, reducedMotion: motion ? 'no-preference' : 'reduce', isMobile: phone, hasTouch: phone });
  const p = await ctx.newPage(), n = ++pages, { url, stop } = await serve(`board-${n}`, quiet || drop ? sample({ quiet, drop }) : market ? { ...state, feedback: { held: 0, new: 0 } } : state);
  p.setDefaultTimeout(8000);
  p.on('pageerror', e => bad.push(`page error ${width} ${mode}: ${e.message}`));
  await p.clock.setFixedTime(new Date(state.recordedAt)); // (a page that sets it is loaded once: at a second load its frames and its timers disagree, and a closed sheet stays)
  await p.route('**/api/knowledge-docs*', r => r.fulfill({ json: { ok: true, documents } }));
  await p.route('**/api/feedback?*', r => r.fulfill({ json: { ok: true, reports: [] } }));
  const touch = r => { const a = r.request().postDataJSON() ?? {}; return a.kind === 'answer' && /^D-T4[12]m$/.test(a.id) && a.text === 'Merge' ? state.queue.decide.find(d => d.id === a.id) : null; };
  await p.route('**/api/touch**', r => r.fulfill({ json: { touch: !!touch(r) } }));
  await p.route('**/api/action**', r => {
    const d = touch(r);
    if (!d) return r.continue();
    return r.fulfill({ status: 428, json: { ok: false, sign: { payload: JSON.stringify({ project: 'sample-app', items: [{ id: d.id, title: d.title, words: 'Merge', branch: d.branch, head: d.head }] }), challenge: 'c2FtcGxl', rpId: 'localhost', allow: ['c2FtcGxl'], trial: false } } });
  });
  let live; await p.routeWebSocket(/\/api\/live/, ws => { live = ws; ws.connectToServer(); });
  await p.goto(`${url}/?mode=${mode}&tab=${tab}${idea && `&idea=${idea}`}`, { waitUntil: 'networkidle' });
  await p.waitForSelector('#rm-startup', { state: 'detached' });
  await p.evaluate(() => document.fonts.ready);
  // the unread nudge shakes the bar every 7 s: still, where it's measured or pictured
  if (!nudge) await p.addStyleTag({ content: '.fy-bar { animation: none !important; }' });
  await pause(800);
  const press = async (l, ms = 600) => { await (phone ? l.tap() : l.click()); await pause(ms); };
  const s = { p, url, phone, width, mode, press, close: async () => { if (flag('--see')) await p.screenshot({ path: `${out}/last-${n}-${width}-${mode}.png` }).catch(() => {}); await ctx.close(); stop(); } };
  s.to = n => (phone ? press(p.locator('[data-pills] button:visible').nth(n), 800) : null); // 0 the list, 1 the chat
  s.section = async name => { await press(p.getByRole('tab', { name, exact: true }).first(), 1200); };
  // two items come while the page is up: unread, as opening the stack for the approvals read the rest
  s.arrive = async () => { live.send(JSON.stringify({ type: 'state', state: { ...state, queue: { ...state.queue, look: [...state.queue.look, ...['The header at 402', 'The reader’s dates'].map((title, i) => ({ id: `L-T${43 + i}`, title, what: 'On a phone and a computer', link: 'http://localhost:4790/', asked: state.recordedAt }))] } } })); await pause(1500); };
  // what's in For you goes, the approvals still waiting for the key
  s.clear = async () => { live.send(JSON.stringify({ type: 'state', state: { ...state, queue: { ...state.queue, look: [], decide: state.queue.decide.filter(d => /^D-T4[12]m$/.test(d.id)) } } })); await pause(2500); };
  s.pick = async id => { await s.to(0); await press(p.locator(`[data-ideas=active] [data-id="${id}"]`).first(), 1200); };
  return s;
}
const isOpen = async p => (await p.locator('.fy-floating').getAttribute('data-open')) === 'true';
const deck = async ({ p, press }) => { if (!(await isOpen(p))) await press(p.locator(FORYOU), 900); };
const front = p => p.locator('.fy-deck-card[data-depth="0"]');
async function toFront(s, title) {
  await deck(s);
  for (let i = 0; i < 6 && !(await front(s.p).innerText()).includes(title); i++) { await s.p.keyboard.press('ArrowDown'); await pause(500); }
  assert.ok((await front(s.p).innerText()).includes(title), `${title} is in front`);
}
/** Opens an item's full card from its card in For you. */
async function openItem(s, title) {
  await toFront(s, title);
  await s.press(front(s.p).getByText(title).first(), 1100);
  await s.p.locator(DIALOG).first().waitFor();
}
const closeAll = async ({ p, phone }) => {
  if (phone && await p.locator(DIALOG).count()) { await p.locator(`${DIALOG} button[aria-label="Close"]`).first().tap(); await pause(900); }
  for (let i = 0; i < 3 && (await p.locator(DIALOG).count() || await isOpen(p)); i++) { await p.keyboard.press('Escape'); await pause(800); }
};
/** Presses Merge on n of the merges in For you, so they wait for the key. */
async function approve(s, n = 2) {
  for (const t of ['Merge T41', 'Merge T42'].slice(0, n)) { await toFront(s, t); await s.press(front(s.p).locator('button.fy-more-opt[data-letter="a"]'), 700); }
  await s.p.locator(FAB).waitFor();
  await closeAll(s);
  await s.p.locator('.fy-bar [data-stack-note]').waitFor({ state: 'detached', timeout: 20000 });
  await rest(s);
}
const rest = async ({ p, phone }) => { await p.evaluate(() => document.activeElement?.blur()); if (!phone) await p.mouse.move(700, 200); for (let i = 0, was = ''; i < 12; i++) { await pause(250); const now = JSON.stringify([await box(p, FORYOU), await box(p, FAB)]); if (now === was) break; was = now; } };
const box = (p, sel) => p.evaluate(x => { const e = [...document.querySelectorAll(x)].find(e => getComputedStyle(e).visibility !== 'hidden' && e.getBoundingClientRect().width); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height, cx: r.left + r.width / 2, cy: r.top + r.height / 2 }; }, sel);
const near = (a, b, what, by = 1) => assert.ok(Math.abs(a - b) <= by, `${what}: ${a.toFixed(1)} and ${b.toFixed(1)}`);
const apart = (a, c) => Math.max(a.x - c.r, c.x - a.r, a.y - c.b, c.y - a.b);
const onTop = (p, sel) => p.evaluate(x => { const e = [...document.querySelectorAll(x)].find(e => getComputedStyle(e).visibility !== 'hidden'), r = e.getBoundingClientRect(), t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !!t && (e.contains(t) || t.contains(e)); }, sel);
const wide = p => p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
const scrolls = p => p.evaluate(() => [scrollY, ...[...document.querySelectorAll('#root *')].filter(e => e.scrollTop > 0 && !e.closest('.fy-floating, [role=dialog]')).map(e => e.scrollTop)].map(Math.round));
/** The chat at its end: a hand has scrolled it there. */
async function toEnd({ p, phone }) {
  await p.evaluate(ph => { dispatchEvent(new Event('wheel')); const e = document.querySelector('.chat-scroll'); if (ph) scrollTo(0, document.documentElement.scrollHeight); else e.scrollTop = e.scrollHeight; }, phone);
  await pause(600);
}
/** Over a chat: the circle just over the foot at the right, the approvals on it, nothing touching the box, a message or an arrow. */
async function column(s, what, { fab = false, forYou = true, end = true } = {}) {
  const { p } = s, c = await box(p, FORYOU), a = await box(p, FAB), f = await box(p, FOOT), all = [c, a].filter(Boolean);
  assert.equal(!!c, forYou, `${what}: For you ${forYou ? 'is' : 'isn’t'} there`); assert.equal(!!a, fab, `${what}: approvals ${fab ? 'are' : 'aren’t'} there`);
  const list = forYou ? (fab ? [c, a] : [c]) : [a];
  let floor = f.y;
  for (const [i, r] of list.entries()) { near(r.w, 44, `${what}: wide`); near(r.h, 44, `${what}: high`); near(floor - r.b, 12, `${what}: ${i ? 'the gap between them' : 'over the box'}`); near(r.r, list[0].r, `${what}: one column`); floor = r.y; }
  const pane = s.phone ? { r: s.width } : await box(p, '.chat-pane');
  near(pane.r - list[0].r, s.phone ? 16 : 12, `${what}: from the right edge`, 1.5);
  if (forYou) assert.ok(await onTop(p, FORYOU), `${what}: nothing is over For you`);
  if (fab) assert.ok(await onTop(p, FAB), `${what}: nothing is over the approvals`);
  const jumps = await p.evaluate(() => [...document.querySelectorAll('.chat-jumps button')].filter(e => getComputedStyle(e).visibility !== 'hidden' && +getComputedStyle(e).opacity).map(e => { const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, r: r.right, b: r.bottom }; }));
  for (const j of jumps) for (const r of all) assert.ok(apart(j, r) >= 4, `${what}: an arrow is clear of it (${JSON.stringify([j, r])})`);
  let last = null;
  if (end) {
    last = await p.evaluate(() => Math.max(...[...document.querySelectorAll('.chat-scroll > *')].filter(e => e.getBoundingClientRect().height && getComputedStyle(e).position !== 'absolute' && getComputedStyle(e).position !== 'fixed').map(e => e.getBoundingClientRect().bottom)));
    assert.ok(last <= Math.min(...all.map(r => r.y)), `${what}: the last message clears it (${last.toFixed(0)}, ${Math.min(...all.map(r => r.y)).toFixed(0)})`);
  }
  assert.ok(await wide(p) <= 0, `${what}: nothing off the side`);
  return `${what}: circle ${c ? `${c.x.toFixed(0)},${c.y.toFixed(0)}` : 'not there'}, approvals ${a ? `${a.x.toFixed(0)},${a.y.toFixed(0)}` : 'not there'}, foot ${f.y.toFixed(0)}${last === null ? '' : `, last message ends ${last.toFixed(0)}`}`;
}

const checks = {};
for (const w of [1440, 402]) {
  for (const [key, tab, name] of [['map', 'project', 'Build and Deploy, its map'], ['columns', 'project', 'Build and Deploy, its columns'], ['knowledge', 'knowledge', 'Knowledge'], ['market', 'market', 'In-market'], ['ideas', 'idea', 'Ideas']]) checks[`stays-${w}-${key}`] = async say => {
    const s = await open(w, 'dark', { high: 620, market: true, tab, idea: 'Q930' }), { p } = s; // (a low window, so there is somewhere to scroll)
    try {
        if (name.endsWith('columns')) await s.press(p.getByRole('tab', { name: 'Kanban' }).first(), 1200);
        if (key === 'knowledge') await s.press(p.getByText('Light and mirrors').first(), 1200);
        await p.evaluate(() => { dispatchEvent(new Event('wheel')); const all = [document.scrollingElement, ...document.querySelectorAll('#root *')].filter(e => e.scrollHeight - e.clientHeight > 60 && (e === document.scrollingElement || /auto|scroll/.test(getComputedStyle(e).overflowY)) && !e.closest('.fy-floating, [role=dialog]')); for (const e of all.slice(0, 3)) e.scrollTop = 90; }); await pause(500);
        // the map is panned by a hand, the rest is scrolled
        const map = () => p.evaluate(() => [...document.querySelectorAll('.rm-flow svg > g')].find(g => g.getAttribute('transform') && g.getBoundingClientRect().width)?.getAttribute('transform') ?? '');
        if (name.endsWith('map')) {
          const rest = await map(); assert.ok(rest, 'the map is there');
          if (s.phone) { const c = await p.context().newCDPSession(p), touch = (type, y) => c.send('Input.dispatchTouchEvent', { type, touchPoints: y ? [{ x: 250, y }] : [] }); await touch('touchStart', 450); for (let y = 440; y >= 300; y -= 10) { await touch('touchMove', y); await pause(16); } await touch('touchEnd'); }
          else { await p.mouse.move(700, 420); await p.keyboard.down('Control'); await p.mouse.wheel(0, -240); await p.keyboard.up('Control'); }
          await pause(1500); assert.notEqual(await map(), rest, 'the map has moved');
        }
        const place = async () => [p.url(), JSON.stringify(await scrolls(p)), await map(), await p.locator('[data-chat-title]').allInnerTexts()];
        const down = await scrolls(p); if (!/map|In-market/.test(name)) assert.ok(down.some(y => y > 20), `${name}: it is scrolled ${JSON.stringify(down)}`);
        for (const title of [DECIDE, CARD]) {
          const was = await place();
          await openItem(s, title);
          assert.equal(p.url(), was[0], `${name}: open`);
          assert.equal(await p.locator(DIALOG).getByRole('button', { name: 'Go to its card' }).count(), title === CARD ? 1 : 0, `${name}: Go to its card`);
          await closeAll(s);
          assert.deepEqual(await place(), was, `${name}: closed`);
        }
        say(`${name}: the address, the scroll ${JSON.stringify(await scrolls(p))}${await map() && ', the map at ' + await map()} and the idea stay`);
      if (key !== 'ideas') return;
      await openItem(s, CARD); await s.press(p.locator(DIALOG).getByRole('button', { name: 'Go to its card' }), 1800);
      assert.equal(await p.locator(DIALOG).count(), 0); assert.equal(await isOpen(p), false, 'the stack is away');
      const v = p.locator('[data-prototype-card] [data-verdict]').first();
      assert.ok(await onTop(p, '[data-prototype-card] [data-verdict]'), 'its verdict can be pressed');
      await s.press(v, 900); await p.locator('[data-prototype-card] [data-verdict]').first().waitFor({ state: 'detached' });
      say('Go to its card lands at the card, and its verdict goes');
    } finally { await s.close(); }
  };
  checks[`sizes-${w}`] = async say => {
    const s = await open(w, 'light', { motion: true }), { p } = s;
    try {
      await approve(s);
      for (const name of ['Build and Deploy', 'Ideas']) {
        await s.section(name); if (name === 'Ideas') await s.to(0); await rest(s);
        const [plus, fab, bar] = await Promise.all([PLUS, FAB, FORYOU].map(x => box(p, x)));
        const round = [plus, fab, bar].filter(Boolean);
        for (const r of round) near(r.h, 44, `${name}: high`);
        for (const r of [plus, fab]) near(r.w, 44, `${name}: wide`);
        const glyph = await box(p, `${PLUS} svg`); near(glyph.cx, plus.cx, 'the plus is in the middle'); near(glyph.cy, plus.cy, 'the plus is in the middle');
        for (const [i, a] of round.entries()) for (const b of round.slice(i + 1)) assert.ok(apart(a, b) >= 4, `${name}: clear of each other ${JSON.stringify(round)}`);
        const v = p.viewportSize(); near(v.width - plus.r, 24, `${name}: the + in from the right`); near(v.height - plus.b, 24, `${name}: the + up from the bottom`);
        assert.equal(await wide(p) <= 0, true);
        say(`${name}: + ${plus.w}×${plus.h}, approvals ${fab.w}×${fab.h}, For you ${bar.w.toFixed(0)}×${bar.h}, gaps ${[apart(plus, fab), apart(bar, fab)].map(g => g.toFixed(0))}`);
      }
      await s.section('Build and Deploy');
      await s.press(p.locator(PLUS), 900);
      const panel = await box(p, '[data-fab-menu]'), v = p.viewportSize();
      assert.ok(panel.w > 250 && panel.x >= 0 && panel.r <= v.width && panel.y >= 0 && panel.b <= v.height, `the + opens inside the window ${JSON.stringify(panel)}`);
      say(`the + opens ${panel.w.toFixed(0)}×${panel.h.toFixed(0)}, ${(v.width - panel.r).toFixed(0)} from the right, ${(v.height - panel.b).toFixed(0)} from the bottom`);
      await p.keyboard.press('Escape'); await pause(900);
      const again = await box(p, PLUS); near(again.w, 44, 'closed again'); near(again.h, 44, 'closed again');
    } finally { await s.close(); }
  };
  checks[`chat-${w}`] = async say => {
    const s = await open(w, 'light', { tab: 'idea', idea: LOOKED }), { p } = s;
    try {
      await s.pick(LOOKED); await toEnd(s); await rest(s);
      say(await column(s, 'For you alone'));
      await approve(s); await toEnd(s); await rest(s);
      say(await column(s, 'both', { fab: true }));
      const v = await p.locator('[data-prototype-card] [data-verdict]').evaluateAll(l => l.map(e => { e.style.pointerEvents = 'auto'; const r = e.getBoundingClientRect(), t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !!t && e.contains(t); }));
      assert.ok(v.length && v.every(Boolean), `the prototype's buttons are in the clear (${v})`);
      // a taller box, line by line, is followed; then the keyboard's room on a phone
      const t = p.locator(`${FOOT} textarea`).first(), was = (await box(p, FOOT)).y;
      await t.fill('One\nTwo\nThree\nFour\nFive\nSix'); await pause(700);
      assert.ok((await box(p, FOOT)).y < was - 40, 'the box grew');
      say(await column(s, 'a tall box', { fab: true, end: false }));
      await toEnd(s); say(await column(s, 'a tall box, at the end', { fab: true }));
      if (s.phone) {
        await p.evaluate(() => document.documentElement.style.setProperty('--rm-keyboard', '300px')); await pause(500);
        say(await column(s, 'the keyboard', { fab: true, end: false }));
        await p.evaluate(() => document.documentElement.style.removeProperty('--rm-keyboard')); await pause(300);
      }
      await t.fill(''); await pause(500);
      // reading back: the arrows are there, and clear of both
      await p.evaluate(ph => { dispatchEvent(new Event('wheel')); if (ph) scrollTo(0, 0); else document.querySelector('.chat-scroll').scrollTop = 0; }, s.phone); await pause(700);
      say(await column(s, `reading back, ${await p.locator('.chat-jumps button').count()} arrows`, { fab: true, end: false }));
      await s.pick(ASKED); await toEnd(s); await rest(s);
      assert.ok(await p.locator('[data-needs-you]').count(), 'the amber line is there');
      say(await column(s, 'the amber line', { fab: true }));
      await s.pick('Q910').catch(() => null);
      await s.to(0); await s.press(p.locator('[data-new-chat]').first().or(p.locator('[data-new-idea]').first()).first(), 1200).catch(() => null);
      if (await p.locator('[data-pane="chat"][data-chat="new"]').count()) { await s.to(1); await rest(s); say(await column(s, 'a new chat', { fab: true, end: false })); } else assert.fail('no new chat reached');
    } finally { await s.close(); }
  };
  // the thread keeps its end, or the reader's place, as the approvals come to stand over it
  checks[`follows-${w}`] = async say => {
    const at = p => p.evaluate(ph => Math.round(ph ? scrollY : document.querySelector('.chat-scroll').scrollTop), w < 500);
    for (const how of w < 500 ? ['in the chat', 'on the list'] : ['in the chat']) for (const end of ['at its end', 'at its end, untouched', '']) {
      const s = await open(w, 'light', { tab: 'idea', idea: LOOKED }), { p } = s;
      try {
        if (end !== 'at its end, untouched') { await s.to(1); await toEnd(s); } // (untouched: where the page landed by itself)
        if (!end) { await p.evaluate(ph => { const e = document.querySelector('.chat-scroll'); if (ph) scrollTo(0, scrollY - 150); else e.scrollTop -= 150; }, s.phone); await pause(500); }
        const was = await at(p);
        if (how === 'on the list') await s.to(0);
        await approve(s);
        if (how === 'on the list') await s.to(1);
        await rest(s);
        const now = await at(p), what = `approvals came ${how}, ${end || 'read up'}`;
        if (end) { assert.ok(now > was + 40, `${what}: it follows (${was} to ${now})`); say(`${await column(s, what, { fab: true })}, ${was} to ${now}`); }
        else { near(now, was, `${what}: it stays`, 2); say(`${what}: stays at ${now}`); }
      } finally { await s.close(); }
    }
  };
  // the list coming back from a chat at its end stays at its height all the way (the chat's room goes nowhere meanwhile)
  if (w < 500) checks[`back-${w}`] = async say => {
    const s = await open(w, 'dark', { tab: 'idea', idea: LOOKED, motion: true }), { p } = s;
    try {
      await approve(s);
      for (const from of ['where it landed', 'its end']) {
        await s.to(1); if (from === 'its end') await toEnd(s); await pause(500);
        const seen = p.evaluate(() => new Promise(done => { const at = [], t = performance.now(); const f = () => { const r = document.querySelector('[data-ideas=active] [data-id]').getBoundingClientRect(); if (r.right > 40 && r.left < innerWidth) at.push(Math.round(r.top)); if (performance.now() - t < 2200) requestAnimationFrame(f); else done(at); }; f(); }));
        await s.to(0); const at = await seen;
        assert.ok(at.length > 20, `${from}: seen coming (${at.length})`); near(Math.max(...at), Math.min(...at), `the list coming back from ${from}: it keeps its height`, 1); say(`from ${from}: the list's first idea stays at ${at[0]} over ${at.length} frames`);
      }
    } finally { await s.close(); }
  };
  checks[`deck-${w}`] = async say => {
    const s = await open(w, 'dark', { motion: true }), { p } = s;
    try {
      const at = async () => { await deck(s); await pause(500); const r = await box(p, '.fy-deck'), b = await box(p, FORYOU); await closeAll(s); await pause(600); return { r, b }; };
      const there = await at();
      await s.section('Ideas'); await s.pick(LOOKED); await toEnd(s); await rest(s);
      const c = await box(p, FORYOU);
      const from = await p.evaluate(() => { const d = document.querySelector('.fy-deck'), o = getComputedStyle(d).transformOrigin.split(' ').map(parseFloat), was = d.style.transform; const r = [innerWidth - parseFloat(getComputedStyle(d).right) - d.offsetWidth + o[0], innerHeight - parseFloat(getComputedStyle(d).bottom) - d.offsetHeight + o[1]]; d.style.transform = was; return r; });
      const here = await at();
      near(here.r.w, there.r.w, 'the stack’s width'); near(here.r.h, there.r.h, 'its height'); near(here.r.y, there.r.y, 'its top', 2);
      assert.ok(here.r.x >= 0 && here.r.r <= w, 'inside the window'); near(here.b.w, there.b.w, 'the open bar’s width', 2);
      near(from[0], c.cx, 'it grows from the circle', 3); near(from[1], c.cy, 'it grows from the circle', 3);
      const back = await box(p, FORYOU); near(back.x, c.x, 'the circle is back'); near(back.y, c.y, 'the circle is back'); near(back.w, 44, 'and round');
      say(`the stack ${here.r.w.toFixed(0)}×${here.r.h.toFixed(0)} at ${here.r.x.toFixed(0)},${here.r.y.toFixed(0)} (Build and Deploy: ${there.r.x.toFixed(0)},${there.r.y.toFixed(0)}), from ${from.map(Math.round)} (circle ${c.cx},${c.cy})`);
      // a hover or the keyboard doesn't unfold it, a note does, to the left
      if (!s.phone) { await p.mouse.move(c.cx, c.cy); await pause(600); near((await box(p, FORYOU)).w, 44, 'hovered'); await rest(s); }
      await p.locator(FORYOU).focus(); await pause(500); near((await box(p, FORYOU)).w, 44, 'with the keyboard');
      assert.match(await p.locator(FORYOU).getAttribute('aria-label'), /^For you, \d+ item/);
      const n = await box(p, '.fy-bar-n'); assert.ok(n && n.w >= 18, 'the count'); assert.ok(await p.evaluate(() => getComputedStyle(document.querySelector('.fy-bar')).overflow === 'visible'), 'the count isn’t clipped');
      await toFront(s, 'Merge T41'); await s.press(front(p).locator('button.fy-more-opt[data-letter="a"]'), 700); await closeAll(s); await pause(500);
      const note = await box(p, FORYOU), foot = await box(p, FOOT);
      assert.ok(await p.locator('.fy-bar [data-stack-note]').count(), 'a note is showing');
      assert.ok(note.w > 80, `the note is unfolded (${note.w})`); near(note.r, c.r, 'to its left'); near(note.h, 44, 'one line'); assert.ok(note.b <= foot.y && note.x >= 0, 'not over the box');
      say(`a note: ${note.w.toFixed(0)} wide, at the same right edge`);
      await p.locator('.fy-bar [data-stack-note]').waitFor({ state: 'detached', timeout: 20000 }); await rest(s); near((await box(p, FORYOU)).w, 44, 'folded back');
    } finally { await s.close(); }
  };
  checks[`approvals-${w}`] = async say => {
    const s = await open(w, 'light', { tab: 'idea', idea: LOOKED });
    try { await s.pick(LOOKED); await approve(s); await s.clear(); await toEnd(s); await rest(s); say(await column(s, 'approvals alone', { fab: true, forYou: false })); } finally { await s.close(); }
  };
  // an answer's Drop asks first in its idea's chat (T1028): the stack is gone from over the question
  checks[`drop-${w}`] = async say => {
    for (const tab of ['project', 'idea']) {
      const s = await open(w, 'light', { tab, idea: LOOKED, drop: true }), { p } = s;
      try {
        await toFront(s, 'It may not be worth it');
        await s.press(front(p).locator('[data-letter-makes=drop]'), 1500);
        assert.equal(await isOpen(p), false, `${tab}: the stack closed`);
        await p.locator('[data-drop-ask]').first().waitFor();
        assert.ok(await onTop(p, '[data-drop-no]'), `${tab}: nothing is over the question`);
        say(`Drop pressed from ${tab}: asked in its idea's chat, in the clear`);
        if (flag('--see')) await p.screenshot({ path: `${out}/drop-${tab}-${w}.png` });
      } finally { await s.close(); }
    }
  };
  checks[`quiet-${w}`] = async say => {
    const s = await open(w, 'light', { tab: 'idea', idea: LOOKED, quiet: true });
    try { await s.pick(LOOKED); await toEnd(s); assert.equal(await box(s.p, FORYOU), null); const room = await s.p.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--rm-stack')); assert.equal(room.trim(), ''); say('nothing waiting: it isn’t there, and the thread keeps no room'); } finally { await s.close(); }
  };
}
for (const w of [1440, 900, 402]) checks[`also-${w}`] = async say => {
  const s = await open(w, 'light', { tab: 'idea', idea: ASKED }), { p } = s, see = async n => { if (flag('--see')) await p.screenshot({ path: `${out}/also-${n}-${w}.png` }); };
  try {
    await s.to(1); await approve(s); await toEnd(s); await rest(s);
    // the approvals' panel opens over the stack, inside the window
    await s.press(p.locator(FAB), 900); await see('tray');
    const t = await box(p, '[data-tray], .tray-panel, .tray'); if (t) { assert.ok(t.x >= 0 && t.r <= w && t.y >= 0, `the approvals' panel is inside ${JSON.stringify(t)}`); say(`the approvals' panel ${t.w.toFixed(0)}×${t.h.toFixed(0)} at ${t.x.toFixed(0)},${t.y.toFixed(0)}`); } else assert.fail('no approvals panel found');
    await p.keyboard.press('Escape'); await pause(700);
    // an item comes while you're at the thread's end: still at its end, nothing covered
    await toEnd(s); await s.arrive(); await rest(s); say(await column(s, 'two items came', { fab: true })); await see('arrived');
    const panel = p.getByRole('button', { name: /This idea/ }).first();
    // (read up to it first: Playwright's own way there swings the strip to the list and back, and a chat left at its end goes back to its end)
    if (s.phone) { await p.evaluate(() => { dispatchEvent(new Event('wheel')); scrollTo(0, 0); }); await pause(500); }
    if (await panel.count() && await panel.isVisible()) { await s.press(panel, 1000); say(`This idea is open: For you can${await onTop(p, FORYOU) ? '' : 'not'} be pressed over it`); await see('this-idea'); await p.keyboard.press('Escape'); await pause(800); }
  } finally { await s.close(); }
};
/** Both clear of the box, one on the other over it, or side by side under it where there is no room over it. */
const clearOf = (what, c, a, f) => {
  if (f.y >= 116) { near(c.y - a.b, 12, `${what}: one on the other`); assert.ok(c.b <= f.y - 11, `${what}: over the box (${c.b.toFixed(0)}, ${f.y.toFixed(0)})`); }
  else { near(a.x - c.r, 12, `${what}: side by side`); near(a.y, c.y, `${what}: on one line`); assert.ok(c.y >= f.b, `${what}: under the box (${c.y.toFixed(0)}, ${f.b.toFixed(0)})`); }
};
// a line over the panes comes and goes (an action the network lost), and the box grows between: the circle keeps to the box
for (const [w, high] of [[1440, 0], [874, 402]]) checks[`notice-${w}`] = async say => {
  const s = await open(w, 'light', { tab: 'idea', idea: LOOKED, high }), { p } = s, clear = async what => {
    await pause(500);
    const c = await box(p, FORYOU), a = await box(p, FAB), f = await box(p, FOOT), plus = await box(p, PLUS), v = p.viewportSize();
    clearOf(what, c, a, f);
    if (f.y >= 116 && f.y < v.height - 80) near(f.y - c.b, 12, `${what}: just over the box`);
    for (const r of [c, a]) assert.ok(apart(r, plus) >= 4 && r.b <= v.height, `${what}: on the screen, clear of the +`);
    say(`${what}: circle ends ${c.b.toFixed(0)}, box starts ${f.y.toFixed(0)}, window ${v.height}`);
    return f.y + await p.evaluate(() => scrollY);
  };
  try {
    await approve(s); await toEnd(s); await rest(s);
    const first = await clear('at first');
    await p.route('**/api/action**', r => r.fulfill({ contentType: 'text/html', body: '<p>Bad gateway</p>' })); // (lost at once: a dropped line is tried again until a clock that stands still says enough)
    const t = p.locator(`${FOOT} textarea`).first();
    await t.fill('One\nTwo\nThree\nFour\nFive'); await clear('a tall box');
    await t.press('Enter');
    await p.locator('[data-lost]').first().waitFor(); await pause(700);
    assert.match(await t.inputValue(), /Five/, 'the words are back');
    const low = await clear('the lost line is there, the words back in the box');
    await p.locator('[data-lost] button').first().click(); await p.locator('[data-lost]').first().waitFor({ state: 'detached' });
    const up = await clear('dismissed'); assert.ok(up < low - 20, `the box moved up (${low}, ${up})`);
    await t.fill(''); near(await clear('as it was'), first, 'the box is back');
  } finally { await s.close(); }
};
// a low window: a phone on its side, and either side of where the box starts at the +
for (const high of [402, 480, 525, 560, 620]) checks[`low-${high}`] = async say => {
  const s = await open(874, 'dark', { tab: 'idea', idea: LOOKED, high }), { p } = s;
  try {
    await approve(s);
    for (const where of ['the page at its top', 'the page at its end']) {
      await p.evaluate(end => { dispatchEvent(new Event('wheel')); scrollTo(0, end ? document.documentElement.scrollHeight : 0); }, where.endsWith('end')); await toEnd(s); await rest(s);
      const [c, a, f, plus] = await Promise.all([FORYOU, FAB, FOOT, PLUS].map(x => box(p, x)));
      for (const [n, r] of [['For you', c], ['approvals', a]]) { assert.ok(r.y >= 0 && r.b <= high && r.x >= 0 && r.r <= 874, `${where}: ${n} on the screen ${JSON.stringify(r)}`); assert.ok(apart(r, plus) >= 4, `${where}: ${n} clear of the +`); }
      clearOf(where, c, a, f);
      assert.equal(await p.evaluate(() => document.documentElement.hasAttribute('data-chat-tight')), high === 402 && where.endsWith('end'), `${where}: in a row under the pane only where the box leaves no room`);
      assert.ok(await onTop(p, FORYOU) && await onTop(p, FAB), `${where}: both can be pressed`);
      const jumps = await p.evaluate(() => [...document.querySelectorAll('.chat-jumps button')].filter(e => getComputedStyle(e).visibility !== 'hidden').map(e => { const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, r: r.right, b: r.bottom }; }));
      for (const j of jumps) for (const r of [c, a]) assert.ok(apart(j, r) >= 4, `${where}: clear of the arrows`);
      say(`${where}: approvals ${a.y.toFixed(0)}, For you ${c.y.toFixed(0)} to ${c.b.toFixed(0)}, the + from ${plus.y.toFixed(0)}, the box ${f.y.toFixed(0)} to ${f.b.toFixed(0)}`);
    }
    await deck(s); const d = await box(p, '.fy-deck'), b = await box(p, FORYOU); assert.ok(d.y >= 0 && d.r <= 874 && b.b <= high, `the open stack is on the screen ${JSON.stringify([d, b])}`); await closeAll(s);
  } finally { await s.close(); }
};
// the open bar is one bar: on Ideas as on Build and Deploy, its word whole
for (const w of [1440, 874, 402]) checks[`bar-${w}`] = async say => {
  const s = await open(w, 'dark', { high: w === 874 ? 402 : 0 }), { p } = s, read = async () => {
    await deck(s); await pause(700);
    const r = await p.evaluate(() => { const bar = document.querySelector('.fy-bar'), b = bar.getBoundingClientRect(), word = bar.querySelector('.fy-bar-word'), w = word.getBoundingClientRect(), g = bar.querySelector('.fy-bar-glyph svg').getBoundingClientRect(), l = bar.querySelector('.fy-bar-lead').getBoundingClientRect();
      // (letters reach past a line this low: what is under it shows only where nothing clips it)
      return { clips: getComputedStyle(word).overflowY !== 'visible' || word.scrollWidth > word.clientWidth, ring: g.width, ringAt: g.x - b.x, wordAt: w.x - b.x, word: w.width, leadAt: l.x - b.x, bar: b.width, high: b.height }; });
    await closeAll(s); await pause(600); return r;
  };
  try {
    const there = await read(); await s.section('Ideas'); await s.to(1); await rest(s); const here = await read();
    assert.equal(here.clips, false, 'the word is whole');
    for (const k of Object.keys(there).filter(k => k !== 'clips')) near(here[k], there[k], `the open bar on Ideas and on Build and Deploy: ${k}`, 1);
    say(`the open bar, the same on both: ${JSON.stringify(here)}`);
  } finally { await s.close(); }
};
for (const w of [1440, 402]) checks[`parked-${w}`] = async say => {
  const s = await open(w, 'dark', { tab: 'idea', idea: parked }), { p } = s;
  try { await s.to(1); await toEnd(s); await rest(s); const words = (await p.locator(FOOT).first().innerText()).split('\n')[0]; assert.match(words, /Parked/); say(await column(s, `over “${words}”`)); if (flag('--see')) await p.screenshot({ path: `${out}/parked-${w}.png` }); } finally { await s.close(); }
};
checks['list-1440'] = async say => {
  const s = await open(1440, 'light', { tab: 'idea', idea: LOOKED }), { p } = s;
  try { const c = await box(p, FORYOU), l = await box(p, '[data-ideas=active]'); assert.equal(await p.locator('.fy-bar').count(), 1); assert.ok(c.x > l.r, 'over the chat, not the list'); say('one circle, over the chat'); } finally { await s.close(); }
};
checks['list-402'] = async say => {
  const s = await open(402, 'dark', { tab: 'idea', idea: LOOKED, motion: true }), { p } = s;
  try {
    await s.to(0); await p.evaluate(() => scrollTo(0, document.documentElement.scrollHeight)); await pause(700);
    const bar = await box(p, FORYOU), last = await p.evaluate(() => Math.max(...[...document.querySelectorAll('[data-column="ideas"] *, [data-ideas] *')].filter(e => e.getBoundingClientRect().height && e.getBoundingClientRect().left >= 0).map(e => e.getBoundingClientRect().bottom)));
    near(bar.h, 44, 'the bar'); assert.ok(bar.w > 100); assert.ok(last <= bar.y, `the last row clears the bar (${last}, ${bar.y})`);
    say(`the bar ${bar.w.toFixed(0)}×${bar.h}, the last row ends ${last.toFixed(0)}, the bar starts ${bar.y.toFixed(0)}`);
    // a slow swipe to the chat and back: never seen while it changes place, and never both
    await p.evaluate(() => scrollTo(0, 0)); await approve(s);
    // a finger drags slowly from one to the other: on every frame, how strong each is and where
    const cdp = await p.context().newCDPSession(p), touch = (type, x) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: x === null ? [] : [{ x, y: 420 }] });
    for (const [way, from, to] of [['to the chat', 380, 14], ['to the list', 22, 388]]) {
      await p.evaluate(() => { window.seen = []; const of = (e, o) => { const r = e.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), o: +(+getComputedStyle(o).opacity).toFixed(2) }; };
        const read = () => { const strip = document.querySelector('[data-strip]'), bar = document.querySelector('.fy-bar'), fab = document.querySelector('.tray-fab'); window.seen.push({ at: +(strip.scrollLeft / (strip.scrollWidth - strip.clientWidth)).toFixed(3), forYou: of(bar, bar), fab: of(fab, fab.querySelector('button')) }); window.reading = requestAnimationFrame(read); }; read(); });
      await touch('touchStart', from);
      for (let i = 1; i <= 40; i++) { await touch('touchMove', from + (to - from) * i / 40); await pause(16); }
      await touch('touchEnd', null); await pause(1200);
      const seen = await p.evaluate(() => { cancelAnimationFrame(window.reading); return window.seen; }), part = seen.filter(f => f.at > 0.03 && f.at < 0.97);
      say(`dragged ${way}: ${seen.length} frames, ${part.length} of them part way, ends at ${seen.at(-1).at}`);
      assert.ok(part.length > 8, 'there is a way between'); assert.equal(Math.round(seen.at(-1).at), way === 'to the chat' ? 1 : 0);
      for (const who of ['forYou', 'fab']) {
        const off = part.filter(f => Math.abs(f[who].o - Math.abs(1 - 2 * f.at)) > 0.15), moves = seen.flatMap((f, i) => { const a = seen[i - 1]; return a && Math.hypot(a[who].x - f[who].x, a[who].y - f[who].y) > 3 ? [{ at: f.at, o: Math.max(a[who].o, f[who].o) }] : []; });
        say(`  ${who} changes place at ${moves.map(m => `${m.at} (${m.o})`)}`);
        assert.equal(moves.length, 1, `${who}: once ${JSON.stringify(moves)}`); assert.ok(moves[0].o <= 0.2, `${who}: unseen as it does ${JSON.stringify(moves)}`);
        assert.equal(off.length, 0, `${who}: fades with the finger ${JSON.stringify(off.slice(0, 12).map(f => [f.at, f[who].o]))}`); assert.equal(seen.at(-1)[who].o, 1);
      }
    }
    for (const way of [1, 0]) { await s.to(way); await pause(500); const r = await box(p, FORYOU); assert.equal(r.w < 60, !!way, way ? 'a circle over the chat' : 'the bar on the list'); }
  } finally { await s.close(); }
};

const shoot = async (s, name) => { if (!s.phone) await s.p.mouse.move(2, 2); await pause(300); await s.p.screenshot({ path: `${out}/${name}-${s.width}-${s.mode}-${side}.png`, animations: 'disabled', caret: 'hide' }); };
const inChat = async (w, m, id, n) => { const s = await open(w, m); if (n) { await approve(s, n); await s.arrive(); } await s.section('Ideas'); await s.pick(id); await toEnd(s); await rest(s); return s; };
const frames = {
  open: async (w, m) => { const s = await open(w, m); await openItem(s, DECIDE); return s; },
  look: async (w, m) => { const s = await open(w, m); await openItem(s, CARD).catch(e => { if (!before) throw e; }); return s; },
  buttons: async (w, m) => { const s = await open(w, m); await approve(s); await s.arrive(); await rest(s); return s; },
  chat: (w, m) => inChat(w, m, LOOKED, 2),
  list: async (w, m) => { const s = await open(w, m, { tab: 'idea', idea: LOOKED }); await s.to(0); return s; },
  alone: (w, m) => inChat(w, m, LOOKED, 0),
  box: async (w, m) => { const s = await inChat(w, m, LOOKED, 2); await s.p.locator(`${FOOT} textarea`).first().fill('The low one is easy to miss with the music on.\n\nCan the long wires come up a little, and the short ones stay where they are?\n\nThen I’d keep all three.'); await s.p.evaluate(() => document.documentElement.style.setProperty('--rm-keyboard', '300px')); await pause(600); return s; },
  amber: (w, m) => inChat(w, m, ASKED, 2),
  plus: async (w, m) => { const s = await open(w, m); await s.press(s.p.locator(PLUS), 900); return s; },
  low: async (w, m) => { const s = await open(w, m, { high: 402, tab: 'idea', idea: LOOKED }); await approve(s); await s.arrive(); await toEnd(s); await rest(s); return s; },
  cards: async (w, m) => { const s = await inChat(w, m, LOOKED, 2); await deck(s); await pause(500); return s; },
};
// (under the set clock a card's morph can stop where it began, main's too, never with the real clock: that page is opened again)
const still = async make => { for (let i = 0; i < 8; i++) { const s = await make(); if (await s.p.evaluate(() => [...document.querySelectorAll('.chat-scroll [data-prototype-card] > *')].every(c => Math.abs(c.getBoundingClientRect().width - c.offsetWidth) < 1))) return s; await s.close(); } throw new Error('the prototype card never came to rest'); };
const BOTH = [['open', 1440, 'dark'], ['open', 402, 'dark'], ['look', 1440, 'light'], ...['buttons', 'chat'].flatMap(f => [1440, 402].flatMap(w => ['light', 'dark'].map(m => [f, w, m]))), ['list', 402, 'light'], ['list', 402, 'dark']];
const AFTER = [['alone', 402, 'dark'], ['box', 402, 'light'], ['amber', 1440, 'dark'], ['plus', 402, 'dark'], ['cards', 402, 'light'], ['cards', 1440, 'dark'], ['low', 874, 'dark']];

/** Records the page while `act` runs. */
async function clip(s, name, act) {
  const at = path.join(tmp, name), got = [], cdp = await s.p.context().newCDPSession(s.p); fs.mkdirSync(at);
  cdp.on('Page.screencastFrame', f => { const png = `${at}/${String(got.length).padStart(4, '0')}.png`; fs.writeFileSync(png, Buffer.from(f.data, 'base64')); got.push([png, f.metadata.timestamp]); void cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }); });
  await cdp.send('Page.startScreencast', { format: 'png' }); await pause(1000); await act(); await pause(1500); await cdp.send('Page.stopScreencast');
  const end = got.at(-1)[1] + 1;
  fs.writeFileSync(`${at}/list`, got.map(([f, t], n) => `file '${f}'\nduration ${Math.max(0.01, (got[n + 1]?.[1] ?? end) - t).toFixed(3)}`).join('\n') + `\nfile '${got.at(-1)[0]}'\n`);
  const r = spawnSync('ffmpeg', ['-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', `${at}/list`, '-vf', 'fps=60,scale=trunc(iw/2)*2:trunc(ih/2)*2', '-pix_fmt', 'yuv420p', '-crf', '20', '-movflags', '+faststart', `${out}/${name}.mp4`], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr ?? String(r.error));
}
const clips = {
  'stays-1440-dark': async () => { const s = await open(1440, 'dark', { motion: true, nudge: true }); try { await s.p.evaluate(() => scrollTo(0, 220)); await pause(400); await clip(s, 'stays-1440-dark', async () => { await openItem(s, DECIDE); await pause(1300); await s.p.keyboard.press('Escape'); await pause(1100); await closeAll(s); }); } finally { await s.close(); } },
  'swipe-402-dark': async () => { const s = await open(402, 'dark', { tab: 'idea', idea: LOOKED, motion: true, nudge: true }); try { await approve(s); await s.to(0); await clip(s, 'swipe-402-dark', async () => { await s.to(1); await pause(1000); await s.to(0); await pause(1000); await s.to(1); await pause(700); await deck(s); await pause(1200); await closeAll(s); }); } finally { await s.close(); } },
};

const each = async (list, n, f) => { const left = [...list]; await Promise.all(Array.from({ length: n }, async () => { for (let x; (x = left.shift());) try { await f(x); } catch (e) { bad.push(`${Array.isArray(x) ? x.slice(0, 3).filter(y => typeof y !== 'function').join('-') : x}: ${e.message.split('\n').slice(0, 16).join(' | ').slice(0, 2500)}`); } })); };
try {
  if (flag('--shots')) await each([...BOTH, ...(before ? [] : AFTER)].filter(x => picked(x.join('-'))), 5, async ([f, w, m]) => { const s = await still(() => frames[f](w, m)); try { await shoot(s, f); } finally { await s.close(); } console.log(`picture ${f}-${w}-${m}-${side}`); });
  else if (flag('--clips')) await each(Object.entries(clips).filter(([n]) => picked(n)), 1, async ([n, f]) => { await f(); console.log(`clip ${n}`); });
  else await each(Object.entries(checks).filter(([n]) => picked(n)), 5, async ([n, f]) => { const said = []; try { await f(x => said.push(`     ${x}`)); said.unshift(`ok   ${n}`); } catch (e) { said.unshift(`FAIL ${n}`); throw e; } finally { console.log(said.join('\n')); } });
  if (bad.length) { console.log(`\n${side}: ${bad.length} wrong\n${bad.map(b => '  ' + b).join('\n')}`); process.exitCode = 1; }
} finally { await browser.close(); for (const x of servers) x.kill(); fs.rmSync(tmp, { recursive: true, force: true }); }
