#!/usr/bin/env node
// T648's before and after: the Features list as an accordion, one section open, the open one filling the list's height.
// Run by t648-pc.sh against a fixture server holding the ideas-many fixture (40 Active, 30 Parked, 200 Done) with Your
// work empty (FIXTURE_STATE). The same script both times:
//   active-<w>-<theme>-<side>.png   the page as it loads (Active open)
//   parked-<w>-<theme>-<side>.png   Parked's chevron pressed
//   done-<w>-<theme>-<side>.png     then Done's chevron pressed
// at 1440×900 dark and light, and 402×874 dark (phone, touch, the Features column), reduced motion for the stills, the
// window at its top, this browser's storage empty. Each still's numbers go in <side>.json: each section's head, whether
// it is open, its body's height and scroll, the label's x against the rows' titles', the gaps between heads and from a
// head to its first row, and the list's bottom against the chat's (the desktop) or the page's scroll (the phone).
// And on the after only, at 1440×900 dark with motion on, everything (framer's clock, CSS and WAAPI) slowed 20× so a
// frame lands every 40 ms of the motion's own time:
//   strip-switch/f000.png…          Active open, Parked's chevron pressed: Active gives its room to Parked
//   node e2e/t648-capture.mjs <url> <out> <before|after>
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

const [url, outArg, side] = process.argv.slice(2);
if (!url || !outArg || !side) { console.error('usage: t648-capture.mjs <url> <out> <before|after>'); process.exit(2); }
const out = path.resolve(outArg);
fs.mkdirSync(out, { recursive: true });
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const pause = ms => new Promise(r => setTimeout(r, ms));
const record = {};
let failed = 0;
const check = (name, ok, detail = '') => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`); };

const b = await chromium.launch({ executablePath: exe, headless: true });
const context = (w, h, theme, phone, reduce) => b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: phone ? 3 : 2, colorScheme: theme,
  reducedMotion: reduce ? 'reduce' : 'no-preference', ...(phone ? { isMobile: true, hasTouch: true } : {}) });
const open = async (p, theme, phone) => {
  await p.goto(new URL(`?mode=${theme}&tab=idea`, url).href, { waitUntil: 'networkidle' });
  await p.waitForSelector('#rm-startup', { state: 'detached', timeout: 15_000 }).catch(() => {});
  await p.waitForSelector('[data-shape]', { timeout: 15_000 });
  await pause(1200);
  if (phone) { await p.locator('[data-pills] nav button').filter({ hasText: 'Features' }).first().click(); await pause(1000); }
  await p.evaluate(() => scrollTo(0, 0)); await pause(300);
};
const chevron = (p, name) => p.locator(`.rm-ideas-head button[aria-label="Expand ${name}"], [data-ideas] button[aria-label="Expand ${name}"]`).first();

/** The list as it stands: each section's head and body, the edge and the rhythm, and its bottom against the chat's. */
const read = p => p.evaluate(() => {
  const r = e => e?.getBoundingClientRect();
  const list = [...document.querySelectorAll('[data-pane="ideas"].rm-ideas')].find(e => e.getClientRects().length);
  if (!list) return null;
  const secs = [...list.querySelectorAll(':scope > [data-ideas]')].map(s => {
    const head = s.querySelector('.rm-ideas-head'), h3 = s.querySelector('h3');
    const body = s.querySelector('.rm-ideas-body') ?? s.querySelector('[data-collapse]');
    const titles = [...s.querySelectorAll('.rm-idea:not([data-unread]) .rm-idea-title')];
    const first = s.querySelector('.rm-idea');
    return {
      id: s.dataset.ideas, open: !!s.querySelector('[data-collapse]'), label: h3?.textContent,
      headTop: Math.round(r(head).top), headBottom: Math.round(r(head).bottom), labelX: Math.round(r(h3).left * 10) / 10,
      titleX: titles.length ? Math.round(r(titles[0]).left * 10) / 10 : null,
      firstGap: first ? Math.round((r(first.querySelector('.rm-idea-title')).top - r(head).bottom) * 10) / 10 : null,
      bodyH: body ? Math.round(r(body).height) : 0, scrollH: body?.scrollHeight ?? 0, clientH: body?.clientHeight ?? 0,
      scrolls: body ? getComputedStyle(body).overflowY : null, rows: s.querySelectorAll('[data-id]').length,
    };
  });
  // the gap under each closed section's head to the next head (an open one has its rows between)
  const gaps = secs.slice(1).map((s, i) => secs[i].open ? null : s.headTop - secs[i].headBottom).filter(g => g !== null);
  const pane = list.closest('.rm-pane > .column') ?? list.closest('.column');
  const chat = document.querySelector('[data-pane="chat"] > .column');
  return { secs, gaps, listBottom: Math.round(r(pane).bottom), chatBottom: chat ? Math.round(r(chat).bottom) : null,
    pageH: document.documentElement.scrollHeight, winH: innerHeight };
});

try {
  // ---- the stills: Active (on load), Parked, Done ----
  for (const [w, h, theme, phone] of [[1440, 900, 'dark', false], [1440, 900, 'light', false], [402, 874, 'dark', true]]) {
    const tag = `${w}-${theme}`;
    const ctx = await context(w, h, theme, phone, true), p = await ctx.newPage();
    try {
      await open(p, theme, phone);
      for (const frame of ['active', 'parked', 'done']) {
        if (frame !== 'active') { await chevron(p, frame === 'parked' ? 'Parked' : 'Done').click(); await pause(1200); await p.evaluate(() => scrollTo(0, 0)); await pause(200); }
        const f = record[`${frame}-${tag}`] = await read(p);
        await p.screenshot({ path: path.join(out, `${frame}-${tag}-${side}.png`) });
        console.log(`saved ${frame}-${tag}-${side}`);
        if (side !== 'after') continue;
        const opened = f.secs.filter(s => s.open).map(s => s.id);
        check(`${tag} ${frame}: only ${frame} open`, opened.length === 1 && opened[0] === frame, opened.join(','));
        const o = f.secs.find(s => s.id === frame);
        check(`${tag} ${frame}: the label starts at the rows' titles`, o.titleX !== null && Math.abs(o.labelX - o.titleX) <= 0.5, `${o.labelX} / ${o.titleX}`);
        const rhythm = [...f.gaps, o.firstGap];
        check(`${tag} ${frame}: one rhythm (heads apart, head to first title)`, rhythm.every(x => Math.abs(x - rhythm[0]) <= 1), `heads ${f.gaps.join(',')}; head to title ${o.firstGap}`);
        if (!phone) {
          check(`${tag} ${frame}: the open one scrolls inside itself`, o.scrolls === 'auto' && o.scrollH > o.clientH, `${o.scrollH} in ${o.clientH}`);
          check(`${tag} ${frame}: the list's bottom is the chat's`, Math.abs(f.listBottom - f.chatBottom) <= 1, `${f.listBottom} / ${f.chatBottom}`);
          const last = f.secs.at(-1);
          check(`${tag} ${frame}: the closed heads sit at the pane's bottom`, frame === 'done' || Math.abs(last.headBottom - f.listBottom) <= 12, `${last.headBottom} / ${f.listBottom}`);
        } else {
          check(`${tag} ${frame}: the phone's page scrolls, not the section`, o.scrolls !== 'auto' && f.pageH > f.winH, `${o.scrolls}, page ${f.pageH}`);
        }
      }
    } catch (err) { failed++; console.log(`FAIL ${tag}: ${String(err).split('\n')[0]}`); }
    await ctx.close();
  }

  // ---- the keyboard (after only): Parked's chevron focused, Enter opens it, Space closes it, Tab reaches it ----
  if (side === 'after') {
    const ctx = await context(1440, 900, 'dark', false, true), p = await ctx.newPage();
    try {
      await open(p, 'dark', false);
      const state = () => p.evaluate(() => ({ focus: document.activeElement?.getAttribute('aria-label'),
        open: [...document.querySelectorAll('[data-ideas][data-open]')].map(s => s.dataset.ideas).join(','),
        expanded: document.querySelector('[data-ideas="parked"] .rm-ideas-head button').getAttribute('aria-expanded') }));
      await p.locator('[data-ideas="active"] .rm-ideas-head button').focus();
      await p.keyboard.press('Tab'); // Active's rows come between, so tab until Parked's chevron
      for (let i = 0; i < 80 && !(await state()).focus?.endsWith('Parked'); i++) await p.keyboard.press('Tab');
      const reached = await state();
      await p.keyboard.press('Enter'); await pause(600);
      const entered = await state();
      await p.keyboard.press(' '); await pause(600);
      const spaced = await state();
      record.keyboard = { reached, entered, spaced };
      check('keyboard: Tab reaches Parked\'s chevron', reached.focus === 'Expand Parked', JSON.stringify(reached));
      check('keyboard: Enter opens Parked and closes Active, focus kept', entered.open === 'parked' && entered.expanded === 'true' && entered.focus === 'Collapse Parked', JSON.stringify(entered));
      check('keyboard: Space closes it again', spaced.open === '' && spaced.expanded === 'false', JSON.stringify(spaced));
    } catch (err) { failed++; console.log(`FAIL keyboard: ${String(err).split('\n')[0]}`); }
    await ctx.close();
  }

  // ---- the strip: Active -> Parked (after only), 1440×900 dark ----
  if (side === 'after') {
    const SLOW = 20, STEP = 40;
    const ctx = await context(1440, 900, 'dark', false, false), p = await ctx.newPage();
    await p.addInitScript(() => {
      const real = performance.now.bind(performance);
      let r0 = real(), v0 = r0, rate = 1;
      performance.now = () => v0 + (real() - r0) * rate;
      window.__rate = x => { v0 = performance.now(); r0 = real(); rate = x; };
    });
    const cdp = await ctx.newCDPSession(p);
    await cdp.send('Animation.enable');
    const slow = async on => { await cdp.send('Animation.setPlaybackRate', { playbackRate: on ? 1 / SLOW : 1 }); await p.evaluate(x => window.__rate(x), on ? 1 / SLOW : 1); };
    const clip = { x: 0, y: 0, width: 1440, height: 900 };
    try {
      await open(p, 'dark', false);
      const dir = path.join(out, 'strip-switch'); fs.mkdirSync(dir, { recursive: true });
      await slow(true);
      await p.evaluate(() => { window.__t0 = performance.now(); document.querySelector('[data-ideas="parked"] button[aria-label="Expand Parked"]').click(); });
      const frames = [];
      for (let k = 0, still = 0; k < 40 && still < 2; k++) {
        await p.waitForFunction(t => performance.now() - window.__t0 >= t, k * STEP, { polling: 5 });
        await p.screenshot({ path: path.join(dir, `f${String(k).padStart(3, '0')}.png`), clip });
        const f = await read(p);
        const sizes = f.secs.map(s => s.headTop).join(',');
        frames.push({ t: k * STEP, heads: sizes, active: f.secs[0].bodyH, parked: f.secs[1].bodyH, listBottom: f.listBottom });
        if (k > 0 && frames[k - 1].heads === sizes) still++; else still = 0;
      }
      await slow(false);
      record['strip-switch'] = frames;
      console.log(`saved strip-switch: ${frames.length} frames`);
      check('switch: the heads move one way only (Parked rises, Done stays at the bottom)', frames.every((f, i) => i === 0 || +f.heads.split(',')[1] <= +frames[i - 1].heads.split(',')[1]), frames.map(f => f.heads).join(' '));
      check('switch: the list keeps its bottom', frames.every(f => f.listBottom === frames[0].listBottom), frames.map(f => f.listBottom).join(' '));
    } catch (err) { failed++; console.log(`FAIL strip: ${String(err).split('\n')[0]}`); }
    await ctx.close();
  }
} finally {
  await b.close();
  fs.writeFileSync(path.join(out, `${side}.json`), JSON.stringify(record, null, 1));
}
process.exit(failed ? 1 : 0);
