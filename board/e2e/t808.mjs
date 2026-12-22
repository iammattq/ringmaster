#!/usr/bin/env node
// T808 round 2: the PM as a stop on the Flow map, in the stations' style, opening the PM's panel (a sheet on the phone);
// pulsing while the PM works. The same script makes main's frames (before: main's Flow map, and the PM's block at the top
// of In progress) and this branch's (after), on the fixture server with the sample's PM given vitals and listed hidden
// (Watch shows), dark. The fixture serves no /api/flow, so both phases' maps read "History unavailable":
//   node e2e/t808.mjs <out> <dist> [before|after]
// Frames (<size> is desktop, 1440 x 900, or phone, 390 x 844):
//   flow-<size>-<phase>.png        the Flow map, the PM idle (before: main's map, no PM stop)
//   progress-<size>-<phase>.png    the Project view's In progress with the PM's block (as on main in both)
//   desktop-panel-after.png        the panel opened from the stop
//   phone-sheet-after.png          the sheet opened from the stop
//   <size>-<panel|sheet>-<theme>-<phase>.png  round 3: the panel / sheet, dark and light (before: round 2's head, the t808-pc.sh base)
//   <size>-confirm-after.png       Restart PM pressed from the panel: its confirmation over it
//   pulse-<n>-after.png            the stop while the PM works, the pulse paused 0.3 s apart, 0 … 1.5 s
//   pulse-reduced-after.png        the same under Reduce Motion: still
// Checks as PASS/FAIL lines (after only).
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { show } from './flow-lib.mjs';

const [outArg, distArg, phaseArg = 'after'] = process.argv.slice(2);
if (!outArg || !distArg) { console.error('usage: t808.mjs <out> <dist> [before|after]'); process.exit(2); }
const out = path.resolve(outArg), after = phaseArg === 'after';
fs.mkdirSync(out, { recursive: true });
const here = path.dirname(new URL(import.meta.url).pathname);
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
const pause = ms => new Promise(r => setTimeout(r, ms));
let fails = 0;
const must = (ok, l, extra) => { if (!ok) fails++; console.log((ok ? 'PASS ' : 'FAIL ') + l + (extra === undefined ? '' : ' ' + JSON.stringify(extra))); };

const raw = JSON.parse(fs.readFileSync(path.join(here, 'fixture/state.json'), 'utf8'));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 't808-'));
const PMS = {
  idle: { state: 'idle', since: -3 * 60_000, tokens: 142_000 },
  working: { state: 'working', since: -4 * 60_000, tokens: 188_000 },
  // red context: Restart PM offered
  red: { state: 'working', since: -2 * 60_000, tokens: 320_000 },
};
// D-T808log: the PM's log keeps 30 lines; the fixture's 5, then 25 older ones, two rows each (so the panel's 20 fill it and scroll, T840), oldest last
const OLDER = [
  ['merged', 'Merged B1: the search index'], ['started', 'Started B4: saved searches, briefed for eng2'],
  ['reviewing', 'Reviewing the settings page'], ['back', "Sent eng1's work back: the empty search state needs copy"],
  ['answered', 'Answered eng3: keep the old export format for now'], ['waiting', 'Asked the designer D38: Look: the billing page'],
  ['released', 'Released v0.4.0'], ['merged', 'Merged B7: the audit log'], ['other', 'Tidying the queue'],
  ['started', 'Started B6: onboarding, second pass'], ['reviewing', 'Reviewing the export guide'],
  ['back', "Sent eng2's work back: the date filter needs the time zone"], ['merged', 'Merged B8: keyboard shortcuts'],
  ['waiting', 'Asked the designer D36: Merge: the roles page (B5)'], ['answered', 'Answered eng4: the billing copy is in the brief'],
  ['started', 'Started B5: search results under 100 ms'], ['reviewing', 'Reviewing the roles page'],
  ['merged', 'Merged B10: the CSV export'], ['other', 'Checking the landing queue'], ['released', 'Released v0.3.2'],
  ['back', "Sent eng3's work back: the picker needs a phone layout"], ['started', 'Started B3: the settings page, grouped and searchable'],
  ['merged', 'Merged B11: the notification settings'], ['reviewing', 'Reviewing the audit log'], ['other', 'Planning the week'],
];
const thirty = log => [...(log ?? []), ...OLDER.map(([kind, text], i) => ({ at: new Date(Date.parse(log?.at(-1)?.at ?? '2026-01-15T13:45:00Z') - (i + 1) * 23 * 60_000).toISOString(), text: `${text}, in words enough to take a second row in the panel`, kind }))];
const stateFor = kase => {
  const f = path.join(tmp, `state-${kase}.json`), s = PMS[kase];
  fs.writeFileSync(f, JSON.stringify({ ...raw, pmLog: thirty(raw.pmLog), pm: { ...s, since: Date.now() + s.since, cost: 3.2 }, hidden: ['PM'] }));
  return f;
};
const serve = stateFile => {
  const srv = spawn('node', [path.join(here, 'fixture-server.mjs')], { env: { ...process.env, FIXTURE_DIST: path.resolve(distArg), FIXTURE_STATE: stateFile }, stdio: ['ignore', 'pipe', 'inherit'] });
  return new Promise((res, rej) => { srv.stdout.once('data', d => { const port = /localhost:(\d+)/.exec(String(d))?.[1]; port ? res({ srv, base: `http://localhost:${port}/` }) : rej(new Error('no port: ' + d)); }); srv.once('exit', () => rej(new Error('fixture server exited'))); });
};
const SIZES = { desktop: { width: 1440, height: 900 }, phone: { width: 390, height: 844 } };
const errors = [];
const b = await chromium.launch({ executablePath: exe, headless: true });

/** A page on `kase`'s board at `size`; `fn(p)` then runs on it. */
async function on(kase, size, fn, { reduced = false, theme = 'dark' } = {}) {
  const { srv, base } = await serve(stateFor(kase));
  const phone = size === 'phone';
  const ctx = await b.newContext({ viewport: SIZES[size], deviceScaleFactor: 2, isMobile: phone, hasTouch: phone, colorScheme: theme, reducedMotion: reduced ? 'reduce' : 'no-preference' });
  const p = await ctx.newPage();
  p.on('pageerror', e => errors.push(`${kase} ${size}: ${e.message}`));
  try {
    await p.goto(`${base}?mode=${theme}`, { waitUntil: 'networkidle' });
    await p.locator('#rm-startup').waitFor({ state: 'detached', timeout: 20000 }).catch(() => {});
    await p.evaluate(() => document.fonts.ready); await pause(1500);
    if (!phone) await p.mouse.move(SIZES[size].width * 0.6, 300);
    await fn(p, phone);
  } finally { await ctx.close(); srv.kill(); }
}
const shot = (p, name, opts = {}) => p.screenshot({ path: `${out}/${name}-${phaseArg}.png`, ...opts }).then(() => console.log(`${name}-${phaseArg}.png`));
/** On the phone, In progress's column (the PM block's on main). */
const toProgress = async p => { await p.locator('[data-pill="In progress"]').first().click(); await pause(900); };
/** To the Flow map, settled. */
const toFlow = async p => { await p.getByRole('tab', { name: 'Flow', exact: true }).click(); await p.locator('.rm-flow:not([hidden]) .flow-map svg').waitFor(); await pause(1500); };
const overlap = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
const focused = p => p.evaluate(() => document.activeElement?.hasAttribute('data-pm-stop'));
const pulseClip = async p => { const r = await p.locator('[data-pm-stop] .ring').boundingBox(); return { x: r.x - r.width * 0.6, y: r.y - r.height * 0.6, width: r.width * 2.2, height: r.height * 2.2 }; };

try {
  // the PM idle: the Project view's In progress, then the Flow map; after, the stop and its panel
  for (const size of ['desktop', 'phone']) await on('idle', size, async (p, phone) => {
    await show(p, 'Kanban');
    if (phone) await toProgress(p);
    await shot(p, `progress-${size}`);
    if (after) {
      must(await p.locator('[data-pm-log]').count() === 1, `${size}: In progress has the PM's block, as on main`);
      must(await p.locator('[data-pm-log] .pm-lines li').count() === 5, `${size}: In progress shows the newest 5 of the log's 30, as on main`);
      must(await p.locator('[data-pm-button]').count() === 0, `${size}: no PM button`);
      must(!(await p.locator('[data-pm-stop]').isVisible()), `${size}: no PM stop on the Project view`);
    }
    await toFlow(p);
    await shot(p, `flow-${size}`);
    if (!after) return;
    const stop = p.locator('[data-pm-stop]');
    must(await stop.count() === 1 && await stop.isVisible(), `${size}: the PM stop is on the map`);
    must(await p.locator('[data-station]').count() === 9, `${size}: the nine stations are all there`);
    must(await p.locator('[data-pm-button]').count() === 0, `${size}: no PM button on the Flow view`);
    const mine = [await stop.locator('.ring').boundingBox(), await stop.locator('.station-label').boundingBox()];
    const theirs = [];
    for (const st of await p.locator('[data-station]').all()) theirs.push(await st.locator('.ring').boundingBox(), await st.locator('.station-label > text').first().boundingBox(), await st.locator('.station-label > .caption').boundingBox());
    const hits = theirs.filter(t => t && mine.some(m => overlap(m, t)));
    must(hits.length === 0, `${size}: the stop is clear of the stations' rings and labels`, hits);
    const ringStyle = await p.evaluate(() => { const a = getComputedStyle(document.querySelector('[data-pm-stop] .ring')), b = getComputedStyle(document.querySelector('[data-station="0"] .ring')); return [a.strokeWidth, b.strokeWidth, document.querySelector('[data-pm-stop] .ring').getAttribute('r'), document.querySelector('[data-station="0"] .ring').getAttribute('rx')]; });
    must(ringStyle[0] === ringStyle[1] && ringStyle[2] === ringStyle[3], `${size}: its ring is a station's (radius, stroke)`, ringStyle);
    must(/^PM, Idle/.test(await stop.getAttribute('aria-label') ?? '') && await stop.getAttribute('data-tone') === 'idle', `${size}: named "PM, Idle …", idle's tone`, await stop.getAttribute('aria-label'));
    must(await stop.locator('.pm-pulse').count() === 0, `${size}: idle, no pulse`);
    must(await stop.getAttribute('aria-expanded') === 'false', `${size}: aria-expanded false`);
    const before = await stop.locator('.ring').boundingBox();
    // open it: from the keyboard on a computer, a tap on the phone
    if (phone) await stop.tap(); else { await stop.focus(); await p.keyboard.press('Enter'); }
    await pause(900);
    const panel = p.locator('[data-pm-panel]');
    must(await panel.count() === 1, `${size}: the stop opens the panel`);
    must(await stop.getAttribute('aria-expanded') === 'true', `${size}: aria-expanded true`);
    must(await panel.locator('[data-pm-log] [data-pm-head]').count() === 1, `${size}: the PM's vitals are in it`);
    must(await panel.locator('[data-pm-log] .pm-lines li').count() > 0, `${size}: the PM's log lines are in it`);
    must(await panel.locator('[data-watch-button]').count() === 1, `${size}: Watch is in it`);
    if (!phone) {
      must(await p.evaluate(() => !!document.activeElement?.closest('[role=dialog]')), 'desktop: focus moved into it');
      must(JSON.stringify(before) === JSON.stringify(await stop.locator('.ring').boundingBox()), 'desktop: the map did not move');
      await shot(p, 'desktop-panel');
      await panel.locator('[data-pm-panel-close]').click(); await pause(700);
      must(await panel.count() === 0 && await focused(p), 'desktop: × closes it, focus back on the stop');
      await stop.click(); await pause(700);
      must(await panel.count() === 1, 'desktop: a click on the stop opens it');
      await p.keyboard.press('Escape'); await pause(700);
      must(await panel.count() === 0 && await focused(p), 'desktop: Escape closes it, focus back on the stop');
    } else {
      await shot(p, 'phone-sheet');
      await p.locator('[data-sheet-overlay] button[aria-label="Close"]').tap(); await pause(800);
      must(await panel.count() === 0, 'phone: ✕ closes it');
    }
  });

  // round 3: the panel (a computer) and the sheet (the phone) opened from the stop, light and dark. Run against round 2's
  // head as the before (t808-pc.sh's base), so each pair shows the card against round 2's panel; main has no stop.
  for (const theme of ['dark', 'light']) for (const size of ['desktop', 'phone']) await on('idle', size, async (p, phone) => {
    await toFlow(p);
    const stop = p.locator('[data-pm-stop]');
    if (!(await stop.count())) return;
    if (phone) await stop.tap(); else await stop.click();
    await pause(1200);
    const name = `${size}-${phone ? 'sheet' : 'panel'}-${theme}`;
    const lines = await p.locator('[data-pm-panel] [data-pm-log] .pm-lines li').count();
    console.log(`${name}: ${lines} log lines`);
    await shot(p, name);
    if (!after) return;
    const well = await p.locator('[data-pm-panel] [data-pm-log]').evaluate(el => { const s = getComputedStyle(el); return { bg: s.backgroundColor, border: s.borderTopWidth, pad: s.paddingTop }; });
    must(well.bg === 'rgba(0, 0, 0, 0)' && well.border === '0px' && well.pad === '0px', `${name}: no box inside: the strip sits straight on the card`, well);
    must(lines === 20, `${name}: the newest 20 of the log's 30 (T840)`, lines);
    const scroll = await p.locator(phone ? '[data-sheet-overlay] [role=dialog]' : '[data-pm-panel] .pm-panel-body').evaluate(el => { const s = [el, ...el.querySelectorAll('*')].find(e => /(auto|scroll)/.test(getComputedStyle(e).overflowY) && e.scrollHeight > e.clientHeight); return s ? { top: Math.round(s.scrollTop), max: s.scrollHeight - s.clientHeight } : null; });
    must(!!scroll && scroll.max > 0, `${name}: the log runs past the card and scrolls inside it`, scroll);
    must(scroll.top <= 2, `${name}: it opens at the newest line (the top, T840)`, scroll);
    // scrolled, not at rest: it opens at the top now (T840), where no line is above the head to peek through
    await p.locator('[data-pm-panel] .pm-head').evaluate(h => { let s = h.parentElement; while (s && !(/(auto|scroll)/.test(getComputedStyle(s).overflowY) && s.scrollHeight > s.clientHeight)) s = s.parentElement; if (s) s.scrollTop = 60; });
    await pause(200);
    const head = await p.locator('[data-pm-panel] .pm-head').boundingBox(), card = await p.locator(phone ? '[data-sheet-overlay] [role=dialog]' : '[data-pm-panel]').boundingBox();
    must(head && head.y >= card.y && head.y < card.y + 140, `${name}: the PM's head (vitals, picker, Watch) stays in view at the top`, { head, card });
    // no line shows between the scroller's top and the head: the head is flush with the scroller's top
    const gap = await p.locator('[data-pm-panel] .pm-head').evaluate(h => { let s = h.parentElement; while (s && !(/(auto|scroll)/.test(getComputedStyle(s).overflowY) && s.scrollHeight > s.clientHeight)) s = s.parentElement; return s ? Math.round(h.getBoundingClientRect().top - s.getBoundingClientRect().top - s.clientTop) : null; });
    must(gap !== null && Math.abs(gap) <= 1, `${name}: the head is flush with the scroller's top, no line peeking above it`, gap);
    if (!phone) {
      const box = await p.locator('[data-pm-panel]').boundingBox(), fy = await p.locator('.fy-bar').boundingBox();
      const r = await p.locator('[data-pm-panel]').evaluate(el => getComputedStyle(el).borderTopLeftRadius);
      must(box.x >= 20 && box.y >= 52 + 20 && box.y + box.height <= fy.y - 8 && Math.abs(box.width - 380) <= 1 && r !== '0px', `${name}: one rounded card, inset left and top, ending above the For you bar`, { box, fy, r });
    }
  }, { theme });

  // Restart PM from the panel: its confirmation shows over it
  if (after) for (const size of ['desktop', 'phone']) await on('red', size, async (p, phone) => {
    await toFlow(p);
    const stop = p.locator('[data-pm-stop]');
    if (phone) await stop.tap(); else await stop.click();
    await pause(900);
    const restart = p.locator('[data-pm-panel] [data-pm-restart="offer"] button');
    must(await restart.count() === 1, `${size}: Restart PM is offered in the panel`);
    if (phone) await restart.tap(); else await restart.click();
    await pause(900);
    const confirm = p.locator('[role=dialog], [role=alertdialog]').filter({ hasText: 'Restart the PM?' });
    must(await confirm.count() > 0, `${size}: its confirmation opens over the panel`);
    await shot(p, `${size}-confirm`);
    await p.getByRole('button', { name: 'Cancel' }).last().click(); await pause(800);
    must(await confirm.count() === 0 && await p.locator('[data-pm-panel]').count() === 1, `${size}: Cancel closes the confirmation, the panel stays open`);
  });

  // the pulse while the PM works: frames with the animation paused 0.3 s apart over its 2 s; then Reduce Motion
  if (after) {
    await on('working', 'desktop', async p => {
      await toFlow(p);
      const stop = p.locator('[data-pm-stop]');
      must(/^PM, Working/.test(await stop.getAttribute('aria-label') ?? '') && await stop.getAttribute('data-tone') === 'good', 'working: named "PM, Working …", good\'s tone', await stop.getAttribute('aria-label'));
      const a = await p.evaluate(() => { const [x] = document.querySelector('[data-pm-stop] .pm-pulse').getAnimations(); return x && { name: x.animationName, d: x.effect.getTiming().duration, it: x.effect.getTiming().iterations }; });
      must(a?.name === 'flow-pm-pulse' && a.d === 2000 && a.it === Infinity, 'working: a pulse every 2 s, looping', a);
      const clip = await pulseClip(p), poses = [];
      for (let i = 0; i < 6; i++) {
        await p.evaluate(t => { const [x] = document.querySelector('[data-pm-stop] .pm-pulse').getAnimations(); x.pause(); x.currentTime = t; }, i * 300);
        await pause(100);
        poses.push(await p.evaluate(() => getComputedStyle(document.querySelector('[data-pm-stop] .pm-pulse')).opacity));
        await shot(p, `pulse-${i}`, { clip });
      }
      must(new Set(poses).size === 6, 'working: the pulse is at a new pose in each frame', poses);
      must(await p.evaluate(() => document.querySelector('[data-pm-stop] .ring').getAnimations().length) === 0, 'working: the ring itself is still');
    });
    await on('working', 'desktop', async p => {
      await toFlow(p);
      const s = await p.evaluate(() => { const el = document.querySelector('[data-pm-stop] .pm-pulse'); return el && { anims: el.getAnimations().length, opacity: getComputedStyle(el).opacity }; });
      must(!s || (s.anims === 0 && s.opacity === '0'), 'reduced motion: no pulse', s);
      await shot(p, 'pulse-reduced', { clip: await pulseClip(p) });
    }, { reduced: true });
  }
  must(errors.length === 0, 'no page errors', errors);
} finally { await b.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
console.log(`t808 ${phaseArg}: ${fails ? fails + ' FAIL' : 'all PASS'}`);
process.exit(after && fails ? 1 : 0);
