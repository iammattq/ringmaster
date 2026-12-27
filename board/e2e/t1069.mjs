// T1069: the "is set up" screen's Save my files and Put it on GitHub, on the real board server with a home of its own. GitHub is
// a stand-in (test/t1069-gh.cjs) with bare repos in a folder: nothing leaves the computer. Run from board/ on the PC (t1069-pc.sh,
// which builds the board).
//   node e2e/t1069.mjs before <root>   the screen after adding, as the checkout at <root> has it
//   node e2e/t1069.mjs after           every frame, each on one whole run from adding a folder to the repo's address, and runs.txt
// Frames in $HEAVY_OUT, <frame>-<width>-<mode>-<before|after>.png: set-up, list (a huge file and a likely key pointed out), saved
// (with Put it on GitHub), github (its address), empty (a new project), stops (what the push check would stop), over-100 (the list with a file GitHub wouldn't
// take), list-screen (the list on a phone as it is first seen, not the whole page), lfs (files kept with Git LFS) and
// checking (the first look, under way).
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';

const [side, root = path.resolve('..')] = process.argv.slice(2), out = process.env.HEAVY_OUT;
assert.ok(['before', 'after'].includes(side) && out, 'before or after, with HEAVY_OUT');
const tmp = fs.realpathSync.native(fs.mkdtempSync('/tmp/t1069-'));
const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(RINGMASTER|GIT|GH|GITHUB)_/.test(k)));
const servers = [], said = [];
// a key's shape, put together here so that no file of this repo holds one
const TOKEN = 'gh' + 'p_' + 'a1B2'.repeat(10);
let browser, n = 0;

/** A computer of its own: a plain folder with files, a big one and a likely key among them; and a repo with a key in it. */
function computer(film = 84e6) {
  const at = `${tmp}/${++n}`, home = `${at}/home`, P = `${home}/Projects`;
  const env = { ...clean, HOME: home, GIT_CONFIG_GLOBAL: `${at}/gitconfig`, GIT_CONFIG_NOSYSTEM: '1', RINGMASTER_GH: `${at}/gh`, RINGMASTER_CONFIG: `${at}/machine.json`, RINGMASTER_HARNESS: `${at}/h`, RINGMASTER_STATE_ROOT: `${at}/state`,
    RINGMASTER_CLAUDE_SESSIONS: `${at}/sessions`, RINGMASTER_BOARD_PORT: '0', RINGMASTER_BOARD_DIST: `${root}/board/dist`, RINGMASTER_NOTIFY: 'off', RINGMASTER_ASKER: 'off', RINGMASTER_USAGE_DIR: `${at}/usage` };
  const put = (f, t) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, t); };
  put(env.GIT_CONFIG_GLOBAL, `[user]\n\tname = Sam\n\temail = sam@example.com\n[url "file://${at}/github/"]\n\tinsteadOf = https://github.com/\n`);
  put(env.RINGMASTER_GH, fs.readFileSync(path.resolve('../test/t1069-gh.cjs'), 'utf8').replace(/^#!.*/, `#!${process.execPath}`));
  fs.chmodSync(env.RINGMASTER_GH, 0o755);
  put(`${at}/gh.json`, JSON.stringify({ account: 'sam-example', token: TOKEN }));
  const G = `${P}/glaze-recipes`;
  put(`${G}/README.md`, 'x\n'); put(`${G}/.gitignore`, 'cache/\n'); put(`${G}/cache/x.txt`, 'x\n'); put(`${G}/.env`, 'KEY=not a real one\n');
  for (let i = 1; i <= 24; i++) put(`${G}/recipes/glaze-${i}.md`, 'x\n'.repeat(400 * i));
  for (let i = 1; i <= 9; i++) put(`${G}/photos/tile-${i}.jpg`, Buffer.alloc(240_000 * i, i));
  put(`${G}/film/kiln-opening.mov`, ''); fs.truncateSync(`${G}/film/kiln-opening.mov`, film);
  put(`${P}/shop-site/README.md`, 'x\n'); put(`${P}/shop-site/src/send.js`, `\n\nconst key = "${TOKEN}";\n`);
  const git = (cwd, ...a) => execFileSync('git', ['-C', cwd, ...a], { env, encoding: 'utf8' }).trim();
  git(`${P}/shop-site`, 'init', '-q', '-b', 'main'); git(`${P}/shop-site`, 'add', '.'); git(`${P}/shop-site`, 'commit', '-qm', 'first');
  for (const [n, id] of [['vase', 'a'], ['bowl', 'b']]) put(`${P}/tile-scans/scans/${n}.obj`, `version https://git-lfs.github.com/spec/v1\noid sha256:${id.repeat(64)}\nsize ${n.length * 9e6}\n`);
  git(`${P}/tile-scans`, 'init', '-q', '-b', 'main'); git(`${P}/tile-scans`, 'add', '.'); git(`${P}/tile-scans`, 'commit', '-qm', 'first');
  put(env.RINGMASTER_CONFIG, JSON.stringify({ designer: 'Sam', computer: 'studio', tailscale: { cli: `${at}/none` }, projects: [] }));
  return { at, home, env, git, repos: () => JSON.parse(fs.readFileSync(`${at}/gh.json`, 'utf8')).repos ?? [] };
}
async function serve(c) {
  const server = spawn(process.execPath, [`${root}/core/board/server.mjs`], { cwd: c.at, env: c.env, stdio: ['ignore', 'pipe', 'pipe'] });
  servers.push(server);
  c.log = '';
  server.stderr.on('data', d => { c.log += d; process.stderr.write(d); });
  return new Promise((ok, no) => {
    let t = '';
    server.stdout.on('data', d => { t += d; const m = /http:\/\/localhost:\d+/.exec(t); if (m) ok(m[0]); });
    server.on('exit', code => no(new Error('board exited ' + code + ' ' + t)));
  });
}
const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const button = (p, name) => p.getByRole('button', { name, exact: true });
async function open(c, width, mode) {
  const phone = width < 500, url = await serve(c);
  const ctx = await browser.newContext({ viewport: { width, height: phone ? 844 : 900 }, deviceScaleFactor: 2, colorScheme: mode, reducedMotion: 'reduce', isMobile: phone, hasTouch: phone });
  const p = await ctx.newPage();
  p.setDefaultTimeout(10_000);
  p.on('pageerror', e => { console.error('page error', width, mode, e.message); process.exitCode = 1; });
  c.replies = []; // everything the server told the page: no file's contents may be in it
  p.on('response', async r => { if (/\/api\/(save-files|github|add-project)/.test(r.url())) c.replies.push(await r.text().catch(() => '')); });
  await p.goto(`${url}/?mode=${mode}`, { waitUntil: 'load' });
  await p.evaluate(() => document.fonts.ready);
  await p.waitForSelector('#rm-startup', { state: 'detached' });
  await p.locator('.welcome-add button').click();
  await p.locator('.add-project-list button').first().waitFor();
  return p;
}
async function add(p, folder) {
  await p.locator('.add-project-list button', { hasText: folder }).click();
  await button(p, `Add ${folder}`).click();
  await p.getByText(`${folder} is set up`).first().waitFor();
}
async function shot(p, frame, width, mode, whole = true) {
  const m = await p.evaluate(() => { const s = document.querySelector('.add-project'), f = s.querySelector('footer').getBoundingClientRect(); return { side: s.scrollWidth - innerWidth, foot: Math.round(f.bottom - innerHeight), tall: s.scrollHeight, buttons: [...s.querySelectorAll('button:not([role=checkbox])')].map(b => Math.round(b.getBoundingClientRect().height)), dark: document.documentElement.classList.contains('dark') }; });
  console.log(frame, width, mode, JSON.stringify(m));
  assert.equal(m.dark, mode === 'dark');
  assert.ok(m.side <= 0, 'nothing runs off the side');
  assert.ok(m.foot <= 0, 'the foot is on screen');
  if (width < 500 && side === 'after') assert.ok(m.buttons.every(h => h >= 44), 'the buttons are a thumb’s size');
  if (width >= 500) await p.mouse.move(0, 0);
  // the whole page in one picture: as tall a window as it needs
  const was = p.viewportSize(), taller = whole && m.tall > was.height;
  if (taller) await p.setViewportSize({ width, height: m.tall });
  await p.waitForTimeout(500);
  await p.screenshot({ path: `${out}/${frame}-${width}-${mode}-${side}.png`, animations: 'disabled', caret: 'hide' });
  if (taller) await p.setViewportSize(was);
}
const boardOf = (p, project) => p.waitForURL(u => u.searchParams.get('project') === project).then(() => p.locator('.add-project').waitFor({ state: 'detached' }));

/** From adding a plain folder to its repo's address, and to its board. */
async function whole(width, mode) {
  const c = computer(), p = await open(c, width, mode), at = `${c.home}/Projects/glaze-recipes`;
  await add(p, 'glaze-recipes');
  await shot(p, 'set-up', width, mode);
  if (side === 'before') return p.context().close();
  assert.equal(c.git(at, 'remote'), '');
  await button(p, 'Save my files').click();
  await p.getByText('Check these first').waitFor();
  await shot(p, 'list', width, mode);
  assert.equal(c.git(at, 'log', '--format=%s', 'main'), 'Set up Ringmaster\nStart the project', 'a list saves nothing');
  await p.getByRole('button', { name: /^Save \d+ files/ }).click();
  await p.getByText('Private, only you').waitFor();
  await shot(p, 'saved', width, mode);
  assert.equal(c.git(at, 'log', '-1', '--format=%s', 'main'), 'Add my files');
  assert.equal(c.git(at, 'status', '--porcelain'), '');
  assert.ok(!c.git(at, 'ls-files').split('\n').includes('.env') && fs.existsSync(`${at}/.env`));
  assert.deepEqual(c.repos(), [], 'looking makes nothing');
  await button(p, 'Put it on GitHub').click();
  const link = p.locator('.add-project section a');
  await link.waitFor();
  await shot(p, 'github', width, mode);
  assert.equal(await link.getAttribute('href'), 'https://github.com/sam-example/glaze-recipes');
  assert.deepEqual(c.repos().map(r => [r.full_name, r.private]), [['sam-example/glaze-recipes', true]]);
  const head = c.git(at, 'rev-parse', 'main');
  assert.equal(c.git(`${c.at}/github/sam-example/glaze-recipes.git`, 'for-each-ref', '--format=%(refname) %(objectname)'), `refs/heads/main ${head}`);
  assert.equal(c.git(at, 'rev-parse', '--abbrev-ref', 'main@{upstream}'), 'origin/main');
  for (const words of ['not a real one', TOKEN]) assert.ok(![...c.replies, c.log].some(t => t.includes(words)), 'no contents and no sign-in in a reply or the log');
  if (width === 1440 && mode === 'light') said.push(`== a folder with files: added, saved, on GitHub\n${c.git(at, 'log', '--format=%s', '--name-status', 'main')}\nnot saved: ${c.git(at, 'status', '--porcelain', '--ignored')}\nremote: ${c.git(at, 'config', 'remote.origin.url')}\non the stand-in: ${c.git(`${c.at}/github/sam-example/glaze-recipes.git`, 'ls-tree', '-r', '--name-only', 'main').split('\n').length} files\n`);
  await button(p, 'Open glaze-recipes').click();
  await boardOf(p, 'glaze-recipes');
  await p.context().close();
}
/** A new empty project stops here too, and Open is the way past. */
async function empty(width, mode) {
  const c = computer(), p = await open(c, width, mode);
  await button(p, 'New project').click();
  await p.getByLabel('Name', { exact: true }).fill('tile catalogue');
  await button(p, 'Make tile-catalogue').click();
  await p.getByText('Private, only you').waitFor();
  await shot(p, 'empty', width, mode);
  await button(p, 'Open tile-catalogue').click();
  await boardOf(p, 'tile-catalogue');
  assert.deepEqual(c.repos(), []);
  await p.context().close();
}
/** A repo with a key in what is saved: named, and no button. */
async function stops(width, mode) {
  const c = computer(), p = await open(c, width, mode);
  await add(p, 'shop-site');
  await p.getByText('src/send.js').waitFor();
  assert.equal(await button(p, 'Put it on GitHub').count(), 0);
  await shot(p, 'stops', width, mode);
  assert.ok(![...c.replies, c.log].some(t => t.includes(TOKEN)), 'the kind, never the value');
  await p.context().close();
}
/** A file GitHub wouldn't take starts left out, so what is saved can still go there. */
async function over(width, mode) {
  const c = computer(141e6), p = await open(c, width, mode), at = `${c.home}/Projects/glaze-recipes`;
  await add(p, 'glaze-recipes');
  await button(p, 'Save my files').click();
  await p.getByText('Check these first').waitFor();
  if (width < 500) await shot(p, 'list-screen', width, mode, false);
  await shot(p, 'over-100', width, mode);
  await p.getByRole('button', { name: /^Save \d+ files/ }).click();
  await p.getByText('Private, only you').waitFor();
  assert.equal(await button(p, 'Put it on GitHub').count(), 1);
  assert.ok(!c.git(at, 'ls-files').includes('kiln-opening') && fs.existsSync(`${at}/film/kiln-opening.mov`));
  await p.context().close();
}
/** Files kept with Git LFS: said, and no button. With the first look held up, what it says meanwhile. */
async function lfs(width, mode) {
  const c = computer(), p = await open(c, width, mode);
  let go; const held = new Promise(r => { go = r; });
  await p.route('**/api/github', async r => { await held; await r.continue(); });
  await add(p, 'tile-scans');
  await p.getByText('this can take a few minutes').waitFor();
  if (width < 500) await shot(p, 'checking', width, mode);
  go();
  await p.getByText('scans/vase.obj').waitFor();
  assert.equal(await button(p, 'Put it on GitHub').count(), 0);
  await shot(p, 'lfs', width, mode);
  assert.deepEqual(c.repos(), []);
  await p.context().close();
}

try {
  browser = await chromium.launch({ executablePath });
  const all = [1440, 390].flatMap(w => ['light', 'dark'].map(m => [w, m]));
  await Promise.all(all.map(a => whole(...a)));
  if (side === 'after') {
    await Promise.all([empty(1440, 'light'), empty(390, 'dark'), stops(1440, 'light'), stops(390, 'dark'), over(1440, 'light'), over(390, 'light'), lfs(1440, 'light'), lfs(390, 'light')]);
    fs.writeFileSync(`${out}/runs.txt`, said.join('\n'));
    console.log(said.join('\n'));
  }
} catch (e) {
  process.exitCode = 1; console.error('FAILED', e.stack);
  for (const p of browser?.contexts().flatMap(c => c.pages()) ?? []) console.error('a page then:', (await p.locator('.add-project').innerText({ timeout: 1000 }).catch(() => 'the board')).replace(/\n+/g, ' | '));
} finally {
  await browser?.close().catch(e => console.error('browser close:', e.message));
  for (const s of servers) if (s.exitCode === null && s.signalCode === null) { s.removeAllListeners('exit'); await new Promise(r => { s.once('exit', r); s.kill(); }); }
  fs.rmSync(tmp, { recursive: true, force: true });
}
