#!/usr/bin/env node
// T804, T806's live round trip: answers pressed on For you cards, on the real board server (core/board/server.mjs) over a
// scratch project holding three decides (D1 Teal or Ink, D2 Keep it or Split it, D3 One or Two) and one answered Ask (Q1). This tree's page, desktop, dark:
//   1. b pressed on D1's card: nothing saved while it waits; 5 s on, decisions-answers.json holds D1 "Ink"
//   2. a. Keep it pressed on D2's card, then the card opened: the press is withdrawn (the full card answers it), nothing saved
//   3. b. Split it pressed on D2's card, then D2 answered "Keep it" on another screen (a POST to the server): the press is
//      dropped, the bar says why, and the server keeps "Keep it"
//   4. b. Two pressed on D3's card with the page's socket gone quiet, then D3 answered "One" on another screen: the page
//      hasn't heard, so the press is dropped by the check just before it goes, and the server keeps "One"
//   5. Dismiss pressed on Q1's card, then the stack closed: questions.json marks Q1 done with (`read`: off For you, its thread kept, T1048) at once, and once
// No pictures (t804-capture.mjs has the frames); it prints what was pressed and what the server saved.
//   node board/e2e/t804-live.mjs <this tree's built board/dist>   (board/e2e/t804-live-pc.sh builds it)
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dist = path.resolve(process.argv[2] ?? 'board/dist');
const root = path.resolve(new URL('../..', import.meta.url).pathname);
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const pause = ms => new Promise(r => setTimeout(r, ms));
const results = [], errors = [];
const check = (n, ok, got) => results.push(`${ok ? 'PASS' : 'FAIL'} ${n}${ok ? '' : ' ' + JSON.stringify(got).slice(0, 400)}`);

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't804-live-')), repo = path.join(dir, 'proj'), data = rel => path.join(repo, '.ringmaster', rel);
const put = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === 'string' ? v : JSON.stringify(v, null, 2)); };
const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const ago = m => new Date(Date.now() - m * 60_000).toISOString();
put(data('config.json'), { name: 'proj' });
put(data('decisions.json'), { decide: [{ id: 'D1', title: 'Primary button colour', q: 'Which colour should the primary button take?', rec: 'Teal', options: ['Teal', 'Ink'] }, { id: 'D2', title: 'Settings page', q: 'Keep the settings page as one page?', options: ['Keep it', 'Split it'] }, { id: 'D3', title: 'Columns', q: 'One column or two?', options: ['One', 'Two'] }], look: [], run: [] });
put(data('team-status.json'), { updated: new Date().toISOString(), people: [], done: [] });
put(data('todo.json'), []);
put(data('next.json'), []);
put(data('ids.json'), { last: { T: 0, Q: 1, F: 0, D: 3 }, queued: {}, done: {} });
put(data('questions.json'), [{ id: 'Q1', at: ago(20), text: 'Should the settings page split into tabs?' }]);
put(data('question-answers.json'), { Q1: { at: ago(15), text: 'Split it: three tabs.\n\nOptions:\na. Split into three tabs\nb. Task: Split the settings page into tabs' } });
put(path.join(dir, 'machine.json'), { designer: 'Sam', projects: [repo] });

const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('RINGMASTER_')));
const srv = spawn('node', [path.join(root, 'core/board/server.mjs')], { env: { ...env, RINGMASTER_CONFIG: dir + '/machine.json', RINGMASTER_STATE: dir + '/state', RINGMASTER_STATE_ROOT: dir + '/state', RINGMASTER_BOARD_PORT: '0', RINGMASTER_BOARD_DIST: dist, RINGMASTER_NOTIFY: 'off', RINGMASTER_ASKER: 'off', RINGMASTER_USAGE_DIR: dir + '/usage' }, stdio: ['ignore', 'pipe', 'inherit'] });
const base = await new Promise((res, rej) => { let said = ''; srv.stdout.on('data', d => { said += d; const port = /localhost:(\d+)/.exec(said)?.[1]; if (port) res(`http://localhost:${port}/`); }); srv.once('exit', () => rej(new Error('server exited: ' + said))); });

const b = await chromium.launch({ executablePath: exe, headless: true });
try {
  const p = await b.newPage({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' });
  p.on('pageerror', e => errors.push(e.message));
  const posts = [];
  p.on('request', r => { if (r.url().includes('/api/action') && r.method() === 'POST') { const a = JSON.parse(r.postData() ?? '{}'); if (a.kind !== 'viewed') posts.push([a.kind, a.id, a.text]); } });
  // the live socket passed through, until `quiet`: then nothing the server says over it reaches the page
  let quiet = false, unheard = 0;
  await p.routeWebSocket(/\/api\/live/, ws => { const s = ws.connectToServer(); s.onMessage(msg => { if (quiet) unheard++; else ws.send(msg); }); });
  await p.goto(new URL('?mode=dark&tab=project', base).href, { waitUntil: 'networkidle' });
  await p.waitForSelector('#rm-startup', { state: 'detached', timeout: 15_000 }).catch(() => {});
  await pause(1200);
  const front = p.locator('.fy-deck-card[data-depth="0"]');
  const frontKey = () => front.locator('[data-stack-card]').getAttribute('data-stack-card');
  const goTo = async key => { for (let i = 0; i < 5 && (await frontKey()) !== key; i++) { await p.keyboard.press('ArrowDown'); await pause(500); } };
  await p.locator('.fy-bar').click();
  await pause(900);

  await goTo('D1');
  await front.locator('button.fy-more-opt[data-letter="b"]').click();
  await pause(1000);
  console.log('pressed b. Ink on D1:', (await front.locator('[data-pending]').textContent())?.trim());
  check('nothing saved while the press waits', readJson(data('decisions-answers.json'))?.D1 === undefined, readJson(data('decisions-answers.json')));
  await pause(5500);
  const saved = readJson(data('decisions-answers.json'));
  console.log('decisions-answers.json:', JSON.stringify(saved));
  check('5 s on, the server saved D1 "Ink"', saved?.D1 === 'Ink', saved);

  // a press waiting, then its card opened: the press is withdrawn and the full card answers it, so it's never sent twice
  await goTo('D2');
  await front.locator('button.fy-more-opt[data-letter="a"]').click();
  await pause(500);
  await front.locator('[data-pending]').waitFor();
  await front.click({ position: { x: 40, y: 20 } });
  await pause(1200);
  check('the full card opened', await p.locator('[role="dialog"]:not(.fy-floating)').count() > 0);
  await p.keyboard.press('Escape');
  await pause(5500);
  const d2 = readJson(data('decisions-answers.json'));
  console.log('opened D2 with "a. Keep it" waiting, closed it; decisions-answers.json:', JSON.stringify(d2));
  check('opening its card withdrew the waiting press: D2 not answered', d2?.D2 === undefined, d2);

  // a press waiting, then its card answered on another screen: the press is dropped, so it can't overwrite that answer
  await goTo('D2');
  await front.locator('button.fy-more-opt[data-letter="b"]').click();
  await front.locator('[data-pending]').waitFor();
  const other = await (await fetch(new URL('api/action', base), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'answer', id: 'D2', text: 'Keep it' }) })).json();
  check('the other screen\'s answer is saved', other.ok === true, other);
  await pause(1500);
  const note = (await p.locator('[data-stack-note]').textContent().catch(() => ''))?.trim();
  console.log('pressed b. Split it on D2, then D2 answered elsewhere; the bar says:', note);
  check('the bar says the press was not sent', /“b\. Split it” not sent: D2 was answered elsewhere/.test(note ?? ''), note);
  await pause(5500);
  const d2b = readJson(data('decisions-answers.json'));
  console.log('5 s on, decisions-answers.json:', JSON.stringify(d2b));
  check('the other screen\'s answer stands: D2 "Keep it"', d2b?.D2 === 'Keep it', d2b);

  // the page's socket gone quiet: it can't know D3 was answered on another screen until it asks, just before the press goes
  await goTo('D3');
  quiet = true;
  await front.locator('button.fy-more-opt[data-letter="b"]').click();
  await front.locator('[data-pending]').waitFor();
  const late = await (await fetch(new URL('api/action', base), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'answer', id: 'D3', text: 'One' }) })).json();
  check('the other screen\'s answer to D3 is saved', late.ok === true, late);
  await pause(1500);
  check('the page hasn\'t heard: b. Two still waits on D3', await front.locator('[data-pending]').count() === 1 && unheard > 0, unheard);
  await pause(5000);
  const lateNote = (await p.locator('[data-stack-note]').textContent().catch(() => ''))?.trim();
  const d3 = readJson(data('decisions-answers.json'));
  console.log('pressed b. Two on D3, D3 answered elsewhere, socket quiet; the bar says:', lateNote, '; decisions-answers.json:', JSON.stringify(d3));
  check('the bar says the late press was not sent', /“b\. Two” not sent: D3 was answered elsewhere/.test(lateNote ?? ''), lateNote);
  check('the other screen\'s answer stands: D3 "One"', d3?.D3 === 'One', d3);
  quiet = false;

  await goTo('answer-Q1');
  check('Q1\'s card is at the front', (await frontKey()) === 'answer-Q1', await frontKey());
  await front.getByRole('button', { name: 'Dismiss' }).click();
  await pause(500);
  check('Q1 not dismissed while the press waits', !readJson(data('questions.json'))?.[0]?.read, readJson(data('questions.json')));
  await p.keyboard.press('Escape');
  await pause(1000);
  const q1 = readJson(data('questions.json'))?.find(q => q.id === 'Q1');
  console.log('questions.json Q1:', JSON.stringify(q1));
  check('closing the stack sent the Dismiss at once: Q1 dismissed', !!q1?.read && !q1.dismissed, q1);
  await pause(5500);
  console.log('posted:', JSON.stringify(posts));
  check('each press posted once', JSON.stringify(posts) === '[["answer","D1","Ink"],["question-dismiss","Q1",null]]', posts);
  await p.close();
} catch (e) {
  results.push(`FAIL ${String(e).split('\n')[0]}`);
  console.log(String(e).split('\n').slice(0, 30).join('\n'));
  const p = b.contexts().flatMap(c => c.pages())[0];
  if (p && process.env.HEAVY_OUT) await p.screenshot({ path: path.join(process.env.HEAVY_OUT, 'live-failed.png') }).catch(() => {});
}
await b.close();
srv.kill();
fs.rmSync(dir, { recursive: true, force: true });
if (errors.length) results.push(`FAIL page errors ${JSON.stringify(errors.slice(0, 3))}`);
console.log(results.join('\n'));
process.exit(results.some(r => r.startsWith('FAIL')) ? 1 : 0);
