#!/usr/bin/env node
// T654's round trip and captures: a 5,000-character report pasted into the idea chat's box (Features, New) and into a
// to-do (the + window's Task tab), on the real board server (core/board/server.mjs) over a scratch project, the asker
// off so a question rings the PM's bell as it does without one. The paste is a real one: the report on the clipboard,
// then Ctrl+V in the box. The same script runs on main's page and server (before) and this branch's (after).
//   box-1440-dark-<side>.png     the idea chat's box right after the paste (after: the chip; before: the text, refused)
//   sent-1440-dark-<side>.png    the message sent (after: with its chip; before: Send can't send, the box as it was)
//   reader-1440-dark-after.png   the chip pressed: the text read-only
//   box-402-dark-<side>.png      the phone: the idea chat's box right after the paste
// On the after, PASS or FAIL each: the chip, the text out of the box, the file holding every character, the PM's
// bell line carrying its path (for the idea chat and the to-do), and the doorbell's prompt as the PM gets it, quoted.
//   node e2e/t654-live.mjs <out> <before|after> <dist> <server root: the tree whose core/board/server.mjs runs>
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const [outArg, side, distArg, rootArg] = process.argv.slice(2);
if (!outArg || !['before', 'after'].includes(side) || !distArg || !rootArg) { console.error('usage: t654-live.mjs <out> <before|after> <dist> <server root>'); process.exit(2); }
const out = path.resolve(outArg), dist = path.resolve(distArg), serverRoot = path.resolve(rootArg);
const here = path.dirname(new URL(import.meta.url).pathname);
fs.mkdirSync(out, { recursive: true });
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
const pause = ms => new Promise(r => setTimeout(r, ms));
const results = [], errors = [];
const check = (n, ok, extra) => results.push(`${ok ? 'PASS' : 'FAIL'} ${n}${ok || extra === undefined ? '' : ' ' + JSON.stringify(extra).slice(0, 400)}`);

// an invented weekly report: 5,000 characters over many lines, some not ASCII
const REPORT = (() => {
  const lines = ['Weekly build report — week 49', ''];
  for (let i = 1; lines.join('\n').length < 5200; i++) lines.push(`${String(i).padStart(2, '0')}. Checked the café menu’s layout at 1440 and 402: spacing ok, naïve “quotes” kept, item ${i} done.`);
  return lines.join('\n').slice(0, 4999) + '.';
})();

// the scratch project, as the board's own tests make one (test/board-video-upload.test.ts)
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't654-live-')), repo = path.join(dir, 'proj'), data = rel => path.join(repo, '.ringmaster', rel);
const put = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === 'string' ? v : JSON.stringify(v, null, 2)); };
put(path.join(repo, '.ringmaster/config.json'), { name: 'proj' });
put(data('decisions.json'), { decide: [], look: [], run: [] });
put(data('team-status.json'), { updated: new Date().toISOString(), people: [], done: [] });
put(data('todo.json'), []);
put(data('next.json'), []);
put(path.join(dir, 'machine.json'), { designer: 'Sam', projects: [repo] });
const bells = () => { try { return fs.readFileSync(data('bell.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)); } catch { return []; } };
const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };

const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('RINGMASTER_')));
const srv = spawn('node', [path.join(serverRoot, 'core/board/server.mjs')], { env: { ...env, RINGMASTER_CONFIG: dir + '/machine.json', RINGMASTER_HARNESS: dir + '/h', RINGMASTER_STATE: dir + '/state', RINGMASTER_STATE_ROOT: dir + '/state', RINGMASTER_BOARD_PORT: '0', RINGMASTER_BOARD_DIST: dist, RINGMASTER_NOTIFY: 'off', RINGMASTER_ASKER: 'off', RINGMASTER_USAGE_DIR: dir + '/usage' }, stdio: ['ignore', 'pipe', 'inherit'] });
const base = await new Promise((res, rej) => { let said = ''; srv.stdout.on('data', d => { said += d; const port = /localhost:(\d+)/.exec(said)?.[1]; if (port) res(`http://localhost:${port}/`); }); srv.once('exit', () => rej(new Error('server exited: ' + said))); });

const b = await chromium.launch({ executablePath: exe, headless: true });
const context = async (w, h, phone) => {
  const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: phone ? 3 : 2, colorScheme: 'dark', reducedMotion: 'reduce', ...(phone ? { isMobile: true, hasTouch: true } : {}) });
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base });
  return ctx;
};
const open = async (p, tab) => {
  p.on('pageerror', e => errors.push(e.message));
  await p.goto(new URL(`?mode=dark&tab=${tab}`, base).href, { waitUntil: 'networkidle' });
  await p.waitForSelector('#rm-startup', { state: 'detached', timeout: 15_000 }).catch(() => {});
  await p.waitForSelector('[data-shape]', { timeout: 15_000 });
  await pause(1500);
};
const shot = async (p, name) => { await pause(500); await p.screenshot({ path: path.join(out, `${name}-${side}.png`) }); console.log(`saved ${name}-${side}`); };
/** A real paste: the report on the clipboard, then Ctrl+V in the focused box. */
const pasteInto = async (p, box) => {
  await box.focus();
  await p.evaluate(t => navigator.clipboard.writeText(t), REPORT);
  await p.keyboard.press('Control+V');
  await pause(1500);
};
/** The idea chat's box: Features, New. */
const newIdeaBox = async p => {
  const nw = p.locator('[data-new-idea]').first();
  await nw.scrollIntoViewIfNeeded(); await nw.click();
  const box = p.locator('#idea-chat-new');
  await box.waitFor({ timeout: 10_000 });
  return box;
};

try {
  // the desktop: the idea chat
  {
    const ctx = await context(1440, 900, false), p = await ctx.newPage();
    await open(p, 'idea');
    const box = await newIdeaBox(p);
    await pasteInto(p, box);
    const typed = await box.inputValue();
    await shot(p, 'box-1440-dark');
    if (side === 'before') console.log(`before: the box holds ${typed.length} characters after the paste`);
    else {
      check('idea chat: the paste is a chip, not text in the box', typed === '' && await p.locator('[data-chat-composer="new"] [data-text-chip]').count() === 1, { typed: typed.length });
      check('idea chat: the chip names the first line and the size', (await p.locator('[data-chat-composer="new"] [data-text-chip-name]').textContent()) === 'Weekly build report — week 49', await p.locator('[data-chat-composer="new"] [data-text-chip]').textContent());
    }
    if (side === 'after') await box.fill("Here's this week's report.");
    await p.locator('[data-chat-composer="new"]').getByRole('button', { name: 'Send', exact: true }).click({ trial: side === 'before' }).catch(() => {});
    if (side === 'after') await p.waitForSelector('[data-chat] [data-text-chip]:not([data-chat-composer] *)', { timeout: 15_000 }).catch(() => {});
    await pause(2500);
    await shot(p, 'sent-1440-dark');
    if (side === 'after') {
      const q = (readJson(data('questions.json')) ?? []).find(x => x.brainstorm);
      const txt = q?.images?.find(i => /\.txt$/.test(i));
      check('idea chat: the question keeps the .txt in its images', !!txt, q);
      const file = txt ? fs.readFileSync(data(txt), 'utf8') : '';
      check(`idea chat: the file holds every character (${file.length} of ${REPORT.length})`, file === REPORT);
      const bell = bells().find(x => x.kind === 'question');
      check('idea chat: the PM\'s bell line carries the absolute path', !!txt && bell?.images?.includes(data(txt)), bell);
      console.log('idea chat bell line: ' + JSON.stringify(bell));
      // the doorbell's /ask prompt as the PM gets it (doorbell/hooks/ask.ts askPrompt), its last lines
      const { askPrompt } = await import(path.join(here, '../../doorbell/hooks/ask.ts'));
      const prompt = askPrompt(bell.text, bell.images);
      check('idea chat: the PM\'s prompt names the text to read whole', prompt.includes(`Pasted text (the designer's words, read it whole): ${data(txt)}`));
      console.log('idea chat, the PM\'s prompt ends: ' + JSON.stringify(prompt.slice(prompt.indexOf(bell.text))));
      // the message's chip opens the text
      await p.locator('[data-chat] [data-text-chip] button').first().click();
      const shown = await p.waitForSelector('[data-text-reader] pre', { timeout: 5000 }).then(e => e.textContent()).catch(() => '');
      check('idea chat: the sent message\'s chip opens the whole text', shown === REPORT, { shown: shown.length });
      await shot(p, 'reader-1440-dark');
    }
    await ctx.close();
  }
  // the phone: the idea chat's box
  {
    const ctx = await context(402, 874, true), p = await ctx.newPage();
    await open(p, 'idea');
    const box = await newIdeaBox(p);
    await pasteInto(p, box);
    await box.evaluate(e => e.closest('[data-chat-composer]')?.scrollIntoView({ block: 'end' }));
    await shot(p, 'box-402-dark');
    if (side === 'after') check('phone: the paste is a chip, not text in the box', (await box.inputValue()) === '' && await p.locator('[data-chat-composer="new"] [data-text-chip]').count() === 1);
    await ctx.close();
  }
  // a to-do: the + window's Task tab, queued
  if (side === 'after') {
    const ctx = await context(1440, 900, false), p = await ctx.newPage();
    await open(p, 'idea');
    await p.locator('[data-fab-trigger]').first().click(); await pause(500);
    await p.locator('[data-add-tabs]').getByRole('radio', { name: 'Task', exact: true }).click(); await pause(300);
    const box = p.locator('#add-task-text');
    await pasteInto(p, box);
    check('to-do: the paste is a chip, not text in the box', (await box.inputValue()) === '' && await p.locator('[data-add-form="task"] [data-text-chip]').count() === 1);
    await box.fill('Fix what the report found');
    await p.locator('[data-add-form="task"]').getByRole('button', { name: 'Queue', exact: true }).click();
    await pause(2500);
    const t = (readJson(data('next.json')) ?? []).find(x => x.text === 'Fix what the report found');
    const txt = t?.images?.find(i => /\.txt$/.test(i));
    check('to-do: queued with the .txt in its images', !!txt, t);
    check('to-do: the file holds every character', !!txt && fs.readFileSync(data(txt), 'utf8') === REPORT);
    const bell = bells().find(x => x.kind === 'next');
    check('to-do: the PM\'s bell line carries the absolute path', !!txt && bell?.images?.includes(data(txt)), bell);
    console.log('to-do bell line: ' + JSON.stringify(bell));
    await ctx.close();
  }
} catch (e) { results.push(`FAIL ${side}: ${String(e).split('\n')[0]}`); }
await b.close();
srv.kill();
fs.rmSync(dir, { recursive: true, force: true });
if (errors.length) results.push(`FAIL ${side}: page errors ${JSON.stringify(errors.slice(0, 3))}`);
console.log(results.join('\n'));
process.exit(results.some(r => r.startsWith('FAIL')) ? 1 : 0);
