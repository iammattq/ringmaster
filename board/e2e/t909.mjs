// T909, T1027: the Ideas list, where an idea stays Active until the designer's Done. Run from board/ on the PC (t909-pc.sh,
// which builds the base's board and this one). The same made-up facts on both (t909-sample.mjs), each side's rows worked out by
// its own core/board/ideas.mjs (T909_CORE: the base's). <frame>-<width>-<mode>-{before,after}.png at 1440 and 390, light and dark:
//   list  an idea whose tasks have all landed, among the rest, a chat beside it at 1440      chat  that idea's chat, for its head
//   menu  its row's "…" open      done  the Done group open      line  "Questions and old studies" open (all but the list: after alone)
// and done-390.mp4: Done pressed on the shipped row, the line it leaves, and Show it.
// `--before` takes the before frames alone (FIXTURE_DIST: the base's build). `--shots list,done-390`: only names starting so.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { sample } from './t909-sample.mjs';

const out = process.env.HEAVY_OUT;
if (!out) throw new Error('HEAVY_OUT: where the pictures go (ringmaster heavy --kind capture sets it)');
const before = process.argv.includes('--before'), side = before ? 'before' : 'after';
const arg = process.argv.indexOf('--shots'), only = arg < 0 ? null : process.argv[arg + 1].split(',');
const { ideasOf } = await import(path.resolve(process.env.T909_CORE ?? '../core', 'board/ideas.mjs'));
const pause = ms => new Promise(r => setTimeout(r, ms));
const SHIPPED = 'Q940', OPEN = 'Q955'; // the row pressed, and the chat open beside the list

const state = JSON.parse(fs.readFileSync('e2e/fixture/ideas-chat.json', 'utf8')), now = state.recordedAt;
// named as the fixture server serves it: a press goes to the project on screen by name (T908), or it comes back with the stock board
state.project.name = state.projects[0].name = 'sample-app';
const { doneFrom, questionsFrom, summaries, marks, ...facts } = sample(now);
Object.assign(state, facts, { queue: { ...state.queue, ...facts.queue }, progress: { ...state.progress, ...facts.progress } });
const made = ideasOf({ ...state, doneFrom, questionsFrom, summaries, marks }, Date.parse(now));
Object.assign(state, { ideas: made.ideas, cardIdea: made.cardIdea, itemIdea: made.itemIdea, inReview: made.inReview });
console.log(`${side} rows: ${made.ideas.map(i => `${i.id} ${i.aside ? 'line' : i.state}${i.badge ? ` (${i.badge})` : ''}`).join(', ')}`);

const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const browser = await chromium.launch({ executablePath });
const tmp = fs.mkdtempSync((process.env.TMPDIR ?? '/tmp') + '/t909-'), file = `${tmp}/state.json`;
fs.writeFileSync(file, JSON.stringify(state));

/** The board at `width`, over a server of its own: a press in one picture would show in the rest. */
async function open(width, mode, id, still = true) {
  const server = spawn(process.execPath, ['e2e/fixture-server.mjs'], { env: { ...process.env, FIXTURE_STATE: file, FIXTURE_NOW: now, FIXTURE_PULSE_MS: '0' }, stdio: ['ignore', 'pipe', 'inherit'] });
  const url = String((await once(server.stdout, 'data'))[0]).match(/http:\S+/)[0], phone = width < 500;
  const ctx = await browser.newContext({ viewport: { width, height: phone ? 844 : 900 }, deviceScaleFactor: 2, colorScheme: mode, reducedMotion: still ? 'reduce' : 'no-preference', isMobile: phone, hasTouch: phone });
  const p = await ctx.newPage(), press = async l => { await (phone ? l.tap() : l.click()); await pause(600); };
  p.setDefaultTimeout(8000);
  p.on('pageerror', e => { console.error('page error', width, mode, e.message); process.exitCode = 1; });
  await p.clock.setFixedTime(new Date(now));
  await p.goto(`${url}/?mode=${mode}&tab=idea&idea=${id}`, { waitUntil: 'networkidle' });
  await p.evaluate(() => document.fonts.ready);
  await p.waitForSelector('#rm-startup', { state: 'detached' });
  await p.locator(`[data-pane="chat"][data-idea="${id}"]`).waitFor(); await pause(800);
  return { p, phone, press, row: p.locator(`[data-ideas=active] [data-id="${SHIPPED}"]`),
    // on a phone the list is the strip's first page
    toList: async () => { if (phone) await press(p.locator('[data-pills] button').first()); }, close: async () => { await ctx.close(); server.kill(); } };
}
const ids = l => l.evaluateAll(els => els.map(e => e.getAttribute('data-id')));
const fold = (name, want) => async s => {
  await s.toList(); await s.press(s.p.locator(`[data-fold=${name}]`));
  assert.deepEqual((await ids(s.p.locator(`[data-ideas=${name}] [data-id]`))).sort(), want);
  // Done open shows the closed line too, still closed under it. On a phone the page's end, where its arrow is clear of the "+"
  if (s.phone) {
    await s.p.evaluate(() => scrollTo(0, document.documentElement.scrollHeight)); await pause(500);
    const [add, line] = await s.p.evaluate(() => ['[data-fab-menu]', '[data-fold=line]'].map(x => { const r = document.querySelector(x).getBoundingClientRect(); return [Math.round(r.top), Math.round(r.bottom)]; }));
    console.log(name, 'the + [top, bottom]:', add, 'the closed line:', line);
    assert.ok(line[1] <= add[0], 'the closed line is clear of the +');
    return;
  }
  await s.p.locator(name === 'done' ? '[data-fold=line]' : `[data-ideas=${name}]`).evaluate(e => e.scrollIntoView({ block: 'end' })); await pause(300);
};
const FRAMES = {
  list: [OPEN, async s => { await s.toList(); assert.equal(await s.row.locator('[data-badge]').innerText(), before ? 'Built: review it' : 'Shipped, 2 tasks'); }],
  chat: [SHIPPED, async s => {
    if (s.phone) { for (let still = 0; still < 5;) { still = await s.p.evaluate(() => { const at = scrollY; scrollTo(0, 0); return at === 0; }) ? still + 1 : 0; await pause(200); } } // (the chat goes on to its newest by itself as it opens)
    const l = await s.p.locator('[data-chat-head] button').evaluateAll(els => els.map(e => { const r = e.getBoundingClientRect(); return [e.getAttribute('aria-label') ?? e.textContent, Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.height)]; }));
    console.log(s.p.viewportSize().width, 'the head [button, left, top, right, tall]:', JSON.stringify(l));
    assert.equal(await s.p.locator('[data-chat-done]').count(), 1);
    if (s.phone) assert.ok(l.every(x => x[2] > 180 && x[3] <= 390), 'the head is in sight');
  }],
  menu: [OPEN, async s => { await s.toList(); await s.press(s.row.locator('[data-row-more]')); assert.deepEqual(await s.p.locator('[data-move]').allInnerTexts(), ['Done', 'Park', 'Drop']); }],
  done: [OPEN, fold('done', ['Q970', 'Q972', 'Q974'])],
  line: [OPEN, fold('line', ['Q980', 'Q981', 'Q982', 'study:t985-tile-colours', 'study:t987-level-map'])],
};
const wanted = name => !only || only.some(o => name.startsWith(o));

async function shot([frame, width, mode]) {
  const name = `${frame}-${width}-${mode}`, [id, then] = FRAMES[frame];
  if (!wanted(name)) return;
  const s = await open(width, mode, id), { p } = s;
  try {
    await then(s);
    if (!s.phone) await p.mouse.move(2, 2);
    await pause(300);
    const [wide, view] = await p.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
    if (!before) assert.ok(wide <= view, `${name}: nothing runs off the side (${wide} of ${view})`);
    await p.screenshot({ path: `${out}/${name}-${side}.png`, animations: 'disabled', caret: 'hide' });
  } catch (e) { await p.screenshot({ path: `${out}/failed-${name}-${side}.png` }).catch(() => {}); throw e; } finally { await s.close(); }
}
/** The clip, from the frames the browser paints, each held until the next. */
async function clip() {
  if (before || !wanted('done-390.mp4')) return;
  const s = await open(390, 'light', OPEN, false), { p } = s, dir = `${tmp}/clip`, frames = [];
  fs.mkdirSync(dir);
  try {
    await s.toList();
    const cdp = await p.context().newCDPSession(p);
    cdp.on('Page.screencastFrame', f => { const png = `${dir}/${String(frames.length).padStart(4, '0')}.png`; fs.writeFileSync(png, Buffer.from(f.data, 'base64')); frames.push([png, f.metadata.timestamp]); void cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }); });
    await cdp.send('Page.startScreencast', { format: 'png' });
    await pause(1500);
    await s.press(s.row.locator('[data-idea-done]'));
    await p.locator(`[data-ideas=active] [data-moved="${SHIPPED}"]`).waitFor();
    console.log('the line left:', (await p.locator(`[data-moved="${SHIPPED}"] p`).innerText()));
    await pause(2500);
    await s.press(p.locator('[data-moved-show]'));
    await pause(1500); await s.toList(); await p.locator(`[data-ideas=done] [data-id="${SHIPPED}"]`).waitFor(); await pause(2000);
    await cdp.send('Page.stopScreencast');
    const end = Date.now() / 1000;
    fs.writeFileSync(`${dir}/list`, frames.map(([f, t], n) => `file '${f}'\nduration ${Math.max(0.02, (frames[n + 1]?.[1] ?? end) - t).toFixed(3)}`).join('\n') + `\nfile '${frames.at(-1)[0]}'\n`);
    const r = spawnSync('ffmpeg', ['-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', `${dir}/list`, '-vf', 'fps=30,scale=trunc(iw/2)*2:trunc(ih/2)*2', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', `${out}/done-390.mp4`], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr ?? String(r.error));
    console.log('clip:', frames.length, 'frames');
  } catch (e) { await p.screenshot({ path: `${out}/failed-clip.png` }).catch(() => {}); throw e; } finally { await s.close(); }
}
try {
  const left = (before ? ['list'] : Object.keys(FRAMES)).flatMap(f => [1440, 390].flatMap(w => ['light', 'dark'].map(m => [f, w, m])));
  await Promise.all(Array.from({ length: 3 }, async () => { for (let x; (x = left.shift());) try { await shot(x); } catch (e) { process.exitCode = 1; console.error('FAILED', side, x, e.message.split('\n').slice(0, 6).join(' | ')); } }));
  try { await clip(); } catch (e) { process.exitCode = 1; console.error('FAILED clip', e.message.split('\n').slice(0, 6).join(' | ')); }
} finally { await browser.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
