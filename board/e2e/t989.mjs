// T989: removing an added computer, in Settings. Run from board/ on the PC (t989-pc.sh, which builds the board).
//   node e2e/t989.mjs           <frame>-<width>-<mode>-after.png into HEAVY_OUT
//   node e2e/t989.mjs --only removed,list    those frames alone; it goes through the same steps
//   node e2e/t989.mjs <root>    the computer's page as the tree at <root> has it, before: light only
// The real board server, its real tries, and an approval signed by a real key. Stand-ins: Tailscale's CLI, ssh (what the
// computer answers is read from a file here), the keys' file (root's own), and what an earlier trial and check found. A
// try comes every 3 s, not every minute.
// frames: computer, confirm, removing (it's off), removed: the page that waited, once it refused studio twice,
// list: what Settings says of it then.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { chromium, devices as kinds } from 'playwright-core';
import { approve } from '../../core/join/approved.mjs';
import { pressKeys } from '../../core/press-sign.mjs';
import { keyFile, passkey } from '../../test/helpers/passkey.ts';

const only = process.argv[2] === '--only' ? process.argv[3].split(',') : null, out = process.env.HEAVY_OUT, main = only ? undefined : process.argv[2], root = main ?? path.resolve('..'), HOST = 'studio.example-tail.ts.net';
const tmp = fs.realpathSync.native(fs.mkdtempSync('/tmp/t989-')), at = f => `${tmp}/${f}`, stops = [];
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
  put(at('says'), 'off');
  put(at('.ssh/ringmaster_jobs'), 'studio’s key: only that it’s there counts', 0o600);
  put(at('ssh'), `#!/bin/sh
case " $* " in *" -v "*) ;; *) echo hostname 127.0.0.1; echo port ${pc.address().port}; exit 0 ;; esac
case "$(cat ${at('says')})" in
  off) echo "ssh: connect to host 127.0.0.2 port 2222: Connection timed out" >&2 ;;
  gone) echo "ssh: connect to host 127.0.0.2 port 2222: Connection refused" >&2 ;;
esac
exit 255
`, 0o755);
  const key = passkey('ES256', `https://${HOST}`), keys = keyFile(tmp, { keys: [key.entry] }), dir = at('state/.computers');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  for (const [i, name] of ['workshop', 'attic'].entries()) {
    const request = { id: String(i).repeat(22), who: { node: `n${name}`, host: `${name}.example-tail.ts.net`, name, address: `127.0.0.${i + 2}`, system: 'Linux', account: 'sam@example.test' }, key: `ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAI${'A'.repeat(43)}`, code: 'K7Q4MX' };
    const more = { request, projects: PROJECTS.slice(0, 2 - i % 2).map(p => ({ name: p, root: at(p) })), keys: pressKeys(keys), origin: key.entry.origin, dir }, asked = approve(more);
    assert.deepEqual(approve({ ...more, signed: key.sign(asked.sign.payload) }), { ok: true });
  }
  const ok = { ok: true }, both = v => ({ nworkshop: v, nattic: v });
  put(`${dir}/trials.json`, both({ at: '2026-12-24T12:00:00Z', threads: 24, memory: 64, kinds: { suite: ok, build: ok, capture: ok } }));
  put(`${dir}/settings.json`, both({ kinds: { suite: 2, build: 2, capture: 3 } }));
  put(`${dir}/checks.json`, both({ at: 'x', state: 'ok', why: '' }));
  put(at('state/.devices/devices.json'), [{ id: 'a1', hash: 'a1'.repeat(32), name: 'iPhone, Safari', added: '2026-12-12T12:00:00Z', seen: new Date().toISOString() },
    { id: 'b2', hash: 'b2'.repeat(32), name: 'Linux, Chrome', node: 'nworkshop', added: '2026-12-12T12:00:00Z', seen: new Date().toISOString() }], 0o600);
  const server = spawn(process.execPath, [`${root}/test/helpers/keyed-board.mjs`, keys.file], { cwd: at('pottery-shop'), stdio: ['ignore', 'pipe', 'inherit'], env: { ...clean, HOME: tmp, RINGMASTER_CONFIG: at('machine.json'), RINGMASTER_HARNESS: at('h'), RINGMASTER_STATE: at('state'), RINGMASTER_STATE_ROOT: at('state'),
    RINGMASTER_CLAUDE_SESSIONS: at('sessions'), RINGMASTER_USAGE_DIR: at('usage'), RINGMASTER_BOARD_DIST: `${root}/board/dist`, RINGMASTER_NOTIFY: 'off', RINGMASTER_ASKER: 'off', HEAVY_SSH: at('ssh'), HEAVY_LOCK_DIR: at('locks'), REMOVAL_MS: '3000' } });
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
  "whois --json") echo '${JSON.stringify({ Node: { StableID: 'nworkshop', Name: 'workshop.example-tail.ts.net.', Addresses: ['100.64.0.9/32'], Hostinfo: { OS: 'linux' } }, UserProfile: { LoginName: 'sam@example.test' } })}' ;;
  "ping --until-direct=false") ;;
  *) exit 64 ;;
esac
`, 0o755);
  return { url: `http://localhost:${port}`, kept: f => JSON.parse(fs.readFileSync(`${dir}/${f}`, 'utf8')), keep: (f, v) => { put(`${dir}/${f}.new`, v, 0o600); fs.renameSync(`${dir}/${f}.new`, `${dir}/${f}`); } };
}

async function shot(p, frame, w, m) {
  if (only && !only.includes(frame)) return;
  await p.evaluate(() => document.fonts.ready);
  const [wide, view, dark] = await p.evaluate(() => { const s = document.querySelector('.settings'); return [s.scrollWidth, s.clientWidth, document.documentElement.classList.contains('dark')]; });
  assert.ok(wide <= view, `${frame} ${w}: nothing runs off the side (${wide} in ${view})`);
  assert.equal(dark, m === 'dark', `${frame} ${w} is ${m}`);
  if (w < 500) for (const b of await p.locator('.settings main button:visible, .settings main label:visible').all()) { const box = await b.boundingBox(); assert.ok(box.height >= 44 && box.width >= 44, `${frame}: ${await b.textContent() || await b.getAttribute('aria-label')} is ${Math.round(box.width)} x ${Math.round(box.height)}`); }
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
  const { url, kept, keep } = await board();
  browser = await chromium.launch({ executablePath });
  const all = await Promise.all([390, 1440].flatMap(w => ['light', 'dark'].filter(m => !main || m === 'light').map(async m => {
    const p = await settings(browser, url, w, m);
    await p.locator('[data-computer="nworkshop"]').click();
    return { p, w, m };
  })));
  const each = (title, frame, f) => Promise.all(all.map(async ({ p, w, m }) => { await f?.(p); await p.getByRole('heading', { name: title, exact: true }).waitFor({ timeout: 30_000 }); if (m === 'light' || frame !== 'computer') await shot(p, frame, w, m); }));
  await each('workshop', 'computer');
  if (!main) {
    await each('Remove workshop?', 'confirm', p => p.getByRole('button', { name: 'Remove workshop' }).click());
    const p = all[0].p, answers = r => r.url().endsWith('/api/computers');
    await p.getByText('Also stop its browser').click();
    await p.getByRole('button', { name: 'Remove', exact: true }).click();
    await p.getByRole('heading', { name: 'One step left on workshop' }).waitFor();
    // a removal keeps a Tailscale address only, and workshop's is a port here: without one it's never asked
    const list = kept('removing.json');
    keep('removing.json', { ...list, nworkshop: { ...list.nworkshop, address: '127.0.0.2' } });
    await p.getByText('studio can’t reach workshop').waitFor({ timeout: 30_000 });
    // the others learn it from the board, as this one's next answer does
    await Promise.all(all.slice(1).map(x => x.p.waitForResponse(answers, { timeout: 40_000 })));
    await each('One step left on workshop', 'removing', p => p.getByText('studio can’t reach workshop').waitFor({ timeout: 40_000 }));
    assert.deepEqual(JSON.parse(fs.readFileSync(at('state/.devices/devices.json'), 'utf8')).map(d => d.id), ['a1'], 'the ticked browser is ended, the phone isn’t');
    assert.deepEqual(Object.keys(kept('settings.json')), ['nworkshop', 'nattic'], 'nothing is cleared while it’s off');
    fs.writeFileSync(at('says'), 'gone');
    await each('workshop is removed', 'removed');
    for (const f of ['approved.json', 'settings.json', 'trials.json', 'checks.json', 'removing.json']) assert.ok(!Object.hasOwn(kept(f), 'nworkshop'), `${f} has nothing of workshop`);
    for (const f of ['settings.json', 'trials.json', 'checks.json']) assert.ok(Object.hasOwn(kept(f), 'nattic'), `${f} still has attic`);
    await each('workshop is removed', 'list', async p => { await p.getByRole('button', { name: 'Back to Computers' }).click(); await p.locator('[data-computer="nattic"]').waitFor(); await p.locator('[data-removed="nworkshop"]').getByText('sudo ringmaster-computer remove').first().waitFor(); });
    assert.equal(await p.locator('[data-computer="nworkshop"]').count(), 0);
    console.log('removed: its record and its browser are gone, attic’s and the phone stay');
  }
} catch (e) { process.exitCode = 1; console.error('FAILED', e.stack); } finally {
  await browser?.close();
  for (const s of stops) await s();
  fs.rmSync(tmp, { recursive: true, force: true });
}
