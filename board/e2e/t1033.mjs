#!/usr/bin/env node
// T1033's live check, pictures and clip: the approvals' round green button beside the +, on the real board server over a
// scratch project, with Chromium's virtual authenticator as the designer's key (as t1011.mjs does it).
//   node board/e2e/t1033.mjs <built board/dist> [--before] [--shots] [--clip] [--only=<part,…>]   (board/e2e/t1033-pc.sh)
// Parts, each on a board of its own, so they can run side by side: closed (and its panel), narrow, chat, foot, motion, sends.
// Every one measures; --shots takes the pictures as well, --clip only the clip.
// --before: main's page with the same two approvals waiting, its tray folded, for the before pictures.
import { chromium } from 'playwright-core';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { pressKeys, signedPress } from '../../core/press-sign.mjs';

const flag = f => process.argv.includes(f), before = flag('--before'), only = process.argv.find(a => a.startsWith('--only='))?.slice(7).split(',');
const part = name => (!only || only.includes(name)) && !flag('--clip');
const dist = path.resolve(process.argv[2] ?? 'board/dist'), root = path.resolve(new URL('../..', import.meta.url).pathname), out = process.env.HEAVY_OUT;
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 't1033-live-'))), repo = path.join(dir, 'proj'), data = rel => path.join(repo, '.ringmaster', rel), keyed = path.join(dir, 'etc/press-keys.json');
const put = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v, null, 2)); };
const answers = () => { try { return JSON.parse(fs.readFileSync(data('decisions-answers.json'), 'utf8')); } catch { return {}; } };
const at = new Date(Date.now() - 600_000).toISOString(), DOC = 'light-and-mirrors';
const merge = (n, title, branch) => ({ id: `D-T${n}m`, title, q: `T${n} passed its review.`, rec: 'Merge', options: ['Merge', 'Hold'], branch, head: `${n}123456789abcdef0123456789abcdef01234567`.slice(0, 40), asked: at });
const items = [
  merge(41, 'Merge T41: the header keeps its height?', 'feature/t41-header-height'),
  merge(42, 'Merge T42: a done card shows which release it shipped in?', 'feature/t42-done-card-release'),
  merge(43, 'Merge T43: search finds archived ideas?', 'feature/t43-search-archived'),
  merge(44, 'Merge T44: the menu closes on a swipe?', 'feature/t44-menu-swipe'),
  merge(45, 'Merge T45: Metrics loads in half the time?', 'feature/t45-metrics-load'),
  merge(46, 'Merge T46: a long name wraps on a card?', 'feature/t46-long-names'),
  merge(47, 'Merge T47: the week starts on Monday?', 'feature/t47-week-start'),
];
put(data('config.json'), { name: 'proj' });
const ask = list => put(data('decisions.json'), { decide: list, look: [], run: [] });
ask(items);
put(data('team-status.json'), { updated: at, people: [{ who: 'PM', now: 'Reading reports', since: at, next: [] }], done: [] });
put(data('next.json'), ['The settings page in tabs', 'A search on the settings page', 'Fewer steps to invite someone', 'A dark logo for email', 'Dates in the reader’s own time'].map((text, i) => ({ id: `T${60 + i}`, text, at })));
put(data('todo.json'), []);
put(data('questions.json'), [{ id: 'Q41', at, brainstorm: true, text: 'Should the settings page be split into tabs?', answer: { at, text: 'Tabs would shorten it. '.repeat(40) } }]);
put(data('ids.json'), { last: { T: 80, Q: 41, F: 0, D: 0 }, queued: {}, done: {} });
fs.cpSync(path.join(root, 'board/e2e/fixture/knowledge'), data('knowledge/documents'), { recursive: true });
put(path.join(dir, 'machine.json'), { designer: 'Sam', projects: [repo] });
fs.mkdirSync(path.dirname(keyed)); fs.chmodSync(path.dirname(keyed), 0o755);

const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('RINGMASTER_') && k !== 'INVOCATION_ID'));
const srv = spawn('node', [path.join(root, 'test/helpers/keyed-board.mjs'), keyed], { env: { ...env, RINGMASTER_CONFIG: dir + '/machine.json', RINGMASTER_HARNESS: dir + '/h', RINGMASTER_STATE: dir + '/state', RINGMASTER_STATE_ROOT: dir + '/state', RINGMASTER_BOARD_DIST: dist, RINGMASTER_NOTIFY: 'off' }, stdio: ['ignore', 'pipe', 'inherit'] });
const base = await new Promise((res, rej) => { let said = ''; srv.stdout.on('data', d => { said += d; const port = /localhost:(\d+)/.exec(said)?.[1]; if (port) res(`http://localhost:${port}/`); }); srv.once('exit', () => rej(new Error('server ended'))); });
const b = await chromium.launch({ executablePath: exe, headless: true });
const until = async (what, f, ms = 10000) => { for (const end = Date.now() + ms; ;) { const v = await f(); if (v) return v; if (Date.now() > end) throw new Error('never: ' + what); await new Promise(r => setTimeout(r, 60)); } };
const shot = async ({ p }, name) => { if (out && flag('--shots')) await p.screenshot({ path: path.join(out, `${name}-${before ? 'before' : 'after'}.png`) }); };
const signed = id => {
  const it = items.find(x => x.id === id);
  const got = signedPress({ project: repo, data: path.dirname(data('x')) }, { id, words: answers()[id], item: it, branch: it.branch, head: it.head }, pressKeys({ file: keyed, owner: process.getuid() }));
  assert.ok(got.ok, `${id}: ${got.why}`);
};

async function open(width, name, transport) {
  const phone = width < 500, ctx = await b.newContext({ viewport: { width, height: phone ? 844 : 900 }, isMobile: phone, hasTouch: phone, deviceScaleFactor: phone ? 2 : 1 }), p = await ctx.newPage();
  p.setDefaultTimeout(10000);
  p.on('pageerror', e => { console.error('page error', width, e); process.exitCode = 1; });
  await p.addInitScript(() => { window.asked = 0; const get = navigator.credentials.get.bind(navigator.credentials); navigator.credentials.get = o => { window.asked++; return get(o); }; });
  const cdp = await ctx.newCDPSession(p);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport, hasResidentKey: transport === 'internal', hasUserVerification: transport === 'internal', isUserVerified: true, automaticPresenceSimulation: true } });
  await p.goto(base + 'keys?mode=dark', { waitUntil: 'load' });
  await p.locator('#rm-startup').waitFor({ state: 'detached' });
  await p.getByLabel('Name').fill(name);
  await p.getByRole('button', { name: 'Add this key' }).click();
  await p.locator(`[data-key="${name}"]`).waitFor();
  return { p, cdp, width, phone, name, tap: l => (phone ? l.tap() : l.click()) };
}
const size = async (x, width, height = x.phone ? 844 : 900) => { x.width = width; await x.p.setViewportSize({ width, height }); await x.p.waitForTimeout(400); };
const load = async ({ p }, mode, search = '') => { await p.goto(`${base}?mode=${mode}${search}`, { waitUntil: 'load' }); await p.locator('#rm-startup').waitFor({ state: 'detached' }); await p.waitForTimeout(1200); };
const deckOpen = async p => (await p.locator('.fy-floating').getAttribute('data-open')) === 'true';
const openDeck = async ({ p, tap }) => { if (!(await deckOpen(p))) { await tap(p.locator('.fy-bar')); await p.waitForTimeout(900); } };
const closeDeck = async ({ p }) => { if (await deckOpen(p)) await p.keyboard.press('Escape'); await p.waitForTimeout(700); };
/** Presses an item's recommended answer on its For you card. */
async function press(x, it, slow = 500) {
  const { p } = x, front = p.locator('.fy-deck-card[data-depth="0"]');
  await openDeck(x);
  for (let i = 0; i < 9 && !(await front.innerText()).includes(it.title); i++) { await p.keyboard.press('ArrowDown'); await p.waitForTimeout(slow); }
  assert.ok((await front.innerText()).includes(it.title), `${it.id} is in front`);
  await x.tap(front.locator('button.fy-more-opt[data-letter="a"]'));
}
const FAB = '.tray-fab button';
const waiting = async ({ p }, n) => until(`${n} in the tray`, async () => (before ? await p.locator('[data-tray]').getAttribute('data-tray', { timeout: 500 }).catch(() => '') : (/^\d+/.exec(await p.locator(FAB).getAttribute('aria-label', { timeout: 500 }).catch(() => '') ?? '') ?? [''])[0]) === String(n));
const put2 = async (x, n = 2) => { for (let i = 0; i < n; i++) { await press(x, items[i]); await waiting(x, i + 1); } await closeDeck(x); if (!x.phone) await x.p.mouse.move(700, 300); };
/** For you says "Tray: N of 5" for a while after a press; the pictures are of the page at rest. */
const rest = async ({ p }) => { await until('For you’s note has gone', async () => (await p.locator('.fy-bar [data-stack-note]').count()) === 0, 20000); await p.waitForTimeout(700); };
const box = async (p, sel) => p.evaluate(s => { const e = document.querySelector(s); if (!e || getComputedStyle(e).visibility === 'hidden') return null; const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height }; }, sel);
const PLUS = '[data-fab-menu] [data-fab-trigger]';
const apart = (a, c) => Math.max(a.x - c.r, c.x - a.r, a.y - c.b, c.y - a.b);
/** The button on top at its middle, 56 by 56, inside the window, level with the + and clear of it and of For you's bar. */
async function button(x, what, plus = true) {
  const { p } = x, f = await box(p, FAB), n = await box(p, PLUS), y = await box(p, '.fy-bar'), v = p.viewportSize();
  assert.ok(f, what + ': the button is there');
  assert.deepEqual([Math.round(f.w), Math.round(f.h)], [56, 56], what);
  assert.ok(f.x >= 0 && f.r <= v.width && f.b <= v.height, `${what}: inside the window`);
  assert.ok(await p.evaluate(([x, y]) => !!document.elementFromPoint(x, y)?.closest('.tray-fab'), [f.x + 28, f.y + 28]), what + ': nothing is over it');
  if (plus) { assert.deepEqual([n.w, n.h].map(Math.round), [56, 56]); assert.ok(Math.abs(f.y - n.y) < 0.6 && f.r < n.x, `${what}: left of the + and level (${JSON.stringify([f, n])})`); }
  const gaps = { plus: plus ? n.x - f.r : null, forYou: y ? Math.round(apart(f, y) * 10) / 10 : null };
  if (y) { assert.ok(gaps.forYou >= 4, `${what}: clear of For you (${JSON.stringify([f, y])})`); if (x.phone) assert.ok(Math.abs(y.y + y.h / 2 - f.y - 28) < 1.6, `${what}: level with For you (${JSON.stringify([f, y])})`); }
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, what + ': the page is no wider than the window');
  console.log(`ok   ${what}: 56×56, gaps ${JSON.stringify(gaps)}, For you ${y ? Math.round(y.w) + ' wide' : 'not there'}`);
  return f;
}
/** The tray's own box (its panel, or a line by itself): inside the window, on top, over none of the round buttons. */
async function over(x, what, round = [FAB, PLUS, '.fy-bar']) {
  const { p } = x, t = await box(p, '.tray'), v = p.viewportSize();
  assert.ok(t.x >= 0 && t.r <= v.width && t.y >= 0 && t.b <= v.height, `${what}: inside the window (${JSON.stringify(t)})`);
  for (const s of round) { const r = await box(p, s); if (r) assert.ok(apart(t, r) >= 0, `${what}: clear of ${s} (${JSON.stringify([t, r])})`); }
  assert.ok(await p.evaluate(r => [[r.x + 24, r.y + 12], [r.r - 24, r.y + 12], [(r.x + r.r) / 2, r.b - 8]].every(([x, y]) => !!document.elementFromPoint(x, y)?.closest('.tray')), t), `${what}: nothing is over it`);
  return t;
}
const lum = c => { const [r, g, l] = c.map(v => (v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); return 0.2126 * r + 0.7152 * g + 0.0722 * l; };
async function contrast({ p }, what) {
  const [bg, fg] = await p.evaluate(s => { const c = getComputedStyle(document.querySelector(s)), k = document.createElement('canvas').getContext('2d', { willReadFrequently: true }); return [c.backgroundColor, c.color].map(v => { k.fillStyle = v; k.fillRect(0, 0, 1, 1); return [...k.getImageData(0, 0, 1, 1).data].slice(0, 3); }); }, FAB);
  const [a, c] = [lum(bg), lum(fg)].sort((m, n) => n - m), ratio = (a + 0.05) / (c + 0.05);
  assert.ok(ratio >= 3, `${what}: the check at ${ratio.toFixed(2)} to 1`);
  console.log(`ok   ${what}: the check rgb(${fg}) on rgb(${bg}), ${ratio.toFixed(2)} to 1`);
}
/** Records an element's size and strength on every frame while `act` runs. */
async function watch({ p }, sel, act) {
  await p.evaluate(s => { window.seen = []; const t0 = performance.now(), read = () => { const e = document.querySelector(s); if (e) { let o = 1; for (let n = e; n; n = n.parentElement) o *= +getComputedStyle(n).opacity; window.seen.push({ t: performance.now() - t0, w: e.getBoundingClientRect().width / e.offsetWidth, o }); } window.reading = requestAnimationFrame(read); }; read(); }, sel);
  await act();
  await p.waitForTimeout(900);
  return p.evaluate(() => { cancelAnimationFrame(window.reading); return window.seen; });
}
const active = p => p.evaluate(() => { const e = document.activeElement; return e?.closest('[data-tray-item]')?.getAttribute('data-tray-item') ?? (e?.matches('.tray-fab button') ? 'button' : e?.matches('.tray') ? 'panel' : e?.matches('.fy-bar') ? 'For you' : e?.tagName); });
const isOpen = async p => (await p.locator('.tray[data-open="true"]').count()) === 1;

async function closed(x, mode) {
  const { p, width } = x, what = `${width} ${mode}`;
  await load(x, mode);
  const none = before ? null : { bar: await box(p, '.fy-bar'), end: await p.locator('.fab-room').evaluateAll(l => l.map(e => getComputedStyle(e).paddingBottom)) };
  if (!before) assert.equal(await p.locator('.tray-fab, .tray').count(), 0, 'nothing is there with none waiting');
  await put2(x);
  if (before) { if ((await p.locator('.tray').getAttribute('data-open')) === 'true') { await x.tap(p.locator('.tray-head')); await p.waitForTimeout(400); } if (!x.phone) await p.mouse.move(700, 300); await rest(x); await p.evaluate(() => document.activeElement?.blur()); await p.waitForTimeout(500); return shot(x, `closed-${width}-${mode}`); }
  await button(x, what + ' with For you’s note');
  await rest(x);
  await p.evaluate(() => document.activeElement?.blur()); await p.waitForTimeout(500); // the keyboard unfolds For you
  await button(x, what + ' at rest');
  assert.equal(await isOpen(p), false, 'closed until pressed');
  assert.equal(await p.locator(FAB).innerText(), '', 'no number on it');
  const now = { bar: await box(p, '.fy-bar'), end: await p.locator('.fab-room').evaluateAll(l => l.map(e => getComputedStyle(e).paddingBottom)) };
  assert.deepEqual(now.end, none.end, 'the page’s end keeps the round buttons’ room and no more');
  const mid = r => [r.x + r.w / 2, r.y];
  assert.ok(mid(now.bar).every((v, i) => Math.abs(v - mid(none.bar)[i]) < 1), `For you stays where it was (${JSON.stringify([none.bar, now.bar])})`);
  await contrast(x, what);
  await shot(x, `closed-${width}-${mode}`);
  if (x.phone) return;
  // For you unfolds under a pointer and the keyboard, and ends short of the button
  await p.locator('.fy-bar').hover(); await p.waitForTimeout(700); await button(x, what + ' with For you unfolded');
  await p.mouse.move(700, 300); await p.waitForTimeout(500);
}
async function panel(x, mode) {
  const { p, width } = x, what = `${width} ${mode}`;
  if (await isOpen(p)) await p.keyboard.press('Escape');
  await x.tap(p.locator(FAB));
  await p.waitForTimeout(500);
  assert.ok(await isOpen(p));
  assert.equal(await active(p), 'panel');
  assert.match(await p.locator('.tray-head').innerText(), /2 approvals wait for your key[\s\S]*2 of 5/);
  assert.match(await p.locator('.tray-foot').innerText(), /Approve all 2 with one touch[\s\S]*a reload empties it/);
  await over(x, what + ' panel'); await button(x, what + ' under its panel');
  await shot(x, `open-${width}-${mode}`);
  const gone = async how => { await until(`closed by ${how}`, async () => (await p.locator('.tray').count()) === 0); };
  await x.tap(p.locator('.tray-x')); await gone('its X'); assert.equal(await active(p), 'button');
  await x.tap(p.locator(FAB)); await p.waitForTimeout(400); await p.keyboard.press('Escape'); await gone('Escape'); assert.equal(await active(p), 'button');
  await x.tap(p.locator(FAB)); await p.waitForTimeout(400); await x.tap(p.locator(FAB)); await gone('the button again');
  await x.tap(p.locator(FAB)); await p.waitForTimeout(400);
  if (x.phone) await p.touchscreen.tap(width / 2, 130); else await p.mouse.click(700, 60);
  await gone('a press outside');
  await p.waitForTimeout(400);
  // a link to what waits opens it there, and Take out moves the keyboard on
  await closeDeck(x);
  await p.evaluate(() => dispatchEvent(new CustomEvent('rm-open', { detail: 'D-T42m' })));
  await until('the panel is open at it', async () => (await active(p)) === 'D-T42m' && isOpen(p));
  assert.equal(await deckOpen(p), false, 'For you stays closed');
  await x.tap(p.locator('[data-tray-item="D-T42m"]').getByRole('button', { name: /Take out/ })); await waiting(x, 1);
  assert.equal(await active(p), 'D-T41m');
  await x.tap(p.locator('[data-tray-item="D-T41m"]').getByRole('button', { name: /Take out/ }));
  await until('the panel and the button have gone', async () => (await p.locator('.tray, .tray-fab').count()) === 0);
  assert.equal(await active(p), 'For you');
  assert.equal(await p.evaluate(() => window.asked), 0, 'no touch was asked');
  console.log(`ok   ${what}: opens and closes in each way, a link opens it at its item, and the last Take out ends it`);
}
/** Over an idea's open chat, where there is no For you: on the phone no + either, and with the keyboard up. */
async function chat(x, width, height) {
  const { p } = x, what = `${width} over a chat`, plus = !x.phone;
  await size(x, width, height);
  await load(x, 'light', '&idea=Q41');
  await put2(x);
  await x.tap(p.locator('[data-view-switch]').getByRole('tab', { name: 'Ideas' })); await p.locator('.chat-pane').first().waitFor(); await p.waitForTimeout(1500);
  if (x.phone) await until('the chat is in view', () => p.evaluate(() => document.documentElement.hasAttribute('data-chat-in-view')));
  assert.equal(await p.locator('.fy-bar').count(), 0);
  const low = await button(x, what, plus);
  // what a hand or an eye needs there: the message box, its controls, the arrows, the last message
  const parts = await p.evaluate(() => ['[data-chat-composer]', '[data-chat-composer] textarea', '.chat-jumps', '.chat-foot', ...[...document.querySelectorAll('[data-chat-composer] button')].map(b => b)].flatMap(s => { const e = typeof s === 'string' ? document.querySelector(s) : s; if (!e) return []; const r = e.getBoundingClientRect(); return r.width ? [{ name: typeof s === 'string' ? s : s.getAttribute('aria-label') ?? s.textContent, x: r.left, y: r.top, r: r.right, b: r.bottom }] : []; }));
  for (const r of parts) assert.ok(apart(low, r) >= 4, `${what}: clear of ${r.name} (${JSON.stringify([low, r])})`);
  assert.ok(parts.length > 2, 'the message box was measured');
  await p.evaluate(() => scrollTo(0, document.documentElement.scrollHeight)); await p.waitForTimeout(500);
  const last = await p.evaluate(() => [...document.querySelectorAll('.chat-pane p')].filter(e => !e.closest('.chat-foot') && e.offsetWidth).at(-1)?.getBoundingClientRect().bottom ?? null);
  console.log(`     ${what}: the chat's last line ends at ${last && Math.round(last)}, the button starts at ${Math.round(low.y)}; measured ${parts.map(r => r.name).join(', ')}`);
  if (x.phone) {
    assert.ok(last !== null && last <= low.y + 1, `${what}: the last line ends above it`);
    await p.evaluate(() => document.documentElement.style.setProperty('--rm-keyboard', '300px')); await p.waitForTimeout(400);
    assert.equal(Math.round(low.y - (await box(p, FAB)).y), 300, 'it goes up with the keyboard');
    await p.evaluate(() => document.documentElement.style.removeProperty('--rm-keyboard')); await p.waitForTimeout(400);
  }
  await x.tap(p.locator(FAB)); await p.waitForTimeout(500); await over(x, what + ' panel', x.phone ? [FAB, '.chat-foot'] : [FAB, PLUS]);
  await x.tap(p.locator('.tray-x')); await until('closed', async () => (await p.locator('.tray').count()) === 0);
}
/** A sixth press's line with the panel closed: over the round buttons, and over a document's foot, which hides those. */
async function foot(x) {
  const { p } = x;
  await size(x, 390);
  await load(x, 'light', `&tab=knowledge&doc=${DOC}`);
  await put2(x, 5);
  await press(x, items[5]); await p.locator('.tray-notes').waitFor(); await closeDeck(x);
  assert.equal(await isOpen(p), false);
  await over(x, '390 a line with the panel closed'); await button(x, '390 under a line', !!(await box(p, PLUS)));
  assert.match(await p.locator('.tray-notes').innerText(), /holds 5 approvals/);
  const spot = await p.evaluate(() => { const li = document.querySelector('[data-doc-rule="after-ten-moves"]'); li.scrollIntoView({ block: 'center' }); const r = li.getBoundingClientRect(); return [r.left + 40, r.top + 14]; });
  await p.waitForTimeout(400); await p.touchscreen.tap(...spot); await p.locator('.rm-doc-foot[data-phone]').waitFor(); await p.waitForTimeout(500);
  assert.equal(await box(p, FAB), null, 'the button hides with the others over the foot');
  for (const k of ['0px', '300px']) {
    await p.evaluate(v => document.documentElement.style.setProperty('--rm-keyboard', v), k); await p.waitForTimeout(300);
    const f = await box(p, '.rm-doc-foot'), t = await over(x, `390 a line over a document’s foot, keyboard ${k}`, []);
    assert.ok(t.b <= f.y + 1, `the line ends above the foot (${JSON.stringify([t, f])})`);
  }
  await p.evaluate(() => document.documentElement.style.removeProperty('--rm-keyboard'));
  // the send box in that foot: a rule longer than the two lines it quotes, then words that take it to its tallest
  await x.tap(p.locator('.rm-doc-foot button', { hasText: /^Ask$/ })); await p.locator('[data-rule-box="ask"]').waitFor(); await p.waitForTimeout(500);
  assert.ok(await p.locator('.rm-doc-quote').evaluate(e => e.scrollHeight > e.clientHeight + 4), 'the quote is cut at two lines');
  const lines = ['How far does it look ahead?', 'Does it count a move', 'that was taken back,', 'or one that lit a lamp', 'and put it out again?', 'And after a hint?', 'One more line.'], heights = [];
  const typed = p.locator('[data-rule-box] textarea');
  /** The line stands on the foot, and nothing in the box or the line is under anything else at its middle. */
  const above = async what => {
    const f = await box(p, '.rm-doc-foot'), t = await over(x, what, ['.rm-doc-foot']), gap = Math.round((f.y - t.b) * 10) / 10;
    assert.ok(gap >= 8 && gap <= 16, `${what}: just over the foot (${JSON.stringify([t, f])})`);
    const hidden = await p.evaluate(() => ['.rm-doc-foot [aria-label="Never mind"]', '.rm-doc-quote', '[data-rule-box] textarea', '[data-rule-box] [aria-label="Send the ask"]', '.tray-notes .notice-x'].filter(s => { const e = document.querySelector(s), r = e?.getBoundingClientRect(), hit = r && document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return !hit || !(e.contains(hit) || (hit.contains(e) && !hit.closest('.tray'))); }));
    assert.deepEqual(hidden, [], `${what}: nothing is covered`);
    const cut = await p.evaluate(() => { const e = document.querySelector('.tray-notes > div'); return e.scrollHeight - e.clientHeight; });
    heights.push(Math.round(f.h));
    console.log(`     ${what}: the foot ${Math.round(f.h)} px tall, the line ${Math.round(t.h)} tall and ${gap} over it, its top at ${Math.round(t.y)}${cut > 1 ? `, ${cut} px of it to scroll to` : ''}`);
  };
  for (const n of [0, 1, 3, 5, 7]) { await typed.fill(lines.slice(0, n).join('\n')); await p.waitForTimeout(250); await above(`390 over the send box, ${n} lines typed`); if (n === 3) await shot(x, 'sendbox-390-light'); }
  assert.ok(heights[3] > heights[1] + 40, `the box grew (${heights})`);
  for (const [w, h, k] of [[390, 844, 300], [390, 844, 336], [320, 693, 260]]) {
    await size(x, w, h); await p.evaluate(v => document.documentElement.style.setProperty('--rm-keyboard', v), k + 'px'); await p.waitForTimeout(400);
    await above(`${w} by ${h} over the tallest send box, keyboard ${k}`);
  }
  await p.evaluate(() => document.documentElement.style.removeProperty('--rm-keyboard')); await size(x, 390);
  await x.tap(p.getByLabel('Never mind')); await p.locator('.rm-doc-foot').waitFor({ state: 'detached' }); await p.waitForTimeout(500);
  assert.equal(await p.evaluate(() => document.documentElement.style.getPropertyValue('--rm-doc-foot-h')), '');
  await over(x, '390 the line once the foot has gone'); assert.equal(await p.locator('.tray-notes').count(), 1);
  console.log('ok   390: a line shows with the panel closed, over the round buttons and over a document’s foot and its send box, keyboard up too');
}
async function motion(x) {
  const { p } = x, small = f => Math.min(...f.map(s => s.w)), weak = f => Math.min(...f.map(s => s.o));
  for (const how of ['no-preference', 'reduce']) {
    await p.emulateMedia({ reducedMotion: how });
    await load(x, 'light');
    await openDeck(x);
    const came = await watch(x, FAB, async () => { await press(x, items[0]); await waiting(x, 1); await closeDeck(x); }), opened = await watch(x, '.tray', () => x.tap(p.locator(FAB)));
    const line = `${x.width} ${how}: the button from ${small(came).toFixed(2)} of its size and ${weak(came).toFixed(2)} strength, the panel from ${small(opened).toFixed(2)} and ${weak(opened).toFixed(2)}`;
    assert.ok(weak(came) < 0.5 && weak(opened) < 0.5, line);
    if (how === 'reduce') assert.ok(small(came) > 0.99 && small(opened) > 0.99, line); else assert.ok(small(came) < 0.9 && small(opened) < 0.95, line);
    const settled = f => f.find((s, i) => f.slice(i).every(e => e.w > 0.99 && e.o > 0.98)).t - f[0].t;
    console.log(`ok   ${line}; the panel is still after ${Math.round(settled(opened))} ms`);
    // closing: which frames still show it, and whether Approve could be pressed in them
    const shut = await p.evaluate(() => new Promise(done => {
      const t = document.querySelector('.tray'), r = t.querySelector('.tray-foot button').getBoundingClientRect(), seen = [], t0 = performance.now();
      const read = () => { if (!t.isConnected) return done(seen); seen.push({ t: Math.round(performance.now() - t0), o: +getComputedStyle(t).opacity, hit: !!document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest('.tray') }); requestAnimationFrame(read); };
      t.querySelector('.tray-x').click(); requestAnimationFrame(read);
    }));
    const late = shut.filter(s => s.hit).at(-1)?.t ?? 0;
    assert.ok(shut.length > 2 && late <= 34, `the closing panel takes no press after its first frames (${JSON.stringify(shut)})`);
    console.log(`ok   ${x.width} ${how}: closing, shown for ${shut.at(-1).t} ms, pressable for ${late} ms of them`);
  }
  await p.emulateMedia({ reducedMotion: null });
}
async function sends(x) {
  const { p } = x;
  await size(x, 390);
  await load(x, 'light');
  await put2(x);
  ask(items.map(i => (i.id === 'D-T42m' ? { ...i, q: 'T42 passed its review, with one finding left open.' } : i)));
  await x.tap(p.locator(FAB));
  await p.locator('[data-tray-item="D-T42m"][data-stale]').waitFor();
  const shown = await p.locator('[data-tray-item]:not([data-stale]) [data-tray-words]').allInnerTexts();
  await x.tap(p.locator('.tray-foot button'));
  await until('one answered', () => Object.keys(answers()).length === 1);
  assert.deepEqual(Object.entries(answers()).map(([k, v]) => [k, `“${v}”`]), [['D-T41m', shown[0]]]); signed('D-T41m');
  await until('the button has gone and the line stays', async () => (await p.locator('.tray-fab').count()) === 0 && (await p.locator('.tray-notes').count()) === 1);
  assert.equal(await p.locator('.tray-list, .tray-head').count(), 0, 'nothing but the line');
  assert.match(await p.locator('.tray-notes').innerText(), /T42[\s\S]*wasn’t sent[\s\S]*changed/);
  await rest(x); await over(x, '390 a line with an empty tray');
  await shot(x, 'unsent-390-light');
  await x.tap(p.locator('.notice-x')); await until('dismissed', async () => (await p.locator('.tray').count()) === 0);
  ask(items);
  await p.waitForTimeout(800);
  for (const [i, it] of items.slice(2, 4).entries()) { await press(x, it); await waiting(x, i + 1); }
  await closeDeck(x); await x.tap(p.locator(FAB)); await p.waitForTimeout(400); await x.tap(p.locator('.tray-foot button'));
  await until('two more answered', () => Object.keys(answers()).length === 3); for (const it of items.slice(2, 4)) signed(it.id);
  await until('the panel and the button have gone', async () => (await p.locator('.tray, .tray-fab').count()) === 0);
  assert.equal(await active(p), 'For you');
  assert.equal(await p.evaluate(() => window.asked), 2, 'one touch for each send');
  console.log('ok   390: the changed one is left out and said with nothing left to approve; then two signed with one touch, and the button goes');
}
async function clip(x) {
  const { p, cdp } = x, frames = [], beat = ms => p.waitForTimeout(ms);
  await load(x, 'dark');
  const read = f => { frames.push({ data: f.data, at: f.metadata.timestamp }); void cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }); };
  cdp.on('Page.screencastFrame', read);
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 95, everyNthFrame: 1 });
  await beat(700);
  await openDeck(x); await beat(500); await press(x, items[0]); await waiting(x, 1); await beat(700); await closeDeck(x); await beat(1300);
  await x.tap(p.locator(FAB)); await beat(1500);
  await x.tap(p.locator('[data-tray-item]').getByRole('button', { name: /Take out/ })); await beat(1300);
  await openDeck(x); await beat(400); await press(x, items[2], 700); await waiting(x, 1); await beat(700); await closeDeck(x); await beat(1000);
  await x.tap(p.locator(FAB)); await beat(1300); await x.tap(p.locator('.tray-foot button'));
  await until('it is answered', () => Object.keys(answers()).length === 1); await until('the button has gone', async () => (await p.locator('.tray, .tray-fab').count()) === 0); await beat(1500);
  await cdp.send('Page.stopScreencast'); cdp.off('Page.screencastFrame', read);
  signed('D-T43m');
  const end = Date.now() / 1000, list = frames.map((f, i) => { const n = path.join(dir, `f${i}.jpg`); fs.writeFileSync(n, Buffer.from(f.data, 'base64')); return `file '${n}'\nduration ${Math.max(0.001, (frames[i + 1]?.at ?? Math.min(end, f.at + 1)) - f.at).toFixed(4)}`; });
  fs.writeFileSync(path.join(dir, 'list.txt'), list.join('\n') + `\nfile '${path.join(dir, `f${frames.length - 1}.jpg`)}'\n`);
  execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', path.join(dir, 'list.txt'), '-vf', 'fps=60,scale=trunc(iw/2)*2:trunc(ih/2)*2', '-c:v', 'libx264', '-crf', '17', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', path.join(out ?? dir, 'approvals-390-dark.mp4')]);
  console.log(`ok   the clip: ${frames.length} frames, ${(frames.at(-1).at - frames[0].at).toFixed(1)} s`);
}
try {
  const pages = [await open(1440, 'USB key', 'usb'), await open(390, 'Phone', 'internal')], [{ p }, phone] = pages;
  await p.locator('[data-key="Phone"]').waitFor();
  for (const x of pages) await p.locator(`[data-key="${x.name}"] label`).click();
  const command = await until('both keys on the command', async () => { const t = await p.locator('[data-save-command]').innerText().catch(() => ''); return /USB key[\s\S]*Phone/.test(t) && t; });
  put(keyed, JSON.parse(/<<'EOF'[^\n]*\n([\s\S]*)\nEOF/.exec(command)[1])); fs.chmodSync(keyed, 0o644);
  await until('both saved', async () => (await p.getByText('· saved').count()) === 2);
  // these only read the queue, so both widths go at once; the parts after them, one at a time
  if (part('closed')) await Promise.all(pages.map(async x => { for (const mode of ['light', 'dark']) { await closed(x, mode); if (!before) await panel(x, mode); } }));
  if (!before && part('narrow')) {
    await size(phone, 320, 693); await closed(phone, 'light');
    // with a phone's safe areas, and its panel, at the narrowest
    await phone.tap(phone.p.locator(FAB)); await phone.p.waitForTimeout(500); await over(phone, '320 panel'); await phone.p.keyboard.press('Escape');
    await phone.cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 59, bottom: 34 } }); await phone.p.waitForTimeout(400);
    await button(phone, '320 with safe areas'); await phone.tap(phone.p.locator(FAB)); await phone.p.waitForTimeout(500); assert.ok((await over(phone, '320 panel with safe areas')).y >= 59);
    await phone.cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 0, bottom: 0 } });
  }
  if (!before && part('chat')) await Promise.all([(async () => { await chat(phone, 390, 844); await chat(phone, 320, 693); })(), (async () => { await chat(pages[0], 1440, 900); await chat(pages[0], 1024, 768); })()]);
  if (!before && part('foot')) await foot(phone);
  if (!before && part('motion')) { await size(phone, 390); for (const x of pages) await motion(x); }
  if (!before && part('sends')) await sends(phone);
  if (flag('--clip')) await clip(phone);
  console.log('live ok');
} catch (e) { process.exitCode = 1; console.error('FAIL', e.stack.split('\n').slice(0, 12).join(' | ')); }
finally { await b.close(); srv.kill(); fs.rmSync(dir, { recursive: true, force: true }); }
