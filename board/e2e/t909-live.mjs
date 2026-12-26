#!/usr/bin/env node
// T909's and T1027's live check, on the real board server (core/board/server.mjs) over a scratch project, at 1440 and 390:
// one idea played through from a message to its Done. A message in its chat, a study, Needs work on it, its second round,
// Proceed, two tasks queued and started with the PM's own `ringmaster next`, both landed: it is Active all the way, "Shipped,
// 2 tasks" at the end and after a reload, and only Done moves it. Then a message in it brings it back.
//   node board/e2e/t909-live.mjs <this tree's built board/dist>                (board/e2e/t909-pc.sh live <the commit before>)
//   node board/e2e/t909-live.mjs <a built board/dist from before T1027> --old  the same server under a tab left open since
//       before it: the tab's Reviewed, pressed while a decide waits, ends in Done
// The answers are a stand-in's (RINGMASTER_CLAUDE), so no Claude runs.
import { chromium } from 'playwright-core';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

const dist = path.resolve(process.argv[2] ?? 'board/dist'), root = path.resolve(new URL('../..', import.meta.url).pathname), out = process.env.HEAVY_OUT, OLD = process.argv.includes('--old');
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't909-live-')), repo = path.join(dir, 'proj'), data = rel => path.join(repo, '.ringmaster', rel), previews = path.join(dir, 'previews');
const put = (f, v, mode) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === 'string' ? v : JSON.stringify(v, null, 2), { mode }); };
const read = f => JSON.parse(fs.readFileSync(data(f), 'utf8'));
const ago = m => new Date(Date.now() - m * 60_000).toISOString();
const WIDTHS = [1440, 390], IDEA = { 1440: 'Q1', 390: 'Q2' }, STUDY = { 1440: 'T1', 390: 'T2' }, ANSWER = 'On the phone it hums too, more softly.';
const name = w => `hum-${w}`, link = w => `http://localhost:4790/${name(w)}/`;
const study = w => ({ id: STUDY[w], text: `Study: hum at ${w}`, category: 'research', at: ago(40), question: IDEA[w], finished: { at: ago(0), by: 'done' } });
put(data('config.json'), { name: 'proj' });
put(data('decisions.json'), { decide: OLD ? WIDTHS.map(w => ({ id: `D-${IDEA[w]}`, title: `How loud at ${w}?`, q: 'How loud?', options: ['Soft', 'Loud'], rec: 'Soft', asked: ago(10) })) : [], run: [], look: [] });
put(data('team-status.json'), { updated: ago(0), people: [{ who: 'PM', now: 'Reading reports', since: ago(30), next: [] }], done: [] });
for (const f of ['next.json', 'todo.json']) put(data(f), []);
put(data('decided.md'), '# Decided\n');
put(data('board-ids.json'), { last: { T: 60, Q: 400, F: 0, D: 0 }, queued: {}, done: {} });
put(data('questions.json'), WIDTHS.map(w => ({ id: IDEA[w], at: ago(60), text: `Should each wire hum at its own pitch? (${w})`, brainstorm: true, ...(OLD ? { studies: [STUDY[w]] } : {}) })));
put(data('question-answers.json'), Object.fromEntries(WIDTHS.map(w => [IDEA[w], { at: ago(59), text: 'It could: three pitches are enough.', name: `Wires that hum at ${w}`, stand: 'Three pitches to try' }])));
put(data('question-read.json'), {});
put(data('taken.json'), []);
put(path.join(previews, '.studies.json'), {});
if (OLD) { // built already, its Proceed given by the page before
  put(data('ideas.json'), Object.fromEntries(WIDTHS.map(w => [IDEA[w], { verdict: { how: 'proceed', at: ago(25), study: name(w), title: `Hum at ${w}`, url: link(w), cards: [STUDY[w]], own: [STUDY[w]], before: {} } }])));
  put(data('taken.json'), WIDTHS.flatMap((w, n) => [study(w), { id: `T1${n}`, text: `Hum step 1 at ${w}`, category: 'feature', at: ago(20), question: IDEA[w], finished: { at: ago(0), by: 'merge' } }]));
}
put(path.join(dir, 'machine.json'), { designer: 'Sam', projects: [repo], previewsDir: previews });
put(path.join(dir, 'claude'), `#!/usr/bin/env node
process.stdin.resume(); setTimeout(() => { console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: ${JSON.stringify(ANSWER)}, session_id: 's1', total_cost_usd: 0 })); process.exit(0); }, 800);
`, 0o755);

const env = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('RINGMASTER_') && k !== 'INVOCATION_ID')), RINGMASTER_CONFIG: dir + '/machine.json', RINGMASTER_HARNESS: dir + '/h', RINGMASTER_STATE: dir + '/state', RINGMASTER_STATE_ROOT: dir + '/state', RINGMASTER_NOTIFY: 'off', RINGMASTER_CLAUDE: dir + '/claude', RINGMASTER_USAGE_DIR: dir + '/usage' };
const srv = spawn('node', [path.join(root, 'core/board/server.mjs')], { env: { ...env, RINGMASTER_BOARD_PORT: '0', RINGMASTER_BOARD_DIST: dist }, stdio: ['ignore', 'pipe', 'inherit'] });
const base = await new Promise((res, rej) => { let said = ''; srv.stdout.on('data', d => { said += d; const port = /localhost:(\d+)/.exec(said)?.[1]; if (port) res(`http://localhost:${port}/`); }); srv.once('exit', () => rej(new Error('server exited: ' + said))); });
const b = await chromium.launch({ executablePath: exe, headless: true });
const until = async (what, f, ms = 15000) => { let last; for (const end = Date.now() + ms; ;) { let v; try { v = await f(); } catch (e) { last = e; } if (v) return v; if (Date.now() > end) throw new Error(`never: ${what}${last ? ` (${last.message.split('\n')[0]})` : ''}`); await new Promise(r => setTimeout(r, 150)); } };
const mark = id => { try { return read('ideas.json')[id] ?? {}; } catch { return {}; } };
const ledger = () => fs.readFileSync(data('decided.md'), 'utf8');
/** The PM's `ringmaster next` and `ringmaster new-task`, as a session runs them. */
const next = (...args) => pm('next', ...args), brief = path.join(dir, 'brief.md');
put(brief, 'Target: src/hum.js, new\n\nDone = the wires hum\n\nStop if: they buzz\n\nTouches: src/hum.js\n');
const pm = (cmd, ...args) => { const r = spawnSync(process.execPath, [path.join(root, `core/${cmd}.mjs`), ...args], { encoding: 'utf8', cwd: repo, env: { ...env, RINGMASTER_PROJECT: repo } }); assert.equal(r.status, 0, r.stderr); };
const land = id => put(data('taken.json'), read('taken.json').map(t => (t.id === id ? { ...t, finished: { at: ago(0), by: 'merge' } } : t)));
/** Round `n` of the study at `w`, published, and its look asked, as its member and the PM leave them. */
const publish = (w, n) => {
  if (n === 1) { // made from the chat, and its session done with it
    put(data('questions.json'), read('questions.json').map(q => (q.id === IDEA[w] ? { ...q, studies: [STUDY[w]] } : q)));
    put(data('taken.json'), [...read('taken.json'), study(w)]);
  }
  put(path.join(previews, name(w), 'index.html'), `<title>Hum ${w}, round ${n}</title>`);
  put(path.join(previews, '.studies.json'), { ...JSON.parse(fs.readFileSync(path.join(previews, '.studies.json'), 'utf8')), [name(w)]: { project: 'proj', at: ago(0), card: STUDY[w], ...(n > 1 ? { round: n } : {}) } });
  const d = read('decisions.json');
  put(data('decisions.json'), { ...d, look: [...d.look, { id: `L-${STUDY[w]}${n > 1 ? `r${n}` : ''}`, title: `Hum at ${w}`, what: 'Open it and say which way to go', link: link(w), study: true, asked: ago(0) }] });
};

async function page(width) {
  const phone = width < 500, id = IDEA[width], ctx = await b.newContext({ viewport: { width, height: phone ? 844 : 900 }, deviceScaleFactor: 2, colorScheme: 'light', isMobile: phone, hasTouch: phone }), p = await ctx.newPage();
  p.setDefaultTimeout(10000);
  p.on('pageerror', e => { console.error('page error', width, e); process.exitCode = 1; });
  const press = async l => { await (phone ? l.tap() : l.click()); await p.waitForTimeout(700); };
  const row = p.locator(`[data-ideas=active] [data-id="${id}"]`);
  return { p, id, ctx, press, row,
    open: async () => { await p.goto(new URL(`?mode=light&tab=idea&idea=${id}`, base).href, { waitUntil: 'load' }); await p.locator('#rm-startup').waitFor({ state: 'detached' }); await p.locator(`[data-pane="chat"][data-idea="${id}"]`).waitFor(); await p.waitForTimeout(1200); },
    to: async n => { if (phone) await press(p.locator('[data-pills] button').nth(n)); }, // 0 the list, 1 the chat
    say: async text => { const box = p.locator('[data-chat-composer] textarea'); await until(`${width}: the box is on`, () => box.isEnabled()); await box.fill(text); await press(p.getByRole('button', { name: 'Send', exact: true })); await until(`${width}: "${text}" on disk`, () => read('questions.json').some(q => q.text === text && q.followUp === id)); await p.locator('[data-pane=chat]').getByText(ANSWER).last().waitFor(); },
    badge: async want => { await until(`${width}: ${want}`, async () => (await row.locator('[data-badge]').textContent()) === want); console.log(width, 'Active ·', want); } };
}
async function run(width) {
  const s = await page(width), { p, id, press, row, badge } = s;
  try {
    await s.open(); await row.locator('[data-stand]').getByText('Three pitches to try').waitFor(); assert.equal(await row.locator('[data-badge]').count(), 0); console.log(width, 'Active · Three pitches to try');
    await s.say('And on the phone?');
    publish(width, 1); await badge('Needs you: a look');
    await press(p.locator('[data-verdict=refine]')); await p.locator('[data-refine] textarea').fill('Softer at night'); await press(p.locator('[data-refine-send]'));
    await until('Needs work on disk', () => mark(id).verdict?.how === 'refine'); await badge('Round 2 being made');
    publish(width, 2); await badge('Needs you: a look');
    await press(p.locator('[data-verdict=proceed]'));
    await until('Proceed on disk', () => mark(id).verdict?.how === 'proceed'); await badge('Proceed: tasks being written');
    const add = words => { next('add', words, '--category', 'feature', '--idea', id); const card = read('next.json').at(-1).id; pm('new-task', card, 'hum', words, '--body', brief); return card; };
    const one = add(`Hum step 1 at ${width}`), two = add(`Hum step 2 at ${width}`);
    await badge('Building 0 of 2');
    next('take', one); land(one); await badge('Building 1 of 2');
    await s.to(0); assert.equal(await row.locator('[data-idea-done]').count(), 0, 'no Done on the row while it is built');
    next('take', two); land(two); await badge('Shipped, 2 tasks');
    await s.open(); await badge('Shipped, 2 tasks'); await s.to(0);
    if (out) await p.screenshot({ path: `${out}/live-shipped-${width}.png` });
    const said = ledger();
    await press(row.locator('[data-idea-done]'));
    await until('Done on disk', () => mark(id).done); await row.waitFor({ state: 'detached' });
    console.log(width, 'the line left ·', await p.locator(`[data-ideas=active] [data-moved="${id}"] p`).innerText());
    assert.equal(ledger(), said, 'Done writes no ledger line');
    if (out) await p.screenshot({ path: `${out}/live-done-${width}.png` });
    await s.open(); await s.to(0); assert.equal(await row.count(), 0, 'still out of Active after a reload');
    await press(p.locator('[data-fold=done]')); await p.locator(`[data-ideas=done] [data-id="${id}"]`).waitFor();
    console.log(width, 'Done, after a reload too');
    await s.to(1); await s.say('One more: could it hum in time?');
    await row.waitFor({ state: 'attached' });
    console.log(width, 'Active again by a message ·', await row.locator('[data-badge]').textContent());
  } catch (e) { process.exitCode = 1; console.error('FAIL', width, '·', e.message.split('\n').slice(0, 6).join(' | ')); if (out) await p.screenshot({ path: `${out}/failed-${width}.png` }).catch(() => {}); }
  await s.ctx.close();
}
async function old(width) {
  const s = await page(width), { p, id, press, row } = s;
  try {
    await s.open(); await s.to(0); await row.waitFor();
    if (out) await p.screenshot({ path: `${out}/live-old-${width}.png` });
    await press(row.locator('[data-idea-reviewed]'));
    await until('Done on disk', () => mark(id).done); await row.waitFor({ state: 'detached' });
    assert.ok(read('decisions.json').decide.some(d => d.id === `D-${id}`), 'the decide still waits');
    assert.ok(!mark(id).verdict?.reviewed, 'no Reviewed mark');
    await s.open(); await s.to(0); assert.equal(await row.count(), 0, 'still out after a reload');
    console.log(width, 'a tab from before: Reviewed, with a decide waiting, ended in Done');
  } catch (e) { process.exitCode = 1; console.error('FAIL old', width, '·', e.message.split('\n').slice(0, 6).join(' | ')); if (out) await p.screenshot({ path: `${out}/failed-old-${width}.png` }).catch(() => {}); }
  await s.ctx.close();
}
try { for (const w of WIDTHS) await (OLD ? old : run)(w); if (!process.exitCode) console.log(OLD ? 'live ok, the old tab' : 'live ok'); }
finally { await b.close(); srv.kill(); fs.rmSync(dir, { recursive: true, force: true }); }
