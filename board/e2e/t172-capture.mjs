#!/usr/bin/env node
// T172: Restart anyway for a stuck PM. The fixture board with T171's alarm (W-pm-prompt) and a pulse whose PM vitals carry
// `stuck` (core/board/pm.mjs); the fixture server answers POST /api/action's pm-restart-force (first refusing, as a pid
// that isn't the PM's would, then taking it) and pushes the forced restart's steps as pulses, as the board server does.
//   node e2e/t172-capture.mjs <out> <dist>
// At 402 x 874 (touch) and 1440 x 900, light and dark, shots of: stuck (the vitals' red Restart anyway beside the alarm
// card), confirm-vitals (its confirmation), alarm (the alarm's dialog with Restart anyway), confirm (from the alarm),
// refused (said in the alarm's dialog), ending, opening (no PM: not running), done (Fresh PM opened). Lines into
// <out>/results.txt; exits non-zero on a FAIL (a step not shown or not reading as asked, the page wider than the screen
// at 402) or a page error.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { accept } from '../../core/board/ws.mjs';

const [outArg, distArg] = process.argv.slice(2);
if (!outArg || !distArg) { console.error('usage: t172-capture.mjs <out> <dist>'); process.exit(2); }
const out = path.resolve(outArg), dist = path.resolve(distArg);
fs.mkdirSync(out, { recursive: true });
const here = path.dirname(new URL(import.meta.url).pathname);
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };

const raw = JSON.parse(fs.readFileSync(path.join(here, 'fixture', 'state.json'), 'utf8'));
const shift = Date.now() - Date.parse(raw.recordedAt);
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
const moved = v => (typeof v === 'string' && ISO.test(v) ? new Date(Date.parse(v) + shift).toISOString() : Array.isArray(v) ? v.map(moved) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, moved(x)])) : v);
const base = moved(raw);
const t0 = Date.now(), pressed = new Date(t0).toISOString();
const hhmm = ms => new Date(ms).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
const TITLE = 'pm-sample-app stuck 7 min at a question: "Deploy which build to the site?"';
const ALARM = {
  id: 'W-pm-prompt', title: TITLE,
  what: `pm-sample-app has been waiting at a question dialog in its window for 7 min (since ${hhmm(t0 - 7 * 60_000)}), waiting on a question: "Deploy which build to the site? v0.16.0 was tagged but never deployed". Until it's answered the PM sees nothing: not the doorbell, not your answers on the board, not members' reports. Answer it in its window (or press Esc), and tell it to put the question on the board with ringmaster ask.`,
  commands: [], snooze: 'pm-sample-app prompt 1', auto: 'watchdog',
};
const stateOf = alarm => ({ ...base, watch: { ...base.watch, runs: [...(alarm ? [ALARM] : []), ...(base.watch?.runs ?? [])] } });
const REFUSAL = "pid 4242 doesn't look like the PM's Claude (claude --name pm-sample-app in ~/Projects/sample-app), so the board won't end it: end it in its window";
const STUCK = { state: 'waiting', since: t0 - 7 * 60_000, tokens: 188_000, cost: 3.41, stuck: { why: 'prompt', since: t0 - 7 * 60_000, what: 'a question: "Deploy which build to the site?"', dialog: true, handoffAt: t0 - 95 * 60_000 } };
const step = (s, pm) => ({ ...pm, restart: { at: pressed, updated: new Date().toISOString(), step: s, forced: true } });
const PMS = {
  stuck: () => STUCK,
  ending: () => step('ending', { ...STUCK, stuck: undefined }),
  opening: () => step('opening', { state: 'down', since: t0, tokens: null, cost: null }),
  done: () => step('done', { state: 'idle', since: Date.now(), tokens: 24_000, cost: 0.04, compactions: 0 }),
};

const serve = async dist => {
  let current = null, pm = null, refuse = true;
  const sockets = new Set();
  const live = () => JSON.stringify({ type: 'pulse', live: { at: Math.round(Date.now() / 1000), trees: {}, sessions: {}, pm } });
  const server = http.createServer((req, res) => {
    const p = new URL(req.url, 'http://x').pathname;
    const json = v => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(v)); };
    if (p === '/api/state') return json(current);
    if (p === '/api/action' && req.method === 'POST') {
      let body = '';
      req.on('data', d => { body += d; });
      req.on('end', () => {
        const a = JSON.parse(body || '{}');
        actions.push(a.kind);
        if (a.kind !== 'pm-restart-force') return json({ ok: true, state: current });
        json(refuse ? { ok: false, error: REFUSAL, state: current } : { ok: true, state: current });
      });
      return;
    }
    if (p.startsWith('/api/')) { res.writeHead(404); return res.end(); }
    const f = path.join(dist, decodeURIComponent(p).replace(/^\/$/, '/index.html'));
    if (!f.startsWith(dist) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
  }).listen(0, '127.0.0.1');
  server.on('upgrade', (req, socket) => {
    const c = new URL(req.url, 'http://x').pathname === '/api/live' ? accept(req, socket) : null;
    if (!c) return socket.destroy();
    sockets.add(c); c.onClose(() => sockets.delete(c));
    c.send(JSON.stringify({ type: 'state', state: current }));
    if (pm) c.send(live());
  });
  await new Promise(r => server.once('listening', r));
  return {
    server, url: `http://127.0.0.1:${server.address().port}/`,
    set: s => { current = s; for (const c of sockets) c.send(JSON.stringify({ type: 'state', state: s })); },
    pulse: v => { pm = v; for (const c of sockets) c.send(live()); },
    refuse: v => { refuse = v; },
  };
};
const actions = [];

const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const lines = [], errors = [], pause = ms => new Promise(r => setTimeout(r, ms));
const log = l => { lines.push(l); console.log(l); };
let failed = false;
const fail = l => { failed = true; log('FAIL ' + l); };

const look = p => p.evaluate(() => {
  const vis = el => !!el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
  const title = [...document.querySelectorAll('[data-card-title]')].find(t => t.textContent.startsWith('pm-sample-app stuck'));
  const head = document.querySelector('[data-pm-head]');
  const offer = head?.querySelector('[data-pm-restart="force"] .pm-restart-icon[data-stuck]');
  const dialogs = [...document.querySelectorAll('[role="dialog"]')].filter(vis).map(d => d.textContent.replace(/\s+/g, ' ').trim());
  return {
    card: !!title, offer: vis(offer) ? offer.textContent : null, offerColor: offer ? getComputedStyle(offer).color : null,
    head: head?.textContent.replace(/\s+/g, ' ').trim() ?? null, headH: head ? Math.round(head.getBoundingClientRect().height) : 0,
    step: head?.querySelector('[data-pm-restart="running"], [data-pm-restart="done"], [data-pm-restart="stopped"]')?.textContent ?? null,
    dialogs, refused: document.querySelector('[data-force-refused]')?.textContent ?? null,
    wide: document.documentElement.scrollWidth > innerWidth,
  };
});

const b = await chromium.launch({ executablePath: exe, headless: true });
const srv = await serve(dist);
try {
  for (const [w, h] of [[402, 874], [1440, 900]]) for (const theme of ['light', 'dark']) {
    srv.set(stateOf(true)); srv.pulse(PMS.stuck()); srv.refuse(true);
    const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, ...(w < 600 ? { isMobile: true, hasTouch: true } : {}), colorScheme: theme });
    const p = await ctx.newPage();
    p.on('pageerror', e => errors.push(`${w} ${theme}: ${e.message}`));
    await p.goto(`${srv.url}?mode=${theme}`, { waitUntil: 'networkidle' });
    await pause(1200);
    const tag = n => `${w} ${theme} ${n}`;
    const shot = async (n, m) => {
      log(`${tag(n)}: head "${m.head}" (${m.headH}px); step ${m.step === null ? '-' : `"${m.step}"`}; dialogs ${JSON.stringify(m.dialogs)}${m.refused ? `; refused "${m.refused}"` : ''}${m.wide ? ' WIDE' : ''}`);
      if (m.wide) fail(`${tag(n)}: the page is wider than the screen`);
      // the PM's head stays one line (T172 review: at 402 the ring wrapped under the time, beside Restart anyway)
      if (m.headH > 36) fail(`${tag(n)}: the PM's head is ${m.headH}px tall, more than one line`);
      // at 402 the PM's strip is below the fold: in view for the shots without a dialog
      if (!m.dialogs.length) await p.locator('[data-pm-head]').scrollIntoViewIfNeeded().catch(() => {});
      await p.screenshot({ path: `${out}/${w}-${theme}-${n}.png`, fullPage: false });
    };
    const confirmIn = () => p.locator('[role="dialog"]').filter({ hasText: 'Restart the PM anyway?' });
    const confirmButton = () => confirmIn().getByRole('button', { name: 'Restart anyway', exact: true }).last();
    const tap = async l => (w < 600 ? l.tap() : l.click());

    let m = await look(p);
    await shot('stuck', m);
    if (!m.card) fail(`${tag('stuck')}: no alarm card for the stuck PM`);
    if (m.offer !== 'Restart anyway') fail(`${tag('stuck')}: the vitals don't offer Restart anyway (${m.offer})`);

    // from the vitals: the confirmation, then Cancel
    await tap(p.locator('[data-pm-head] [data-pm-restart="force"] .pm-restart-icon'));
    await pause(700);
    m = await look(p);
    await shot('confirm-vitals', m);
    const said = d => d.includes('Restart the PM anyway?') && d.includes('Lost:') && d.includes('Deploy which build');
    if (!m.dialogs.some(said)) fail(`${tag('confirm-vitals')}: no confirmation naming the dialog and what is lost`);
    await tap(confirmIn().getByRole('button', { name: 'Cancel' }).last());
    await pause(700);

    // from the alarm's card: its dialog, Restart anyway, the confirmation, a refusal said in the dialog
    await tap(p.locator('[data-card-title]', { hasText: 'pm-sample-app stuck' }).first());
    await pause(800);
    m = await look(p);
    await shot('alarm', m);
    if (!m.dialogs.some(d => d.includes(TITLE) && d.includes('Restart anyway'))) fail(`${tag('alarm')}: the alarm's dialog has no Restart anyway`);
    await tap(p.locator('[role="dialog"]').filter({ hasText: TITLE }).getByRole('button', { name: 'Restart anyway', exact: true }));
    await pause(800);
    m = await look(p);
    await shot('confirm', m);
    if (!m.dialogs.some(said)) fail(`${tag('confirm')}: no confirmation from the alarm`);
    await tap(confirmButton());
    await pause(900);
    m = await look(p);
    await shot('refused', m);
    if (!(m.refused ?? '').includes("doesn't look like the PM's Claude")) fail(`${tag('refused')}: the refusal isn't said in the alarm's dialog`);

    // taken: the dialog closes, the steps show in the vitals
    srv.refuse(false);
    await tap(p.locator('[role="dialog"]').filter({ hasText: TITLE }).getByRole('button', { name: 'Restart anyway', exact: true }));
    await pause(800);
    await tap(confirmButton());
    await pause(400);
    srv.pulse(PMS.ending());
    await pause(900);
    m = await look(p);
    await shot('ending', m);
    if (m.dialogs.some(d => d.includes(TITLE) || d.includes('Restart the PM anyway?'))) fail(`${tag('ending')}: a dialog is still open once taken`);
    if (!/Ending/.test(m.step ?? '')) fail(`${tag('ending')}: the vitals don't say Ending…`);
    srv.set(stateOf(false)); srv.pulse(PMS.opening());
    await pause(900);
    m = await look(p);
    await shot('opening', m);
    if (!/Opening/.test(m.step ?? '')) fail(`${tag('opening')}: the vitals don't say Opening…`);
    if (w > 600 && !/not running/i.test(m.head ?? '')) fail(`${tag('opening')}: the vitals don't say not running between PMs`);
    srv.pulse(PMS.done());
    await pause(900);
    m = await look(p);
    await shot('done', m);
    if (!/Fresh PM opened|Restarted/.test(m.step ?? '')) fail(`${tag('done')}: the vitals don't say a fresh PM opened`);
    await ctx.close();
  }
} finally { srv.server.close(); await b.close(); }
const forced = actions.filter(a => a === 'pm-restart-force').length;
log(`actions: ${forced} pm-restart-force (want 8: refused then taken, 4 runs)${actions.length !== forced ? `, others ${actions.filter(a => a !== 'pm-restart-force').join(' ')}` : ''}`);
if (forced !== 8) fail(`${forced} pm-restart-force actions, not 8`);
for (const e of errors) fail(`page error ${e}`);
fs.writeFileSync(path.join(out, 'results.txt'), lines.join('\n') + '\n');
process.exit(failed ? 1 : 0);
