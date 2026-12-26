// T961: a project that runs on another computer. Run from board/ on the PC (t961-pc.sh, which builds the board). The real
// board server, with a home of its own that holds a few git repos in ~/Projects.
//   node e2e/t961.mjs     <frame>-<width>-<mode>.png and terminal.txt in $HEAVY_OUT
// frames: elsewhere (the page for a project of another computer), name (this computer's name asked with a new project) and
// commit (how to commit its settings, once added), each at 390 and 1440, light and dark. New screens, so no before.
// terminal.txt: what `ringmaster init` and terminal setup's plain mode print for the same.
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { chromium } from 'playwright-core';
import { firstProject } from '../../core/setup/flow.mjs';
import { plainPages } from '../../core/setup/plain.mjs';

const repo = path.resolve('..'), out = process.env.HEAVY_OUT;
const tmp = fs.realpathSync.native(fs.mkdtempSync('/tmp/t961-'));
const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(RINGMASTER|GIT)_/.test(k)));
const [maj, min] = execFileSync('git', ['--version'], { encoding: 'utf8' }).match(/\d+/g).map(Number), oldGit = maj < 2 || (maj === 2 && min < 54);
const servers = [];
let browser;

/** A computer of its own: `machine` its settings; ledger came with settings that name laptop, the rest are new. */
function computer(name, machine) {
  const at = `${tmp}/${name}`, home = `${at}/home`;
  const env = { ...clean, HOME: home, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', RINGMASTER_CONFIG: `${at}/machine.json`, RINGMASTER_HARNESS: `${at}/h`, RINGMASTER_STATE_ROOT: `${at}/state`,
    RINGMASTER_CLAUDE_SESSIONS: `${at}/sessions`, RINGMASTER_BOARD_PORT: '0', RINGMASTER_BOARD_DIST: `${repo}/board/dist`, RINGMASTER_NOTIFY: 'off', RINGMASTER_ASKER: 'off', RINGMASTER_USAGE_DIR: `${at}/usage` };
  for (const f of ['field-notes', 'ledger', 'pottery-shop']) { fs.mkdirSync(`${home}/Projects/${f}`, { recursive: true }); execFileSync('git', ['-C', `${home}/Projects/${f}`, 'init', '-q', '-b', 'main'], { env }); }
  fs.mkdirSync(`${home}/Projects/ledger/.ringmaster`);
  fs.writeFileSync(`${home}/Projects/ledger/.ringmaster/config.json`, JSON.stringify({ name: 'ledger', computer: 'laptop' }));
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
  assert.ok(m.buttons.length > 2, 'its buttons are found');
  if (width < 500) assert.ok(m.buttons.every(h => h >= 44), 'the buttons are a thumb’s size');
  await p.waitForTimeout(500);
  await p.screenshot({ path: `${out}/${frame}-${width}-${mode}.png`, animations: 'disabled', caret: 'hide' });
}
async function elsewhere(url, width, mode) {
  const p = await open(url, width, mode);
  await p.locator('.add-project-list button', { hasText: 'Runs on laptop' }).click();
  await p.getByText('ledger already runs on laptop').waitFor();
  await shot(p, 'elsewhere', width, mode);
  await button(p, 'Back to the list').click();
  await p.locator('.add-project-list button').first().waitFor();
  await p.context().close();
}
/** The name asked, then a real add and its command. A computer each, since only the first project asks. */
async function naming(width, mode) {
  const c = computer(`new-${width}-${mode}`, {}), url = await serve(c), p = await open(url, width, mode);
  await p.locator('.add-project-list button', { hasText: 'pottery-shop' }).click();
  const field = p.getByLabel('This computer’s name');
  assert.match(await field.inputValue(), /^(laptop 2|desktop|mac)$/); // the name offered: ledger's laptop is taken
  await shot(p, 'name', width, mode);
  await field.fill('studio');
  await button(p, 'Add pottery-shop').click();
  await p.getByText('so your other computers know').waitFor();
  await shot(p, 'commit', width, mode);
  assert.equal(JSON.parse(fs.readFileSync(`${c.home}/Projects/pottery-shop/.ringmaster/config.json`, 'utf8')).computer, 'studio');
  await button(p, 'Open pottery-shop').click();
  await p.waitForURL(u => u.searchParams.get('project') === 'pottery-shop');
  await p.context().close();
}
/** Going ahead for real: the board opens, and the name in the repo stays laptop. */
async function anyway() {
  const c = computer('anyway', { computer: 'studio' }), p = await open(await serve(c), 1440, 'dark');
  await p.locator('.add-project-list button', { hasText: 'ledger' }).click();
  await button(p, 'Set it up on studio anyway').click();
  // a git below 2.54 has one check fewer: the page says so, and opens the board on a press
  if (oldGit) { await p.getByText('needs Git 2.54 or newer').waitFor(); await button(p, 'Open ledger').click(); }
  await p.waitForURL(u => u.searchParams.get('project') === 'ledger');
  assert.equal(JSON.parse(fs.readFileSync(`${c.home}/Projects/ledger/.ringmaster/config.json`, 'utf8')).computer, 'laptop');
  console.log('set up here anyway: the board opened, and the repo still says laptop');
}
async function terminal() {
  let t = '';
  const c = computer('terminal', {}), words = s => s.replaceAll(c.home, '/home/sam').replaceAll(c.at, '/home/sam/.config');
  const init = (folder, ...a) => { const r = spawnSync(process.execPath, [`${repo}/core/init.mjs`, ...a], { cwd: `${c.home}/Projects/${folder}`, env: c.env, encoding: 'utf8' }); t += `\n$ cd ~/Projects/${folder} && ringmaster init ${a.join(' ')}\n${r.stdout}${r.stderr}(exit ${r.status})\n`; };
  init('ledger');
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
  await setup('a new project on a computer with no name', ['~/Projects/pottery-shop', 'omen', 'studio', '']);
  await setup('a project that runs on another computer', ['~/Projects/ledger', 'y', '']);
  fs.writeFileSync(`${out}/terminal.txt`, words(t).trimStart());
  console.log(words(t));
}
try {
  browser = await chromium.launch({ executablePath });
  const url = await serve(computer('some', { computer: 'studio' }));
  const all = [1440, 390].flatMap(w => ['light', 'dark'].map(m => [w, m]));
  await Promise.all([...all.map(a => elsewhere(url, ...a)), ...all.map(a => naming(...a)), anyway(), terminal()]);
} catch (e) { process.exitCode = 1; console.error('FAILED', e.stack); } finally {
  await browser?.close().catch(e => console.error('browser close:', e.message));
  for (const s of servers) if (s.exitCode === null && s.signalCode === null) { s.removeAllListeners('exit'); await new Promise(r => { s.once('exit', r); s.kill(); }); }
  fs.rmSync(tmp, { recursive: true, force: true });
}
