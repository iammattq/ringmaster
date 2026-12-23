// T868: a chat you can read, and This idea. Run from board/ on the PC (t868-pc.sh, which builds T866's board and this
// one). `--before` (FIXTURE_DIST: T866's build) takes the before frames alone. Frames, each at 1440 and 402, light in
// one and dark in the other, <frame>-<width>-<mode>-{before,after}.png:
//   chat    an idea's chat, its last answer offering a task, a study and to park
//   menu    the "…" menu open (before: Start a job…)
//   about   This idea open, on an idea with something in every part
//   parked  a parked idea      study  an open study
//   kept    words and an image in the reply box, then the list (the phone) and another idea, and back
// After alone, what jsdom can't check (`--check`: these, no pictures): closing This idea leaves the chat's scroll, the
// "…" menu by keyboard, and nothing off the side. `--shots chat,menu-402`: only frames whose name starts with one.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import { chromium } from 'playwright-core';

const out = process.env.HEAVY_OUT ?? '/tmp', before = process.argv.includes('--before'), side = before ? 'before' : 'after', check = process.argv.includes('--check');
const at = process.argv.indexOf('--shots'), only = at < 0 ? null : process.argv[at + 1].split(',');
const read = f => JSON.parse(fs.readFileSync(`e2e/fixture/${f}.json`, 'utf8'));
const state = read('ideas-chat'), ideas = read('ideas');
const ago = min => new Date(Date.parse(state.recordedAt) - min * 60000).toISOString();
const pause = ms => new Promise(r => setTimeout(r, ms));
const say = s => console.log(side, s);

// the chat: a real talk's shape, three turns, a list and a table in it, options at its end
state.questions.push({ id: 'Q941', at: ago(60), brainstorm: true, text: 'Should each wire hum at its own pitch?\n\nI keep losing track of which wires are lit when the map gets busy.',
  answer: { at: ago(58), text: 'It could, and pitch is the easiest thing to hear on a busy map.\n\n- **Short wires** high, **long ones** low\n- A wire that goes dark stops at once\n- Six pitches at most, or it turns to noise\n\n| Length | Pitch |\n| --- | --- |\n| 1 to 3 tiles | high |\n| 4 to 8 | middle |\n| 9 and up | low |' },
  thread: [
    { id: 'Q1201', at: ago(30), followUp: 'Q941', brainstorm: true, text: 'Six sounds right. What would we try first?', answer: { at: ago(29), text: 'Three pitches on one map, so you can hear whether length reads at all before the other three are tuned.' } },
    { id: 'Q1202', at: ago(20), followUp: 'Q941', brainstorm: true, text: 'Good. How do we go on?', answer: { at: ago(19), text: 'The three pitches are small enough to build now. The mix with the music is the open question, and it can be looked at apart.\n\nOptions:\na. Task: Hum in three pitches by wire length\nb. Study: How the hum sits under the music\nc. Park: Waits for the new light model, so the hum is tuned once' } }] });
state.ideas.unshift({ id: 'Q941', from: 'brainstorm', state: 'active', title: 'Should each wire hum at its own pitch?', at: ago(19), badge: 'Talking', cards: [], messages: 6, track: { Talk: [{ text: 'This chat', line: '6 messages' }] }, events: [] });
// This idea: the sample's Q712, with a conclusion, a study and a release, so every part shows
const q712 = structuredClone(ideas.questions.find(q => q.id === 'Q712')), i712 = structuredClone(ideas.ideas.find(i => i.id === 'Q712'));
q712.conclusion = { text: 'Light fades by **10%** a tile, and a mixer resets it.', at: ago(200) };
q712.studies = ['T517'];
i712.cards = ['T517', ...i712.cards, 'T509'];
i712.track.Build = [{ text: 'T517 · Four ways to fade', line: 'eng1 · 12 min', open: { kind: 'card', id: 'T517' } }, ...i712.track.Build];
i712.track.Done = [{ text: 'v0.36.0', line: 'shipped Dec 4', open: { kind: 'release', id: 'v0.36.0' } }];
state.questions.push(q712); state.ideas.unshift(i712);

const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const browser = await chromium.launch({ executablePath });
const tmp = fs.mkdtempSync('/tmp/t868-'), file = `${tmp}/state.json`, image = `${tmp}/wires.png`;
fs.writeFileSync(file, JSON.stringify(state));
const server = spawn(process.execPath, ['e2e/fixture-server.mjs'], { env: { ...process.env, FIXTURE_STATE: file, FIXTURE_NOW: state.recordedAt, FIXTURE_PULSE_MS: '0' }, stdio: ['ignore', 'pipe', 'inherit'] });
const url = String((await once(server.stdout, 'data'))[0]).match(/http:\S+/)[0];
{ // a picture to put in the reply box
  const p = await browser.newPage({ viewport: { width: 240, height: 160 } });
  await p.setContent('<body style="margin:0;background:#12324a"><div style="margin:70px 20px;height:20px;background:#ffd36b;border-radius:10px">'); await p.screenshot({ path: image }); await p.close();
}

async function page(width, mode, id) {
  const phone = width < 500;
  const ctx = await browser.newContext({ viewport: { width, height: phone ? 874 : 900 }, deviceScaleFactor: 2, colorScheme: mode, reducedMotion: 'reduce', isMobile: phone, hasTouch: phone });
  const p = await ctx.newPage();
  p.setDefaultTimeout(8000);
  p.on('pageerror', e => { console.error('page error', width, mode, id, e.message); process.exitCode = 1; });
  await p.clock.setFixedTime(new Date(state.recordedAt));
  await p.goto(`${url}/?mode=${mode}&tab=idea&idea=${encodeURIComponent(id)}`, { waitUntil: 'networkidle' });
  await p.evaluate(() => document.fonts.ready);
  await p.waitForSelector('#rm-startup', { state: 'detached' });
  await p.locator(`[data-pane="chat"][data-idea="${id}"]`).waitFor(); await pause(900);
  const press = async l => { await (phone ? l.tap() : l.click()); await pause(700); };
  const list = async () => { if (phone) await press(p.locator('[data-pills] button').first()); };
  const goto = async other => { await list(); const row = p.locator(`[data-ideas] [data-id="${other}"]`).first(); await press((await row.locator('[data-opens]').count()) ? row.locator('[data-opens]') : row.locator('button').first()); await p.locator(`[data-pane="chat"][data-idea="${other}"]`).waitFor(); };
  return { p, phone, press, goto, close: () => ctx.close() };
}
const FRAMES = {
  chat: ['Q941'], parked: ['Q910'], study: ['study:wire-colours'],
  menu: ['Q941', s => s.press(s.p.locator(before ? '[data-start-job]' : '[data-chat-more]').first())],
  about: ['Q712', async s => { await s.press(s.p.locator('[data-this-idea]')); await s.p.locator('[data-side-panel]').waitFor(); }],
  // the panel to its end: Releases (before: Done), below its fold at 1440
  'about-end': ['Q712', async s => {
    await FRAMES.about[1](s);
    const last = s.p.locator('[data-side-panel] [data-track-item]').last();
    await last.scrollIntoViewIfNeeded(); await pause(400);
    await last.evaluate(e => { for (let b = e.parentElement; b; b = b.parentElement) if (b.scrollHeight > b.clientHeight + 1 && getComputedStyle(b).overflowY !== 'visible') { b.scrollTop = b.scrollHeight; break; } }); await pause(300);
    assert.match(await last.innerText(), /v0\.36\.0/);
  }],
  kept: ['Q941', async s => {
    const box = s.p.locator('[data-chat-composer]');
    await box.locator('input[type=file]').first().setInputFiles(image); await pause(700);
    await box.locator('textarea').fill('Like this one: the lit wire should be the loud one'); await pause(300);
    await s.goto('Q930'); await s.goto('Q941');
    if (!before) { assert.equal(await box.locator('textarea').inputValue(), 'Like this one: the lit wire should be the loud one'); assert.equal(await box.locator('img').count(), 1, 'the image is kept'); }
  }],
};
const wanted = n => !check && (!only || only.some(o => n.startsWith(o)));

async function shot([frame, width, mode]) {
  const name = `${frame === 'about-end' ? 'about' : frame}-${width}-${mode}`, [id, then] = FRAMES[frame];
  if (!wanted(name)) return;
  const s = await page(width, mode, id);
  try {
    await then?.(s);
    if (!s.phone) await s.p.mouse.move(2, 2);
    await pause(400);
    const [wide, view] = await s.p.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
    if (!before) assert.ok(wide <= view, `${name}: nothing runs off the side (${wide} of ${view})`);
    await s.p.screenshot({ path: `${out}/${name}-${side}.png`, animations: 'disabled', caret: 'hide' });
  } finally { await s.close(); }
}

const checks = {
  async 'closing This idea leaves the chat where it was'() {
    for (const width of [1440, 402]) {
      const s = await page(width, 'light', 'Q929'), { p } = s;
      try {
        const top = () => p.evaluate(() => { const b = document.querySelector('[data-pane="chat"] [data-chat-scroll]'); return b && b.scrollHeight > b.clientHeight + 1 && getComputedStyle(b).overflowY !== 'visible' ? ['box', Math.round(b.scrollTop)] : ['page', Math.round(scrollY)]; });
        await p.evaluate(() => { const b = document.querySelector('[data-pane="chat"] [data-chat-scroll]'); const own = b && b.scrollHeight > b.clientHeight + 1 && getComputedStyle(b).overflowY !== 'visible'; if (own) b.scrollTop = b.scrollHeight / 2; else scrollTo(0, 0); });
        await pause(500);
        // the phone's page scrolls and the button goes with it: down as far as it can be and still be tapped, clear of the pills
        if (s.phone) { await p.evaluate(() => { const clear = document.querySelector('[data-pills]').getBoundingClientRect(); scrollTo(0, document.querySelector('[data-this-idea]').getBoundingClientRect().top + scrollY - clear.bottom - 4); }); await pause(500); }
        const from = await top(); assert.ok(from[1] > (s.phone ? 10 : 200), `${width}: scrolled in a long chat (${from})`);
        await s.press(p.locator('[data-this-idea]')); await p.locator('[data-side-panel]').waitFor();
        assert.deepEqual(await top(), from, `${width}: opening it leaves the chat too`);
        await s.press(p.locator('[data-side-panel] [aria-label="Close"]')); await p.locator('[data-side-panel]').waitFor({ state: 'detached' }); await pause(500);
        const to = await top(); say(`${width}: ${from} → ${to}`);
        assert.ok(Math.abs(to[1] - from[1]) <= 2, `${width}: the chat is where it was`);
      } finally { await s.close(); }
    }
  },
  async 'the … menu by keyboard'() {
    const s = await page(1440, 'light', 'Q941'), { p } = s;
    try {
      const b = p.locator('[data-chat-more]');
      await b.focus(); await p.keyboard.press('Enter'); await p.locator('[data-chat-jobs]').waitFor(); await pause(400);
      const items = await p.locator('[data-chat-jobs] [role=menuitem]').allInnerTexts(); say(`menu: ${JSON.stringify(items)}`);
      assert.equal(items.length, 2);
      await p.keyboard.press('Escape'); await p.locator('[data-chat-jobs]').waitFor({ state: 'detached' });
      assert.ok(await b.evaluate(e => e === document.activeElement), 'the focus is back on its button');
    } finally { await s.close(); }
  },
};
const each = async (list, n, f) => { const left = [...list], bad = []; await Promise.all(Array.from({ length: n }, async () => { for (let x; (x = left.shift());) try { await f(x); } catch (e) { bad.push(x); console.error('FAILED', side, x, e.message.split('\n').slice(0, 6).join(' | ')); } })); return bad; };
try {
  // 12 pairs: every frame at both widths, in one mode at each, the modes changing places from frame to frame; and the
  // panel's end at 1440 in dark, a 13th (the PM's review): its dark surface is a rule of its own
  const shots = Object.keys(FRAMES).filter(f => f !== 'about-end').flatMap((f, i) => [[f, 1440, i % 2 ? 'dark' : 'light'], [f, 402, i % 2 ? 'light' : 'dark']]);
  shots.push(['about-end', 1440, 'dark']);
  const bad = await each(shots, 5, shot);
  if (!before && !only) bad.push(...await each(Object.entries(checks), 2, async ([n, f]) => { await f(); say(`ok: ${n}`); }));
  if (bad.length) process.exitCode = 1;
} finally { await browser.close(); server.kill(); fs.rmSync(tmp, { recursive: true, force: true }); }
