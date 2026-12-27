// T1052: on the real page, at 1440 and 402, each window is opened and pressed outside. One that needs a response stays,
// its typed words whole, and the press reaches nothing under it; one that only informs closes; one with a box closes only
// while the box is empty. Each that stayed then closes by its ✕, Escape or, on the phone, pulled down. Run from board/ on
// the PC (t1052-pc.sh). The boards are samples.
//   (nothing)   every window       --only=a,b   the windows, or clips, whose name starts so       --clips   the two clips
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { parseDoc } from '../../core/knowledge-docs.mjs';
import { details, pmPanel } from './flow-lib.mjs';

const flag = f => process.argv.includes(f), only = process.argv.find(a => a.startsWith('--only='))?.slice(7).split(','), picked = n => !only || only.some(o => n.startsWith(o));
const tmp = fs.mkdtempSync((process.env.TMPDIR ?? '/tmp') + '/t1052-'), out = process.env.HEAVY_OUT ?? tmp;
const pause = ms => new Promise(r => setTimeout(r, ms)), read = f => JSON.parse(fs.readFileSync(`e2e/fixture/${f}.json`, 'utf8'));
const WORDS = 'Half a thought, not sent yet';

// the board: the sample's, with a pair, an alarm with a button, a release ready, a question answered and one waiting
const stock = (() => {
  const s = read('state'), pair = read('pair'), ago = m => new Date(Date.parse(s.recordedAt) - m * 60_000).toISOString();
  s.queue = { ...s.queue, decide: [...s.queue.decide, ...pair.decide], look: [...s.queue.look, ...pair.look] };
  s.releases = read('releases').base;
  s.watch.runs = [{ id: 'W-eng4', title: 'eng4 silent 25 min', what: 'eng4 has a task but hasn’t done anything for 25 minutes.', commands: [], at: ago(5) }];
  s.pm = { state: 'working', since: ago(4), tokens: 320_000, cost: 3.2 }; // its context red: Restart PM is offered
  s.hidden = ['PM']; // its screen can be watched
  const lines = s.releases.versions[0].lines;
  s.doneGroups = [{ version: 'v0.4.0', status: 'planned', count: lines.length, cards: lines.map(l => ({ id: l.id, text: l.text })) }];
  s.metrics = read('metrics'); s.metrics.at(-1).breakages = { harness: { repairs: 1, incidents: null, items: ['F14'] }, board: { repairs: 0, incidents: null, items: [] } };
  s.next = (s.next ?? []).map(t => (t.id === 'T7' ? { ...t, question: 'Q9501', images: ['.ringmaster/attachments/notes.md'] } : t));
  s.questions = [{ id: 'Q9500', at: ago(20), text: 'How should the settings page grow?', answer: { at: ago(19), text: 'By section, one at a time.' }, idea: 'T5' }, { id: 'Q9502', at: ago(18), text: 'Which section should come first?', answer: { at: ago(17), text: 'Account, as most people look for it.' } }, { id: 'Q9501', at: ago(4), text: 'Is the staging key still the old one?' }];
  return s;
})();
const ideas = read('ideas-chat'), REVIEW = ideas.questions.find(q => q.id === 'Q925').reviews[0].id;
ideas.project.name = ideas.projects[0].name = 'sample-app';
ideas.queue.decide = [41, 42].map(n => ({ id: `D-T${n}m`, title: `Merge T${n}: a sample change?`, q: `T${n} passed its review.`, rec: 'Merge', options: ['Merge', 'Hold'], branch: `feature/t${n}`, head: `${n}23456789abcdef0123456789abcdef01234567`.slice(0, 40), asked: ideas.recordedAt }));
for (const i of ideas.ideas) if (i.id === 'Q925') i.track = { ...i.track, Concept: [{ text: 'fade.md', open: { kind: 'concept', id: 'fade.md' } }], Review: [{ text: 'Fable review', open: { kind: 'review', id: REVIEW } }] };
const documents = fs.readdirSync('e2e/fixture/knowledge').sort().map(f => parseDoc(fs.readFileSync(`e2e/fixture/knowledge/${f}`, 'utf8'), f.slice(0, -3)));

const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const browser = await chromium.launch({ executablePath }), servers = [], bad = [];
let pages = 0;
async function serve(state) {
  const file = `${tmp}/board-${++pages}.json`;
  fs.writeFileSync(file, JSON.stringify(state));
  const server = spawn(process.execPath, ['e2e/fixture-server.mjs'], { env: { ...process.env, FIXTURE_STATE: file, FIXTURE_NOW: state.recordedAt, FIXTURE_PULSE_MS: '0' }, stdio: ['ignore', 'pipe', 'inherit'] });
  servers.push(server);
  return { url: String((await once(server.stdout, 'data'))[0]).match(/http:\S+/)[0], stop: () => server.kill() };
}
// the PM's panel is where some of them open from: it stays up under them
const DIALOG = '[role=dialog]:not([data-pm-panel], :has([data-pm-panel]), .fy-floating, [data-fab-content], [data-side-panel], [data-side-panel] *, [inert] *)', POP = '[data-popover]:visible';
async function open(width, state, query, { motion = false, mode = 'dark' } = {}) {
  const phone = width < 500, { url, stop } = await serve(state);
  const ctx = await browser.newContext({ viewport: { width, height: phone ? 874 : 900 }, deviceScaleFactor: motion ? 2 : 1, colorScheme: mode, reducedMotion: motion ? 'no-preference' : 'reduce', isMobile: phone, hasTouch: phone });
  const p = await ctx.newPage();
  p.setDefaultTimeout(6000);
  p.on('pageerror', e => bad.push(`page error ${width}: ${e.message}`));
  await p.clock.setFixedTime(new Date(state.recordedAt));
  await p.route('**/api/knowledge-docs*', r => r.fulfill({ json: { ok: true, documents } }));
  await p.route('**/api/touch**', r => r.fulfill({ json: { touch: /-T4[12]m/.test(r.request().postData() ?? '') } }));
  await p.route('**/api/action**', r => {
    const a = r.request().postDataJSON() ?? {}, d = a.kind === 'answer' && a.text === 'Merge' && state.queue.decide.find(d => d.id === a.id);
    return d ? r.fulfill({ status: 428, json: { ok: false, sign: { payload: JSON.stringify({ project: 'sample-app', items: [{ id: d.id, title: d.title, words: 'Merge', branch: d.branch, head: d.head }] }), challenge: 'c2FtcGxl', rpId: 'localhost', allow: [], trial: true } } }) : r.continue();
  });
  await p.route(/notes\.md/, r => r.fulfill({ contentType: 'text/plain', body: 'Shortcuts people asked for\n\nSlash opens the search box; Escape leaves it.' }));
  let live; await p.routeWebSocket(/\/api\/live/, ws => { live = ws; ws.connectToServer(); });
  await p.goto(`${url}/?mode=${mode}${query}`, { waitUntil: 'networkidle' });
  await p.waitForSelector('#rm-startup', { state: 'detached' });
  await p.addStyleTag({ content: '.fy-bar { animation: none !important; }' });
  await pause(700);
  const press = async (l, ms = 700) => { l = l.first(); await (phone ? l.tap() : l.click()); await pause(ms); };
  const sent = []; p.on('request', q => { if (q.method() === 'POST') sent.push(q.postData() ?? ''); });
  const s = { p, phone, sent, width, press, say: state => live.send(JSON.stringify({ type: 'state', state })), close: async () => { await ctx.close(); stop(); } };
  s.pill = async n => { if (phone) await press(p.locator(`[data-pill="${n}"]`)); };
  return s;
}
/** A press outside at a point: a finger's on the phone. */
const at = async (s, [x, y]) => { await (s.phone ? s.p.touchscreen.tap(x, y) : s.p.mouse.click(x, y)); await pause(700); };
/** From here on, what reaches the page itself: a press that a window kept for itself doesn't. */
const watch = p => p.evaluate(() => { window.hits = []; for (const t of ['pointerdown', 'click']) document.getElementById('root').addEventListener(t, e => window.hits.push(`${t} ${e.target.tagName}.${e.target.className?.baseVal ?? e.target.className}`)); });
const BOX = 'textarea:visible, input[type=text]:visible, input:not([type]):visible';

const forYou = async s => { if (await s.p.locator('.fy-floating').getAttribute('data-open') !== 'true') await s.press(s.p.locator('.fy-bar'), 900); };
const front = p => p.locator('.fy-deck-card[data-depth="0"]');
const item = title => async s => {
  await forYou(s);
  for (let i = 0; i < 12 && !(await front(s.p).innerText()).includes(title); i++) { await s.p.keyboard.press('ArrowDown'); await pause(350); }
  await s.press(front(s.p).getByText(title), 1000);
};
/** A card, from its station's details. */
const card = (station, words) => async s => { await details(s.p, station); await s.press(s.p.locator('.flow-panel [data-row]', { hasText: words }), 900); };
const inside = l => async s => { await s.press(s.p.locator(DIALOG).locator(l), 900); };
const then = (...acts) => async s => { for (const a of acts) await a(s); };
/** An item in "This idea", beside the chat (a page of its own on the phone). */
const about = part => async s => { await s.pill('Chat'); await s.press(s.p.locator('[data-this-idea]'), 900); await s.press(s.p.locator(`[data-idea-part="${part}"] [data-idea-item]`).locator('visible=true'), 900); };
/** Words of a rule picked with the mouse. */
const pickRule = async s => {
  const { p } = s; await s.press(p.locator('[data-doc-row="light-and-mirrors"] [data-opens]')); await p.locator('[data-doc-reader]').waitFor();
  const w = p.locator('[data-doc-rule="fixed-mirrors"] [data-rule-words]'); await w.scrollIntoViewIfNeeded(); await pause(300);
  const b = await w.boundingBox(); await p.mouse.move(b.x + 2, b.y + 10); await p.mouse.down(); await p.mouse.move(b.x + 180, b.y + 10, { steps: 6 }); await p.mouse.up(); await pause(500);
  await s.press(p.locator('[role=menuitem]', { hasText: /^Task$/ }));
};
const idea = (id, tab = 'idea') => `&tab=${tab}&idea=${id}`;

const release = async s => { await details(s.p, 6); await s.press(s.p.locator('[data-release-open]'), 900); };
const tagged = deploy => ({ ...stock, doneGroups: [], releases: { ...stock.releases, latest: 'v0.4.0', count: 0, lines: [], versions: [], targets: {}, cut: null, ...(deploy ? { deploy } : {}) } });

// name: [kind, the board, its address, how it opens, more]
const WINDOWS = {
  decide: ['responds', stock, '', item('primary button')], look: ['responds', stock, '', item('Onboarding, second pass')], run: ['responds', stock, '', item('Rotate the staging key')],
  pair: ['responds', stock, '', item('Settings header')], alarm: ['responds', stock, '', item('eng4 silent')],
  'alarm-cleared': ['informs', stock, '', async s => { await item('eng4 silent')(s); s.say({ ...stock, watch: { ...stock.watch, runs: [] } }); await pause(900); }],
  'gone-item': ['informs', stock, '', async s => { await item('primary button')(s); s.say({ ...stock, queue: { ...stock.queue, decide: stock.queue.decide.filter(d => d.id !== 'D12') } }); await pause(900); }],
  release: ['responds', stock, '', release],
  shipped: ['informs', stock, '', async s => { await release(s); s.say(tagged()); await pause(1200); }],
  deploy: ['responds', stock, '', async s => { await release(s); s.say(tagged({ next: { version: 'v0.4.0', command: 'deploy --prod' }, versions: {} })); await pause(1200); }],
  restart: ['responds', stock, '', async s => { await pmPanel(s.p, s.press); await s.press(s.p.getByRole('button', { name: /^Restart PM/ }), 900); }],
  add: ['responds', read('ideas-many'), '&tab=idea', async s => { await s.pill('Ideas'); await s.press(s.p.locator('[data-fab-trigger]'), 900); }, { is: '[data-fab-trigger][aria-expanded=true]', box: '[data-fab-content]', swipe: true }],
  approvals: ['responds', ideas, idea('Q925'), async s => {
    for (const t of ['Merge T41', 'Merge T42']) { await forYou(s); for (let i = 0; i < 4 && !(await front(s.p).innerText()).includes(t); i++) { await s.p.keyboard.press('ArrowDown'); await pause(400); } await s.press(front(s.p).locator('button.fy-more-opt[data-letter="a"]')); }
    for (let i = 0; i < 3 && await s.p.locator('.fy-floating').getAttribute('data-open') === 'true'; i++) { await s.p.keyboard.press('Escape'); await pause(700); }
    await s.press(s.p.locator('.tray-fab button'), 900);
  }, { is: '.tray[data-open=true]' }],
  note: ['box', stock, '', then(item('How should the settings page grow'), inside('.ref-button'))], ticket: ['box', stock, '', card(0, 'Keyboard shortcuts for the search box'), { tab: true }],
  member: ['box', stock, '', card(1, 'The settings page, grouped'), { tab: true }],
  done: ['box', stock, '', card(6, 'Empty states for search'), { tab: true }],
  answer: ['box', stock, '', item('Which section should come first')], question: ['box', stock, '', then(card(0, 'Keyboard shortcuts for the search box'), inside('.ref-button'))],
  document: ['informs', stock, '', async s => { await card(0, 'Keyboard shortcuts for the search box')(s); await inside('[data-text-chip] button')(s); }, { over: true }],
  image: ['informs', stock, '', async s => { await item('Onboarding, second pass')(s); await s.press(s.p.locator(`${DIALOG} [data-thumb]`), 900); }, { is: '[data-image-viewer], [data-pair-viewer]', at: [6, 450] }],
  review: ['informs', ideas, idea('Q925'), about('reviews')],
  concept: ['informs', ideas, idea('Q925'), about('concept')],
  more: ['informs', ideas, idea('Q925'), async s => { await s.press(s.p.locator('[data-chat-more]')); }, { is: '[data-chat-jobs]' }],
  raise: ['responds', ideas, idea('Q924'), async s => { await s.press(s.p.locator('[data-chat-more]')); await s.press(s.p.locator('[data-job="raise"]')); }, { is: '[data-chat-raise]' }],
  metric: ['informs', stock, '&tab=metrics', async s => { await s.press(s.p.locator('[data-breakage]'), 900); }],
  session: ['informs', stock, '', async s => { await pmPanel(s.p, s.press); await s.press(s.p.locator('[data-watch-button]'), 900); }],
  'pm-harness': ['informs', stock, '', async s => { await pmPanel(s.p, s.press); await s.press(s.p.locator('[data-pm-harness-trigger]')); }, { is: POP, at: [1000, 700], atPhone: [200, 14] }],
  workers: ['informs', stock, '', async s => { await pmPanel(s.p, s.press); await s.press(s.p.getByRole('button', { name: /^Workers/ })); }, { is: '[data-pool-fields], [role=dialog][aria-label=Workers]' }],
  'model-effort': ['informs', stock, '', async s => { await s.press(s.p.locator('[data-fab-trigger]'), 900); await s.press(s.p.getByRole('radio', { name: 'Task' })); await s.press(s.p.locator('[data-task-pick-trigger]')); }, { is: '[data-task-pick-popover]' }],
  ideas: ['informs', ideas, idea('Q925'), async s => { await s.pill('Ideas'); await s.press(s.p.locator('[data-ideas] [data-row-more]')); }, { is: POP }],
  head: ['informs', stock, '', async s => { await s.press(s.p.locator('[data-notify] .pool-button')); }, { is: '[data-notify][data-open]', wide: true }],
  switcher: ['informs', stock, '', async s => { await s.press(s.p.locator('.switcher button, [data-switcher] button')); }, { is: '.switcher-options', wide: true }],
  'phone-menu': ['informs', stock, '', async s => { await s.press(s.p.locator('[data-menu-button]')); }, { is: '[data-menu-overlay]', narrow: true, at: [200, 860] }],
  'for-you': ['informs', stock, '', forYou, { is: '.fy-floating[data-open=true]', at: [1300, 300], atPhone: [200, 30] }],
  rule: ['box', stock, '&tab=knowledge', pickRule, { is: '[data-rule-box]', wide: true, at: [1400, 860] }],
};

async function check(name, w, say) {
  const [kind, state, query, go, { is = DIALOG, at: point, atPhone, wide, narrow, over, tab, box, swipe } = {}] = WINDOWS[name], phone = w < 500;
  if (phone ? wide : narrow) return say(`${phone ? 'phone' : 'computer'}: not drawn there`);
  const s = await open(w, state, query), { p } = s, count = () => p.locator(is).count(), shown = async () => (await count()) >= (over ? 2 : 1);
  try {
    await go(s);
    assert.ok(await shown(), 'it opened');
    // beside it: the computer's left edge, over the board's cards; the phone's strip over the sheet
    const spot = (phone && atPhone) || point || (phone ? [200, 14] : [60, 500]);
    // the phone's sheet opens a card's chat on a tap under its details
    if (tab && phone && await p.locator(`${DIALOG} [data-card-chat-open]`).count()) await s.press(p.locator(`${DIALOG} [data-card-chat-open]`));
    const field = p.locator(box ?? is).first().locator(BOX).first(), typed = kind !== 'informs' && await field.count() > 0 && await field.isEnabled();
    const before = await p.locator(DIALOG).count(); let focus = '';
    await watch(p);
    if (kind === 'responds' || (kind === 'box' && typed)) {
      if (typed) await field.fill(WORDS);
      if (name !== 'note') {
        await at(s, spot);
        assert.ok(await shown(), 'a press outside leaves it open');
        if (typed) assert.equal(await field.inputValue(), WORDS, 'its words are whole');
        assert.equal(await p.locator(DIALOG).count(), before, 'nothing else opened');
        const hits = await p.evaluate(() => window.hits);
        assert.deepEqual(hits, [], 'nothing under it was pressed');
        if (typed) focus = await field.evaluate(f => document.activeElement === f) ? ', the cursor still in its box' : ', the cursor out of its box';
        // a finger swiped beside a window with no backdrop still scrolls the page, and it stays
        if (swipe && phone) {
          await p.evaluate(() => { window.scrolled = 0; document.addEventListener('scroll', () => { window.scrolled++; }, true); });
          const c = await p.context().newCDPSession(p), touch = (type, y) => c.send('Input.dispatchTouchEvent', { type, touchPoints: y === null ? [] : [{ x: 12, y }] });
          await touch('touchStart', 300); for (let i = 1; i <= 10; i++) { await touch('touchMove', 300 - i * 15); await pause(16); } await touch('touchEnd', null); await pause(700);
          assert.ok(await p.evaluate(() => window.scrolled) > 0, 'a swipe beside it scrolls the page'); assert.ok(await shown(), 'a swipe beside it leaves it open'); focus += ', a swipe beside it scrolls';
        }
      }
      if (kind === 'responds') {
        const x = p.locator(is).first().locator('button[aria-label="Close"]');
        if (phone && await p.locator('[data-sheet-overlay]').count()) {
          const b = await p.locator('[data-sheet-overlay] [role=dialog]').last().boundingBox(), c = await p.context().newCDPSession(p), y0 = b.y + 14;
          const touch = (type, y) => c.send('Input.dispatchTouchEvent', { type, touchPoints: y === null ? [] : [{ x: 201, y }] });
          await touch('touchStart', y0); for (let i = 1; i <= 12; i++) { await touch('touchMove', y0 + i * 45); await pause(16); } await touch('touchEnd', null); await pause(1000);
          assert.ok(!(await shown()), 'pulled down, it closes'); return say(`${kind}: stays${typed ? ', words whole' : ''}${focus}; pulled down, it closes`);
        }
        if (!phone && await x.count() && w % 2 === 0 && name !== 'alarm') { await s.press(x); assert.ok(!(await shown()), 'its ✕ closes it'); return say(`${kind}: stays${typed ? ', words whole' : ''}${focus}; its ✕ closes it`); }
        await p.keyboard.press('Escape'); await pause(900);
        assert.ok(!(await shown()), 'Escape closes it');
        return say(`${kind}: stays${typed ? ', words whole' : ''}${focus}; Escape closes it`);
      }
      if (name !== 'note') await field.fill('');
    }
    await at(s, spot);
    assert.ok(!(await shown()), 'a press outside closes it');
    if (name === 'note') assert.ok(s.sent.some(b => b.includes(WORDS)), 'its words were saved');
    say(`${kind}: ${kind === 'box' && typed && name !== 'note' ? 'stays with words typed, closes once empty' : 'closes'}${name === 'note' ? ', its words saved' : ''}`);
  } catch (e) { await p.screenshot({ path: `${out}/wrong-${name}-${w}.png` }).catch(() => {}); throw e; } finally { await s.close(); }
}

/** Records the page while `act` runs. */
async function clip(s, name, act) {
  const dir = path.join(tmp, name), got = [], cdp = await s.p.context().newCDPSession(s.p); fs.mkdirSync(dir);
  cdp.on('Page.screencastFrame', f => { const png = `${dir}/${String(got.length).padStart(4, '0')}.png`; fs.writeFileSync(png, Buffer.from(f.data, 'base64')); got.push([png, f.metadata.timestamp]); void cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }); });
  await cdp.send('Page.startScreencast', { format: 'png' }); await pause(800); await act(); await pause(1200); await cdp.send('Page.stopScreencast');
  const end = got.at(-1)[1] + 1;
  fs.writeFileSync(`${dir}/list`, got.map(([f, t], n) => `file '${f}'\nduration ${Math.max(0.01, (got[n + 1]?.[1] ?? end) - t).toFixed(3)}`).join('\n') + `\nfile '${got.at(-1)[0]}'\n`);
  const r = spawnSync('ffmpeg', ['-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', `${dir}/list`, '-vf', 'fps=60,scale=trunc(iw/2)*2:trunc(ih/2)*2', '-pix_fmt', 'yuv420p', '-crf', '20', '-movflags', '+faststart', `${out}/${name}.mp4`], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr ?? String(r.error));
}
/** A ring where the press lands: a recording shows no pointer. */
const mark = (p, [x, y]) => p.evaluate(([x, y]) => { const d = document.createElement('div'); d.style.cssText = `position:fixed;left:${x - 16}px;top:${y - 16}px;width:32px;height:32px;border-radius:50%;border:3px solid #ff9f0a;z-index:9999;pointer-events:none`; document.body.append(d); d.animate([{ transform: 'scale(.4)', opacity: 1 }, { transform: 'scale(1.5)', opacity: 0 }], { duration: 900, fill: 'forwards' }).onfinish = () => d.remove(); }, [x, y]);
const story = w => async () => {
  const s = await open(w, stock, '', { motion: true }), { p } = s, spot = w < 500 ? [200, 60] : [60, 500];
  try {
    await clip(s, `outside-${w}-dark`, async () => {
      await item('primary button')(s);
      await p.locator(DIALOG).first().locator(BOX).first().pressSequentially('Could the blue be a little calmer?', { delay: 40 }); await pause(600);
      for (let i = 0; i < 2; i++) { await mark(p, spot); await at(s, spot); await pause(700); }
      await s.press(p.locator(`${DIALOG} button[aria-label="Close"]`), 1000);
      for (let i = 0; i < 2 && await p.locator('.fy-floating').getAttribute('data-open') === 'true'; i++) { await p.keyboard.press('Escape'); await pause(800); }
      await card(0, 'Keyboard shortcuts for the search box')(s); await pause(900);
      await mark(p, spot); await at(s, spot); await pause(700);
    });
  } finally { await s.close(); }
};
const clips = { 'outside-1440': story(1440), 'outside-402': story(402) };

const each = async (list, n, f) => { const left = [...list]; await Promise.all(Array.from({ length: n }, async () => { for (let x; (x = left.shift());) await f(x); })); };
try {
  if (flag('--clips')) for (const [n, f] of Object.entries(clips).filter(([n]) => picked(n))) { await f(); console.log(`clip ${n}`); }
  else await each(Object.keys(WINDOWS).flatMap(n => [1440, 402].map(w => [n, w])).filter(([n, w]) => picked(`${n}-${w}`)), 6, async ([n, w]) => {
    const said = [];
    try { await check(n, w, x => said.push(x)); console.log(`ok   ${n} ${w}: ${said.join('; ')}`); } catch (e) { bad.push(`${n} ${w}: ${e.message.split('\n').slice(0, 3).join(' ')}`); console.log(`FAIL ${n} ${w}`); }
  });
  if (bad.length) { console.log(`\n${bad.length} wrong\n${bad.map(b => '  ' + b).join('\n')}`); process.exitCode = 1; }
} finally { await browser.close(); for (const x of servers) x.kill(); fs.rmSync(tmp, { recursive: true, force: true }); }
