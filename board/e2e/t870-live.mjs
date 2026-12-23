#!/usr/bin/env node
// T870's live check, on the real board server (core/board/server.mjs) over a scratch project: words selected with the
// mouse and kept with a note, on disk, there after a reload and on a second device, and removed by keyboard; words
// selected by touch at 402 and kept; the folded chat opened by one tap; a topic and a kept line taking the chat to their
// place; a reply sent and answered. The answers are a stand-in's (RINGMASTER_CLAUDE), so no Claude runs.
//   node board/e2e/t870-live.mjs <this tree's built board/dist>   (board/e2e/t870-pc.sh live)
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

const dist = path.resolve(process.argv[2] ?? 'board/dist'), root = path.resolve(new URL('../..', import.meta.url).pathname), out = process.env.HEAVY_OUT ?? '/tmp';
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't870-live-')), repo = path.join(dir, 'proj'), data = rel => path.join(repo, '.ringmaster', rel);
const put = (f, v, mode) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === 'string' ? v : JSON.stringify(v, null, 2), { mode }); };
const read = f => JSON.parse(fs.readFileSync(data(f), 'utf8'));
const ago = m => new Date(Date.now() - m * 60_000).toISOString();
const ANSWER = 'Lift the low pitch by a third.';
const LONG = 'It could, and **pitch** is the easiest thing to hear on a busy map.\n\n- Short wires high, long ones low\n- A wire that goes dark stops at once\n\n' + Array.from({ length: 5 }, (_, i) => `Paragraph ${i + 1}: a map with forty wires has only a few lit at any moment, so the ear has room for them, as long as each one says something the eye can't.`).join('\n\n');
// Q1: the mouse, whole. Q2: touch. Q3: a summary over its first eight turns, two since
const talk = (id, n) => [{ id: `Q${id}`, at: ago(900), text: `Should each wire hum at its own pitch? (${id})`, brainstorm: true },
  ...Array.from({ length: n }, (_, i) => ({ id: `Q${id}${String(i + 1).padStart(2, '0')}`, at: ago(800 - i * 10), followUp: `Q${id}`, brainstorm: true, text: `Turn ${i + 1}: and then?` }))];
const qs = [...talk(1, 1), ...talk(2, 1), ...talk(3, 9)];
put(data('config.json'), { name: 'proj' });
put(data('decisions.json'), { decide: [], look: [], run: [] });
put(data('team-status.json'), { updated: ago(0), people: [{ who: 'PM', now: 'Reading reports', since: ago(30), next: [] }], done: [] });
for (const f of ['taken.json', 'next.json', 'todo.json']) put(data(f), []);
put(data('ids.json'), { last: { T: 60, Q: 400, F: 0, D: 0 }, queued: {}, done: {} });
put(data('questions.json'), qs);
put(data('question-answers.json'), Object.fromEntries(qs.map(q => [q.id, { at: new Date(Date.parse(q.at) + 60000).toISOString(), text: LONG, name: 'Wires that hum', stand: 'Three pitches to try' }])));
put(data('question-read.json'), {});
put(data('idea-summaries.json'), { Q3: { at: ago(100), upTo: ago(800 - 7 * 10 - 1), summary: 'Each wire hums at a pitch set by its length.', decisions: [{ on: 'Q301', quote: 'and then?', what: 'Six pitches at most' }], topics: [{ on: 'Q3', title: 'A pitch for each length' }, { on: 'Q304', title: 'What to try first' }, { on: 'Q309', title: 'Under the music' }] } });
put(data('ideas.json'), { Q3: { kept: [{ id: 'k-three', at: ago(90), on: 'Q304', by: 'answer', text: 'Short wires high, long ones low', note: 'the rule' }] } });
put(path.join(dir, 'machine.json'), { designer: 'Sam', projects: [repo], previewsDir: path.join(dir, 'previews') });
put(path.join(dir, 'claude'), `#!/usr/bin/env node
process.stdin.resume(); setTimeout(() => { console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: ${JSON.stringify(ANSWER)}, session_id: 's1', total_cost_usd: 0 })); process.exit(0); }, 700);
`, 0o755);

const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('RINGMASTER_') && k !== 'INVOCATION_ID'));
const srv = spawn('node', [path.join(root, 'core/board/server.mjs')], { env: { ...env, RINGMASTER_CONFIG: dir + '/machine.json', RINGMASTER_HARNESS: dir + '/h', RINGMASTER_STATE: dir + '/state', RINGMASTER_STATE_ROOT: dir + '/state', RINGMASTER_BOARD_PORT: '0', RINGMASTER_BOARD_DIST: dist, RINGMASTER_NOTIFY: 'off', RINGMASTER_CLAUDE: dir + '/claude', RINGMASTER_USAGE_DIR: dir + '/usage' }, stdio: ['ignore', 'pipe', 'inherit'] });
const base = await new Promise((res, rej) => { let said = ''; srv.stdout.on('data', d => { said += d; const port = /localhost:(\d+)/.exec(said)?.[1]; if (port) res(`http://localhost:${port}/`); }); srv.once('exit', () => rej(new Error('server exited: ' + said))); });
const b = await chromium.launch({ executablePath: exe, headless: true });
const until = async (what, f, ms = 10000) => { for (const end = Date.now() + ms; ;) { let v; try { v = await f(); } catch {} if (v) return v; if (Date.now() > end) throw new Error('never: ' + what); await new Promise(r => setTimeout(r, 150)); } };
const failed = [];
const step = async (name, f) => { try { await f(); console.log('ok  ', name); } catch (e) { failed.push(name); console.error('FAIL', name, '·', e.message.split('\n').slice(0, 6).join(' | ')); } };
const keptOn = id => read('ideas.json')[id]?.kept ?? [];
async function open(width, id, mode = 'light') {
  const phone = width === 402, ctx = await b.newContext({ viewport: { width, height: phone ? 874 : 900 }, deviceScaleFactor: 2, colorScheme: mode, isMobile: phone, hasTouch: phone }), p = await ctx.newPage();
  p.setDefaultTimeout(10000);
  p.on('pageerror', e => { console.error(e); process.exitCode = 1; });
  await p.goto(new URL(`?mode=${mode}&tab=idea&idea=${id}`, base).href, { waitUntil: 'load' });
  await p.locator('#rm-startup').waitFor({ state: 'detached' });
  await p.locator(`[data-pane="chat"][data-idea="${id}"]`).waitFor(); await p.waitForTimeout(1200);
  const press = async l => { await (phone ? l.tap() : l.click()); await p.waitForTimeout(600); };
  const snap = name => p.screenshot({ path: `${out}/live-${name}.png` });
  const row = key => p.locator(`[data-message-id="${key}"]`);
  /** where words stand on the screen: their first and last characters' middles */
  const spot = (key, words) => p.evaluate(([key, words]) => {
    const walk = document.createTreeWalker(document.querySelector(`[data-message-id="${key}"] article > :last-child`), NodeFilter.SHOW_TEXT);
    for (let n; (n = walk.nextNode());) { const i = n.data.indexOf(words); if (i < 0) continue;
      n.parentElement.scrollIntoView({ block: 'center' });
      const at = o => { const r = document.createRange(); r.setStart(n, o); r.setEnd(n, o + 1); return r.getBoundingClientRect(); }, a = at(i), z = at(i + words.length - 1);
      return { x1: a.left + 1, y1: a.top + a.height / 2, x2: z.right - 1, y2: z.top + z.height / 2 }; }
  }, [key, words]);
  return { p, phone, press, snap, row, spot, close: () => ctx.close() };
}
/** how far the top of `sel` is under the top of what the chat scrolls in */
const under = (p, sel) => p.evaluate(sel => { const pane = document.querySelector('[data-pane=chat]'), top = pane.dataset.phone ? document.querySelector('[data-pills]').getBoundingClientRect().bottom : pane.querySelector('[data-chat-scroll]').getBoundingClientRect().top; return Math.round(document.querySelector(sel).getBoundingClientRect().top - top); }, sel);
const WORDS = 'only a few lit at any moment';
// three ideas, so three lines of steps that share nothing, side by side; an idea's own steps in order
const mouse = async () => {
  await step('mouse: drag over words, a menu at them, kept with a note, on disk', async () => {
    const s = await open(1440, 'Q1'), { p } = s;
    const at = await s.spot('Q1-answer', WORDS); await p.waitForTimeout(400);
    const now = await s.spot('Q1-answer', WORDS) ?? at;
    await p.mouse.move(now.x1, now.y1); await p.mouse.down(); await p.mouse.move((now.x1 + now.x2) / 2, now.y2, { steps: 4 }); await p.mouse.move(now.x2, now.y2, { steps: 4 }); await p.mouse.up();
    const menu = p.locator('[role=menu]'); await menu.waitFor(); await p.waitForTimeout(400);
    const box = await menu.boundingBox(); console.log('selected:', JSON.stringify(await p.evaluate(() => String(getSelection()))), 'words end at', Math.round(now.x2), Math.round(now.y2), 'menu at', Math.round(box.x), Math.round(box.y));
    assert.ok(Math.abs(box.y - now.y2) < 40 || Math.abs(box.y + box.height - now.y2) < 40, 'the menu is at the words');
    await s.snap('menu');
    await menu.getByText('Keep with a note').click(); await p.locator('[data-keep-note] input').waitFor(); await p.waitForTimeout(400);
    assert.ok(await p.evaluate(() => document.activeElement?.closest('[data-keep-note]')), 'the note has the focus');
    await s.snap('note');
    await p.keyboard.type('why the ear works'); await p.keyboard.press('Enter');
    const k = await until('kept on disk', () => keptOn('Q1')[0]);
    console.log('kept:', JSON.stringify(k)); assert.equal(k.text, WORDS); assert.equal(k.note, 'why the ear works'); assert.equal(k.on, 'Q1'); assert.equal(k.by, 'answer');
    await until('its button', () => p.locator('[data-kept]').count());
    await p.reload(); await p.locator('[data-kept]').first().waitFor({ state: 'attached' }); await p.waitForTimeout(800);
    assert.equal(await p.locator('[data-kept]').count(), 1, 'there after a reload');
    assert.equal(await p.evaluate(() => CSS.highlights.get('rm-kept')?.size), 1, 'and tinted');
    await s.close();
  });
  await step('mouse: the same words again offer Remove; a press on the tint too; Escape leaves it', async () => {
    const s = await open(1440, 'Q1'), { p } = s;
    await s.spot('Q1-answer', WORDS); await p.waitForTimeout(400); const at = await s.spot('Q1-answer', WORDS);
    await p.mouse.click((at.x1 + at.x2) / 2, at.y1); await p.locator('[role=menu]').waitFor(); await p.waitForTimeout(300);
    assert.deepEqual((await p.locator('[role=menuitem]').allInnerTexts()).map(t => t.trim()), ['Remove']);
    await p.keyboard.press('Escape'); await p.locator('[role=menu]').waitFor({ state: 'detached' });
    assert.equal(keptOn('Q1').length, 1);
    // new words, their menu left with Escape: Shift and Tab then move the focus, and no menu comes back
    await p.mouse.move(at.x1, at.y1 + 60); await p.mouse.dblclick(at.x1 + 40, at.y1 + 60); await p.locator('[role=menu]').waitFor(); await p.waitForTimeout(300);
    await p.keyboard.press('Escape'); await p.locator('[role=menu]').waitFor({ state: 'detached' });
    await p.keyboard.press('Shift+Tab'); await p.waitForTimeout(400);
    assert.equal(await p.locator('[role=menu]').count(), 0, 'Shift alone brings no menu back');
    await s.close();
  });
  await step('mouse: words across two messages keep the first message’s', async () => {
    const s = await open(1440, 'Q1'), { p } = s, n = keptOn('Q1').length;
    await p.evaluate(() => { const w = k => document.querySelector(`[data-message-id="${k}"] article > :last-child`), a = w('Q1-answer').lastElementChild.firstChild; w('Q1-answer').lastElementChild.scrollIntoView({ block: 'center' }); getSelection().setBaseAndExtent(a, 0, w('Q101').querySelector('p').firstChild, 6); });
    await p.locator('[data-message-id="Q1-answer"] article > :last-child > :last-child').dispatchEvent('pointerdown', { button: 0, bubbles: true });
    await p.locator('[data-message-id="Q101"] article').dispatchEvent('pointerup', { button: 0, bubbles: true });
    await p.locator('[role=menu]').getByText('Keep this line').click();
    const k = await until('kept', () => keptOn('Q1')[n]); console.log('kept:', JSON.stringify(k.text.slice(0, 40)), '…', JSON.stringify(k.text.slice(-20)));
    assert.ok(k.on === 'Q1' && k.text.startsWith('Paragraph 5') && !k.text.includes('Turn'));
    await s.close();
  });
  await step('a second device has them; removed by keyboard, the focus on its message', async () => {
    const other = await open(402, 'Q1', 'dark'), s = await open(1440, 'Q1'), { p } = s;
    assert.equal(await other.p.locator('[data-kept]').count(), 2, 'on the phone');
    await s.row('Q1-answer').locator('article').focus();
    for (let i = 0; i < 6 && !(await p.evaluate(() => document.activeElement?.matches('[data-kept]'))); i++) await p.keyboard.press('Tab');
    const chip = p.locator('[data-kept]:focus'); assert.equal(await chip.count(), 1, 'reached by Tab');
    const box = await chip.boundingBox(); assert.ok(box.width > 100 && box.height > 15, 'and seen'); console.log('its button says:', JSON.stringify(await chip.innerText()));
    await p.waitForTimeout(300); await s.snap('keyboard');
    const was = keptOn('Q1').length;
    await p.keyboard.press('Enter'); await p.locator('[role=menu]').waitFor(); await p.waitForTimeout(300); await s.snap('keyboard-menu'); await p.keyboard.press('Enter');
    await until('off the disk', () => keptOn('Q1').length === was - 1);
    await p.waitForTimeout(400);
    assert.equal(await p.evaluate(() => document.activeElement?.closest('[data-message-id]')?.dataset.messageId), 'Q1-answer', 'the focus');
    await until('off the phone too', async () => (await other.p.locator('[data-kept]').count()) === was - 1);
    await other.close(); await s.close();
  });
};
const touch = async () => {
  await step('touch at 402: words held, the bar in the reply box’s place, kept; a note too; the draft stays', async () => {
    const s = await open(402, 'Q2'), { p } = s, cdp = await p.context().newCDPSession(p);
    await p.locator('[data-chat-composer] textarea').fill('half a reply');
    await s.spot('Q2-answer', WORDS); await p.waitForTimeout(500);
    const at = await s.spot('Q2-answer', WORDS);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: at.x1 + 60, y: at.y1 }] }); await p.waitForTimeout(900);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await p.waitForTimeout(500);
    let how = 'a long press'; const held = await p.evaluate(() => String(getSelection()));
    if (!held.trim()) how = 'a selection set by script (a long press selects nothing in this headless browser)';
    // the handles dragged: the selection grown to the words
    await p.evaluate(words => { const w = document.createTreeWalker(document.querySelector('[data-message-id="Q2-answer"] article > :last-child'), NodeFilter.SHOW_TEXT); for (let n; (n = w.nextNode());) { const i = n.data.indexOf(words); if (i >= 0) return getSelection().setBaseAndExtent(n, i, n, i + words.length); } }, WORDS);
    const bar = p.locator('[data-selection-bar]'); await bar.waitFor(); await p.waitForTimeout(400);
    console.log('touch:', how, JSON.stringify(held), '· bar:', JSON.stringify((await bar.locator('button').allInnerTexts())), JSON.stringify(await bar.boundingBox()));
    assert.equal(await p.locator('[role=menu]').count(), 0); assert.equal(await p.locator('[data-chat-composer] textarea').isVisible(), false);
    await s.snap('touch-bar');
    await bar.getByText('Add a note').tap(); await p.locator('[data-keep-note] input').waitFor(); await p.waitForTimeout(400); await s.snap('touch-note');
    await p.locator('[data-keep-note] input').fill('for the phone');
    await p.locator('[data-message-id="Q2-answer"] article > :first-child').tap(); await p.waitForTimeout(500);
    assert.equal(await p.locator('[data-keep-note] input').inputValue(), 'for the phone', 'a tap on the chat leaves the note');
    await p.locator('[data-keep-note]').getByRole('button', { name: 'Keep' }).tap();
    const k = await until('kept', () => keptOn('Q2')[0]); assert.deepEqual([k.text, k.note], [WORDS, 'for the phone']);
    await bar.waitFor({ state: 'detached' }); assert.equal(await p.locator('[data-chat-composer] textarea').inputValue(), 'half a reply');
    await p.waitForTimeout(400); await s.snap('touch-kept');
    const again = await s.spot('Q2-answer', WORDS); await p.waitForTimeout(400); const t = await s.spot('Q2-answer', WORDS) ?? again;
    await p.touchscreen.tap(t.x1 + 40, t.y1); await bar.getByText('Remove').tap();
    await until('removed', () => keptOn('Q2').length === 0);
    await s.close();
  });
};
const places = width => step(`${width}: folded, topics and lines take you there, one tap shows the whole chat`, async () => {
    let s = await open(width, 'Q3'), { p } = s; const count = () => p.locator('[data-pane=chat] [data-message-id]').count();
    const few = await count(); console.log(width, 'folded to', few, 'messages; the page/box is at', await under(p, '[data-chat-fold]'));
    assert.ok(few > 0 && few < 20);
    await s.press(p.locator('[data-chat-unfold]')); assert.equal(await count(), 20); assert.equal(await p.locator('[data-chat-fold]').count(), 0);
    const on = await p.evaluate(() => document.activeElement?.closest('[data-message-id]')?.dataset.messageId), top = await under(p, `[data-message-id="${on}"]`);
    console.log(width, 'after Show the whole chat, focus on', on, top, 'px under the top'); assert.ok(on === 'Q308-answer' && top >= 0 && top < 40, 'the newest of the older messages at the top');
    await s.close(); s = await open(width, 'Q3'); p = s.p;
    const about = () => s.press(p.locator('[data-this-idea]'));
    for (const [press, sel, focus] of [[() => p.locator('[data-outline] button').getByText('What to try first'), '[data-message-id="Q304"]', 'Q304'], [() => p.locator('[data-kept-card] .kept-go'), '[data-message-id="Q304-answer"] li', 'Q304-answer']]) {
      if (s.phone) await p.evaluate(() => scrollTo(0, 0));
      await p.waitForTimeout(300);
      if (!(await p.locator('[data-side-panel]').count())) await about();
      await p.waitForTimeout(400); await s.press(press()); await p.waitForTimeout(600);
      assert.equal(await p.locator('[data-side-panel]').count(), s.phone ? 0 : 1, 'the panel');
      const top = await under(p, sel), on = await p.evaluate(() => document.activeElement?.closest('[data-message-id]')?.dataset.messageId);
      console.log(width, sel, 'is', top, 'px under the top; focus on', on); assert.ok(top >= 0 && top < 40, 'at the top'); assert.equal(on, focus);
      if (!s.phone) assert.equal((await p.locator('[data-outline] [aria-current]').innerText()).trim(), 'What to try first', 'the topic marked');
      await s.snap(`jump-${width}-${focus}`);
    }
    await s.close();
  });
const reply = (w, id) => step(`${w}: a reply sent and answered`, async () => {
    const { p, close } = await open(w, id);
    await p.locator('[data-chat-composer] textarea').fill('The low one gets lost.'); await p.getByRole('button', { name: 'Send', exact: true }).click();
    await p.locator('[data-pane=chat]').getByText(ANSWER).waitFor();
    const q = read('questions.json').find(x => x.followUp === id && x.text === 'The low one gets lost.'); assert.equal(read('question-answers.json')[q.id].text, ANSWER);
    await close();
  });
try {
  await Promise.all([mouse().then(() => reply(1440, 'Q1')), touch().then(() => reply(402, 'Q2')), places(1440), places(402)]);
  if (failed.length) process.exitCode = 1; else console.log('live ok');
} finally { await b.close(); srv.kill(); fs.rmSync(dir, { recursive: true, force: true }); }
