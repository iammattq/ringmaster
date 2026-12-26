#!/usr/bin/env node
// T953's round trip at 402, dark, with a finger: a card opens its chat; a swipe back and another card pressed at once opens
// that one; back by the pill, the same card again; back, and the first. On the real board server (core/board/server.mjs)
// over a scratch project, and on the sample board as it is published.
//   node board/e2e/t953-live.mjs <board/dist> <board/dist-sample>   (board/e2e/t953-pc.sh live)
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';

const [dist, sample] = process.argv.slice(2).map(p => path.resolve(p)), root = path.resolve(new URL('../..', import.meta.url).pathname);
const pause = ms => new Promise(r => setTimeout(r, ms));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't953-live-')), repo = path.join(dir, 'proj');
const put = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === 'string' ? v : JSON.stringify(v, null, 2)); };
const data = (rel, v) => put(path.join(repo, '.ringmaster', rel), v), ago = m => new Date(Date.now() - m * 60_000).toISOString();
const ids = ['Q1', 'Q2', 'Q3', 'Q4', 'Q5', 'Q6'];
data('config.json', { name: 'proj' });
data('decisions.json', { decide: [], run: [], look: [] });
data('team-status.json', { updated: ago(0), people: [{ who: 'PM', now: 'Reading reports', since: ago(30), next: [] }], done: [] });
for (const f of ['next.json', 'todo.json', 'taken.json']) data(f, []);
data('ids.json', { last: { T: 60, Q: 400, F: 0, D: 0 }, queued: {}, done: {} });
data('questions.json', ids.map((id, i) => ({ id, at: ago(90 - i), text: `Bridge ${i + 1}: which one?`, brainstorm: true })));
data('question-answers.json', Object.fromEntries(ids.map((id, i) => [id, { at: ago(60 - i), text: Array(12).fill('Both bridges are drawn, and each has a side to it.').join('\n\n'), name: `Bridge ${i + 1}`, stand: 'Two to look at' }])));
data('question-read.json', {});
put(path.join(dir, 'machine.json'), { designer: 'Sam', projects: [repo] });

const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('RINGMASTER_') && k !== 'INVOCATION_ID'));
const srv = spawn('node', [path.join(root, 'core/board/server.mjs')], { env: { ...env, RINGMASTER_CONFIG: dir + '/machine.json', RINGMASTER_HARNESS: dir + '/h', RINGMASTER_STATE: dir + '/state', RINGMASTER_STATE_ROOT: dir + '/state', RINGMASTER_BOARD_PORT: '0', RINGMASTER_BOARD_DIST: dist }, stdio: ['ignore', 'pipe', 'inherit'] });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json', '.woff2': 'font/woff2' };
const still = http.createServer((q, r) => { const f = path.join(sample, new URL(q.url, 'http://x').pathname.replace(/\/$/, '/index.html')); fs.readFile(f, (e, b) => { r.writeHead(e ? 404 : 200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream' }); r.end(b); }); }).listen(0);
const browser = await chromium.launch({ executablePath: [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p)) });

async function trip(where, base) {
  const ctx = await browser.newContext({ viewport: { width: 402, height: 874 }, colorScheme: 'dark', isMobile: true, hasTouch: true }), p = await ctx.newPage(), cdp = await ctx.newCDPSession(p);
  p.setDefaultTimeout(15000);
  p.on('pageerror', e => { console.error('page error', where, e.message); process.exitCode = 1; });
  const touch = (type, x) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y: 420 }] });
  await p.goto(new URL('?mode=dark&tab=idea', base).href, { waitUntil: 'load' });
  await p.locator('#rm-startup').waitFor({ state: 'detached' }); await pause(1000);
  const list = async () => { await p.locator('[data-pill="Ideas"]').tap(); await pause(900); };
  const card = id => p.locator(`[data-ideas="active"] [data-id="${id}"] [data-opens]`);
  await list();
  const [one, two] = await p.locator('[data-ideas="active"] [data-id]').evaluateAll(els => els.map(e => e.dataset.id));
  const opened = async (id, how) => {
    await pause(1800);
    const at = await p.evaluate(() => { const s = document.querySelector('[data-strip]'); return [s.scrollLeft / s.clientWidth, document.querySelector('section[data-pane="chat"]')?.dataset.idea]; });
    assert.deepEqual(at, [1, id], `${where}: ${how}`);
    console.log(`ok   ${where}: ${how} → ${id}'s chat`);
  };
  await card(one).tap(); await opened(one, 'a card');
  await touch('touchStart', 60); for (let x = 76; x <= 300; x += 16) { await touch('touchMove', x); await pause(16); } await touch('touchEnd');
  const [x, y] = await card(two).evaluate(e => { const r = e.getBoundingClientRect(); return [r.left + 40, r.top + 20]; });
  await p.touchscreen.tap(Math.max(4, x), y); await opened(two, 'a swipe back and another card at once');
  await list(); await card(two).tap(); await opened(two, 'back by the pill, the same card');
  await list(); await card(one).tap(); await opened(one, 'back by the pill, another card');
  await ctx.close();
}
try {
  const live = await new Promise((res, rej) => { let said = ''; srv.stdout.on('data', d => { said += d; const port = /localhost:(\d+)/.exec(said)?.[1]; if (port) res(`http://localhost:${port}/`); }); srv.once('exit', () => rej(new Error('server exited: ' + said))); });
  const ended = await Promise.allSettled([trip('the real server', live), trip('the sample board', `http://localhost:${still.address().port}/`)]);
  for (const r of ended) if (r.status === 'rejected') { process.exitCode = 1; console.error('FAIL', r.reason.message.split('\n').slice(0, 8).join(' | ')); }
} finally { await browser.close(); srv.kill(); still.close(); fs.rmSync(dir, { recursive: true, force: true }); }
