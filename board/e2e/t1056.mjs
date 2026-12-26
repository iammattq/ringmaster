// T1056: Settings' Add a computer, which leads with Ringmaster's installer. Run from board/ on the PC (t1056-pc.sh, which
// builds the board).
//   node e2e/t1056.mjs [frames]     <frame>-<width>-<mode>-after.png into HEAVY_OUT; [frames], a regular expression on the
//                                   name, takes those alone; every check still runs
//   node e2e/t1056.mjs '' <root>    the same page as main's tree at <root> has it: before
// The real board server, with stand-ins as in t991.mjs: Tailscale's CLI, `ssh -G`, the line made for this board, and the
// passkey check, since the keys' file is root's own.
// frames: add, add-other (the line made for this board), add-mac; whole pages, scrolled out.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { chromium, devices as kinds } from 'playwright-core';
import { joinLine } from '../../core/join/line.mjs';

const only = new RegExp(process.argv[2] ?? ''), out = process.env.HEAVY_OUT, main = process.argv[3], root = main ?? path.resolve('..');
const HOST = 'studio.example-tail.ts.net', LINE = joinLine({ commit: '0123456789abcdef'.repeat(3).slice(0, 40), sum: '0123456789abcdef'.repeat(4), host: HOST, key: `ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAI${'Example'.repeat(6)}0` });
const tmp = fs.realpathSync.native(fs.mkdtempSync('/tmp/t1056-'));
const put = (f, v, mode) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === 'string' ? v : JSON.stringify(v), { mode }); };
const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(RINGMASTER|GIT|HEAVY)_/.test(k)));
const at = f => `${tmp}/${f}`, stops = [];

async function board() {
  for (const p of ['pottery-shop', 'field-notes']) {
    put(at(`${p}/.ringmaster/config.json`), { name: p, ...(p === 'field-notes' && { ios: { scheme: 'FieldNotes' } }) });
    put(at(`${p}/.ringmaster/team-status.json`), { updated: 'x', people: [], done: [] });
  }
  put(at('machine.json'), { designer: 'Sam', computer: 'studio', pc: 'pc', mac: 'mac', projects: [at('pottery-shop'), at('field-notes')], remoteHost: HOST, tailscale: { cli: at('tailscale') } }, 0o600);
  const pc = net.createServer(c => c.on('error', () => {}));
  await new Promise(r => pc.listen(0, '127.0.0.1', r));
  stops.push(() => pc.close());
  put(at('ssh'), `#!/bin/sh\necho hostname 127.0.0.1\ncase "$2" in pc) echo port ${pc.address().port} ;; *) echo port 1 ;; esac\n`, 0o755);
  const device = (id, name, added, seen) => ({ id, hash: id.repeat(32), name, added, seen });
  put(at('state/.devices/devices.json'), [device('a1', 'iPhone, Safari', '2026-12-12T12:00:00Z', new Date().toISOString())], 0o600);
  const server = spawn(process.execPath, [`${root}/core/board/server.mjs`], { cwd: tmp, stdio: ['ignore', 'pipe', 'inherit'], env: { ...clean, HOME: tmp, RINGMASTER_CONFIG: at('machine.json'), RINGMASTER_HARNESS: at('h'), RINGMASTER_STATE: at('state'), RINGMASTER_STATE_ROOT: at('state'),
    RINGMASTER_CLAUDE_SESSIONS: at('sessions'), RINGMASTER_USAGE_DIR: at('usage'), RINGMASTER_BOARD_PORT: '0', RINGMASTER_BOARD_DIST: `${root}/board/dist`, RINGMASTER_NOTIFY: 'off', RINGMASTER_ASKER: 'off', HEAVY_SSH: at('ssh'), HEAVY_LOCK_DIR: at('locks') } });
  stops.push(() => new Promise(r => { server.removeAllListeners('exit'); if (server.exitCode !== null) return r(); server.once('exit', r); server.kill(); }));
  const port = await new Promise((ok, no) => {
    let t = '';
    server.stdout.on('data', d => { t += d; const m = /http:\/\/localhost:(\d+)/.exec(t); if (m) ok(Number(m[1])); });
    server.on('exit', c => no(new Error('board exited ' + c + ' ' + t)));
  });
  put(at('tailscale'), `#!/bin/sh
case "$1 $2" in
  "status --json") echo '${JSON.stringify({ BackendState: 'Running', Self: { DNSName: HOST + '.' } })}' ;;
  "serve status") echo '${JSON.stringify({ TCP: { 443: { HTTPS: true } }, Web: { [`${HOST}:443`]: { Handlers: { '/': { Proxy: `http://127.0.0.1:${port}` } } } } })}' ;;
  *) exit 64 ;;
esac
`, 0o755);
  return { url: `http://localhost:${port}` };
}

async function shot(p, frame, w, m) {
  await p.evaluate(() => document.fonts.ready);
  const [wide, view, dark] = await p.evaluate(() => { const s = document.querySelector('.settings'); return [s.scrollWidth, s.clientWidth, document.documentElement.classList.contains('dark')]; });
  assert.ok(wide <= view, `${frame} ${w}: nothing runs off the side (${wide} in ${view})`);
  assert.equal(dark, m === 'dark', `${frame} ${w} is ${m}`);
  if (w < 500) for (const b of await p.locator('.settings main button:visible').all()) { const box = await b.boundingBox(); if (box.height < 44) console.log('under 44 px:', frame, await b.textContent() || await b.getAttribute('aria-label'), Math.round(box.height)); }
  if (w < 500 && !main) for (const b of await p.locator('#join-system button').all()) { const { height } = await b.boundingBox(); assert.ok(height >= 44, `${frame} ${w}: Linux and Mac are at least 44 px high (${height})`); }
  if (!only.test(`${frame}-${w}-${m}`)) return;
  // the screen scrolls by itself: the window is made as tall as what's in it
  const { width, height } = p.viewportSize(), tall = await p.evaluate(() => {
    const s = document.querySelector('.settings'), top = s.querySelector('main');
    top.style.paddingTop = getComputedStyle(top).paddingTop; // a share of the window's height, which must not grow with it
    return s.scrollHeight;
  });
  await p.setViewportSize({ width, height: Math.max(height, tall) });
  await p.waitForTimeout(400);
  await p.screenshot({ path: `${out}/${frame}-${w}-${m}-${main ? 'before' : 'after'}.png`, animations: 'disabled', caret: 'hide' });
  await p.setViewportSize({ width, height });
  await p.evaluate(() => { document.querySelector('.settings main').style.paddingTop = ''; });
}
/** A page with Settings open, as it is with a passkey saved too. */
async function settings(browser, url, w, m) {
  const { defaultBrowserType, ...iPhone } = kinds['iPhone 13'];
  let asked = 0;
  const ctx = await browser.newContext({ ...(w < 500 ? { ...iPhone, viewport: { width: w, height: 844 } } : { viewport: { width: w, height: 900 } }), deviceScaleFactor: 2, colorScheme: m, reducedMotion: 'reduce' });
  await ctx.addInitScript(t => { try { localStorage.setItem('theme', t); } catch {} }, m);
  await ctx.route(/\/api\/computers(\?|$)/, async r => {
    if (r.request().url().includes('line=')) { asked++; return r.fulfill({ json: { ok: true, line: LINE } }); }
    const got = await r.fetch(), j = await got.json();
    j.checks = j.checks.map(c => (c.id === 'passkey' ? { id: c.id, ok: true } : c));
    return r.fulfill({ response: got, json: j });
  });
  const p = await ctx.newPage();
  p.setDefaultTimeout(20_000);
  p.on('pageerror', e => { console.error('page error', w, m, e.message); process.exitCode = 1; });
  await p.goto(url);
  await p.waitForSelector('#rm-startup', { state: 'detached' });
  if (w < 500) { await p.locator('[data-menu-button]').click(); await p.locator('[data-menu-row="settings"]').click(); await p.locator('[data-menu-overlay]').waitFor({ state: 'detached' }); }
  else await p.getByRole('button', { name: 'Settings' }).click();
  await p.locator('.settings').getByText('iPhone, Safari').first().waitFor();
  await p.getByRole('button', { name: 'Add a computer' }).click();
  await p.getByRole('heading', { name: 'Add a computer', level: 1 }).waitFor();
  return { p, asked: () => asked };
}

let browser;
try {
  const { url } = await board();
  browser = await chromium.launch({ executablePath });
  const each = f => Promise.all([402, 1440].flatMap(w => ['light', 'dark'].map(m => f(w, m))));
  await each(async (w, m) => {
    const { p, asked } = await settings(browser, url, w, m), line = p.locator('.add-project-runs'), titles = () => p.locator('.steps h2').allTextContents();
    const other = p.getByRole('button', { name: 'Use a line made for this board' });
    if (main) { await line.getByText('curl').first().waitFor(); await shot(p, 'add', w, m); return p.context().close(); }
    // the installer first, and no line made for this board until it's asked for
    assert.match(await line.textContent(), /curl -fsSL https:\/\/raw\.githubusercontent\.com\/iammattq\/ringmaster\/main\/install\.sh \| bash -s -- --add/);
    assert.deepEqual(await titles(), ['1. Paste this line in a terminal there', '2. Look for studio', '3. Type its code and approve it on your phone']);
    assert.equal(await p.locator('.steps').getByText(HOST, { exact: true }).count(), 1);
    assert.equal(asked(), 0);
    await shot(p, 'add', w, m);
    await other.click();
    await line.getByText('sha256sum').first().waitFor();
    assert.equal((await titles())[0], '1. Put it on Tailscale');
    await shot(p, 'add-other', w, m);
    await p.getByRole('button', { name: 'Use the install line' }).click();
    await line.getByText('install.sh').first().waitFor();
    // a Mac has only the line made for this board
    await p.locator('#join-system').getByText('Mac', { exact: true }).click();
    await line.getByText('join.sh').first().waitFor();
    assert.equal(await other.count(), 0);
    assert.equal(await p.getByRole('button', { name: 'Use the install line' }).count(), 0);
    await shot(p, 'add-mac', w, m);
    await p.context().close();
  });
} catch (e) { process.exitCode = 1; console.error('FAILED', e.stack); } finally {
  await browser?.close();
  for (const s of stops) await s();
  fs.rmSync(tmp, { recursive: true, force: true });
}
