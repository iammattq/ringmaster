// T256 round 2: the setup's checks (each says ok, warn, fix or fail, with the exact command) and the flow that shows
// them: a fix runs only after a yes, a failure waits for r, a skip sets what it says, and every change is listed.
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { PassThrough } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';
import { plainPages } from '../core/setup/plain.mjs';
import { checks, installCommand, packageManager, run } from '../core/setup/checks.mjs';
import { checkMachine, completeFolder, doctor, firstProject, folderState, handOff, installRingmaster, pages, runCommand, shPath, undoInstall } from '../core/setup/flow.mjs';
import { cmdLines, render } from '../core/setup/ui.mjs';

type Res = { code: number; out: string };
/** A machine: `cmd args` → its result; anything not listed is missing (127). */
const machine = (has: Record<string, Res>) => async (cmd: string, args: string[] = []) =>
  has[[cmd, ...args].join(' ')] ?? { code: 127, out: '' };
const FULL: Record<string, Res> = {
  'systemctl --user show-environment': { code: 0, out: 'HOME=/home/a' },
  'systemctl --version': { code: 0, out: 'systemd 258 (258.1)' },
  'claude --version': { code: 0, out: '2.1.4 (Claude Code)' },
  'pnpm --version': { code: 0, out: '10.4.0' },
  'git --version': { code: 0, out: 'git version 2.54.1' },
  'flock --version': { code: 0, out: 'flock from util-linux 2.41' },
  'tmux -V': { code: 0, out: 'tmux 3.5a' },
  'python3 --version': { code: 0, out: 'Python 3.13.1' },
  'sh -c command -v ghostty': { code: 0, out: '/usr/bin/ghostty' },
  'sh -c command -v curl': { code: 0, out: '/usr/bin/curl' },
  'sh -c command -v corepack': { code: 0, out: '/usr/bin/corepack' },
  'sh -c command -v npm': { code: 0, out: '/usr/bin/npm' },
  'codex --version': { code: 0, out: 'codex-cli 0.169.0' },
  'codex login status': { code: 0, out: 'Logged in using ChatGPT' },
};
const ARCH = 'NAME="Arch Linux"\nID=arch\n';
const signedIn = JSON.stringify({ claudeAiOauth: { accessToken: 'x', subscriptionType: 'max' } });
const io = (has = FULL, over: Record<string, unknown> = {}) => ({
  exec: machine(has), platform: 'linux', home: '/home/a', env: {},
  read: (p: string) => (p === '/etc/os-release' ? ARCH : p.endsWith('.credentials.json') ? signedIn : null), ...over,
});
const results = async (i: ReturnType<typeof io>) => Object.fromEntries(await Promise.all(checks(i).map(async c => [c.id, await c.run()])));
const without = (...keys: string[]) => Object.fromEntries(Object.entries(FULL).filter(([k]) => !keys.some(x => k.startsWith(x))));

describe('the checks', () => {
  it('pass on a machine with everything, saying what they found', async () => {
    const r = await results(io());
    for (const v of Object.values(r)) expect(v.state).toBe('ok');
    expect(r.linux.found).toBe('systemd 258, user bus up');
    expect(r.claude.found).toBe('2.1.4');
    expect(r.signin.found).toBe('signed in (max)');
    expect(r.terminal.found).toBe('ghostty');
  });

  it('offer the fixes that need no sudo, with their undo', async () => {
    const r = await results(io(without('claude', 'pnpm')));
    expect(r.claude).toMatchObject({ state: 'fix', cmd: 'curl -fsSL https://claude.ai/install.sh | bash' });
    expect(r.pnpm.state).toBe('fix');
    expect(r.pnpm.cmd).toContain('corepack enable --install-directory ~/.local/bin pnpm && corepack install -g pnpm@latest');
    expect(r.pnpm.undo).toContain('corepack disable');
  });

  it('takes any pnpm, the newest too: the board approves esbuild\'s install step (T263)', async () => {
    const r = await results(io({ ...FULL, 'pnpm --version': { code: 0, out: '12.23.0' } }));
    expect(r.pnpm).toMatchObject({ state: 'ok', found: '12.23.0' });
  });

  it('install pnpm with npm when node has no corepack (node 25+), and ask for npm when it has neither', async () => {
    const npm = await results(io(without('pnpm', 'sh -c command -v corepack')));
    expect(npm.pnpm).toMatchObject({ state: 'fix', cmd: 'npm install -g --prefix ~/.local pnpm@latest', undo: 'npm uninstall -g --prefix ~/.local pnpm' });
    const none = await results(io(without('pnpm', 'sh -c command -v corepack', 'sh -c command -v npm')));
    expect(none.pnpm).toMatchObject({ state: 'fail', steps: [{ cmd: 'sudo pacman -S --needed npm' }] });
  });

  it('ask for tmux (members run hidden, T289) with the package manager\'s command, and let it go on with windows', async () => {
    expect((await results(io())).tmux).toEqual({ state: 'ok', found: '3.5a' });
    const r = await results(io(without('tmux')));
    expect(r.tmux).toMatchObject({ state: 'fail', found: 'not found', steps: [{ cmd: 'sudo pacman -S --needed tmux' }], skip: { label: 'go on with windows' } });
    expect(r.tmux.why).toContain('without it each member opens a window');
    const deb = await results(io(without('tmux'), { read: (p: string) => (p === '/etc/os-release' ? 'ID=ubuntu\n' : null) }));
    expect(deb.tmux.steps[0].cmd).toBe('sudo apt install tmux');
  });

  it('take Codex as optional (for images): its version, a warn to sign in yourself, npm to install it, or a skip', async () => {
    expect((await results(io())).codex).toMatchObject({ state: 'ok', found: '0.169.0' });
    // signed in or not, by `codex login status`'s exit code: nothing of Codex's is read
    const read = vi.fn((p: string) => (p === '/etc/os-release' ? ARCH : p.endsWith('.credentials.json') ? signedIn : null));
    const out = await results(io({ ...FULL, 'codex login status': { code: 1, out: 'Not logged in' } }, { read }));
    expect(out.codex).toEqual({ state: 'warn', found: '0.169.0, not signed in: run codex login yourself' });
    expect(read.mock.calls.flat().filter(p => /codex/i.test(p))).toEqual([]);
    const missing = await results(io(without('codex')));
    expect(missing.codex).toMatchObject({ state: 'fix', optional: true, cmd: 'npm install -g --prefix ~/.local @openai/codex', did: 'Installed Codex', undo: 'npm uninstall -g --prefix ~/.local @openai/codex' });
    expect(missing.codex.why).toContain("It's optional: members use it to make images");
    expect((await results(io(without('codex', 'sh -c command -v npm')))).codex).toMatchObject({ state: 'skip', found: expect.stringContaining('npm install -g --prefix ~/.local @openai/codex') });
  });

  it('give the sudo command for the distro, and never run it', async () => {
    const r = await results(io(without('git', 'flock', 'python3', 'claude', 'sh -c command -v curl')));
    expect(r.git).toMatchObject({ state: 'fail', steps: [{ cmd: 'sudo pacman -S --needed git' }] });
    expect(r.flock.steps[0].cmd).toBe('sudo pacman -S --needed util-linux');
    expect(r.python3.steps[0].cmd).toBe('sudo pacman -S --needed python');
    expect(r.claude).toMatchObject({ state: 'fail', steps: [{ cmd: 'sudo pacman -S --needed curl' }] });
  });

  it('warn, and go on, for an old git or no terminal', async () => {
    const r = await results(io({ ...without('sh -c command -v ghostty'), 'git --version': { code: 0, out: 'git version 2.43.0' } }));
    expect(r.git).toMatchObject({ state: 'warn' });
    expect(r.git.found).toContain('2.43.0');
    expect(r.terminal.state).toBe('warn');
  });

  it('see a sign-in by an API key or a login, and give the steps without one', async () => {
    expect((await results(io(FULL, { env: { ANTHROPIC_API_KEY: 'k' }, read: () => null }))).signin.state).toBe('ok');
    const r = await results(io(FULL, { read: () => null }));
    expect(r.signin.state).toBe('fail');
    expect(r.signin.steps.map((s: { cmd: string }) => s.cmd)).toEqual(['claude', '/login']);
  });

  it('let a machine without a user bus go on without the timers', async () => {
    const r = await results(io({ ...FULL, 'systemctl --user show-environment': { code: 1, out: 'Failed to connect to bus' } }));
    expect(r.linux).toMatchObject({ state: 'fail', found: 'no user bus', skip: { env: { RINGMASTER_NO_TIMER: '1' } } });
    expect((await results(io(FULL, { platform: 'win32' }))).linux).toMatchObject({ state: 'fail', final: true }); // a Mac has its own checks (T273)
  });

  it('know the package managers', () => {
    expect(packageManager('ID=ubuntu\nID_LIKE=debian')).toBe('apt');
    expect(packageManager('ID=endeavouros\nID_LIKE=arch')).toBe('pacman');
    expect(packageManager('ID=fedora')).toBe('dnf');
    expect(installCommand('apt', 'python3')).toBe('sudo apt install python3');
  });

  it('run commands with no stdin, and say 127 for a missing one', async () => {
    expect(await run('sh', ['-c', 'read x || echo eof'])).toEqual({ code: 0, out: 'eof' });
    expect((await run('ringmaster-no-such-command')).code).toBe(127);
    expect((await run('sleep', ['5'], { timeout: 50 })).code).toBe(124);
  });
});

// T273: a Mac, with stand-ins for sw_vers, brew and security (the Keychain)
const MAC: Record<string, Res> = {
  'sw_vers -productVersion': { code: 0, out: '15.1' },
  'brew --version': { code: 0, out: 'Homebrew 4.4.30' },
  'brew --prefix': { code: 0, out: '/opt/homebrew' },
  'claude --version': { code: 0, out: '2.1.4 (Claude Code)' },
  'security find-generic-password -s Claude Code-credentials': { code: 0, out: 'keychain: "/Users/a/Library/Keychains/login.keychain-db"\nclass: "genp"' },
  'pnpm --version': { code: 0, out: '10.4.0' },
  'git --version': { code: 0, out: 'git version 2.54.1' },
  'flock --version': { code: 0, out: 'flock 0.4.0' },
  'tmux -V': { code: 0, out: 'tmux 3.5a' },
  "sh -c test -d /Applications/Ghostty.app || test -d '/Users/a/Applications/Ghostty.app'": { code: 0, out: '' },
  'sh -c command -v curl': { code: 0, out: '/usr/bin/curl' },
  'codex --version': { code: 0, out: 'codex-cli 0.169.0' },
  'codex login status': { code: 0, out: 'Logged in using ChatGPT' },
};
/** The machine config, in memory (T393): `c` is what it holds. */
const config = (init: Record<string, string> = {}) => { const c = { ...init }; return { c, get: (k: string) => c[k], set: (k: string, v: string) => { c[k] = v; } }; };
/** A Mac; its config says members run hidden unless `machine` says otherwise. */
const mac = (has = MAC, over: Record<string, unknown> = {}) => io(has, { platform: 'darwin', home: '/Users/a', env: { PATH: '/opt/homebrew/bin:/usr/bin:/bin' }, read: () => null, machine: config({ memberWindows: 'hidden' }), ...over });
const windows = () => ({ machine: config({ memberWindows: 'windows' }) });
/** Homebrew's dry run for `pkg`, as the checks ask it (the plain command, D-T394): `brew <verb> --dry-run <pkg>` lists `deps`. */
const dry = (verb: string, pkg: string, ...deps: string[]): Record<string, Res> => ({
  [`brew ${verb} --dry-run ${pkg}`]: { code: 0, out: `==> Would ${verb} ${deps.length + 1} formulae:\n${[...deps, pkg.split(' ').at(-1)].join(' ')}` },
});
const DRY = { ...dry('install', 'git', 'gettext', 'pcre2'), ...dry('install', 'flock'), ...dry('install', 'pnpm'), ...dry('install', '--cask ghostty') };
const macWithout = (...keys: string[]) => Object.fromEntries(Object.entries(MAC).filter(([k]) => !keys.some(x => k.startsWith(x))));

describe('the checks on a Mac (T273)', () => {
  it('pass on a Mac with everything: macOS and Homebrew first, no python3, signed in by the Keychain', async () => {
    const list = checks(mac());
    expect(list.map(c => c.id)).toEqual(['macos', 'brew', 'node', 'claude', 'signin', 'pnpm', 'git', 'flock', 'members', 'terminal', 'tmux', 'codex']);
    const r = await results(mac());
    for (const [id, v] of Object.entries(r)) expect(v.state).toBe(id === 'terminal' ? 'skip' : 'ok');
    expect(r.macos.found).toBe('macOS 15.1');
    expect(r.brew.found).toBe('4.4.30');
    expect(r.signin.found).toBe('signed in (in the Keychain)');
    expect((await results(mac(MAC, windows()))).terminal).toEqual({ state: 'ok', found: 'Ghostty' });
  });

  it('read the Keychain item\'s attributes only, never its secret (-w), so no access prompt', async () => {
    const calls: string[] = [];
    const exec = async (cmd: string, args: string[] = []) => { calls.push([cmd, ...args].join(' ')); return machine(MAC)(cmd, args); };
    await results(mac(MAC, { exec }));
    const sec = calls.filter(c => c.startsWith('security'));
    expect(sec).toEqual(['security find-generic-password -s Claude Code-credentials']);
  });

  it('fall back to the credentials file, then give the sign-in steps', async () => {
    const off = macWithout('security');
    expect((await results(mac(off, { read: (p: string) => (p === '/Users/a/.claude/.credentials.json' ? signedIn : null) }))).signin.found).toBe('signed in (max)');
    expect((await results(mac(off))).signin).toMatchObject({ state: 'fail', steps: [{ cmd: 'claude' }, { cmd: '/login' }] });
  });

  it('offer Homebrew for git, flock, pnpm and Ghostty, with their undo; Apple\'s old git may be gone without, no Ghostty run hidden instead', async () => {
    const r = await results(mac({ ...macWithout('flock', 'pnpm', 'sh -c test -d'), ...DRY, 'git --version': { code: 0, out: 'git version 2.39.5 (Apple Git-154)' } }, windows()));
    expect(r.git).toMatchObject({ state: 'fix', cmd: 'brew install git', undo: 'brew uninstall git', found: '2.39.5', skip: { label: 'go on with git 2.39.5' } });
    expect(r.git.list).toEqual(['==> Would install 3 formulae:', 'gettext pcre2 git']);
    expect(r.git.why).toContain("This is git 2.39.5, Apple's, and members' progress lines need 2.54.");
    expect(r.flock).toMatchObject({ state: 'fix', cmd: 'brew install flock', did: 'Installed flock with Homebrew' });
    expect(r.flock.skip).toBeUndefined();
    expect(r.pnpm).toMatchObject({ state: 'fix', cmd: 'brew install pnpm', undo: 'brew uninstall pnpm' });
    expect(r.terminal).toMatchObject({ state: 'fix', cmd: 'brew install --cask ghostty', did: 'Installed ghostty with Homebrew', undo: 'brew uninstall --cask ghostty', skip: { label: 'run them hidden instead' } });
  });

  it('show the plain command from the guides, with the update note in the line above it (D-T394)', async () => {
    const has = { ...macWithout('sh -c test -d', 'tmux'), ...DRY, ...dry('install', 'tmux') };
    const r = { terminal: (await results(mac(has, windows()))).terminal, tmux: (await results(mac(has))).tmux };
    expect(r.terminal.cmd).toBe('brew install --cask ghostty');
    expect(r.terminal.why).toBe("Ghostty isn't installed. Members open in their own Ghostty windows. Homebrew installs it, no sudo; it may update itself first:");
    expect(r.tmux.cmd).toBe('brew install tmux');
    expect(r.tmux.why).toMatch(/ Homebrew installs it, no sudo; it may update itself first:$/);
    // the screen as setup prints it (the report quotes these lines)
    for (const id of ['terminal', 'tmux']) console.log(`${r[id].why}\n\n    ${r[id].cmd}\n\nIt would do this:\n${r[id].list.map((l: string) => `  ${l}`).join('\n')}`);
  });

  it('offer Homebrew\'s tmux, with its undo, and Ghostty windows as the skip (T289, T393)', async () => {
    const r = await results(mac({ ...macWithout('tmux'), ...dry('install', 'tmux') }));
    expect(r.tmux).toMatchObject({ state: 'fix', found: 'not found', cmd: 'brew install tmux', did: 'Installed tmux with Homebrew', undo: 'brew uninstall tmux', skip: { label: 'use Ghostty windows instead' } });
  });

  it('offer Codex (optional) as Homebrew\'s cask, with its undo, and a skip', async () => {
    const r = await results(mac({ ...macWithout('codex'), ...dry('install', '--cask codex') }));
    expect(r.codex).toMatchObject({ state: 'fix', optional: true, cmd: 'brew install --cask codex', undo: 'brew uninstall --cask codex', skip: { label: 'skip it' } });
  });

  it('give Homebrew\'s own installer when there\'s no Homebrew, and put one found off PATH on it', async () => {
    const none = await results(mac(macWithout('brew')));
    expect(none.brew).toMatchObject({ state: 'fail', steps: [{ cmd: '/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"' }] });
    const env = { PATH: '/usr/bin:/bin' };
    const off = await results(mac({ ...macWithout('brew'), '/opt/homebrew/bin/brew --version': { code: 0, out: 'Homebrew 4.4.30' } }, { env }));
    expect(off.brew.state).toBe('warn');
    expect(off.brew.found).toContain('add eval "$(/opt/homebrew/bin/brew shellenv)"');
    expect(env.PATH).toBe('/opt/homebrew/bin:/usr/bin:/bin');
  });

  it('upgrade a git Homebrew already has, with no undo (it was yours before)', async () => {
    const r = await results(mac({ ...MAC, 'git --version': { code: 0, out: 'git version 2.50.0' }, 'brew list --versions git': { code: 0, out: 'git 2.50.0' }, ...dry('upgrade', 'git') }));
    expect(r.git).toMatchObject({ state: 'fix', cmd: 'brew upgrade git', did: 'Upgraded git with Homebrew' });
    expect(r.git.undo).toBeUndefined();
    expect(r.git.list).toEqual(['==> Would upgrade 1 formulae:', 'git']);
  });

  it('offer no fix Homebrew can\'t list first: the command for you to run, and still the skip', async () => {
    const r = await results(mac({ ...macWithout('flock'), 'git --version': { code: 0, out: 'git version 2.39.5 (Apple Git-154)' }, 'brew install --dry-run git': { code: 1, out: 'Error: invalid option: --dry-run' } }));
    expect(r.git).toMatchObject({ state: 'fail', steps: [{ cmd: 'brew install git' }], skip: { label: 'go on with git 2.39.5' } });
    expect(r.git.why).toContain("won't run it unseen");
    expect(r.flock).toMatchObject({ state: 'fail', steps: [{ cmd: 'brew install flock' }] });
    // installed, and nothing to upgrade: the command updates Homebrew's lists first
    const had = await results(mac({ ...MAC, 'git --version': { code: 0, out: 'git version 2.50.0' }, 'brew list --versions git': { code: 0, out: 'git 2.50.0' } }));
    expect(had.git).toMatchObject({ state: 'fail', steps: [{ cmd: 'brew update && brew upgrade git' }] });
    expect(had.git.undo).toBeUndefined();
  });

  it('offer no install or upgrade for pnpm, flock or Ghostty Homebrew already has: it\'s off PATH, not old, so brew link or reinstall', async () => {
    const calls: string[] = [];
    const has = { ...macWithout('flock', 'pnpm', 'sh -c test -d'), ...DRY, 'brew list --versions pnpm': { code: 0, out: 'pnpm 10.4.0' }, 'brew list --versions flock': { code: 0, out: 'flock 0.4.0' }, 'brew list --versions --cask ghostty': { code: 0, out: 'ghostty 1.2.0' } };
    const exec = async (cmd: string, args: string[] = []) => { calls.push([cmd, ...args].join(' ')); return machine(has)(cmd, args); };
    const r = await results(mac(has, { exec, ...windows() }));
    expect(r.pnpm).toMatchObject({ state: 'fail', steps: [{ cmd: 'brew link pnpm' }] });
    expect(r.pnpm.steps[0].note).toContain("Homebrew's bin folder on your PATH");
    expect(r.pnpm.why).toContain("Homebrew has pnpm, but it isn't where the setup looks");
    expect(r.flock).toMatchObject({ state: 'fail', steps: [{ cmd: 'brew link flock' }] });
    expect(r.terminal).toMatchObject({ state: 'fail', steps: [{ cmd: 'brew reinstall --cask ghostty' }], skip: { label: 'run them hidden instead' } });
    for (const c of ['pnpm', 'flock', 'terminal']) { expect(r[c].cmd).toBeUndefined(); expect(r[c].undo).toBeUndefined(); }
    expect(calls.filter(c => /brew (install|upgrade)/.test(c))).toEqual([]);
  });

  it('put Homebrew before /usr/bin on the setup\'s PATH when it comes after, so its git wins', async () => {
    const env = { PATH: '/usr/bin:/bin:/opt/homebrew/bin' };
    const r = await results(mac(MAC, { env }));
    expect(r.brew).toMatchObject({ state: 'warn' });
    expect(r.brew.found).toContain('after /usr/bin on your PATH');
    expect(env.PATH).toBe('/opt/homebrew/bin:/usr/bin:/bin');
  });

  it('stop on a macOS older than 12.3', async () => {
    expect((await results(mac({ ...MAC, 'sw_vers -productVersion': { code: 0, out: '11.7.10' } }))).macos).toMatchObject({ state: 'fail', final: true });
  });

  it('take the Mac from RINGMASTER_OS when no platform is given', () => {
    expect(checks({ ...mac(), platform: undefined, env: { RINGMASTER_OS: 'darwin' } }).map(c => c.id)[0]).toBe('macos');
  });
});

/** A terminal that keeps the last frame's text, and the flow's ui on it, with keys answered from a script. */
function harness(script: string[]) {
  const term = { frame: () => {}, keys: (_: (k: string) => void) => {} };
  let t = 0;
  const ui = pages(term, { colour: 'truecolor', reduced: true }, { now: () => (t += 10), size: () => ({ cols: 100, rows: 30 }) });
  const asked: string[][] = [];
  const pageAt: string[] = [];
  ui.key = (keys: string[]) => {
    asked.push(keys);
    pageAt.push(text(ui.page));
    const k = script.shift();
    if (!k || !keys.includes(k)) throw new Error(`no answer for ${keys.join('/')} (script: ${k})`);
    return Promise.resolve(k);
  };
  return { ui, asked, pageAt };
}
const text = (page: object) => {
  const cells = render(page, 1e6, 100, 30, { reduced: true });
  return Array.from({ length: 30 }, (_, y) => cells.slice(y * 100, y * 100 + 100).map((c: { ch: string }) => c.ch).join('').trimEnd()).join('\n');
};
const sleep = async () => {};

describe('the checks page', () => {
  it('welcomes, checks everything, and lists no change on a full machine', async () => {
    const h = harness(['enter']);
    const r = await checkMachine(h.ui, { ...io(), sleep });
    expect(r).toMatchObject({ ok: true, changes: [] });
    expect(h.pageAt[0]).toContain('what happens');
    expect(h.pageAt[0]).toContain('Nothing changes on this machine without a yes from you.');
    const shown = text(h.ui.page);
    expect(shown).toContain('1 of 4 · checks');
    expect(shown).toMatch(/✓ Claude Code +2\.1\.4/);
    expect(shown).not.toContain('·  pnpm');
  });

  it('runs a fix only after a yes, records its undo, and checks again', async () => {
    const has = without('pnpm');
    const ran: string[] = [];
    const spawnFn = (_: string, args: string[]) => {
      ran.push(args[1]);
      has['pnpm --version'] = { code: 0, out: '10.4.0' };
      const ev = (fn?: (b: Buffer) => void) => ({ on: (e: string, f: (b: Buffer) => void) => { if (e === 'data' && fn === undefined) f(Buffer.from('Preparing pnpm\n')); } });
      return { stdout: ev(), stderr: { on: () => {} }, on: (e: string, f: (c: number) => void) => { if (e === 'close') setTimeout(() => f(0)); } };
    };
    const h = harness(['enter', 'y']);
    const r = await checkMachine(h.ui, { ...io(has), sleep, spawn: spawnFn });
    expect(h.pageAt[1]).toMatch(/! pnpm +not found/);
    expect(h.pageAt[1]).toContain('corepack enable --install-directory ~/.local/bin pnpm');
    expect(h.pageAt[1]).toContain("Run it?  y yes · n no, I'll do it");
    expect(ran).toEqual(['mkdir -p ~/.local/bin && corepack enable --install-directory ~/.local/bin pnpm && corepack install -g pnpm@latest']);
    expect(r.ok).toBe(true);
    expect(r.changes).toEqual([{ what: 'Installed pnpm', undo: expect.stringContaining('corepack disable') }]);
    expect(text(h.ui.page)).toMatch(/✓ pnpm +10\.4\.0/);
  });

  it('leaves a fix on a no, and waits for r', async () => {
    const has = without('pnpm');
    const h = harness(['enter', 'n', 'r', 'n', 'r']);
    let asks = 0;
    const exec = async (cmd: string, args: string[] = []) => {
      if (cmd === 'pnpm' && ++asks === 3) return { code: 0, out: '10.4.0' }; // done by hand, after two nos
      return machine(has)(cmd, args);
    };
    const r = await checkMachine(h.ui, { ...io(has), exec, sleep, spawn: () => { throw new Error('ran a fix without a yes'); } });
    expect(h.pageAt[2]).toContain('Run it yourself, in another terminal, then check again:');
    expect(h.asked.slice(1)).toEqual([['y', 'n'], ['r'], ['y', 'n'], ['r']]);
    expect(r).toMatchObject({ ok: true, changes: [] });
  });

  it('shows a failure with its commands, and waits for r (q quits from anywhere)', async () => {
    const h = harness(['enter']);
    await expect(checkMachine(h.ui, { ...io(FULL, { read: (p: string) => (p === '/etc/os-release' ? ARCH : null) }), sleep })).rejects.toThrow('no answer for r');
    expect(h.pageAt[1]).toMatch(/✗ Claude Code sign-in +not signed in/);
    expect(h.pageAt[1]).toMatch(/^ +claude$/m);
    expect(h.pageAt[1]).toContain('/login');
    expect(h.pageAt[1]).toContain('r check again · q quit');
  });

  it('skips the timers on s, and passes that on', async () => {
    const h = harness(['enter', 's']);
    const r = await checkMachine(h.ui, { ...io({ ...FULL, 'systemctl --user show-environment': { code: 1, out: '' } }), sleep });
    expect(r).toMatchObject({ ok: true, env: { RINGMASTER_NO_TIMER: '1' } });
    expect(text(h.ui.page)).toMatch(/– Linux, systemd user units +you run `ringmaster board` yourself/);
  });

  it('on a Mac, says so in the welcome, and lets a declined fix that can be gone without be skipped (T273)', async () => {
    const h = harness(['enter', 'n', 's']);
    const r = await checkMachine(h.ui, { ...mac({ ...MAC, ...DRY, 'git --version': { code: 0, out: 'git version 2.39.5 (Apple Git-154)' } }), sleep, spawn: () => { throw new Error('ran a fix without a yes'); } });
    expect(h.pageAt[0]).toContain('macOS, Homebrew, Claude Code, git …');
    // Homebrew's list is on the page that asks, above the question
    expect(h.pageAt[1]).toMatch(/no\s+sudo;\s+it\s+may\s+update\s+itself\s+first:\s+brew install git\s[\s\S]*It would do this:[\s\S]*Would install 3 formulae:[\s\S]*gettext pcre2 git[\s\S]*Run it\?/);
    expect(h.asked.slice(1)).toEqual([['y', 'n'], ['r', 's']]);
    expect(h.pageAt[2]).toContain('s go on with git 2.39.5');
    expect(r).toMatchObject({ ok: true, changes: [] });
    expect(text(h.ui.page)).toMatch(/– git 2\.54 or newer +the PM sets members' progress by hand/);
    expect(text(h.ui.page)).not.toContain('python3');
  });

  it('skips Codex on a no (it is optional), and still goes on: ok, nothing changed', async () => {
    const h = harness(['enter', 'n']);
    const r = await checkMachine(h.ui, { ...io(without('codex')), sleep, spawn: () => { throw new Error('ran a fix without a yes'); } });
    expect(h.pageAt[1]).toMatch(/! Codex \(optional, for images\) +not found/);
    expect(h.pageAt[1]).toContain('npm install -g --prefix ~/.local @openai/codex');
    expect(h.pageAt[1]).toContain('Run it?  y yes · n no, skip it');
    expect(h.pageAt[1]).not.toContain("I'll do it");
    expect(h.asked.slice(1)).toEqual([['y', 'n']]);
    expect(r).toMatchObject({ ok: true, changes: [] });
    expect(text(h.ui.page)).toMatch(/– Codex \(optional, for images\) +not needed without images/);
  });

  it('puts ~/.local/bin last on PATH, so what is already there wins', async () => {
    const h = harness(['enter']);
    const r = await checkMachine(h.ui, { ...io(FULL, { env: { PATH: '/usr/bin' } }), sleep });
    expect(r.env.PATH).toBe('/usr/bin:/home/a/.local/bin');
  });
});

describe('the keys', () => {
  it('map enter and esc, and q quits unless q is asked for', async () => {
    let send: (k: string) => void = () => {};
    let quit = 0;
    const ui = pages({ frame: () => {}, keys: (fn: (k: string) => void) => { send = fn; } }, { colour: 'truecolor', reduced: true }, { now: () => 0, size: () => ({ cols: 100, rows: 30 }) });
    ui.onQuit(() => { quit++; });
    const a = ui.key(['enter']);
    send('x'); send('\r');
    expect(await a).toBe('enter');
    send('q');
    expect(quit).toBe(1);
    const b = ui.key(['r', 'q']);
    send('Q');
    expect(await b).toBe('q');
    expect(quit).toBe(1);
  });

  it('stream a command’s lines without its colours', async () => {
    const lines: string[] = [];
    expect(await runCommand("printf '\\033[32mone\\033[0m\\ntwo\\rthree'; exit 3", l => lines.push(l))).toBe(3);
    expect(lines).toEqual(['one', 'two', 'three']);
  });
});

describe('the install page', () => {
  /** A stand-in `ringmaster install`: writes its sync's steps to SYNC_STEP, prints a line each, exits `code`. */
  const fakeInstall = (steps: string[], code: number, seen: { cmd?: string; env?: Record<string, string> } = {}) =>
    (_: string, args: string[], opts: { env: Record<string, string> }) => {
      seen.cmd = args[1]; seen.env = opts.env;
      const out: ((b: Buffer) => void)[] = [];
      let close: (c: number) => void = () => {};
      (async () => {
        for (const st of steps) {
          writeFileSync(opts.env.SYNC_STEP, `${st}\n`);
          out.forEach(f => f(Buffer.from(`doing ${st}\n`)));
          await new Promise(r => setTimeout(r, 130));
        }
        close(code);
      })();
      return { stdout: { on: (_e: string, f: (b: Buffer) => void) => out.push(f) }, stderr: { on: () => {} }, on: (e: string, f: (c: number) => void) => { if (e === 'close') close = f; }, kill: () => {} };
    };
  const STEPS = ["the harness's source checkout", 'the new harness copy (main 02e379f)', 'the check of the new harness copy', "the harness's packages (pnpm install)", 'the switch to the new harness copy', 'the board page build (on the PC when it answers)'];
  const tmp = mkdtempSync(join(tmpdir(), 'setup-test-'));

  it('runs ringmaster install from the checkout, its steps as rows, and lists the change', async () => {
    const h = harness(['enter']);
    const seen: { cmd?: string; env?: Record<string, string> } = {};
    const r = await installRingmaster(h.ui, { env: { PATH: '/usr/bin' }, root: '/home/a/ringmaster', home: '/home/a', io: { spawn: fakeInstall(STEPS, 0, seen), tmp, sleep } });
    expect(seen.cmd).toBe("'/home/a/ringmaster/bin/ringmaster' install");
    expect(r).toEqual({ ok: true, changes: [{ what: 'Installed Ringmaster', undo: undoInstall(), left: expect.stringContaining('~/.config/ringmaster/config.json') }] });
    // the undo stops the units and removes their files, then the link and the harness
    expect(undoInstall()).toBe('systemctl --user disable --now ringmaster-watchdog.timer ringmaster-board ringmaster-previews; rm ~/.config/systemd/user/ringmaster-watchdog.service ~/.config/systemd/user/ringmaster-watchdog.timer ~/.config/systemd/user/ringmaster-board.service ~/.config/systemd/user/ringmaster-previews.service; systemctl --user daemon-reload; rm ~/.local/bin/ringmaster; rm -r ~/.local/share/ringmaster');
    // on a Mac (T272): the launchd agents booted out and their plists removed; without units, the link and harness alone
    expect(undoInstall({ platform: 'darwin' })).toBe('launchctl bootout gui/$(id -u)/com.ringmaster.watchdog; launchctl bootout gui/$(id -u)/com.ringmaster.board; launchctl bootout gui/$(id -u)/com.ringmaster.previews; rm ~/Library/LaunchAgents/com.ringmaster.watchdog.plist ~/Library/LaunchAgents/com.ringmaster.board.plist ~/Library/LaunchAgents/com.ringmaster.previews.plist; rm ~/.local/bin/ringmaster; rm -r ~/.local/share/ringmaster');
    expect(undoInstall({ units: false, platform: 'darwin' })).toBe('rm ~/.local/bin/ringmaster; rm -r ~/.local/share/ringmaster');
    const shown = text(h.ui.page);
    expect(shown).toContain('2 of 4 · install');
    expect(shown).toMatch(/✓ Record this checkout as the source +~\/ringmaster/);
    expect(shown).toMatch(/✓ Copy main into the harness +main 02e379f/);
    expect(shown).toMatch(/✓ Build the board page +built in 0:00/);
    expect(shown).toMatch(/✓ Link ringmaster into ~\/\.local\/bin +~\/\.local\/bin\/ringmaster/);
    expect(shown).toContain('doing the board page build');
  });

  it("says when the board page didn't build, and where its log is", async () => {
    const h = harness(['enter']);
    const read = () => JSON.stringify({ hash: 'ab12', page: 'failed' });
    await installRingmaster(h.ui, { env: {}, root: '/r', home: '/home/a', io: { spawn: fakeInstall(STEPS, 0), tmp, sleep, read } });
    const shown = text(h.ui.page);
    expect(shown).toMatch(/! Build the board page +failed/);
    expect(shown).toContain('~/.local/share/ringmaster/releases/ab12/board-build.log');
  });

  it('lists no change when the harness was there before the setup', async () => {
    const h = harness(['enter']);
    const seen: { cmd?: string } = {};
    const r = await installRingmaster(h.ui, { env: {}, root: "/home/a/my ring's", home: '/home/a', io: { spawn: fakeInstall([STEPS[0]], 0, seen), tmp, sleep, exists: (p: string) => p === '/home/a/.local/share/ringmaster/current' } });
    expect(r).toEqual({ ok: true, changes: [] });
    expect(seen.cmd).toBe("'/home/a/my ring'\\''s/bin/ringmaster' install");
  });

  it('says what was already current, and skips the units without a user bus', async () => {
    const h = harness(['enter']);
    const r = await installRingmaster(h.ui, { env: { RINGMASTER_NO_TIMER: '1' }, root: '/r', home: '/home/a', io: { spawn: fakeInstall([STEPS[0]], 0), tmp, sleep } });
    expect(r.changes[0].undo).toBe('rm ~/.local/bin/ringmaster; rm -r ~/.local/share/ringmaster');
    const shown = text(h.ui.page);
    expect(shown).toMatch(/✓ Install the harness's packages +already current/);
    expect(shown).toMatch(/– Start the board, previews and watchdog +you run `ringmaster board` yourself/);
  });

  it('shows where it stopped, and runs it again on r', async () => {
    const h = harness(['r', 'enter']);
    let runs = 0;
    const spawnFn = (...a: Parameters<ReturnType<typeof fakeInstall>>) => (++runs === 1 ? fakeInstall(STEPS.slice(0, 4), 1) : fakeInstall(STEPS, 0))(...a);
    const r = await installRingmaster(h.ui, { env: {}, root: '/r', home: '/home/a', io: { spawn: spawnFn, tmp, sleep } });
    expect(h.pageAt[0]).toMatch(/✗ Install the harness's packages +stopped \(exit 1\)/);
    expect(h.pageAt[0]).toContain('doing the harness');
    expect(h.pageAt[0]).toContain('r run it again');
    expect(r.ok).toBe(true);
  });
});

describe('the project page', () => {
  /** A home with ~/Projects/{game-one (a repo), gallery, .hidden} and a typed answer for the folder line. */
  const home = mkdtempSync(join(tmpdir(), 'setup-home-'));
  mkdirSync(join(home, 'Projects/game-one'), { recursive: true });
  mkdirSync(join(home, 'Projects/gallery'));
  mkdirSync(join(home, 'Projects/.hidden'));
  const gitExec = async (cmd: string, args: string[]) => {
    const dir = args[1];
    if (args[2] === 'rev-parse') return dir.startsWith(join(home, 'Projects/game-one')) ? { code: 0, out: join(home, 'Projects/game-one') } : { code: 128, out: 'not a git repository' };
    if (args[2] === 'branch') return { code: 0, out: 'main' };
    return { code: 0, out: ' M a.txt\n?? b.txt' };
  };
  const network = async () => []; // no names on the network
  /** Types `answers` in turn, then takes what's offered (this computer's name, T961). */
  const typing = (h: ReturnType<typeof harness>, answers: string[]) => {
    h.ui.line = async (value: string, { change }: { change: (v: string) => void }) => {
      const v = answers.shift() ?? value;
      change(v);
      await new Promise(r => setTimeout(r, 5));
      h.pageAt.push(text(h.ui.page));
      return { key: 'enter', value: v };
    };
  };
  const initRun = (ran: string[], out = '  added .ringmaster/config.json\n  added .ringmaster/decided.md\n') => (_: string, args: string[]) => {
    ran.push(args[1]);
    const data: ((b: Buffer) => void)[] = [];
    let close: (c: number) => void = () => {};
    setTimeout(() => { if (args[1].includes(' init') && args[1].includes('ringmaster')) data.forEach(f => f(Buffer.from(out))); close(0); }, 5);
    return { stdout: { on: (_e: string, f: (b: Buffer) => void) => data.push(f) }, stderr: { on: () => {} }, on: (e: string, f: (c: number) => void) => { if (e === 'close') close = f; } };
  };

  it('completes folder names on tab, hidden ones only when asked', () => {
    expect(completeFolder('~/Projects/ga', home)).toEqual({ value: '~/Projects/ga', options: ['gallery', 'game-one'] });
    expect(completeFolder('~/Projects/gam', home)).toEqual({ value: '~/Projects/game-one/', options: [] });
    expect(completeFolder('~/Projects/.h', home).value).toBe('~/Projects/.hidden/');
    expect(completeFolder('~/Projects/zz', home)).toEqual({ value: '~/Projects/zz', options: [] });
  });

  it('says what a folder is as it is typed', async () => {
    expect(await folderState(join(home, 'Projects/game-one'), gitExec)).toMatchObject({ kind: 'repo', branch: 'main', dirty: 2, setUp: false });
    expect(await folderState(join(home, 'Projects/gallery'), gitExec)).toMatchObject({ kind: 'plain' });
    expect(await folderState(join(home, 'nope'), gitExec)).toMatchObject({ kind: 'new' });
    expect(await folderState('Projects', gitExec)).toMatchObject({ kind: 'relative' });
  });

  it('runs ringmaster init in a repo, its added files listed, and lists the change', async () => {
    const h = harness(['enter']);
    typing(h, ['~/Projects/game-one']);
    const ran: string[] = [];
    const r = await firstProject(h.ui, { env: { RINGMASTER_PROJECT: '/elsewhere' }, root: '/r', home, cwd: '/', io: { network, exec: gitExec, spawn: initRun(ran) } });
    expect(h.pageAt[0]).toMatch(/✓ a git repo, on main, 2 files changed/);
    expect(ran).toEqual([expect.stringMatching(/ && '\/r\/bin\/ringmaster' init --computer '(mac|laptop|desktop)'$/)]);
    expect(ran[0]).toContain(`cd '${join(home, 'Projects/game-one')}' && `);
    expect(text(h.ui.page)).toMatch(/✓ added \.ringmaster\/decided\.md/);
    expect(r).toEqual({ ok: true, dir: join(home, 'Projects/game-one'), changes: [{ what: 'Set up ~/Projects/game-one', undo: 'rm -r ~/Projects/game-one/.ringmaster', left: 'its line in projects, in ~/.config/ringmaster/config.json', commit: 'cd ~/Projects/game-one && git add .ringmaster/config.json && git commit -m "Set up Ringmaster" .ringmaster/config.json' }] });
  });

  it("undoes only what init added: a folder that was there keeps all but init's files, and a project registered before leaves nothing", async () => {
    const dir = join(home, 'Projects/kept');
    mkdirSync(join(dir, 'notes'), { recursive: true });
    const h = harness(['enter']);
    typing(h, ['~/Projects/kept']);
    const exec = async (_: string, args: string[]) => (args[2] === 'rev-parse' ? { code: 0, out: dir } : args[2] === 'branch' ? { code: 0, out: 'main' } : { code: 0, out: '' });
    const read = () => JSON.stringify({ projects: [dir] });
    const r = await firstProject(h.ui, { env: {}, root: '/r', home, cwd: '/', io: { network, exec, read, spawn: initRun([], '  added .ringmaster/config.json\n  added notes/decided.md\n  added notes/tasks/.gitkeep\n') } });
    expect(r.changes).toEqual([{ what: 'Set up ~/Projects/kept', undo: 'rm -r ~/Projects/kept/.ringmaster; rm ~/Projects/kept/notes/decided.md; rm ~/Projects/kept/notes/tasks/.gitkeep', commit: 'cd ~/Projects/kept && git add .ringmaster/config.json && git commit -m "Set up Ringmaster" .ringmaster/config.json' }]);
  });

  it("in a subfolder of a repo, undoes and registers the repo's top folder, where init adds its files", async () => {
    const top = join(home, 'Projects/deep');
    mkdirSync(join(top, 'src'), { recursive: true });
    const h = harness(['enter']);
    typing(h, ['~/Projects/deep/src']);
    const exec = async (_: string, args: string[]) => (args[2] === 'rev-parse' ? { code: 0, out: top } : args[2] === 'branch' ? { code: 0, out: 'main' } : { code: 0, out: '' });
    const read = () => JSON.stringify({ projects: [join(top, 'src')] });
    const r = await firstProject(h.ui, { env: {}, root: '/r', home, cwd: '/', io: { network, exec, read, spawn: initRun([]) } });
    expect(r.changes).toEqual([{ what: 'Set up ~/Projects/deep', undo: 'rm -r ~/Projects/deep/.ringmaster', left: 'its line in projects, in ~/.config/ringmaster/config.json', commit: 'cd ~/Projects/deep && git add .ringmaster/config.json && git commit -m "Set up Ringmaster" .ringmaster/config.json' }]);
  });

  it("quotes a folder with a space in its undo and its next step, ~ outside the quotes", async () => {
    mkdirSync(join(home, 'My Projects/a game'), { recursive: true });
    const h = harness(['y', 'enter']);
    typing(h, ['~/My Projects/a game']);
    const ran: string[] = [];
    const r = await firstProject(h.ui, { env: {}, root: '/r', home, cwd: '/', io: { network, exec: gitExec, spawn: initRun(ran) } });
    const q = `'${join(home, 'My Projects/a game')}'`;
    expect(ran[0]).toBe(`git -C ${q} init -b main && git -C ${q} commit --allow-empty -m 'Start the project'`);
    expect(r.changes.map((c: { undo: string }) => c.undo)).toEqual(["rm -r ~/'My Projects'/'a game'/.git", "rm -r ~/'My Projects'/'a game'/.ringmaster"]);
    expect(shPath("/home/a/it's", '/home/a')).toBe("~/'it'\\''s'");
    expect(shPath('/srv/x y', '/home/a')).toBe("/srv/'x y'");
    const done = await handOff(harness(['enter']).ui, { changes: [], dir: join(home, 'My Projects/a game'), env: { RINGMASTER_NO_TIMER: '1' }, home, io: { read: () => null } });
    expect(done.said.at(-1)).toBe("Next, in your project:  cd ~/'My Projects'/'a game' && ringmaster pm");
  });

  it('asks before git init, and makes a new folder only after a yes', async () => {
    const h = harness(['n', 'y', 'enter']);
    typing(h, ['~/Projects/new-game', '~/Projects/gallery']);
    const ran: string[] = [];
    const r = await firstProject(h.ui, { env: {}, root: '/r', home, cwd: '/', io: { network, exec: gitExec, spawn: initRun(ran) } });
    expect(h.pageAt[1]).toContain("~/Projects/new-game doesn't exist yet. Make it, as a git repo:");
    expect(h.pageAt[3]).toContain("~/Projects/gallery isn't a git repo. Make it one:");
    const g = `git -C '${join(home, 'Projects/gallery')}'`;
    expect(ran[0]).toBe(`${g} init -b main && ${g} commit --allow-empty -m 'Start the project'`);
    expect(h.pageAt[3]).toContain('It starts on main with an empty first save (no files added)');
    expect(r.changes[0]).toEqual({ what: 'Made ~/Projects/gallery a git repo, with a first save on main', undo: 'rm -r ~/Projects/gallery/.git' });
  });

  it("asks for a name and an email when git has none, and sets them in the new project only (T282)", async () => {
    const h = harness(['y', 'enter']);
    typing(h, ['~/Projects/gallery', 'Ada Lovelace', "ada@example.com"]);
    const ran: string[] = [];
    const exec = async (c: string, a: string[]) => (a[2] === 'config' ? { code: 1, out: '' } : gitExec(c, a));
    const r = await firstProject(h.ui, { env: {}, root: '/r', home, cwd: '/', io: { network, exec, spawn: initRun(ran) } });
    expect(h.pageAt[1]).toContain("Git doesn't know who you are yet");
    expect(h.pageAt[1]).toContain('Your name:');
    expect(h.pageAt[2]).toContain('Your email:');
    const g = `git -C '${join(home, 'Projects/gallery')}'`;
    expect(ran[0]).toBe(`${g} init -b main && ${g} config user.name 'Ada Lovelace' && ${g} config user.email 'ada@example.com' && ${g} commit --allow-empty -m 'Start the project'`);
    expect(r.changes[0].undo).toBe('rm -r ~/Projects/gallery/.git');
  });

  it("leaves a new folder and a plain folder on main with one empty commit, with real git (T282)", async () => {
    const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };
    for (const name of ['real-new', 'real-plain']) {
      const dir = join(home, 'Projects', name);
      if (name === 'real-plain') { mkdirSync(dir); writeFileSync(join(dir, 'notes.txt'), 'mine\n'); }
      const h = harness(['y', 'enter']);
      typing(h, [`~/Projects/${name}`]);
      // real git for the first save; ringmaster init faked
      const fake = initRun([]);
      const spawnFn = (c: string, a: string[], o: object) => (a[1].includes('ringmaster') ? fake(c, a) : spawn(c, a, o as never));
      const exec = async (c: string, a: string[]) => (a[2] === 'config' ? { code: 0, out: 't' } : a[2] === 'rev-parse' ? { code: 128, out: '' } : gitExec(c, a));
      await firstProject(h.ui, { env, root: '/r', home, cwd: '/', io: { network, exec, spawn: spawnFn } });
      const git = (...a: string[]) => execFileSync('git', ['-C', dir, ...a], { env, encoding: 'utf8' }).trim();
      expect(git('branch', '--show-current')).toBe('main');
      expect(git('log', '--format=%s', 'main')).toBe('Start the project');
      expect(git('status', '--porcelain')).toBe(name === 'real-plain' ? '?? notes.txt' : ''); // nothing added behind the user's back
      expect(existsSync(join(dir, '.git'))).toBe(true);
    }
  });

  it('starts at the repo you are in, unless it is Ringmaster itself', async () => {
    for (const [cwd, want] of [[join(home, 'Projects/game-one'), '~/Projects/game-one'], ['/r', '~/Projects/']]) {
      const h = harness([]);
      let first = '';
      h.ui.line = async (value: string) => { first = value; throw new Error('stop'); };
      const exec = async (c: string, a: string[]) => (a[0] === '-C' && a[1] === '/r' ? { code: 0, out: '/r' } : gitExec(c, a));
      await expect(firstProject(h.ui, { env: {}, root: '/r', home, cwd, io: { network, exec } })).rejects.toThrow('stop');
      expect(first).toBe(want);
    }
  });
});

describe('the line editor', () => {
  it('takes each key of a read in turn: letters, backspace, tab, then enter', async () => {
    let send: (k: string) => void = () => {};
    const ui = pages({ frame: () => {}, keys: (fn: (k: string) => void) => { send = fn; } }, { colour: 'truecolor', reduced: true }, { now: () => 0, size: () => ({ cols: 100, rows: 30 }) });
    let quit = 0;
    ui.onQuit(() => { quit++; });
    const seen: string[] = [];
    const r = ui.line('~/', { change: (v: string) => seen.push(v), complete: (v: string) => `${v}x/` });
    send('qa\x7f\x1b[D\tb');
    send('\r');
    expect(await r).toEqual({ key: 'enter', value: '~/qx/b' });
    expect(seen).toEqual(['~/q', '~/qa', '~/q', '~/qx/', '~/qx/b']);
    expect(quit).toBe(0);
  });
});

describe('the done page', () => {
  it('lists each change with its undo, opens the board, and says what next', async () => {
    const h = harness(['o', 'enter']);
    const opened: string[] = [];
    const spawnFn = (_: string, a: string[]) => { opened.push(a[1]); return { stdout: { on: () => {} }, stderr: { on: () => {} }, on: (e: string, f: (c: number) => void) => { if (e === 'close') setTimeout(() => f(0)); } }; };
    const done = await handOff(h.ui, { changes: [{ what: 'Installed pnpm', undo: 'corepack disable pnpm' }, { what: 'Installed Ringmaster', undo: undoInstall(), left: "this machine's settings in ~/.config/ringmaster/config.json" }], dir: '/home/a/Projects/g', env: {}, home: '/home/a', io: { spawn: spawnFn, read: () => '{"port":4800}' } });
    const shown = h.pageAt[0];
    expect(shown).toContain('4 of 4 · done');
    expect(shown).toMatch(/✓ Installed pnpm[ │]*\n[ │]+undo: corepack disable pnpm/);
    expect(shown).toMatch(/undo: systemctl --user disable --now/);
    expect(shown).toMatch(/leaves this machine's settings in ~\/\.config\/ringmaster\/config\.json/);
    expect(done.said).toContain("      leaves this machine's settings in ~/.config/ringmaster/config.json");
    expect(shown).toContain('The board is open at http://localhost:4800');
    expect(shown).toMatch(/Next, in your project: +cd ~\/Projects\/g && ringmaster pm/);
    expect(opened).toEqual(['xdg-open http://localhost:4800', 'xdg-open http://localhost:4800']);
    // what it said stays in the terminal once its screen goes: the undos and what's next, whole
    expect(done.said).toContain('      undo: corepack disable pnpm');
    expect(done.said).toContain('The board is open at http://localhost:4800');
    expect(done.said.at(-1)).toBe('Next, in your project:  cd ~/Projects/g && ringmaster pm');
  });

  it('on a Mac, opens the board with open (T272)', async () => {
    const h = harness(['enter']);
    const opened: string[] = [];
    const spawnFn = (_: string, a: string[]) => { opened.push(a[1]); return { stdout: { on: () => {} }, stderr: { on: () => {} }, on: (e: string, f: (c: number) => void) => { if (e === 'close') setTimeout(() => f(0)); } }; };
    await handOff(h.ui, { changes: [], dir: '/Users/a/g', env: { RINGMASTER_OS: 'darwin' }, home: '/Users/a', io: { spawn: spawnFn, read: () => '{}' } });
    expect(opened).toEqual(['open http://localhost:4777']);
  });

  it('says how to start the board when there are no units', async () => {
    const h = harness(['enter']);
    await handOff(h.ui, { changes: [], dir: '/p', env: { RINGMASTER_NO_TIMER: '1' }, home: '/home/a', io: { spawn: () => { throw new Error('opened'); }, read: () => null } });
    expect(h.pageAt[0]).toContain('Nothing needed changing.');
    expect(h.pageAt[0]).toContain('Start the board with `ringmaster board`, then open http://localhost:4777.');
  });
});

describe('the plain steps', () => {
  it('print each check once it settles, and ask as prompts', async () => {
    const input = new PassThrough(), output = new PassThrough();
    let printed = '';
    output.on('data', b => { printed += b; });
    const ui = plainPages({ input, output, now: () => 0 });
    const has = without('pnpm');
    let fixed = false;
    const exec = async (cmd: string, args: string[] = []) => (cmd === 'pnpm' && fixed ? { code: 0, out: '10.4.0' } : machine(has)(cmd, args));
    const spawnFn = () => { fixed = true; return { stdout: { on: () => {} }, stderr: { on: () => {} }, on: (e: string, f: (c: number) => void) => { if (e === 'close') setTimeout(() => f(0)); } }; };
    const done = checkMachine(ui, { ...io(has), exec, sleep, spawn: spawnFn });
    input.write('\n');                 // enter begins
    await vi.waitFor(() => expect(printed).toContain('Run it? [y/N]'));
    input.write('y\n');
    const r = await done;
    ui.stop();
    expect(r.ok).toBe(true);
    expect(printed).toMatch(/ok    Claude Code +2\.1\.4/);
    expect(printed).toMatch(/need  pnpm +not found/);
    expect(printed).toContain('mkdir -p ~/.local/bin && corepack enable');
    expect(printed).toMatch(/ok    pnpm +10\.4\.0/);
    expect(printed.match(/ok    Claude Code +2/g)).toHaveLength(1);
  });
});

describe('a long command', () => {
  it('wraps with a shell continuation at 80 columns, never cut, and pastes back as the same command', () => {
    const cmd = 'mkdir -p ~/.local/bin && corepack enable --install-directory ~/.local/bin pnpm';
    const lines = cmdLines(cmd, 72);
    expect(lines.length).toBe(2);
    lines.forEach((l, i) => expect(l.length + (i ? 2 : 0)).toBeLessThanOrEqual(72));
    expect(lines[0].endsWith(' \\')).toBe(true);
    expect(lines.map(l => l.replace(/ \\$/, '')).join(' ')).toBe(cmd);
    expect(cmdLines('pnpm --version', 72)).toEqual(['pnpm --version']);
  });
});

describe('run', () => {
  it('runs a script with no #! line through sh, as a shell would, instead of throwing (npm\'s pnpm on node 26)', async () => {
    const calls: string[] = [];
    const spawnFn = (cmd: string, args: string[]) => {
      calls.push([cmd, ...args].join(' '));
      if (cmd !== 'sh') throw Object.assign(new Error('spawn ENOEXEC'), { code: 'ENOEXEC' });
      const ev = (data?: string) => ({ on: (e: string, f: (b: string) => void) => { if (e === 'data' && data) f(data); } });
      return { stdout: ev('10.4.0'), stderr: ev(), kill() {}, on: (e: string, f: (c: number) => void) => { if (e === 'close') setTimeout(() => f(0)); } };
    };
    expect(await run('pnpm', ['--version'], { spawnFn: spawnFn as never })).toEqual({ code: 0, out: '10.4.0' });
    expect(calls).toEqual(['pnpm --version', 'sh -c "$0" "$@" pnpm --version']);
  });
});

describe('where members run, on a Mac (T393)', () => {
  /** The Mac's exec, keeping each command it was asked. */
  const recording = (has = MAC) => {
    const seen: string[] = [];
    return { seen, exec: async (cmd: string, args: string[] = []) => { seen.push([cmd, ...args].join(' ')); return machine(has)(cmd, args); } };
  };
  const ghostty = (c: string) => c.includes('Ghostty.app') || c.includes('ghostty');
  const tmux = (c: string) => c.includes('tmux');
  /** A fix's command that fails (exit 1), as a failed `brew install` would. */
  const failing = () => ({ stdout: { on: () => {} }, stderr: { on: () => {} }, on: (e: string, f: (c: number) => void) => { if (e === 'close') setTimeout(() => f(1)); } });
  const QUESTION = "Where should your team's sessions run?";

  it('checks only the picked one\'s tool: tmux for hidden, Ghostty for windows', async () => {
    const h = recording();
    const hidden = await results(mac(MAC, { exec: h.exec }));
    expect(hidden.members).toEqual({ state: 'ok', found: 'hidden, watched from the board (tmux)' });
    expect(hidden.terminal).toEqual({ state: 'skip', found: 'not needed: members run hidden, in tmux' });
    expect(hidden.tmux).toEqual({ state: 'ok', found: '3.5a' });
    expect(h.seen.filter(ghostty)).toEqual([]);
    const w = recording();
    const win = await results(mac(MAC, { exec: w.exec, ...windows() }));
    expect(win.members).toEqual({ state: 'ok', found: 'each in its own Ghostty window' });
    expect(win.terminal).toEqual({ state: 'ok', found: 'Ghostty' });
    expect(win.tmux).toEqual({ state: 'skip', found: 'not needed: members open in Ghostty windows' });
    expect(w.seen.filter(tmux)).toEqual([]);
  });

  it('asks when the machine config doesn\'t say, and the answer is what it writes', async () => {
    const m = config();
    const members = checks(mac(MAC, { machine: m })).find(c => c.id === 'members')!;
    const r = await members.run();
    expect(r).toMatchObject({ state: 'ask', why: QUESTION, options: [{ key: 'a', text: 'Hidden, watched from the board (needs tmux)' }, { key: 'b', text: 'Each in its own Ghostty window' }] });
    expect(m.c).toEqual({}); // asking writes nothing
    expect(r.answer('b')).toEqual({ state: 'ok', found: 'each in its own Ghostty window' });
    expect(m.c).toEqual({ memberWindows: 'windows' });
    // Linux has no question
    expect(checks(io()).map(c => c.id)).not.toContain('members');
  });

  it('setup asks after flock, before the terminal and tmux checks, and each answer checks only its tool and writes the config', async () => {
    for (const [key, want, used, unused] of [['a', 'hidden', tmux, ghostty], ['b', 'windows', ghostty, tmux]] as const) {
      const m = config(), e = recording();
      const h = harness(['enter', key]);
      const r = await checkMachine(h.ui, { ...mac(MAC, { machine: m, exec: e.exec }), sleep });
      expect(r).toMatchObject({ ok: true, changes: [] });
      expect(h.asked[1]).toEqual(['a', 'b']);
      expect(h.pageAt[1]).toContain(QUESTION);
      expect(h.pageAt[1]).toContain('a. Hidden, watched from the board (needs tmux)');
      expect(h.pageAt[1]).toContain('b. Each in its own Ghostty window');
      expect(h.pageAt[1]).toContain('a hidden · b Ghostty windows · q quit');
      expect(h.pageAt[1]).toMatch(/✓ flock/);
      expect(m.c).toEqual({ memberWindows: want });
      expect(e.seen.filter(used).length).toBeGreaterThan(0);
      expect(e.seen.filter(unused)).toEqual([]);
      expect(text(h.ui.page)).toMatch(want === 'hidden' ? /– a terminal \(Ghostty\) +not needed: members run hidden, in tmux/ : /– tmux \(members run hidden\) +not needed: members open in Ghostty windows/);
    }
  });

  it('a machine config with memberWindows already skips the question', async () => {
    const m = config({ memberWindows: 'windows' });
    const h = harness(['enter']);
    const r = await checkMachine(h.ui, { ...mac(MAC, { machine: m }), sleep });
    expect(r.ok).toBe(true);
    expect(h.asked).toEqual([['enter']]);
    expect(text(h.ui.page)).toMatch(/✓ where members run +each in its own Ghostty window/);
    expect(m.c).toEqual({ memberWindows: 'windows' });
  });

  it('a failed Ghostty install offers tmux instead: s switches, writes hidden and checks tmux', async () => {
    const m = config(), e = recording({ ...macWithout('sh -c test -d'), ...dry('install', '--cask ghostty') });
    const h = harness(['enter', 'b', 'y', 's']);
    const r = await checkMachine(h.ui, { ...mac(MAC, { machine: m, exec: e.exec }), sleep, spawn: failing });
    expect(h.pageAt[3]).toContain('s run them hidden instead (watched from the board, needs tmux)');
    expect(r).toMatchObject({ ok: true, changes: [] });
    expect(m.c).toEqual({ memberWindows: 'hidden' });
    expect(e.seen).toContain('tmux -V');
    const shown = text(h.ui.page);
    expect(shown).toMatch(/✓ where members run +hidden, watched from the board \(tmux\)/);
    expect(shown).toMatch(/– a terminal \(Ghostty\) +not needed: members run hidden, in tmux/);
    expect(shown).toMatch(/✓ tmux \(members run hidden\) +3\.5a/);
  });

  it('a failed tmux install offers Ghostty instead: s switches, writes windows and goes back to check Ghostty', async () => {
    const m = config(), e = recording({ ...macWithout('tmux'), ...dry('install', 'tmux') });
    const h = harness(['enter', 'a', 'y', 's']);
    const r = await checkMachine(h.ui, { ...mac(MAC, { machine: m, exec: e.exec }), sleep, spawn: failing });
    expect(h.pageAt[3]).toContain('s use Ghostty windows instead (each member in its own window)');
    expect(r).toMatchObject({ ok: true, changes: [] });
    expect(m.c).toEqual({ memberWindows: 'windows' });
    // Ghostty was checked only after the switch
    expect(e.seen.findIndex(ghostty)).toBeGreaterThan(e.seen.indexOf('brew install --dry-run tmux'));
    const shown = text(h.ui.page);
    expect(shown).toMatch(/✓ where members run +each in its own Ghostty window/);
    expect(shown).toMatch(/✓ a terminal \(Ghostty\) +Ghostty/);
    expect(shown).toMatch(/– tmux \(members run hidden\) +not needed: members open in Ghostty windows/);
  });

  it('the doctor never asks, and writes nothing', async () => {
    const m = config();
    const h = harness(['enter']);
    const r = await doctor(h.ui, { ...mac(MAC, { machine: m }), sleep, versions: Promise.resolve([]), running: [] });
    expect(r.ok).toBe(true);
    expect(h.asked).toEqual([['enter']]);
    expect(h.pageAt[0]).toMatch(/✓ where members run +not set: hidden in tmux, the default/);
    expect(m.c).toEqual({});
  });

  it('the doctor offers no switch (no s) on a missing tmux or Ghostty, and the config stays as it was (review 1)', async () => {
    for (const [init, has] of [[{}, { ...macWithout('tmux'), ...dry('install', 'tmux') }], [{ memberWindows: 'windows' }, { ...macWithout('sh -c test -d'), ...dry('install', '--cask ghostty') }]] as const) {
      const m = config(init);
      // a no to the fix: the keys then are enter and r only (no s to switch with); enter goes on, enter closes
      const h = harness(['n', 'enter', 'enter']);
      const r = await doctor(h.ui, { ...mac(has, { machine: m }), sleep, spawn: () => { throw new Error('ran a fix without a yes'); }, versions: Promise.resolve([]), running: [] });
      expect(h.asked[1]).toEqual(['enter', 'r']);
      expect(h.pageAt[1]).not.toMatch(/instead/);
      expect(m.c).toEqual(init);
      expect(r.ok).toBe(false);
      // the check itself, as the doctor makes it: no skip to switch with
      const id = init.memberWindows ? 'terminal' : 'tmux';
      expect((await results(mac(has, { machine: config(init), doctor: true })))[id].skip).toBeUndefined();
    }
  });

  it('in plain lines: the question, then only the picked one\'s tool', async () => {
    for (const answer of ['a', 'b']) {
      const input = new PassThrough(), output = new PassThrough();
      let printed = '';
      output.on('data', b => { printed += b; });
      const ui = plainPages({ input, output, now: () => 0 });
      const m = config();
      const done = checkMachine(ui, { ...mac(MAC, { machine: m }), sleep });
      input.write('\n');
      await vi.waitFor(() => expect(printed).toContain('a hidden · b Ghostty windows · q quit:'));
      input.write(`${answer}\n`);
      await done;
      ui.stop();
      expect(printed).toMatch(/need {2}where members run +not set\n {8}Where should your team's sessions run\?\n {8}a\. Hidden, watched from the board \(needs tmux\)\n {8}b\. Each in its own Ghostty window\n/);
      if (answer === 'a') {
        expect(printed).toMatch(/ok {4}where members run +hidden, watched from the board \(tmux\)/);
        expect(printed).toMatch(/skip {2}a terminal \(Ghostty\) +not needed: members run hidden, in tmux/);
        expect(printed).toMatch(/ok {4}tmux \(members run hidden\) +3\.5a/);
      } else {
        expect(printed).toMatch(/ok {4}where members run +each in its own Ghostty window/);
        expect(printed).toMatch(/ok {4}a terminal \(Ghostty\) +Ghostty/);
        expect(printed).toMatch(/skip {2}tmux \(members run hidden\) +not needed: members open in Ghostty windows/);
      }
      // as setup prints it (the report quotes these lines)
      console.log(`--- answer ${answer} ---\n${printed.slice(printed.indexOf('  ok    flock'), printed.indexOf('  ok    Codex'))}`);
    }
  });
});
