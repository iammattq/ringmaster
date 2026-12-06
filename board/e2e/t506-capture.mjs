#!/usr/bin/env node
// T506: a card keeps the + conversation it was made from. On the fixture server (fixture-server.mjs, FIXTURE_DIST: the
// build to show) with its sample state plus fixture/card-chats.json (T4 made from a 4-message conversation, B3 with
// none), at 1440 and 390, dark and light, before (main's build) and after:
//   node e2e/t506-capture.mjs <out> <dist> <before|after>
//   <frame>-<size>-<theme>-start-<phase>.png   the chat's start: the filed words, then the conversation (folded)
//   <frame>-<size>-<theme>-label-<phase>.png   "From the conversation Q…" at the view's top (a frame with a conversation)
//   <frame>-<size>-<theme>-divider-<phase>.png "This card" mid-view (a frame with something after its conversation)
//   <frame>-<size>-<theme>-open-<phase>.png    after Show the whole conversation (a frame with a fold only)
// frames: idea (T4's idea sheet: talk folded after two, then opened), member (eng1's sheet on B3: no talk, no fold).
// After only, PASS or FAIL each check; non-zero on a FAIL or page error.
//   node e2e/t506-capture.mjs <out> <dist> live <snapshot>
// live: this branch's own board server (core/board/server.mjs --read-only) on a snapshot of the live data
// (<snapshot>/project, its .ringmaster/config.json and data; <snapshot>/state; <snapshot>/machine.json), the real clock:
// T378 in Ideas (its own `question`, Q538) and T406 on Releases (taken and merged, found by questions.json's reverse
// link to Q596): <frame>-<size>-<theme>-<start|label|divider|open>-live.png
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const [outArg, distArg, phaseArg, snapArg] = process.argv.slice(2);
if (!outArg || !distArg || !['before', 'after', 'live'].includes(phaseArg) || (phaseArg === 'live' && !snapArg)) { console.error('usage: t506-capture.mjs <out> <dist> <before|after> | <out> <dist> live <snapshot>'); process.exit(2); }
const out = path.resolve(outArg), live = phaseArg === 'live', after = phaseArg !== 'before';
fs.mkdirSync(out, { recursive: true });
const here = path.dirname(new URL(import.meta.url).pathname);
// the fixture and its server: this tree's, or another's (T506_E2E: main's e2e folder, so the before shots are main's own
// board on main's own fixture, review r1)
const e2e = process.env.T506_E2E ? path.resolve(process.env.T506_E2E) : here;
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
const pause = ms => new Promise(r => setTimeout(r, ms));
let fails = 0;
const must = (ok, l, extra) => { if (!ok && after) fails++; console.log((ok ? 'PASS ' : after ? 'FAIL ' : 'NOTE (before) ') + l + (ok || extra === undefined ? '' : ' ' + JSON.stringify(extra))); };

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 't506-'));
const load = f => JSON.parse(fs.readFileSync(path.join(e2e, 'fixture', f), 'utf8'));
const s = load('state.json');
s.cardChats = load('card-chats.json').briefs;
fs.writeFileSync(path.join(tmp, 'state.json'), JSON.stringify(s));
const NOW = '2026-01-15T15:30:00.000Z';

const serve = () => {
  const snap = live && path.resolve(snapArg);
  const srv = live
    ? spawn('node', [path.join(here, '../../core/board/server.mjs'), '--read-only', '--project', path.join(snap, 'project')], { env: { ...process.env, RINGMASTER_BOARD_PORT: '0', RINGMASTER_BOARD_DIST: path.resolve(distArg), RINGMASTER_NOTIFY: 'off', RINGMASTER_USAGE_DIR: path.join(tmp, 'usage'), RINGMASTER_STATE: path.join(snap, 'state', 'ringmaster'), RINGMASTER_STATE_ROOT: path.join(snap, 'state'), RINGMASTER_CONFIG: path.join(snap, 'machine.json') }, stdio: ['ignore', 'pipe', 'inherit'] })
    : spawn('node', [path.join(e2e, 'fixture-server.mjs')], { env: { ...process.env, FIXTURE_DIST: path.resolve(distArg), FIXTURE_STATE: path.join(tmp, 'state.json'), FIXTURE_PULSE_MS: '0', FIXTURE_NOW: NOW }, stdio: ['ignore', 'pipe', 'inherit'] });
  return new Promise((res, rej) => { let said = ''; srv.stdout.on('data', d => { said += d; const port = /localhost:(\d+)/.exec(said)?.[1]; if (port) res({ srv, base: `http://localhost:${port}/` }); }); srv.once('exit', () => rej(new Error('server exited: ' + said))); });
};

const SIZES = { 1440: { w: 1440, h: 900, scale: 2 }, 390: { w: 390, h: 844, scale: 3, phone: true } };
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const errors = [];

// each frame: [name, how to find its card (a data-id, or a Releases line's words), the tab, what its thread must show:
// talk lines before the fold, whether it folds]
const FRAMES = [
  ['idea', { id: 'T4' }, 'work', { talk: 2, fold: true, all: 4 }],
  ['member', { id: 'B3' }, 'work', { talk: 0, fold: false }],
];
const LIVE = [
  ['idea', { id: 'T378' }, 'work', { talk: 2, fold: true }],
  ['done', { words: '(T406' }, 'done', { talk: 2, fold: true }],
];

const b = await chromium.launch({ executablePath: exe, headless: true });
try {
  for (const theme of ['dark', 'light']) for (const size of [1440, 390]) for (const [frame, find, tab, want] of live ? LIVE : FRAMES) {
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
      let card;
      if (find.words) {
        // a Releases line: Upcoming first, else the earlier releases
        if (tab === 'done') { const t = p.getByRole('tab', { name: /^Completed|^Releases/ }).first(); if (await t.count()) { await press(t); await pause(900); } }
        card = p.locator(`[role="button"][aria-label*="${find.words}"]`).first();
        if (!(await card.count())) { const all = p.getByRole('radio', { name: /^Earlier releases/ }).or(p.getByRole('button', { name: /^Earlier releases/ })).first(); if (await all.count()) { await press(all); await pause(900); } }
      } else {
        card = p.locator(`[data-id="${find.id}"][data-open-on-tap], [data-id="${find.id}"][role="button"]`).first();
        if (phone) for (const pill of ['Queued', 'In progress', 'Later']) {
          if (await card.isVisible().catch(() => false)) break;
          const t = p.getByRole('button', { name: new RegExp('^' + pill) }).first();
          if (await t.count()) { await t.tap().catch(() => {}); await pause(900); }
        }
        const rail = p.getByRole('button', { name: /^Open Ideas/ }).first();
        if (!phone && !(await card.count()) && await rail.count()) { await rail.click(); await pause(900); }
        const later = p.getByRole('button', { name: 'Expand Later' }).first();
        if (!(await card.count()) && await later.count()) { await later.scrollIntoViewIfNeeded(); await press(later); await pause(900); }
      }
      if (!(await card.count())) { must(false, `${name}: card ${find.id ?? find.words} is there`); if (live) fails++; continue; }
      await card.evaluate(e => e.scrollIntoView({ block: 'center' })).catch(() => {});
      await pause(300);
      await (phone ? card.tap({ position: { x: 24, y: 16 } }) : card.click({ position: { x: 24, y: 16 } })); await pause(1200);
      const dialog = p.getByRole('dialog').last();
      if (phone) { const open = dialog.locator('[data-card-chat-open]'); if (await open.count()) { await press(open); await pause(900); } }
      const list = dialog.locator('[data-card-chat-list]');
      const ids = () => list.locator('[role="listitem"]').evaluateAll(es => es.map(li => li.querySelector('[data-talk-fold]') ? 'fold' : li.getAttribute('data-talk-mark') ? `mark:${li.getAttribute('data-talk-mark')}` : li.querySelector('[data-message]')?.getAttribute('data-message-id') ?? `event:${li.querySelector('[data-event]')?.getAttribute('data-event')}`));
      const seen = await ids();
      const talk = seen.filter(x => String(x).startsWith('talk-')).length, folded = seen.includes('fold');
      if (after) {
        must(String(seen[0]).startsWith('filed-'), `${name}: the filed words first`, seen.slice(0, 3));
        must(talk === want.talk, `${name}: ${want.talk} talk lines shown`, seen.slice(0, 7));
        // marked off (round 2): a label over the talk naming its question, a divider before the card's own chat
        if (talk) {
          must(seen[1] === 'mark:head' && seen.slice(2, 2 + talk).every(x => String(x).startsWith('talk-')), `${name}: the label, then the conversation, right after the filed words`, seen.slice(0, 7));
          must(/^From the conversation Q\d+$/.test((await list.locator("[data-talk-mark='head']").textContent()) ?? ''), `${name}: the label names the conversation's question`);
          // the divider where the card's own chat or history starts; none when nothing follows the talk (an idea like T378)
          const rest = seen.slice(Math.max(...seen.map((x, i) => String(x).startsWith('talk-') || x === 'fold' ? i : -1)) + 1);
          must(rest.length ? rest[0] === 'mark:end' && rest.length > 1 : !seen.includes('mark:end'), `${name}: ${rest.length ? 'a divider where the card\'s own chat starts' : 'no divider, nothing after the talk'}`, rest.slice(0, 3));
        } else must(!seen.some(x => String(x).startsWith('mark:')), `${name}: no marks without a conversation`, seen.slice(0, 4));
        must(folded === want.fold, `${name}: ${want.fold ? 'folded' : 'no fold'}`, seen.slice(0, 7));
        must(await list.locator('[data-event="talk"]').count() === 0, `${name}: talk lines are bubbles, not event lines`);
      }
      const scroller = dialog.locator('[data-dialog-scroll]').first();
      const toStart = () => list.first().evaluate(e => {
        const box = e.closest('[data-dialog-scroll]'), first = e.querySelector('[data-message], [data-event]') ?? e;
        if (box) box.scrollTop += first.getBoundingClientRect().top - box.getBoundingClientRect().top - 16;
      }).catch(() => {});
      // the part of the scroller nothing covers: the dialog's action bar can sit over its foot (round 2: T378's answer under it)
      const view = () => list.first().evaluate(e => {
        const box = e.closest('[data-dialog-scroll]'), r = box.getBoundingClientRect(), dlg = e.closest('[role="dialog"]') ?? document;
        const bars = [...dlg.querySelectorAll('[data-dialog-actions]')].map(a => a.getBoundingClientRect()).filter(a => a.height && a.top > r.top && a.top < r.bottom);
        return { top: r.top + 16, bottom: Math.min(r.bottom, ...bars.map(a => a.top)) - 16 };
      });
      // brings an item's box [top, bottom] into view: by its bottom (`foot`), else by its top
      const scrollBy = dy => list.first().evaluate((e, d) => { e.closest('[data-dialog-scroll]').scrollTop += d; }, dy);
      const box = sel => list.locator(sel).first().evaluate(e => { const r = (e.closest('[role="listitem"]') ?? e).getBoundingClientRect(); return { top: r.top, bottom: r.bottom }; });
      await toStart(); await pause(400);
      // the start shot: the filed words' top, and the fold kept in view (round 2: the live frames showed neither)
      if (folded) {
        const v = await view(), f = await box('[data-talk-fold]');
        if (f.bottom > v.bottom) { await scrollBy(f.bottom - v.bottom); await pause(300); }
        const f2 = await box('[data-talk-fold]'), v2 = await view();
        if (after) must(f2.top >= v2.top - 16 && f2.bottom <= v2.bottom + 16, `${name}: the start shot shows the fold`);
      }
      await p.screenshot({ path: `${out}/${name}-start-${phaseArg}.png` });
      // the marks (r2): the label at the view's top (-label-), and the divider, when there is one, mid-view (-divider-);
      // T378 has nothing after its talk, so no divider there by design
      for (const [mark, shot] of [['head', 'label'], ['end', 'divider']]) {
        const m = list.locator(`[data-talk-mark='${mark}']`);
        if (!(await m.count())) continue;
        const v = await view(), r = await box(`[data-talk-mark='${mark}']`);
        await scrollBy(mark === 'head' ? r.top - v.top : (r.top + r.bottom) / 2 - (v.top + v.bottom) / 2); await pause(300);
        if (after) { const v2 = await view(), r2 = await box(`[data-talk-mark='${mark}']`); must(r2.top >= v2.top - 16 && r2.bottom <= v2.bottom + 16, `${name}: the ${shot} shot shows the ${shot}`); }
        await p.screenshot({ path: `${out}/${name}-${shot}-${phaseArg}.png` });
      }
      if (folded) {
        const fold = list.locator('[data-talk-fold]').first();
        must((await fold.textContent())?.startsWith('Show the whole conversation'), `${name}: the fold says Show the whole conversation`);
        await press(fold); await pause(600);
        const now = await ids();
        if (after) {
          must(!now.includes('fold'), `${name}: the fold opens`);
          if (want.all) must(now.filter(x => String(x).startsWith('talk-')).length === want.all, `${name}: all ${want.all} lines after Show`, now.slice(0, 8));
        }
        // the open shot: the newly shown lines; the last one's foot at the view's foot when they all fit, else the first's top
        const shown = await list.locator(`[data-message-id^='talk-']`).evaluateAll(es => es.map(e => e.getAttribute('data-message-id')));
        const first = `[data-message-id='talk-${want.talk}']`, last = `[data-message-id='${shown[shown.length - 1]}']`;
        const v = await view(), a = await box(first), z = await box(last);
        await scrollBy(z.bottom - a.top <= v.bottom - v.top ? z.bottom - v.bottom : a.top - v.top); await pause(400);
        // the chat's heading (Chat about T4) half under the sheet's header (r2: 1440's open shot): bring it whole below
        // the header when the lines still fit under it, else scroll it whole out of view
        const head = () => dialog.locator('[data-card-chat] h3').first().evaluate(e => { const r = e.getBoundingClientRect(), b = e.closest('[data-dialog-scroll]').getBoundingClientRect(); return { top: r.top, bottom: r.bottom, edge: b.top }; }).catch(() => null);
        const hd = await head();
        if (hd && hd.top < hd.edge && hd.bottom > hd.edge) {
          const up = hd.top - hd.edge - 8, z1 = await box(last), v1 = await view();
          await scrollBy(z1.bottom - up <= v1.bottom + 16 ? up : hd.bottom - hd.edge); await pause(300);
        }
        if (after) {
          const h2 = await head();
          must(!h2 || !(h2.top < h2.edge && h2.bottom > h2.edge), `${name}: the open shot doesn't cut the chat's heading`);
          const v2 = await view(), a2 = await box(first), z2 = await box(last);
          must(a2.top >= v2.top - 16 && a2.top < v2.bottom, `${name}: the open shot shows the first newly shown line`);
          if (z.bottom - a.top <= v.bottom - v.top) must(z2.bottom <= v2.bottom + 16, `${name}: the open shot shows the last talk line`);
        }
        await p.screenshot({ path: `${out}/${name}-open-${phaseArg}.png` });
      }
      void scroller;
    } finally { await ctx.close(); srv.kill(); }
  }
  must(errors.length === 0, 'no page errors', errors);
} finally { await b.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
console.log(`t506-capture ${phaseArg}: ${fails ? fails + ' FAIL' : 'all PASS'}`);
process.exit(fails ? 1 : 0);
