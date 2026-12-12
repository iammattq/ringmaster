#!/usr/bin/env node
// T643's live round trip, drawn. The round trip ran on the laptop: this branch's board server on a snapshot copy of the
// project's live data, the asker on, one Feature sent (the + window's action: a brainstorm question) and its real answer
// back from the asker. The laptop allows no headless browser and the PC can't reach a laptop server, so this replays it
// on the PC with this branch's server on the snapshot from before the send (the asker off): the same words sent through
// the + window's own Feature tab, from Project view; then the real answer written into the snapshot's
// question-answers.json under the id the send made, which the server's watch pushes to the open page.
//   live-<size>-sent.png     right after Send: Features view, the new feature's chat open, waiting on its answer
//   live-<size>-answer.png   the real answer landed in that chat
// at 1440 x 900 and 402 x 874 (touch), dark. PASS or FAIL each.
//   node e2e/t643-live.mjs <out> <dist> <snapshot folder> <answer.json: {text, answer: {at, text, ...}}>
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const [outArg, distArg, snapArg, answerArg] = process.argv.slice(2);
if (!outArg || !distArg || !snapArg || !answerArg) { console.error('usage: t643-live.mjs <out> <dist> <snapshot> <answer.json>'); process.exit(2); }
const here = path.dirname(new URL(import.meta.url).pathname);
const out = path.resolve(outArg), snap0 = path.resolve(snapArg);
fs.mkdirSync(out, { recursive: true });
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
const live = JSON.parse(fs.readFileSync(answerArg, 'utf8'));
const pause = ms => new Promise(r => setTimeout(r, ms));
const results = [], errors = [];
const check = (n, ok, extra) => results.push(`${ok ? 'PASS' : 'FAIL'} live ${n}${ok || extra === undefined ? '' : ' ' + JSON.stringify(extra)}`);
// the chat pane in view (the desktop's outer wrapper carries data-pane too; the chat itself has data-chat)
const chatNow = p => p.evaluate(() => { const c = [...document.querySelectorAll('[data-pane="chat"][data-chat]')].find(e => e.getBoundingClientRect().width > 0); return c ? { chat: c.getAttribute('data-chat'), idea: c.getAttribute('data-idea'), text: c.textContent } : null; });

let b;
try {
  b = await chromium.launch({ executablePath: exe, headless: true });
  for (const [size, w, h, phone] of [['1440', 1440, 900, false], ['402', 402, 874, true]]) {
    // a fresh copy of the snapshot each size: the send writes to it
    const snap = fs.mkdtempSync(path.join(os.tmpdir(), 't643-live-'));
    fs.cpSync(snap0, snap, { recursive: true });
    const machine = path.join(snap, 'machine.json'), m = JSON.parse(fs.readFileSync(machine, 'utf8'));
    fs.writeFileSync(machine, JSON.stringify({ ...m, projects: [path.join(snap, 'project')] }));
    const srv = spawn('node', [path.join(here, '../../core/board/server.mjs'), '--project', path.join(snap, 'project')], { env: { ...process.env, RINGMASTER_BOARD_PORT: '0', RINGMASTER_BOARD_DIST: path.resolve(distArg), RINGMASTER_NOTIFY: 'off', RINGMASTER_ASKER: 'off', RINGMASTER_USAGE_DIR: path.join(snap, 'usage'), RINGMASTER_STATE: path.join(snap, 'state', 'ringmaster'), RINGMASTER_STATE_ROOT: path.join(snap, 'state'), RINGMASTER_CONFIG: machine }, stdio: ['ignore', 'pipe', 'inherit'] });
    const base = await new Promise((res, rej) => { let said = ''; srv.stdout.on('data', d => { said += d; const port = /localhost:(\d+)/.exec(said)?.[1]; if (port) res(`http://localhost:${port}/`); }); srv.once('exit', () => rej(new Error('server exited: ' + said))); });
    const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, colorScheme: 'dark', ...(phone ? { isMobile: true, hasTouch: true } : {}) });
    const p = await ctx.newPage();
    p.on('pageerror', e => errors.push(`${size}: ${e.message}`));
    const press = async l => { if (phone) await l.first().tap(); else await l.first().click(); await pause(500); };
    const shot = async name => { await p.screenshot({ path: path.join(out, `live-${size}-${name}.png`) }); console.log(`saved live-${size}-${name}`); };
    try {
      await p.goto(base + '?mode=dark', { waitUntil: 'load', timeout: 60000 });
      await p.waitForFunction(() => { const s = document.getElementById('rm-startup'); return !s || s.hidden || getComputedStyle(s).display === 'none' || getComputedStyle(s).opacity === '0'; }, null, { timeout: 20000 }).catch(() => {});
      await p.waitForSelector('[data-shape]'); await pause(1500);
      check(`${size} opens on Project view`, (await p.getAttribute('[data-shape]', 'data-view')) === 'project');
      await press(p.locator('[data-fab-trigger]')); await pause(500);
      await press(p.locator('[data-add-tabs]').getByRole('radio', { name: 'Feature', exact: true }));
      await p.locator('#add-feature-text').fill(live.text);
      await press(p.locator('[data-add-form="feature"] button[aria-label="Send"]'));
      const id = await p.waitForFunction(words => {
        const s = document.querySelector('[data-shape]'), c = [...document.querySelectorAll('[data-pane="chat"][data-chat]')].find(e => e.getBoundingClientRect().width > 0);
        return s?.getAttribute('data-view') === 'idea' && c && c.getAttribute('data-chat') !== 'new' && c.textContent.includes(words.slice(0, 60)) ? c.getAttribute('data-idea') : null;
      }, live.text, { timeout: 15000 }).then(x => x.jsonValue()).catch(() => null);
      check(`${size} Send opens the new feature's chat in Features view`, !!id, await chatNow(p));
      const q = JSON.parse(fs.readFileSync(path.join(snap, 'project', 'private', 'questions.json'), 'utf8'));
      const saved = (Array.isArray(q) ? q : q.questions ?? []).find(x => x.id === id);
      check(`${size} the board saved ${id} as a brainstorm with the words sent`, !!saved?.brainstorm && saved.text === live.text, saved);
      if (phone) {
        const inView = await p.evaluate(() => { const c = [...document.querySelectorAll('[data-pane="chat"][data-chat]')].find(e => e.getBoundingClientRect().width > 0); const r = c?.getBoundingClientRect(); return !!r && r.left >= -1 && r.right <= innerWidth + 1; });
        check(`${size} the phone is on the Chat column`, inView);
      }
      await pause(600); await shot('sent');
      // the real answer, as the asker wrote it, under the id this send made
      const af = path.join(snap, 'project', 'private', 'question-answers.json');
      const answers = fs.existsSync(af) ? JSON.parse(fs.readFileSync(af, 'utf8')) : {};
      fs.writeFileSync(af, JSON.stringify({ ...answers, [id]: live.answer }, null, 2));
      const words = live.answer.text.replace(/[*_`#>\[\]]/g, '').split('\n').map(s => s.trim()).find(s => s.length > 20).slice(0, 40);
      const landed = await p.waitForFunction(t => [...document.querySelectorAll('[data-pane="chat"][data-chat]')].some(c => c.getBoundingClientRect().width > 0 && c.textContent.replace(/\s+/g, ' ').includes(t)), words, { timeout: 20000 }).then(() => true).catch(() => false);
      check(`${size} the real answer lands in the chat`, landed, words);
      await pause(800); await shot('answer');
    } catch (e) { results.push(`FAIL live ${size}: ${String(e).split('\n')[0]}`); await p.screenshot({ path: path.join(out, `fail-${size}.png`) }).catch(() => {}); }
    await ctx.close();
    srv.kill(); await new Promise(r => srv.once('exit', r));
    fs.rmSync(snap, { recursive: true, force: true });
  }
} finally { await b?.close(); }
for (const r of results) console.log(r);
for (const e of errors) console.log('page error: ' + e);
const failed = results.filter(r => r.startsWith('FAIL')).length + errors.length;
console.log(`t643-live: ${failed ? failed + ' FAIL' : 'all PASS'}`);
process.exit(failed ? 1 : 0);
