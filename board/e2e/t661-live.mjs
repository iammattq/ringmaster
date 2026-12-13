#!/usr/bin/env node
// T661's round trip and captures: To do notes on the real board server (core/board/server.mjs) over a scratch project,
// the asker off. A Brainstorm Q1, and three To do notes: T2 and T4 saved from Q1's chat (`question`), T3 plain. The same
// script runs on main's page and server (before) and this branch's (after):
//   parked-1440-dark-<side>.png    Features, Parked opened: the To do rows (before: T3 only; after: T2, T3, T4)
//   confirm-1440-dark-after.png    T4's Drop pressed: the row asks "Drop T4 from To do?"
//   parked-402-light-after.png     the phone, light: Parked opened
// On the after, PASS or FAIL each: the question-made rows show with Start and Drop (no Pick up), the plain one with
// Pick up too; Drop asks, then takes T4 off todo.json, nothing rung; Start takes T2 off todo.json and rings the PM's
// start bell; both rows go. The scratch project is removed at the end.
//   node e2e/t661-live.mjs <out> <before|after> <dist> <server root: the tree whose core/board/server.mjs runs>
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const [outArg, side, distArg, rootArg] = process.argv.slice(2);
if (!outArg || !['before', 'after'].includes(side) || !distArg || !rootArg) { console.error('usage: t661-live.mjs <out> <before|after> <dist> <server root>'); process.exit(2); }
const out = path.resolve(outArg), dist = path.resolve(distArg), serverRoot = path.resolve(rootArg);
fs.mkdirSync(out, { recursive: true });
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
const pause = ms => new Promise(r => setTimeout(r, ms));
const results = [], errors = [];
const check = (n, ok, extra) => results.push(`${ok ? 'PASS' : 'FAIL'} ${n}${ok || extra === undefined ? '' : ' ' + JSON.stringify(extra).slice(0, 400)}`);

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't661-live-')), repo = path.join(dir, 'proj'), data = rel => path.join(repo, '.ringmaster', rel);
const put = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === 'string' ? v : JSON.stringify(v, null, 2)); };
const now = Date.now(), ago = min => new Date(now - min * 60_000).toISOString();
put(path.join(repo, '.ringmaster/config.json'), { name: 'proj' });
put(data('decisions.json'), { decide: [], look: [], run: [] });
put(data('team-status.json'), { updated: new Date().toISOString(), people: [], done: [] });
put(data('questions.json'), [{ id: 'Q1', at: ago(120), text: 'A calmer start screen\nwith fewer buttons', brainstorm: true }]);
put(data('question-answers.json'), { Q1: { at: ago(118), text: 'Here is how: one button, the rest under More.' } });
put(data('todo.json'), [
  { id: 'T2', at: ago(100), text: 'Move Settings under More on the start screen', question: 'Q1' },
  { id: 'T3', at: ago(90), text: 'A note saved by hand: try a darker title' },
  { id: 'T4', at: ago(80), text: 'Drop the splash animation (stale)', question: 'Q1' },
]);
put(data('next.json'), []);
put(data('board-ids.json'), { last: { Q: 1, T: 4 } });
put(path.join(dir, 'machine.json'), { designer: 'Sam', projects: [repo] });
const bells = () => { try { return fs.readFileSync(data('bell.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)); } catch { return []; } };
const todoIds = () => { try { return JSON.parse(fs.readFileSync(data('todo.json'), 'utf8')).map(t => t.id); } catch { return null; } };

const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('RINGMASTER_')));
const srv = spawn('node', [path.join(serverRoot, 'core/board/server.mjs')], { env: { ...env, RINGMASTER_CONFIG: dir + '/machine.json', RINGMASTER_HARNESS: dir + '/h', RINGMASTER_STATE: dir + '/state', RINGMASTER_STATE_ROOT: dir + '/state', RINGMASTER_BOARD_PORT: '0', RINGMASTER_BOARD_DIST: dist, RINGMASTER_NOTIFY: 'off', RINGMASTER_ASKER: 'off', RINGMASTER_USAGE_DIR: dir + '/usage' }, stdio: ['ignore', 'pipe', 'inherit'] });
const base = await new Promise((res, rej) => { let said = ''; srv.stdout.on('data', d => { said += d; const port = /localhost:(\d+)/.exec(said)?.[1]; if (port) res(`http://localhost:${port}/`); }); srv.once('exit', () => rej(new Error('server exited: ' + said))); });

const b = await chromium.launch({ executablePath: exe, headless: true });
const context = (w, h, theme, phone) => b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: phone ? 3 : 2, colorScheme: theme, reducedMotion: 'reduce', ...(phone ? { isMobile: true, hasTouch: true } : {}) });
const open = async (p, theme, phone) => {
  p.on('pageerror', e => errors.push(e.message));
  await p.goto(new URL(`?mode=${theme}&tab=idea`, base).href, { waitUntil: 'networkidle' });
  await p.waitForSelector('#rm-startup', { state: 'detached', timeout: 15_000 }).catch(() => {});
  await p.waitForSelector('[data-shape]', { timeout: 15_000 });
  await pause(1200);
  if (phone) { await p.locator('[data-pills] nav button').filter({ hasText: 'Features' }).first().click(); await pause(1000); }
  await p.locator('[data-ideas] button[aria-label="Expand Parked"]').first().click();
  await pause(1200);
  await p.evaluate(() => scrollTo(0, 0)); await pause(300);
};
const shot = async (p, name, s = side) => { await pause(400); await p.screenshot({ path: path.join(out, `${name}-${s}.png`) }); console.log(`saved ${name}-${s}`); };
const parked = p => p.locator('[data-ideas="parked"]').first();
const row = (p, id) => parked(p).locator(`[data-id="${id}"]`);
const actions = (p, id) => row(p, id).locator('.meta button').allTextContents();

try {
  {
    const ctx = await context(1440, 900, 'dark', false), p = await ctx.newPage();
    await open(p, 'dark', false);
    const ids = await parked(p).locator('[data-id]').evaluateAll(es => es.map(e => e.dataset.id));
    console.log(`${side}: Parked rows ${JSON.stringify(ids)}`);
    await shot(p, 'parked-1440-dark');
    if (side === 'after') {
      check('the question-made notes T2 and T4 each have a Parked row, with the plain T3', ['T2', 'T3', 'T4'].every(id => ids.includes(id)), ids);
      check('a question-made row: Start and Drop only', JSON.stringify(await actions(p, 'T2')) === '["Start","Drop"]', await actions(p, 'T2'));
      check('the plain row: Start, Drop and Pick up', JSON.stringify(await actions(p, 'T3')) === '["Start","Drop","Pick up"]', await actions(p, 'T3'));
      // Drop asks once, in the row
      const rung = bells().length;
      await row(p, 'T4').locator('[data-todo-drop]').click(); await pause(400);
      check('Drop asks in the row', (await row(p, 'T4').locator('[data-drop-confirm]').textContent())?.includes('Drop T4 from To do?'));
      check('nothing dropped before the answer', JSON.stringify(todoIds()) === '["T2","T3","T4"]', todoIds());
      await shot(p, 'confirm-1440-dark');
      await row(p, 'T4').locator('[data-todo-drop-confirm]').click(); await pause(2000);
      check('Drop: T4 off todo.json', JSON.stringify(todoIds()) === '["T2","T3"]', todoIds());
      check('Drop: nothing rung', bells().length === rung, bells().slice(rung));
      check('Drop: its row goes', await row(p, 'T4').count() === 0);
      // Start: to the PM
      await row(p, 'T2').locator('[data-todo-start]').click(); await pause(2000);
      check('Start: T2 off todo.json', JSON.stringify(todoIds()) === '["T3"]', todoIds());
      const bell = bells().find(x => x.kind === 'start' && x.id === 'T2');
      check('Start: the PM\'s start bell carries T2', !!bell && bell.text === 'Move Settings under More on the start screen', bells());
      console.log('start bell line: ' + JSON.stringify(bell));
      check('Start: its row goes', await row(p, 'T2').count() === 0);
      // put them back for the phone's capture
      put(data('todo.json'), [
        { id: 'T2', at: ago(100), text: 'Move Settings under More on the start screen', question: 'Q1' },
        { id: 'T3', at: ago(90), text: 'A note saved by hand: try a darker title' },
        { id: 'T4', at: ago(80), text: 'Drop the splash animation (stale)', question: 'Q1' },
      ]);
    }
    await ctx.close();
  }
  if (side === 'after') {
    const ctx = await context(402, 874, 'light', true), p = await ctx.newPage();
    await open(p, 'light', true);
    await shot(p, 'parked-402-light');
    check('phone: the three To do rows show', await parked(p).locator('[data-id^="T"]').count() === 3);
    await ctx.close();
  }
} catch (e) { results.push(`FAIL ${side}: ${String(e).split('\n')[0]}`); }
await b.close();
srv.kill();
fs.rmSync(dir, { recursive: true, force: true });
check(`${side}: the scratch project removed`, !fs.existsSync(dir));
if (errors.length) results.push(`FAIL ${side}: page errors ${JSON.stringify(errors.slice(0, 3))}`);
console.log(results.join('\n'));
process.exit(results.some(r => r.startsWith('FAIL')) ? 1 : 0);
