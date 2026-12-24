// T900: an idea's chat with a model picker, New chat and a bigger send arrow, and the Ideas section without For you. Run
// from board/ on the PC (t900-pc.sh, which builds the board before and this one). `--before` (FIXTURE_DIST: the board
// before) takes the before frames alone. Frames, <frame>-<width>-<mode>-{before,after}.png:
//   chat    an idea's chat with its reply box, something waiting in For you (1440, 402; light, dark)
//   picker  the model menu open (before: the same chat, which has none; 1440, 402; light, dark)
//   head    the top of the chat, New chat in its head (402; light, dark: at 1440 it's in `chat`)
//   ideas   the Ideas list on the phone, with no For you (402, dark)
//   chat-<width>-light-waiting-after: a short chat on Sonnet with a turn waiting: its line, the picker and New chat (after alone)
// After alone, what jsdom can't check: the arrow's size beside Add image's and its reach on a phone, New chat, the menu
// by keyboard, For you still on Build and Deploy, and nothing off the side. `--shots chat,picker-402`: only frames whose name
// starts with one, and no checks unless `--checks` is there too. Frames go to HEAVY_OUT, else a new folder in /tmp it names.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import { chromium } from 'playwright-core';

const out = process.env.HEAVY_OUT ?? fs.mkdtempSync('/tmp/t900-shots-'), before = process.argv.includes('--before'), side = before ? 'before' : 'after';
const at = process.argv.indexOf('--shots'), only = at < 0 ? null : process.argv[at + 1].split(',');
const read = f => JSON.parse(fs.readFileSync(`e2e/fixture/${f}.json`, 'utf8'));
const state = read('ideas-chat'), ideas = read('ideas');
const ago = min => new Date(Date.parse(state.recordedAt) - min * 60000).toISOString();
const pause = ms => new Promise(r => setTimeout(r, ms));
const say = s => console.log(side, s);

// named as the fixture server serves it: a press goes to the project on screen by name (T908), or it comes back with the stock board
state.project.name = state.projects[0].name = 'sample-app';
// a talk of three turns, the last asked of Sonnet; and a decide waiting in For you
state.questions.push({ id: 'Q941', at: ago(60), brainstorm: true, chatModel: 'sonnet', text: 'Should each wire hum at its own pitch?\n\nI keep losing track of which wires are lit when the map gets busy.',
  answer: { at: ago(58), text: 'It could, and pitch is the easiest thing to hear on a busy map.\n\n- **Short wires** high, **long ones** low\n- A wire that goes dark stops at once\n- Six pitches at most, or it turns to noise' },
  thread: [
    { id: 'Q1201', at: ago(30), followUp: 'Q941', text: 'Six sounds right. What would we try first?', answer: { at: ago(29), text: 'Three pitches on one map, so you can hear whether length reads at all before there are six.' } },
    { id: 'Q1202', at: ago(20), followUp: 'Q941', model: 'sonnet', text: 'And with the music on?', answer: { at: ago(19), text: 'Duck the music by a third while a wire is lit. The hum stays under it otherwise.' } },
  ] });
state.ideas.unshift({ id: 'Q941', from: 'brainstorm', state: 'active', title: 'Should each wire hum at its own pitch?', at: ago(19), badge: 'Talking', cards: [], messages: 6, track: {}, events: [] });
const queue = ideas.queue ?? ideas, mine = state.queue ?? state;
mine.decide = [queue.decide.find(d => d.id === 'D-Q715colour') ?? queue.decide[0]];

const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const browser = await chromium.launch({ executablePath });
const tmp = fs.mkdtempSync('/tmp/t900-'), servers = [];
async function serve(name, state) {
  const file = `${tmp}/${name}.json`;
  fs.writeFileSync(file, JSON.stringify(state));
  const server = spawn(process.execPath, ['e2e/fixture-server.mjs'], { env: { ...process.env, FIXTURE_STATE: file, FIXTURE_NOW: state.recordedAt, FIXTURE_PULSE_MS: '0' }, stdio: ['ignore', 'pipe', 'inherit'] });
  servers.push(server);
  return String((await once(server.stdout, 'data'))[0]).match(/http:\S+/)[0];
}
// the same chat, short enough for a phone, its second message waiting for Sonnet
const waits = structuredClone(state), short = waits.questions.find(q => q.id === 'Q941');
Object.assign(short, { text: 'Should each wire hum at its own pitch?', answer: { at: ago(58), text: 'It could, and pitch is the easiest thing to hear on a busy map.' }, thread: [{ id: 'Q1201', at: ago(1), followUp: 'Q941', model: 'sonnet', text: 'What would we try first?' }] });
const [url, waitingUrl] = await Promise.all([serve('state', state), before ? '' : serve('waiting', waits)]);

async function page(width, mode, query = '&tab=idea&idea=Q941', from = url) {
  const phone = width < 500;
  const ctx = await browser.newContext({ viewport: { width, height: phone ? 874 : 900 }, deviceScaleFactor: 2, colorScheme: mode, reducedMotion: 'reduce', isMobile: phone, hasTouch: phone });
  const p = await ctx.newPage();
  p.setDefaultTimeout(8000);
  p.on('pageerror', e => { console.error('page error', width, mode, e.message); process.exitCode = 1; });
  await p.clock.setFixedTime(new Date(state.recordedAt));
  await p.goto(`${from}/?mode=${mode}${query}`, { waitUntil: 'networkidle' });
  await p.evaluate(() => document.fonts.ready);
  await p.waitForSelector('#rm-startup', { state: 'detached' });
  await pause(900);
  const press = async l => { await (phone ? l.tap() : l.click()); await pause(700); };
  return { p, phone, press, close: () => ctx.close() };
}
const FRAMES = {
  chat: null,
  picker: async s => { if (!before) { await s.press(s.p.locator('[data-model-picker]')); await s.p.locator('[data-model-menu]').waitFor(); } },
  // (the chat holds its end until a hand scrolls it: IdeaChat's HANDS)
  head: async s => {
    await s.p.evaluate(() => { dispatchEvent(new Event('wheel')); scrollTo(0, 0); }); await pause(700);
    assert.ok(await s.p.evaluate(() => { const b = document.querySelector('[data-this-idea]').getBoundingClientRect(); return document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2)?.closest('[data-this-idea]') !== null; }), 'the head is in view');
  },
  ideas: async s => { await s.press(s.p.locator('[data-pills] button').first()); await s.p.locator('[data-ideas]').first().waitFor(); },
};
async function shot([frame, width, mode]) {
  const name = `${frame}-${width}-${mode}`;
  if (only && !only.some(o => name.startsWith(o))) return;
  const s = await page(width, mode);
  try {
    await FRAMES[frame]?.(s);
    if (!s.phone) await s.p.mouse.move(2, 2);
    await pause(400);
    const [wide, view] = await s.p.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
    if (!before) {
      assert.ok(wide <= view, `${name}: nothing runs off the side (${wide} of ${view})`);
      assert.equal(await s.p.locator('.fy-bar').count(), 0, `${name}: no For you`);
    } else assert.ok(await s.p.locator('.fy-bar').count(), `${name}: For you is up before`);
    await s.p.screenshot({ path: `${out}/${name}-${side}.png`, animations: 'disabled', caret: 'hide' });
  } finally { await s.close(); }
}
const checks = {
  async 'a waiting turn names the model it was asked of, with the picker and New chat in view'() {
    for (const width of [1440, 402]) {
      const s = await page(width, 'light', undefined, waitingUrl);
      try {
        await s.p.evaluate(() => { dispatchEvent(new Event('wheel')); scrollTo(0, 0); }); await pause(700);
        assert.equal(await s.p.locator('[data-waiting-line]').innerText(), 'Waiting for Sonnet…');
        assert.equal(await s.p.locator('[data-reply-box]').getAttribute('placeholder'), 'Waiting for Sonnet…');
        for (const sel of ['[data-waiting-line]', '[data-model-picker]', '[data-new-chat]'])
          assert.ok(await s.p.locator(sel).evaluate(e => { const b = e.getBoundingClientRect(), at = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2); return !!at && (e.contains(at) || at.contains(e)); }), `${width}: ${sel} is in view`);
        if (!s.phone) await s.p.mouse.move(2, 2);
        await s.p.screenshot({ path: `${out}/chat-${width}-light-waiting-after.png`, animations: 'disabled', caret: 'hide' });
      } finally { await s.close(); }
    }
  },
  async 'the arrow is Add image\'s height, and a finger\'s reach on a phone'() {
    for (const width of [1440, 402]) {
      const s = await page(width, 'light');
      try {
        await s.p.locator('[data-chat-composer] textarea').fill('And at night?'); await pause(300); // with no words the arrow is off, and a press goes through it
        const r = await s.p.evaluate(() => {
          const c = document.querySelector('[data-chat-composer]'), send = c.querySelector('button[aria-label="Send"]'), add = [...c.querySelectorAll('button')].find(b => /Add image/.test(b.textContent));
          const h = e => { const b = e.getBoundingClientRect(); return [Math.round(b.width), Math.round(b.height)]; }, pick = c.querySelector('[data-model-picker]');
          // how far from its middle a press still lands on it, up and to the left
          const reach = (dx, dy, of = send, b = of.getBoundingClientRect()) => { let n = 0; for (; n < 60; n++) { const e = document.elementFromPoint(b.x + b.width / 2 + dx * n, b.y + b.height / 2 + dy * n); if (!e || e.closest('button') !== of) break; } return n; };
          return { send: h(send), add: h(add), reach: [reach(-1, 0), reach(0, -1), reach(0, 1), reach(0, -1, pick), reach(0, 1, pick)], pick: h(pick) };
        });
        say(`${width}: ${JSON.stringify(r)}`);
        assert.equal(r.send[1], r.add[1]); assert.equal(r.send[0], r.send[1]); assert.equal(r.pick[1], r.add[1]);
        if (s.phone) for (const n of r.reach) assert.ok(n >= 21, `a 44 px reach (${r.reach})`);
      } finally { await s.close(); }
    }
  },
  async 'an attached image keeps its x on its corner, and nothing meets the picker'() {
    for (const width of [1440, 402]) {
      const s = await page(width, 'light');
      try {
        const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
        await s.p.locator('[data-chat-composer] input[type=file]').setInputFiles({ name: 'a.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
        const x = s.p.locator('[data-chat-composer] li button[aria-label^="Remove"]'); await x.waitFor(); await pause(300);
        const r = await x.evaluate(e => { const b = e.getBoundingClientRect(), l = e.closest('li').getBoundingClientRect(); return { at: getComputedStyle(e).position, top: Math.round(l.top - b.top), right: Math.round(b.right - l.right) }; });
        say(`${width}: ${JSON.stringify(r)}`);
        assert.deepEqual(r, { at: 'absolute', top: 8, right: 8 });
        await s.p.screenshot({ path: `${out}/image-${width}-light-after.png`, animations: 'disabled', caret: 'hide' });
      } finally { await s.close(); }
    }
  },
  async 'the menu by keyboard, all of it on the screen'() {
    const s = await page(1440, 'light'), { p } = s;
    try {
      const b = p.locator('[data-model-picker]');
      await b.focus(); await p.keyboard.press('Enter'); await p.locator('[data-model-menu]').waitFor(); await pause(400);
      assert.equal(await p.evaluate(() => document.activeElement.getAttribute('aria-checked')), 'true', 'it opens on the model in use');
      const box = await p.locator('[data-model-menu]').boundingBox();
      assert.ok(box.y >= 0 && box.y + box.height <= 900 && box.x + box.width <= 1440, JSON.stringify(box));
      const cut = await p.locator('[data-model-line]').evaluateAll(l => l.filter(e => e.scrollWidth > e.clientWidth + 1).map(e => e.textContent));
      assert.deepEqual(cut, [], 'no line is cut');
      await p.keyboard.press('Escape'); await p.locator('[data-model-menu]').waitFor({ state: 'detached' });
      assert.ok(await b.evaluate(e => e === document.activeElement), 'the focus is back on its button');
    } finally { await s.close(); }
  },
  async 'New chat opens the new idea\'s form'() {
    for (const width of [1440, 402]) {
      const s = await page(width, 'light');
      try { await s.p.evaluate(() => scrollTo(0, 0)); await s.press(s.p.locator('[data-new-chat]')); await s.p.locator('[data-pane="chat"][data-chat="new"]').waitFor(); assert.equal(await s.p.locator('[data-chat-composer="new"] textarea').count(), 1); }
      finally { await s.close(); }
    }
  },
  async 'For you is still on Build and Deploy'() {
    for (const width of [1440, 402]) {
      const s = await page(width, 'light', '&tab=project');
      try { assert.equal(await s.p.locator('.fy-bar').count(), 1, String(width)); } finally { await s.close(); }
    }
  },
};
const each = async (list, n, f) => { const left = [...list], bad = []; await Promise.all(Array.from({ length: n }, async () => { for (let x; (x = left.shift());) try { await f(x); } catch (e) { bad.push(x); console.error('FAILED', side, String(x[0]), String(x.slice(1, 3)).slice(0, 40), e.message.split('\n').slice(0, 6).join(' | ')); } })); return bad; };
try {
  const shots = [...['chat', 'picker'].flatMap(f => [1440, 402].flatMap(w => ['light', 'dark'].map(m => [f, w, m]))), ['head', 402, 'light'], ['head', 402, 'dark'], ['ideas', 402, 'dark']];
  const bad = await each(shots, 5, shot);
  if (!before && (!only || process.argv.includes('--checks'))) bad.push(...await each(Object.entries(checks), 2, async ([n, f]) => { await f(); say(`ok: ${n}`); }));
  say(`frames in ${out}`);
  if (bad.length) process.exitCode = 1;
} finally { await browser.close(); for (const x of servers) x.kill(); fs.rmSync(tmp, { recursive: true, force: true }); }
