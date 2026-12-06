#!/usr/bin/env node
// T507 step 5: the live round trip's frames. The round trip itself ran on the laptop: this branch's board server on a
// snapshot copy of the live data with the asker on. Its own action API (the call Start a job and Send make) started one
// real Fable review on a real Brainstorm (cap $4), and a Respond while it ran. The laptop allows no headless browser, and
// the PC can't reach a laptop server, so the data was snapshotted twice: A while the review ran (the Respond sent), B once
// it posted back. This script serves a snapshot with this branch's server (--read-only) and the real clock:
//   live-<size>-<mode>-running.png   (A) the thread: "Fable review running · cap $4", the Respond after it, its answer
//   live-<size>-<mode>-posted.png    (B) the review posted back with its cost line
//   live-<size>-<mode>-order.png     (B) the Respond and its PM answer, the review below them (order checked: you, pm, review)
//   live-<size>-<mode>-after.png     (B) the thread's end
// (Review r1: A's thread end showed the same rows as its running frame, so A takes one frame.)
// at 1440 x 900 (2x) dark and 390 x 844 (3x, touch) light. PASS or FAIL each.
//   node e2e/t507-live.mjs <out> <dist> <snapshot> <A|B> <brainstorm id> <words of the Respond>
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const [outArg, distArg, snapArg, phase, id, words] = process.argv.slice(2);
if (!outArg || !distArg || !snapArg || !['A', 'B'].includes(phase) || !id || !words) { console.error('usage: t507-live.mjs <out> <dist> <snapshot> <A|B> <brainstorm id> <words of the Respond>'); process.exit(2); }
const here = path.dirname(new URL(import.meta.url).pathname);
const out = path.resolve(outArg), snap = path.resolve(snapArg);
fs.mkdirSync(out, { recursive: true });
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 't507-live-'));
const pause = ms => new Promise(r => setTimeout(r, ms));
const results = [], errors = [];
const check = (n, ok) => results.push(`${ok ? 'PASS' : 'FAIL'} live ${phase} ${n}`);
const text = async l => ((await l.first().textContent({ timeout: 2000 }).catch(() => '')) ?? '').replace(/\s+/g, ' ').trim();

const srv = spawn('node', [path.join(here, '../../core/board/server.mjs'), '--read-only', '--project', path.join(snap, 'project')], { env: { ...process.env, RINGMASTER_BOARD_PORT: '0', RINGMASTER_BOARD_DIST: path.resolve(distArg), RINGMASTER_NOTIFY: 'off', RINGMASTER_ASKER: 'off', RINGMASTER_USAGE_DIR: path.join(tmp, 'usage'), RINGMASTER_STATE: path.join(snap, 'state', 'ringmaster'), RINGMASTER_STATE_ROOT: path.join(snap, 'state'), RINGMASTER_CONFIG: path.join(snap, 'machine.json') }, stdio: ['ignore', 'pipe', 'inherit'] });
const base = await new Promise((res, rej) => { let said = ''; srv.stdout.on('data', d => { said += d; const port = /localhost:(\d+)/.exec(said)?.[1]; if (port) res(`http://localhost:${port}/`); }); srv.once('exit', () => rej(new Error('server exited: ' + said))); });

let b;
try {
  b = await chromium.launch({ executablePath: exe, headless: true });
  for (const [size, w, h, scale, phone, mode] of [['1440', 1440, 900, 2, false, 'dark'], ['390', 390, 844, 3, true, 'light']]) {
    const at = `${size}-${mode}`;
    const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: scale, colorScheme: mode, reducedMotion: 'reduce', ...(phone ? { isMobile: true, hasTouch: true } : {}) });
    const p = await ctx.newPage();
    p.on('pageerror', e => errors.push(`${at}: ${e.message}`));
    const shot = name => p.screenshot({ path: `${out}/live-${at}-${name}.png` });
    const press = async l => { if (phone) await l.first().tap(); else { await l.first().hover(); await l.first().click(); } await pause(500); };
    const rest = async () => { if (!phone) { await p.mouse.move(4, h - 4); await pause(300); } };
    await p.goto(base + `?mode=${mode}`, { waitUntil: 'networkidle' }); await pause(2000);
    if (!phone) { const expand = p.locator('[aria-label^="Open Ideas"]'); if (await expand.count()) { await expand.click(); await pause(900); } }
    const row = p.locator(`section[data-brainstorms] [data-id="${id}"]`).first();
    await row.waitFor({ timeout: 20000 }).catch(() => {});
    if (!(await row.count())) { check(`${at}: ${id} in Brainstorms`, false); await ctx.close(); continue; }
    await row.scrollIntoViewIfNeeded();
    await press(row); await pause(1200);
    const dialog = p.getByRole('dialog').first();
    const scroll = dialog.locator('[data-dialog-scroll]').first();
    const toEnd = async () => { await scroll.evaluate(e => { e.scrollTop = e.scrollHeight; }).catch(() => {}); await pause(300); await rest(); };
    const toRow = async el => { await el.first().evaluate(e => { const box = e.closest('[data-dialog-scroll]'); if (box) box.scrollTop += e.getBoundingClientRect().top - box.getBoundingClientRect().top - 24; }).catch(() => {}); await pause(300); await rest(); };
    const review = dialog.locator('[data-message="review"]').first();
    const label = await text(review.locator('span.font-medium'));
    const order = await dialog.locator('[data-message]').evaluateAll(es => es.map(e => e.getAttribute('data-message')));
    const said = (await text(dialog)).includes(words);
    if (phase === 'A') {
      await toRow(review);
      await shot('running');
      check(`${at}: the running row: ${label}`, (await review.getAttribute('data-review').catch(() => null)) === 'running' && label === 'Fable review running · cap $4');
      check(`${at}: the Respond in the thread while it runs`, said);
      check(`${at}: the review row before the Respond (${order.join(', ')})`, order.indexOf('review') >= 0 && order.indexOf('review') < order.lastIndexOf('you'));
    } else {
      await toRow(review);
      await shot('posted');
      const state = await review.getAttribute('data-review').catch(() => null);
      check(`${at}: posted back with its cost (${state}): ${label}`, (state === 'back' || state === 'stopped') && /^Fable review · \$\d+\.\d\d of \$4\.00/.test(label));
      // the Respond sent while the review ran, its answer, then the review that came back after both
      const you = dialog.locator('[data-message="you"]').filter({ hasText: words });
      await toRow(you);
      await shot('order');
      const n = await you.first().getAttribute('data-message-id').catch(() => null);
      const ids = await dialog.locator('[data-message]').evaluateAll(es => es.map(e => [e.getAttribute('data-message'), e.getAttribute('data-message-id')]));
      const i = ids.findIndex(([, k]) => k === n);
      check(`${at}: the Respond, its answer, then the review (${ids.slice(Math.max(i, 0), i + 3).map(([m]) => m).join(', ')})`, i >= 0 && ids[i + 1]?.[0] === 'pm' && ids[i + 1]?.[1] === `${n}-answer` && ids[i + 2]?.[0] === 'review');
      await toEnd();
      await shot('after');
      check(`${at}: the Respond kept in the thread`, said);
    }
    await ctx.close();
  }
} finally { await b?.close(); srv.kill(); fs.rmSync(tmp, { recursive: true, force: true }); }
for (const r of results) console.log(r);
for (const e of errors) console.log('PAGE ERROR ' + e);
process.exit(results.some(r => r.startsWith('FAIL')) || errors.length ? 1 : 0);
