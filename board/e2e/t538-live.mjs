#!/usr/bin/env node
// T538 step 13: the live round trip's frames. The round trip ran on the laptop: this branch's board server on a snapshot
// copy of the project's live data with the asker on; its action API (the calls the chat pane's New, Send, Make a task,
// Summarize to doc, Park and Pick up make) started an idea with one real message, got its real answer, responded and got
// that answer, made a task (it landed in Queued), asked for a concept draft, parked the idea with a reason and picked it
// up again. The laptop allows no headless browser and the PC can't reach a laptop server, so the data was snapshotted at
// three stages. This script serves a snapshot with this branch's server (--read-only) and opens the idea's chat in the
// new shape:
//   live-<size>-<mode>-a.png   (a) active: the real messages and answers, the card's event, the concept draft, the composer and its tools
//   live-<size>-<mode>-b.png   (b) parked: the same thread read only, "Parked: <reason>" and Pick up in the composer's place
//   live-<size>-<mode>-c.png   (c) picked up: active again, the card back in Queued, the composer back
// at 1440 x 900 (2x) and 402 x 874 (3x, touch), light. PASS or FAIL each.
//   node e2e/t538-live.mjs <out> <dist> <snapshot> <a|b|c> <project name> <idea id> <card id>
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const [outArg, distArg, snapArg, phase, name, id, card] = process.argv.slice(2);
if (!outArg || !distArg || !snapArg || !['a', 'b', 'c'].includes(phase) || !name || !id || !card) { console.error('usage: t538-live.mjs <out> <dist> <snapshot> <a|b|c> <project name> <idea id> <card id>'); process.exit(2); }
const here = path.dirname(new URL(import.meta.url).pathname);
const out = path.resolve(outArg), snap = path.resolve(snapArg);
fs.mkdirSync(out, { recursive: true });
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 't538-live-'));
const pause = ms => new Promise(r => setTimeout(r, ms));
const results = [], errors = [];
const check = (n, ok) => results.push(`${ok ? 'PASS' : 'FAIL'} live ${phase} ${n}`);
const text = async l => ((await l.first().textContent({ timeout: 2000 }).catch(() => '')) ?? '').replace(/\s+/g, ' ').trim();

const srv = spawn('node', [path.join(here, '../../core/board/server.mjs'), '--read-only', '--project', path.join(snap, 'project')], { env: { ...process.env, RINGMASTER_BOARD_PORT: '0', RINGMASTER_BOARD_DIST: path.resolve(distArg), RINGMASTER_NOTIFY: 'off', RINGMASTER_ASKER: 'off', RINGMASTER_USAGE_DIR: path.join(tmp, 'usage'), RINGMASTER_STATE: path.join(snap, 'state', name), RINGMASTER_STATE_ROOT: path.join(snap, 'state'), RINGMASTER_CONFIG: path.join(snap, 'machine.json') }, stdio: ['ignore', 'pipe', 'inherit'] });
const base = await new Promise((res, rej) => { let said = ''; srv.stdout.on('data', d => { said += d; const port = /localhost:(\d+)/.exec(said)?.[1]; if (port) res(`http://localhost:${port}/`); }); srv.once('exit', () => rej(new Error('server exited: ' + said))); });

let b;
try {
  b = await chromium.launch({ executablePath: exe, headless: true });
  for (const [size, w, h, scale, phone] of [['1440', 1440, 900, 2, false], ['402', 402, 874, 3, true]]) {
    const at = `${size}-light`;
    const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: scale, colorScheme: 'light', reducedMotion: 'reduce', ...(phone ? { isMobile: true, hasTouch: true } : {}) });
    const p = await ctx.newPage();
    p.on('pageerror', e => errors.push(`${at}: ${e.message}`));
    // Idea view by its address (T590: the phone has a segmented switch, not the computer's Idea tab), then the idea's
    // row in Ideas (shape-capture's bView and bIdea)
    // T611: on live data the page never goes network-idle (it keeps requests going); 'load', then the startup page
    // (#rm-startup) gone, and the requests of the next 3 s counted by path, for the record
    const asked = [];
    p.on('request', r => asked.push(new URL(r.url()).pathname));
    await p.goto(base + '?tab=idea&mode=light', { waitUntil: 'load' });
    await p.locator('#rm-startup').waitFor({ state: 'detached', timeout: 15000 }).catch(() => {});
    asked.length = 0; await pause(3000);
    const byPath = {}; for (const a of asked) byPath[a] = (byPath[a] ?? 0) + 1;
    console.log(`requests ${at} ${phase}, 3 s after the page settled: ${JSON.stringify(byPath)}`);
    // phase b's idea is Parked: that section starts folded and draws no rows until it's opened (T590)
    if (phase === 'b') { const open = p.locator('[data-pane="ideas"] button[aria-label="Expand Parked"]'); if (await open.count()) { await open.first().click(); await pause(600); } }
    const row = p.locator(`[data-pane="ideas"] [data-id="${id}"] button`).first();
    await row.waitFor({ timeout: 20000 }).catch(() => {});
    if (!(await row.count())) { check(`${at}: ${id} in Features`, false); await p.screenshot({ path: `${out}/live-${at}-${phase}-missing.png` }); await ctx.close(); continue; }
    await row.scrollIntoViewIfNeeded();
    if (phone) await row.tap(); else await row.click();
    const pane = p.locator(`[data-pane="chat"][data-idea="${id}"]`);
    await pane.waitFor({ timeout: 10000 }).catch(() => {});
    await pause(1500);
    if (!phone) await p.mouse.move(4, h - 4);
    await p.screenshot({ path: `${out}/live-${at}-${phase}.png` });
    const kind = await pane.getAttribute('data-chat', { timeout: 2000 }).catch(() => null);
    const said = await text(pane);
    const events = await pane.locator('[data-message="event"]').allTextContents().catch(() => []);
    const you = await pane.locator('[data-message="you"]').count(), pm = await pane.locator('[data-message="pm"]').count();
    check(`${at}: the real messages and their answers (${you} sent, ${pm} answered)`, you >= 2 && pm >= 2);
    const composer = p.locator('[data-chat-composer]'), rest = p.locator('[data-chat-rest]');
    if (phase === 'b') {
      check(`${at}: parked, read only (${kind})`, kind === 'parked' && (await composer.count()) === 0);
      check(`${at}: its reason: ${await text(rest)}`, (await text(rest)).startsWith('Parked: ') && (await p.locator('[data-pick-up]').count()) === 1);
    } else {
      check(`${at}: active, the composer and its tools (${kind})`, kind === 'active' && (await composer.count()) === 1 && (await p.locator('[data-chat-tools] button').count()) === 3);
      check(`${at}: the card's event: ${events.find(e => e.includes(card)) ?? 'none'}`, events.some(e => e.includes(card) && e.includes('queued')));
      check(`${at}: the concept draft in the thread`, (await pane.locator('[data-message="concept"]').count()) >= 1 || said.includes('concept'));
      if (phase === 'c') check(`${at}: Picked up: ${events.find(e => e.includes('Picked up')) ?? 'none'}`, events.some(e => e.includes('Picked up')));
    }
    await ctx.close();
  }
} finally { await b?.close(); srv.kill(); fs.rmSync(tmp, { recursive: true, force: true }); }
for (const r of results) console.log(r);
for (const e of errors) console.log('PAGE ERROR ' + e);
process.exit(results.some(r => r.startsWith('FAIL')) || errors.length || !results.length ? 1 : 0);
