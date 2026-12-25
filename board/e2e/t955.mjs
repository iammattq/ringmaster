// T955: what a Ringmaster with no projects opens to. Run from board/ on the PC (t955-pc.sh, which builds both boards). The
// real board server, from a folder that is no git repo and a machine config with no projects.
//   node e2e/t955.mjs <repo> before|after      no-projects-<width>-<mode>-{before,after}.png, board-wont-open-<width>-<mode>-after.png
// After the pictures, this branch's page is left open while a project is set up with the real `ringmaster init`'s script:
// the board must open in the welcome's place by itself.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';

const [repo, side] = process.argv.slice(2), out = process.env.HEAVY_OUT, after = side === 'after';
const tmp = fs.realpathSync.native(fs.mkdtempSync('/tmp/t955-')), put = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v)); };
const env = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(RINGMASTER|GIT)_/.test(k))), GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_TEMPLATE_DIR: `${tmp}/template`, RINGMASTER_CONFIG: `${tmp}/machine.json`, RINGMASTER_HARNESS: `${tmp}/h`, RINGMASTER_STATE_ROOT: `${tmp}/state`,
  RINGMASTER_CLAUDE_SESSIONS: `${tmp}/sessions`, RINGMASTER_BOARD_PORT: '0', RINGMASTER_BOARD_DIST: `${repo}/board/dist`, RINGMASTER_NOTIFY: 'off', RINGMASTER_ASKER: 'off', RINGMASTER_USAGE_DIR: `${tmp}/usage` };
const git = (...a) => execFileSync('git', ['-C', `${tmp}/src`, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], { env, encoding: 'utf8' }).trim();

let server, browser, url;
const serve = () => new Promise((ok, no) => {
  server = spawn(process.execPath, [`${repo}/core/board/server.mjs`, '--read-only'], { cwd: tmp, env, stdio: ['ignore', 'pipe', 'inherit'] });
  let t = '';
  server.stdout.on('data', d => { t += d; const m = /http:\/\/localhost:\d+/.exec(t); if (m) ok(m[0]); }); server.on('exit', c => no(new Error('board exited ' + c + ' ' + t)));
});
const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
async function open(width, mode) {
  const phone = width < 500;
  const ctx = await browser.newContext({ viewport: { width, height: phone ? 844 : 900 }, deviceScaleFactor: 2, colorScheme: mode, reducedMotion: 'reduce', isMobile: phone, hasTouch: phone });
  const p = await ctx.newPage();
  p.setDefaultTimeout(15_000);
  p.on('pageerror', e => { console.error('page error', width, mode, e.message); process.exitCode = 1; });
  // the computer's name is the PC's own: the pictures say `studio`, as the study does
  await p.route('**/api/hello', async r => { const res = await r.fetch(), v = await res.json(); await r.fulfill({ response: res, json: { ...v, computer: 'studio' } }); });
  await p.goto(`${url}/?mode=${mode}`, { waitUntil: 'load' });
  await p.evaluate(() => document.fonts.ready);
  return p;
}
/** The welcome after a first project whose board can't be built: the server's plain-text 400, stood in for. */
async function refused(width, mode) {
  const p = await open(width, mode);
  await p.locator('.welcome h1').waitFor();
  await p.waitForSelector('#rm-startup', { state: 'detached' });
  await p.route('**/api/state*', r => r.fulfill({ status: 400, contentType: 'text/plain', body: 'bad request' }));
  await p.route('**/api/hello', async r => { const res = await r.fetch(), v = await res.json(); await r.fulfill({ response: res, json: { ...v, computer: 'studio', projects: [{ name: 'my-app', pmRunning: false }] } }); });
  await p.getByText('won’t open yet').waitFor();
  const [wide, view] = await p.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
  assert.ok(wide <= view, 'nothing runs off the side');
  await p.waitForTimeout(500);
  await p.screenshot({ path: `${out}/board-wont-open-${width}-${mode}-after.png`, animations: 'disabled', caret: 'hide' });
  await p.context().close();
}
async function shot(width, mode) {
  const name = `no-projects-${width}-${mode}`, p = await open(width, mode);
  if (after) {
    await p.locator('.welcome h1').waitFor();
    await p.waitForSelector('#rm-startup', { state: 'detached' });
    const m = await p.evaluate(() => ({ wide: document.documentElement.scrollWidth, tall: document.documentElement.scrollHeight, view: innerWidth, copy: (r => [Math.round(r.width), Math.round(r.height)])(document.querySelector('[data-command-block] button').getBoundingClientRect()), dark: document.documentElement.classList.contains('dark') }));
    console.log(name, JSON.stringify(m));
    assert.ok(m.wide <= m.view, 'nothing runs off the side');
    assert.equal(m.dark, mode === 'dark');
    if (width < 500) assert.ok(Math.min(...m.copy) >= 44, 'Copy is 44px or more');
  } else await p.locator('#rm-startup .note').filter({ hasText: 'no such project' }).waitFor();
  await p.waitForTimeout(500);
  await p.screenshot({ path: `${out}/${name}-${side}.png`, animations: 'disabled', caret: 'hide' });
  await p.context().close();
}
try {
  // a release for the first row, as an installed Ringmaster has: a repo with that tag
  fs.mkdirSync(`${tmp}/template`); fs.mkdirSync(`${tmp}/src`); git('init', '-q'); git('commit', '-q', '--allow-empty', '-m', 'x'); git('tag', 'v0.61.0');
  put(`${tmp}/machine.json`, { designer: 'Sam', source: `${tmp}/src`, projects: [] });
  put(`${tmp}/h/sync.json`, { commit: git('rev-parse', 'HEAD') });
  // a project's folder anywhere above would be served, and pictured, in place of none
  for (let up = tmp; ; up = path.dirname(up)) {
    assert.ok(!['.git', '.ringmaster'].some(f => fs.existsSync(path.join(up, f))), `the temp folder is inside a project: ${up}`);
    if (up === path.dirname(up)) break;
  }
  url = await serve();
  browser = await chromium.launch({ executablePath });
  await Promise.all([1440, 390].flatMap(w => ['light', 'dark'].map(m => shot(w, m))).concat(after ? [refused(1440, 'dark'), refused(390, 'light')] : []));
  if (after) {
    const p = await open(1440, 'dark');
    await p.locator('.welcome h1').waitFor();
    fs.mkdirSync(`${tmp}/my-app`);
    execFileSync('git', ['-C', `${tmp}/my-app`, 'init', '-q'], { env });
    console.log(execFileSync(process.execPath, [`${repo}/core/init.mjs`], { cwd: `${tmp}/my-app`, env: { ...env, RINGMASTER_PROJECT: `${tmp}/my-app` }, encoding: 'utf8' }).split('\n')[0]);
    await p.locator('.welcome').waitFor({ state: 'detached' });
    await p.getByText('my-app').first().waitFor();
    console.log('the board opened by itself after init:', JSON.stringify((await (await fetch(url + '/api/hello')).json()).projects));
    await p.context().close();
  }
} catch (e) { process.exitCode = 1; console.error('FAILED', side, e.message); } finally {
  // each on its own: a browser that never started or won't close still leaves no server and no folder behind
  await browser?.close().catch(e => console.error('browser close:', e.message));
  if (server && server.exitCode === null && server.signalCode === null) { server.removeAllListeners('exit'); await new Promise(r => { server.once('exit', r); server.kill(); }); }
  fs.rmSync(tmp, { recursive: true, force: true });
}
