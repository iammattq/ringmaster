#!/usr/bin/env node
// T619: chats scroll the way ChatGPT and Claude do. On the fixture server (fixture-server.mjs, FIXTURE_DIST: the build to
// show) with its sample state, e2e/t230-questions.json's threads and fixture/card-chats.json's briefs, at 1440 x 900
// (mouse, 2x) and 402 x 874 (touch, 3x), dark, the same script before (main's build) and after (this branch's):
//   q-<size>-sent-<tag>.png     Q32 (three turns, long Markdown; opened from its card in Your work) right after a response is sent: the response at the
//                               body's top, the waiting mark under it
//   q-<size>-reply-<tag>.png    …its long answer landed (the fixture's answer): still at the top, the answer under it
//   q-<size>-button-<tag>.png   …the reader scrolled into the answer: "↑ Top of reply" beside "Newest ↓" (after)
//   q-<size>-toreply-after.png  …Top of reply tapped: the answer's start at the top
//   idea-<size>-sent-<tag>.png / idea-<size>-reply-<tag>.png  the idea chat (ideas-chat's Q925): a message sent, then
//                               its answer landed: the message at the thread's top both times
//   idea-<size>-button-<tag>.png  …read on into the answer: "↑ Top of reply" (the phone: alone, above the composer)
//   card-<size>-stream-<tag>.png  B3's card chat: a message sent, the host's reply streaming (card-chat-delta) under it
// After only, PASS or FAIL each check (the pin, no chase, the arrows, Reduce Motion's instant scrolls); exits non-zero
// on a FAIL or a page error. The before run takes the same frames and only notes.
//   node e2e/t619-capture.mjs <out> <dist> <before|after>
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const [outArg, distArg, tag] = process.argv.slice(2);
if (!outArg || !distArg || !['before', 'after'].includes(tag)) { console.error('usage: t619-capture.mjs <out> <dist> <before|after>'); process.exit(2); }
const out = path.resolve(outArg), after = tag === 'after';
fs.mkdirSync(out, { recursive: true });
const here = path.dirname(new URL(import.meta.url).pathname);
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
const pause = ms => new Promise(r => setTimeout(r, ms));
let fails = 0;
const errors = [];
const must = (ok, l, extra) => { if (!ok && after) fails++; console.log((ok ? 'PASS ' : after ? 'FAIL ' : 'NOTE (before) ') + l + (extra === undefined ? '' : ' ' + JSON.stringify(extra))); };

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 't619-'));
const load = f => JSON.parse(fs.readFileSync(path.join(here, f), 'utf8'));
const s = load('fixture/state.json');
s.questions = load('t230-questions.json').questions;
s.cardChats = load('fixture/card-chats.json').briefs;
fs.writeFileSync(path.join(tmp, 'state.json'), JSON.stringify(s));
const NOW = '2026-01-15T15:30:00.000Z';
const serve = () => {
  const srv = spawn('node', [path.join(here, 'fixture-server.mjs')], { env: { ...process.env, FIXTURE_DIST: path.resolve(distArg), FIXTURE_STATE: path.join(tmp, 'state.json'), FIXTURE_PULSE_MS: '0', FIXTURE_NOW: NOW }, stdio: ['ignore', 'pipe', 'inherit'] });
  return new Promise((res, rej) => { srv.stdout.once('data', d => { const port = /localhost:(\d+)/.exec(String(d))?.[1]; port ? res({ srv, base: `http://localhost:${port}/` }) : rej(new Error('no port: ' + d)); }); srv.once('exit', () => rej(new Error('fixture server exited'))); });
};

const SIZES = [['1440', 1440, 900, 2, false], ['402', 402, 874, 3, true]];
const RESPONSE = 'Can the bell keep its count on the phone too, and does that change the upload?';
const ANSWER = ['Yes, with one change to the upload.', '',
  ...Array.from({ length: 12 }, (_, i) => [`**Step ${i + 1}.** The bell reads its count from the board's state on each push, so the phone and the laptop show the same number. Nothing new is stored: the count is the questions still waiting on you, worked out where the state is built.`, '']).flat(),
  'The upload keeps its size limit; only the count it reports moves.'].join('\n');
const STREAM = Array.from({ length: 14 }, (_, i) => `Line ${i + 1} of the host's reply: B3 is on its last step, the index is built and the numbers are being checked on the large fixture.`).join('\n\n');

// every scroll the page asks for, with its behaviour (Reduce Motion: none smooth)
const RECORD = () => {
  window.__glides = [];
  const wrap = (o, k) => { const f = o[k]; if (f) o[k] = function (...a) { window.__glides.push(typeof a[0] === 'object' ? a[0]?.behavior ?? 'auto' : 'auto'); return f.apply(this, a); }; };
  wrap(Element.prototype, 'scrollTo'); wrap(window, 'scrollTo'); wrap(Element.prototype, 'scrollIntoView');
};

/** Where a row sits against its scrolling body's visible top, and the arrows. */
const geometry = (body, selector) => body.evaluate((e, selector) => {
  const rows = [...e.querySelectorAll(selector)], row = rows.at(-1)?.closest('[role="listitem"]') ?? rows.at(-1);
  const viewTop = e.getBoundingClientRect().top + (parseFloat(getComputedStyle(e).paddingTop) || 0);
  const shown = s => { const b = e.querySelector(s); if (!b) return false; const r = b.getBoundingClientRect(); return r.height > 0 && r.bottom > 0; };
  return { offset: row ? Math.round(row.getBoundingClientRect().top - viewTop) : null, below: Math.round(e.scrollHeight - e.scrollTop - e.clientHeight), top: Math.round(e.scrollTop), view: e.clientHeight, toReply: shown('[data-chat-top-of-reply]'), newest: shown('[data-chat-newest]') };
}, selector);

/** Opens a card's sheet by its id on the board: the phone pages its columns to the card first. */
const openCard = async (p, id, phone) => {
  const card = p.locator(`[data-id="${id}"][data-open-on-tap], [data-id="${id}"][role="button"]`).first();
  // a question: its card in Your work (an unread answer), else its row on an idea's track; pressed in the page, as a
  // card under the phone's stack top opens all the same
  if (id.startsWith('Q')) {
    const shown = async () => (await p.locator('[role="dialog"] [data-answer-scroll]').count()) > 0;
    // the laptop's Your work folds its stack past four: Show all lays every card out
    const all = p.getByRole('button', { name: /^Show all/ }).first();
    if (!phone && await all.count()) { await all.click(); await pause(900); }
    for (const sel of [`[data-stack-card="answer-${id}"]`, `button.track-item[data-id="${id}"]`]) {
      const el = p.locator(sel).first();
      if (await shown() || !(await el.count())) continue;
      await el.evaluate(e => {
        e.scrollIntoView({ block: 'center' });
        if (e.tagName === 'BUTTON') return e.click();
        // motion's onTap: a press and release on the card itself
        const r = e.getBoundingClientRect(), at = { bubbles: true, cancelable: true, composed: true, isPrimary: true, pointerId: 1, pointerType: 'mouse', button: 0, buttons: 1, clientX: r.left + 24, clientY: r.top + 16 };
        e.dispatchEvent(new PointerEvent('pointerdown', at)); e.dispatchEvent(new PointerEvent('pointerup', { ...at, buttons: 0 })); e.dispatchEvent(new MouseEvent('click', at));
      }); await pause(1400);
    }
    if (!(await shown())) { await p.screenshot({ path: `${out}/open-${id}-${phone ? 'phone' : 'desk'}-${tag}.png` }); throw new Error(`${id}'s dialog didn't open (stack card ${await p.locator(`[data-stack-card="answer-${id}"]`).count()}, track row ${await p.locator(`button.track-item[data-id="${id}"]`).count()})`); }
    return;
  }
  if (phone) for (const pill of ['In progress', 'Queued']) {
    if (await card.isVisible().catch(() => false)) break;
    const t = p.getByRole('button', { name: new RegExp('^' + pill) }).first();
    if (await t.count()) { await t.tap().catch(() => {}); await pause(900); }
  }
  await card.evaluate(e => e.scrollIntoView({ block: 'center' })); await pause(300);
  await (phone ? card.tap({ position: { x: 24, y: 16 } }) : card.click({ position: { x: 24, y: 16 } })); await pause(1400);
};

const b = await chromium.launch({ executablePath: exe, headless: true });
try {
  for (const [size, w, h, scale, phone] of SIZES) {
    const press = l => (phone ? l.tap() : l.click());
    // ---- a question's thread ----
    {
      const { srv, base } = await serve();
      const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: scale, colorScheme: 'dark', ...(phone ? { isMobile: true, hasTouch: true } : {}) });
      const p = await ctx.newPage();
      p.on('pageerror', e => errors.push(`q-${size}: ${e.message}`));
      await p.addInitScript(RECORD);
      try {
        await p.goto(`${base}?mode=dark`, { waitUntil: 'networkidle' });
        await p.locator('#rm-startup').waitFor({ state: 'detached', timeout: 20000 }).catch(() => {});
        await p.evaluate(() => document.fonts.ready); await pause(1500);
        await openCard(p, 'Q32', phone);
        const dialog = p.getByRole('dialog').last(), body = dialog.locator('[data-dialog-scroll]').first();
        const opened = await geometry(body, '[data-message]');
        must(opened.below < 4, `q-${size}: opens on the end`, opened);
        const box = dialog.locator('textarea[aria-label="Response"]');
        await press(box); await box.fill(RESPONSE);
        await press(dialog.getByRole('button', { name: 'Send' })); await pause(1600);
        const sent = await geometry(body, '[data-message="you"]');
        must(Math.abs(sent.offset) <= 2, `q-${size}: sent, the response's row at the body's top`, sent);
        must(!sent.toReply, `q-${size}: sent, no Top of reply (the reply's start is in view)`, sent);
        must((await p.evaluate(() => window.__glides)).includes('smooth'), `q-${size}: the pin glides (no Reduce Motion)`);
        await p.screenshot({ path: `${out}/q-${size}-sent-${tag}.png` });
        await p.request.post(`${base}__fixture/answer`, { data: { project: 'sample-app', id: 'Q32', text: ANSWER } }); await pause(1600);
        const reply = await geometry(body, '[data-message="you"]');
        must(Math.abs(reply.offset) <= 2, `q-${size}: the answer landed, the response still at the top (no chase)`, reply);
        must(reply.below > 24 && (!after || reply.newest), `q-${size}: the answer runs on below, Newest shows`, reply);
        await p.screenshot({ path: `${out}/q-${size}-reply-${tag}.png` });
        // the reader scrolls into the answer, past its start
        // (not to its end: something stays below for Newest)
        const by = Math.min(Math.round(reply.view * 0.8), reply.below - 80);
        if (phone) await body.evaluate((e, by) => e.scrollBy(0, by), by);
        else { await body.hover(); await p.mouse.wheel(0, by); }
        await pause(900);
        const read = await geometry(body, '[data-message="pm"]');
        must(read.offset < 0 && read.toReply && read.newest, `q-${size}: read on into the answer: Top of reply beside Newest`, read);
        await p.screenshot({ path: `${out}/q-${size}-button-${tag}.png` });
        if (after && read.toReply) {
          await press(dialog.locator('[data-chat-top-of-reply]')); await pause(1200);
          const back = await geometry(body, '[data-message="pm"]');
          must(Math.abs(back.offset) <= 2 && !back.toReply, `q-${size}: Top of reply puts the answer's start at the top, and hides`, back);
          await p.screenshot({ path: `${out}/q-${size}-toreply-${tag}.png` });
        }
      } catch (e) { must(false, `q-${size}: ${e.message}`); }
      await ctx.close(); srv.kill();
    }
    // ---- Reduce Motion: the same send, every scroll instant (after only) ----
    if (after) {
      const { srv, base } = await serve();
      const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1, colorScheme: 'dark', reducedMotion: 'reduce', ...(phone ? { isMobile: true, hasTouch: true } : {}) });
      const p = await ctx.newPage();
      p.on('pageerror', e => errors.push(`reduce-${size}: ${e.message}`));
      await p.addInitScript(RECORD);
      try {
        await p.goto(`${base}?mode=dark`, { waitUntil: 'networkidle' });
        await p.locator('#rm-startup').waitFor({ state: 'detached', timeout: 20000 }).catch(() => {});
        await pause(1500);
        await openCard(p, 'Q32', phone);
        const dialog = p.getByRole('dialog').last(), body = dialog.locator('[data-dialog-scroll]').first();
        const box = dialog.locator('textarea[aria-label="Response"]');
        await press(box); await box.fill(RESPONSE);
        await press(dialog.getByRole('button', { name: 'Send' })); await pause(1200);
        await p.request.post(`${base}__fixture/answer`, { data: { project: 'sample-app', id: 'Q32', text: ANSWER } }); await pause(1200);
        await body.evaluate(e => e.scrollBy(0, Math.round(e.clientHeight * 0.8))); await pause(600);
        if (await dialog.locator('[data-chat-top-of-reply]').count()) { await press(dialog.locator('[data-chat-top-of-reply]')); await pause(600); }
        const pinned = await geometry(body, '[data-message="pm"]');
        const glides = await p.evaluate(() => window.__glides);
        must(!glides.includes('smooth') && Math.abs(pinned.offset) <= 2, `reduce-${size}: Reduce Motion, no smooth scroll (pin, Top of reply)`, { glides, pinned });
      } catch (e) { must(false, `reduce-${size}: ${e.message}`); }
      await ctx.close(); srv.kill();
    }
    // ---- the idea chat: ideas-chat's Q925, a message sent and its answer landing ----
    {
      const { srv, base } = await serve();
      const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: scale, colorScheme: 'dark', ...(phone ? { isMobile: true, hasTouch: true } : {}) });
      const p = await ctx.newPage();
      p.on('pageerror', e => errors.push(`idea-${size}: ${e.message}`));
      await p.addInitScript(RECORD);
      // where the sent message sits against the thread's visible top: the chat box's (laptop), under the pinned pills (phone)
      const ideaAt = () => p.evaluate(() => {
        const pane = document.querySelector('[data-pane="chat"][data-idea="Q925"]'), rows = [...(pane?.querySelectorAll('[data-message="you"]') ?? [])];
        const row = rows.at(-1)?.closest('[role="listitem"]') ?? rows.at(-1), box = pane?.querySelector('[data-chat-scroll]');
        const pills = document.querySelector('[data-pills]'), phone = !!pane?.hasAttribute('data-phone');
        const viewTop = phone ? (pills ? (parseFloat(getComputedStyle(pills).top) || 0) + pills.offsetHeight : 0) : box.getBoundingClientRect().top + (parseFloat(getComputedStyle(box).paddingTop) || 0);
        const shown = s => { const b = (phone ? document.querySelector('[data-chat-foot][data-phone]') : pane)?.querySelector(s); return !!b && b.getBoundingClientRect().height > 0; }; // the phone's foot is portaled to the body
        return { offset: row ? Math.round(row.getBoundingClientRect().top - viewTop) : null, top: Math.round(phone ? scrollY : box.scrollTop), toReply: shown('[data-chat-top-of-reply]'), newest: shown('[data-chat-newest]') };
      });
      try {
        await p.goto(`${base}?fixture=ideas-chat&mode=dark`, { waitUntil: 'networkidle' });
        await p.locator('#rm-startup').waitFor({ state: 'detached', timeout: 20000 }).catch(() => {});
        await pause(1500);
        const view = p.locator('[role="tablist"][aria-label="Board"] [role="tab"], [data-view-switch] [role="radio"]').filter({ hasText: /^Idea$/ }).first();
        if ((await p.getAttribute('[data-shape]', 'data-view')) !== 'idea') { await press(view); await p.waitForSelector('[data-shape][data-view="idea"]'); await pause(900); }
        await press(p.locator('[data-pane="ideas"] [data-id="Q925"] button').first());
        await p.waitForSelector('[data-pane="chat"][data-idea="Q925"]'); await pause(1200);
        const box = p.locator('[data-chat-composer] textarea').first();
        await press(box); await box.fill(RESPONSE); await box.press('Enter'); await pause(1600);
        const sent = await ideaAt();
        must(sent.offset !== null && Math.abs(sent.offset) <= 2, `idea-${size}: sent, the message at the thread's top`, sent);
        await p.screenshot({ path: `${out}/idea-${size}-sent-${tag}.png` });
        await p.request.post(`${base}__fixture/answer`, { data: { project: 'ideas-chat', id: 'Q925', text: ANSWER } }); await pause(1800);
        const landed = await ideaAt();
        must(Math.abs(landed.offset) <= 2 && Math.abs(landed.top - sent.top) <= 2, `idea-${size}: the answer landed, the message still at the top (no chase)`, landed);
        await p.screenshot({ path: `${out}/idea-${size}-reply-${tag}.png` });
        // read on into the answer: "↑ Top of reply" (above the composer on the phone, alone there)
        await p.evaluate(() => { const box = document.querySelector('[data-pane="chat"][data-idea="Q925"] [data-chat-scroll]'), phone = !!document.querySelector('[data-pane="chat"][data-phone]'); if (phone) scrollBy(0, Math.round(innerHeight * 0.6)); else box.scrollBy(0, Math.round(box.clientHeight * 0.6)); });
        await pause(900);
        const read = await ideaAt();
        must(read.toReply && (!phone || !read.newest), `idea-${size}: read on into the answer: Top of reply${phone ? ' alone, above the composer' : ''}`, read);
        await p.screenshot({ path: `${out}/idea-${size}-button-${tag}.png` });
      } catch (e) { must(false, `idea-${size}: ${e.message.split('\n')[0]}`); await p.screenshot({ path: `${out}/idea-${size}-error-${tag}.png` }).catch(() => {}); }
      await ctx.close(); srv.kill();
    }
    // ---- a card's chat: B3's, the host's reply streaming in ----
    {
      const { srv, base } = await serve();
      const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: scale, colorScheme: 'dark', ...(phone ? { isMobile: true, hasTouch: true } : {}) });
      const p = await ctx.newPage();
      await p.clock.setFixedTime(new Date(NOW));
      p.on('pageerror', e => errors.push(`card-${size}: ${e.message}`));
      try {
        await p.goto(`${base}?mode=dark`, { waitUntil: 'networkidle' });
        await p.locator('#rm-startup').waitFor({ state: 'detached', timeout: 20000 }).catch(() => {});
        await pause(1200);
        await openCard(p, 'B3', phone);
        const dialog = p.getByRole('dialog').last(), body = dialog.locator('[data-dialog-scroll]').first();
        if (phone && await dialog.locator('[data-card-chat-open]').count()) { await press(dialog.locator('[data-card-chat-open]')); await pause(900); }
        const box = dialog.locator('textarea[data-card-chat-input], [data-card-chat-input] textarea, textarea[aria-label="Message about B3"]').first();
        await press(box); await box.fill('Where is B3 now?');
        await press(dialog.getByRole('button', { name: 'Send' })); await pause(1600);
        for (const n of [3, 8, 14]) { await p.request.post(`${base}__fixture/card-chat-delta`, { data: { id: 'B3', text: STREAM.split('\n\n').slice(0, n).join('\n\n') } }); await pause(500); }
        await pause(700);
        const streaming = await geometry(body, '[data-card-chat-list] [data-message="you"]');
        must(Math.abs(streaming.offset) <= 2, `card-${size}: sent, the message at the top while the host's reply streams under it`, streaming);
        await p.screenshot({ path: `${out}/card-${size}-stream-${tag}.png` });
      } catch (e) { must(false, `card-${size}: ${e.message}`); }
      await ctx.close(); srv.kill();
    }
  }
} finally { await b.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
for (const e of errors) must(false, `page error: ${e}`);
console.log(`t619-capture ${tag}: ${fails ? fails + ' FAIL' : 'done'}`);
process.exit(after && fails ? 1 : 0);
