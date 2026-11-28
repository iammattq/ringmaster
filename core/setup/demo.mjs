// The setup's steps on a scripted machine (T256), for recordings only (record.sh steps): the real intro, pages and
// flow, but the checks answer from the script below, so the fix and the failure screens can be shown on a machine
// that has everything. Nothing on the machine is checked or changed: the fix's command is a stand-in that prints.
// With --mac (T273), a Mac's checks: macOS and Homebrew first, Apple's git (offered Homebrew's), the Keychain's sign-in.
// With --doctor (T277), `ringmaster setup --doctor` twice: a healthy machine, then one with the board's unit failed (so
// the board doesn't answer), the watchdog's timer stopped and Codex missing: Codex's install (optional) and the
// timer's fix get a no, the board's a yes.
//   node core/setup/demo.mjs [--no-anim] [--mac] [--doctor]
import { spawn } from 'node:child_process';
import { runIntro } from './intro.mjs';
import { checkMachine, doctor, pages, versionChecks } from './flow.mjs';
import { runningChecks } from './running.mjs';
import { capabilities, later, SLOW } from './term.mjs';

const reduced = process.argv.includes('--no-anim');
const mac = process.argv.includes('--mac');
const wait = later;
// pnpm is missing until its fix runs; the sign-in is missing on the first look, there on the second
let pnpm = false, signin = 0;
// Codex (optional, T277) is there, signed in, until the doctor's second run
let codex = true;
const answers = {
  'systemctl --user show-environment': [220, 0, ''], 'systemctl --version': [10, 0, 'systemd 258 (258.1)'],
  'claude --version': [380, 0, '2.1.4 (Claude Code)'], 'git --version': [140, 0, 'git version 2.54.1'],
  'flock --version': [90, 0, 'flock from util-linux 2.41'], 'python3 --version': [120, 0, 'Python 3.13.1'],
  'sh -c command -v ghostty': [90, 0, '/usr/bin/ghostty'], 'sh -c command -v curl': [10, 0, '/usr/bin/curl'],
  ...mac && {
    'sw_vers -productVersion': [60, 0, '15.1'], 'brew --version': [240, 0, 'Homebrew 4.4.30'],
    'git --version': [140, 0, 'git version 2.39.5 (Apple Git-154)'], 'flock --version': [90, 0, 'flock 0.4.0'],
    'sh -c test -d /Applications/Ghostty.app || test -d \'/Users/you/Applications/Ghostty.app\'': [90, 0, ''],
    'brew --prefix': [40, 0, '/opt/homebrew'],
    'env HOMEBREW_NO_AUTO_UPDATE=1 HOMEBREW_NO_INSTALLED_DEPENDENTS_CHECK=1 HOMEBREW_NO_INSTALL_CLEANUP=1 brew install --dry-run git': [600, 0, '==> Would install 4 formulae:\ngettext libunistring pcre2 git'],
    'env HOMEBREW_NO_AUTO_UPDATE=1 HOMEBREW_NO_INSTALLED_DEPENDENTS_CHECK=1 HOMEBREW_NO_INSTALL_CLEANUP=1 brew install --dry-run pnpm': [500, 0, '==> Would install 1 formula:\npnpm'],
  },
};
const exec = async (cmd, args = []) => {
  const key = [cmd, ...args].join(' ');
  // on a Mac the sign-in is the Keychain item: missing on the first look, there on the second
  if (key.startsWith('security ')) { await wait(120); return signin++ > 0 ? { code: 0, out: 'class: "genp"' } : { code: 44, out: 'The specified item could not be found in the keychain.' }; }
  if (key === 'codex --version') { await wait(150); return codex ? { code: 0, out: 'codex-cli 0.169.0' } : { code: 127, out: '' }; }
  if (key === 'codex login status') { await wait(200); return { code: 0, out: '' }; }
  if (key === 'sh -c command -v npm') { await wait(10); return { code: 0, out: '/usr/bin/npm' }; }
  if (key === 'pnpm --version') { await wait(260); return pnpm ? { code: 0, out: '12.23.0' } : { code: 127, out: '' }; }
  const [ms, code, out] = answers[key] ?? [50, 127, ''];
  await wait(ms);
  return { code, out };
};
const read = p => (p === '/etc/os-release' ? 'ID=arch\n' : !mac && p.endsWith('.credentials.json') && signin++ > 0 ? '{"claudeAiOauth":{"accessToken":"x","subscriptionType":"max"}}' : null);
const lines = ls => `for l in ${ls.map(l => `'${l}'`).join(' ')}; do echo "$l"; sleep ${0.35 * SLOW}; done`;
const COREPACK = ['Preparing pnpm@12.23.0 for immediate activation...', 'Fetching https://registry.npmjs.org/pnpm/-/pnpm-12.23.0.tgz', 'Unpacking pnpm 12.23.0 (2.1 MB)', 'Linking ~/.local/bin/pnpm -> corepack', 'Linking ~/.local/bin/pnpx -> corepack'];
const brew = f => [`==> Fetching downloads for: ${f}`, `==> Pouring ${f}--1.0.arm64_sequoia.bottle.tar.gz`, `/opt/homebrew/Cellar/${f}/1.0: 12 files, 2.1MB`];
// the fix's command is a stand-in that prints: corepack's lines, or Homebrew's on a Mac (git's fix makes git 2.54)
const spawnFn = (bash, args, opts) => {
  const cmd = args[1] ?? '';
  if (cmd.includes('pnpm')) pnpm = true;
  const brewed = cmd.replace(/^(HOMEBREW_\w+=1 )+/, '');
  if (brewed === 'brew install git') answers['git --version'] = [140, 0, 'git version 2.54.1'];
  return spawn(bash, ['-c', lines(brewed.startsWith('brew install ') ? brew(brewed.slice(13)) : COREPACK)], opts);
};

const sick = { units: {}, board: true };
if (process.argv.includes('--doctor')) {
  const unit = u => sick.units[u] ?? 'active';
  const doctorExec = async (cmd, args = []) => {
    const key = [cmd, ...args].join(' ');
    if (key.startsWith('systemctl --user is-active ')) { await wait(70); const u = unit(args[2]); return { code: u === 'active' ? 0 : 3, out: u }; }
    if (key.startsWith('systemctl --user is-enabled ')) { await wait(20); return { code: 0, out: 'enabled' }; }
    if (key.startsWith('ssh ')) { await wait(400); return { code: 0, out: '' }; }
    return exec(cmd, args);
  };
  const VERSIONS = [
    { id: 'harness', label: 'harness copy', state: 'ok', found: 'a3b89faa; last sync 2026-11-27T10:42:07Z' },
    { id: 'board', label: 'board server', state: 'ok', found: 'a3b89faa on port 4777' },
    { id: 'page:my-app', label: 'page, my-app', state: 'ok', found: 'a3b89faa' },
    { id: 'phone', label: 'phone', state: 'skip', found: 'not set up (remoteHost in the machine config, behind tailscale serve)' },
    { id: 'notify', label: 'notifications', state: 'ok', found: 'desktop notifications on (notify-send)' },
    { id: 'doorbell:my-app', label: 'doorbell, my-app', state: 'ok', found: 'a3b89faa' },
  ];
  const running = () => {
    const list = runningChecks({ exec: doctorExec, env: {}, home: '/home/you', platform: 'linux', sleep: wait, machine: { pc: 'pc', projects: [] }, version: async () => { await wait(120); return sick.board ? { version: 'a3b89faa' } : null; } });
    list.splice(4, 0, { id: 'doorbell:my-app', label: "my-app's doorbell", run: async () => { await wait(90); return { state: 'ok', found: 'rings, loaded 2026-11-27 10:42 (it names no pid to check)' }; } });
    return list;
  };
  // the fix's command is a stand-in that prints systemd's quiet start, and the unit (and so the board) comes back
  const start = (bash, args, opts) => {
    const u = (args[1] ?? '').split(' ').at(-1);
    sick.units[u] = 'active';
    if (u === 'ringmaster-board.service') sick.board = true;
    return spawn(bash, ['-c', lines([`Started ${u}.`])], opts);
  };
  const term = await runIntro({ reduced: true, keep: true });
  if (!term) process.exit(0);
  const ui = pages(term, { ...capabilities(), reduced });
  const quit = code => { ui.stop(); term.restore(); process.exit(code); };
  ui.onQuit(() => quit(0));
  process.stdout.on('resize', () => ui.redraw());
  const io = { exec: doctorExec, read, env: { ...process.env, ANTHROPIC_API_KEY: '' }, platform: 'linux', home: '/home/you', spawn: start };
  pnpm = true; signin = 1;
  await doctor(ui, { ...io, versions: versionChecks(async () => { await wait(300); return VERSIONS; }, r => r), running: running() });
  Object.assign(sick, { units: { 'ringmaster-board.service': 'failed', 'ringmaster-watchdog.timer': 'inactive' }, board: false });
  codex = false;
  await doctor(ui, { ...io, versions: versionChecks(async () => { await wait(300); return VERSIONS.map(v => (v.id === 'board' ? { ...v, state: 'warn', found: 'no server answering on port 4777' } : v)); }, r => r), running: running() });
  quit(0);
}
const term = await runIntro({ reduced, keep: true });
if (!term) process.exit(0);
const ui = pages(term, { ...capabilities(), reduced });
const quit = code => { ui.stop(); term.restore(); process.exit(code); };
ui.onQuit(() => quit(0));
process.stdout.on('resize', () => ui.redraw());
await checkMachine(ui, { exec, read, spawn: spawnFn, env: { ...process.env, ANTHROPIC_API_KEY: '' }, platform: mac ? 'darwin' : 'linux', home: mac ? '/Users/you' : '/home/you' });
Object.assign(ui.page, { keys: 'enter close' });
ui.update();
await ui.key(['enter']);
quit(0);
