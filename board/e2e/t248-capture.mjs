#!/usr/bin/env node
// T248: the board's top bar stays at the top as the page scrolls (desktop and the phone); the phone's pills pin right
// under it. The same script makes the before (main's page) and the after:
//   node e2e/t248-capture.mjs <out> <dist> [before|after]
// A long board: the fixture's state patched in memory (14 more ideas, 10 more queued cards, 3 more decides; the usage
// ring from invented records), Your work spread (Show all), the page scrolled 800 px. Light and dark, at:
//   - 1440 x 900 (desktop): desktop-<theme>-scrolled, then (dark) the bell's and the usage ring's pop-overs opened after
//     scrolling (desktop-dark-bell, desktop-dark-usage) and a decide's dialog over the bar (desktop-dark-dialog);
//   - 402 x 874 (an iPhone's user agent, touch) in a tab (--rm-top 0): phone-<theme>-scrolled, then (dark) phone-dark-bell,
//     phone-dark-usage, phone-dark-menu (the menu opened after scrolling), phone-dark-dialog;
//   - 402 x 874 from the Home Screen (--rm-top stood in at 59 px, an iPhone's inset): phone-home-<theme>-scrolled.
// Every run also frames <name>-<theme>-top, unscrolled, and checks there's nothing above the bar but the inset, once.
// The Home Screen frames draw a stand-in status bar (9:41, signal, battery) in the inset band.
// Each phone run also frames <name>-<theme>-pills: scrolled 400 px past where the pills pin (Your work spread is taller
// than 800 px), the pills right under the bar.
// Captures <out>/<frame>-<before|after>.png; checks into <out>/results-<phase>.txt. `after` makes the checks FAIL lines;
// `before` only logs them. Exits non-zero on a FAIL or a page error.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { accept } from '../../core/board/ws.mjs';
import { readUsage } from '../../core/board/usage.mjs';

const [outArg, distArg, phaseArg = 'after'] = process.argv.slice(2);
if (!outArg || !distArg) { console.error('usage: t248-capture.mjs <out> <dist> [before|after]'); process.exit(2); }
const out = path.resolve(outArg), dist = path.resolve(distArg), after = phaseArg === 'after';
fs.mkdirSync(out, { recursive: true });
const here = path.dirname(new URL(import.meta.url).pathname);
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };

const raw = JSON.parse(fs.readFileSync(path.join(here, 'fixture', 'state.json'), 'utf8'));
const shift = Date.now() - Date.parse(raw.recordedAt);
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
const moved = v => (typeof v === 'string' && ISO.test(v) ? new Date(Date.parse(v) + shift).toISOString() : Array.isArray(v) ? v.map(moved) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, moved(x)])) : v);
const state = moved(raw);
// the long board
const IDEAS = ['Search across releases', 'Keyboard shortcuts sheet', 'Bulk archive old ideas', 'Export metrics as CSV', 'Per-member colour', 'Pin a card to the top', 'Quiet hours for the bell', 'Release notes preview', 'Undo a move', 'Compact cards option', 'Filter the queue by category', 'Card ageing hint', 'Show the PM log inline', 'Sound on a decide'];
IDEAS.forEach((text, i) => state.todo.push({ at: state.todo[0].at, text, id: `T${300 + i}` }));
const QUEUED = ['Settings page split', 'Inbox empty state', 'Profile photo crop', 'Billing page polish', 'Team invites by link', 'Dark mode charts', 'Onboarding checklist', 'Offline banner copy', 'Faster cold start', 'Audit log export'];
QUEUED.forEach((text, i) => state.next.push({ at: state.next[0].at, text, id: `T${400 + i}`, category: 'feature' }));
for (const c of state.next) if (c.category) state.categories.of[c.id] = c.category;
const D = state.queue.decide[0];
for (let i = 0; i < 3; i++) state.queue.decide.push({ ...D, id: `D${90 + i}`, title: `${D.title} (${i + 2})` });
// the usage ring's records (T184's shapes, invented numbers)
const now = Date.now(), iso = ms => new Date(now + ms).toISOString(), H = 3600_000;
const usageDir = fs.mkdtempSync(path.join(os.tmpdir(), 't248-usage-'));
process.on('exit', () => fs.rmSync(usageDir, { recursive: true, force: true }));
fs.writeFileSync(path.join(usageDir, 'claude.json'), JSON.stringify({
  schemaVersion: 1, id: 'claude', name: 'Claude Code', ready: true, hasLocalStats: true, updatedAt: iso(-4 * 60_000),
  limits: [{ label: 'Weekly (7-day)', percent: 0.58, resetsAt: iso(52 * H) }], tierLabel: 'Max 20x', usageStatusText: '', authHelpText: '',
  todayPrompts: 2100, todaySessions: 18, todayTotalTokens: 389_200_000, todayTokensByModel: { 'claude-opus-5-5': 389_200_000 },
  recentDays: [], totalPrompts: 50000, totalSessions: 300, activeDays: 21, activeDates: [], modelUsage: {},
}));

const server = http.createServer((req, res) => {
  const p = new URL(req.url, 'http://x');
  if (p.pathname === '/api/state') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify(state)); }
  if (p.pathname === '/api/usage') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify(readUsage(usageDir))); }
  if (p.pathname.startsWith('/api/')) { res.writeHead(404); return res.end(); }
  const f = path.join(dist, decodeURIComponent(p.pathname).replace(/^\/$/, '/index.html'));
  if (!f.startsWith(dist) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
}).listen(0, '127.0.0.1');
server.on('upgrade', (req, socket) => {
  const c = new URL(req.url, 'http://x').pathname === '/api/live' ? accept(req, socket) : null;
  if (!c) return socket.destroy();
  c.send(JSON.stringify({ type: 'state', state }));
});
await new Promise(r => server.once('listening', r));
const base = `http://127.0.0.1:${server.address().port}/`;

const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
if (!exe) throw new Error('no Chromium found (set CHROMIUM)');
const lines = [], errors = [], pause = ms => new Promise(r => setTimeout(r, ms));
const log = l => { lines.push(l); console.log(l); };
const must = (ok, l) => log((ok ? 'PASS ' : after ? 'FAIL ' : 'NOTE (before) ') + l);
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const SCROLL = 800, HOME_TOP = 59;

const b = await chromium.launch({ executablePath: exe, headless: true });

/** The bar's geometry and what's on top at a point in its middle, the pills' top, the page's scroll. */
const geometry = p => p.evaluate(() => {
  const h = document.querySelector('header');
  // the phone's header is the status-bar padding and the 52 px bar (its first div); desktop's header is the bar
  const bar = h.querySelector('[data-menu-button]') ? h.querySelector(':scope > div') : h;
  const r = h.getBoundingClientRect(), br = bar.getBoundingClientRect();
  const pills = document.querySelector('[data-pills]');
  const pr = pills?.getBoundingClientRect();
  const x = innerWidth / 2, y = br.top + br.height / 2;
  const top = document.elementFromPoint(x, y);
  const bg = getComputedStyle(h).backgroundColor;
  return {
    scrollY: Math.round(scrollY), headerTop: Math.round(r.top), headerBottom: Math.round(r.bottom), barTop: Math.round(br.top), barBottom: Math.round(br.bottom),
    pillsTop: pr ? Math.round(pr.top) : null, onTop: h.contains(top), bg, border: getComputedStyle(h).borderBottomWidth,
  };
});
/** Opens a header pop-over (bell or usage ring) by its button; its panel's box against the button's. */
const popover = async (p, menu) => {
  const btn = p.locator(`.pool[data-${menu === 'notify' ? 'notify' : 'usage'}] > .pool-button`).first();
  if (!(await btn.count())) return null;
  await btn.click(); await pause(700);
  return p.evaluate(menu => {
    const wrap = document.querySelector(`.pool[data-${menu === 'notify' ? 'notify' : 'usage'}]`);
    const br = wrap.querySelector('.pool-button').getBoundingClientRect(), pr = wrap.querySelector('.pool-panel')?.getBoundingClientRect();
    return { buttonBottom: Math.round(br.bottom), buttonTop: Math.round(br.top), panelTop: pr ? Math.round(pr.top) : null, panelBottom: pr ? Math.round(pr.bottom) : null, scrollY: Math.round(scrollY) };
  }, menu);
};
const closeAll = async p => { for (let i = 0; i < 2; i++) { await p.keyboard.press('Escape'); await pause(500); } };
const scrollDown = async p => { await p.evaluate(y => window.scrollTo({ top: y, behavior: 'instant' }), SCROLL); await pause(500); };

const open = async (w, h, theme, home) => {
  const phone = w < 600;
  const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, colorScheme: theme, ...(phone ? { isMobile: true, hasTouch: true, userAgent: IPHONE } : {}) });
  const p = await ctx.newPage();
  p.on('pageerror', e => errors.push(`${w} ${theme}: ${e.message}`));
  await p.goto(`${base}?mode=${theme}`, { waitUntil: 'networkidle' });
  await p.locator('#rm-startup').waitFor({ state: 'detached', timeout: 20000 }).catch(() => {});
  await p.evaluate(() => document.fonts.ready); await pause(1400);
  // the Home Screen's inset, stood in for both names it goes by (the board's --rm-top, levain's --safe-top), so any
  // second use of it above the bar would show as a doubled band
  if (home) await p.addStyleTag({ content: `:root, .rmb { --rm-top: ${HOME_TOP}px !important; --safe-top: ${HOME_TOP}px !important; }` });
  const all = p.getByRole('button', { name: /^Show all/ }).first();
  if (await all.count()) { await all.click(); await pause(900); }
  return { ctx, p };
};
const shot = (p, frame) => p.screenshot({ path: `${out}/${frame}-${phaseArg}.png` });
/** The space above the bar: html's, body's, #root's and the board's root's top padding, margin and border (all 0 when
 *  the bar sits flush), and the header's offset into the page (0: nothing above it). */
const above = p => p.evaluate(() => {
  const h = document.querySelector('header');
  const els = { html: document.documentElement, body: document.body, root: document.getElementById('root'), board: h?.parentElement };
  const sum = {};
  for (const [k, el] of Object.entries(els)) {
    if (!el) continue;
    const c = getComputedStyle(el);
    sum[k] = [c.paddingTop, c.marginTop, c.borderTopWidth].map(v => parseFloat(v) || 0).reduce((a, x) => a + x, 0);
  }
  return { sum, headerInPage: Math.round(h.getBoundingClientRect().top + scrollY), headerPadTop: parseFloat(getComputedStyle(h).paddingTop) || 0 };
});
/** The phone's status bar drawn over the inset band (9:41, signal, battery) for the Home Screen frames, so the band reads
 *  as the status bar it is on a real iPhone. Drawn after the checks' points, never in the way of a tap. */
const statusBar = (p, theme) => p.evaluate(([top, ink]) => {
  const bar = document.createElement('div');
  bar.setAttribute('data-fake-status', '');
  bar.style.cssText = `position:fixed;inset:0 0 auto 0;height:${top}px;z-index:2147483647;pointer-events:none;display:flex;align-items:center;justify-content:space-between;padding:12px 30px 0 44px;box-sizing:border-box;color:${ink};font:600 17px -apple-system,system-ui,sans-serif`;
  bar.innerHTML = `<span>9:41</span><span style="display:inline-flex;gap:6px;align-items:center"><svg width="18" height="12" viewBox="0 0 18 12" fill="${ink}"><rect x="0" y="8" width="3" height="4" rx="1"/><rect x="5" y="5" width="3" height="7" rx="1"/><rect x="10" y="2.5" width="3" height="9.5" rx="1"/><rect x="15" y="0" width="3" height="12" rx="1"/></svg><svg width="27" height="13" viewBox="0 0 27 13"><rect x="0.5" y="0.5" width="23" height="12" rx="3.5" fill="none" stroke="${ink}" opacity="0.4"/><rect x="2" y="2" width="18" height="9" rx="2" fill="${ink}"/><rect x="25" y="4.5" width="1.5" height="4" rx="0.75" fill="${ink}" opacity="0.4"/></svg></span>`;
  document.body.appendChild(bar);
}, [HOME_TOP, theme === 'dark' ? '#fff' : '#000']);

try {
  for (const [w, h, home] of [[1440, 900, false], [402, 874, false], [402, 874, true]]) for (const theme of ['dark', 'light']) {
    const phone = w < 600, name = phone ? (home ? 'phone-home' : 'phone') : 'desktop', tag = `${name} ${theme}`;
    const rmTop = home ? HOME_TOP : 0;
    const { ctx, p } = await open(w, h, theme, home);
    // unscrolled: nothing above the bar but the inset (the status bar), no doubled inset, no padding or margin above it
    await p.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' })); await pause(400);
    const t = await geometry(p), a = await above(p);
    log(`${tag} top: ${JSON.stringify(t)} above: ${JSON.stringify(a)}`);
    must(t.headerTop === 0 && a.headerInPage === 0, `${tag}: unscrolled, the header starts at the page's top (header ${t.headerTop}, in page ${a.headerInPage})`);
    must(Object.values(a.sum).every(v => v === 0), `${tag}: no padding, margin or border above the header (html, body, #root, the board's root: ${JSON.stringify(a.sum)})`);
    must(a.headerPadTop === rmTop && t.barTop === rmTop, `${tag}: the only space above the bar is the inset, once (header padding ${a.headerPadTop}, bar top ${t.barTop}, inset ${rmTop})`);
    if (home) await statusBar(p, theme);
    await shot(p, `${name}-${theme}-top`);
    await scrollDown(p);
    const g = await geometry(p);
    log(`${tag}: ${JSON.stringify(g)}`);
    must(g.scrollY >= SCROLL - 2, `${tag}: the page scrolled ${SCROLL} px (it's long enough)`);
    must(g.barTop === rmTop, `${tag}: the bar is at the top${phone ? ' under the status-bar strip' : ''} after scrolling (bar top ${g.barTop}, want ${rmTop})`);
    must(g.onTop, `${tag}: the bar is on top at its middle (the cards pass under it)`);
    must(/^rgb\(/.test(g.bg) || /, 1\)$/.test(g.bg), `${tag}: the bar's ground is opaque (${g.bg})`);
    if (!phone) must(g.border === '1px', `${tag}: the bar keeps its bottom border`);
    await shot(p, `${name}-${theme}-scrolled`);
    // the phone: Your work spread runs past 800 px, so the pills pin further down: scrolled 400 px past where they pin
    if (phone) {
      await p.evaluate(() => { const r = document.querySelector('[data-pills]').getBoundingClientRect(); window.scrollTo({ top: scrollY + r.top + 400, behavior: 'instant' }); });
      await pause(500);
      const k = await geometry(p);
      log(`${tag} pinned: ${JSON.stringify(k)}`);
      must(k.pillsTop !== null && Math.abs(k.pillsTop - k.barBottom) <= 1 && k.barTop === rmTop, `${tag}: the pills pin right under the bar (pills ${k.pillsTop}, bar bottom ${k.barBottom})`);
      await shot(p, `${name}-${theme}-pills`);
    }

    if (theme === 'dark' && !home) {
      for (const [menu, frame] of [['notify', 'bell'], ['usage', 'usage']]) {
        await scrollDown(p);
        const pop = await popover(p, menu);
        log(`${tag} ${frame}: ${JSON.stringify(pop)}`);
        must(pop && pop.panelTop !== null && pop.buttonTop >= 0 && pop.panelTop >= pop.buttonTop && pop.panelTop < h / 2 && pop.scrollY >= SCROLL - 2,
          `${tag}: the ${frame === 'bell' ? "bell's" : "usage ring's"} pop-over opens under its button after scrolling`);
        await shot(p, `${name}-${theme}-${frame}`);
        await closeAll(p);
      }
      if (phone) {
        await scrollDown(p);
        await p.locator('[data-menu-button]').tap(); await pause(1200);
        const m = await p.evaluate(() => {
          const x = document.querySelector('[data-menu-close]')?.getBoundingClientRect();
          return { closeTop: x ? Math.round(x.top) : null, closeLeft: x ? Math.round(x.left) : null, scrollY: Math.round(scrollY) };
        });
        log(`${tag} menu: ${JSON.stringify(m)} (bar ${g.barTop}-${g.barBottom})`);
        must(m.closeTop !== null && m.closeTop >= g.barTop && m.closeTop < g.barBottom, `${tag}: the menu opens after scrolling with its X on the bar's menu button`);
        await shot(p, `${name}-${theme}-menu`);
        await closeAll(p);
      }
      await scrollDown(p);
      await p.evaluate(id => dispatchEvent(new CustomEvent('rm-open', { detail: id })), D.id); await pause(1200);
      const d = await p.evaluate(() => {
        const h = document.querySelector('header'), r = h.getBoundingClientRect();
        const top = document.elementFromPoint(innerWidth / 2, r.bottom - 4);
        return { dialog: !!document.querySelector('[role="dialog"]'), headerOnTop: h.contains(top) };
      });
      must(d.dialog && !d.headerOnTop, `${tag}: a dialog sits above the pinned bar`);
      await shot(p, `${name}-${theme}-dialog`);
      await closeAll(p);
    }
    await ctx.close();
  }
} finally {
  await b.close(); server.close();
}
for (const e of errors) log(`FAIL page error: ${e}`);
fs.writeFileSync(path.join(out, `results-${phaseArg}.txt`), lines.join('\n') + '\n');
process.exit(lines.some(l => l.startsWith('FAIL')) ? 1 : 0);
