#!/usr/bin/env node
// T251: New task above New idea (in Ideas' column, outside Ideas' collapse), its Add task dialog, and Make a task beside
// Make an idea on an answered question. The same script makes the before (main's page) and the after:
//   node e2e/t251-capture.mjs <out> <dist> [before|after]
// The fixture's state patched in memory with two questions: Q7 answered (its dialog shows the actions), Q8 waiting.
// Frames, at 1440 x 900 (desktop) and 402 x 874 (an iPhone's user agent, touch), light and dark:
//   left-<desktop|phone>-<theme>-open   the left column, Ideas open
//   left-<desktop|phone>-<theme>-shut   the same, Ideas shut (its chevron): New task stays
//   question-<desktop|phone>-<theme>    Q7's dialog: Make an idea and Make a task
//   add-task-<desktop|phone>-<theme>    (after only: main has no New task) the Add task dialog opened from New task
// Checks into <out>/results-<phase>.txt; `after` makes them FAIL lines, `before` only logs them. Exits non-zero on a FAIL
// or a page error.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { accept } from '../../core/board/ws.mjs';

const [outArg, distArg, phaseArg = 'after'] = process.argv.slice(2);
if (!outArg || !distArg) { console.error('usage: t251-capture.mjs <out> <dist> [before|after]'); process.exit(2); }
const out = path.resolve(outArg), dist = path.resolve(distArg), after = phaseArg === 'after';
fs.mkdirSync(out, { recursive: true });
const here = path.dirname(new URL(import.meta.url).pathname);
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };

const raw = JSON.parse(fs.readFileSync(path.join(here, 'fixture', 'state.json'), 'utf8'));
const shift = Date.now() - Date.parse(raw.recordedAt);
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
const moved = v => (typeof v === 'string' && ISO.test(v) ? new Date(Date.parse(v) + shift).toISOString() : Array.isArray(v) ? v.map(moved) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, moved(x)])) : v);
const state = moved(raw);
const ago = m => new Date(Date.now() - m * 60_000).toISOString();
state.questions = [
  { id: 'Q7', at: ago(50), text: 'Should the settings page split into tabs, or stay one long page?', answer: { at: ago(40), text: 'Split it: three tabs (Profile, Billing, Team). The long page is past 2,000 px on a phone, and Billing is the one people look for. Keep a URL per tab so links still land.' } },
  { id: 'Q8', at: ago(5), text: 'Is the offline banner worth keeping on desktop?' },
];

const server = http.createServer((req, res) => {
  const p = new URL(req.url, 'http://x');
  if (p.pathname === '/api/state') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify(state)); }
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
const b = await chromium.launch({ executablePath: exe, headless: true });

const ideasPill = async p => {
  const pill = p.locator('[data-pill]', { hasText: /Ideas/ }).first();
  if (await pill.count()) { await pill.tap(); await pause(900); }
};
const open = async (w, h, theme, shut) => {
  const phone = w < 600;
  const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, colorScheme: theme, ...(phone ? { isMobile: true, hasTouch: true, userAgent: IPHONE } : {}) });
  // Ideas shut through its chevron's own memory (useCollapsed), so both pages start the same way
  await ctx.addInitScript(s => { try { if (s) localStorage.setItem('ringmaster:collapsed:ideas', '1'); else localStorage.removeItem('ringmaster:collapsed:ideas'); } catch {} }, shut);
  const p = await ctx.newPage();
  p.on('pageerror', e => errors.push(`${w} ${theme}: ${e.message}`));
  await p.goto(`${base}?mode=${theme}`, { waitUntil: 'networkidle' });
  await p.locator('#rm-startup').waitFor({ state: 'detached', timeout: 20000 }).catch(() => {});
  await p.evaluate(() => document.fonts.ready); await pause(1400);
  if (phone) await ideasPill(p); // the phone: the Ideas pill brings its column in
  return { ctx, p };
};
const shot = (p, frame) => p.screenshot({ path: `${out}/${frame}-${phaseArg}.png` });
/** The left column's ways in, top to bottom: each NewButton's label and box. */
const waysIn = p => p.evaluate(() => [...document.querySelectorAll('button')].filter(x => /^New (task|idea|question)$/.test(x.textContent.trim()))
  .map(x => { const r = x.getBoundingClientRect(); return { label: x.textContent.trim(), top: Math.round(r.top), left: Math.round(r.left), right: Math.round(r.right), visible: r.width > 0 && r.height > 0 }; }));

try {
  for (const [w, h] of [[1440, 900], [402, 874]]) for (const theme of ['light', 'dark']) {
    const phone = w < 600, name = phone ? 'phone' : 'desktop', tag = `${name} ${theme}`;
    for (const shut of [false, true]) {
      const { ctx, p } = await open(w, h, theme, shut);
      const ways = await waysIn(p);
      log(`${tag} ${shut ? 'shut' : 'open'}: ${JSON.stringify(ways)}`);
      const task = ways.find(x => x.label === 'New task'), idea = ways.find(x => x.label === 'New idea');
      must(!!task?.visible && task.left >= 0 && task.right <= w, `${tag}, Ideas ${shut ? 'shut' : 'open'}: New task is on screen`);
      if (!shut) must(!!task && !!idea && task.top < idea.top, `${tag}: New task sits above New idea`);
      else must(!idea?.visible, `${tag}: Ideas shut hides New idea, not New task`);
      await shot(p, `left-${name}-${theme}-${shut ? 'shut' : 'open'}`);
      if (!shut && task) {
        await p.getByRole('button', { name: 'New task', exact: true }).first().click(); await pause(1200);
        const d = await p.evaluate(() => {
          const dl = [...document.querySelectorAll('[role="dialog"]')].pop(); if (!dl) return null;
          const r = dl.getBoundingClientRect(), q = [...dl.querySelectorAll('button')].find(x => x.textContent.trim() === 'Queue');
          const qr = q?.getBoundingClientRect();
          return { title: dl.textContent.slice(0, 40), left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), bottom: Math.round(r.bottom), queue: qr ? { bottom: Math.round(qr.bottom), right: Math.round(qr.right) } : null, w: innerWidth, h: innerHeight };
        });
        log(`${tag} add task: ${JSON.stringify(d)}`);
        must(!!d && /Add task/.test(d.title) && !!d.queue, `${tag}: New task opens Add task, its button Queue`);
        must(!!d && d.left >= 0 && d.right <= d.w && !!d.queue && d.queue.bottom <= d.h && d.queue.right <= d.w, `${tag}: the dialog and its Queue button fit the screen`);
        await shot(p, `add-task-${name}-${theme}`);
        await p.keyboard.press('Escape'); await pause(700);
      }
      if (!shut) {
        // Q7's dialog: its actions
        if (phone) await ideasPill(p);
        const card = p.getByRole('button', { name: /^Q7:/ }).first();
        await card.scrollIntoViewIfNeeded().catch(() => {}); await card.click(); await pause(1200);
        // the answered question's actions, the ones on screen
        const acts = await p.evaluate(() => [...document.querySelectorAll('[data-question-actions="answered"] button')]
          .filter(x => { const r = x.getBoundingClientRect(); return r.width > 0 && r.height > 0; }).map(x => x.textContent.trim()));
        log(`${tag} Q7 actions: ${JSON.stringify(acts)}`);
        must(!!acts && acts.includes('Make an idea') && acts.includes('Make a task'), `${tag}: an answered question shows Make an idea and Make a task`);
        await shot(p, `question-${name}-${theme}`);
      }
      await ctx.close();
    }
  }
} finally {
  await b.close(); server.close();
}
for (const e of errors) log(`FAIL page error: ${e}`);
fs.writeFileSync(path.join(out, `results-${phaseArg}.txt`), lines.join('\n') + '\n');
process.exit(lines.some(l => l.startsWith('FAIL')) ? 1 : 0);
