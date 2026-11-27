#!/usr/bin/env node
// T170: Deploy on the newest release (Releases > Earlier releases): the green Deploy, its confirm naming the command,
// Deploying…, Deployed <day> with Deploy again, Deploy failed: <why> with the button back; an older version's Deployed;
// and no Deploy at all when the project names no deploy command. The fixture state with Releases.deploy set.
//   node e2e/t170-capture.mjs <out> <dist>
// At 402 x 874 (touch) and 1440 x 900, light and dark. Lines into <out>/results.txt; exits non-zero on a FAIL (a state
// not shown as it should be, the page wider than the screen at 402) or a page error.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { accept } from '../../core/board/ws.mjs';

const [outArg, distArg] = process.argv.slice(2);
if (!outArg || !distArg) { console.error('usage: t170-capture.mjs <out> <dist>'); process.exit(2); }
const out = path.resolve(outArg), dist = path.resolve(distArg);
fs.mkdirSync(out, { recursive: true });
const here = path.dirname(new URL(import.meta.url).pathname);
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };

const raw = JSON.parse(fs.readFileSync(path.join(here, 'fixture', 'state.json'), 'utf8'));
const shift = Date.now() - Date.parse(raw.recordedAt);
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
const moved = v => (typeof v === 'string' && ISO.test(v) ? new Date(Date.parse(v) + shift).toISOString() : Array.isArray(v) ? v.map(moved) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, moved(x)])) : v);
const base = moved(raw);
const releases = JSON.parse(fs.readFileSync(path.join(here, 'fixture', 'releases.json'), 'utf8')).base;
const COMMAND = 'git checkout v0.3.1 && vercel deploy --prod';
const ago = d => new Date(Date.now() - d * 86400e3).toISOString();
const older = { 'v0.3.0': { deployedAt: ago(6) } };
// each state: its name, Releases.deploy, and what the newest release's deploy should show
const STATES = [
  ['button', { next: { version: 'v0.3.1', command: COMMAND }, versions: older }, { step: 'ask', button: 'Deploy' }],
  ['deploying', { next: { version: 'v0.3.1', command: COMMAND }, versions: { ...older, 'v0.3.1': { deploying: ago(0) } } }, { step: 'deploying', button: null, text: /Deploying v0\.3\.1/ }],
  ['deployed', { next: { version: 'v0.3.1', command: COMMAND }, versions: { ...older, 'v0.3.1': { deployedAt: ago(0) } } }, { step: 'ask', button: 'Deploy again', text: /Deployed / }],
  ['failed', { next: { version: 'v0.3.1', command: COMMAND }, versions: { ...older, 'v0.3.1': { deployedAt: ago(1), deployFailed: { at: ago(0), why: 'vercel: not logged in (run vercel login on the laptop)' } } } }, { step: 'ask', button: 'Deploy again', text: /Deploy failed: vercel: not logged in/ }],
  ['none', null, null],
];
const stateOf = deploy => ({ ...base, releases: { ...releases, deploy } });

const serve = async dist => {
  let current = null;
  const sockets = new Set();
  const server = http.createServer((req, res) => {
    const p = new URL(req.url, 'http://x').pathname;
    if (p === '/api/state') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify(current)); }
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
  });
  await new Promise(r => server.once('listening', r));
  return {
    server, url: `http://127.0.0.1:${server.address().port}/`,
    set: s => { current = s; for (const c of sockets) c.send(JSON.stringify({ type: 'state', state: s })); },
  };
};

const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const lines = [], errors = [], pause = ms => new Promise(r => setTimeout(r, ms));
const log = l => { lines.push(l); console.log(l); };
let failed = false;
const fail = l => { failed = true; log('FAIL ' + l); };

const look = p => p.evaluate(() => {
  const el = document.querySelector('[data-deploy="v0.3.1"]');
  return {
    step: el?.getAttribute('data-deploy-step') ?? null,
    buttons: el ? [...el.querySelectorAll('button')].map(b => b.textContent.trim()) : [],
    text: el?.textContent ?? '',
    // the confirm's command: one block on its own line (a single client rect, starting at the left edge of the row)
    command: (() => { const c = el?.querySelector('[data-deploy-command]'); if (!c) return null; const r = c.getClientRects(); return r.length === 1 && Math.abs(r[0].left - el.getBoundingClientRect().left) < 2; })(),
    older: document.querySelector('[data-deploy="v0.3.0"]')?.textContent ?? null,
    any: document.querySelectorAll('[data-deploy]').length,
    wide: document.documentElement.scrollWidth > innerWidth,
  };
});

const b = await chromium.launch({ executablePath: exe, headless: true });
const srv = await serve(dist);
try {
  for (const [w, h] of [[402, 874], [1440, 900]]) for (const theme of ['light', 'dark']) {
    srv.set(stateOf(STATES[0][1]));
    const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, ...(w < 600 ? { isMobile: true, hasTouch: true } : {}), colorScheme: theme });
    const p = await ctx.newPage();
    p.on('pageerror', e => errors.push(`${w} ${theme}: ${e.message}`));
    await p.goto(`${srv.url}?tab=done&mode=${theme}`, { waitUntil: 'networkidle' });
    await pause(1200);
    await p.getByText(/Earlier releases/).click(); await pause(900);
    const shot = async name => { const el = await p.$('[data-deploy="v0.3.1"]'); if (el) await el.scrollIntoViewIfNeeded(); await pause(300); await p.screenshot({ path: `${out}/${w}-${theme}-${name}.png` }); };
    for (const [name, deploy, want] of STATES) {
      srv.set(stateOf(deploy)); await pause(900);
      const m = await look(p);
      const tag = `${w} ${theme} ${name}`;
      log(`${tag}: step ${m.step}, buttons [${m.buttons.join(', ')}], "${m.text}"; v0.3.0 "${m.older ?? '-'}"${m.wide ? ' WIDE' : ''}`);
      if (m.wide) fail(`${tag}: the page is wider than the screen`);
      if (!want) { if (m.any) fail(`${tag}: a deploy shows with no deploy command`); }
      else {
        if (m.step !== want.step) fail(`${tag}: step ${m.step}, wanted ${want.step}`);
        if ((m.buttons[0] ?? null) !== want.button) fail(`${tag}: button ${m.buttons[0]}, wanted ${want.button}`);
        if (want.text && !want.text.test(m.text)) fail(`${tag}: text "${m.text}"`);
        if (!/^Deployed /.test(m.older ?? '') || /Deploy(?! *ed)/.test((m.older ?? '').replace(/^Deployed/, ''))) fail(`${tag}: v0.3.0 shows "${m.older}" (wanted Deployed, no button)`);
      }
      await shot(name);
      if (name === 'button') {
        await p.click('[data-deploy="v0.3.1"] [data-deploy-open]'); await pause(700);
        const c = await look(p);
        log(`${tag} confirm: step ${c.step}, buttons [${c.buttons.join(', ')}], "${c.text}"`);
        if (c.step !== 'confirm' || c.buttons.join(',') !== 'Deploy,Cancel' || !c.text.includes(`Deploy v0.3.1? This runs:${COMMAND}`) || !c.command) fail(`${tag} confirm: not as asked`);
        await shot('confirm');
        await p.click('[data-deploy="v0.3.1"] button:has-text("Cancel")'); await pause(700);
        if ((await look(p)).step !== 'ask') fail(`${tag}: Cancel didn't go back`);
      }
    }
    await ctx.close();
  }
} finally { srv.server.close(); await b.close(); }
for (const e of errors) fail(`page error ${e}`);
fs.writeFileSync(path.join(out, 'results.txt'), lines.join('\n') + '\n');
process.exit(failed ? 1 : 0);
