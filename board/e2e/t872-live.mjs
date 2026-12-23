#!/usr/bin/env node
// T872's live check, on the real board server (core/board/server.mjs) over a scratch project, at 1440 and 402: each of the
// four verdicts on a real study and Change after it, on disk; a study with no look dropped, with its reason; a side thread from picked words to the line brought back, the
// chat's place and both half-written replies kept; and a prototype's look in For you opening its idea at the card.
// The answers are a stand-in's (RINGMASTER_CLAUDE), so no Claude runs; `--real` is one round trip with the real agent instead. `--snaps` takes pictures on the way.
//   node board/e2e/t872-live.mjs <this tree's built board/dist> [--real]   (board/e2e/t872-pc.sh live [--real])
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

const dist = path.resolve(process.argv[2] ?? 'board/dist'), root = path.resolve(new URL('../..', import.meta.url).pathname), out = process.env.HEAVY_OUT ?? '/tmp';
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't872-live-')), repo = path.join(dir, 'proj'), data = rel => path.join(repo, '.ringmaster', rel), previews = path.join(dir, 'previews');
const put = (f, v, mode) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === 'string' ? v : JSON.stringify(v, null, 2), { mode }); };
const read = f => JSON.parse(fs.readFileSync(data(f), 'utf8'));
const ago = m => new Date(Date.now() - m * 60_000).toISOString();
const REAL = process.argv.includes('--real'), SNAPS = process.argv.includes('--snaps'), ANSWER = 'Lift the low pitch by a third.', WIDTHS = [1440, 402], HOWS = ['proceed', 'refine', 'park', 'drop'];
const LONG = 'It could, and **pitch** is the easiest thing to hear on a busy map.\n\n- Short wires high, long ones low\n\n' + Array.from({ length: 5 }, (_, i) => `Paragraph ${i + 1}: a map with forty wires has only a few lit at any moment, and the ear picks a new note out of three far sooner than the eye finds a lit wire among forty.`).join('\n\n');
const WORDS = 'only a few lit at any moment';
// Q1: side threads at 1440. Q2: at 402. Q3: the idea whose card T5 published the study `rail`
const talk = (id, n) => [{ id: `Q${id}`, at: ago(900), text: `Should each wire hum at its own pitch? (${id})`, brainstorm: true, ...(id === 3 ? { studies: ['T5'] } : {}) },
  ...Array.from({ length: n }, (_, i) => ({ id: `Q${id}${String(i + 1).padStart(2, '0')}`, at: ago(800 - i * 10), followUp: `Q${id}`, brainstorm: true, text: `Turn ${i + 1}: and then?` }))];
const qs = [...talk(1, 4), ...talk(2, 4), ...talk(3, 4)];
const loose = WIDTHS.flatMap(w => HOWS.map(h => `${h}-${w}`));
const look = (id, name, title) => ({ id, title, what: 'Open it and say which way to go', link: `http://localhost:4790/${name}/`, study: true, asked: ago(30) });
put(data('config.json'), { name: 'proj' });
put(data('decisions.json'), { decide: [], run: [], look: [look('L-T5', 'rail', 'The rail'), ...loose.map(n => look(`L-${n}`, n, `Study ${n}`))] });
put(data('team-status.json'), { updated: ago(0), people: [{ who: 'PM', now: 'Reading reports', since: ago(30), next: [] }], done: [] });
for (const f of ['next.json', 'todo.json']) put(data(f), []);
put(data('taken.json'), [{ id: 'T5', text: 'A study of the rail', at: ago(80), finished: { at: ago(40), by: 'done' } }]);
put(data('ids.json'), { last: { T: 60, Q: 400, F: 0, D: 0 }, queued: {}, done: {} });
put(data('questions.json'), qs);
put(data('question-answers.json'), Object.fromEntries(qs.map(q => [q.id, { at: new Date(Date.parse(q.at) + 60000).toISOString(), text: LONG, name: 'Wires that hum', stand: 'Three pitches to try' }])));
put(data('question-read.json'), {});
const pages0 = ['rail', ...loose, ...WIDTHS.map(w => `bare-${w}`)]; // bare-*: published, no look asked
for (const n of pages0) put(path.join(previews, n, 'index.html'), `<title>${n}</title>`);
put(path.join(previews, '.studies.json'), Object.fromEntries(pages0.map(n => [n, { project: 'proj', at: ago(35), ...(n === 'rail' ? { card: 'T5' } : {}) }])));
put(path.join(dir, 'machine.json'), { designer: 'Sam', projects: [repo], previewsDir: previews });
put(path.join(dir, 'claude'), `#!/usr/bin/env node
process.stdin.resume(); setTimeout(() => { console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: ${JSON.stringify(ANSWER)}, session_id: 's1', total_cost_usd: 0 })); process.exit(0); }, 1200);
`, 0o755);

const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('RINGMASTER_') && k !== 'INVOCATION_ID'));
const srv = spawn('node', [path.join(root, 'core/board/server.mjs')], { env: { ...env, RINGMASTER_CONFIG: dir + '/machine.json', RINGMASTER_HARNESS: dir + '/h', RINGMASTER_STATE: dir + '/state', RINGMASTER_STATE_ROOT: dir + '/state', RINGMASTER_BOARD_PORT: '0', RINGMASTER_BOARD_DIST: dist, RINGMASTER_NOTIFY: 'off', ...(REAL ? {} : { RINGMASTER_CLAUDE: dir + '/claude' }), RINGMASTER_USAGE_DIR: dir + '/usage' }, stdio: ['ignore', 'pipe', 'inherit'] });
const base = await new Promise((res, rej) => { let said = ''; srv.stdout.on('data', d => { said += d; const port = /localhost:(\d+)/.exec(said)?.[1]; if (port) res(`http://localhost:${port}/`); }); srv.once('exit', () => rej(new Error('server exited: ' + said))); });
const b = await chromium.launch({ executablePath: exe, headless: true });
const until = async (what, f, ms = 10000) => { for (const end = Date.now() + ms; ;) { let v; try { v = await f(); } catch {} if (v) return v; if (Date.now() > end) throw new Error('never: ' + what); await new Promise(r => setTimeout(r, 150)); } };
const failed = [], pages = new Set();
const step = async (name, f) => { try { await f(); console.log('ok  ', name); } catch (e) { failed.push(name); console.error('FAIL', name, '·', e.message.split('\n').slice(0, 6).join(' | '));
  for (const [p, w] of pages) if (name.startsWith(w)) await p.screenshot({ path: `${out}/failed-${name.split(':')[0]}-${name.split(' ')[1]}.png` }).catch(() => {}); } };
const mark = id => { try { return read('ideas.json')[id] ?? {}; } catch { return {}; } };
const looks = () => read('decisions.json').look.map(l => l.id);

async function open(width, id, tab = 'idea') {
  const phone = width === 402, ctx = await b.newContext({ viewport: { width, height: phone ? 874 : 900 }, deviceScaleFactor: 2, colorScheme: 'light', isMobile: phone, hasTouch: phone }), p = await ctx.newPage();
  const entry = [p, String(width)]; pages.add(entry);
  p.setDefaultTimeout(10000);
  p.on('pageerror', e => { console.error('page error', width, e); process.exitCode = 1; });
  await p.goto(new URL(`?mode=light&tab=${tab}&idea=${encodeURIComponent(id)}`, base).href, { waitUntil: 'load' });
  await p.locator('#rm-startup').waitFor({ state: 'detached' });
  if (tab === 'idea') await p.locator(`[data-pane="chat"][data-idea="${id}"]`).waitFor();
  await p.waitForTimeout(1200);
  const press = async l => { await (phone ? l.tap() : l.click()); await p.waitForTimeout(600); };
  const snap = async name => { if (SNAPS) await p.screenshot({ path: `${out}/live-${name}-${width}.png` }); };
  return { p, phone, press, snap, close: async () => { pages.delete(entry); await ctx.close(); } };
}

const verdicts = width => step(`${width}: verdicts, all four on a real study, Change after each`, async () => {
  for (const how of HOWS) {
    const name = `${how}-${width}`, id = `study:${name}`, s = await open(width, id), { p } = s, card = p.locator('[data-prototype-card]');
    await card.waitFor();
    const at = await p.locator('[data-verdict]').evaluateAll(els => els.map(e => { const r = e.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)]; }));
    assert.equal(at.length, 4); assert.equal(new Set(at.map(r => r[1])).size, 1, `one row: ${JSON.stringify(at)}`);
    assert.equal(await p.locator('[data-study-outcome], [data-park-dialog], [data-park], [data-drop]').count(), 0, 'the old buttons are gone');
    if (how === 'proceed') console.log(width, 'the four buttons [left, top, wide, tall]:', JSON.stringify(at));
    await s.press(p.locator(`[data-verdict=${how}]`));
    if (how === 'refine') {
      assert.ok(await p.evaluate(() => !!document.activeElement?.closest('[data-refine]')), 'its box has the focus');
      await p.locator('[data-refine] textarea').fill('Palette C too'); await s.press(p.locator('[data-refine-send]'));
    }
    const v = await until(`${how} on disk`, () => mark(id).verdict);
    assert.equal(v.how, how); assert.ok(!looks().includes(`L-${name}`), 'its look is cleared');
    await p.locator(`[data-verdict-given=${how}]`).waitFor(); assert.equal(await p.locator('[data-verdict]').count(), 0);
    if (how === 'refine') assert.equal(v.words, 'Palette C too');
    if (how === 'park' || how === 'drop') {
      await p.locator('[data-verdict-why] input').fill('after netcode'); await s.press(p.locator('[data-verdict-why] button[type=submit]'));
      await until('its reason on disk', () => mark(id).verdict.words === 'after netcode');
      await p.locator('[data-verdict-why]').waitFor({ state: 'detached' });
    }
    if (how === 'park') await s.snap('given');
    await s.press(p.locator('[data-verdict-change]'));
    await until('taken back on disk', () => !mark(id).verdict && looks().includes(`L-${name}`));
    await until('the four again', async () => (await p.locator('[data-verdict]').count()) === 4);
    await s.close();
  }
});

const nolook = width => step(`${width}: nolook, an open study with no look up is dropped from its card, its reason first`, async () => {
  const name = `bare-${width}`, s = await open(width, `study:${name}`), { p } = s, card = p.locator('[data-prototype-card]');
  await card.waitFor(); assert.deepEqual(await card.locator('button').allInnerTexts(), ['Drop']);
  await s.press(p.locator('[data-study-drop]'));
  assert.ok(await p.evaluate(() => !!document.activeElement?.closest('[data-study-drop-why]')), 'its reason has the focus');
  await s.snap('nolook');
  const why = p.locator('[data-study-drop-why] input'), go = p.locator('[data-study-drop-why] button');
  await why.fill('not needed');
  // the first try is lost on its way: said on the card, the reason still there for the second
  await p.route('**/api/action*', r => r.abort());
  await s.press(go); await p.locator('[data-verdict-refused]').waitFor(); assert.equal(await why.inputValue(), 'not needed', 'the reason is kept');
  await p.unroute('**/api/action*');
  await s.press(go);
  await card.waitFor({ state: 'detached' });
  await p.locator('[data-study-line]').getByText('Dropped: not needed').waitFor();
  await s.close();
  const again = await open(width, `study:${name}`); await again.p.locator('[data-study-line]').getByText('Dropped: not needed').waitFor(); await again.close();
});

/** picks `words` in message `key` and presses the way to a side thread */
async function pick(s, key) {
  const { p } = s;
  await p.evaluate(([key, words]) => {
    const walk = document.createTreeWalker(document.querySelector(`[data-message-id="${key}"] article > :last-child`), NodeFilter.SHOW_TEXT);
    for (let n; (n = walk.nextNode());) { const i = n.data.indexOf(words); if (i < 0) continue;
      const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + words.length);
      const el = n.parentElement; el.dispatchEvent(new PointerEvent('pointerdown', { button: 0, bubbles: true }));
      getSelection().removeAllRanges(); getSelection().addRange(r);
      el.dispatchEvent(new PointerEvent('pointerup', { button: 0, bubbles: true })); return; }
    throw new Error('no such words');
  }, [key, WORDS]);
  const way = s.phone ? p.locator('[data-selection-bar]').getByText('Side thread') : p.locator('[role=menu]').getByText('Start a side thread');
  await way.waitFor(); await p.waitForTimeout(400); await s.press(way);
  await p.locator('[data-side-thread]').waitFor(); await p.waitForTimeout(500);
}
const sides = (width, id) => step(`${width}: side thread, words to the line brought back, place and replies kept`, async () => {
  const s = await open(width, id), { p } = s, key = `${id}02-answer`, main = p.locator('[data-chat-composer] textarea'), box = p.locator('#side-reply');
  const shut = async () => { await s.press(p.locator('[data-side-panel] button[aria-label="Close"]')); await p.locator('[data-side-panel]').waitFor({ state: 'detached' }); await p.waitForTimeout(500); };
  // where the message read from stands on the screen
  const top = () => p.evaluate(key => Math.round(document.querySelector(`[data-message-id="${key}"]`).getBoundingClientRect().top), key);
  await main.fill('half a reply');
  await p.evaluate(key => document.querySelector(`[data-message-id="${key}"]`).scrollIntoView({ block: 'start' }), key); await p.waitForTimeout(500);
  const start = await top();
  await pick(s, key);
  assert.ok(await p.evaluate(() => document.activeElement?.id === 'side-reply'), `the new thread's box has the focus, not ${await p.evaluate(() => document.activeElement?.outerHTML.slice(0, 90))}`);
  assert.ok(await main.evaluate(e => !!e.closest('[inert]')), 'the chat’s box is out of use');
  const during = await top();
  await box.fill('Half an aside'); await shut();
  console.log(width, 'the message read from is at', start, 'px, with the panel open', during, ', after', await top());
  assert.ok(Math.abs((await top()) - start) <= 2, 'the place is kept');
  assert.equal(await main.inputValue(), 'half a reply'); assert.equal((mark(id).sides ?? []).length, 0, 'none made by looking');
  await pick(s, key);
  assert.equal(await box.inputValue(), 'Half an aside', 'its own half-written reply too');
  await box.fill('Which three?'); await box.press('Enter');
  const made = await until('made on disk', () => mark(id).sides?.[0]);
  assert.deepEqual([made.on, made.by, made.line, made.turns[0].text], [`${id}02`, 'answer', WORDS, 'Which three?']);
  const focused = () => p.evaluate(() => { const at = document.activeElement; return at?.id === 'side-reply' ? 'box' : at?.closest('[data-side-panel]') ? 'panel' : at?.outerHTML.slice(0, 90); });
  assert.equal(await focused(), 'panel', 'focus waits in the panel');
  await p.locator('[data-side-panel]').getByText(ANSWER).waitFor(); await p.waitForTimeout(300);
  assert.equal(await focused(), s.phone ? 'panel' : 'box', 'focus once answered');
  assert.equal(await p.locator('[data-pane=chat]').getByText(ANSWER).count(), 0, 'not in the main chat');
  await s.press(p.locator('[data-side-back]'));
  await p.locator('[data-side-brought]').waitFor(); await s.snap('side');
  await shut();
  assert.equal(await p.evaluate(() => !!document.querySelector('[data-chat-composer] textarea').closest('[inert]')), false, 'the chat’s box is back');
  assert.equal(await main.inputValue(), 'half a reply');
  assert.ok(Math.abs((await top()) - start) <= 2, `the place is kept (${start}, now ${await top()})`);
  const line = p.locator(`[data-side-line="${made.id}"]`); assert.ok((await line.innerText()).includes(ANSWER)); await line.scrollIntoViewIfNeeded(); await s.snap('brought');
  await s.press(line.locator('button')); await p.locator(`[data-side-thread="${made.id}"]`).getByText('Which three?').waitFor();
  await s.press(p.locator('[data-side-remove]')); await until('removed on disk', () => mark(id).sides?.[0]?.removed);
  await p.locator('[data-side-panel]').waitFor({ state: 'detached' });
  assert.ok((await line.innerText()).includes(ANSWER), 'its line stays'); assert.equal(await line.locator('button').count(), 0);
  await s.close();
});

/** One round trip with the real agent: a line picked, a message sent, its answer, and the line it writes to bring back. */
const real = () => step('1440: real agent, a side thread sent, answered and brought back', async () => {
  const s = await open(1440, 'Q1'), { p } = s, box = p.locator('#side-reply'), said = what => console.log(new Date().toISOString().slice(11, 19), what), long = 240_000;
  await pick(s, 'Q102-answer');
  await box.fill('In one sentence: is a few more like three, or like ten?'); await box.press('Enter');
  const made = await until('made on disk', () => mark('Q1').sides?.[0]); said(`sent, ${made.id}: ${made.turns[0].text}`);
  const answer = await until('an answer', () => read('question-answers.json')[made.turns[0].id], long); said(`answered: ${JSON.stringify(answer).slice(0, 700)}`);
  assert.ok(answer.text && !answer.failed, 'a real answer');
  await p.locator(`[data-message-id="side-${made.turns[0].id}-answer"]`).waitFor(); await p.waitForTimeout(600);
  await s.press(p.locator('[data-side-back]')); said('Bring back pressed');
  await p.locator('[data-side-brought]').waitFor({ timeout: long }); said(await p.locator('[data-side-brought]').innerText());
  await p.waitForTimeout(600); await s.snap('real');
  await s.press(p.locator('[data-side-panel] button[aria-label="Close"]')); await p.locator('[data-side-panel]').waitFor({ state: 'detached' });
  const line = p.locator(`[data-side-line="${made.id}"]`); said(`in the chat: ${await line.innerText()}`);
  await s.press(line.locator('button')); await p.locator(`[data-side-thread="${made.id}"]`).waitFor(); said('and it opens its thread');
  await s.close();
});

const jump = width => step(`${width}: jump, a prototype's look in For you opens its idea at the card`, async () => {
  const s = await open(width, 'Q1', 'project'), { p } = s, front = p.locator('[data-depth="0"] [data-stack-card]');
  await s.press(p.locator('.fy-bar'));
  for (let i = 0; i < 20 && (await front.getAttribute('data-stack-card')) !== 'L-T5'; i++) { await p.keyboard.press('ArrowDown'); await p.waitForTimeout(500); }
  assert.equal(await front.getAttribute('data-stack-card'), 'L-T5');
  await s.press(front);
  const card = p.locator('[data-pane="chat"][data-idea="Q3"] [data-prototype-card]'); await card.waitFor(); await p.waitForTimeout(900);
  const r = await card.boundingBox(), foot = await p.locator('[data-chat-composer]').boundingBox();
  console.log(width, 'the card is at', Math.round(r.y), 'to', Math.round(r.y + r.height), 'and the reply box starts at', Math.round(foot.y));
  assert.ok(r.x >= 0 && r.x + r.width <= width && r.y >= 0 && r.y + r.height <= foot.y + 1, 'the whole card is in sight');
  assert.ok(await card.evaluate(e => e === document.activeElement), 'and has the focus');
  assert.equal(await p.getByRole('dialog').count(), 0, 'no dialog over it');
  await s.close();
});
try {
  if (REAL) await real();
  else {
    await Promise.all([...WIDTHS.map(verdicts), ...WIDTHS.map(nolook), sides(1440, 'Q1'), sides(402, 'Q2')]);
    await Promise.all(WIDTHS.map(jump));
  }
  // the real agent's side of a failure goes with the scratch folder otherwise
  if (REAL && failed.length) for (const f of fs.readdirSync(dir, { recursive: true }).filter(f => f.endsWith('asker.log'))) console.error(fs.readFileSync(path.join(dir, f), 'utf8').slice(-3000));
  if (failed.length) process.exitCode = 1; else console.log('live ok');
} finally { await b.close(); srv.kill(); fs.rmSync(dir, { recursive: true, force: true }); }
