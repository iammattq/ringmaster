// T866: Ideas in two panels. Run from board/ on the PC (t866-pc.sh, which builds main's board and this one).
// `--before` (FIXTURE_DIST: main's build) takes the before frames alone: main's Ideas on open, an idea picked, its
// "Where it is", its Done section, its phone list. After: the same places as they are now, <frame>-<width>-<mode>-after.png.
// swipe-402-light-{before,after}.png: the phone, a finger drawn from the chat to its neighbour, in frames side by side.
// After alone, the checks jsdom can't make (`--check`: these, no pictures): the keyboard on This idea, the panel over the
// phone's composer, a dialog opened from it, the swipe, and the widths from 1024 to 1440.
// `--shots open,list-402`: only the frames whose name starts with one of these.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import { chromium } from 'playwright-core';

const out = process.env.HEAVY_OUT, before = process.argv.includes('--before'), side = before ? 'before' : 'after', check = process.argv.includes('--check');
const at = process.argv.indexOf('--shots'), only = at < 0 ? null : process.argv[at + 1].split(',');
const state = JSON.parse(fs.readFileSync('e2e/fixture/ideas.json', 'utf8'));
const pause = ms => new Promise(r => setTimeout(r, ms));
const say = s => console.log(side, s);
const IDEA = 'Q715';

const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const browser = await chromium.launch({ executablePath });
const file = `${out}/t866-${side}.json`;
fs.writeFileSync(file, JSON.stringify(state));
const server = spawn(process.execPath, ['e2e/fixture-server.mjs'], { env: { ...process.env, FIXTURE_STATE: file, FIXTURE_NOW: state.recordedAt, FIXTURE_PULSE_MS: '0' }, stdio: ['ignore', 'pipe', 'inherit'] });
const url = String((await once(server.stdout, 'data'))[0]).match(/http:\S+/)[0];
fs.rmSync(file);

async function page(width, mode, query, still = true) {
  const phone = width < 500;
  const ctx = await browser.newContext({ viewport: { width, height: phone ? 874 : 900 }, deviceScaleFactor: 2, colorScheme: mode, reducedMotion: still ? 'reduce' : 'no-preference', isMobile: phone, hasTouch: phone });
  const p = await ctx.newPage();
  p.setDefaultTimeout(8000);
  p.on('pageerror', e => { console.error('page error', width, mode, e.message); process.exitCode = 1; });
  await p.clock.setFixedTime(new Date(state.recordedAt));
  await p.goto(`${url}/?mode=${mode}&tab=idea${query}`, { waitUntil: 'networkidle' });
  await p.evaluate(() => document.fonts.ready);
  await p.waitForSelector('#rm-startup', { state: 'detached' });
  await pause(900);
  return { p, phone, press: l => (phone ? l.tap() : l.click()), close: () => ctx.close() };
}
const pill = (p, n) => p.locator('[data-pills] button').nth(n);
const row = p => p.locator(`[data-ideas] [data-id="${IDEA}"]`);

/** The frames: how each place is reached, on main and here. */
const FRAMES = {
  open: async () => {},
  picked: async ({ p, phone, press }) => {
    if (phone) { await press(pill(p, 0)); await pause(700); }
    await press(before ? row(p).locator('button').first() : row(p).locator('[data-opens]'));
    await p.locator(`[data-pane="chat"][data-idea="${IDEA}"]`).waitFor(); await pause(900);
  },
  about: async s => {
    await FRAMES.picked(s);
    if (!before) await s.press(s.p.locator('[data-this-idea]'));
    else if (s.phone) await s.press(pill(s.p, 2));
    if (!before) await s.p.locator('[data-side-panel]').waitFor();
    await pause(900);
  },
  list: async ({ p, press }) => { await press(pill(p, 0)); await pause(900); },
  search: async ({ p, phone, press }) => {
    if (phone) { await press(pill(p, 0)); await pause(700); }
    if (before) await press(p.locator('button[aria-label="Expand Done"]'));
    else { await press(p.locator('[data-ideas-search] input')); await p.locator('[data-ideas-search] input').fill('slow'); }
    await pause(900);
  },
};
const SHOTS = [['open', 1440, 'light'], ['open', 1440, 'dark'], ['open', 402, 'light'], ['picked', 1440, 'light'], ['picked', 402, 'dark'], ['about', 1440, 'light'], ['about', 1440, 'dark'],
  ['about', 402, 'light'], ['search', 1440, 'light'], ['search', 402, 'dark'], ['list', 402, 'light']];
const wanted = name => !check && (!only || only.some(o => name.startsWith(o)));

async function shot([frame, width, mode]) {
  const name = `${frame}-${width}-${mode}`;
  if (!wanted(name)) return;
  const s = await page(width, mode, '');
  try {
    await FRAMES[frame](s);
    if (!s.phone) await s.p.mouse.move(2, 2);
    await pause(300);
    await s.p.screenshot({ path: `${out}/${name}-${side}.png`, animations: 'disabled', caret: 'hide' });
  } finally { await s.close(); }
}

/** A finger drawn right across the chat, let go past the middle: what shows at each step. */
async function swipe() {
  const s = await page(402, 'light', '', false), { p } = s;
  try {
    const cdp = await p.context().newCDPSession(p), pics = [];
    const touch = (type, x) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y: 420 }] });
    const left = () => p.evaluate(() => Math.round(document.querySelector('[data-strip]').scrollLeft));
    const snap = async () => { pics.push((await cdp.send('Page.captureScreenshot', { format: 'png' })).data); };
    await p.locator('[data-strip]').waitFor();
    if (before) { await pill(p, 1).tap(); await pause(900); } // main opens on its list: the same swipe, from its chat
    const from = await left(); await snap();
    await touch('touchStart', 60);
    for (let x = 76; x <= 330; x += 16) { await touch('touchMove', x); await pause(16); if (x === 140 || x === 236) await snap(); }
    await snap(); await touch('touchEnd'); await pause(120); await snap(); await pause(1400); await snap();
    const to = await left();
    say(`swipe: the strip went from ${from} to ${to}`);
    if (!before) { assert.equal(from, 402, 'it starts on the chat'); assert.equal(to, 0, 'the swipe ends on the list'); assert.match(await p.locator('[data-pills] [aria-selected="true"], [data-pills] [aria-current="true"], [data-pills] [aria-pressed="true"]').first().innerText(), /^Ideas/); }
    if (!wanted('swipe-402-light')) return;
    const sheet = await browser.newPage();
    const png = await sheet.evaluate(async list => {
      const imgs = await Promise.all(list.map(async b => { const i = new Image(); i.src = 'data:image/png;base64,' + b; await i.decode(); return i; }));
      const w = Math.round(imgs[0].width / 2), h = Math.round(imgs[0].height / 2), c = document.createElement('canvas');
      c.width = imgs.length * (w + 16) - 16; c.height = h;
      const g = c.getContext('2d'); g.fillStyle = '#888'; g.fillRect(0, 0, c.width, h);
      imgs.forEach((i, n) => g.drawImage(i, n * (w + 16), 0, w, h));
      return c.toDataURL('image/png').split(',')[1];
    }, pics);
    fs.writeFileSync(`${out}/swipe-402-light-${side}.png`, Buffer.from(png, 'base64'));
  } finally { await s.close(); }
}

const box = l => l.evaluate(e => { const r = e.getBoundingClientRect(); return { left: Math.round(r.left), top: Math.round(r.top), right: Math.round(r.right), bottom: Math.round(r.bottom), width: Math.round(r.width) }; });
const fits = (p, what) => p.evaluate(() => [document.documentElement.scrollWidth, innerWidth]).then(([a, b]) => assert.ok(a <= b, `${what}: nothing runs off the side (${a} of ${b})`));
/** A check that fails says so and the rest still run. */
const checks = {
  async 'the keyboard on This idea'() {
    const { p, close } = await page(1440, 'light', `&idea=${IDEA}`);
    try {
      const b = p.locator('[data-this-idea]'), panel = p.locator('.rm-this-idea');
      await b.focus(); await p.keyboard.press('Enter'); await panel.waitFor();
      assert.equal(await b.getAttribute('aria-expanded'), 'true');
      const items = await panel.locator('[data-stage]').count(); assert.equal(items, 7);
      await panel.locator('button').first().focus(); await p.keyboard.press('Escape'); await panel.waitFor({ state: 'detached' });
      assert.ok(await b.evaluate(e => e === document.activeElement), 'the focus is back on its button');
      await p.keyboard.press('Space'); await panel.waitFor(); await b.focus(); await p.keyboard.press('Enter'); await panel.waitFor({ state: 'detached' });
    } finally { await close(); }
  },
  async 'the widths, the panel shut and open'() {
    for (const w of [1024, 1100, 1280, 1440]) {
      const { p, close } = await page(w, 'light', `&idea=${IDEA}`);
      try {
        const chat = p.locator('.rm-pane[data-pane="chat"]'), shut = await box(chat);
        await p.locator('[data-this-idea]').click(); await p.locator('.rm-this-idea').waitFor(); await pause(700);
        const list = await box(p.locator('.rm-pane[data-pane="ideas"]')), open = await box(chat), side_ = await box(p.locator('.rm-this-idea'));
        say(`${w}: list ${list.width}, chat ${shut.width} → ${open.width}, This idea ${side_.width}`);
        await fits(p, String(w));
        assert.ok(open.width >= 360, `${w}: the chat keeps 360`);
        assert.ok(side_.left >= open.right && side_.right <= w, `${w}: beside the chat`);
        assert.ok(Math.abs(side_.top - open.top) <= 1 && Math.abs(side_.bottom - open.bottom) <= 1, `${w}: as tall as the chat (${JSON.stringify([side_, open])})`);
      } finally { await close(); }
    }
  },
  async 'a tablet: the panel at the right edge, as tall as the screen'() {
    const { p, close } = await page(820, 'light', `&idea=${IDEA}`);
    try {
      await p.locator('[data-this-idea]').click(); await p.locator('[data-side-panel]').waitFor(); await pause(900);
      const at = await box(p.locator('[data-side-panel]')), high = await p.evaluate(() => innerHeight);
      say(`820: This idea ${JSON.stringify(at)} of ${high}`);
      assert.deepEqual([at.top, at.bottom, at.right, at.width], [0, high, 820, 320]);
      await fits(p, '820');
      await p.locator('[data-side-panel] [aria-label="Close"]').click(); await p.locator('[data-side-panel]').waitFor({ state: 'detached' });
    } finally { await close(); }
  },
  async 'a dialog from the panel, on a computer'() {
    const { p, close } = await page(1440, 'light', `&idea=${IDEA}`);
    try {
      await p.locator('[data-this-idea]').click(); await p.locator('.rm-this-idea [data-track-item="card"]').first().click();
      await p.getByRole('dialog').first().waitFor(); await pause(800);
      await p.keyboard.press('Escape'); await pause(900);
      assert.equal(await p.getByRole('dialog').count(), 0, 'Escape closes the dialog');
      assert.equal(await p.locator('.rm-this-idea').count(), 1, 'and leaves the panel');
    } finally { await close(); }
  },
  async 'the phone: the panel over the composer, a dialog from it, This chat'() {
    const { p, close } = await page(402, 'light', `&idea=${IDEA}`);
    try {
      const open = async () => { await p.locator('[data-this-idea]').tap(); await p.locator('[data-side-panel]').waitFor(); await pause(900); };
      const b = await box(p.locator('[data-this-idea]')); say(`phone: This idea's button ${b.width} × ${b.bottom - b.top}`);
      await open();
      const foot = await box(p.locator('[data-chat-foot]'));
      const at = await box(p.locator('[data-side-panel]')), high = await p.evaluate(() => innerHeight);
      assert.deepEqual([at.top, at.bottom, at.left, at.right], [0, high, 0, 402], 'the panel fills the screen');
      const over = await p.evaluate(([x, y]) => { const e = document.elementFromPoint(x, y); return !e?.closest('[data-chat-foot]'); }, [200, foot.top + 20]);
      assert.ok(over, 'the panel (or its scrim) is over the pinned composer');
      await p.locator('[data-side-panel] [data-track-item="card"]').first().tap(); await pause(1200);
      const [n, hit] = await p.evaluate(() => {
        const all = [...document.querySelectorAll('[role=dialog][aria-modal=true]')], d = all.find(e => !e.matches('[data-side-panel]')), r = d?.getBoundingClientRect();
        const at = r && document.elementFromPoint(r.left + r.width / 2, (Math.max(r.top, 0) + Math.min(r.bottom, innerHeight)) / 2);
        return [all.length, r ? `${Math.round(r.top)} to ${Math.round(r.bottom)}, ${d.contains(at) ? 'on top' : 'covered by ' + (at?.closest('[data-side-panel]') ? 'the panel' : at?.outerHTML.slice(0, 120))}` : 'none'];
      });
      say(`phone: ${n} dialogs after an item's tap; the item's: ${hit}`);
      assert.match(hit, /on top$/, 'the item opens over the panel');
      await p.keyboard.press('Escape'); await pause(1000);
      if (!(await p.locator('[data-side-panel]').count())) await open();
      await p.locator('[data-side-panel]').getByText('This chat').tap(); await pause(900);
      assert.equal(await p.locator('[data-side-panel]').count(), 0, 'This chat closes the panel');
      assert.equal(await p.locator('[data-chat-foot]').count(), 1);
      const left = await p.evaluate(() => document.querySelector('[data-strip]').scrollLeft); assert.equal(left, 402, 'on the chat');
      const ends = await p.evaluate(() => Math.round(document.documentElement.scrollHeight - innerHeight - scrollY)); say(`phone: ${ends} px from the thread's end after This chat`);
      assert.equal(await p.evaluate(() => getComputedStyle(document.body).overflow), 'visible', 'the page scrolls again');
      await fits(p, 'phone');
    } finally { await close(); }
  },
  async 'the phone: New focuses the box, opening does not; the switch keeps the chat'() {
    const { p, close } = await page(402, 'light', '');
    try {
      const on = () => p.evaluate(() => document.activeElement?.id);
      assert.notEqual(await on(), 'idea-chat-new');
      const [name, count] = await pill(p, 0).evaluate(e => {
        const at = [], w = document.createTreeWalker(e, NodeFilter.SHOW_TEXT), r = document.createRange();
        while (w.nextNode()) if (w.currentNode.data.trim()) { r.selectNodeContents(w.currentNode); const b = r.getBoundingClientRect(); at.push(b.top + b.height / 2); }
        return [at[0], at.at(-1)];
      });
      say(`phone: the Ideas pill's name at ${name.toFixed(1)}, its count at ${count.toFixed(1)}`);
      assert.ok(Math.abs(name - count) <= 1, 'the name and the count sit on one line');
      await pill(p, 0).tap(); await pause(700);
      const [words, act] = await p.locator('.rm-idea:has(.rm-idea-pick)').first().evaluate(e => [e.querySelector('.rm-idea-title'), e.querySelector('.rm-idea-pick')]
        .map(n => { const r = document.createRange(); r.selectNodeContents(n); return r.getBoundingClientRect().left; }));
      say(`phone: a card's title starts at ${words.toFixed(1)}, its first action at ${act.toFixed(1)}`);
      assert.ok(Math.abs(words - act) <= 1, 'a card\'s action starts where its title does');
      await p.locator('[data-new-idea]').tap(); await pause(900);
      assert.equal(await on(), 'idea-chat-new');
      assert.equal(await p.evaluate(() => document.querySelector('[data-strip]').scrollLeft), 402);
      await pill(p, 0).tap(); await pause(700); await row(p).locator('[data-opens]').tap(); await pause(900);
      for (const name of ['Build and Deploy', 'Knowledge and Ideas']) { await p.locator('[data-view-switch]').getByRole('tab', { name }).tap(); await pause(1200); }
      assert.equal(await p.locator('[data-pane="chat"][data-idea]').getAttribute('data-idea'), IDEA);
      assert.equal(await p.evaluate(() => document.querySelector('[data-strip]').scrollLeft), 402);
    } finally { await close(); }
  },
};

const run = async (name, fn) => { try { await fn(); return true; } catch (e) { console.error(`${side} FAILED ${name}: ${String(e.message).split('\n').slice(0, 6).join(' ')}`); process.exitCode = 1; return false; } };
try {
  // three pages at once at most
  const jobs = [...SHOTS.map(s => [s.join('-'), () => shot(s)]), ...(check || wanted('swipe-402-light') ? [['the swipe', swipe]] : []), ...(before ? [] : Object.entries(checks))];
  await Promise.all([0, 1, 2].map(async () => { for (let j; (j = jobs.shift());) if (await run(...j)) say(`ok ${j[0]}`); }));
} finally { server.kill(); await browser.close(); }
