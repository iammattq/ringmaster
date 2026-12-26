// T959: Add a project. Run from board/ on the PC (t959-pc.sh, which builds both boards). The real board server, with a
// home of its own that holds a few git repos in ~/Projects.
//   node e2e/t959.mjs <repo> before|after [frames]     <frame>-<width>-<mode>-{before,after}.png
// [frames]: only these pictures (a regular expression on the name); every check still runs. `^$` takes none.
// frames: no-projects (the welcome), board-wont-open (the welcome with a project whose board won't open), project-menu;
// after only: add-project, the new screen, and add-project-short, the same at 390x700, where the copy icon lies under the
// foot (before too, when [frames] is given: an earlier commit of the screen). After the pictures, this branch's page
// really adds three repos: from the welcome, from a board's project menu, and from the phone's menu; each one's board
// must open on a press.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';

const [repo, side, only = ''] = process.argv.slice(2), out = process.env.HEAVY_OUT, after = side === 'after';
const tmp = fs.realpathSync.native(fs.mkdtempSync('/tmp/t959-'));
const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(RINGMASTER|GIT)_/.test(k)));
const [maj, min] = execFileSync('git', ['--version'], { encoding: 'utf8' }).match(/\d+/g).map(Number), oldGit = maj < 2 || (maj === 2 && min < 54);
const servers = [];
let browser;

/** A computer of its own: a home with these repos in ~/Projects, the first `set` of them projects already, and its board. */
async function computer(name, folders, set = 0) {
  const at = `${tmp}/${name}`, home = `${at}/home`;
  const env = { ...clean, HOME: home, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', RINGMASTER_CONFIG: `${at}/machine.json`, RINGMASTER_HARNESS: `${at}/h`, RINGMASTER_STATE_ROOT: `${at}/state`,
    RINGMASTER_CLAUDE_SESSIONS: `${at}/sessions`, RINGMASTER_BOARD_PORT: '0', RINGMASTER_BOARD_DIST: `${repo}/board/dist`, RINGMASTER_NOTIFY: 'off', RINGMASTER_ASKER: 'off', RINGMASTER_USAGE_DIR: `${at}/usage` };
  fs.mkdirSync(`${home}/Projects`, { recursive: true });
  fs.writeFileSync(`${at}/machine.json`, JSON.stringify({ designer: 'Sam', computer: 'studio', projects: [] }));
  for (const [i, f] of folders.entries()) {
    const dir = `${home}/Projects/${f}`;
    fs.mkdirSync(dir);
    execFileSync('git', ['-C', dir, 'init', '-q'], { env });
    if (i < set) execFileSync(process.execPath, [`${repo}/core/init.mjs`], { cwd: dir, env: { ...env, RINGMASTER_PROJECT: dir }, stdio: 'ignore' });
  }
  const server = spawn(process.execPath, [`${repo}/core/board/server.mjs`], { cwd: at, env, stdio: ['ignore', 'pipe', 'inherit'] });
  servers.push(server);
  const url = await new Promise((ok, no) => {
    let t = '';
    server.stdout.on('data', d => { t += d; const m = /http:\/\/localhost:\d+/.exec(t); if (m) ok(m[0]); });
    server.on('exit', c => no(new Error('board exited ' + c + ' ' + t)));
  });
  return { url, home };
}
const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
/** The computer's name is the PC's own: the pictures say `studio`, as the study does. */
const named = extra => async r => { const res = await r.fetch(), v = await res.json(); await r.fulfill({ response: res, json: { ...v, computer: 'studio', ...extra } }); };
async function open(url, width, mode, height = width < 500 ? 844 : 900) {
  const phone = width < 500;
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, colorScheme: mode, reducedMotion: 'reduce', isMobile: phone, hasTouch: phone });
  const p = await ctx.newPage();
  p.setDefaultTimeout(20_000);
  p.on('pageerror', e => { console.error('page error', width, mode, e.message); process.exitCode = 1; });
  await p.route('**/api/hello', named());
  await p.route('**/api/repos', named());
  await p.goto(`${url}/?mode=${mode}`, { waitUntil: 'load' });
  await p.evaluate(() => document.fonts.ready);
  await p.waitForSelector('#rm-startup', { state: 'detached' });
  return p;
}
async function shot(p, frame, width, mode) {
  const [wide, view, dark] = await p.evaluate(() => [document.documentElement.scrollWidth, innerWidth, document.documentElement.classList.contains('dark')]);
  assert.ok(wide <= view, `${frame} ${width}: nothing runs off the side`);
  assert.equal(dark, mode === 'dark');
  if (!new RegExp(only).test(`${frame}-${width}-${mode}-${side}`)) return;
  await p.waitForTimeout(500);
  await p.screenshot({ path: `${out}/${frame}-${width}-${mode}-${side}.png`, animations: 'disabled', caret: 'hide' });
}
const screen = p => p.locator('.add-project'), rows = p => p.locator('.add-project-list button');

async function welcome(url, width, mode) {
  const p = await open(url, width, mode);
  await p.locator('.welcome h1').waitFor();
  if (after && width < 500) {
    const b = await p.locator('.welcome-add button').boundingBox(), list = await p.locator('.welcome-steps').boundingBox();
    assert.ok(b.height >= 44 && Math.abs(b.width - list.width) < 1, `the welcome's button is a thumb's size and full width: ${JSON.stringify(b)}`);
  }
  await shot(p, 'no-projects', width, mode);
  await p.context().close();
}
async function unopened(url, width, mode) {
  const p = await open(url, width, mode);
  await p.locator('.welcome h1').waitFor();
  await p.route('**/api/state*', r => r.fulfill({ status: 400, contentType: 'text/plain', body: 'bad request' }));
  await p.route('**/api/hello', named({ projects: [{ name: 'my-app', pmRunning: false }] }));
  await p.getByText('won’t open yet').waitFor();
  await shot(p, 'board-wont-open', width, mode);
  await p.context().close();
}
async function menu(url, width, mode) {
  const p = await open(url, width, mode);
  if (width < 500) {
    await p.locator('[data-menu-button]').click();
    await p.locator('[data-menu-row="projects"]').click();
    await p.locator('[data-menu-project]').first().waitFor();
  } else { await p.locator('.switcher-button').click(); await p.locator('.switcher-list').waitFor(); }
  if (after) await p.getByText('Add a project', { exact: true }).waitFor();
  await shot(p, 'project-menu', width, mode);
  await p.context().close();
}
async function adding(url, width, mode) {
  const p = await open(url, width, mode);
  // over a board with projects, so the list has one that's already set up
  if (width < 500) { await p.locator('[data-menu-button]').click(); await p.locator('[data-menu-row="projects"]').click(); await p.locator('[data-menu-row="add-project"]').click(); await p.locator('[data-menu-overlay]').waitFor({ state: 'detached' }); }
  else { await p.locator('.switcher-button').click(); await p.locator('[data-add-project]').click(); }
  await rows(p).first().waitFor();
  assert.ok(await screen(p).evaluate(e => e === document.activeElement || e.contains(document.activeElement)), `focus is on the screen at ${width}`);
  await rows(p).filter({ hasText: 'pottery-shop' }).click();
  const cancel = await p.getByRole('button', { name: 'Cancel' }).boundingBox(), title = await p.locator('#add-project-title').boundingBox();
  assert.ok(cancel.x + cancel.width >= width - 24 && cancel.y < 56, `Cancel is at the top right: ${JSON.stringify(cancel)}`);
  assert.ok(title.y < (width < 500 ? 80 : 180), `no gap above the title: ${title.y}`);
  const tops = await p.locator('.add-project-list li').evaluateAll(l => l.map(e => e.getBoundingClientRect().height));
  assert.ok(Math.max(...tops) - Math.min(...tops) < 2, `every row is one height: ${tops}`);
  // nothing under the foot shows through it (short() has the copy icon there)
  assert.ok(await p.evaluate(() => { const f = document.querySelector('.add-project footer'), r = f.getBoundingClientRect(); for (let x = r.left + 4; x < r.right; x += 8) for (let y = r.top + 2; y < Math.min(r.bottom, innerHeight); y += 8) if (!f.contains(document.elementFromPoint(x, y))) return false; return true; }), 'the foot is over the list');
  const m = await p.evaluate(() => ({ side: document.querySelector('.add-project').scrollWidth - innerWidth, button: Math.round(document.querySelector('.add-project footer button').getBoundingClientRect().height), foot: Math.round(document.querySelector('.add-project footer').getBoundingClientRect().bottom - innerHeight) }));
  console.log('add-project', width, mode, JSON.stringify(m));
  assert.ok(m.side <= 0 && m.foot <= 0, 'the button is on screen');
  if (width < 500) assert.ok(m.button >= 44, 'the button is a thumb’s size');
  await shot(p, 'add-project', width, mode);
  await p.context().close();
}
/** A window short enough that the copy icon lies under the foot: the foot is what shows there. */
async function short(url, mode) {
  const p = await open(url, 390, mode, 700);
  await p.locator('[data-menu-button]').click(); await p.locator('[data-menu-row="projects"]').click(); await p.locator('[data-menu-row="add-project"]').click(); await p.locator('[data-menu-overlay]').waitFor({ state: 'detached' });
  await rows(p).filter({ hasText: 'pottery-shop' }).click();
  const at = await p.evaluate(() => {
    const f = document.querySelector('.add-project footer'), r = f.getBoundingClientRect(), i = [...document.querySelectorAll('.add-project-else button svg')].at(-1).getBoundingClientRect();
    const x = i.left + i.width / 2, y = i.top + i.height / 2;
    return { under: x > r.left && x < r.right && y > r.top && y < Math.min(r.bottom, innerHeight), covered: f.contains(document.elementFromPoint(x, y)), icon: Math.round(y), foot: [Math.round(r.top), Math.round(r.bottom)] };
  });
  console.log('add-project-short', side, mode, JSON.stringify(at));
  assert.ok(at.under, 'the copy icon is where the foot is');
  if (after) assert.ok(at.covered, 'the foot is over the copy icon');
  await shot(p, 'add-project-short', 390, mode);
  await p.context().close();
}
/** Three real adds, one from each way in. */
async function adds() {
  const { url, home } = await computer('adds', ['one', 'three', 'two']);
  const add = async (p, name) => {
    await rows(p).filter({ hasText: name }).click();
    await p.locator('.add-project footer button').click();
    // it says how to commit the settings first (T961), and that a git below 2.54 has one check fewer; a press opens the board
    await p.getByText('so your other computers know').waitFor();
    if (oldGit) await p.getByText('needs Git 2.54 or newer').waitFor();
    await p.getByRole('button', { name: `Open ${name}`, exact: true }).click();
    await screen(p).waitFor({ state: 'detached' });
    await p.waitForURL(u => u.searchParams.get('project') === name);
    assert.ok(fs.existsSync(`${home}/Projects/${name}/.ringmaster/config.json`), `${name} is set up`);
  };
  const p = await open(url, 1440, 'dark');
  await p.locator('.welcome-add button').click();
  await add(p, 'one');
  await p.locator('.switcher-button', { hasText: 'one' }).waitFor();
  await p.locator('.switcher-button').click();
  await p.locator('[data-add-project]').click();
  await add(p, 'two');
  await p.locator('.switcher-button', { hasText: 'two' }).waitFor();
  const q = await open(url, 390, 'dark');
  await q.locator('[data-menu-button]').click();
  await q.locator('[data-menu-row="projects"]').click();
  await q.locator('[data-menu-row="add-project"]').click();
  await add(q, 'three');
  console.log('added in the browser, each opened on a press:', JSON.stringify((await (await fetch(url + '/api/hello')).json()).projects.map(x => x.name)));
}
try {
  browser = await chromium.launch({ executablePath });
  const none = await computer('none', []), some = await computer('some', ['field-notes', 'my-app', 'pottery-shop', 'tide-clock', 'website'], 2);
  const all = [1440, 390].flatMap(w => ['light', 'dark'].map(m => [w, m]));
  const shorts = ['light', 'dark'].map(m => () => short(some.url, m));
  if (!after && only) await Promise.all(shorts.map(f => f()));
  else await Promise.all([
    ...all.map(a => welcome(none.url, ...a)), unopened(none.url, 1440, 'dark'), unopened(none.url, 390, 'light'),
    ...all.map(a => menu(some.url, ...a)), ...(after ? [...all.map(a => adding(some.url, ...a)), ...shorts.map(f => f()), adds()] : []),
  ]);
} catch (e) { process.exitCode = 1; console.error('FAILED', side, e.stack); } finally {
  await browser?.close().catch(e => console.error('browser close:', e.message));
  for (const s of servers) if (s.exitCode === null && s.signalCode === null) { s.removeAllListeners('exit'); await new Promise(r => { s.once('exit', r); s.kill(); }); }
  fs.rmSync(tmp, { recursive: true, force: true });
}
