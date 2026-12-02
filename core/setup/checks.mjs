// What `ringmaster setup` checks on this machine (T256), docs/install.md's needs, in order. Each check runs real
// commands (through `exec`, so tests can stand in for the machine) and says one of:
//   ok    found, and what was found;
//   warn  found but short of the best (old git), or missing and optional (a terminal): the setup goes on;
//   fix   missing, and the setup can fix it without sudo: the exact command and why, run only after a yes (`did`
//         names the change for the list at the end, with its `undo`);
//   fail  missing, and only you can fix it (sudo, a sign-in): the exact commands and why; `r` checks it again;
//   ask   a question with lettered `options` (where members run, T393): `answer(key)` takes the pick and says the
//         row's result.
// A fail may offer `skip`: going on without it, and what that means. A skip's `then()` does what the skip means (the
// other choice of where members run) and may name a check to run again from.
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { KEYCHAIN_SERVICE } from '../board/usage-collect.mjs';
import { read as readMachine, set as setMachine } from '../machine.mjs';

/** Runs `cmd args`, no stdin; resolves `{ code, out }` (stdout and stderr), never rejects: missing is 127, too slow 124.
 *  A script with no #! line (npm's pnpm is one) is ENOEXEC to node, as it isn't to a shell: it runs through sh. */
export function run(cmd, args = [], { env = process.env, timeout = 15000, spawnFn = spawn } = {}) {
  return new Promise(res => {
    let child;
    try { child = spawnFn(cmd, args, { env, stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) {
      if (e.code !== 'ENOEXEC' || cmd === 'sh') { res({ code: 126, out: e.message }); return; }
      run('sh', ['-c', '"$0" "$@"', cmd, ...args], { env, timeout, spawnFn }).then(res);
      return;
    }
    let out = '', done = false;
    const end = code => { if (!done) { done = true; clearTimeout(timer); res({ code, out: out.trim() }); } };
    const timer = setTimeout(() => { child.kill(); end(124); }, timeout);
    child.stdout.on('data', b => { out += b; });
    child.stderr.on('data', b => { out += b; });
    child.on('error', e => end(e.code === 'ENOENT' ? 127 : 1));
    child.on('close', code => end(code ?? 1));
  });
}

/** The distro's package manager, from /etc/os-release: 'pacman', 'apt', 'dnf' or null. */
export function packageManager(osRelease = '') {
  const ids = `${osRelease.match(/^ID=(.*)$/m)?.[1] ?? ''} ${osRelease.match(/^ID_LIKE=(.*)$/m)?.[1] ?? ''}`.replace(/"/g, '');
  if (/\b(arch|manjaro|endeavouros)\b/.test(ids)) return 'pacman';
  if (/\b(debian|ubuntu)\b/.test(ids)) return 'apt';
  if (/\b(fedora|rhel|centos)\b/.test(ids)) return 'dnf';
  return null;
}

const PACKAGES = { tmux: { pacman: 'tmux', apt: 'tmux', dnf: 'tmux' }, git: { pacman: 'git', apt: 'git', dnf: 'git' }, flock: { pacman: 'util-linux', apt: 'util-linux', dnf: 'util-linux' }, python3: { pacman: 'python', apt: 'python3', dnf: 'python3' }, curl: { pacman: 'curl', apt: 'curl', dnf: 'curl' }, npm: { brew: 'node' } };

/** Homebrew's own installer (it lists what it installs and asks, and sudo asks for a password). */
export const HOMEBREW_INSTALL = '/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"';
/** Where Homebrew is when it isn't on PATH: Apple silicon, then Intel. */
const BREW_BINS = ['/opt/homebrew/bin', '/usr/local/bin'];

/** The command that installs `what` with the distro's package manager (sudo: you run it, the setup never does), or
 *  Homebrew on a Mac (no sudo: a check offers it as a fix). */
export function installCommand(pm, what) {
  const pkg = PACKAGES[what]?.[pm] ?? what;
  if (pm === 'brew') return `brew install ${pkg}`;
  if (pm === 'pacman') return `sudo pacman -S --needed ${pkg}`;
  if (pm === 'apt') return `sudo apt install ${pkg}`;
  if (pm === 'dnf') return `sudo dnf install ${pkg}`;
  return `install ${what} with your package manager`;
}

const version = (out, re = /(\d+\.\d+(?:\.\d+)?)/) => out.match(re)?.[1] ?? '';
const atLeast = (v, min) => {
  const a = v.split('.').map(Number), b = min.split('.').map(Number);
  for (let i = 0; i < b.length; i++) if ((a[i] ?? 0) !== b[i]) return (a[i] ?? 0) > b[i];
  return true;
};

/** Where members run (T393), as the members row says it once picked. */
const WHERE = { hidden: 'hidden, watched from the board (tmux)', windows: 'each in its own Ghostty window' };

/**
 * The checks, in order: `{ id, label, run() }`. `io`: `exec(cmd, args)` as `run` above, `read(path)` (a file's
 * text or null), `env`, `platform`, `home`, `machine` (`{ get(key), set(key, value) }`, the machine config: tests stand
 * in for it), `doctor` (check only: nothing is asked). On a Mac (T273) the first two are macOS and Homebrew, which installs what
 * the rest need; there's no python3 (only the Hyprland launcher used it); the sign-in is in the Keychain. Before the
 * terminal, a Mac asks where members run (T393), once: hidden in tmux (the default) or each in a Ghostty window; the
 * answer goes in the machine config's memberWindows, and only the picked one's tool is checked, the other skipped. A
 * picked tool that can't be put in offers the other as its skip, which asks nothing again and runs the checks again
 * from the question's row. The Homebrew
 * check puts Homebrew's folder on `env`'s PATH when it finds it off PATH, so the checks after it (and the install) see
 * its git.
 */
export function checks(io = {}) {
  const { env = process.env, home = homedir() } = io;
  const platform = io.platform ?? (env.RINGMASTER_OS || process.platform);
  const mac = platform === 'darwin';
  const exec = io.exec ?? ((c, a) => run(c, a, { env }));
  const read = io.read ?? (p => { try { return readFileSync(p, 'utf8'); } catch { return null; } });
  const pm = mac ? 'brew' : packageManager(read('/etc/os-release') ?? '');
  const has = async cmd => (await exec('sh', ['-c', `command -v ${cmd}`])).code === 0;
  const machine = io.machine ?? { get: k => readMachine()[k], set: setMachine };
  // the machine config's choice (raw: MACHINE_MEMBER_WINDOWS is the tests' stand-in for members, not this), read when
  // the question's row runs; until then (the checks run one at a time, in order) unpicked, taken as the default
  let where = null;
  const pick = v => { where = v; machine.set('memberWindows', v); };
  // the other choice, as a picked tool's skip; the doctor (check only) offers none, so it never writes the config
  const switchTo = (v, label, note) => (io.doctor ? {} : { skip: { label, note, then() { pick(v); return 'members'; } } });
  /**
   * A Homebrew package as a fix (no sudo: the setup runs it after a yes). What it would do is listed first, from a dry run:
   * brew runs with no terminal (runCommand), so it doesn't ask again itself (T398). Both are the plain command, as the tools' guides give it (D-T394), so the line
   * above it says Homebrew may update itself first. Not installed: `brew install`, undone by `brew uninstall`. Installed: with `upgrade` (git, there
   * but too old) `brew upgrade`, with no undo, since the package was yours before; otherwise it was missing from PATH,
   * not old (unlinked, or Homebrew's folder off PATH, or an app outside /Applications), so no fix, only `unseen`'s
   * command for you. No list from the dry run (an older Homebrew, or nothing to upgrade): no fix to run unseen, only
   * the command for you.
   */
  const brewFix = async (pkg, why, { upgrade = false, unseen = null, ...extra } = {}) => {
    const args = pkg.split(' '), name = args.at(-1);
    const had = (await exec('brew', ['list', '--versions', ...args])).code === 0;
    if (had && !upgrade) return { state: 'fail', why: `${why} Homebrew has ${name}, but it isn't where the setup looks:`, steps: [unseen ?? { cmd: `brew link ${pkg}`, note: `or put Homebrew's bin folder on your PATH; then r` }], ...extra };
    const verb = had ? 'upgrade' : 'install';
    const cmd = `brew ${verb} ${pkg}`;
    const dry = await exec('brew', [verb, '--dry-run', ...args]);
    const list = dry.code === 0 && /Would (install|upgrade)/.test(dry.out) ? dry.out.split('\n').filter(l => l.trim()) : null;
    if (!list) {
      const said = had ? `Homebrew's ${name} is installed, and Homebrew has nothing newer to upgrade it to (or can't list what it would do).` : "Homebrew can't list what it would install (an older Homebrew?), so the setup won't run it unseen.";
      return { state: 'fail', why: `${why} ${said} Run it yourself in another terminal, where you see what it does:`, steps: [{ cmd: had ? `brew update && brew upgrade ${pkg}` : `brew install ${pkg}`, note: 'then r' }], ...extra };
    }
    return {
      state: 'fix', why: had ? `${why} Homebrew has an older ${name}; it upgrades it, no sudo; it may update itself first:` : `${why} Homebrew installs it, no sudo; it may update itself first:`, cmd, list,
      did: had ? `Upgraded ${name} with Homebrew` : `Installed ${name} with Homebrew`, ...had ? {} : { undo: `brew uninstall ${pkg}` }, ...extra,
    };
  };
  const system = mac ? [
    {
      id: 'macos', label: 'macOS, launchd agents',
      async run() {
        const v = version((await exec('sw_vers', ['-productVersion'])).out);
        // 12.3 brought readlink -f, which the scripts use to find themselves
        if (v && !atLeast(v, '12.3')) return { state: 'fail', found: `macOS ${v}`, why: 'Ringmaster needs macOS 12.3 or newer.', steps: [], final: true };
        return { state: 'ok', found: v ? `macOS ${v}` : 'macOS' };
      },
    },
    {
      id: 'brew', label: 'Homebrew',
      async run() {
        const r = await exec('brew', ['--version']);
        if (r.code === 0) {
          // its folder before /usr/bin, else Apple's git wins over Homebrew's: first on the setup's PATH (and so the
          // install's), and a word to put it first in the profile too
          const prefix = await exec('brew', ['--prefix']);
          const bin = prefix.code === 0 && prefix.out ? `${prefix.out}/bin` : '';
          const path = (env.PATH ?? '').split(':'), at = path.indexOf(bin), sys = path.indexOf('/usr/bin');
          if (bin && at > sys && sys >= 0) {
            env.PATH = [bin, ...path.filter(d => d !== bin)].join(':');
            return { state: 'warn', found: `${version(r.out)}, after /usr/bin on your PATH: put eval "$(${bin}/brew shellenv)" last in your shell's profile` };
          }
          return { state: 'ok', found: version(r.out) };
        }
        for (const bin of BREW_BINS) {
          const off = await exec(`${bin}/brew`, ['--version']);
          if (off.code !== 0) continue;
          env.PATH = `${bin}:${env.PATH ?? ''}`;
          return { state: 'warn', found: `${version(off.out)}, not on your PATH: add eval "$(${bin}/brew shellenv)" to your shell's profile` };
        }
        return { state: 'fail', found: 'not found', why: 'Homebrew isn\'t installed. On a Mac, Ringmaster installs git, flock and pnpm with it. Its own installer lists what it installs and asks, and sudo asks for your password. Run it in another terminal:', steps: [{ cmd: HOMEBREW_INSTALL, note: 'then r' }] };
      },
    },
  ] : [
    {
      id: 'linux', label: 'Linux, systemd user units',
      async run() {
        if (platform !== 'linux') return { state: 'fail', found: platform, why: 'Ringmaster runs on Linux and macOS only.', steps: [], final: true };
        const bus = await exec('systemctl', ['--user', 'show-environment']);
        const v = version((await exec('systemctl', ['--version'])).out, /systemd (\d+)/);
        if (bus.code === 0) return { state: 'ok', found: `systemd ${v}, user bus up` };
        return {
          state: 'fail', found: bus.code === 127 ? 'no systemd' : 'no user bus',
          why: 'Ringmaster runs its board, previews and a watchdog as systemd user units. Without a user bus (a container, a minimal install) it can still run: you start the board yourself.',
          steps: [{ cmd: 'loginctl enable-linger $USER', note: 'on a machine with systemd, then log in again' }],
          skip: { label: 'go on without them', note: 'you run `ringmaster board` yourself', env: { RINGMASTER_NO_TIMER: '1' } },
        };
      },
    },
  ];
  return [
    ...system,
    {
      id: 'node', label: 'node',
      async run() { return { state: 'ok', found: process.version }; },
    },
    {
      id: 'claude', label: 'Claude Code',
      async run() {
        const r = await exec('claude', ['--version']);
        if (r.code === 0) return { state: 'ok', found: version(r.out) };
        if (!(await has('curl'))) return { state: 'fail', found: 'not found', why: "Claude Code isn't installed, and its installer needs curl, which isn't either.", steps: [{ cmd: installCommand(pm, 'curl'), note: 'then r, and the setup installs Claude Code' }] };
        return { state: 'fix', found: 'not found', why: 'The PM and every member is a Claude Code session. Its own installer puts it in ~/.local/bin, no sudo:', cmd: 'curl -fsSL https://claude.ai/install.sh | bash', did: 'Installed Claude Code', undo: 'rm ~/.local/bin/claude; rm -r ~/.local/share/claude' };
      },
    },
    {
      id: 'signin', label: 'Claude Code sign-in',
      async run() {
        if (env.ANTHROPIC_API_KEY) return { state: 'ok', found: 'an API key (ANTHROPIC_API_KEY)' };
        // the Keychain item's attributes only (no -w): enough to know it's there, and reading them never asks to use
        // the item, as reading its secret can (the usage ring, core/board/usage-collect.mjs, reads the secret)
        if (mac && (await exec('security', ['find-generic-password', '-s', KEYCHAIN_SERVICE])).code === 0) return { state: 'ok', found: 'signed in (in the Keychain)' };
        const dir = env.CLAUDE_CONFIG_DIR || join(home, '.claude');
        let login = null;
        try { login = JSON.parse(read(join(dir, '.credentials.json')) ?? 'null')?.claudeAiOauth; } catch {}
        if (login?.accessToken) return { state: 'ok', found: `signed in${login.subscriptionType ? ` (${login.subscriptionType})` : ''}` };
        return { state: 'fail', found: 'not signed in', why: 'Claude Code isn\'t signed in, and the PM and every member is a Claude Code session. Sign in in another terminal (it opens your browser):', steps: [{ cmd: 'claude', note: '' }, { cmd: '/login', note: 'then follow it, and come back here' }] };
      },
    },
    {
      id: 'pnpm', label: 'pnpm',
      async run() {
        const r = await exec('pnpm', ['--version']);
        if (r.code === 0) return { state: 'ok', found: version(r.out) };
        const why = "pnpm isn't installed. Ringmaster uses it to install its one dependency and build the board page.";
        if (mac) return { ...(await brewFix('pnpm', why)), found: 'not found' };
        if (await has('corepack')) return { state: 'fix', found: 'not found', why: `${why} Node's corepack can put it in ~/.local/bin, no sudo:`, cmd: `mkdir -p ~/.local/bin && corepack enable --install-directory ~/.local/bin pnpm && corepack install -g pnpm@latest`, did: 'Installed pnpm', undo: 'corepack disable --install-directory ~/.local/bin pnpm' };
        // node 25 and newer, and some distros' node, come without corepack: npm can put it in ~/.local instead
        if (await has('npm')) return { state: 'fix', found: 'not found', why: `${why} npm can put it in ~/.local/bin, no sudo:`, cmd: `npm install -g --prefix ~/.local pnpm@latest`, did: 'Installed pnpm', undo: 'npm uninstall -g --prefix ~/.local pnpm' };
        return { state: 'fail', found: 'not found', why: `${why} This node has neither corepack nor npm to install it with:`, steps: [{ cmd: installCommand(pm, 'npm'), note: 'then r, and the setup installs pnpm' }] };
      },
    },
    {
      id: 'git', label: 'git 2.54 or newer',
      async run() {
        const r = await exec('git', ['--version']);
        const v = version(r.out);
        // Apple's git (2.39) runs, but members' progress lines need 2.54: Homebrew's goes first on PATH
        if (mac && (r.code !== 0 || !atLeast(v, '2.54'))) {
          return r.code !== 0
            ? { ...(await brewFix('git', "git isn't installed. Ringmaster's projects are git repos, and every member works on a branch of one.")), found: 'not found' }
            : { ...(await brewFix('git', `This is git ${v}${/Apple/.test(r.out) ? ", Apple's" : ''}, and members' progress lines need 2.54.`, { upgrade: true })), found: v, skip: { label: `go on with git ${v}`, note: "the PM sets members' progress by hand" } };
        }
        if (r.code !== 0) return { state: 'fail', found: 'not found', why: "git isn't installed. Ringmaster's projects are git repos, and every member works on a branch of one:", steps: [{ cmd: installCommand(pm, 'git'), note: '' }] };
        if (atLeast(v, '2.54')) return { state: 'ok', found: v };
        return { state: 'warn', found: `${v}: works; members' progress lines need 2.54` };
      },
    },
    {
      id: 'flock', label: 'flock',
      async run() {
        const r = await exec('flock', ['--version']);
        if (r.code === 0) return { state: 'ok', found: version(r.out) || 'found' };
        const why = "flock isn't installed. Ringmaster uses it so two merges, or two heavy jobs, never run at once.";
        if (mac) return { ...(await brewFix('flock', why)), found: 'not found' };
        return { state: 'fail', found: 'not found', why: "flock isn't installed. Ringmaster uses it so two merges, or two heavy jobs, never run at once:", steps: [{ cmd: installCommand(pm, 'flock'), note: '' }] };
      },
    },
    ...mac ? [] : [{
      id: 'python3', label: 'python3',
      async run() {
        const r = await exec('python3', ['--version']);
        if (r.code === 0) return { state: 'ok', found: version(r.out) };
        return { state: 'fail', found: 'not found', why: "python3 isn't installed. The launcher uses it to place members' windows:", steps: [{ cmd: installCommand(pm, 'python3'), note: '' }] };
      },
    }],
    ...mac ? [{
      // asked once (T393): a machine config that says already isn't asked; the doctor never asks
      id: 'members', label: 'where members run',
      async run() {
        const had = machine.get('memberWindows');
        if (had === 'hidden' || had === 'windows') { where = had; return { state: 'ok', found: WHERE[had] }; }
        if (io.doctor) return { state: 'ok', found: 'not set: hidden in tmux, the default' };
        return {
          state: 'ask', found: 'not set',
          why: "Where should your team's sessions run?",
          options: [{ key: 'a', text: 'Hidden, watched from the board (needs tmux)', short: 'hidden' }, { key: 'b', text: 'Each in its own Ghostty window', short: 'Ghostty windows' }],
          answer(k) { pick(k === 'b' ? 'windows' : 'hidden'); return { state: 'ok', found: WHERE[where] }; },
        };
      },
    }] : [],
    mac ? {
      // on a Mac Ghostty is an app, opened with `open -na Ghostty.app` (core/open-window); needed only for windows
      id: 'terminal', label: 'a terminal (Ghostty)',
      async run() {
        if (where !== 'windows') return { state: 'skip', found: 'not needed: members run hidden, in tmux' };
        const app = await exec('sh', ['-c', `test -d /Applications/Ghostty.app || test -d '${home}/Applications/Ghostty.app'`]);
        if (app.code === 0) return { state: 'ok', found: 'Ghostty' };
        return { ...(await brewFix('--cask ghostty', "Ghostty isn't installed. Members open in their own Ghostty windows.", { unseen: { cmd: 'brew reinstall --cask ghostty', note: 'it puts Ghostty.app back in /Applications; then r' } })), found: 'not found', ...switchTo('hidden', 'run them hidden instead', 'watched from the board, needs tmux') };
      },
    } : {
      id: 'terminal', label: 'a terminal (ghostty or xdg-terminal-exec)',
      async run() {
        for (const t of ['ghostty', 'xdg-terminal-exec']) if (await has(t)) return { state: 'ok', found: t };
        return { state: 'warn', found: "none found: set `terminal` in the machine config to open members' windows" };
      },
    },
    {
      // members run hidden in tmux (T289); without it they open in windows, so a skip goes on as before
      id: 'tmux', label: 'tmux (members run hidden)',
      async run() {
        if (mac && where === 'windows') return { state: 'skip', found: 'not needed: members open in Ghostty windows' };
        const r = await exec('tmux', ['-V']);
        if (r.code === 0) return { state: 'ok', found: version(r.out, /(\d+\.\d+[a-z]?)/) || 'found' };
        const why = "tmux isn't installed. Members run hidden in it, watched from the board; without it each member opens a window on your screen.";
        const skip = { label: 'go on with windows', note: 'members open in windows' };
        if (mac) return { ...(await brewFix('tmux', "tmux isn't installed. Members run hidden in it, watched from the board.", switchTo('windows', 'use Ghostty windows instead', 'each member in its own window'))), found: 'not found' };
        return { state: 'fail', found: 'not found', why: `${why} Install it:`, steps: [{ cmd: installCommand(pm, 'tmux'), note: 'then r' }], skip };
      },
    },
    {
      // optional (T277): a no skips it, and nothing waits on it or fails for it
      id: 'codex', label: 'Codex (optional, for images)',
      async run() {
        const r = await exec('codex', ['--version']);
        if (r.code === 0) {
          const v = version(r.out);
          // signed in or not, by `codex login status`'s exit code alone: its output and the sign-in files are never read
          const s = await exec('codex', ['login', 'status']);
          return s.code === 0 ? { state: 'ok', found: v } : { state: 'warn', found: `${v}, not signed in: run codex login yourself` };
        }
        const why = "Codex isn't installed. It's optional: members use it to make images, and nothing else needs it.";
        const optional = { optional: true, skip: { label: 'skip it', note: 'not needed without images' } };
        if (mac) return { ...(await brewFix('--cask codex', why, optional)), found: 'not found' };
        if (await has('npm')) return { state: 'fix', found: 'not found', why: `${why} npm can put it in ~/.local/bin, no sudo:`, cmd: 'npm install -g --prefix ~/.local @openai/codex', did: 'Installed Codex', undo: 'npm uninstall -g --prefix ~/.local @openai/codex', ...optional };
        return { state: 'skip', found: 'not found (optional, for images): with npm, npm install -g --prefix ~/.local @openai/codex' };
      },
    },
  ];
}
