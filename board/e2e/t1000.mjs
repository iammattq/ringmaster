// T1000: Settings with the iPhone app among the approved phones. Run from board/ on the PC (t1000-pc.sh, which builds the board).
//   node e2e/t1000.mjs           <frame>-<width>-<mode>-after.png into HEAVY_OUT: the app paired through the real route
//   node e2e/t1000.mjs <root>    the befores, from main's tree at <root>: the same two phones, and no app, which main can't approve
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { chromium } from 'playwright-core';

const main = process.argv[2], root = main ?? path.resolve('..'), out = process.env.HEAVY_OUT, HOST = 'laptop.example-tail.ts.net';
const tmp = fs.realpathSync.native(fs.mkdtempSync('/tmp/t1000-')), state = `${tmp}/state`, project = `${tmp}/pottery-shop`, file = `${state}/.devices/devices.json`;
const put = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v), { mode: 0o600 }); };
const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const day = n => new Date(Date.now() - n * 86400e3).toISOString();
put(`${project}/.ringmaster/config.json`, { name: 'pottery-shop' });
put(`${project}/.ringmaster/team-status.json`, { updated: 'x', people: [], done: [] });
put(`${tmp}/machine.json`, { designer: 'Sam', computer: 'studio', projects: [project], remoteHost: HOST });
put(file, [{ id: 'a1', hash: 'a'.repeat(64), name: 'Android phone, Chrome', added: day(30), seen: day(12) }, { id: 'a2', hash: 'b'.repeat(64), name: 'iPhone, Safari', added: day(12), seen: day(0) }]);
const env = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(RINGMASTER|GIT)_/.test(k))), HOME: tmp, RINGMASTER_CONFIG: `${tmp}/machine.json`, RINGMASTER_HARNESS: `${tmp}/h`, RINGMASTER_STATE: state, RINGMASTER_STATE_ROOT: state,
  RINGMASTER_CLAUDE_SESSIONS: `${tmp}/sessions`, RINGMASTER_BOARD_PORT: '0', RINGMASTER_BOARD_DIST: `${root}/board/dist`, RINGMASTER_NOTIFY: 'off', RINGMASTER_ASKER: 'off', RINGMASTER_USAGE_DIR: `${tmp}/usage` };
const server = spawn(process.execPath, [`${root}/core/board/server.mjs`], { cwd: tmp, env, stdio: ['ignore', 'pipe', 'inherit'] });
let browser;
try {
  const port = await new Promise((ok, no) => { let t = ''; server.stdout.on('data', d => { t += d; const m = /localhost:(\d+)/.exec(t); if (m) ok(Number(m[1])); }); server.on('exit', c => no(new Error('board exited ' + c))); });
  if (!main) {
    const { newCode } = await import(`${root}/core/board/devices.mjs`), body = JSON.stringify({ code: newCode(`${state}/.devices`), app: true });
    const status = await new Promise((ok, no) => { const r = http.request({ host: '127.0.0.1', port, path: '/api/pair', method: 'POST', headers: { host: HOST, 'content-type': 'application/json', 'x-forwarded-for': '100.64.0.2', 'x-forwarded-proto': 'https' } }, a => { a.resume(); ok(a.statusCode); }); r.on('error', no); r.end(body); });
    assert.equal(status, 200, 'the app is approved');
  }
  const rows = main ? 2 : 3, kept = fs.readFileSync(file, 'utf8');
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
    assert.equal(await row.count(), rows);
    await p.evaluate(() => document.fonts.ready);
    assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${width}: nothing runs off the side`);
    await p.waitForTimeout(500);
    await p.screenshot({ path: `${out}/settings-${width}-${mode}-${main ? 'before' : 'after'}.png`, animations: 'disabled' });
    if (!main && mode === 'light') { // Remove, pressed twice, ends the app's row and no other
      const app = row.filter({ hasText: 'Ringmaster app' });
      await app.getByRole('button').click();
      await app.getByRole('button', { name: /now$/ }).click();
      await app.waitFor({ state: 'detached' });
      assert.equal(await row.count(), rows - 1);
      assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).map(d => d.id), ['a1', 'a2']);
      console.log('removed the app at', width);
      fs.writeFileSync(file, kept);
    }
    await ctx.close();
  }
} finally {
  await browser?.close();
  server.removeAllListeners('exit');
  if (server.exitCode === null) await new Promise(r => { server.once('exit', r); server.kill(); });
  fs.rmSync(tmp, { recursive: true, force: true });
}
