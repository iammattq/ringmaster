// T988: added computers in Settings: what each can do, and how many jobs it runs at once. Run from board/ on the PC
// (t988-pc.sh, which builds the board).
//   node e2e/t988.mjs           <frame>-<width>-<mode>-after.png into HEAVY_OUT
//   node e2e/t988.mjs <root>    Settings as main's tree at <root> has it: the list, before
// The real board server, and approvals signed by a real key. Stand-ins: Tailscale's CLI, `ssh -G`, the keys' file (root's
// own), the trial itself (it stays "trying"), and what an earlier trial and check found. The ready one is a port here.
// frames: list, computer (ready), problem (its check failed, and no Chrome). The approval's page is t987.mjs's "approved".
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { chromium, devices as kinds } from 'playwright-core';
import { approve } from '../../core/join/approved.mjs';
import { pressKeys } from '../../core/press-sign.mjs';
import { keyFile, passkey } from '../../test/helpers/passkey.ts';

const out = process.env.HEAVY_OUT, main = process.argv[2], root = main ?? path.resolve('..'), HOST = 'studio.example-tail.ts.net';
const tmp = fs.realpathSync.native(fs.mkdtempSync('/tmp/t988-')), at = f => `${tmp}/${f}`, stops = [];
const put = (f, v, mode) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === 'string' ? v : JSON.stringify(v), { mode }); };
const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(RINGMASTER|GIT|HEAVY)_/.test(k)));
const PROJECTS = ['pottery-shop', 'field-notes'];

async function board() {
  for (const p of PROJECTS) {
    put(at(`${p}/.ringmaster/config.json`), { name: p });
    put(at(`${p}/.ringmaster/team-status.json`), { updated: 'x', people: [], done: [] });
  }
  put(at('machine.json'), { designer: 'Sam', computer: 'studio', pc: 'pc', projects: PROJECTS.map(at), remoteHost: HOST, tailscale: { cli: at('tailscale') } }, 0o600);
  const listen = (port, host) => new Promise((ok, no) => { const s = net.createServer(c => c.on('error', () => {})); s.on('error', no); s.listen(port, host, () => ok(s)); stops.push(() => s.close()); });
  const pc = await listen(0, '127.0.0.1');
  await listen(2222, '127.0.0.2'); // workshop's SSH server for jobs
  put(at('ssh'), `#!/bin/sh\necho hostname 127.0.0.1\necho port ${pc.address().port}\n`, 0o755);
  const key = passkey('ES256', `https://${HOST}`), keys = keyFile(tmp, { keys: [key.entry] }), dir = at('state/.computers');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  for (const [i, name] of ['workshop', 'attic', 'garage'].entries()) {
    const request = { id: String(i).repeat(22), who: { node: `n${name}`, host: `${name}.example-tail.ts.net`, name, address: `127.0.0.${i + 2}`, system: 'Linux', account: 'sam@example.test' }, key: `ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAI${'A'.repeat(43)}`, code: 'K7Q4MX' };
    const more = { request, projects: PROJECTS.slice(0, 2 - i % 2).map(p => ({ name: p, root: at(p) })), keys: pressKeys(keys), origin: key.entry.origin, dir }, asked = approve(more);
    assert.deepEqual(approve({ ...more, signed: key.sign(asked.sign.payload) }), { ok: true });
  }
  const OK = { suite: { ok: true }, build: { ok: true }, capture: { ok: true } }, trial = (threads, memory, k) => ({ at: '2026-12-24T12:00:00Z', threads, memory, kinds: { ...OK, ...k } });
  put(`${dir}/trials.json`, { nworkshop: trial(24, 64), nattic: trial(12, 32, { capture: { ok: false, why: 'Chrome or Chromium isn’t installed there for every user' } }) });
  put(`${dir}/settings.json`, { nworkshop: { kinds: { suite: 2, build: 2, capture: 3 } }, nattic: { kinds: { suite: 1, build: 1, capture: 1 } } });
  put(`${dir}/checks.json`, { nworkshop: { at: 'x', state: 'ok', why: '' }, nattic: { at: 'x', state: 'failed', why: 'its firewall rules are gone, so a job could reach your other devices' } });
  put(at(`locks/heavy-jobs/${process.pid}.json`), { machine: 'pc', state: 'running', kind: 'suite', label: 't41-checkout', tree: at('pottery-shop'), since: new Date(Date.now() - 100_000).toISOString() });
  put(at('state/.devices/devices.json'), [{ id: 'a1', hash: 'a1'.repeat(32), name: 'iPhone, Safari', added: '2026-12-12T12:00:00Z', seen: new Date().toISOString() }], 0o600);
  const server = spawn(process.execPath, [`${root}/test/helpers/keyed-board.mjs`, keys.file], { cwd: at('pottery-shop'), stdio: ['ignore', 'pipe', 'inherit'], env: { ...clean, HOME: tmp, RINGMASTER_CONFIG: at('machine.json'), RINGMASTER_HARNESS: at('h'), RINGMASTER_STATE: at('state'), RINGMASTER_STATE_ROOT: at('state'),
    RINGMASTER_CLAUDE_SESSIONS: at('sessions'), RINGMASTER_USAGE_DIR: at('usage'), RINGMASTER_BOARD_DIST: `${root}/board/dist`, RINGMASTER_NOTIFY: 'off', RINGMASTER_ASKER: 'off', HEAVY_SSH: at('ssh'), HEAVY_LOCK_DIR: at('locks') } });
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
  return { url: `http://localhost:${port}`, saved: () => JSON.parse(fs.readFileSync(`${dir}/settings.json`, 'utf8')) };
}

async function shot(p, frame, w, m) {
  await p.evaluate(() => document.fonts.ready);
  const [wide, view, dark] = await p.evaluate(() => { const s = document.querySelector('.settings'); return [s.scrollWidth, s.clientWidth, document.documentElement.classList.contains('dark')]; });
  assert.ok(wide <= view, `${frame} ${w}: nothing runs off the side (${wide} in ${view})`);
  assert.equal(dark, m === 'dark', `${frame} ${w} is ${m}`);
  if (w < 500) for (const b of await p.locator('.settings main button:visible, .settings main .job-kinds label:visible').all()) { const box = await b.boundingBox(); if (box.height < 44 || box.width < 44) console.log('under 44 px:', frame, await b.textContent() || await b.getAttribute('aria-label'), Math.round(box.width), 'x', Math.round(box.height)); }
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
async function settings(browser, url, w, m) {
  const { defaultBrowserType, ...iPhone } = kinds['iPhone 13'];
  const ctx = await browser.newContext({ ...(w < 500 ? { ...iPhone, viewport: { width: w, height: 844 } } : { viewport: { width: w, height: 900 } }), deviceScaleFactor: 2, colorScheme: m, reducedMotion: 'reduce' });
  await ctx.addInitScript(t => { try { localStorage.setItem('theme', t); } catch {} }, m);
  const p = await ctx.newPage();
  p.setDefaultTimeout(20_000);
  p.on('pageerror', e => { console.error('page error', w, m, e.message); process.exitCode = 1; });
  await p.goto(url);
  await p.waitForSelector('#rm-startup', { state: 'detached' });
  if (w < 500) { await p.locator('[data-menu-button]').click(); await p.locator('[data-menu-row="settings"]').click(); await p.locator('[data-menu-overlay]').waitFor({ state: 'detached' }); }
  else await p.getByRole('button', { name: 'Settings' }).click();
  await p.locator('[data-computer="pc"]').waitFor();
  return p;
}

let browser;
try {
  const { url, saved } = await board();
  browser = await chromium.launch({ executablePath });
  const each = f => Promise.all([390, 1440].flatMap(w => ['light', 'dark'].map(m => f(w, m))));
  if (main) await each(async (w, m) => { const p = await settings(browser, url, w, m); await shot(p, 'list', w, m); });
  else {
    const r = await fetch(`${url}/api/computers/check`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"id":"ngarage"}' });
    assert.equal(r.status, 200);
    await each(async (w, m) => {
      const p = await settings(browser, url, w, m), title = t => p.getByRole('heading', { name: t, level: 1 }).waitFor();
      const states = await p.locator('[data-computer] .state').allTextContents();
      assert.deepEqual(states, ['Busy', 'Ready', 'Check failed', 'Trying it out']);
      await shot(p, 'list', w, m);
      await p.locator('[data-computer="nworkshop"]').click();
      await title('workshop');
      await shot(p, 'computer', w, m);
      await p.locator('.settings').getByRole('button', { name: 'Settings', exact: true }).click();
      await p.locator('[data-computer="nattic"]').click();
      await title('attic');
      await p.getByText('What’s wrong: its firewall rules are gone').waitFor();
      await shot(p, 'problem', w, m);
      await p.context().close();
    });
    // the numbers are the board's own: pressed quickly, the last press is what's saved
    const p = await settings(browser, url, 1440, 'light'), kind = id => p.locator(`[data-kind="${id}"]`);
    await p.locator('[data-computer="nworkshop"]').click();
    for (let i = 0; i < 2; i++) await kind('capture').getByRole('button', { name: 'One fewer' }).click();
    await kind('build').getByText('Builds').click();
    await kind('suite').getByRole('button', { name: 'One more' }).click();
    await p.waitForLoadState('networkidle');
    assert.deepEqual(saved().nworkshop, { kinds: { suite: 3, build: 0, capture: 1 } });
    assert.deepEqual([await kind('suite').locator('output').textContent(), await kind('build').locator('output').count()], ['3', 0]);
    console.log('pressed and saved: 3 test runs, no builds, 1 capture');
  }
} catch (e) { process.exitCode = 1; console.error('FAILED', e.stack); } finally {
  await browser?.close();
  for (const s of stops) await s();
  fs.rmSync(tmp, { recursive: true, force: true });
}
