// T1055: on a computer's Ideas, For you and the approvals are Build and Deploy's own: the same boxes at the same place, and
// nothing in the list or the chat stays under them. The phone's circle is t1045.mjs's, whose board and helpers these are.
// Run from board/ on the PC (t1055-pc.sh).
//   (nothing)   every check, no pictures       --shots   the pictures (with --before: the board as it was, from FIXTURE_DIST)
//   --clips     the clip                       --only=a,b   the checks or pictures whose name starts so
//   --scrollbars   with the scrollbars a person's browser shows (Playwright's hides them): --only=same,room, where they matter.
//                  Under 700 high the panes keep their 480 and the page scrolls, as Build and Deploy's columns do, and its
//                  scrollbar takes 8 px: those sizes are measured without
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ASKED, CARD, DIALOG, FORYOU, LOOKED, approve, box, clip, closeAll, deck, flag, front, inChat, isOpen, near, onTop, open, openItem, out, parked, pause, rest, run, toEnd, toFront, wide } from './t1045.mjs';

export const FAB = '.tray-fab button', PLUS = '[data-fab-menu] [data-fab-trigger]', FOOT = '[data-chat-foot]', THREE = { 'For you': FORYOU, approvals: FAB, '+': PLUS };
export const TALL = 'One\nTwo\nThree\nFour\nFive\nSix\nSeven\nEight';
export const three = async p => Object.fromEntries(await Promise.all(Object.entries(THREE).map(async ([n, sel]) => { const b = await box(p, sel); return [n, b && [b.x, b.y, b.w, b.h]]; })));
export const newChat = async s => { await s.press(s.p.locator('[data-new-chat]').first().or(s.p.locator('[data-new-idea]').first()).first(), 1200); await s.p.locator('[data-pane="chat"][data-chat="new"]').waitFor(); };

const checks = {};
for (const [w, high] of [[1440, 900], [1024, 768], ...(flag('--scrollbars') ? [] : [[1440, 480], [874, 402]])]) for (const mode of ['dark', 'light']) checks[`same-${w}x${high}-${mode}`] = async say => {
  const s = await open(w, mode, { high, motion: true }), { p } = s;
  try {
    await p.evaluate(() => { document.querySelector('.fy-bar').first = true; });
    await approve(s);
    const there = await three(p); for (const n of Object.keys(THREE)) assert.ok(there[n], `${n} is on Build and Deploy`);
    const same = async what => { await rest(s); assert.deepEqual(await three(p), there, what); for (const [n, sel] of Object.entries(THREE)) assert.ok(await onTop(p, sel), `${what}: nothing is over ${n}`); assert.ok(await wide(p) <= 0, `${what}: nothing off the side`); };
    // every frame of the way over: each of the three where it was, as strong as it was
    const watch = () => p.evaluate(sels => { window.seen = []; const read = () => { window.seen.push(sels.map(sel => { const e = document.querySelector(sel); if (!e) return 'gone'; const r = e.getBoundingClientRect(); let o = 1; for (let at = e; at; at = at.parentElement) o *= +getComputedStyle(at).opacity; return [r.x, r.y, r.width, r.height, +o.toFixed(2), getComputedStyle(e).visibility].join(); })); window.reading = requestAnimationFrame(read); }; read(); }, Object.values(THREE));
    const seen = () => p.evaluate(() => { cancelAnimationFrame(window.reading); return window.seen; });
    for (const [name, way] of [['Ideas', 'to Ideas'], ['Build and Deploy', 'back'], ['Ideas', 'to Ideas again']]) {
      await watch(); await s.section(name); const all = await seen();
      assert.ok(all.length > 20, `${way}: seen on the way (${all.length})`);
      for (const [i, n] of Object.keys(THREE).entries()) assert.equal(new Set(all.map(f => f[i])).size, 1, `${way}: ${n} doesn't move, resize or blink ${JSON.stringify([...new Set(all.map(f => f[i]))].slice(0, 6))}`);
      await same(way);
    }
    await s.pick(LOOKED); await toEnd(s); await same('a picked idea’s chat at its end');
    await p.locator(`${FOOT} textarea`).first().fill(TALL); await pause(500); await same('a tall box');
    await p.locator(`${FOOT} textarea`).first().fill('');
    await s.pick(ASKED); await same('an idea with the amber line');
    await newChat(s); await same('a new chat');
    // two more items: the bar with its new count is one bar too
    await s.arrive(); await rest(s); const more = await three(p); await s.section('Build and Deploy'); await rest(s); assert.deepEqual(await three(p), more, 'two items came: the same on both');
    assert.equal(await p.evaluate(() => document.querySelector('.fy-bar').first), true, 'the same button all along');
    say(`${JSON.stringify(there)} on both, at every frame between`);
  } finally { await s.close(); }
};

checks['deck-1440'] = async say => {
  const s = await open(1440, 'dark', { motion: true }), { p } = s;
  try {
    const at = async () => { const o = await p.evaluate(() => getComputedStyle(document.querySelector('.fy-deck')).transformOrigin); await deck(s); await pause(500); const r = [await box(p, '.fy-deck'), await box(p, FORYOU)]; await closeAll(s); await rest(s); return [o, r, await box(p, FORYOU)]; };
    const there = await at(); await s.section('Ideas'); await s.pick(LOOKED); await rest(s); const here = await at();
    assert.deepEqual(here, there, 'the stack: where it grows from, its box, the open bar, and the bar again');
    say(`the stack ${JSON.stringify(here[1][0])}`);
    // an item opened from it leaves you there, the same idea picked (T1045)
    const place = async () => [p.url(), await p.locator('[data-chat-title]').allInnerTexts()], was = await place();
    await openItem(s, CARD); assert.deepEqual(await place(), was, 'open'); await closeAll(s); assert.deepEqual(await place(), was, 'closed'); assert.equal(await isOpen(p), false);
    // a note in the bar is one line beside the approvals, as there
    await toFront(s, 'Merge T41'); await s.press(front(p).locator('button.fy-more-opt[data-letter="a"]'), 700); await closeAll(s); await pause(500);
    const note = await box(p, FORYOU), bar = there[2]; assert.ok(await p.locator('.fy-bar [data-stack-note]').count(), 'a note is showing'); near(note.x, bar.x, 'the note starts where the bar does'); near(note.b, bar.b, 'and stands on its line');
  } finally { await s.close(); }
};

/** At each place the page can be scrolled to: which parts of the chat's foot are under one of the three. */
export const over = p => p.evaluate(async ([foot, sels]) => {
  const max = document.documentElement.scrollHeight - innerHeight, was = scrollY, hits = [], shows = e => e && getComputedStyle(e).visibility !== 'hidden' && e.getBoundingClientRect().width;
  const parts = { 'the box': '[data-chat-composer]', send: '[data-chat-composer] button[aria-label="Send"]', 'the amber line': '[data-needs-you]', 'the Parked bar': '[data-chat-rest]' };
  dispatchEvent(new Event('wheel'));
  for (let y = 0; ; y = Math.min(max, y + 8)) {
    scrollTo(0, y); await new Promise(requestAnimationFrame);
    for (const [part, sel] of Object.entries(parts)) { const e = document.querySelector(`${foot} ${sel}`); if (!shows(e)) continue; const r = e.getBoundingClientRect(); for (const [n, x] of Object.entries(sels)) { const b = document.querySelector(x); if (!shows(b)) continue; const c = b.getBoundingClientRect(); if (c.left < r.right && c.right > r.left && c.top < r.bottom && c.bottom > r.top) hits.push([y, part, n]); } }
    if (y >= max) break;
  }
  scrollTo(0, was); return { max, hits };
}, [FOOT, THREE]);
/** The list and the page at their ends: nothing in it under the bar. */
const listEnd = p => p.evaluate(async () => {
  dispatchEvent(new Event('wheel')); const list = document.querySelector('[data-ideas=active]');
  for (let e = list; e; e = e.parentElement) if (e.scrollHeight > e.clientHeight) e.scrollTop = e.scrollHeight;
  await new Promise(r => setTimeout(r, 400));
  let pane = list; while (pane.parentElement && !pane.parentElement.querySelector('[data-pane="chat"]')) pane = pane.parentElement;
  const rows = [...pane.querySelectorAll('button, a, [data-id], p, h3')].filter(e => e.getBoundingClientRect().height && getComputedStyle(e).visibility !== 'hidden');
  return { last: Math.max(...rows.map(e => e.getBoundingClientRect().bottom)), pane: pane.getBoundingClientRect().bottom, scrolled: Math.round(scrollY) };
});
for (const [w, high] of [[1440, 900], [1024, 768], ...(flag('--scrollbars') ? [] : [[1440, 480], [1024, 480], [874, 402]])]) for (const n of [2, 0]) checks[`room-${w}x${high}-${n ? 'approvals' : 'alone'}`] = async say => {
  const s = await open(w, 'dark', { high, tab: 'idea', idea: LOOKED }), { p } = s, wrong = [];
  try {
    if (n) await approve(s);
    const look = async what => {
      await toEnd(s); await rest(s);
      const { max, hits } = await over(p), by = {}; for (const [y, part, who] of hits) (by[`${part} under ${who}`] ??= []).push(y);
      const head = await p.evaluate(() => { const c = document.querySelector('.chat-pane').getBoundingClientRect(), t = document.querySelector('.chat-scroll').getBoundingClientRect(), last = Math.max(...[...document.querySelectorAll('.chat-scroll > *')].filter(e => e.getBoundingClientRect().height && !/absolute|fixed/.test(getComputedStyle(e).position)).map(e => e.getBoundingClientRect().bottom)); return { pane: Math.round(c.height), thread: Math.round(t.height), gap: Math.round(t.bottom - last) }; });
      say(`${what}: the pane ${head.pane} high, its thread ${head.thread}, ${head.gap} under the last message; the page scrolls ${max}${Object.entries(by).map(([k, ys]) => `; ${k} at ${ys[0]} to ${ys.at(-1)}`).join('')}`);
      // where the panes fit the window the page doesn't scroll, and nothing is ever covered; a low window's page scrolls, and nothing is covered at any of its places (T1063)
      if (high >= 700 && max) wrong.push(`${what}: the page scrolls ${max}`);
      for (const [k, ys] of Object.entries(by)) wrong.push(`${what}: ${k} at ${ys[0]} to ${ys.at(-1)} of ${max}`);
    };
    await look('at its end');
    const t = p.locator(`${FOOT} textarea`).first(); await t.fill(TALL); await pause(500); await look('a tall box'); await t.fill('');
    await s.pick(ASKED); assert.ok(await p.locator(`${FOOT} [data-needs-you]`).count(), 'the amber line is there'); await look('the amber line');
    await newChat(s); await look('a new chat');
    const l = await listEnd(p), bar = await box(p, FORYOU); say(`the list's last row ends ${l.last.toFixed(0)}, its pane ${l.pane.toFixed(0)}, the bar starts ${bar.y.toFixed(0)}`);
    assert.ok(Math.min(l.last, l.pane) <= bar.y, 'the last row clears the bar');
    const q = await open(w, 'dark', { high, tab: 'idea', idea: parked });
    try { if (n) await approve(q); const words = (await q.p.locator(FOOT).first().innerText()).split('\n')[0]; assert.match(words, /Parked/); const { max, hits } = await over(q.p); say(`the Parked bar: ${hits.length ? JSON.stringify([hits[0], hits.at(-1)]) : 'clear'} of ${max}`); if (hits.length) wrong.push(`the Parked bar: ${JSON.stringify([hits[0], hits.at(-1)])} of ${max}`); } finally { await q.close(); }
    assert.deepEqual(wrong, [], 'nothing on the chat’s foot is covered');
  } finally { await s.close(); }
};
// what comes over the panes and goes: the line of what the PM has hidden (one line, then two), the guide's bar, and an action
// the network lost. The panes end where they did
const HID = '.rm-wipe p.mx-lg.mt-sm', one = { 'L-T43': 'its preview doesn’t open' };
export const two = { ...one, 'L-T44': 'the pictures were taken before the last change to the reader, so they show the old dates', 'L-T45': 'its link goes to a page that asks for a sign-in', 'L-T46': 'the report it names isn’t there yet', 'L-T47': 'it asks about a page that another card has since taken away' };
for (const [w, high] of [[1440, 900], [1024, 768]]) checks[`notice-${w}`] = async say => {
  const s = await open(w, 'dark', { high, tab: 'idea', idea: LOOKED }), { p } = s, wrong = [];
  try {
    await approve(s); await toEnd(s); await rest(s); const there = await three(p), foot = await box(p, FOOT);
    const clear = async (what, floor = false) => {
      await rest(s); const { max, hits } = await over(p), f = await box(p, FOOT), c = await box(p, '.chat-pane'), now = await three(p);
      say(`${what}: the pane ${c.h.toFixed(0)} high, the chat's foot ends ${f.b.toFixed(0)}; the page scrolls ${max}${hits.length ? ` ${JSON.stringify([hits[0], hits.at(-1)])}` : ''}`);
      // (the panes' own 480 floor leaves a 768 window 2 px to scroll under the lost line)
      if (max > 2 && !floor) wrong.push(`${what}: the page scrolls ${max}`);
      if (hits.length) wrong.push(`${what}: ${JSON.stringify(hits[0])} is covered`);
      if (JSON.stringify(now) !== JSON.stringify(there)) wrong.push(`${what}: the three moved ${JSON.stringify(now)}`);
      return f;
    };
    const back = async what => { const f = await clear(what); if (Math.abs(f.b - foot.b) > 1) wrong.push(`${what}: the foot ends ${f.b}, not ${foot.b}`); };
    await clear('at first');
    await s.queue({ hidden: one }); assert.match(await p.locator(HID).innerText(), /^Hidden until the PM checks them: L-T43/); const l1 = await box(p, HID); await clear(`the hidden line, ${l1.h} high`);
    await s.queue({ hidden: two }); const l2 = await box(p, HID); await clear(`it wraps, ${l2.h} high`); assert.equal(Math.round(l2.h / l1.h), 2, 'two lines');
    if (flag('--see')) await p.screenshot({ path: `${out}/hidden-${w}.png` });
    await s.queue({}); assert.equal(await p.locator(HID).count(), 0); await back('the hidden line went');
    await s.press(p.locator('[data-guide-link]'), 700); await clear('the guide’s bar');
    await s.press(p.locator('[data-guide-close]'), 700); await back('the guide closed');
    await p.route('**/api/action**', r => r.fulfill({ contentType: 'text/html', body: '<p>Bad gateway</p>' }));
    const t = p.locator(`${FOOT} textarea`).first(); await t.fill('One\nTwo\nThree'); await t.press('Enter');
    await p.locator('[data-lost]').first().waitFor(); await pause(700); await clear('the lost line is there');
    if (flag('--see')) await p.screenshot({ path: `${out}/lost-${w}.png` });
    // all three at once: clear at 900 high; at 768 they come to more than the panes can give up before their 480 floor, so the page scrolls, and nothing is covered at any of its places (T1063)
    await s.press(p.locator('[data-guide-link]'), 700); await s.queue({ hidden: two }); await clear('all three at once', high < 900);
    await s.queue({}); await s.press(p.locator('[data-guide-close]'), 700);
    await p.locator('[data-lost] button').first().click(); await p.locator('[data-lost]').first().waitFor({ state: 'detached' }); await t.fill('');
    await back('dismissed'); assert.deepEqual(wrong, [], 'the panes end where they did');
  } finally { await s.close(); }
};
checks['side-1440'] = async say => {
  const s = await open(1440, 'dark', { tab: 'idea', idea: LOOKED }), { p } = s;
  try {
    await approve(s); const there = await three(p);
    await s.press(p.getByRole('button', { name: /This idea/ }).first(), 1000); await rest(s);
    assert.deepEqual(await three(p), there, 'This idea is open: they stay'); for (const [n, sel] of Object.entries(THREE)) assert.ok(await onTop(p, sel), `This idea is open: ${n} can be pressed`);
    if (flag('--see')) await p.screenshot({ path: `${out}/this-idea-1440.png` });
    await s.press(p.locator(FAB), 900); const t = await box(p, '[data-tray], .tray-panel, .tray'); assert.ok(t && t.x >= 0 && t.r <= 1440 && t.y >= 0, `the approvals' panel is inside ${JSON.stringify(t)}`); say(`the approvals' panel ${t.w.toFixed(0)}×${t.h.toFixed(0)} at ${t.x.toFixed(0)},${t.y.toFixed(0)}`);
  } finally { await s.close(); }
};

const build = async (w, m) => { const s = await open(w, m); await approve(s); await s.arrive(); await rest(s); return s; };
const chat = async (w, m, high, id = LOOKED, words = '') => { const s = await open(w, m, { high, tab: 'idea', idea: id }); await approve(s); await s.arrive(); if (words) { await s.p.locator(`${FOOT} textarea`).first().fill(words); await pause(500); } await toEnd(s); await rest(s); return s; };
const frames = {
  ideas: (w, m) => chat(w, m), build, phone: (w, m) => inChat(w, m, LOOKED, 2),
  hidden: async (w, m) => { const s = await chat(w, m); await s.queue({ hidden: two }); await toEnd(s); await rest(s); return s; },
  cards: async (w, m) => { const s = await chat(w, m); await deck(s); await pause(500); return s; },
  tall: (w, m) => chat(w, m, 0, ASKED, 'Their own timer reads better at night.\n\nCould the short ones fade first, and the long ones after?\n\nThen I’d keep it as it is.'),
  narrow: (w, m) => chat(w, m, 768),
  low: async (w, m) => { const s = await chat(w, m, 480); await s.p.evaluate(() => scrollTo(0, document.documentElement.scrollHeight)); await rest(s); return s; },
};
const both = [['ideas', 1440, 'dark'], ['ideas', 1440, 'light'], ['build', 1440, 'dark'], ['phone', 402, 'dark']];
const after = [['hidden', 1440, 'dark'], ['cards', 1440, 'dark'], ['tall', 1440, 'dark'], ['narrow', 1024, 'dark'], ['low', 1440, 'dark']];
const clips = {
  'sections-1440-dark': async () => { const s = await open(1440, 'dark', { idea: LOOKED, motion: true, nudge: true }); try {
    await approve(s); await clip(s, 'sections-1440-dark', async () => { await s.section('Ideas'); await pause(900); await s.section('Build and Deploy'); await pause(900); await s.section('Ideas'); await pause(700); await openItem(s, CARD); await pause(1300); await closeAll(s); await pause(600); });
    assert.equal(await s.p.locator(DIALOG).count(), 0);
  } finally { await s.close(); } },
};
if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) await run({ checks, both, after, frames, clips });
