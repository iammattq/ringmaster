// T1058: a project from any folder, on the real board server with a home of its own. Run from board/ on the PC (t1058-pc.sh,
// which builds the board).
//   node e2e/t1058.mjs before <root>   the list as the checkout at <root> has it
//   node e2e/t1058.mjs after           every frame, the clip, and runs.txt: what each real run left on disk
// Frames in $HEAVY_OUT, <frame>-<width>-<mode>-<before|after>.png: list, browse, new, picked (not in Git yet), who (Git doesn't
// know the person), first (nor has the computer a name yet), closing (a folder with files, added for real). The clip: new-project-1440.webm.
import assert from 'node:assert/strict';
import { execFileSync, execSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';

const [side, root = path.resolve('..')] = process.argv.slice(2), out = process.env.HEAVY_OUT;
assert.ok(['before', 'after'].includes(side) && out, 'before or after, with HEAVY_OUT');
const tmp = fs.realpathSync.native(fs.mkdtempSync('/tmp/t1058-'));
const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(RINGMASTER|GIT)_/.test(k)));
const servers = [], said = [];
let browser, n = 0;

/** A computer of its own: two repos and two plain folders in ~/Projects, a repo in ~/Work. */
function computer({ who = true, named = true } = {}) {
  const at = `${tmp}/${++n}`, home = `${at}/home`, P = `${home}/Projects`;
  const env = { ...clean, HOME: home, GIT_CONFIG_GLOBAL: `${at}/gitconfig`, GIT_CONFIG_NOSYSTEM: '1', RINGMASTER_CONFIG: `${at}/machine.json`, RINGMASTER_HARNESS: `${at}/h`, RINGMASTER_STATE_ROOT: `${at}/state`,
    RINGMASTER_CLAUDE_SESSIONS: `${at}/sessions`, RINGMASTER_BOARD_PORT: '0', RINGMASTER_BOARD_DIST: `${root}/board/dist`, RINGMASTER_NOTIFY: 'off', RINGMASTER_ASKER: 'off', RINGMASTER_USAGE_DIR: `${at}/usage` };
  const put = (f, t) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, t); };
  put(env.GIT_CONFIG_GLOBAL, who ? '[user]\n\tname = Sam\n\temail = sam@example.com\n' : '');
  for (const f of [`${P}/field-notes`, `${P}/pottery-shop`, `${home}/Work/client-site`]) {
    put(`${f}/README.md`, 'x\n');
    for (const a of [['init', '-q', '-b', 'main'], ['add', '.'], ['-c', 'user.name=Sam', '-c', 'user.email=sam@example.com', 'commit', '-qm', 'first']]) execFileSync('git', ['-C', f, ...a], { env });
  }
  put(`${P}/glaze-recipes/celadon.txt`, 'x\n'); put(`${P}/glaze-recipes/tests/kiln-3.txt`, 'x\n'); put(`${P}/kiln-photos/may.txt`, 'x\n');
  // no Tailscale to ask: the PC's own network stays out of it
  put(env.RINGMASTER_CONFIG, JSON.stringify({ designer: 'Sam', ...(named && { computer: 'studio' }), tailscale: { cli: `${at}/none` }, projects: [] }));
  return { at, home, env, machine: () => JSON.parse(fs.readFileSync(env.RINGMASTER_CONFIG, 'utf8')), git: (cwd, ...a) => execFileSync('git', ['-C', cwd, ...a], { env, encoding: 'utf8' }).trim() };
}
async function serve({ at, env }) {
  const server = spawn(process.execPath, [`${root}/core/board/server.mjs`], { cwd: at, env, stdio: ['ignore', 'pipe', 'inherit'] });
  servers.push(server);
  return new Promise((ok, no) => {
    let t = '';
    server.stdout.on('data', d => { t += d; const m = /http:\/\/localhost:\d+/.exec(t); if (m) ok(m[0]); });
    server.on('exit', c => no(new Error('board exited ' + c + ' ' + t)));
  });
}
const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
const button = (p, name) => p.getByRole('button', { name, exact: true });
const row = (p, name) => p.locator('.add-project-list button', { hasText: name });
/** The page on the welcome, before its Add a project is pressed. */
async function visit(c, width, mode, more = {}) {
  const phone = width < 500, url = await serve(c);
  const ctx = await browser.newContext({ viewport: { width, height: phone ? 844 : 900 }, deviceScaleFactor: 2, colorScheme: mode, reducedMotion: 'reduce', isMobile: phone, hasTouch: phone, ...more });
  const p = await ctx.newPage();
  p.setDefaultTimeout(20_000);
  p.on('pageerror', e => { console.error('page error', width, mode, e.message); process.exitCode = 1; });
  await p.goto(`${url}/?mode=${mode}`, { waitUntil: 'load' });
  await p.evaluate(() => document.fonts.ready);
  await p.waitForSelector('#rm-startup', { state: 'detached' });
  return p;
}
async function open(c, width, mode, more) {
  const p = await visit(c, width, mode, more);
  await p.locator('.welcome-add button').click();
  await p.locator('.add-project-list button').first().waitFor();
  return p;
}
async function shot(p, frame, width, mode) {
  const m = await p.evaluate(() => { const s = document.querySelector('.add-project'), f = s.querySelector('footer').getBoundingClientRect(); return { side: s.scrollWidth - innerWidth, foot: Math.round(f.bottom - innerHeight), buttons: [...s.querySelectorAll('button')].map(b => Math.round(b.getBoundingClientRect().height)), dark: document.documentElement.classList.contains('dark') }; });
  console.log(frame, width, mode, JSON.stringify(m));
  assert.equal(m.dark, mode === 'dark');
  assert.ok(m.side <= 0, 'nothing runs off the side');
  assert.ok(m.foot <= 0, 'the foot is on screen');
  if (width < 500 && side === 'after') assert.ok(m.buttons.every(h => h >= 44), 'the buttons are a thumb’s size');
  if (width >= 500) await p.mouse.move(0, 0); // no row lit by where the last press was
  await p.waitForTimeout(500);
  await p.screenshot({ path: `${out}/${frame}-${width}-${mode}-${side}.png`, animations: 'disabled', caret: 'hide' });
}
const boardOf = (p, project) => p.waitForURL(u => u.searchParams.get('project') === project).then(() => p.locator('.add-project').waitFor({ state: 'detached' }));
/** A worker's worktree can be made from it, and has Ringmaster's settings. */
function worktree(c, at) {
  c.git(at, 'worktree', 'add', '-q', `${at}-team/eng1`, '-b', 'feature/one', 'main');
  assert.ok(fs.existsSync(`${at}-team/eng1/.ringmaster/config.json`));
}
const note = (title, c, at) => said.push(`== ${title}\n${c.git(at, 'log', '--format=%s', '--name-status', 'main')}\nnot committed: ${c.git(at, 'status', '--porcelain') || 'nothing'}\n`);

async function list(width, mode) {
  const p = await open(computer(), width, mode);
  await shot(p, 'list', width, mode);
  await p.context().close();
}
/** The pages where nothing is changed yet. */
async function pages(width, mode) {
  const c = computer(), p = await open(c, width, mode);
  await row(p, 'glaze-recipes').click();
  await p.getByText('glaze-recipes isn’t in Git yet').waitFor();
  await row(p, 'glaze-recipes').scrollIntoViewIfNeeded();
  await shot(p, 'picked', width, mode);
  await button(p, 'Change').click();
  await row(p, 'kiln-photos').waitFor();
  await shot(p, 'browse', width, mode);
  await p.keyboard.press('Escape');
  await button(p, 'New project').click();
  await p.getByLabel('Name', { exact: true }).fill('tile catalogue');
  await shot(p, 'new', width, mode);
  await p.keyboard.press('Escape');
  await row(p, 'glaze-recipes').waitFor();
  assert.deepEqual(c.machine().projects, []);
  assert.ok(!fs.existsSync(`${c.home}/Projects/glaze-recipes/.git`));
  await p.context().close();
}
async function who(width, mode, named = true) {
  const p = await open(computer({ who: false, named }), width, mode);
  await row(p, 'glaze-recipes').click();
  await p.getByLabel('Your email').waitFor();
  assert.ok(await button(p, 'Add glaze-recipes').isDisabled());
  const seen = await p.evaluate(() => { const box = q => document.querySelector(q).getBoundingClientRect(); return [box('.add-project-list button[aria-pressed="true"]').top, box('.add-project-asks').bottom, box('.add-project footer').top]; });
  assert.ok(seen[0] >= 0 && seen[1] <= seen[2] + 1, `the picked folder and its questions are clear of the foot: ${seen}`);
  await shot(p, named ? 'who' : 'first', width, mode);
  await p.context().close();
}
/** A folder with files, added for real; then its files committed with the command the page shows. */
async function closing(width, mode) {
  const c = computer(), p = await open(c, width, mode), at = `${c.home}/Projects/glaze-recipes`;
  await row(p, 'glaze-recipes').click();
  await button(p, 'Add glaze-recipes').click();
  await p.getByText('glaze-recipes is set up').first().waitFor();
  await shot(p, 'closing', width, mode);
  assert.equal(c.git(at, 'log', '--format=%s', 'main'), 'Set up Ringmaster\nStart the project');
  assert.equal(c.git(at, 'status', '--porcelain'), '?? celadon.txt\n?? tests/');
  if (width === 1440 && mode === 'dark') {
    note('a plain folder with files, added', c, at);
    execSync(await p.locator('.add-project-commit code').last().textContent(), { env: c.env, shell: '/bin/bash', stdio: 'pipe' });
    assert.equal(c.git(at, 'status', '--porcelain'), '');
    worktree(c, at);
    note('the same, once the command the page shows was run', c, at);
  }
  await button(p, 'Open glaze-recipes').click();
  await boardOf(p, 'glaze-recipes');
  await p.context().close();
}
/** The clip: a new project, from the first press to its board, on the server that was running before it was made. */
async function fresh() {
  const size = { width: 1440, height: 900 }, c = computer(), p = await visit(c, 1440, 'dark', { deviceScaleFactor: 1, recordVideo: { dir: `${tmp}/video`, size } });
  await p.waitForTimeout(600);
  await p.locator('.welcome-add button').click();
  await row(p, 'glaze-recipes').waitFor();
  await p.waitForTimeout(900);
  await button(p, 'New project').click();
  await p.waitForTimeout(500);
  await p.keyboard.type('tile catalogue', { delay: 70 });
  await p.waitForTimeout(500);
  await button(p, 'Make tile-catalogue').click();
  // where Git is too old for one of the checks, the page says so first
  const more = button(p, 'Open tile-catalogue');
  await Promise.race([more.waitFor(), boardOf(p, 'tile-catalogue')]);
  if (await more.isVisible()) { await p.waitForTimeout(1500); await more.click(); }
  await boardOf(p, 'tile-catalogue');
  await p.waitForTimeout(2500);
  const video = p.video();
  await p.context().close();
  fs.copyFileSync(await video.path(), `${out}/new-project-1440.webm`);
  const at = `${c.home}/Projects/tile-catalogue`;
  assert.deepEqual(c.machine().projects, [at]);
  assert.equal(c.git(at, 'status', '--porcelain'), '');
  worktree(c, at);
  note('a new project', c, at);
}
/** A repo outside ~/Projects, and the folder looked in is remembered. */
async function elsewhere() {
  const c = computer(), p = await open(c, 1440, 'light');
  await button(p, 'Change').click();
  await row(p, 'Up to ~').click();
  await row(p, 'Work').click();
  await p.getByText('Git repo', { exact: true }).waitFor();
  await button(p, 'Look here').click();
  await row(p, 'client-site').click();
  assert.equal(c.machine().projectsFolder, '~/Work');
  await button(p, 'Add client-site').click();
  const more = button(p, 'Open client-site');
  await Promise.race([more.waitFor(), boardOf(p, 'client-site')]);
  if (await more.isVisible()) await more.click();
  await boardOf(p, 'client-site');
  assert.deepEqual(c.machine().projects, [`${c.home}/Work/client-site`]);
  note('a repo in ~/Work', c, `${c.home}/Work/client-site`);
  await p.context().close();
}

try {
  browser = await chromium.launch({ executablePath });
  const all = [1440, 390].flatMap(w => ['light', 'dark'].map(m => [w, m]));
  await Promise.all(all.map(a => list(...a)));
  if (side === 'after') {
    await Promise.all([pages(1440, 'dark'), pages(390, 'dark'), pages(1440, 'light'), who(390, 'dark'), who(390, 'dark', false)]);
    await Promise.all([...all.map(a => closing(...a)), elsewhere()]);
    await fresh(); // by itself, so nothing slows the clip
    fs.writeFileSync(`${out}/runs.txt`, said.join('\n'));
    console.log(said.join('\n'));
  }
} catch (e) { process.exitCode = 1; console.error('FAILED', e.stack); } finally {
  await browser?.close().catch(e => console.error('browser close:', e.message));
  for (const s of servers) if (s.exitCode === null && s.signalCode === null) { s.removeAllListeners('exit'); await new Promise(r => { s.once('exit', r); s.kill(); }); }
  fs.rmSync(tmp, { recursive: true, force: true });
}
