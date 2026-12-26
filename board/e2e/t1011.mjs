#!/usr/bin/env node
// T1011's live check and captures: the real board server over a scratch project, Chromium's virtual authenticator as the
// designer's key, at 1440 and 390, dark and light. Approvals go into the tray with no touch asked, a sixth is refused, a
// reload empties it, a changed question is left out alone, and one touch signs the rest: each has its own signed press.
//   node board/e2e/t1011.mjs <built board/dist> [--before] [--only=room|frames|sends] [--shots=<regex>]   (board/e2e/t1011-pc.sh)
// --shots: takes only the pictures whose name matches; every check runs all the same.
// --only: one of its three parts, each on its own board, so they can run side by side; all three without it.
// --before: main's page with the same question in front, just before the press; and a phone's column scrolled to its end.
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { pressKeys, signedPress } from '../../core/press-sign.mjs';

const before = process.argv.includes('--before'), shots = new RegExp(process.argv.find(a => a.startsWith('--shots='))?.slice(8) ?? '');
const only = process.argv.find(a => a.startsWith('--only='))?.slice(7), part = name => !only || only === name;
const dist = path.resolve(process.argv[2] ?? 'board/dist'), root = path.resolve(new URL('../..', import.meta.url).pathname), out = process.env.HEAVY_OUT;
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 't1011-live-'))), repo = path.join(dir, 'proj'), data = rel => path.join(repo, '.ringmaster', rel), keyed = path.join(dir, 'etc/press-keys.json');
const put = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v, null, 2)); };
const answers = () => { try { return JSON.parse(fs.readFileSync(data('decisions-answers.json'), 'utf8')); } catch { return {}; } };
const at = new Date(Date.now() - 600_000).toISOString();
const merge = (n, title, branch) => ({ id: `D-T${n}m`, title, q: `T${n} passed its review.`, rec: 'Merge', options: ['Merge', 'Hold'], branch, head: `${n}123456789abcdef0123456789abcdef01234567`.slice(0, 40), asked: at });
const items = [
  merge(41, 'Merge T41: the header keeps its height?', 'feature/t41-header-height'),
  merge(42, 'Merge T42: a done card shows which release it shipped in, and links to that release’s notes?', 'feature/t42-done-card-release-link'),
  { id: 'D-floor', title: 'Codex is at 92% of its week: keep starting its members?', q: 'Its week resets on Monday.', rec: 'Yes, up to 97%', options: ['Yes, up to 97%', 'No'], touch: 'allowance', asked: at },
  merge(44, 'Merge T44: search finds archived ideas?', 'feature/t44-search-archived'),
  merge(45, 'Merge T45: the phone’s menu closes on a swipe?', 'feature/t45-menu-swipe'),
  merge(46, 'Merge T46: Metrics loads in half the time?', 'feature/t46-metrics-load'),
];
put(data('config.json'), { name: 'proj' });
const ask = list => put(data('decisions.json'), { decide: list, look: [], run: [] });
ask(items);
put(data('team-status.json'), { updated: at, people: [{ who: 'PM', now: 'Reading reports', since: at, next: [] }], done: [] });
const queued = [{ id: 'T9', text: 'A task in the queue', at }];
put(data('next.json'), queued);
put(data('todo.json'), []);
put(path.join(dir, 'machine.json'), { designer: 'Sam', projects: [repo] });
fs.mkdirSync(path.dirname(keyed)); fs.chmodSync(path.dirname(keyed), 0o755);

const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('RINGMASTER_') && k !== 'INVOCATION_ID'));
const srv = spawn('node', [path.join(root, 'test/helpers/keyed-board.mjs'), keyed], { env: { ...env, RINGMASTER_CONFIG: dir + '/machine.json', RINGMASTER_HARNESS: dir + '/h', RINGMASTER_STATE: dir + '/state', RINGMASTER_STATE_ROOT: dir + '/state', RINGMASTER_BOARD_DIST: dist }, stdio: ['ignore', 'pipe', 'inherit'] });
const base = await new Promise((res, rej) => { let said = ''; srv.stdout.on('data', d => { said += d; const port = /localhost:(\d+)/.exec(said)?.[1]; if (port) res(`http://localhost:${port}/`); }); srv.once('exit', () => rej(new Error('server ended'))); });
const b = await chromium.launch({ executablePath: exe, headless: true });
const until = async (what, f, ms = 10000) => { for (const end = Date.now() + ms; ;) { const v = await f(); if (v) return v; if (Date.now() > end) throw new Error('never: ' + what); await new Promise(r => setTimeout(r, 100)); } };
const shot = async (p, name) => { if (out && (shots.test(name) || name.startsWith('fail-'))) await p.screenshot({ path: path.join(out, name + '.png') }); };
const project = { project: repo, data: path.dirname(data('x')) };
const signed = id => {
  const it = JSON.parse(fs.readFileSync(data('decisions.json'), 'utf8')).decide.find(x => x.id === id) ?? items.find(x => x.id === id), words = answers()[id];
  const got = signedPress(project, { id, words, item: it, branch: it.branch, head: it.head }, pressKeys({ file: keyed, owner: process.getuid() }));
  assert.ok(got.ok, `${id}: ${got.why}`);
};

async function open(width, name, transport) {
  const phone = width < 500, ctx = await b.newContext({ viewport: { width, height: phone ? 844 : 900 }, isMobile: phone, hasTouch: phone, deviceScaleFactor: phone ? 2 : 1 }), p = await ctx.newPage();
  p.setDefaultTimeout(10000);
  p.on('pageerror', e => { console.error('page error', width, e); process.exitCode = 1; });
  // how many touches the page asked for
  await p.addInitScript(() => { window.asked = 0; const get = navigator.credentials.get.bind(navigator.credentials); navigator.credentials.get = o => { window.asked++; return get(o); }; });
  const cdp = await ctx.newCDPSession(p);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport, hasResidentKey: transport === 'internal', hasUserVerification: transport === 'internal', isUserVerified: true, automaticPresenceSimulation: true } });
  await p.goto(base + 'keys?mode=dark', { waitUntil: 'load' });
  await p.locator('#rm-startup').waitFor({ state: 'detached' });
  await p.getByLabel('Name').fill(name);
  await p.getByRole('button', { name: 'Add this key' }).click();
  await p.locator(`[data-key="${name}"]`).waitFor();
  const tap = async l => { await (phone ? l.tap() : l.click()); };
  return { p, width, phone, name, tap };
}
const load = async ({ p }, mode) => { await p.goto(`${base}?mode=${mode}`, { waitUntil: 'load' }); await p.locator('#rm-startup').waitFor({ state: 'detached' }); await p.waitForTimeout(1200); };
const openDeck = async ({ p, tap }) => { if ((await p.locator('.fy-floating').getAttribute('data-open')) !== 'true') { await tap(p.locator('.fy-bar')); await p.waitForTimeout(900); } };
const closeDeck = async ({ p }) => { if ((await p.locator('.fy-floating').getAttribute('data-open')) === 'true') await p.keyboard.press('Escape'); await p.waitForTimeout(700); };
/** Brings an item's For you card to the front. */
async function bring(x, it) {
  const { p } = x, front = p.locator('.fy-deck-card[data-depth="0"]');
  await openDeck(x);
  for (let i = 0; i < 9 && !(await front.innerText()).includes(it.title); i++) { await p.keyboard.press('ArrowDown'); await p.waitForTimeout(500); }
  assert.ok((await front.innerText()).includes(it.title), `${it.id} is in front`);
  return front;
}
/** Presses an item's recommended answer on its For you card. */
async function press(x, it) {
  const front = await bring(x, it);
  await x.tap(front.locator('button.fy-more-opt[data-letter="a"]'));
}
const waiting = async (x, n) => until(`${n} in the tray`, async () => (await x.p.locator('[data-tray]').getAttribute('data-tray').catch(() => null)) === String(n));
const openTray = async ({ p, tap }) => { const t = p.locator('.tray'); if ((await t.getAttribute('data-open')) !== 'true') { await tap(t.locator('.tray-head')); await p.waitForTimeout(400); } };
const foldTray = async ({ p, tap }) => { const t = p.locator('.tray'); if ((await t.getAttribute('data-open')) === 'true') { await tap(t.locator('.tray-head')); await p.waitForTimeout(400); } };
/** What must hold in every frame: the tray inside the window, its button in view, nothing wider than the page. */
async function fits({ p, width }) {
  const box = await p.locator('.tray').boundingBox(), go = await p.locator('.tray-foot button').boundingBox(), view = p.viewportSize();
  assert.ok(box.x >= 0 && box.x + box.width <= width && box.y >= 0 && box.y + box.height <= view.height, `the tray fits (${JSON.stringify(box)})`);
  assert.ok(go.y + go.height <= view.height && go.y >= box.y, 'its button is in view');
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, 'the page is no wider than the window');
}
/** Each row's Take out sits on its question's first line, and the answer follows the question at one distance, however long. */
async function rows(x) {
  const got = await x.p.evaluate(() => [...document.querySelectorAll('.tray-line')].map(l => {
    const [q, words] = l.querySelectorAll(':scope > p'), b = l.querySelector('button').getBoundingClientRect(), r = q.getBoundingClientRect();
    return { gap: words.getBoundingClientRect().top - r.bottom, off: b.top + b.height / 2 - r.top - parseFloat(getComputedStyle(q).lineHeight) / 2 };
  }));
  assert.ok(got.length && got.every(r => Math.abs(r.gap - got[0].gap) < 1 && r.gap < 8 && Math.abs(r.off) < 3), 'the rows line up: ' + JSON.stringify(got));
}
/** The arrow over the list's edge shows while there is more below and goes at the end; `more`: whether there must be some. */
async function hint({ p }, more) {
  const list = p.locator('.tray-list'), arrow = p.locator('.tray-more');
  const to = async end => { await list.evaluate((el, e) => { el.scrollTop = e ? el.scrollHeight : 0; }, end); await p.waitForTimeout(500); };
  const shows = async () => Number(await arrow.evaluate(el => getComputedStyle(el).opacity));
  await to(false);
  const below = await list.evaluate(el => el.scrollHeight - el.clientHeight);
  if (more !== undefined) assert.equal(below > 1, more, `the list ${more ? 'has' : 'has no'} more below (${below}px)`);
  assert.equal(await shows(), below > 1 ? 1 : 0, `the arrow with ${below}px below`);
  await to(true);
  assert.equal(await shows(), 0, 'no arrow at the end');
  const last = await list.evaluate(el => { const r = el.lastElementChild.getBoundingClientRect(), b = el.getBoundingClientRect(); return r.bottom - b.bottom; });
  assert.ok(last <= 1, `the end shows the last line whole (${last})`);
  await to(false);
}
/** The phone's columns with more cards than fit, scrolled to their end: the folded tray lies over none of the last one. */
async function room(x, name) {
  const { p } = x;
  put(data('next.json'), [...queued, ...Array.from({ length: 13 }, (_, i) => ({ id: `T${60 + i}`, text: `A card for later, number ${i + 1}`, at }))]);
  await load(x, 'light');
  const view = async name => { await x.tap(p.locator('[data-flow-switch]').getByRole('tab', { name })); await p.waitForTimeout(900); };
  await view('Kanban'); // the columns are behind the map until then
  await x.tap(p.locator('[data-pills] button').filter({ hasText: /Queued/ }).first());
  await p.waitForTimeout(900);
  if (!before) { await press(x, items[0]); await waiting(x, 1); await closeDeck(x); await foldTray(x); }
  const end = await until('a column longer than the window', () => p.evaluate(() => {
    const seen = r => r.width > 0 && r.height > 0 && r.left >= 0 && r.right <= innerWidth + 1;
    for (const box of document.querySelectorAll('.fab-room')) {
      let el = box; while (el && el !== document.documentElement && !(/auto|scroll/.test(getComputedStyle(el).overflowY) && el.scrollHeight > el.clientHeight + 1)) el = el.parentElement;
      if (!el || el.scrollHeight <= el.clientHeight + 1 || !seen(box.getBoundingClientRect())) continue;
      el.scrollTop = el.scrollHeight;
      const b = box.getBoundingClientRect(), last = b.bottom - parseFloat(getComputedStyle(box).paddingBottom), t = document.querySelector('.tray')?.getBoundingClientRect().top ?? null;
      return { last, tray: t, scrolled: el.scrollTop };
    }
    return null;
  }));
  await p.waitForTimeout(700);
  assert.ok(end.scrolled > 0, 'the column scrolled');
  if (!before) assert.ok(end.tray !== null && end.last <= end.tray, `the last card ends above the folded tray (${JSON.stringify(end)})`);
  await shot(p, name);
  put(data('next.json'), queued);
  await p.evaluate(() => scrollTo(0, 0));
  await view('Flow');
  console.log(`ok   390 light: a column's end ${JSON.stringify(end)}`);
}
/** Which row of the tray has the keyboard, by its key. */
const focused = p => p.evaluate(() => document.activeElement?.closest('[data-tray-item]')?.getAttribute('data-tray-item') ?? null);
async function frames(x, mode) {
  const { p, width } = x, name = n => `${n}-${width}-${mode}`;
  await load(x, mode);
  if (before) {
    await bring(x, items[0]);
    await p.waitForTimeout(700);
    await shot(p, name('tray-1') + '-before');
    return;
  }
  for (const [i, it] of items.slice(0, 5).entries()) {
    await press(x, it);
    await waiting(x, i + 1);
    if (![1, 3, 5].includes(i + 1)) continue;
    await closeDeck(x);
    if (x.phone && i === 0) { assert.equal(await p.locator('.tray').getAttribute('data-open'), 'false'); await shot(p, name('folded')); }
    await openTray(x);
    await fits(x);
    await rows(x);
    await hint(x);
    // five in a short window have more below, on the phone too
    if (i === 4) { await p.setViewportSize({ width, height: 600 }); await p.waitForTimeout(400); await fits(x); await hint(x, true); await p.setViewportSize({ width, height: x.phone ? 844 : 900 }); await p.waitForTimeout(400); }
    await shot(p, name(`tray-${i + 1}`) + '-after');
    if (x.phone) await foldTray(x);
  }
  await press(x, items[5]);
  await p.locator('.tray-notes').waitFor();
  await closeDeck(x);
  await openTray(x);
  await fits(x);
  assert.match(await p.locator('.tray-notes').innerText(), /holds 5 approvals/);
  assert.equal(await p.locator('[data-tray]').getAttribute('data-tray'), '5');
  // the refusal's words leave the phone's list more below, at its own height
  await hint(x, x.phone);
  await shot(p, name('sixth') + '-after');
  assert.equal(await p.evaluate(() => window.asked), 0, 'no touch was asked');
  assert.deepEqual(answers(), {}, 'nothing was sent');
  console.log(`ok   ${width} ${mode}: five wait with no touch asked, a sixth is refused, the arrow shows only while there is more below, nothing sent`);
}
try {
  const pages = [await open(1440, 'USB key', 'usb'), await open(390, 'Phone', 'internal')], [{ p }] = pages;
  await p.locator('[data-key="Phone"]').waitFor();
  for (const x of pages) await p.locator(`[data-key="${x.name}"] label`).click();
  const command = await until('both keys on the command', async () => { const t = await p.locator('[data-save-command]').innerText().catch(() => ''); return /USB key[\s\S]*Phone/.test(t) && t; });
  put(keyed, JSON.parse(/<<'EOF'[^\n]*\n([\s\S]*)\nEOF/.exec(command)[1])); fs.chmodSync(keyed, 0o644);
  await until('both saved', async () => (await p.getByText('· saved').count()) === 2);
  // on its own first, since it fills the queue; then both widths at once, which only read
  if (part('room')) await room(pages[1], `room-390-light-${before ? 'before' : 'after'}`);
  if (part('frames')) await Promise.all(pages.map(async x => { for (const mode of ['light', 'dark']) await frames(x, mode); }));
  if (!before && part('sends')) {
    if (!part('frames')) { await load(pages[0], 'dark'); for (const [i, it] of items.slice(0, 5).entries()) { await press(pages[0], it); await waiting(pages[0], i + 1); } await closeDeck(pages[0]); }
    // the computer: one taken out, one question changed while it waited: it is left out alone and one touch signs the rest
    const [desk, phone] = pages, note = desk.p.locator('.tray-notes');
    await desk.tap(desk.p.locator('[data-tray-item="D-T45m"]').getByRole('button', { name: /Take out/ }));
    await waiting(desk, 4);
    await until('the keyboard is on the last row left', async () => (await focused(desk.p)) === 'D-T44m');
    ask(items.map(it => (it.id === 'D-T44m' ? { ...it, q: 'T44 passed its review, with one finding left open.' } : it)));
    await desk.p.locator('[data-tray-item="D-T44m"][data-stale]').waitFor();
    assert.match(await desk.p.locator('.tray-foot button').innerText(), /^Approve 3 with one touch/);
    await desk.tap(desk.p.locator('.tray-foot button'));
    await until('three answered', () => Object.keys(answers()).length === 3);
    await note.waitFor();
    assert.deepEqual(Object.keys(answers()).sort(), ['D-T41m', 'D-T42m', 'D-floor'].sort());
    for (const id of Object.keys(answers())) signed(id);
    assert.equal(await desk.p.evaluate(() => window.asked), 1);
    assert.match(await note.innerText(), /T44[\s\S]*The question has changed since this page showed it/);
    await desk.p.waitForTimeout(500);
    await shot(desk.p, 'changed-1440-dark');
    console.log('ok   1440: three signed with one touch; the changed one left out alone, said in the tray');
    // the phone: a reload empties the tray; then two more with its own passkey, from the open tray
    await load(phone, 'dark');
    assert.equal(await phone.p.locator('.tray').count(), 0);
    for (const [i, id] of ['D-T45m', 'D-T46m'].entries()) { await press(phone, items.find(x => x.id === id)); await waiting(phone, i + 1); }
    await closeDeck(phone);
    await openTray(phone);
    await phone.tap(phone.p.locator('.tray-foot button'));
    await until('two more answered', () => Object.keys(answers()).length === 5);
    for (const id of ['D-T45m', 'D-T46m']) signed(id);
    assert.equal(await phone.p.evaluate(() => window.asked), 1);
    await until('the tray is gone', async () => (await phone.p.locator('.tray').count()) === 0);
    console.log('ok   390: a reload emptied the tray; then two signed with one touch');
    // one tray, at the bare address and by the project's name, across a switch; and a link to what waits opens the tray at it
    const other = path.join(dir, 'other'), go = async (to, name) => {
      await phone.p.evaluate(n => { const u = new URL(location.href); u.searchParams.set('project', n); history.pushState(null, '', u); dispatchEvent(new PopStateEvent('popstate')); }, to);
      await until(`${name} is shown`, async () => (await phone.p.locator('.tray').count()) === (name === 'other' ? 0 : 1));
    };
    put(path.join(other, '.ringmaster/config.json'), { name: 'other' });
    put(path.join(dir, 'machine.json'), { designer: 'Sam', projects: [repo, other] });
    await load(phone, 'dark');
    assert.equal(new URL(phone.p.url()).searchParams.get('project'), null);
    await press(phone, items[3]); await waiting(phone, 1); await closeDeck(phone);
    await go('other', 'other'); await go('proj', 'proj');
    await foldTray(phone);
    await phone.p.evaluate(() => dispatchEvent(new CustomEvent('rm-open', { detail: 'D-T44m' })));
    await until('the tray is open at it', async () => (await focused(phone.p)) === 'D-T44m');
    console.log('ok   390: the bare address and the name share one tray; a link to what waits opens it there');
  }
  console.log('live ok');
} catch (e) { process.exitCode = 1; console.error('FAIL', e.stack.split('\n').slice(0, 10).join(' | ')); for (const [i, c] of b.contexts().entries()) for (const p of c.pages()) await shot(p, `fail-${i}`).catch(() => {}); }
finally { await b.close(); srv.kill(); fs.rmSync(dir, { recursive: true, force: true }); }
