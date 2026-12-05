#!/usr/bin/env node
// T453: the card chat on every card's sheet. On the fixture server (fixture-server.mjs, FIXTURE_DIST: the build to show)
// with its sample state plus fixture/card-chats.json's briefs as cardChats (the threads come from GET /api/card-chat),
// the frames at 1440 and 390, dark and light:
//   node e2e/t453-capture.mjs <out> <dist> [before|after]
//   idea-<size>-<theme>-<phase>.png      T4's idea sheet: its chat, the host's scope draft ("Changes the brief", Add to card)
//   queued-<size>-<theme>-<phase>.png    T6's queued sheet: a question waiting on the host
//   member-<size>-<theme>-<phase>.png    eng1's sheet (B3 · B4): the switch, a sent note, Stop
//   done-<size>-<theme>-<phase>.png      T41's done line (F14) on Releases: the card's record
//   stream-<size>-<theme>-after.png      T6 with the host's reply caught mid-stream (a card-chat-delta pushed)
//   wake-<size>-<theme>-after.png        eng3's sheet (B6, idle at its prompt after its question): Send note and Wake · $0.38, a held note
//   wakeask-<size>-<theme>-after.png     …Wake pressed: it asks first, with the price
//   stop-<size>-<theme>-after.png        eng1's sheet, Stop pressed: the empty box
//   review-<size>-<theme>-after.png      eng7's sheet (B8, done and in the PM's review): the draft goes to the PM, no Wake
// On the phone each sheet is shot with its chat opened by a tap (the before shows the sheet as it is). The before
// (main's build) takes the four sheets only. After only, PASS or FAIL each check; exits non-zero on a FAIL or page error.
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const [outArg, distArg, phaseArg = 'after'] = process.argv.slice(2);
if (!outArg || !distArg) { console.error('usage: t453-capture.mjs <out> <dist> [before|after]'); process.exit(2); }
const out = path.resolve(outArg), after = phaseArg === 'after';
fs.mkdirSync(out, { recursive: true });
const here = path.dirname(new URL(import.meta.url).pathname);
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
const pause = ms => new Promise(r => setTimeout(r, ms));
let fails = 0;
const must = (ok, l, extra) => { if (!ok && after) fails++; console.log((ok ? 'PASS ' : after ? 'FAIL ' : 'NOTE (before) ') + l + (ok || extra === undefined ? '' : ' ' + JSON.stringify(extra))); };

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 't453-'));
const load = f => JSON.parse(fs.readFileSync(path.join(here, 'fixture', f), 'utf8'));
const s = load('state.json');
s.cardChats = load('card-chats.json').briefs;
fs.writeFileSync(path.join(tmp, 'state.json'), JSON.stringify(s));

const serve = () => {
  const srv = spawn('node', [path.join(here, 'fixture-server.mjs')], { env: { ...process.env, FIXTURE_DIST: path.resolve(distArg), FIXTURE_STATE: path.join(tmp, 'state.json'), FIXTURE_PULSE_MS: '0', FIXTURE_NOW: NOW }, stdio: ['ignore', 'pipe', 'inherit'] });
  return new Promise((res, rej) => { srv.stdout.once('data', d => { const port = /localhost:(\d+)/.exec(String(d))?.[1]; port ? res({ srv, base: `http://localhost:${port}/` }) : rej(new Error('no port: ' + d)); }); srv.once('exit', () => rej(new Error('fixture server exited'))); });
};

const SIZES = { 1440: { w: 1440, h: 900, scale: 2 }, 390: { w: 390, h: 844, scale: 3, phone: true } };
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const STREAM = 'B5 is on its **last step**: the index is built and eng2 is checking the numbers on the large fixture. At the pace of its';
const errors = [];
// one clock for the server's shifted times and the page, so before and after read the same times
const NOW = '2026-01-15T15:30:00.000Z';

// each frame: [name, card to tap (data-id), the tab, phase(s), what to do once the sheet is open]
const FRAMES = [
  ['idea', 'T4', 'work', true],
  ['queued', 'T6', 'work', true],
  ['member', 'B3', 'work', true],
  ['done', 'F14', 'done', true],
  ['stream', 'T6', 'work', false],
  ['wake', 'B6', 'work', false],
  ['wakeask', 'B6', 'work', false],
  ['review', 'B8', 'work', false],
  ['stop', 'B3', 'work', false],
];

const b = await chromium.launch({ executablePath: exe, headless: true });
try {
  for (const theme of ['dark', 'light']) for (const size of [1440, 390]) for (const [frame, id, tab, pair] of FRAMES) {
    if (!after && !pair) continue;
    const { w, h, scale, phone } = SIZES[size], name = `${frame}-${size}-${theme}`;
    const { srv, base } = await serve();
    const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: scale, ...(phone ? { isMobile: true, hasTouch: true, userAgent: IPHONE } : {}), colorScheme: theme, reducedMotion: 'reduce' });
    const p = await ctx.newPage();
    await p.clock.setFixedTime(new Date(NOW));
    p.on('pageerror', e => errors.push(`${name}: ${e.message}`));
    const press = l => (phone ? l.tap() : l.click());
    try {
      await p.goto(`${base}?mode=${theme}${tab === 'done' ? '&tab=done' : ''}`, { waitUntil: 'networkidle' });
      await p.locator('#rm-startup').waitFor({ state: 'detached', timeout: 20000 }).catch(() => {});
      await p.evaluate(() => document.fonts.ready); await pause(800);
      if (!phone) await p.mouse.move(w - 4, h - 4);
      // the card: on Releases its line; on the board its card, the phone's column paged to it first
      let card;
      if (tab === 'done') card = p.locator('[aria-label^="Settings sections collapse"]').first();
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
      // the phone: the chat opens on a tap under the details
      if (phone && after) {
        const open = dialog.locator('[data-card-chat-open]');
        must(await open.count() > 0, `${name}: the phone's sheet has the chat's tap`);
        if (await open.count()) { await press(open); await pause(900); }
      }
      if (frame === 'member' && after && !phone) must(await dialog.getByText('B4', { exact: true }).count() > 0 || await dialog.getByText('B3 · on it').count() > 0, `${name}: the switch between B3 and B4`);
      if (frame === 'stream') {
        await p.request.post(`${base}__fixture/card-chat-delta`, { data: { id: 'T6', text: STREAM } }); await pause(700);
        must(await dialog.locator('[data-streaming]').count() > 0, `${name}: the reply is shown as it streams`);
      }
      if (frame === 'wake' || frame === 'wakeask') {
        must(await dialog.getByRole('button', { name: 'Wake · $0.38' }).count() > 0, `${name}: Wake · $0.38 under the draft`);
        must(await dialog.getByRole('button', { name: 'Send note' }).count() > 0, `${name}: Send note beside it`);
        if (frame === 'wakeask') { await press(dialog.locator('[data-draft-wake]')); await pause(500); must(await dialog.locator('[data-wake-confirm]').count() > 0, `${name}: Wake asks first`); }
      }
      if (frame === 'review') {
        must(await dialog.getByText('Goes to the PM: its review is running').count() > 0, `${name}: the draft goes to the PM`);
        must(await dialog.getByRole('button', { name: /^Wake/ }).count() === 0, `${name}: nothing to wake in review`);
      }
      if (frame === 'idea' && after) must(await dialog.locator('[data-scope-flag]').count() > 0, `${name}: the scope draft is flagged`);
      if (frame === 'stop') {
        await press(dialog.locator('[data-card-stop]')); await pause(500);
        const v = await dialog.locator('[data-stop-step] textarea').inputValue().catch(() => null);
        must(v === '', `${name}: Stop's box is empty`, v);
      }
      // the chat's end in view (the draft, the stream and the steps sit last), with the room under it
      await dialog.locator('[data-dialog-scroll]').first().evaluate(e => { e.scrollTop = e.scrollHeight; }).catch(() => {});
      await pause(400);
      // the thread opens on its newest message: the last bubble (and its mark) in the sheet's scrolling body
      if (after && ['member', 'done', 'stop', 'queued'].includes(frame)) {
        const inView = await dialog.locator('[data-card-chat-list]').evaluate(el => {
          const box = el.closest('[data-dialog-scroll]'), item = el.lastElementChild;
          if (!box || !item) return null;
          const b = box.getBoundingClientRect(), r = item.getBoundingClientRect();
          return r.bottom <= b.bottom + 1 && r.bottom > b.top;
        }).catch(() => null);
        must(inView === true, `${name}: the newest message is in view`, inView);
      }
      if (after && frame === 'member') must(await dialog.locator('[data-note-mark="sent"]').isVisible().catch(() => false), `${name}: the note's Sent mark shows`);
      if (after && frame === 'wake') must(await dialog.getByRole('button', { name: /^Wake · / }).count() === 1, `${name}: one Wake at a time`);
      if (after && phone) {
        const input = dialog.locator('[data-card-chat-foot] textarea').first(), r = await input.boundingBox().catch(() => null);
        must(!!r && r.y >= 0 && r.y + r.height <= h, `${name}: the chat's input is in view at the sheet's foot`, r);
      }
      await p.screenshot({ path: `${out}/${name}-${phaseArg}.png` });
    } finally { await ctx.close(); srv.kill(); }
  }
  must(errors.length === 0, 'no page errors', errors);
} finally { await b.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
console.log(`t453-capture ${phaseArg}: ${fails ? fails + ' FAIL' : 'all PASS'}`);
process.exit(fails ? 1 : 0);
