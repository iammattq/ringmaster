// T975: what the add screen says about a repo's own commands and about Git checks that aren't on. Run from board/ on the PC
// (t975-pc.sh, which builds the board). The real board server, with a home of its own that holds a git repo in ~/Projects.
//   node e2e/t975.mjs     <frame>-<width>-<mode>-after.png and terminal.txt in $HEAVY_OUT
// frames: commands (the repo's commands, before a second press adds it) and checks (added, with both Git checks off: needs
// a git below 2.54, as the PC's is), each at 390 and 1440, light and dark. New words and screens, so no before.
// terminal.txt: what `ringmaster init` and terminal setup's plain mode print for the same repo.
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { chromium } from 'playwright-core';
import { firstProject } from '../../core/setup/flow.mjs';
import { plainPages } from '../../core/setup/plain.mjs';

const repo = path.resolve('..'), out = process.env.HEAVY_OUT;
const tmp = fs.realpathSync.native(fs.mkdtempSync('/tmp/t975-'));
const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(RINGMASTER|GIT)_/.test(k)));
const [maj, min] = execFileSync('git', ['--version'], { encoding: 'utf8' }).match(/\d+/g).map(Number);
assert.ok(maj < 2 || (maj === 2 && min < 54), 'a git below 2.54, for the checks frame');
const servers = [];
let browser;

const CONFIG = { name: 'pottery-shop', teamDir: '../pottery-team', install: 'pnpm install --frozen-lockfile --silent', suite: 'pnpm test', extraWatch: ['scripts/kiln-watch.mjs'], deploy: 'rsync -a --delete dist/ deploy@pottery.example:/srv/www/pottery-shop/releases/{version}/ && ssh deploy@pottery.example ln -sfn releases/{version} current' };
/** A computer of its own: `machine` its settings. pottery-shop came with commands, and has Git hooks of its own. */
function computer(name, machine) {
  const at = `${tmp}/${name}`, home = `${at}/home`;
  const env = { ...clean, HOME: home, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', RINGMASTER_CONFIG: `${at}/machine.json`, RINGMASTER_HARNESS: `${at}/h`, RINGMASTER_STATE_ROOT: `${at}/state`,
    RINGMASTER_CLAUDE_SESSIONS: `${at}/sessions`, RINGMASTER_BOARD_PORT: '0', RINGMASTER_BOARD_DIST: `${repo}/board/dist`, RINGMASTER_NOTIFY: 'off', RINGMASTER_ASKER: 'off', RINGMASTER_USAGE_DIR: `${at}/usage` };
  const shop = `${home}/Projects/pottery-shop`;
  for (const f of ['field-notes', 'pottery-shop']) { fs.mkdirSync(`${home}/Projects/${f}`, { recursive: true }); execFileSync('git', ['-C', `${home}/Projects/${f}`, 'init', '-q', '-b', 'main'], { env }); }
  execFileSync('git', ['-C', shop, 'config', 'core.hooksPath', '.husky'], { env });
  fs.mkdirSync(`${shop}/.ringmaster`);
  fs.writeFileSync(`${shop}/.ringmaster/config.json`, JSON.stringify(CONFIG));
  fs.writeFileSync(`${shop}/.ringmaster/decisions.json`, JSON.stringify({ decide: [], look: [], run: [{ id: 'R-kiln', title: 'Plug the kiln in', verify: 'sh scripts/kiln-on.sh' }] }));
  // no Tailscale to ask: the PC's own network stays out of it
  fs.writeFileSync(`${at}/machine.json`, JSON.stringify({ designer: 'Sam', tailscale: { cli: `${at}/none` }, projects: [], ...machine }));
  return { at, home, env };
}
async function serve({ at, env }) {
  const server = spawn(process.execPath, [`${repo}/core/board/server.mjs`], { cwd: at, env, stdio: ['ignore', 'pipe', 'inherit'] });
  servers.push(server);
  return new Promise((ok, no) => {
    let t = '';
    server.stdout.on('data', d => { t += d; const m = /http:\/\/localhost:\d+/.exec(t); if (m) ok(m[0]); });
    server.on('exit', c => no(new Error('board exited ' + c + ' ' + t)));
  });
}
const executablePath = [process.env.CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
/** A computer with no name goes by the PC's own: the pictures say `studio`. */
const named = async r => { const res = await r.fetch(), v = await res.json(); await r.fulfill({ response: res, json: { ...v, computer: 'studio' } }); };
const button = (p, name) => p.getByRole('button', { name, exact: true });
async function open(url, width, mode) {
  const phone = width < 500;
  const ctx = await browser.newContext({ viewport: { width, height: phone ? 844 : 900 }, deviceScaleFactor: 2, colorScheme: mode, reducedMotion: 'reduce', isMobile: phone, hasTouch: phone });
  const p = await ctx.newPage();
  p.setDefaultTimeout(20_000);
  p.on('pageerror', e => { console.error('page error', width, mode, e.message); process.exitCode = 1; });
  await p.route('**/api/hello', named);
  await p.route('**/api/repos', named);
  await p.goto(`${url}/?mode=${mode}`, { waitUntil: 'load' });
  await p.evaluate(() => document.fonts.ready);
  await p.waitForSelector('#rm-startup', { state: 'detached' });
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
  assert.ok(m.buttons.length > 1, 'its buttons are found');
  if (width < 500) assert.ok(m.buttons.every(h => h >= 44), 'the buttons are a thumb’s size');
  await p.waitForTimeout(500);
  await p.screenshot({ path: `${out}/${frame}-${width}-${mode}-after.png`, animations: 'disabled', caret: 'hide' });
}
/** The commands, then a no and a yes for real: nothing is registered before the second press. */
async function commands(width, mode) {
  const c = computer(`c-${width}-${mode}`, { computer: 'studio' }), url = await serve(c), p = await open(url, width, mode);
  const listed = () => JSON.parse(fs.readFileSync(`${c.at}/machine.json`, 'utf8')).projects;
  const first = async () => {
    await p.locator('.add-project-list button', { hasText: 'pottery-shop' }).click();
    await button(p, 'Add pottery-shop').click();
    await p.getByText('pottery-shop brings its own commands').waitFor();
  };
  await first();
  assert.deepEqual((await p.locator('.add-project-runs code').allTextContents()).sort(), [`node ${CONFIG.extraWatch[0]}`, CONFIG.install, CONFIG.suite, CONFIG.deploy, `${c.home}/Projects/pottery-team`, 'sh scripts/kiln-on.sh'].sort());
  assert.deepEqual(await p.locator('.add-project-runs code span').evaluateAll(all => all.filter(s => s.textContent.startsWith('-') && s.getBoundingClientRect().height > 30).map(s => s.textContent)), [], 'no flag is split over two rows');
  await shot(p, 'commands', width, mode);
  await button(p, 'Back to the list').click();
  assert.deepEqual(listed(), []);
  await first();
  await button(p, 'Add pottery-shop with these commands').click();
  await p.getByText('two Git checks aren’t on').waitFor();
  assert.deepEqual(listed(), [`${c.home}/Projects/pottery-shop`]);
  await p.locator('.add-project').evaluate(s => s.scrollTo(0, s.scrollHeight));
  await shot(p, 'checks', width, mode);
  await button(p, 'Open pottery-shop').click();
  await p.waitForURL(u => u.searchParams.get('project') === 'pottery-shop');
  await p.context().close();
}
async function terminal() {
  let t = '';
  const c = computer('terminal', { computer: 'studio' }), words = s => s.replaceAll(c.home, '/home/sam').replaceAll(c.at, '/home/sam/.config');
  const init = (folder, ...a) => { const r = spawnSync(process.execPath, [`${repo}/core/init.mjs`, ...a], { cwd: `${c.home}/Projects/${folder}`, env: c.env, encoding: 'utf8' }); t += `\n$ cd ~/Projects/${folder} && ringmaster init ${a.join(' ')}\n${r.stdout}${r.stderr}(exit ${r.status})\n`; };
  init('pottery-shop');
  init('field-notes');
  const setup = async (title, answers) => {
    const input = new PassThrough(), output = new PassThrough();
    output.on('data', d => { t += d; });
    t += `\n== ${title} (terminal setup, plain; answers: ${answers.map(a => a || 'enter').join(', ')})\n`;
    const ui = plainPages({ input, output });
    input.end(answers.join('\n') + '\n');
    await firstProject(ui, { env: c.env, root: repo, home: c.home, cwd: '/', io: { network: async () => ['omen'] } });
    ui.stop();
    t += '\n';
  };
  await setup('a repo that brings commands of its own', ['~/Projects/pottery-shop', 'y', '']);
  fs.writeFileSync(`${out}/terminal.txt`, words(t).trimStart());
  console.log(words(t));
}
try {
  browser = await chromium.launch({ executablePath });
  await Promise.all([...[1440, 390].flatMap(w => ['light', 'dark'].map(m => commands(w, m))), terminal()]);
} catch (e) { process.exitCode = 1; console.error('FAILED', e.stack); } finally {
  await browser?.close().catch(e => console.error('browser close:', e.message));
  for (const s of servers) if (s.exitCode === null && s.signalCode === null) { s.removeAllListeners('exit'); await new Promise(r => { s.once('exit', r); s.kill(); }); }
  fs.rmSync(tmp, { recursive: true, force: true });
}
