#!/usr/bin/env node
// T619's live round trip, drawn. The round trip ran on the laptop: this branch's board server on a snapshot copy of the
// project's live data, the asker on, a real response sent in Q711's thread ("does the whole test suite run before a send
// back?") and its real answer back from the asker. The laptop allows no headless browser and the PC can't reach a laptop
// server, so this replays it on the PC with this branch's server on the snapshot from before the send (the asker off; Q711
// left unread so its card is in Your work): the response sent through the dialog's own Send, then the real answer written
// into the snapshot's question-answers.json, which the server's watch pushes to the open page.
//   live-<size>-sent.png     the response at the body's top, the waiting mark under it
//   live-<size>-reply.png    the real answer landed under it: still at the top (no chase), Newest showing
//   live-<size>-button.png   read on into the answer: "↑ Top of reply" beside "Newest ↓"
// at 1440 x 900 (2x) and 402 x 874 (3x, touch), dark. PASS or FAIL each.
//   node e2e/t619-live.mjs <out> <dist> <snapshot folder> <answer.json>
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const [outArg, distArg, snapArg, answerArg] = process.argv.slice(2);
if (!outArg || !distArg || !snapArg || !answerArg) { console.error('usage: t619-live.mjs <out> <dist> <snapshot> <answer.json>'); process.exit(2); }
const here = path.dirname(new URL(import.meta.url).pathname);
const out = path.resolve(outArg), snap0 = path.resolve(snapArg);
fs.mkdirSync(out, { recursive: true });
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
const live = JSON.parse(fs.readFileSync(answerArg, 'utf8'));
const pause = ms => new Promise(r => setTimeout(r, ms));
const results = [], errors = [];
const check = (n, ok, extra) => results.push(`${ok ? 'PASS' : 'FAIL'} live ${n}${extra === undefined ? '' : ' ' + JSON.stringify(extra)}`);

/** Where the last row of `selector` sits against the dialog body's visible top, and the arrows. */
const geometry = (body, selector) => body.evaluate((e, selector) => {
  const rows = [...e.querySelectorAll(selector)], row = rows.at(-1)?.closest('[role="listitem"]') ?? rows.at(-1);
  const viewTop = e.getBoundingClientRect().top + (parseFloat(getComputedStyle(e).paddingTop) || 0);
  const shown = s => { const b = e.querySelector(s); if (!b) return false; const r = b.getBoundingClientRect(); return r.height > 0 && r.bottom > 0; };
  return { offset: row ? Math.round(row.getBoundingClientRect().top - viewTop) : null, below: Math.round(e.scrollHeight - e.scrollTop - e.clientHeight), top: Math.round(e.scrollTop), view: e.clientHeight, toReply: shown('[data-chat-top-of-reply]'), newest: shown('[data-chat-newest]') };
}, selector);

let b;
try {
  b = await chromium.launch({ executablePath: exe, headless: true });
  for (const [size, w, h, scale, phone] of [['1440', 1440, 900, 2, false], ['402', 402, 874, 3, true]]) {
    // a fresh copy of the snapshot each size: the send writes to it
    const snap = fs.mkdtempSync(path.join(os.tmpdir(), 't619-live-'));
    fs.cpSync(snap0, snap, { recursive: true });
    const machine = path.join(snap, 'machine.json'), m = JSON.parse(fs.readFileSync(machine, 'utf8'));
    fs.writeFileSync(machine, JSON.stringify({ ...m, projects: [path.join(snap, 'project')] }));
    const srv = spawn('node', [path.join(here, '../../core/board/server.mjs'), '--project', path.join(snap, 'project')], { env: { ...process.env, RINGMASTER_BOARD_PORT: '0', RINGMASTER_BOARD_DIST: path.resolve(distArg), RINGMASTER_NOTIFY: 'off', RINGMASTER_ASKER: 'off', RINGMASTER_USAGE_DIR: path.join(snap, 'usage'), RINGMASTER_STATE: path.join(snap, 'state', 'ringmaster'), RINGMASTER_STATE_ROOT: path.join(snap, 'state'), RINGMASTER_CONFIG: machine }, stdio: ['ignore', 'pipe', 'inherit'] });
    const base = await new Promise((res, rej) => { let said = ''; srv.stdout.on('data', d => { said += d; const port = /localhost:(\d+)/.exec(said)?.[1]; if (port) res(`http://localhost:${port}/`); }); srv.once('exit', () => rej(new Error('server exited: ' + said))); });
    const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: scale, colorScheme: 'dark', ...(phone ? { isMobile: true, hasTouch: true } : {}) });
    const p = await ctx.newPage();
    p.on('pageerror', e => errors.push(`${size}: ${e.message}`));
    try {
      await p.goto(base + '?mode=dark', { waitUntil: 'load' }); // the live snapshot keeps a request open, so the network never idles
      await p.waitForFunction(() => { const s = document.getElementById('rm-startup'); return !s || s.hidden || getComputedStyle(s).display === 'none' || getComputedStyle(s).opacity === '0'; }, null, { timeout: 20000 }).catch(() => {});
      await pause(1500);
      // Q711's card in Your work (the laptop folds the stack: Show all), pressed as a tap
      const all = p.getByRole('button', { name: /^Show all/ }).first();
      if (!phone && await all.count()) { await all.click(); await pause(900); }
      const card = p.locator('[data-stack-card="answer-Q711"]').first();
      await card.waitFor({ state: 'attached', timeout: 20000 });
      await card.evaluate(e => {
        e.scrollIntoView({ block: 'center' });
        const r = e.getBoundingClientRect(), at = { bubbles: true, cancelable: true, composed: true, isPrimary: true, pointerId: 1, pointerType: 'mouse', button: 0, buttons: 1, clientX: r.left + 24, clientY: r.top + 16 };
        e.dispatchEvent(new PointerEvent('pointerdown', at)); e.dispatchEvent(new PointerEvent('pointerup', { ...at, buttons: 0 })); e.dispatchEvent(new MouseEvent('click', at));
      });
      await pause(1500);
      const dialog = p.getByRole('dialog').last(), body = dialog.locator('[data-dialog-scroll]').first();
      await body.waitFor({ timeout: 10000 });
      const opened = await geometry(body, '[data-message="pm"]');
      check(`${size}: Q711 opens on its end`, opened.below <= 2, opened);
      // the same response, through the dialog's own box and Send
      const box = dialog.locator('textarea').first();
      if (phone) await box.tap(); else await box.click();
      await box.fill(live.sent.text);
      const send = dialog.getByRole('button', { name: 'Send' }).last();
      if (phone) await send.tap(); else await send.click();
      await pause(1500);
      const sent = await geometry(body, '[data-message="you"]');
      check(`${size}: sent, the response's row at the body's top`, sent.offset !== null && Math.abs(sent.offset) <= 2, sent);
      const asked = JSON.parse(fs.readFileSync(path.join(snap, 'project/private/questions.json'), 'utf8')).filter(q => q.followUp === 'Q711').at(-1);
      check(`${size}: the board kept the response (${asked?.id})`, asked?.text === live.sent.text);
      await p.screenshot({ path: `${out}/live-${size}-sent.png` });
      // the real answer lands: written where the asker writes it, pushed by the server's watch
      const file = path.join(snap, 'project/private/question-answers.json'), answers = JSON.parse(fs.readFileSync(file, 'utf8'));
      answers[asked.id] = live.answer;
      fs.writeFileSync(file, JSON.stringify(answers, null, 2));
      await dialog.locator(`[data-message="pm"]`).filter({ hasText: 'I need to correct my earlier answer' }).first().waitFor({ timeout: 15000 }).catch(() => {});
      await pause(1500);
      const landed = await geometry(body, '[data-message="you"]');
      check(`${size}: the real answer landed, the response still at the top (no chase)`, Math.abs(landed.offset) <= 2 && landed.top === sent.top, landed);
      check(`${size}: the answer runs on below, Newest shows`, landed.below > 24 && landed.newest, landed);
      await p.screenshot({ path: `${out}/live-${size}-reply.png` });
      const by = Math.min(Math.round(landed.view * 0.8), landed.below - 80);
      if (phone) await body.evaluate((e, by) => e.scrollBy(0, by), by); else { await body.hover(); await p.mouse.wheel(0, by); }
      await pause(900);
      const read = await geometry(body, '[data-message="pm"]');
      check(`${size}: read on into the answer: Top of reply beside Newest`, read.offset < 0 && read.toReply && read.newest, read);
      await p.screenshot({ path: `${out}/live-${size}-button.png` });
    } catch (e) { check(`${size}: ${e.message.split('\n')[0]}`, false); await p.screenshot({ path: `${out}/live-${size}-error.png` }).catch(() => {}); }
    await ctx.close(); srv.kill(); fs.rmSync(snap, { recursive: true, force: true });
  }
} finally { await b?.close(); }
for (const r of results) console.log(r);
for (const e of errors) console.log('PAGE ERROR ' + e);
process.exit(results.some(r => r.startsWith('FAIL')) || errors.length || !results.length ? 1 : 0);
