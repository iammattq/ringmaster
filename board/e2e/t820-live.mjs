#!/usr/bin/env node
// T820's live round trip, on the real board server (core/board/server.mjs) over scratch projects and a scratch intake: a
// project files a report with `ringmaster feedback`, the code rules hold it, the In-market view (1440 and 390) lists it, its
// words come as it opens, More's Write its summary anyway is pressed, and the summary comes back to both open pages with no
// reload. Then (T1083) a second held report is made a task on the phone in one press: its card is in the queue with the
// designer's sentence and none of the report's words. The sorter's answer is a stand-in's (RINGMASTER_CLAUDE), so no Claude
// runs. It prints what was sent and what came back, and with HEAVY_OUT keeps the phone's second half as t1083-task-390.webm.
//   node board/e2e/t820-live.mjs <this tree's built board/dist>   (board/e2e/t820-pc.sh live)
import { chromium } from 'playwright-core';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

const dist = path.resolve(process.argv[2] ?? 'board/dist'), root = path.resolve(new URL('../..', import.meta.url).pathname);
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't820-live-')), repo = path.join(dir, 'proj'), other = path.join(dir, 'sundial');
const put = (f, v, mode) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === 'string' ? v : JSON.stringify(v, null, 2), { mode }); };
for (const r of [repo, other]) {
  put(r + '/.ringmaster/config.json', { name: path.basename(r) });
  put(r + '/.ringmaster/decisions.json', { decide: [], look: [], run: [] });
  put(r + '/.ringmaster/next.json', []);
}
put(dir + '/machine.json', { designer: 'Sam', projects: [repo, other] });
const WORDS = 'After a spacing fix I took my 22 pictures again and the job said 35 of 24, so a card cannot retake its own frames. The page I shot is at https://example.com/board.';
const SUMMARY = 'Retaken frames count again towards the picture limit, so a small fix after the first run can put a card over it.';
const sorted = { kind: 'bug', area: 'pc-jobs', symptom: 'wrong', command: 'none', clusterKey: 'pc-jobs/none/wrong/retakes-count-twice', summary: SUMMARY, ask: '', causeGuess: '' };
put(dir + '/claude', `#!/usr/bin/env node
process.stdin.resume(); setTimeout(() => { console.log(${JSON.stringify(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: JSON.stringify(sorted), session_id: 's1', total_cost_usd: 0 }))}); process.exit(0); }, 1500);
`, 0o755);

const env = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('RINGMASTER_') && k !== 'INVOCATION_ID')),
  RINGMASTER_CONFIG: dir + '/machine.json', RINGMASTER_HARNESS: dir + '/h', RINGMASTER_STATE: dir + '/state', RINGMASTER_STATE_ROOT: dir + '/state', RINGMASTER_BOARD_PORT: '0', RINGMASTER_BOARD_DIST: dist,
  RINGMASTER_BOARD_PULSE_MS: '200', RINGMASTER_NOTIFY: 'off', RINGMASTER_ASKER: 'off', RINGMASTER_SOURCE: repo, RINGMASTER_CLAUDE: dir + '/claude' };
const kept = (id = 'R-1') => JSON.parse(fs.readFileSync(`${dir}/state/feedback/${id}.json`, 'utf8'));
const step = (n, what, got) => console.log(`${n}. ${what}\n   ${typeof got === 'string' ? got : JSON.stringify(got)}`);
let srv, b;
try {
  const said = execFileSync(path.join(root, 'bin/ringmaster'), ['feedback', 'bug', WORDS, '--cmd', 'ringmaster heavy'], { cwd: other, env: { ...env, RINGMASTER_SLOT: 'eng2' }, encoding: 'utf8' }).trim();
  step(1, 'filed from sundial with `ringmaster feedback bug`; it printed', said);
  assert.match(said, /^R-1: held, waiting for the designer/);
  step(2, 'kept on disk', { status: kept().status, held: kept().held });
  assert.equal(kept().status, 'held');

  srv = spawn('node', [path.join(root, 'core/board/server.mjs')], { env, stdio: ['ignore', 'pipe', 'inherit'] });
  const base = await new Promise((res, rej) => { let out = ''; srv.stdout.on('data', d => { out += d; const port = /localhost:(\d+)/.exec(out)?.[1]; if (port) res(`http://localhost:${port}/`); }); srv.once('exit', () => rej(new Error('server exited: ' + out))); });
  const state = async () => { const s = await (await fetch(base + 'api/state?project=proj')).json(); return { feedback: s.feedback, run: (s.queue?.run ?? []).map(x => x.id) }; };
  const before = await state();
  step(3, 'the board’s state', before);
  assert.deepEqual(before, { feedback: { held: 1, new: 0 }, run: ['R-1held'] });

  b = await chromium.launch({ executablePath: exe, headless: true });
  const open = async (width, id = 'R-1', film) => {
    const phone = width < 768, p = await b.newPage({ ...(film && { recordVideo: { dir: film, size: { width, height: 844 } } }), viewport: { width, height: phone ? 844 : 900 }, isMobile: phone, hasTouch: phone, colorScheme: 'dark', reducedMotion: 'reduce' });
    p.setDefaultTimeout(15000);
    p.got = [];
    p.on('pageerror', e => { throw e; });
    p.on('response', async r => { const at = new URL(r.url()); if (/^\/api\/(feedback|action)/.test(at.pathname)) p.got.push({ at: at.pathname, sent: r.request().postDataJSON(), status: r.status(), json: await r.json().catch(() => null) }); });
    await p.goto(base + '?project=proj&tab=market&mode=dark');
    await p.waitForSelector('[data-in-market]');
    await p.waitForSelector('[data-market-group="held"] [data-report-row="' + id + '"], [data-report="' + id + '"]');
    return p;
  };
  const last = (p, at) => p.got.filter(x => x.at === at).at(-1);
  const desk = await open(1440), phone = await open(390);
  step(4, 'GET /api/feedback, as the In-market view got it', last(desk, '/api/feedback'));
  assert.ok(!JSON.stringify(last(desk, '/api/feedback').json).includes('spacing fix'), 'the list has none of the report’s words');
  await phone.locator('[data-report-row="R-1"]').tap();
  for (const [name, p] of [['1440', desk], ['390', phone]]) {
    await p.waitForSelector('[data-report="R-1"]');
    await p.waitForSelector('blockquote[data-quote="R-1"]');
    assert.ok((await p.locator('blockquote[data-quote="R-1"]').textContent()).includes(WORDS));
    assert.equal(await p.locator('blockquote a').count(), 0, 'its address isn’t a link');
    step(5, `${name}: the held view: its buttons, and its words as it opens`, [await p.locator('[data-report-actions] button').allTextContents(), last(p, '/api/feedback-quote')]);
  }
  await desk.locator('[data-act=more]').click();
  await desk.locator('[data-more=release]').click();
  await desk.waitForFunction(() => /summary is being written/.test(document.querySelector('[data-report="R-1"]')?.textContent ?? ''));
  step(6, '1440: Write its summary anyway pressed: POST /api/action', (({ json, ...x }) => ({ ...x, answered: { ok: json.ok, error: json.error, run: json.state?.queue?.run } }))(last(desk, '/api/action')));
  step(7, 'while it is sorted, the open report says', (await desk.locator('[data-report="R-1"] header').textContent()).trim());
  for (const p of [desk, phone]) await p.waitForFunction(s => document.querySelector('[data-report="R-1"]')?.textContent.includes(s), SUMMARY);
  step(8, 'sorted: both open pages show the summary with no reload; GET /api/feedback', last(desk, '/api/feedback'));
  assert.equal(await desk.locator('[data-market-group="held"]').count(), 0);
  const r = kept(), after = await state();
  step(9, 'read back from disk', { status: r.status, held: r.held, sorted: r.sorted, released: r.released });
  assert.deepEqual([r.status, r.held, r.sorted.summary, r.released.times], ['new', [], SUMMARY, 1]);
  step(10, 'the board’s state', after);
  assert.deepEqual(after, { feedback: { held: 0, new: 1 }, run: [] });

  // T1083: a held report made a task on the phone, in one press
  await phone.close();
  const ASK = 'Our own cards should skip your review and land as soon as their tests pass, see https://example.com/why for the case.';
  const MINE = 'Let a project choose which of its cards wait for a review.';
  execFileSync(path.join(root, 'bin/ringmaster'), ['feedback', 'request', ASK], { cwd: other, env: { ...env, RINGMASTER_SLOT: 'eng2' } });
  assert.equal(kept('R-2').status, 'held');
  const film = process.env.HEAVY_OUT, ph = await open(390, 'R-2', film), beat = ms => (film ? ph.waitForTimeout(ms) : undefined);
  await beat(1500);
  await ph.locator('[data-report-row="R-2"]').tap();
  await ph.waitForSelector('blockquote[data-quote="R-2"]');
  await beat(2000);
  step(11, '390: the second report, as it opens', (await ph.locator('[data-report="R-2"]').innerText()).trim());
  const box = ph.locator('[data-report-actions] textarea');
  await box.tap();
  await box.pressSequentially(MINE, { delay: film ? 35 : 0 });
  await beat(800);
  await ph.locator('[data-act=task]').tap();
  await ph.waitForFunction(() => !document.querySelector('[data-report="R-2"] [data-report-actions]'));
  await beat(2500);
  step(12, '390: Make it a task pressed once: POST /api/action', (({ sent, status, json }) => ({ sent, status, ok: json.ok, error: json.error }))(last(ph, '/api/action')));
  step(13, 'and the page says', (await ph.locator('[data-says]').innerText()).trim());
  const cards = JSON.parse(fs.readFileSync(repo + '/.ringmaster/next.json', 'utf8')), mine = kept('R-2');
  step(14, 'the queue on disk, and the report', { cards, status: mine.status, card: mine.card });
  assert.equal(cards.length, 1);
  assert.equal(cards[0].id, mine.card);
  assert.equal(mine.status, 'carded');
  assert.ok(JSON.stringify(cards[0]).includes(MINE));
  for (const s of ['skip your review', 'their tests pass', 'example.com']) assert.ok(!JSON.stringify(cards).includes(s), 'none of the report’s words in the queue: ' + s);
  await ph.close();
  if (film) await ph.video().saveAs(film + '/t1083-task-390.webm').then(() => ph.video().delete());
  console.log('the round trip passes');
} finally {
  await b?.close();
  srv?.removeAllListeners('exit');
  srv?.kill();
  fs.rmSync(dir, { recursive: true, force: true });
}
