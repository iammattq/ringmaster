#!/usr/bin/env node
// T742's captures and live send: a long paste in a question thread's reply box, its upload held in the browser, then let
// go, on the real board server (core/board/server.mjs) over a scratch project with one answered Ask (Q1). The same
// script runs on main's page and server (before) and this branch's (after), 1440×900:
//   uploading-1440-{light,dark}-<side>.png  words typed, the paste on its way (before: the arrow looks ready; after: greyed)
//   uploading-box-1440-light-<side>.png     the same moment, the reply box close up
//   settled-1440-light-<side>.png           just after it lands: the chip, the arrow ready
//   send-1440-light-after.webm              after only: paste, greyed, the chip, ready, one click sends
// Checks: what the arrow, a click and Enter do in each state; after, that one click keeps one response with the words
// and the whole .txt. The asker is on for that send (a real claude call): its answer is waited for a minute and noted.
//   node e2e/t742-capture.mjs <out> <before|after> <dist> <server root: the tree whose core/board/server.mjs runs>
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const [outArg, side, distArg, rootArg] = process.argv.slice(2);
if (!outArg || !['before', 'after'].includes(side) || !distArg || !rootArg) { console.error('usage: t742-capture.mjs <out> <before|after> <dist> <server root>'); process.exit(2); }
const out = path.resolve(outArg), dist = path.resolve(distArg), serverRoot = path.resolve(rootArg), after = side === 'after';
fs.mkdirSync(out, { recursive: true });
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
const pause = ms => new Promise(r => setTimeout(r, ms));
const results = [], errors = [];
const check = (n, ok, extra) => results.push(`${ok ? 'PASS' : 'FAIL'} ${side}: ${n}${ok || extra === undefined ? '' : ' ' + JSON.stringify(extra).slice(0, 400)}`);

const CODE = 'MARMALADE-7731', SAID = 'What is the code word on line 61 of this log? Answer with the word.';
const LOG = Array.from({ length: 70 }, (_, i) => (i === 0 ? 'Build log: board, 12 Dec' : i === 60 ? `line 61: code word ${CODE}, keep it` : `line ${i + 1}: vite transformed module ${i + 1} ok`)).join('\n').padEnd(3500, '.');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't742-')), repo = path.join(dir, 'proj'), data = rel => path.join(repo, '.ringmaster', rel);
const put = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v, null, 2)); };
const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const ago = min => new Date(Date.now() - min * 60_000).toISOString();
put(data('config.json'), { name: 'proj' });
put(data('decisions.json'), { decide: [], look: [], run: [] });
put(data('team-status.json'), { updated: new Date().toISOString(), people: [], done: [] });
put(data('todo.json'), []);
put(data('next.json'), []);
put(data('ids.json'), { last: { T: 0, Q: 1, F: 0 }, queued: {}, done: {} });
put(data('questions.json'), [{ id: 'Q1', at: ago(10), text: 'Why does the board build fail on the PC?' }]);
put(data('question-answers.json'), { Q1: { at: ago(9), text: 'Paste the build log and I will read it.' } });
put(path.join(dir, 'machine.json'), { designer: 'Sam', projects: [repo] });

const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('RINGMASTER_')));
const srv = spawn('node', [path.join(serverRoot, 'core/board/server.mjs')], { env: { ...env, RINGMASTER_CONFIG: dir + '/machine.json', RINGMASTER_STATE: dir + '/state', RINGMASTER_STATE_ROOT: dir + '/state', RINGMASTER_BOARD_PORT: '0', RINGMASTER_BOARD_DIST: dist, RINGMASTER_NOTIFY: 'off', RINGMASTER_ASKER: after ? '' : 'off', RINGMASTER_USAGE_DIR: dir + '/usage' }, stdio: ['ignore', 'pipe', 'inherit'] });
let b;
try {
  const base = await new Promise((res, rej) => { let said = ''; srv.stdout.on('data', d => { said += d; const port = /localhost:(\d+)/.exec(said)?.[1]; if (port) res(`http://localhost:${port}/`); }); srv.once('exit', () => rej(new Error('server exited: ' + said))); });
  b = await chromium.launch({ executablePath: exe, headless: true });

  /** Q1's dialog open, words typed, its uploads held until `land()`. */
  const open = async (mode, video) => {
    const size = { width: 1440, height: 900 };
    const ctx = await b.newContext({ viewport: size, deviceScaleFactor: video ? 1 : 2, colorScheme: mode, ...(video ? { recordVideo: { dir: video, size } } : { reducedMotion: 'reduce' }) });
    await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base });
    const p = await ctx.newPage();
    p.setDefaultTimeout(10_000);
    p.on('pageerror', e => errors.push(e.message));
    let land; const held = new Promise(r => { land = r; });
    await p.route('**/api/upload*', async r => { await held; await r.continue(); });
    await p.goto(`${base}?mode=${mode}&tab=project`, { waitUntil: 'networkidle' });
    await p.waitForSelector('#rm-startup', { state: 'detached' }).catch(() => {});
    await p.evaluate(() => document.fonts.ready);
    await pause(1000);
    // For you's bar, its one card (Q1's answer) at the front, then the whole thread
    await p.locator('.fy-bar').click(); await pause(900);
    await p.locator('.fy-deck-card[data-depth="0"]:has([data-stack-card="answer-Q1"])').click({ position: { x: 40, y: 20 } });
    const box = p.locator('[data-question-foot] textarea[data-reply-box]'), input = p.locator('[data-question-foot] [data-response-input]');
    await box.waitFor(); await pause(700);
    return { ctx, p, box, input, land, arrow: input.getByRole('button', { name: 'Send', exact: true }).first(), chips: () => input.locator('[data-text-chip]').count() };
  };
  const paste = async ({ p, box, input }) => {
    await box.focus();
    await p.evaluate(t => navigator.clipboard.writeText(t), LOG);
    await p.keyboard.press('Control+V');
    await input.getByText('Adding…').waitFor();
  };
  const responses = () => (readJson(data('questions.json')) ?? []).filter(q => q.followUp === 'Q1');

  await Promise.all(['light', 'dark'].map(async mode => {
    const s = await open(mode), { p, box, input, arrow } = s;
    await box.fill(SAID);
    await paste(s); await p.mouse.move(0, 0); await pause(500);
    await p.screenshot({ path: `${out}/uploading-1440-${mode}-${side}.png` });
    if (mode === 'light') await input.screenshot({ path: `${out}/uploading-box-1440-light-${side}.png` });
    check(`${mode}, uploading: the arrow is ${after ? 'greyed' : 'enabled (the gap)'}, the box is on`, await arrow.isDisabled() === after && await box.isEnabled());
    // a click where the arrow is, then Enter: nothing sent, the words and the focus stay
    const at = await arrow.boundingBox();
    await p.mouse.click(at.x + at.width / 2, at.y + at.height / 2); await box.press('Enter'); await pause(300);
    check(`${mode}, uploading: a click and Enter send nothing; the words stay`, responses().length === 0 && await box.inputValue() === SAID);
    if (after) {
      await box.pressSequentially(' Thanks.');
      check(`${mode}, uploading: typing goes on`, await box.inputValue() === SAID + ' Thanks.');
      await box.fill(SAID);
    }
    await p.mouse.move(0, 0);
    s.land();
    await input.locator('[data-text-chip]').waitFor(); await pause(500);
    if (mode === 'light') await p.screenshot({ path: `${out}/settled-1440-light-${side}.png` });
    check(`${mode}, settled: the chip is in, the arrow is ready, nothing was queued`, await s.chips() === 1 && await arrow.isEnabled() && responses().length === 0);
    await s.ctx.close();
  }));

  if (after) {
    const tmp = path.join(dir, 'video'), s = await open('light', tmp), { p, box, input, arrow } = s;
    // the video has no pointer of its own: a dot follows the mouse, and rings on a press
    await p.evaluate(() => {
      const d = Object.assign(document.createElement('div'), { style: 'position:fixed;z-index:2147483647;width:18px;height:18px;margin:-9px 0 0 -9px;border-radius:50%;background:rgba(220,60,40,.75);pointer-events:none;left:-40px;top:-40px;transition:box-shadow .2s' });
      document.body.append(d);
      addEventListener('mousemove', e => { d.style.left = e.clientX + 'px'; d.style.top = e.clientY + 'px'; }, true);
      addEventListener('mousedown', () => { d.style.boxShadow = '0 0 0 8px rgba(220,60,40,.3)'; setTimeout(() => { d.style.boxShadow = 'none'; }, 350); }, true);
    });
    await box.click();
    await box.pressSequentially(SAID, { delay: 12 }); await pause(700);
    await paste(s); await pause(2200);
    check('recording: greyed while it uploads', await arrow.isDisabled());
    s.land();
    await input.locator('[data-text-chip]').waitFor(); await pause(1500);
    const at = await arrow.boundingBox();
    await p.mouse.move(at.x + at.width / 2, at.y + at.height / 2, { steps: 20 }); await pause(500);
    await p.mouse.down(); await p.mouse.up();
    await p.locator('[data-message="you"] [data-text-chip]').first().waitFor(); await pause(2000);
    const video = p.video();
    await s.ctx.close();
    fs.copyFileSync(await video.path(), `${out}/send-1440-light-after.webm`);
    const kept = responses(), txt = kept[0]?.images?.[0];
    check('one click kept one response, with the words and the whole paste', kept.length === 1 && kept[0].text === SAID && kept[0].images.length === 1 && fs.readFileSync(data(txt), 'utf8') === LOG, kept);
    let a = null;
    for (let i = 0; i < 60 && !a; i++) { await pause(1000); a = readJson(data('question-answers.json'))?.[kept[0]?.id]; }
    results.push(`NOTE the asker's answer (the word is only in the paste): ${a ? JSON.stringify(a.text) : 'none within a minute'}`);
  }
} catch (e) { check(String(e).split('\n').slice(0, 3).join(' '), false); }
finally {
  await b?.close();
  srv.kill();
  fs.rmSync(dir, { recursive: true, force: true });
}
if (errors.length) check(`page errors ${JSON.stringify(errors.slice(0, 3))}`, false);
console.log(results.join('\n'));
process.exit(results.some(r => r.startsWith('FAIL')) ? 1 : 0);
