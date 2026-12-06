#!/usr/bin/env node
// T503: one thread that follows the card. On the fixture server (fixture-server.mjs, FIXTURE_DIST: the build to show)
// with its sample state plus fixture/card-chats.json's briefs as cardChats (the threads and their history come from GET
// /api/card-chat), one card in each of the four windows, at 1440 and 390, dark and light, before (main's build) and after:
//   node e2e/t503-capture.mjs <out> <dist> <before|after>
//   <frame>-<size>-<theme>-start-<phase>.png   the chat's start in view: the filed words, the first history lines
//   <frame>-<size>-<theme>-end-<phase>.png     the chat's end: the newest messages, a PM reply, the input
// frames: idea (T4's idea sheet), queued (T6: a decide answered, a PM reply, a question waiting on the host), member
// (eng1's sheet, B3 · B4: started, its question and the PM's answer, an open decide, the helper exchange, a PM reply),
// done (F14's line on Releases, T41: done, sent back, done, the look, merged). On the phone each sheet's chat is opened
// by its tap. After only, PASS or FAIL each check; non-zero on a FAIL or page error.
//   node e2e/t503-capture.mjs <out> <dist> live <snapshot>
// live (review r1): this branch's own board server (core/board/server.mjs --read-only) on a snapshot of the live data
// (<snapshot>/project, its .ringmaster/config.json and data; <snapshot>/state, the harness's state minus its logs;
// <snapshot>/machine.json), the real clock: a Queued card's window (T500) and a merged card's Releases line, each with a
// PM reply on its thread: <frame>-<size>-<theme>-<start|end>-live.png. The merged card is picked at run time (T506 r2:
// a fixed In progress card went stale when it merged): of the snapshot's card chats with a PM line, the first whose
// task ID a Releases line names.
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const [outArg, distArg, phaseArg, snapArg] = process.argv.slice(2);
if (!outArg || !distArg || !['before', 'after', 'live'].includes(phaseArg) || (phaseArg === 'live' && !snapArg)) { console.error('usage: t503-capture.mjs <out> <dist> <before|after> | <out> <dist> live <snapshot>'); process.exit(2); }
const out = path.resolve(outArg), live = phaseArg === 'live', after = phaseArg !== 'before';
fs.mkdirSync(out, { recursive: true });
const here = path.dirname(new URL(import.meta.url).pathname);
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
const pause = ms => new Promise(r => setTimeout(r, ms));
let fails = 0;
const must = (ok, l, extra) => { if (!ok && after) fails++; console.log((ok ? 'PASS ' : after ? 'FAIL ' : 'NOTE (before) ') + l + (ok || extra === undefined ? '' : ' ' + JSON.stringify(extra))); };

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 't503-'));
const load = f => JSON.parse(fs.readFileSync(path.join(here, 'fixture', f), 'utf8'));
const s = load('state.json');
s.cardChats = load('card-chats.json').briefs;
fs.writeFileSync(path.join(tmp, 'state.json'), JSON.stringify(s));

const serve = () => {
  const snap = live && path.resolve(snapArg);
  const srv = live
    ? spawn('node', [path.join(here, '../../core/board/server.mjs'), '--read-only', '--project', path.join(snap, 'project')], { env: { ...process.env, RINGMASTER_BOARD_PORT: '0', RINGMASTER_BOARD_DIST: path.resolve(distArg), RINGMASTER_NOTIFY: 'off', RINGMASTER_USAGE_DIR: path.join(tmp, 'usage'), RINGMASTER_STATE: path.join(snap, 'state', 'ringmaster'), RINGMASTER_STATE_ROOT: path.join(snap, 'state'), RINGMASTER_CONFIG: path.join(snap, 'machine.json') }, stdio: ['ignore', 'pipe', 'inherit'] })
    : spawn('node', [path.join(here, 'fixture-server.mjs')], { env: { ...process.env, FIXTURE_DIST: path.resolve(distArg), FIXTURE_STATE: path.join(tmp, 'state.json'), FIXTURE_PULSE_MS: '0', FIXTURE_NOW: NOW }, stdio: ['ignore', 'pipe', 'inherit'] });
  return new Promise((res, rej) => { let said = ''; srv.stdout.on('data', d => { said += d; const port = /localhost:(\d+)/.exec(said)?.[1]; if (port) res({ srv, base: `http://localhost:${port}/` }); }); srv.once('exit', () => rej(new Error('server exited: ' + said))); });
};

const SIZES = { 1440: { w: 1440, h: 900, scale: 2 }, 390: { w: 390, h: 844, scale: 3, phone: true } };
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const errors = [];
// one clock for the server's shifted times and the page, so before and after read the same times
const NOW = '2026-01-15T15:30:00.000Z';

// each frame: [name, card to tap (data-id), the tab, its card id on the thread, what its thread must show]
const FRAMES = [
  ['idea', 'T4', 'work', 'T4', { events: [], pm: 0 }],
  ['queued', 'T6', 'work', 'T6', { events: ['decide'], pm: 1 }],
  ['member', 'B3', 'work', 'B3', { events: ['taken', 'started', 'question', 'answer', 'asked'], pm: 1 }],
  ['done', 'F14', 'done', 'T41', { events: ['taken', 'started', 'done', 'back', 'done', 'look', 'merged'], pm: 0 }],
];
// live: T500 has only its filed words so far (no events); the merged card's history grows, so any (null); each has a PM
// reply from `ringmaster say`. The done frame's card (null) is picked at run time from `merged`.
const LIVE = [
  ['queued', 'T500', 'work', 'T500', { events: [], pm: 1 }],
  ['done', null, 'done', null, { events: null, pm: 1 }],
];
// the snapshot's cards with a PM reply on their chat, newest file first: the done frame's candidates
const merged = live ? (() => {
  const dir = path.join(path.resolve(snapArg), 'project', 'private', 'card-chats');
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => f.endsWith('.jsonl')) : [];
  return files.map(f => ({ id: f.slice(0, -6), at: fs.statSync(path.join(dir, f)).mtimeMs }))
    .filter(({ id }) => fs.readFileSync(path.join(dir, id + '.jsonl'), 'utf8').split('\n').some(l => { try { return JSON.parse(l).from === 'pm'; } catch { return false; } }))
    .sort((a, b) => b.at - a.at).map(c => c.id);
})() : [];

const b = await chromium.launch({ executablePath: exe, headless: true });
try {
  for (const theme of ['dark', 'light']) for (const size of [1440, 390]) for (let [frame, id, tab, card0, want] of live ? LIVE : FRAMES) {
    const { w, h, scale, phone } = SIZES[size], name = `${frame}-${size}-${theme}`;
    const { srv, base } = await serve();
    const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: scale, ...(phone ? { isMobile: true, hasTouch: true, userAgent: IPHONE } : {}), colorScheme: theme, reducedMotion: 'reduce' });
    const p = await ctx.newPage();
    if (!live) await p.clock.setFixedTime(new Date(NOW));
    p.on('pageerror', e => errors.push(`${name}: ${e.message}`));
    const press = l => (phone ? l.tap() : l.click());
    try {
      await p.goto(`${base}?mode=${theme}${tab === 'done' ? '&tab=done' : ''}`, { waitUntil: 'networkidle' });
      await p.locator('#rm-startup').waitFor({ state: 'detached', timeout: 20000 }).catch(() => {});
      await p.evaluate(() => document.fonts.ready); await pause(800);
      if (!phone) await p.mouse.move(w - 4, h - 4);
      // the card: on Releases its line; on the board its card, the phone's column paged to it first
      let card;
      if (tab === 'done' && live) {
        // the first candidate a line names by its task ID: Upcoming's lines (merged, not released yet), else the earlier releases'
        let labels = [];
        const named = c => labels.findIndex(l => new RegExp(`\\b${c}\\b`).test(l));
        for (const view of [null, /^Earlier releases/]) {
          if (view) { const t = p.getByRole('radio', { name: view }).or(p.getByRole('button', { name: view })).first(); if (!(await t.count())) break; await press(t); await pause(900); }
          labels = await p.locator('[role="button"][aria-label]').evaluateAll(es => es.map(e => e.getAttribute('aria-label') ?? ''));
          if (merged.some(c => named(c) >= 0)) break;
        }
        id = card0 = merged.find(c => named(c) >= 0) ?? null;
        must(!!id, `${name}: a merged card with a PM reply has a Releases line`, merged);
        card = id ? p.locator('[role="button"][aria-label]').nth(named(id)) : p.locator('#none');
        if (id) console.log(`${name}: the merged card is ${id}`);
      } else if (tab === 'done') card = p.locator('[aria-label^="Settings sections collapse"]').first();
      else {
        card = p.locator(`[data-id="${id}"][data-open-on-tap], [data-id="${id}"][role="button"]`).first();
        // ideas sit in Later, folded to its count: open it; the phone pages its columns to the card first
        if (phone) for (const pill of ['Queued', 'In progress', 'Later']) {
          if (await card.isVisible().catch(() => false)) break;
          const t = p.getByRole('button', { name: new RegExp('^' + pill) }).first();
          if (await t.count()) { await t.tap().catch(() => {}); await pause(900); }
        }
        // on a computer, Ideas is a rail closed to start with: open it
        const rail = p.getByRole('button', { name: /^Open Ideas/ }).first();
        if (!phone && !(await card.count()) && await rail.count()) { await rail.click(); await pause(900); }
        const later = p.getByRole('button', { name: 'Expand ' + 'Later' }).first();
        if (!(await card.count()) && await later.count()) { await later.scrollIntoViewIfNeeded(); await press(later); await pause(900); }
      }
      if (!(await card.count())) { must(false, `${name}: card ${id} is there`); continue; }
      await card.evaluate(e => e.scrollIntoView({ block: 'center' })).catch(() => {});
      await pause(300);
      // by its head: the card's middle can hold a stage strip that opens its own popover
      await (phone ? card.tap({ position: { x: 24, y: 16 } }) : card.click({ position: { x: 24, y: 16 } })); await pause(1200);
      const dialog = p.getByRole('dialog').last();
      // the phone: the chat opens on a tap under the details (main's sheets have it too)
      if (phone) {
        const open = dialog.locator('[data-card-chat-open]');
        if (await open.count()) { await press(open); await pause(900); }
      }
      const list = dialog.locator('[data-card-chat-list]');
      if (after) {
        const first = list.locator('[data-message]').first();
        must(await first.getAttribute('data-message-id').catch(() => null) === `filed-${card0}`, `${name}: the thread's first message is the card's filed words`);
        const kinds = await list.locator('[data-event]').evaluateAll(es => es.map(e => e.getAttribute('data-event')));
        must(want.events ? JSON.stringify(kinds) === JSON.stringify(want.events) : kinds.length > 0, `${name}: its history as event lines`, kinds);
        must(await list.locator('[data-event] [data-message]').count() === 0, `${name}: event lines aren't bubbles`);
        // the card's own chat's PM lines: a + conversation's answers (T506, talk-*) are counted by t506-capture
        const labels = await list.locator("[data-message='pm']:not([data-message-id^='talk-']) .font-medium").evaluateAll(es => es.map(e => e.textContent));
        must(labels.filter(l => l === 'PM').length === want.pm || (live && labels.includes('PM')), `${name}: ${want.pm} PM repl${want.pm === 1 ? 'y' : 'ies'}, labelled PM`, labels);
      }
      const scroller = dialog.locator('[data-dialog-scroll]').first();
      // the chat's start: its first message whole, just under the top of the sheet's scrolling body (by their boxes, not
      // offsetTop, which counts from the sheet and left the filed bubble's top under its header)
      await dialog.locator('[data-card-chat-list]').first().evaluate(e => {
        const box = e.closest('[data-dialog-scroll]'), first = e.querySelector('[data-message], [data-event]') ?? e;
        if (box) box.scrollTop += first.getBoundingClientRect().top - box.getBoundingClientRect().top - 16;
      }).catch(() => {});
      await pause(400);
      if (after) {
        const whole = await list.locator('[data-message]').first().evaluate(m => { const box = m.closest('[data-dialog-scroll]').getBoundingClientRect(), r = m.getBoundingClientRect(); return r.top >= box.top && r.top < box.bottom; }).catch(() => false);
        must(whole, `${name}: the start shot shows the filed bubble's top`);
      }
      await p.screenshot({ path: `${out}/${name}-start-${phaseArg}.png` });
      await scroller.evaluate(e => { e.scrollTop = e.scrollHeight; }).catch(() => {});
      await pause(400);
      await p.screenshot({ path: `${out}/${name}-end-${phaseArg}.png` });
    } finally { await ctx.close(); srv.kill(); }
  }
  must(errors.length === 0, 'no page errors', errors);
} finally { await b.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
console.log(`t503-capture ${phaseArg}: ${fails ? fails + ' FAIL' : 'all PASS'}`);
process.exit(fails ? 1 : 0);
