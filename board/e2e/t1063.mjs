// T1063: on a computer's Ideas and Knowledge the panes run down to the page's own small margin, and For you, the approvals
// and the + float over them where Build and Deploy has them. Nothing is lost under one: a list scrolls clear of them, and
// the chat's foot ends beside them. The board and the helpers are t1045.mjs's and t1055.mjs's, whose checks of the foot's
// states (a tall box, the amber line, a new chat, Parked, the lines over the panes) hold here too.
// Run from board/ on the PC (t1063-pc.sh).
//   (nothing)   every check, no pictures       --shots   the pictures (with --before: the board as it was, from FIXTURE_DIST)
//   --clips     the clip                       --only=a,b   the checks or pictures whose name starts so
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ASKED, FORYOU, LOOKED, approve, box, clip, documents, flag, inChat, near, onTop, open, out, pause, rest, run, state, toEnd, wide } from './t1045.mjs';
import { FAB, TALL, three } from './t1055.mjs';

const FOOT = '[data-chat-foot]', PLUS = '[data-fab-menu] [data-fab-trigger]', THREE = { 'For you': FORYOU, approvals: FAB, '+': PLUS };
const MARGIN = 16, CLEAR = 8; // the page's margin under the panes; the least between a last line and a button's top
const SIZES = [[1440, 900], [1024, 768]], LOW = [1440, 480];
// a full shelf and a long document (made up, as the fixture's are)
const long = documents.find(d => d.slug === 'light-and-mirrors');
const docs = [...documents, ...['Doors and keys', 'Water', 'The map screen', 'Saving a replay', 'Controllers', 'Colour for everyone', 'Menus', 'The first minute', 'Loading', 'Words on the screen'].map((subject, i) => ({ ...documents.find(d => d.slug === 'sound'), slug: `made-${i}`, subject }))];
assert.ok(long, 'the long document is in the fixture');
const knowledge = async (w, m, high = 0, { read = true } = {}) => {
  const s = await open(w, m, { high, tab: 'knowledge', docs });
  if (read) { await s.press(s.p.getByText('Light and mirrors').first(), 1200); await s.p.locator('.rm-doc-page').waitFor(); }
  return s;
};
/** The panes on the page: where each ends. */
const panes = p => p.evaluate(() => [...document.querySelectorAll('.rm-shell [data-pane=ideas] > .column, .rm-shell .rm-pane[data-pane=chat] > .column, .rm-this-idea, .rm-shell .rm-domains, .rm-shell [data-pane=documents] > .column, .rm-shell .rm-doc')].map(e => ({ of: e.closest('[data-pane]')?.dataset.pane ?? e.className.split(' ')[0], b: e.getBoundingClientRect().bottom, h: e.getBoundingClientRect().height })));
const page = p => p.evaluate(() => ({ h: innerHeight, max: document.documentElement.scrollHeight - innerHeight }));

// a side thread on the idea's first answer: its reply box stands at the panel's foot
const sides = [{ id: 'Q1301', at: state.recordedAt, on: LOOKED, by: 'answer', line: 'Short wires high, long ones low', turns: [{ id: 'Q1302', at: state.recordedAt, text: 'Which way round is easier to hear?', answer: { at: state.recordedAt, text: 'Short ones high: small things sound high.' } }] }];
const withSide = { questions: state.questions.map(q => (q.id === LOOKED ? { ...q, sides } : q)) };

const checks = {};
for (const [w, high] of SIZES) for (const mode of ['dark', 'light']) checks[`foot-${w}-${mode}`] = async say => {
  const all = [];
  for (const [name, make] of [['Ideas', () => open(w, mode, { high, tab: 'idea', idea: LOOKED })], ['Knowledge', () => knowledge(w, mode, high)], ['Knowledge’s list', () => knowledge(w, mode, high, { read: false })]]) {
    const s = await make();
    try {
      const got = await panes(s.p), { h, max } = await page(s.p); all.push(`${name}: ${got.map(x => `${x.of} ${(h - x.b).toFixed(1)}`).join(', ')}; the page scrolls ${max}`);
      assert.ok(got.length >= (name.endsWith('list') ? 1 : 2), `${name}: its panes are there`);
      for (const x of got) near(h - x.b, MARGIN, `${name}: under ${x.of}`);
      assert.equal(max, 0, `${name}: the page doesn’t scroll`);
    } finally { await s.close(); }
  }
  all.forEach(x => say(x));
};

// every page that shows one of the three has it at Build and Deploy's place
for (const [w, high] of SIZES) checks[`same-${w}`] = async say => {
  const s = await open(w, 'dark', { high, market: true, docs }), { p } = s;
  try {
    await approve(s); await rest(s); const there = await three(p); for (const n of Object.keys(THREE)) assert.ok(there[n], `${n} is on Build and Deploy`);
    const same = async (what, gone = []) => { await rest(s); const now = await three(p); say(`${what}: ${JSON.stringify(now)}`); for (const [n, sel] of Object.entries(THREE)) { if (gone.includes(n)) continue; assert.deepEqual(now[n], there[n], `${what}: ${n}`); assert.ok(await onTop(p, sel), `${what}: nothing is over ${n}`); } assert.ok(await wide(p) <= 0, `${what}: nothing off the side`); };
    await same('Build and Deploy, its map');
    await s.press(p.getByRole('tab', { name: 'Kanban' }).first(), 1200); await same('Build and Deploy, its columns');
    await s.press(p.getByRole('tab', { name: 'Flow' }).first(), 1200);
    await s.section('Ideas'); await same('Ideas');
    await s.pick(LOOKED); await s.press(p.locator('[data-this-idea]'), 1000); await same('Ideas, This idea open'); await s.press(p.locator(w < 1024 ? '[data-side-panel] [aria-label=Close]' : '[data-this-idea]'), 1000);
    await s.press(p.getByRole('tab', { name: /In-market/ }).first(), 1200); await same('In-market');
    await s.section('Knowledge'); await same('Knowledge'); await s.press(p.getByText('Light and mirrors').first(), 1200); await same('Knowledge, a document');
    // (Metrics has no For you and no +)
    await s.section('Metrics'); await same('Metrics', ['For you', '+']);
  } finally { await s.close(); }
};

/** What of `parts` is under one of the three at each place the page scrolls to. */
const under = (p, parts) => p.evaluate(async ([parts, sels]) => {
  const max = document.documentElement.scrollHeight - innerHeight, was = scrollY, hits = {}, shows = e => e && getComputedStyle(e).visibility !== 'hidden' && e.getBoundingClientRect().width;
  dispatchEvent(new Event('wheel'));
  for (let y = 0; ; y = Math.min(max, y + 8)) {
    scrollTo(0, y); await new Promise(requestAnimationFrame);
    for (const [part, sel] of Object.entries(parts)) for (const e of document.querySelectorAll(sel)) { if (!shows(e)) continue; const r = e.getBoundingClientRect(); for (const [n, x] of Object.entries(sels)) { const b = document.querySelector(x); if (!shows(b)) continue; const c = b.getBoundingClientRect(); if (c.left < r.right && c.right > r.left && c.top < r.bottom && c.bottom > r.top) (hits[`${part} under ${n}`] ??= []).push(y); } }
    if (y >= max) break;
  }
  scrollTo(0, was); return { max, hits };
}, [parts, THREE]);
const PARTS = { 'the chat’s foot': `${FOOT} > *`, 'the box': '[data-chat-composer]', send: '[data-chat-composer] button[aria-label="Send"]', 'under the box': '.chat-under > *' };
/** A scroll and the page at their ends: where its last line of words or its last control ends, and what of the three is over it. */
const last = (p, sel) => p.evaluate(async ([sel, sels]) => {
  dispatchEvent(new Event('wheel')); const at = document.querySelector(sel); if (!at) return null;
  scrollTo(0, document.documentElement.scrollHeight);
  const inner = [at, ...at.querySelectorAll('*')].filter(e => e.scrollHeight > e.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(e).overflowY)); for (const e of inner) e.scrollTop = e.scrollHeight;
  await new Promise(r => setTimeout(r, 400));
  const ends = [...at.querySelectorAll('button, a, p, li, h3')].filter(e => e.getBoundingClientRect().height && getComputedStyle(e).visibility !== 'hidden' && !/absolute/.test(getComputedStyle(e).position)).map(e => e.getBoundingClientRect());
  if (!ends.length) return null;
  const b = Math.max(...ends.map(r => r.bottom)), top = Math.min(...Object.values(sels).map(x => document.querySelector(x)?.getBoundingClientRect().top ?? Infinity));
  return { b, top, scrolls: inner.length > 0, bg: at.getBoundingClientRect().bottom };
}, [sel, THREE]);

for (const [w, high] of [...SIZES, LOW, [874, 402]]) checks[`clear-${w}x${high}`] = async say => {
  const wrong = [], ends = async (p, what, sel) => { const l = await last(p, sel); if (!l) return wrong.push(`${what}: not there`); say(`${what}: ends ${l.b.toFixed(0)}, the buttons start ${l.top.toFixed(0)}${l.scrolls ? '' : ' (it doesn’t scroll)'}`); if (l.b > l.top - CLEAR) wrong.push(`${what}: its last line ends ${l.b.toFixed(0)}, a button starts ${l.top.toFixed(0)}`); };
  const s = await open(w, 'dark', { high, tab: 'idea', idea: LOOKED }), { p } = s;
  try {
    await approve(s); await toEnd(s); await rest(s);
    const foot = async (what, parts = PARTS, atEnd = false) => { const { max, hits } = await under(p, parts); say(`${what}: the page scrolls ${max}; ${Object.keys(hits).join(', ') || 'clear'}`); for (const [k, ys] of Object.entries(hits)) if (!atEnd || ys.at(-1) === max) wrong.push(`${what}: ${k} at ${ys[0]} to ${ys.at(-1)} of ${max}`); };
    await foot('the chat'); await p.locator(`${FOOT} textarea`).first().fill(TALL); await pause(400); await foot('a tall box'); await p.locator(`${FOOT} textarea`).first().fill('');
    await s.pick(ASKED); await foot('the amber line'); await s.pick(LOOKED);
    await ends(p, 'the list', '.rm-shell [data-pane=ideas]');
    await s.press(p.locator('.rm-ideas-fold').first(), 500); await ends(p, 'the list, Done open', '.rm-shell [data-pane=ideas]');
    if (w >= 1024) {
      await s.press(p.locator('[data-this-idea]'), 1000); await rest(s); await foot('This idea open'); await ends(p, 'This idea', '.rm-this-idea [data-side-panel-body]');
      const f = await box(p, `${FOOT} [data-chat-composer]`), c = await box(p, '.rm-pane[data-pane=chat] > .column'); near(c.r - f.r, 24, 'This idea open: the foot takes its whole width');
      await s.press(p.locator('[data-this-idea]'), 1000); await s.queue({}, withSide); await s.press(p.locator('[data-side-open]').first(), 1200); await rest(s);
      // (the panel is too narrow to end beside the two, so its room is under it: a low window's page scrolls it clear)
      await foot('a side thread', { 'its reply box': '.rm-this-idea #side-reply', 'its buttons': '.rm-this-idea [data-side-panel-footer] button' }, true);
    }
  } finally { await s.close(); }
  const k = await knowledge(w, 'dark', high);
  try { await approve(k); await ends(k.p, 'Knowledge’s list', '.rm-docs [data-pane=documents]'); await ends(k.p, 'its document', '.rm-doc-page'); if (await k.p.locator('aside.rm-doc-contents').count()) await ends(k.p, 'its contents', 'aside.rm-doc-contents'); } finally { await k.close(); }
  const m = await open(w, 'dark', { high });
  try { await approve(m); await m.section('Metrics'); await ends(m.p, 'Metrics', '[data-view=metrics] main'); } finally { await m.close(); }
  assert.deepEqual(wrong, [], 'nothing is lost under a button');
};

// the box is as wide with approvals waiting as without; and as This idea opens and closes, at every frame, no part of it is under a button
for (const [w, high] of SIZES) checks[`width-${w}`] = async say => {
  const s = await open(w, 'dark', { high, tab: 'idea', idea: LOOKED, motion: true }), { p } = s, wide = async () => { const b = await box(p, '[data-chat-composer]'); return [b.x, b.w]; };
  try {
    const none = await wide(); assert.ok(none[1] >= 320, `at least 320 wide (${none[1]})`); await p.locator(`${FOOT} textarea`).first().fill('Could the long ones hum lower?'); assert.equal(await p.locator(FAB).count(), 0);
    await approve(s, 1); assert.deepEqual(await wide(), none, 'an approval came'); assert.equal(await p.locator(`${FOOT} textarea`).first().inputValue(), 'Could the long ones hum lower?');
    await s.press(p.locator(FAB), 900); await s.press(p.getByRole('button', { name: /^Take out/ }).first(), 1500); await p.keyboard.press('Escape'); await pause(600); assert.equal(await p.locator(FAB).count(), 0, 'the approval went'); assert.deepEqual(await wide(), none, 'it went');
    await approve(s); await rest(s);
    for (const way of ['opens', 'closes']) {
      await p.evaluate(([foot, sels]) => { window.seen = []; const read = () => { const f = document.querySelector(foot).getBoundingClientRect(); let gap = Infinity; for (const x of sels) { const c = document.querySelector(x).getBoundingClientRect(); if (c.top < f.bottom && c.bottom > f.top && c.right > f.left) gap = Math.min(gap, c.left - f.right); } window.seen.push([Math.round(f.width), Math.round(gap)]); window.reading = requestAnimationFrame(read); }; read(); }, ['[data-chat-composer]', [FAB, PLUS]]);
      await s.press(p.locator('[data-this-idea]'), 1500);
      const seen = await p.evaluate(() => { cancelAnimationFrame(window.reading); return window.seen; });
      say(`This idea ${way}: the box ${seen[0][0]} to ${seen.at(-1)[0]} wide over ${seen.length} frames, never nearer a button than ${Math.min(...seen.map(x => x[1]))}`);
      assert.ok(seen.length > 20 && Math.min(...seen.map(x => x[1])) >= 0, `This idea ${way}: the box is never under a button`);
    }
    assert.deepEqual(await wide(), none, 'closed again'); say(`the box ${none[1]} wide throughout`);
  } finally { await s.close(); }
};

// a touch screen with two columns: what to do with the rule you picked, and the box to write in, end beside the two
for (const [w, high] of [[1180, 820], [1024, 768]]) checks[`rule-${w}`] = async say => {
  const s = await open(w, 'dark', { high, tab: 'knowledge', docs, tablet: true }), { p } = s, wrong = [];
  try {
    await approve(s); await s.press(p.getByText('Light and mirrors').first(), 1200);
    await p.locator('.rm-doc-section li p').first().tap(); await p.locator('.rm-doc-foot').waitFor(); await pause(500);
    const foot = async what => { const f = await box(p, '.rm-doc-foot'), { max, hits } = await under(p, { [what]: '.rm-doc-foot button, .rm-doc-foot textarea, .rm-doc-foot p' }), { h } = await page(p); say(`${what}: ${f.w.toFixed(0)} wide, ends ${(h - f.b).toFixed(0)} over the window's foot; the page scrolls ${max}; ${Object.keys(hits).join(', ') || 'clear'}`); wrong.push(...Object.keys(hits)); };
    await foot('the picked rule'); await p.locator('.rm-doc-foot').getByRole('button', { name: /task/i }).first().tap(); await p.locator('.rm-doc-foot textarea').waitFor(); await pause(500); await foot('its box');
    if (flag('--see')) await p.screenshot({ path: `${out}/rule-${w}.png` });
    assert.deepEqual(wrong, [], 'nothing on the document’s foot is under a button');
  } finally { await s.close(); }
};

const chat = async (w, m, { high = 0, id = LOOKED, words = '', n = 2 } = {}) => { const s = await open(w, m, { high, tab: 'idea', idea: id }); if (n) await approve(s, n); await s.arrive(); if (words) { await s.p.locator(`${FOOT} textarea`).first().fill(words); await pause(500); } await toEnd(s); await rest(s); return s; };
const listEnd = p => p.evaluate(() => { const e = document.querySelector('.rm-ideas-groups'); e.scrollTop = e.scrollHeight; });
const frames = {
  ideas: (w, m) => chat(w, m), phone: (w, m) => inChat(w, m, LOOKED, 2),
  build: async (w, m) => { const s = await open(w, m); await approve(s); await s.arrive(); await rest(s); return s; },
  knowledge: async (w, m) => { const s = await knowledge(w, m); await approve(s); await s.arrive(); await rest(s); return s; },
  metrics: async (w, m) => { const s = await open(w, m); await approve(s); await s.section('Metrics'); await rest(s); return s; },
  end: async (w, m) => { const s = await chat(w, m); await listEnd(s.p); await rest(s); return s; },
  this: async (w, m) => { const s = await chat(w, m); await s.press(s.p.locator('[data-this-idea]'), 1000); await toEnd(s); await rest(s); return s; },
  alone: (w, m) => chat(w, m, { n: 0 }),
  tall: (w, m) => chat(w, m, { id: ASKED, words: 'Their own timer reads better at night.\n\nCould the short ones fade first, and the long ones after?\n\nThen I’d keep it as it is.' }),
  narrow: (w, m) => chat(w, m, { high: 768 }),
  low: async (w, m) => { const s = await chat(w, m, { high: 480 }); await s.p.evaluate(() => scrollTo(0, document.documentElement.scrollHeight)); await rest(s); return s; },
};
const both = [['ideas', 1440, 'dark'], ['ideas', 1440, 'light'], ['knowledge', 1440, 'dark'], ['build', 1440, 'dark'], ['metrics', 1440, 'dark'], ['phone', 402, 'dark']];
const after = [['end', 1440, 'dark'], ['this', 1440, 'dark'], ['alone', 1440, 'dark'], ['tall', 1440, 'dark'], ['narrow', 1024, 'dark'], ['low', 1440, 'dark']];
const clips = {
  'float-1440-dark': async () => { const s = await open(1440, 'dark', { idea: LOOKED, docs, motion: true, nudge: true }), { p } = s; try {
    await clip(s, 'float-1440-dark', async () => {
      await s.section('Ideas'); await pause(700); await s.section('Knowledge'); await s.press(p.getByText('Light and mirrors').first(), 1300); await s.section('Product').catch(() => {}); await s.section('Ideas'); await pause(500);
      const l = await box(p, '.rm-ideas-groups'); await p.mouse.move(l.cx, l.cy); for (let i = 0; i < 24; i++) { await p.mouse.wheel(0, 50); await pause(40); } await pause(900);
      const t = p.locator(`${FOOT} textarea`).first(); await t.click(); await t.pressSequentially('Could the long ones hum lower?', { delay: 35 }); await pause(500);
      await approve(s, 1); await pause(900);
    });
  } finally { await s.close(); } },
};
if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) await run({ checks, both, after, frames, clips });
