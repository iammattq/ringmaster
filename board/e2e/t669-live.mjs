#!/usr/bin/env node
// T669's captures and live round trip: a 3,500-character log pasted into an idea chat's Respond box, on the real board
// server (core/board/server.mjs) over a scratch project holding one answered Brainstorm (Q1). The paste is a real one:
// the log on the clipboard, then Ctrl+V in the box. The same script runs on main's page and server (before) and this
// branch's (after), in the same order (the phone's box first, then the desktop's), dark:
//   box-402-dark-<side>.png     the phone: the Respond box right after the paste (before: the cap's red error; after: the chip)
//   box-1440-dark-<side>.png    the desktop: the same
//   sent-1440-dark-after.png    the response sent: the typed words and the chip in the thread, waiting on the answer
//   answered-1440-dark-after.png  the asker's real answer under it (the round trip)
// After only, the asker is on (a real claude call, as the board makes one): the response asks for the code word on the
// log's line 61, which is only in the pasted file; PASS when the answer names it. PASS or FAIL each check too: the chip,
// the text out of the box, the follow-up keeping the .txt, the file holding every character.
//   node e2e/t669-live.mjs <out> <before|after> <dist> <server root: the tree whose core/board/server.mjs runs>
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const [outArg, side, distArg, rootArg] = process.argv.slice(2);
if (!outArg || !['before', 'after'].includes(side) || !distArg || !rootArg) { console.error('usage: t669-live.mjs <out> <before|after> <dist> <server root>'); process.exit(2); }
const out = path.resolve(outArg), dist = path.resolve(distArg), serverRoot = path.resolve(rootArg), after = side === 'after';
fs.mkdirSync(out, { recursive: true });
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
const pause = ms => new Promise(r => setTimeout(r, ms));
const results = [], errors = [];
const check = (n, ok, extra) => results.push(`${ok ? 'PASS' : 'FAIL'} ${n}${ok || extra === undefined ? '' : ' ' + JSON.stringify(extra).slice(0, 400)}`);

// an invented build log, 3,500 characters (the designer's paste was 3,477); the code word only on line 61
const CODE = 'MARMALADE-7731';
const LOG = (() => {
  const lines = ['Build log — board, 12 Dec'];
  for (let i = 2; i <= 70; i++) lines.push(i === 61 ? `line 61: code word ${CODE}, keep it` : `line ${i}: vite transformed module ${i} ok`);
  return lines.join('\n').padEnd(3500, '.').slice(0, 3500);
})();
const SAID = 'What is the code word on line 61 of this log? Answer with the word.';

// the scratch project, as the board's own tests make one, with one Brainstorm answered
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't669-live-')), repo = path.join(dir, 'proj'), data = rel => path.join(repo, '.ringmaster', rel);
const put = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === 'string' ? v : JSON.stringify(v, null, 2)); };
const at = new Date(Date.now() - 10 * 60_000).toISOString(), answeredAt = new Date(Date.now() - 9 * 60_000).toISOString();
put(path.join(repo, '.ringmaster/config.json'), { name: 'proj' });
put(data('decisions.json'), { decide: [], look: [], run: [] });
put(data('team-status.json'), { updated: new Date().toISOString(), people: [], done: [] });
put(data('todo.json'), []);
put(data('next.json'), []);
put(data('ids.json'), { last: { T: 0, Q: 1, F: 0 }, queued: {}, done: {} });
put(data('questions.json'), [{ id: 'Q1', at, text: 'Why does the board build fail on the PC?', brainstorm: true }]);
put(data('question-answers.json'), { Q1: { at: answeredAt, text: 'Paste the build log and I will read it.' } });
put(path.join(dir, 'machine.json'), { designer: 'Sam', projects: [repo] });
const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };

const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('RINGMASTER_')));
const srv = spawn('node', [path.join(serverRoot, 'core/board/server.mjs')], { env: { ...env, RINGMASTER_CONFIG: dir + '/machine.json', RINGMASTER_STATE: dir + '/state', RINGMASTER_STATE_ROOT: dir + '/state', RINGMASTER_BOARD_PORT: '0', RINGMASTER_BOARD_DIST: dist, RINGMASTER_NOTIFY: 'off', RINGMASTER_ASKER: after ? '' : 'off', RINGMASTER_USAGE_DIR: dir + '/usage' }, stdio: ['ignore', 'pipe', 'inherit'] });
const base = await new Promise((res, rej) => { let said = ''; srv.stdout.on('data', d => { said += d; const port = /localhost:(\d+)/.exec(said)?.[1]; if (port) res(`http://localhost:${port}/`); }); srv.once('exit', () => rej(new Error('server exited: ' + said))); });

const b = await chromium.launch({ executablePath: exe, headless: true });
const context = async (w, h, phone) => {
  const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: phone ? 3 : 2, colorScheme: 'dark', reducedMotion: 'reduce', ...(phone ? { isMobile: true, hasTouch: true } : {}) });
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base });
  return ctx;
};
/** The idea view, Q1's chat picked; its Respond box. */
const open = async (p, phone) => {
  p.on('pageerror', e => errors.push(e.message));
  await p.goto(new URL('?mode=dark&tab=idea', base).href, { waitUntil: 'networkidle' });
  await p.waitForSelector('#rm-startup', { state: 'detached', timeout: 15_000 }).catch(() => {});
  await p.waitForSelector('[data-shape]', { timeout: 15_000 });
  await pause(1200);
  const row = p.locator('[data-pane="ideas"] [data-id="Q1"] button').first();
  await (phone ? row.tap() : row.click());
  await p.waitForSelector('[data-pane="chat"][data-idea="Q1"]', { timeout: 10_000 });
  await pause(1200);
  const box = p.locator('[data-chat-composer] textarea').first();
  await box.waitFor({ timeout: 10_000 });
  return box;
};
const shot = async (p, name, s = side) => { await pause(500); await p.screenshot({ path: path.join(out, `${name}-${s}.png`) }); console.log(`saved ${name}-${s}`); };
/** A real paste: the log on the clipboard, then Ctrl+V in the focused box. */
const pasteInto = async (p, box) => {
  await box.focus();
  await p.evaluate(t => navigator.clipboard.writeText(t), LOG);
  await p.keyboard.press('Control+V');
  await pause(1500);
};
const capError = p => p.locator('[data-chat-composer]').getByText(/the most is 2,000/).count();
const chips = p => p.locator('[data-chat-composer] [data-text-chip]').count();

try {
  // the phone's box first (no send), then the desktop's, the same on both sides
  {
    const ctx = await context(402, 874, true), p = await ctx.newPage();
    const box = await open(p, true);
    await pasteInto(p, box);
    await shot(p, 'box-402-dark');
    const typed = (await box.inputValue()).length;
    if (!after) console.log(`before (phone): the box holds ${typed} characters; the cap's error shown: ${await capError(p) > 0}`);
    else check('phone: the paste is a chip, not text in the box, no cap error', typed === 0 && await chips(p) === 1 && await capError(p) === 0, { typed });
    await ctx.close();
  }
  {
    const ctx = await context(1440, 900, false), p = await ctx.newPage();
    const box = await open(p, false);
    await pasteInto(p, box);
    await shot(p, 'box-1440-dark');
    const typed = (await box.inputValue()).length;
    if (!after) console.log(`before (desktop): the box holds ${typed} characters; the cap's error shown: ${await capError(p) > 0}`);
    else {
      check('desktop: the paste is a chip, not text in the box, no cap error', typed === 0 && await chips(p) === 1 && await capError(p) === 0, { typed });
      // the typed words, then Send: the response and its chip in the thread
      await box.fill(SAID);
      await p.locator('[data-chat-composer]').getByRole('button', { name: 'Send', exact: true }).first().click();
      await p.waitForSelector('[data-pane="chat"] [data-message="you"] [data-text-chip]', { timeout: 15_000 }).catch(() => {});
      await pause(1500);
      await shot(p, 'sent-1440-dark');
      const q = (readJson(data('questions.json')) ?? []).find(x => x.followUp === 'Q1');
      const txt = q?.images?.find(i => /\.txt$/.test(i));
      check('the response is kept with its words and the .txt', q?.text === SAID && !!txt, q);
      const file = txt ? fs.readFileSync(data(txt), 'utf8') : '';
      check(`the file holds every character (${file.length} of ${LOG.length})`, file === LOG);
      check('the box is empty and has no chip after the send', (await box.inputValue()) === '' && await chips(p) === 0);
      // the round trip: the asker's real answer (up to 8 minutes)
      let a = null;
      for (let i = 0; i < 160 && !a; i++) { await pause(3000); a = q && readJson(data('question-answers.json'))?.[q.id]; }
      console.log('the asker answered: ' + JSON.stringify(a?.text ?? null));
      check(`round trip: the asker's answer names the code word ${CODE}, only in the pasted file`, !!a?.text?.includes(CODE), a);
      await pause(2500);
      await p.evaluate(() => { const s = document.querySelector('[data-pane="chat"] [data-chat-scroll]'); if (s) s.scrollTop = s.scrollHeight; });
      await shot(p, 'answered-1440-dark');
      const log = path.join(dir, 'state');
      for (const f of fs.existsSync(log) ? fs.readdirSync(log, { recursive: true }) : []) {
        const full = path.join(log, f);
        if (fs.statSync(full).isFile()) console.log(`--- ${f}\n` + fs.readFileSync(full, 'utf8').slice(-3000));
      }
    }
    await ctx.close();
  }
} catch (e) { results.push(`FAIL ${side}: ${String(e).split('\n')[0]}`); }
await b.close();
srv.kill();
fs.rmSync(dir, { recursive: true, force: true });
if (errors.length) results.push(`FAIL ${side}: page errors ${JSON.stringify(errors.slice(0, 3))}`);
console.log(results.join('\n'));
process.exit(results.some(r => r.startsWith('FAIL')) ? 1 : 0);
