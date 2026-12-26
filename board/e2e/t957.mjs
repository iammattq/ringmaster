// T957: each phone is approved once. Run from board/ on the PC (t957-pc.sh, which builds the board).
//   node e2e/t957.mjs [frames]     <frame>-<width>-<mode>-after.png into HEAVY_OUT; [frames], a regular expression on the
//                                  name, takes those alone; every check still runs
//   node e2e/t957.mjs '' <root>    the befores of bar and menu alone, from main's tree at <root>
// The real board server and the real `ringmaster phone`; Tailscale is a stand-in: a CLI that says the board is served, and
// an https proxy that passes requests on as `tailscale serve` does, its headers with them. The browser finds the tailnet
// name at that proxy, so the pages, cookies, socket and service worker are a phone's own. Each phone is a fresh profile.
// frames: not-approved, code-refused (the page a device gets), settings, settings-remove, bar and menu (the ways in).
import assert from 'node:assert/strict';
import { execFile, execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import { promisify } from 'node:util';
import { chromium, devices as kinds } from 'playwright-core';

const only = new RegExp(process.argv[2] ?? ''), out = process.env.HEAVY_OUT, repo = path.resolve('..'), main = process.argv[3], root = main ?? repo;
const HOST = 'laptop.example-tail.ts.net', REMOTE = `https://${HOST}`;
const tmp = fs.realpathSync.native(fs.mkdtempSync('/tmp/t957-'));
const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(RINGMASTER|GIT)_/.test(k)));
const servers = [], browsers = [];
const put = (f, v, mode) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === 'string' ? v : JSON.stringify(v), { mode }); };
const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));

execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', `/CN=${HOST}`, '-addext', `subjectAltName=DNS:${HOST}`, '-keyout', `${tmp}/key.pem`, '-out', `${tmp}/cert.pem`], { stdio: 'ignore' });
const tls = { key: fs.readFileSync(`${tmp}/key.pem`), cert: fs.readFileSync(`${tmp}/cert.pem`) };

/** A computer of its own: its board, tailscale serve's stand-in, and a browser that finds its tailnet name there. */
async function computer(name) {
  const at = `${tmp}/${name}`, state = `${at}/state`, config = `${at}/machine.json`, project = `${at}/pottery-shop`;
  put(`${project}/.ringmaster/config.json`, { name: 'pottery-shop' });
  put(`${project}/.ringmaster/team-status.json`, { updated: 'x', people: [], done: [] });
  put(config, { designer: 'Sam', computer: 'studio', projects: [project], remoteHost: HOST, tailscale: { cli: `${at}/tailscale` } }, 0o600);
  const env = { ...clean, HOME: at, RINGMASTER_CONFIG: config, RINGMASTER_HARNESS: `${at}/h`, RINGMASTER_STATE: state, RINGMASTER_STATE_ROOT: state, RINGMASTER_CLAUDE_SESSIONS: `${at}/sessions`,
    RINGMASTER_BOARD_PORT: '0', RINGMASTER_BOARD_DIST: `${root}/board/dist`, RINGMASTER_NOTIFY: 'off', RINGMASTER_ASKER: 'off', RINGMASTER_USAGE_DIR: `${at}/usage` };
  const server = spawn(process.execPath, [`${root}/core/board/server.mjs`], { cwd: at, env, stdio: ['ignore', 'pipe', 'inherit'] });
  servers.push(server);
  const port = await new Promise((ok, no) => {
    let t = '';
    server.stdout.on('data', d => { t += d; const m = /http:\/\/localhost:(\d+)/.exec(t); if (m) ok(Number(m[1])); });
    server.on('exit', c => no(new Error('board exited ' + c + ' ' + t)));
  });
  put(`${at}/tailscale`, `#!/bin/sh
case "$1 $2" in
  "status --json") echo '${JSON.stringify({ BackendState: 'Running', Self: { DNSName: HOST + '.' } })}' ;;
  "serve status") echo '${JSON.stringify({ TCP: { 443: { HTTPS: true } }, Web: { [`${HOST}:443`]: { Handlers: { '/': { Proxy: `http://127.0.0.1:${port}` } } } } })}' ;;
  *) exit 64 ;;
esac
`, 0o755);
  const on = req => ({ host: '127.0.0.1', port, path: req.url, method: req.method, headers: { ...req.headers, 'x-forwarded-for': '100.64.0.2', 'x-forwarded-host': HOST, 'x-forwarded-proto': 'https', 'tailscale-user-login': 'sam@example.com' } });
  const proxy = https.createServer(tls, (req, res) => {
    const r = http.request(on(req), a => { res.writeHead(a.statusCode, a.headers); a.pipe(res); });
    r.on('error', () => res.destroy());
    req.pipe(r);
  });
  proxy.on('upgrade', (req, socket) => {
    const r = http.request(on(req));
    r.on('upgrade', (a, s) => {
      socket.write(`HTTP/1.1 101 Switching Protocols\r\n${Object.entries(a.headers).map(([k, v]) => `${k}: ${v}\r\n`).join('')}\r\n`);
      for (const x of [s, socket]) x.on('error', () => { s.destroy(); socket.destroy(); });
      s.pipe(socket).pipe(s);
    });
    r.on('response', a => { socket.end(`HTTP/1.1 ${a.statusCode} No\r\n\r\n`); });
    r.on('error', () => socket.destroy());
    r.end();
  });
  await new Promise(r => proxy.listen(0, '127.0.0.1', r));
  servers.push({ stop: () => { proxy.closeAllConnections(); proxy.close(); } });
  const browser = await chromium.launch({ executablePath, args: [`--host-resolver-rules=MAP ${HOST}:443 127.0.0.1:${proxy.address().port}`, '--ignore-certificate-errors'] });
  browsers.push(browser);
  /** Runs `ringmaster phone`; the code it printed. */
  const phone = async () => {
    const { stdout } = await promisify(execFile)(`${repo}/bin/ringmaster`, ['phone'], { env: { ...env, RINGMASTER_BOARD_PORT: String(port), RINGMASTER_OS: 'linux' } });
    const code = /^code (\w{4}-\w{4})$/m.exec(stdout);
    assert.ok(code, `ringmaster phone shows a code: ${stdout}`);
    return code[1];
  };
  return { browser, state, local: `http://localhost:${port}`, phone };
}

/** A device's own profile, nothing in it but the mode the board was left in. */
async function profile(browser, width, mode) {
  const { defaultBrowserType, ...iPhone } = kinds['iPhone 13'];
  const ctx = await browser.newContext({ ...(width < 500 ? { ...iPhone, viewport: { width, height: 844 } } : { viewport: { width, height: 900 } }), deviceScaleFactor: 2, colorScheme: mode, reducedMotion: 'reduce', ignoreHTTPSErrors: true });
  await ctx.addInitScript(m => { try { localStorage.setItem('theme', m); } catch {} }, mode);
  const p = await ctx.newPage();
  p.setDefaultTimeout(20_000);
  p.on('pageerror', e => { console.error('page error', width, mode, e.message); process.exitCode = 1; });
  return p;
}
async function shot(p, frame, width, mode) {
  await p.evaluate(() => document.fonts.ready);
  const [wide, view, dark] = await p.evaluate(() => [document.documentElement.scrollWidth, innerWidth, document.documentElement.classList.contains('dark')]);
  assert.ok(wide <= view, `${frame} ${width}: nothing runs off the side (${wide} in ${view})`);
  assert.equal(dark, mode === 'dark', `${frame} ${width} is ${mode}`);
  if (!only.test(`${frame}-${width}-${mode}`)) return;
  await p.waitForTimeout(500);
  await p.screenshot({ path: `${out}/${frame}-${width}-${mode}-${main ? 'before' : 'after'}.png`, animations: 'disabled', caret: 'hide' });
}
const refused = p => p.locator('main[data-pair-page]'), row = p => p.locator('.settings [data-device]');
const board = async p => { await p.waitForSelector('#rm-startup', { state: 'detached' }); await p.locator('header').first().waitFor(); };
const status = (p, url) => p.evaluate(u => fetch(u).then(r => r.status), url);
const thumbs = async (l) => { for (const b of await l.all()) assert.ok((await b.boundingBox()).height >= 44, 'a thumb’s size'); };
async function settings(p, narrow) {
  if (narrow) { await p.locator('[data-menu-button]').click(); await p.locator('[data-menu-row="settings"]').click(); await p.locator('[data-menu-overlay]').waitFor({ state: 'detached' }); }
  else await p.getByRole('button', { name: 'Settings' }).click();
  await row(p).first().waitFor();
}

/** The two screens that were there before, with the way to Settings in them now: the desktop's bar and the phone's menu. */
async function waysIn(q, w, m) {
  if (w > 500) return shot(q, 'bar', w, m);
  await q.locator('[data-menu-button]').click();
  await q.locator('[data-menu-row="version"]').waitFor();
  await shot(q, 'menu', w, m);
  await q.locator('[data-menu-close]').click();
  await q.locator('[data-menu-overlay]').waitFor({ state: 'detached' });
}
async function befores() {
  const c = await computer('main');
  await Promise.all([390, 1440].map(async w => {
    const q = await profile(c.browser, w, 'dark');
    await q.goto(w < 500 ? REMOTE : c.local);
    await board(q);
    await waysIn(q, w, 'dark');
  }));
}

async function pictures() {
  const c = await computer('pictures');
  const all = [390, 1440].flatMap(w => ['light', 'dark'].map(m => [w, m]));
  await Promise.all(all.map(async ([w, m]) => {
    const p = await profile(c.browser, w, m);
    await p.goto(REMOTE + '/');
    await refused(p).waitFor();
    await shot(p, 'not-approved', w, m);
    if (w < 500) await thumbs(p.locator('main button, main input'));
    if (w < 500 && m === 'dark') { await p.fill('#code', 'ABCD-EFGH'); await p.locator('form button').click(); await p.locator('#error:not([hidden])').waitFor(); await shot(p, 'code-refused', w, m); }
    await p.context().close();
  }));
  // the phone that looks is approved for real; the rows beside it are written in
  const p = await profile(c.browser, 390, 'light');
  await p.goto(`${REMOTE}/pair#${(await c.phone()).replace('-', '')}`);
  await board(p);
  const cookies = await p.context().cookies(), file = `${c.state}/.devices/devices.json`, was = JSON.parse(fs.readFileSync(file, 'utf8'));
  put(file, [{ id: 'a1', hash: 'a'.repeat(64), name: 'Android phone, Chrome', added: '2026-11-22T12:00:00Z', seen: '2026-12-12T12:00:00Z' }, ...was, { id: 'a2', hash: 'b'.repeat(64), name: 'iPhone', added: '2026-12-12T12:00:00Z', seen: new Date().toISOString() }]);
  await p.context().close();
  await Promise.all(all.map(async ([w, m]) => {
    const q = await profile(c.browser, w, m), narrow = w < 500;
    if (narrow) await q.context().addCookies(cookies);
    await q.goto(narrow ? REMOTE : c.local);
    await board(q);
    if (m === 'dark') await waysIn(q, w, m);
    await settings(q, narrow);
    assert.equal(await row(q).count(), 3);
    const heights = () => row(q).evaluateAll(l => l.map(e => Math.round(e.getBoundingClientRect().height)));
    const tall = await heights();
    console.log('settings rows', w, m, tall.join());
    await shot(q, 'settings', w, m);
    if (m === 'light') {
      await row(q).nth(1).getByRole('button').click();
      if (narrow) await thumbs(row(q).nth(1).getByRole('button'));
      await shot(q, 'settings-remove', w, m);
      assert.deepEqual(await heights(), tall, 'no row moves when it asks');
    }
    await q.context().close();
  }));
}

async function roundTrip() {
  const c = await computer('trip'), say = t => console.log('round trip:', t);
  const code = await c.phone();
  const a = await profile(c.browser, 390, 'dark');
  await a.goto(REMOTE + '/');
  await refused(a).waitFor();
  assert.deepEqual([await status(a, '/api/state'), await status(a, '/api/version'), await status(a, '/sw.js')], [403, 403, 403]);
  say('a fresh phone gets the page that says it isn’t approved, and 403 from the API');

  const live = a.waitForEvent('websocket').then(ws => ws.waitForEvent('framereceived'));
  live.catch(() => {}); // awaited below, after what may fail first
  await a.goto(`${REMOTE}/pair#${code.replace('-', '')}`);
  await board(a);
  assert.equal(new URL(a.url()).pathname, '/');
  assert.equal(await status(a, '/api/state'), 200);
  assert.ok(!(await a.evaluate(() => document.cookie)).includes('ringmaster'), 'no script reads the cookie');
  await live;
  say('the code in the address approves it: it lands on the board, whose own live socket gets its updates');

  // the service worker: its script and its own requests carry the cookie, so notifications sign up and Silence still works
  const starts = a.context().serviceWorkers()[0] ?? a.context().waitForEvent('serviceworker');
  await a.evaluate(async () => { await navigator.serviceWorker.register('/sw.js'); await navigator.serviceWorker.ready; });
  assert.equal(await (await starts).evaluate(() => fetch('/api/version').then(r => r.status)), 200);
  say('the service worker is installed, and its own request to the board is let in');

  const b = await profile(c.browser, 390, 'dark');
  await b.goto(`${REMOTE}/pair#${code.replace('-', '')}`);
  await b.locator('#error:not([hidden])').waitFor();
  say(`a second phone is refused with the same code: “${await b.locator('#error').textContent()}”`);
  assert.equal(await status(b, '/api/state'), 403);
  await b.fill('#code', (await c.phone()).toLowerCase());
  await b.locator('form button').click();
  await board(b);
  say('and let in with a new one, typed');

  const desk = await profile(c.browser, 1440, 'dark');
  await desk.goto(c.local);
  await board(desk);
  await settings(desk, false);
  assert.equal(await row(desk).count(), 2);
  await row(desk).first().getByRole('button').click();
  await row(desk).first().getByRole('button', { name: /now$/ }).click();
  await refused(a).waitFor();
  assert.deepEqual([await status(a, '/api/state'), await status(b, '/api/state')], [403, 200]);
  await a.goto(REMOTE + '/');
  await refused(a).waitFor();
  say('removed on the computer, the first phone’s open board turns into the refusal by itself, also past its service worker; the second stays');

  await settings(b, true);
  await row(b).first().getByRole('button').click();
  await row(b).first().getByRole('button', { name: /now$/ }).click();
  await refused(b).waitFor();
  assert.equal(await status(b, '/api/state'), 403);
  await b.goto(`${REMOTE}/pair#${(await c.phone()).replace('-', '')}`);
  await board(b);
  say('the second removes itself, is refused, and comes back with a new code');
  await desk.reload();
  await board(desk);
  say('localhost asked for nothing throughout');
}

try {
  // each says how it went by itself: one that fails doesn't cut the other short
  for (const r of await Promise.allSettled(main ? [befores()] : [pictures(), roundTrip()])) if (r.status === 'rejected') { process.exitCode = 1; console.error('FAILED', r.reason.stack); }
} finally {
  for (const b of browsers) await b.close().catch(e => console.error('browser close:', e.message));
  for (const s of servers) { if (s.stop) { s.stop(); continue; } if (s.exitCode === null && s.signalCode === null) { s.removeAllListeners('exit'); await new Promise(r => { s.once('exit', r); s.kill(); }); } }
  fs.rmSync(tmp, { recursive: true, force: true });
}
