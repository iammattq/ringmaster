// T1075: Put it on GitHub for a project that is on the board already, from its row in Add a project to the repo's address, past
// names, an address, a folder's path and a computer's name with Upload anyway. On the real board server with a home of its own;
// GitHub is T1069's stand-in (test/t1069-gh.cjs) with bare repos in a folder: nothing leaves the computer. Run from board/ on the
// PC (t1075-pc.sh, which builds the board).
//   node e2e/t1075.mjs before <root>   the row, as the checkout at <root> has it
//   node e2e/t1075.mjs after           every frame, and runs.txt
// Frames in $HEAVY_OUT, <frame>-<width>-<mode>-<before|after>.png: row, found (the list with Upload anyway, opened to its end) and
// secret (the same with a key found too, so no button).
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';

const [side, root = path.resolve('..')] = process.argv.slice(2), out = process.env.HEAVY_OUT;
assert.ok(['before', 'after'].includes(side) && out, 'before or after, with HEAVY_OUT');
const tmp = fs.realpathSync.native(fs.mkdtempSync('/tmp/t1075-'));
const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(RINGMASTER|GIT|GH|GITHUB)_/.test(k)));
const servers = [], said = [];
// made up, and put together here so that no file of this repo holds what the push check looks for
const TOKEN = 'gh' + 'p_' + 'a1B2'.repeat(10), MAIL = who => [who, 'kiln-and-co.org'].join('@'), HOME = ['', 'home', 'sam'].join('/');
let browser, n = 0;

/** A computer of its own with two projects on the board: one with a remote, and one without, which names the other, a third, people,
 *  a folder and a computer in what is saved. */
function computer() {
  const at = `${tmp}/${++n}`, home = `${at}/home/sam`, P = `${home}/Projects`, one = `${P}/glaze-recipes`, two = `${P}/tide-clock`;
  const env = { ...clean, HOME: home, GIT_CONFIG_GLOBAL: `${at}/gitconfig`, GIT_CONFIG_NOSYSTEM: '1', RINGMASTER_GH: `${at}/gh`, RINGMASTER_CONFIG: `${at}/machine.json`, RINGMASTER_HARNESS: `${at}/h`, RINGMASTER_STATE_ROOT: `${at}/state`,
    RINGMASTER_CLAUDE_SESSIONS: `${at}/sessions`, RINGMASTER_BOARD_PORT: '0', RINGMASTER_BOARD_DIST: `${root}/board/dist`, RINGMASTER_NOTIFY: 'off', RINGMASTER_ASKER: 'off', RINGMASTER_USAGE_DIR: `${at}/usage` };
  const put = (f, t) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, t); };
  put(env.GIT_CONFIG_GLOBAL, `[user]\n\tname = Sam\n\temail = sam@example.com\n[url "file://${at}/github/"]\n\tinsteadOf = https://github.com/\n`);
  put(env.RINGMASTER_GH, fs.readFileSync(path.resolve('../test/t1069-gh.cjs'), 'utf8').replace(/^#!.*/, `#!${process.execPath}`));
  fs.chmodSync(env.RINGMASTER_GH, 0o755);
  put(`${at}/gh.json`, JSON.stringify({ account: 'sam-example', token: TOKEN }));
  const git = (cwd, ...a) => execFileSync('git', ['-C', cwd, ...a], { env, encoding: 'utf8' }).trim();
  const save = (cwd, words) => { git(cwd, 'add', '-A'); git(cwd, 'commit', '-qm', words); };
  for (const p of [one, two]) {
    put(`${p}/.ringmaster/config.json`, JSON.stringify({ name: path.basename(p) }));
    put(`${p}/.ringmaster/decisions.json`, JSON.stringify({ decide: [], look: [], run: [] }));
    put(`${p}/README.md`, 'x\n');
    git(p, 'init', '-q', '-b', 'main'); save(p, 'Set up Ringmaster');
  }
  git(two, 'remote', 'add', 'origin', 'https://github.com/sam-example/tide-clock.git');
  put(`${P}/loom-notes/README.md`, 'x\n'); git(`${P}/loom-notes`, 'init', '-q');
  put(`${one}/docs/plan.md`, `Like tide-clock.\nThe colours are from Tide Clock too.\n`); put(`${one}/src/clock.js`, '// from tide-clock\n');
  put(`${one}/docs/people.md`, ['ada', 'bo', 'cy', 'dee', 'eli', 'fay'].map(w => `Ask ${MAIL(w)}`).join('\n') + '\n');
  put(`${one}/scripts/fire.sh`, `cd ${HOME}/Projects/glaze-recipes\nssh kiln-room\n`); put(`${one}/scripts/cool.sh`, `cd ${HOME}/Projects\n`);
  save(one, 'Recipes, and how to fire them');
  put(env.RINGMASTER_CONFIG, JSON.stringify({ designer: 'Sam', computer: 'studio', pc: 'sam@kiln-room', privateNames: ['moss-garden'], tailscale: { cli: `${at}/none` }, projects: [one, two] }));
  return { at, home, env, git, put, save, one, repos: () => JSON.parse(fs.readFileSync(`${at}/gh.json`, 'utf8')).repos ?? [] };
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
/** Add a project, over the board of the project that is on it. */
async function open(c, width, mode) {
  const phone = width < 500, url = await serve(c);
  const ctx = await browser.newContext({ viewport: { width, height: phone ? 844 : 900 }, deviceScaleFactor: 2, colorScheme: mode, reducedMotion: 'reduce', isMobile: phone, hasTouch: phone });
  const p = await ctx.newPage();
  p.setDefaultTimeout(10_000);
  p.on('pageerror', e => { console.error('page error', width, mode, e.message); process.exitCode = 1; });
  c.replies = [];
  p.on('response', async r => { if (/\/api\/github/.test(r.url())) c.replies.push(await r.text().catch(() => '')); });
  await p.goto(`${url}/?project=tide-clock&mode=${mode}`, { waitUntil: 'load' });
  await p.evaluate(() => document.fonts.ready);
  await p.waitForSelector('#rm-startup', { state: 'detached' });
  if (phone) {
    await p.locator('[data-menu-button]').click();
    await p.locator('[data-menu-row="projects"]').click();
    await p.locator('[data-menu-project]').first().waitFor();
  } else { await p.locator('.switcher-button').click(); await p.locator('.switcher-list').waitFor(); }
  await p.getByText('Add a project', { exact: true }).click();
  await p.locator('.add-project-list button').first().waitFor();
  return p;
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
  // and again: the space over the title grows with the window
  for (let tall = m.tall, i = 0; taller && tall > p.viewportSize().height && i < 5; i++) {
    await p.setViewportSize({ width, height: tall });
    tall = await p.evaluate(() => document.querySelector('.add-project').scrollHeight);
  }
  if (taller) assert.ok(await p.evaluate(() => { const s = document.querySelector('.add-project'); return s.scrollHeight <= s.clientHeight; }), 'the whole page is in the picture');
  await p.waitForTimeout(500);
  await p.screenshot({ path: `${out}/${frame}-${width}-${mode}-${side}.png`, animations: 'disabled', caret: 'hide' });
  if (taller) await p.setViewportSize(was);
}
const row = p => p.getByRole('button', { name: 'Put it on GitHub: glaze-recipes', exact: true });
const none = (c, words) => assert.ok(![...c.replies, c.log].some(t => t.includes(words)));

/** From the row to the repo's address, and to its board; then a push by hand of the same names. */
async function whole(width, mode) {
  const c = computer(), p = await open(c, width, mode);
  await shot(p, 'row', width, mode);
  if (side === 'before') return p.context().close();
  assert.equal(await p.getByRole('button', { name: /^Put it on GitHub/ }).count(), 1, 'none for the one with a remote, or one not on the board');
  await row(p).click();
  await button(p, 'Upload anyway').waitFor();
  assert.deepEqual(c.repos(), [], 'looking makes nothing');
  await button(p, 'Show all 9').click();
  await shot(p, 'found', width, mode);
  await button(p, 'Upload anyway').click();
  const link = p.locator('.add-project section a');
  await link.waitFor();
  assert.equal(await link.getAttribute('href'), 'https://github.com/sam-example/glaze-recipes');
  assert.deepEqual(c.repos().map(r => [r.full_name, r.private]), [['sam-example/glaze-recipes', true]]);
  const there = c.git(`${c.at}/github/sam-example/glaze-recipes.git`, 'for-each-ref', '--format=%(refname) %(objectname)');
  assert.equal(there, `refs/heads/main ${c.git(c.one, 'rev-parse', 'main')}`);
  const kept = JSON.parse(fs.readFileSync(`${c.at}/state/glaze-recipes/github-allowed.json`, 'utf8'));
  assert.deepEqual([kept.repo, kept.allowed.length], ['sam-example/glaze-recipes', 9]);
  for (const words of ['kiln-and-co', 'kiln-room', HOME]) assert.ok(!c.log.includes(words), 'nothing found is in the log');
  none(c, TOKEN);
  if (width === 1440 && mode === 'light') said.push(`== on the board, no remote: Put it on GitHub from its row, Upload anyway\nremote: ${c.git(c.one, 'config', 'remote.origin.url')}\non the stand-in: ${there}\nlet through: ${kept.allowed.length} values, for ${kept.repo}`);
  await button(p, 'Open glaze-recipes').click();
  await p.waitForURL(u => u.searchParams.get('project') === 'glaze-recipes');
  await p.locator('.add-project').waitFor({ state: 'detached' });
  await p.context().close();
}
/** The same with a key in an earlier commit: listed, and no button. */
async function secret(width, mode) {
  const c = computer();
  c.put(`${c.one}/src/send.js`, `\n\nconst key = "${TOKEN}";\n`); c.save(c.one, 'Send it'); fs.rmSync(`${c.one}/src/send.js`); c.save(c.one, 'Not like that');
  const p = await open(c, width, mode);
  await row(p).click();
  await p.getByText('src/send.js').waitFor();
  for (const name of ['Upload anyway', 'Put it on GitHub', 'Try again']) assert.equal(await button(p, name).count(), 0, name);
  await shot(p, 'secret', width, mode);
  none(c, TOKEN);
  assert.deepEqual(c.repos(), []);
  await p.context().close();
}

try {
  browser = await chromium.launch({ executablePath });
  const all = [1440, 390].flatMap(w => ['light', 'dark'].map(m => [w, m]));
  await Promise.all(all.flatMap(a => [whole(...a), ...(side === 'after' ? [secret(...a)] : [])]));
  if (side === 'after') { fs.writeFileSync(`${out}/runs.txt`, said.join('\n')); console.log(said.join('\n')); }
} catch (e) {
  process.exitCode = 1; console.error('FAILED', e.stack);
  for (const p of browser?.contexts().flatMap(c => c.pages()) ?? []) console.error('a page then:', (await p.locator('.add-project').innerText({ timeout: 1000 }).catch(() => 'the board')).replace(/\n+/g, ' | '));
} finally {
  await browser?.close().catch(e => console.error('browser close:', e.message));
  for (const s of servers) if (s.exitCode === null && s.signalCode === null) { s.removeAllListeners('exit'); await new Promise(r => { s.once('exit', r); s.kill(); }); }
  fs.rmSync(tmp, { recursive: true, force: true });
}
