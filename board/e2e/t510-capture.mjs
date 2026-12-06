#!/usr/bin/env node
// T510: each In progress card's one status line, on a snapshot of the live board's state (this tree's readState of the
// real project, written by the laptop; its times kept, the page's clock pinned to when it was read):
//   node e2e/t510-capture.mjs <out> <state.json> before=<main's dist> after=<this tree's dist>
// At 1440 x 900 and 390 x 844 (an iPhone's agent and touch), light and dark:
//   progress-<w>-<theme>-<label>.png   In progress: its head and every card (the phone's In progress pill pressed)
//   press-390-<theme>-after.png        the phone: a long press on the first card's status line shows it whole, its age unsplit
// Checks (after; PASS/FAIL lines): every card in In progress has one status line, its words the line the state gives
// (each card's printed), on one line, its words cut with an ellipsis and its age shown whole, its whole text as its title, muted at 4.5:1 or more; at least
// three kinds of line among the cards; on the phone a long press shows it whole and opens no dialog; no sideways
// scroll, no page errors. Before (main): no card has a status line (noted, not checked).
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { accept } from '../../core/board/ws.mjs';

const [outArg, stateArg, ...builds] = process.argv.slice(2);
if (!outArg || !stateArg || !builds.length) { console.error('usage: t510-capture.mjs <out> <state.json> <label>=<dist> ...'); process.exit(2); }
const out = path.resolve(outArg);
fs.mkdirSync(out, { recursive: true });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const state = JSON.parse(fs.readFileSync(path.resolve(stateArg), 'utf8'));
const NOW = state.at;

const serve = async dist => {
  const server = http.createServer((req, res) => {
    const p = new URL(req.url, 'http://x').pathname;
    if (p === '/api/state') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify(state)); }
    if (p.startsWith('/api/')) { res.writeHead(404); return res.end(); }
    const f = path.join(dist, decodeURIComponent(p).replace(/^\/$/, '/index.html'));
    if (!f.startsWith(dist) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
  }).listen(0, '127.0.0.1');
  server.on('upgrade', (req, socket) => {
    const c = new URL(req.url, 'http://x').pathname === '/api/live' ? accept(req, socket) : null;
    if (!c) return socket.destroy();
    c.send(JSON.stringify({ type: 'state', state }));
  });
  await new Promise(r => server.once('listening', r));
  return { server, url: `http://127.0.0.1:${server.address().port}/` };
};

const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const errors = [], pause = ms => new Promise(r => setTimeout(r, ms));
let failed = false;
const check = (ok, what) => { if (!ok) failed = true; console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); };
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';

// In progress's column (its head's words), and each card in it with its status line
const COLUMN = () => [...document.querySelectorAll('section.column')].find(s => /^\s*In progress/.test(s.querySelector('h2, h3, header')?.textContent ?? '') || s.getAttribute('aria-label') === 'In progress')
  ?? [...document.querySelectorAll('section')].find(s => s.querySelector('[data-alone], article.card') && /In progress/.test(s.textContent.slice(0, 40)));
const read = p => p.evaluate(`(${(COLUMN_SRC) => {
  const COLUMN = new Function('return (' + COLUMN_SRC + ')')();
  const rgb = c => (c.match(/[\d.]+/g) ?? []).map(Number);
  const lum = c => { const [r, g, b] = rgb(c).slice(0, 3).map(v => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
  const behind = el => { for (let e = el; e; e = e.parentElement) { const c = getComputedStyle(e).backgroundColor; if (rgb(c).length === 3 || rgb(c)[3] === 1) return c; } return 'rgb(255, 255, 255)'; };
  const col = COLUMN();
  const cards = [...(col?.querySelectorAll('article.card') ?? [])].map(a => {
    const l = a.querySelector('[data-status-line]');
    const cs = l && getComputedStyle(l), lead = l?.querySelector('.status-lead'), age = l?.querySelector('.status-age');
    const lr = l?.getBoundingClientRect(), ar = age?.getBoundingClientRect();
    return { id: a.dataset.id, line: l && { text: l.textContent, title: l.title, kind: l.dataset.statusLine, phase: l.dataset.phase,
      oneLine: l.clientHeight <= parseFloat(cs.lineHeight) * 1.2, ellipsis: !!lead && getComputedStyle(lead).textOverflow === 'ellipsis' && cs.whiteSpace === 'nowrap',
      cut: !!lead && lead.scrollWidth > lead.clientWidth,
      // its age (when it has one) shown whole, inside the line's box
      ageShown: !age || (ar.width > 0 && ar.right <= lr.right + 1 && ar.left >= lr.left - 1 && age.scrollWidth <= age.clientWidth + 1),
      ratio: ratio(cs.color, behind(l)) } };
  });
  return { found: !!col, cards, wide: document.documentElement.scrollWidth > innerWidth, dialogs: document.querySelectorAll('[role="dialog"]').length, cardIds: [...(col?.querySelectorAll('article.card') ?? [])].map(a => a.dataset.id).join(' ') };
}})(${JSON.stringify(COLUMN.toString())})`);

const b = await chromium.launch({ executablePath: exe, headless: true });
try {
  for (const arg of builds) {
    const [label, distArg] = arg.split('=');
    const srv = await serve(path.resolve(distArg));
    for (const [w, h] of [[1440, 900], [390, 844]]) for (const theme of ['light', 'dark']) {
      const phone = w < 600, tag = `${label} ${w} ${theme}`;
      const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, ...(phone ? { isMobile: true, hasTouch: true, userAgent: IPHONE } : {}), colorScheme: theme, reducedMotion: 'reduce' });
      await ctx.addInitScript(() => { try { localStorage.setItem('rm-started-open', '1'); } catch {} });
      const p = await ctx.newPage();
      await p.clock.setFixedTime(new Date(NOW));
      p.on('pageerror', e => errors.push(`${tag}: ${e.message}`));
      await p.goto(`${srv.url}?mode=${theme}`, { waitUntil: 'networkidle' });
      await pause(1600); // the phone's logo slides away first
      if (phone) { await p.getByRole('button', { name: /^In progress/ }).first().tap(); await pause(900); }
      const v = await read(p);
      check(v.found && v.cards.length > 0, `${tag}: In progress found, ${v.cards.length} cards`);
      if (label === 'after') {
        for (const c of v.cards) {
          console.log(`  ${tag} ${c.id}: ${c.line ? `[${c.line.kind}, ${c.line.phase}] ${c.line.text}` : '(no status line)'}`);
          check(!!c.line?.text, `${tag} ${c.id}: has a status line`);
          if (!c.line) continue;
          check(c.line.title === c.line.text, `${tag} ${c.id}: its whole text is its title`);
          check(c.line.oneLine && c.line.ellipsis, `${tag} ${c.id}: one line, its words cut with an ellipsis when long${c.line.cut ? ' (cut here)' : ''}`);
          check(c.line.ageShown, `${tag} ${c.id}: its age shown whole`);
          check(c.line.ratio >= 4.5, `${tag} ${c.id}: at ${c.line.ratio.toFixed(2)}:1`);
        }
        const kinds = new Set(v.cards.map(c => c.line?.text.replace(/\s·.*$/, '').replace(/^(eng\d+|des\d*|PM)$/, 'building')).filter(Boolean));
        check(kinds.size >= 3, `${tag}: ${kinds.size} kinds of line (${[...kinds].join(' | ')})`);
      } else console.log(`NOTE ${tag}: ${v.cards.filter(c => c.line).length} of ${v.cards.length} cards have a status line on main`);
      check(!v.wide, `${tag}: no sideways scroll`);
      // In progress, head and cards. The phone's columns page sideways in a snap strip, which a full-page shot resizes
      // back to its first page (Queued): the other columns are hidden for the shot, after every check above
      if (phone) {
        const only = await p.evaluate(`(() => { const c = (${COLUMN.toString()})(); for (const s of c.parentElement.children) if (s !== c) s.style.display = 'none'; c.scrollIntoView(); return /In progress/.test(c.textContent.slice(0, 40)); })()`);
        check(only, `${tag}: the shot's column is In progress`);
        await pause(300);
      }
      const clip = await p.evaluate(`(() => { const c = (${COLUMN.toString()})(); const r = c.getBoundingClientRect(); const y = Math.max(0, r.top + scrollY - 8); return { x: Math.max(0, r.left - 8), y, width: Math.min(innerWidth, r.right + 8) - Math.max(0, r.left - 8), height: Math.min(document.documentElement.scrollHeight, r.bottom + scrollY + 8) - y }; })()`);
      await p.screenshot({ path: `${out}/progress-${w}-${theme}-${label}.png`, clip, fullPage: true });
      if (phone && label === 'after') {
        const pressed = await read(p);
        // the first line cut short (its words don't fit), so the press shows a line wrapping; else the first line
        const cut = await p.evaluate(() => { const ls = [...document.querySelectorAll('section [data-status-line]')]; const l = ls.find(x => { const d = x.querySelector('.status-lead'); return d && d.scrollWidth > d.clientWidth; }) ?? ls[0]; l?.setAttribute('data-press', ''); return !!l?.querySelector('.status-lead') && l.querySelector('.status-lead').scrollWidth > l.querySelector('.status-lead').clientWidth; });
        const line = p.locator('section [data-status-line][data-press]');
        await line.scrollIntoViewIfNeeded();
        const box = await line.boundingBox();
        const cdp = await ctx.newCDPSession(p);
        const at = { x: box.x + 20, y: box.y + box.height / 2 };
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] });
        await pause(800);
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await pause(500);
        const full = await line.evaluate(l => ({ full: l.classList.contains('full'), wraps: l.clientHeight > parseFloat(getComputedStyle(l).lineHeight) * 1.2 || l.scrollWidth <= l.clientWidth,
          // an age never splits over two lines ("6 / min")
          ageWhole: [...l.querySelectorAll('.status-age')].every(a => new Set([...a.getClientRects()].map(r => Math.round(r.top))).size <= 1) }));
        const after = await read(p);
        check(full.full && full.wraps, `${tag}: a long press shows the line whole${cut ? ' (a cut line, now wrapped)' : ''}`);
        check(full.ageWhole, `${tag}: the whole line's age stays on one line`);
        // an opened card leaves its place empty (TapCard's morph) and adds a dialog
        check(after.dialogs === pressed.dialogs && after.cardIds === pressed.cardIds, `${tag}: the long press opens no dialog (dialogs ${pressed.dialogs} → ${after.dialogs}; cards ${after.cardIds})`);
        await p.locator('section article.card:has([data-status-line].full)').first().screenshot({ path: `${out}/press-${w}-${theme}-after.png` });
      }
      await ctx.close();
    }
    srv.server.close();
  }
} finally {
  await b.close();
}
for (const e of errors) check(false, `page error: ${e}`);
console.log(`t510-capture: ${failed ? 'FAILED' : 'all passed'}`);
process.exit(failed ? 1 : 0);
