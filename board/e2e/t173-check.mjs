#!/usr/bin/env node
// T173: the board survives a bad connection. Against the fixture server (fixture-server.mjs), through a TCP proxy this
// script runs (so the link can be cut under the browser: refused, or dropped with the sockets left hanging), at 402 px
// as a Home Screen app stand-in (touch, an iPhone's agent, navigator.standalone) and at 1440, the two at once:
//   - each cut for T173_CUT_MS (default 130 s): offline (the browser knows), aborted (every connection reset), dropped
//     (connections accepted and never answered, the open ones gone silent: a Wi-Fi to cellular switch) and a slow 3G
//     throttle. Throughout: never blank, the board kept, no reload, and (after 5 s; 12 s dropped) "Offline, reconnecting…" in the
//     header. Then the network back: the line gone and a change made meanwhile on the board, within 10 s;
//   - an answer sent offline says it didn't go through, the card comes back, the words stay; a task queued while the
//     link is aborted the same, its text still in the + window's Task tab (T259, T541);
//   - a relaunch with the network down (a new page, offline, then with every connection reset) shows the offline
//     page (T958: its cause and fix) with Retry, never a white page, and loads the board by itself when the network is back.
// Captures into <out> (<viewport>-<step>.png). Prints PASS or FAIL per check; exits 1 on any FAIL. With --before (main's
// build), the same steps for the before captures: its results are reported, not counted. On the PC only:
//   node e2e/t173-check.mjs <fixture base url> <out> [--before]
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { openAdd, closeAdd, sendOf } from './add-menu.mjs';
import { show } from './flow-lib.mjs';

const base = new URL(process.argv[2] ?? 'http://localhost:4791/');
const out = process.argv[3] ?? 'out/t173';
const before = process.argv.includes('--before');
const CUT = Number(process.env.T173_CUT_MS || 130_000);
const LIVE_MS = 10_000;
fs.mkdirSync(out, { recursive: true });
const exe = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser', '/snap/bin/chromium', '/usr/bin/google-chrome'].find(p => p && fs.existsSync(p));
const pause = ms => new Promise(r => setTimeout(r, ms));
const results = [];
const check = (name, ok, got) => { const line = `${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : ': ' + JSON.stringify(got)}`; results.push(line); console.log(line); };
const note = line => { results.push(`NOTE ${line}`); console.log(`NOTE ${line}`); };
/** An action straight to the fixture (not through the proxy): the board changes while the page is cut off. */
const change = text => fetch(new URL('/api/action', base), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'task', text }) }); // T541: a task, shown in Queued (Project view)

/**
 * A TCP proxy in front of the fixture: `up` forwards; `abort` resets every connection, open or new (a fetch fails at
 * once); `dropped` accepts new ones and never answers, and the open ones go silent, both ways, for good (they stay
 * dead after the link is back, as a socket does when the phone's address changes).
 */
function proxy(target) {
  let mode = 'up';
  const pairs = new Set();
  const server = net.createServer(c => {
    c.on('error', () => {});
    if (mode === 'abort') { c.resetAndDestroy(); return; }
    if (mode === 'dropped') return; // accepted, never answered
    const u = net.connect(Number(target.port), '127.0.0.1');
    const pair = { c, u, dead: false };
    pairs.add(pair);
    u.on('error', () => {});
    c.on('data', d => { if (!pair.dead) u.write(d); });
    u.on('data', d => { if (!pair.dead) c.write(d); });
    c.on('close', () => { pairs.delete(pair); u.destroy(); });
    u.on('close', () => { if (!pair.dead) { pairs.delete(pair); c.destroy(); } });
  });
  return new Promise(res => server.listen(0, '127.0.0.1', () => res({
    port: server.address().port,
    set(m) {
      mode = m;
      if (m === 'abort') for (const p of pairs) { p.c.resetAndDestroy(); p.u.destroy(); pairs.delete(p); }
      if (m === 'dropped') for (const p of pairs) { p.dead = true; pairs.delete(p); }
    },
    close: () => server.close(),
  })));
}

const VIEWPORTS = {
  402: { viewport: { width: 402, height: 874 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true,
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1 (t173-check)' },
  1440: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 },
};

async function run(b, vp) {
  const prox = await proxy(base);
  const url = `http://localhost:${prox.port}/`;
  const tag = s => `${vp} ${s}`;
  const ctx = await b.newContext(VIEWPORTS[vp]);
  // the Home Screen app stand-in: navigator.standalone, and display-mode: standalone where the browser can emulate it
  if (vp === '402') await ctx.addInitScript(() => { try { Object.defineProperty(navigator, 'standalone', { get: () => true }); } catch {} });
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', e => errors.push(e.message));
  const cdp = await ctx.newCDPSession(p);
  if (vp === '402') await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'display-mode', value: 'standalone' }] }).catch(() => {});
  const shot = (page, name) => page.screenshot({ path: path.join(out, `${vp}-${name}.png`) }).catch(() => {});
  const text = (page = p) => page.evaluate(() => document.body?.innerText.trim() ?? '').catch(() => '');
  const all = (page = p) => page.evaluate(() => document.body?.textContent ?? '').catch(() => '');
  /** blank: no text, or the browser's own error page (on a Home Screen app that's a white page) */
  const blank = async (page = p) => page.url().startsWith('chrome-error') || (await text(page)).length === 0;
  const kept = async () => !(await blank()) && (await text()).includes('Build and Deploy');
  const line = () => p.locator('[data-offline]').first().isVisible().catch(() => false);
  const reloaded = () => p.evaluate(() => window.__t173 !== 1).catch(() => true);
  const net = async (mode, on) => {
    if (mode === 'offline') await ctx.setOffline(on);
    else if (mode === 'slow3g') await cdp.send('Network.emulateNetworkConditions', on ? { offline: false, latency: 2000, downloadThroughput: 50 * 1024, uploadThroughput: 50 * 1024 } : { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    else prox.set(on ? mode : 'up');
  };

  await p.goto(url, { waitUntil: 'networkidle' }); await show(p, 'Kanban');
  await pause(1500);
  // the service worker in charge of the page before anything's cut (it claims the page on activation)
  const sw = await p.evaluate(async () => { if (!('serviceWorker' in navigator)) return false; await navigator.serviceWorker.ready; for (let i = 0; i < 50 && !navigator.serviceWorker.controller; i++) await new Promise(r => setTimeout(r, 100)); return !!navigator.serviceWorker.controller; }).catch(() => false);
  check(tag('the service worker controls the page'), sw, sw);
  await shot(p, 'start');

  // the cuts
  for (const mode of ['offline', 'abort', 'dropped', 'slow3g']) {
    await p.evaluate(() => { window.__t173 = 1; });
    const t0 = Date.now();
    await net(mode, true);
    // dropped: the browser can't tell until the socket's been silent (SILENT_MS 8 s) and the line's 3 s more: from 12 s
    const lineFrom = mode === 'dropped' ? 12_000 : 5000;
    let alwaysKept = true, lineAt5 = null, lineLater = true;
    const shots = new Map([[5_000, '5s'], [60_000, '60s'], [CUT - 1000, 'end']]);
    while (Date.now() - t0 < CUT) {
      await pause(1000);
      const t = Date.now() - t0;
      if (!(await kept())) alwaysKept = false;
      if (t >= lineFrom && lineAt5 === null) lineAt5 = await line();
      if (t >= lineFrom && mode !== 'slow3g' && !(await line())) lineLater = false;
      for (const [at, name] of shots) if (t >= at) { await shot(p, `${mode}-${name}`); shots.delete(at); }
    }
    check(tag(`${mode}: ${Math.round(CUT / 1000)} s cut, never blank and the board kept`), alwaysKept, await text().then(s => s.slice(0, 100)));
    if (mode !== 'slow3g') check(tag(`${mode}: "Offline, reconnecting…" in the header from ${lineFrom / 1000} s on`), lineAt5 === true && lineLater, { lineAt5, lineLater });
    else note(tag(`slow3g: the offline line at 5 s: ${lineAt5}`));
    // meanwhile the board changed; the network back
    const word = `Back after ${mode} at ${vp}`;
    await change(word);
    await net(mode, false);
    const t1 = Date.now();
    let live = null;
    while (Date.now() - t1 < 30_000) {
      if ((await all()).includes(word) && !(await line())) { live = Date.now() - t1; break; }
      await pause(250);
    }
    check(tag(`${mode}: back: the line gone and the change in, within ${LIVE_MS / 1000} s (${live === null ? 'not in 30 s' : (live / 1000).toFixed(1) + ' s'})`), live !== null && live <= LIVE_MS, live);
    check(tag(`${mode}: no reload`), !(await reloaded()), null);
    await shot(p, `${mode}-back`);
  }

  // an answer sent offline: it says so, the card comes back, the words stay
  { const id = vp === '402' ? 'D13' : 'D12';
    await p.goto(new URL(`?open=${id}`, url).href, { waitUntil: 'networkidle' }); await pause(1500);
    const dialog = p.getByRole('dialog');
    const opened = (await dialog.count()) > 0;
    check(tag(`${id}'s dialog opens`), opened, null);
    if (opened) {
      await dialog.locator('textarea').first().fill('Keep these words');
      await net('offline', true); await pause(500);
      await dialog.getByRole('button', { name: 'Send', exact: true }).click().catch(() => {}); await pause(1500);
      const alert = await p.locator('[data-lost]').first().innerText().catch(() => '');
      await shot(p, 'answer-offline');
      check(tag(`an answer sent offline says it didn't go through`), alert.includes(`Your answer to ${id} didn't go through`), alert);
      const draft = await p.evaluate(k => localStorage.getItem(k), `ringmaster.draft.sample-app.${id}`);
      check(tag('…the words are kept'), draft === 'Keep these words', draft);
      check(tag('…and the card is still in Your work'), (await p.locator(`[data-stack-card="${id}"]`).count()) > 0, null);
      await p.keyboard.press('Escape').catch(() => {}); await pause(600);
      await net('offline', false); await pause(3000);
      await p.locator('[data-lost]').getByRole('button', { name: 'Dismiss' }).click().catch(() => {}); await pause(500);
      check(tag('…Dismiss puts the line away'), (await p.locator('[data-lost]').count()) === 0, null);
    } }

  // a task queued while every connection is reset: it says so, the text waits in the + window's Task tab (T259; T541:
  // the new shape's + holds Task and Ask, a new idea starts from the Ideas list)
  { await prox.set('abort');
    await openAdd(p, 'task').catch(() => {});
    const field = p.locator('#add-task-text');
    await field.fill('A task the network lost').catch(() => {});
    await sendOf(p, 'task').click().catch(() => {}); await pause(1500);
    const alert = await p.locator('[data-lost]').first().innerText().catch(() => '');
    await shot(p, 'task-aborted');
    check(tag('a task queued with the link aborted says it didn\'t go through'), alert.includes("Your new task didn't go through"), alert);
    await openAdd(p, 'task').catch(() => {});
    const kept = await field.inputValue().catch(() => '');
    check(tag('…and its text is still in the Task tab'), kept === 'A task the network lost', kept);
    await closeAdd(p).catch(() => {});
    prox.set('up'); await pause(3000); }

  // relaunches with the network down: a new page, as the Home Screen app opens one
  for (const mode of ['offline', 'abort']) {
    await net(mode, true);
    const q = await ctx.newPage();
    await q.goto(url, { timeout: 20_000 }).catch(() => {}); await pause(2000);
    const t = await text(q);
    await shot(q, `relaunch-${mode}`);
    check(tag(`relaunch, ${mode}: not blank`), !(await blank(q)), [q.url(), t.slice(0, 80)]);
    check(tag(`relaunch, ${mode}: the offline page with Retry`), t.includes('Ringmaster isn’t running on this computer') && (await q.getByRole('button', { name: 'Retry' }).count()) === 1, t.slice(0, 120));
    await q.getByRole('button', { name: 'Retry' }).click({ timeout: 2000 }).catch(() => {}); await pause(2000);
    check(tag(`relaunch, ${mode}: Retry while still down: the same page, not blank`), !(await blank(q)) && (await text(q)).includes('Ringmaster isn’t running on this computer'), (await text(q)).slice(0, 80));
    await net(mode, false);
    const t1 = Date.now();
    let back = null;
    while (Date.now() - t1 < 30_000) { if ((await text(q)).includes('Build and Deploy')) { back = Date.now() - t1; break; } await pause(250); }
    await shot(q, `relaunch-${mode}-back`);
    check(tag(`relaunch, ${mode}: the board loads by itself once the network's back (${back === null ? 'not in 30 s' : (back / 1000).toFixed(1) + ' s'})`), back !== null && back <= LIVE_MS, back);
    await q.close();
  }

  check(tag('no uncaught errors on the page'), errors.length === 0, errors.slice(0, 3));
  await ctx.close();
  prox.close();
}

const b = await chromium.launch({ executablePath: exe, headless: true });
try {
  await Promise.all(Object.keys(VIEWPORTS).map(vp => run(b, vp).catch(e => check(`${vp}: the run finished`, false, String(e)))));
} finally {
  await b.close();
}
const failed = results.filter(r => r.startsWith('FAIL')).length;
console.log(`${before ? 'before (main): ' : ''}${results.filter(r => r.startsWith('PASS')).length} passed, ${failed} failed`);
process.exit(failed && !before ? 1 : 0);
