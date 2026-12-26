// T1006: Settings' phones say whether their notifications are on. Run from board/ on the PC (t1006-pc.sh, which builds the board).
//   node e2e/t1006.mjs           phones-<width>-<mode>-after.png into HEAVY_OUT, with Apple's key installed; then each other state's words are read
//   node e2e/t1006.mjs <root>    the befores, from the tree at <root>: the same phones
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';

const main = process.argv[2], root = main ?? path.resolve('..'), out = process.env.HEAVY_OUT, HOST = 'laptop.example-tail.ts.net';
const tmp = fs.realpathSync.native(fs.mkdtempSync('/tmp/t1006-')), state = `${tmp}/state`, project = `${tmp}/pottery-shop`, file = `${state}/.devices/devices.json`;
const put = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v), { mode: 0o600 }); };
const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const day = n => new Date(Date.now() - n * 86400e3).toISOString();
put(`${project}/.ringmaster/config.json`, { name: 'pottery-shop' });
put(`${project}/.ringmaster/team-status.json`, { updated: 'x', people: [], done: [] });
put(`${tmp}/machine.json`, { designer: 'Sam', computer: 'studio', projects: [project], remoteHost: HOST });
put(file, [{ id: 'a1', hash: 'a'.repeat(64), name: 'Android phone, Chrome', added: day(30), seen: day(12) }, { id: 'a2', hash: 'b'.repeat(64), name: 'iPhone, Safari', added: day(12), seen: day(0) },
  { id: 'a3', hash: 'c'.repeat(64), name: 'iPhone, Ringmaster app', added: day(1), seen: day(0), app: true }]);
const push = `${state}/.push`, sub = (id, device) => ({ endpoint: `https://web.push.apple.com/${id}`, keys: { p256dh: 'x', auth: 'x' }, device });
put(`${push}/subscriptions.json`, [sub('one', 'a1'), sub('two', 'a2')]);
const row1 = { device: 'a3', token: 'ab'.repeat(32), sandbox: false, replaces: ['a2'], at: day(0) };
put(`${push}/apps.json`, [row1]);
const key = on => (on ? put(`${push}/apns.json`, { keyId: 'ABCDE12345', teamId: 'ABCDE12345', bundleId: 'dev.ringmasterai.app', file: 'AuthKey_ABCDE12345.p8' }) : fs.rmSync(`${push}/apns.json`, { force: true }));
fs.writeFileSync(`${push}/AuthKey_ABCDE12345.p8`, generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
key(true);
const env = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(RINGMASTER|GIT)_/.test(k))), HOME: tmp, RINGMASTER_CONFIG: `${tmp}/machine.json`, RINGMASTER_HARNESS: `${tmp}/h`, RINGMASTER_STATE: state, RINGMASTER_STATE_ROOT: state,
  RINGMASTER_CLAUDE_SESSIONS: `${tmp}/sessions`, RINGMASTER_BOARD_PORT: '0', RINGMASTER_BOARD_DIST: `${root}/board/dist`, RINGMASTER_NOTIFY: 'off', RINGMASTER_ASKER: 'off', RINGMASTER_USAGE_DIR: `${tmp}/usage` };
const server = spawn(process.execPath, [`${root}/core/board/server.mjs`], { cwd: tmp, env, stdio: ['ignore', 'pipe', 'inherit'] });
let browser;
try {
  const port = await new Promise((ok, no) => { let t = ''; server.stdout.on('data', d => { t += d; const m = /localhost:(\d+)/.exec(t); if (m) ok(Number(m[1])); }); server.on('exit', c => no(new Error('board exited ' + c))); });
  browser = await chromium.launch({ executablePath });
  for (const width of [390, 1440]) for (const mode of ['light', 'dark']) {
    const narrow = width < 500, ctx = await browser.newContext({ viewport: { width, height: narrow ? 844 : 900 }, isMobile: narrow, hasTouch: narrow, deviceScaleFactor: 2, colorScheme: mode, reducedMotion: 'reduce' });
    await ctx.addInitScript(m => localStorage.setItem('theme', m), mode);
    const p = await ctx.newPage(), row = p.locator('.settings [data-device]');
    p.setDefaultTimeout(20_000);
    p.on('pageerror', e => { console.error('page error', width, mode, e.message); process.exitCode = 1; });
    await p.goto(`http://localhost:${port}`);
    await p.waitForSelector('#rm-startup', { state: 'detached' });
    if (narrow) { await p.locator('[data-menu-button]').click(); await p.locator('[data-menu-row="settings"]').click(); await p.locator('[data-menu-overlay]').waitFor({ state: 'detached' }); }
    else await p.getByRole('button', { name: 'Settings' }).click();
    await row.first().waitFor();
    assert.equal(await row.count(), 3);
    await p.evaluate(() => document.fonts.ready);
    assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${width}: nothing runs off the side`);
    await p.waitForTimeout(500);
    await p.screenshot({ path: `${out}/phones-${width}-${mode}-${main ? 'before' : 'after'}.png`, animations: 'disabled' });
    if (!main) {
      const app = row.filter({ hasText: 'Ringmaster app' }), says = async (words, phone = app) => assert.equal(await phone.locator('small').nth(1).textContent(), words);
      const again = async () => { await p.locator('.settings > header').getByRole('button').click(); await (narrow ? p.locator('[data-menu-button]').click().then(() => p.locator('[data-menu-row="settings"]').click()) : p.getByRole('button', { name: 'Settings' }).click()); await row.first().waitFor(); };
      await says('Notifications on'); await says('Its notifications come from the app', row.filter({ hasText: 'Safari' })); await says('Notifications on', row.filter({ hasText: 'Chrome' }));
      key(false); await again(); await says('Notifications on, but this computer has no Apple key to send them with');
      assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${width}: nor the longest words`);
      put(`${push}/apps.json`, [{ ...row1, token: '' }]); await again(); await says('Notifications off');
      key(true); put(`${push}/apps.json`, [row1]);
      console.log('each state is said at', width, mode);
    }
    await ctx.close();
  }
} finally {
  await browser?.close();
  server.removeAllListeners('exit');
  if (server.exitCode === null) await new Promise(r => { server.once('exit', r); server.kill(); });
  fs.rmSync(tmp, { recursive: true, force: true });
}
