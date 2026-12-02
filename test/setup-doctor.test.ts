// T277: `ringmaster setup --doctor`, one check-only screen for an installed Ringmaster: the setup's machine checks,
// doctor's versions and the running checks, each fix asked first, anything not put right left for you (enter goes on).
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';
import { plainLines, versionRows } from '../core/doctor.mjs';
import { doctor, pages, versionChecks } from '../core/setup/flow.mjs';
import { plainPages } from '../core/setup/plain.mjs';
import { runningChecks } from '../core/setup/running.mjs';
import { render, windowRows } from '../core/setup/ui.mjs';

type Res = { code: number; out: string };
const machine = (has: Record<string, Res>) => async (cmd: string, args: string[] = []) => has[[cmd, ...args].join(' ')] ?? { code: 127, out: '' };
const LINUX: Record<string, Res> = {
  'systemctl --user show-environment': { code: 0, out: 'HOME=/home/a' },
  'systemctl --version': { code: 0, out: 'systemd 258 (258.1)' },
  'claude --version': { code: 0, out: '2.1.4 (Claude Code)' },
  'pnpm --version': { code: 0, out: '10.4.0' },
  'git --version': { code: 0, out: 'git version 2.54.1' },
  'flock --version': { code: 0, out: 'flock from util-linux 2.41' },
  'tmux -V': { code: 0, out: 'tmux 3.5a' },
  'python3 --version': { code: 0, out: 'Python 3.13.1' },
  'sh -c command -v ghostty': { code: 0, out: '/usr/bin/ghostty' },
  'codex --version': { code: 0, out: 'codex-cli 0.169.0' },
  'codex login status': { code: 0, out: '' },
  'systemctl --user is-active ringmaster-board.service': { code: 0, out: 'active' },
  'systemctl --user is-active ringmaster-previews.service': { code: 0, out: 'active' },
  'systemctl --user is-active ringmaster-watchdog.timer': { code: 0, out: 'active' },
  'ssh -o BatchMode=yes -o ConnectTimeout=2 pc true': { code: 0, out: '' },
};
const signedIn = JSON.stringify({ claudeAiOauth: { accessToken: 'x', subscriptionType: 'max' } });
const sleep = async () => {};

/** A project's files and its state folder, in a scratch folder: `answers` given, each `ago` minutes back in the bell. */
function project(name: string, { doorbell = { version: 'abc', live: true, at: '2026-11-27T10:00:00.000Z' } as object | null, answers = {} as Record<string, [string, number]> } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 't277-')), state = join(dir, 'state');
  mkdirSync(state);
  if (doorbell) writeFileSync(join(state, 'doorbell.json'), JSON.stringify(doorbell));
  const now = Date.parse('2026-11-27T12:00:00Z');
  writeFileSync(join(dir, 'answers.json'), JSON.stringify(Object.fromEntries(Object.entries(answers).map(([id, [t]]) => [id, t]))));
  writeFileSync(join(dir, 'bell.jsonl'), Object.entries(answers).map(([id, [text, ago]]) => JSON.stringify({ kind: 'answer', id, text, at: new Date(now - ago * 60_000).toISOString() })).join('\n') + '\n');
  return { root: `/p/${name}`, name, state, paths: { name, answers: join(dir, 'answers.json'), queue: join(dir, 'queue.json'), bell: join(dir, 'bell.jsonl') }, now };
}
type Proj = ReturnType<typeof project>;

/** The running checks on a stand-in Linux machine (or a Mac, with `agent`). */
function running({ has = LINUX, up = true, projects = [] as Proj[], pc = 'pc' as string | undefined, platform = 'linux', agent = (_: string) => ({ state: 'running' }), plists = true, alive = (_: number) => true } = {}) {
  const byRoot = Object.fromEntries(projects.map(p => [p.root, p]));
  return runningChecks({
    exec: machine(has), env: {}, home: '/home/a', platform, sleep,
    machine: { projects: projects.map(p => p.root), ...(pc ? { pc } : {}) },
    version: async () => (up ? { version: 'abc', pages: [] } : null),
    agent, alive,
    read: (p: string) => (p.endsWith('.plist') ? (plists ? '<plist/>' : null) : (() => { try { return readFileSync(p, 'utf8'); } catch { return null; } })()),
    paths: (root: string) => byRoot[root].paths, stateFor: (name: string) => projects.find(p => p.name === name)!.state,
    now: () => projects[0]?.now ?? Date.now(),
  });
}
const results = async (list: { id: string; run: () => Promise<Record<string, unknown>> }[]) => Object.fromEntries(await Promise.all(list.map(async c => [c.id, await c.run()])));

describe('doctor split (T277 step 2)', () => {
  const data = {
    current: 'abc', sync: { at: '2026-11-27T10:00:00Z', ok: true }, unit: 'active', port: 4777,
    version: { version: 'abc', pages: [{ project: 'levain', v: 'old' }] },
    phone: 'phone     not set up (remoteHost in the machine config, behind tailscale serve)',
    notify: 'notify    desktop notifications on (notify-send)',
    units: [{ unit: 'ringmaster-board.service', missing: ['pnpm'] }, { unit: 'ringmaster-watchdog.service', missing: [] }],
    doorbells: [{ name: 'levain', version: 'abc', behind: false }, { name: 'ringmaster', version: null, behind: false }, { name: 'old', version: 'old', behind: true }],
  };
  it('says doctor\'s text exactly as before', () => {
    expect(plainLines(data)).toEqual([
      'harness   current abc; last sync 2026-11-27T10:00:00Z',
      'board     service active; server abc on port 4777',
      '  page    levain: old  BEHIND (current abc)',
      'phone     not set up (remoteHost in the machine config, behind tailscale serve)',
      'notify    desktop notifications on (notify-send)',
      "units     ringmaster-board.service can't find pnpm on its PATH: run ringmaster install again (pnpm: the board page builds on the laptop only when the PC can't)",
      'doorbell  levain: abc',
      'doorbell  ringmaster: no PM seen yet, or from a checkout',
      'doorbell  old: old  BEHIND (current abc)',
    ]);
    expect(plainLines({ ...data, current: null, sync: { at: 't', ok: false, error: 'boom' }, version: null, units: [], doorbells: [] }).slice(0, 2)).toEqual([
      'harness   current none (run ringmaster install); last sync t, FAILED: boom',
      'board     service active; no server answering on port 4777',
    ]);
  });

  it('gives the same as the doctor screen\'s rows: behind warns, a unit that can\'t run fails with its command', () => {
    const rows = Object.fromEntries(versionRows(data).map((r: { id: string }) => [r.id, r]));
    expect(rows.harness).toMatchObject({ state: 'ok', found: 'abc; last sync 2026-11-27T10:00:00Z' });
    expect(rows['page:levain']).toMatchObject({ state: 'warn', found: 'old  BEHIND (current abc): reload it' });
    expect(rows.phone).toMatchObject({ state: 'skip' });
    expect(rows['units:ringmaster-board.service']).toMatchObject({ state: 'fail', steps: [{ cmd: 'ringmaster install' }] });
    expect(rows['units:ringmaster-watchdog.service']).toBeUndefined();
    expect(rows['doorbell:old']).toMatchObject({ state: 'warn' });
    expect(rows['doorbell:ringmaster']).toMatchObject({ state: 'skip' });
    expect(versionRows({ ...data, current: null }).find((r: { id: string }) => r.id === 'harness')).toMatchObject({ state: 'fail' });
  });
});

describe('the running checks', () => {
  it('pass on a healthy Linux machine, and skip the PC when the machine config names none', async () => {
    const p = project('levain');
    const r = await results(running({ projects: [p] }));
    expect(r['service:ringmaster-board.service']).toMatchObject({ state: 'ok', found: 'active' });
    expect(r.board).toMatchObject({ state: 'ok', found: 'http://localhost:4777' });
    expect(r['doorbell:levain']).toMatchObject({ state: 'ok' });
    expect(r['doorbell:levain'].found).toMatch(/^rings, loaded 2026-11-27 \d\d:00 \(it names no pid to check\)$/);
    expect(r.pc).toMatchObject({ state: 'ok', found: 'pc, over SSH' });
    expect((await results(running({ pc: '' }))).pc).toMatchObject({ state: 'skip', found: 'no PC in the machine config' });
  });

  it('offer to start a stopped unit (its undo stops it), and send a missing one to the install', async () => {
    const has = { ...LINUX, 'systemctl --user is-active ringmaster-board.service': { code: 3, out: 'failed' }, 'systemctl --user is-enabled ringmaster-board.service': { code: 0, out: 'enabled' },
      'systemctl --user is-active ringmaster-previews.service': { code: 4, out: 'inactive' }, 'systemctl --user is-enabled ringmaster-previews.service': { code: 4, out: 'not-found' } };
    const r = await results(running({ has, up: false }));
    expect(r['service:ringmaster-board.service']).toMatchObject({ state: 'fix', found: 'failed', cmd: 'systemctl --user start ringmaster-board.service', undo: 'systemctl --user stop ringmaster-board.service' });
    expect(r['service:ringmaster-previews.service']).toMatchObject({ state: 'fail', found: 'not installed', steps: [{ cmd: 'ringmaster install' }] });
    expect(r.board).toMatchObject({ state: 'fail', found: 'nothing answers on http://localhost:4777', steps: [{ cmd: 'ringmaster board' }] });
  });

  it('fail a doorbell with answers left unrung over 5 minutes, or whose process has ended; a project with no answers is ok', async () => {
    const waiting = project('ringmaster', { answers: { D1: ['yes', 12], D2: ['no', 9], D3: ['later', 1] } });
    const quiet = project('levain');
    const none = project('sample-site', { doorbell: null });
    const dead = project('sample-game', { doorbell: { version: 'abc', pid: 4242, start: '99', at: '2026-11-27T10:00:00Z' } });
    const r = await results(running({ projects: [waiting, quiet, none, dead], alive: pid => pid !== 4242 }));
    expect(r['doorbell:ringmaster']).toMatchObject({ state: 'fail', found: '2 answers waiting over 5 min' });
    expect(r['doorbell:ringmaster'].why).toContain('(D1, D2)');
    expect(r['doorbell:levain']).toMatchObject({ state: 'ok' });
    expect(r['doorbell:sample-site']).toMatchObject({ state: 'warn', found: 'no PM seen yet' });
    expect(r['doorbell:sample-game']).toMatchObject({ state: 'fail', found: 'not running: its PM has ended' });
    const live = await results(running({ projects: [dead] }));
    expect(live['doorbell:sample-game'].found).toMatch(/^running, loaded/);
  });

  it('fail the PC when it doesn\'t answer, with the command to look', async () => {
    const r = await results(running({ has: { ...LINUX, 'ssh -o BatchMode=yes -o ConnectTimeout=2 pc true': { code: 255, out: 'timed out' } } }));
    expect(r.pc).toMatchObject({ state: 'fail', found: "pc doesn't answer", steps: [{ cmd: 'ssh pc uptime' }] });
  });

  it('on a Mac read the launchd agents: running, the watchdog loaded between runs, one to load or start, one missing', async () => {
    const states: Record<string, string> = { board: 'running', previews: 'not-loaded', watchdog: 'not running' };
    const mac = await results(running({ platform: 'darwin', agent: n => ({ state: states[n] }) }));
    expect(mac['agent:board']).toMatchObject({ state: 'ok', found: 'running' });
    expect(mac['agent:watchdog']).toMatchObject({ state: 'ok', found: 'loaded, every 5 minutes' });
    expect(mac['agent:previews']).toMatchObject({ state: 'fix', cmd: 'launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.ringmaster.previews.plist', undo: 'launchctl bootout gui/$(id -u)/com.ringmaster.previews' });
    states.board = 'waiting';
    const stopped = await results(running({ platform: 'darwin', agent: n => ({ state: states[n] }), plists: false }));
    // its undo stops it again, leaving it loaded as it was (a bootout would unload it, worse than before)
    expect(stopped['agent:board']).toMatchObject({ state: 'fix', cmd: 'launchctl kickstart gui/$(id -u)/com.ringmaster.board', undo: 'launchctl kill SIGTERM gui/$(id -u)/com.ringmaster.board' });
    expect(stopped['agent:previews']).toMatchObject({ state: 'fail', found: 'not installed' });
  });

  it('take RINGMASTER_OS=darwin as a Mac, and ask launchctl itself (a stand-in) for the agents', async () => {
    const dir = mkdtempSync(join(tmpdir(), 't277-mac-'));
    // launchctl print: the board running, the watchdog loaded between runs, the previews not loaded (its plist there)
    writeFileSync(join(dir, 'launchctl'), `#!/bin/sh
case "$2" in
  */com.ringmaster.board) printf '\tstate = running\n\truns = 1\n' ;;
  */com.ringmaster.watchdog) printf '\tstate = not running\n' ;;
  *) exit 113 ;;
esac
`, { mode: 0o755 });
    mkdirSync(join(dir, 'agents'));
    writeFileSync(join(dir, 'agents', 'com.ringmaster.previews.plist'), '<plist/>');
    const env = { RINGMASTER_OS: 'darwin', RINGMASTER_LAUNCHCTL: join(dir, 'launchctl'), RINGMASTER_LAUNCH_AGENTS: join(dir, 'agents') };
    const list = runningChecks({ env, home: dir, machine: {}, sleep, version: async () => ({ version: 'abc' }) });
    expect(list.map(c => c.id)).toEqual(['agent:board', 'agent:previews', 'agent:watchdog', 'board', 'pc']);
    const r = await results(list);
    expect(r['agent:board']).toMatchObject({ state: 'ok', found: 'running' });
    expect(r['agent:watchdog']).toMatchObject({ state: 'ok', found: 'loaded, every 5 minutes' });
    expect(r['agent:previews']).toMatchObject({ state: 'fix', cmd: `launchctl bootstrap gui/$(id -u) ~/agents/com.ringmaster.previews.plist` });
    expect(r.pc).toMatchObject({ state: 'skip' });
    expect(r.board).toMatchObject({ state: 'ok' });
  });
});

/** The flow's ui on a terminal that keeps the frame, keys answered from a script. */
function harness(script: string[], size = { cols: 120, rows: 36 }) {
  let t = 0;
  const ui = pages({ frame: () => {}, keys: () => {} }, { colour: 'truecolor', reduced: true }, { now: () => (t += 10), size: () => size });
  const pageAt: string[] = [];
  ui.key = (keys: string[]) => {
    pageAt.push(text(ui.page, size));
    const k = script.shift();
    if (!k || !keys.includes(k)) throw new Error(`no answer for ${keys.join('/')} (script: ${k})`);
    return Promise.resolve(k);
  };
  return { ui, pageAt };
}
const text = (page: object, { cols, rows } = { cols: 120, rows: 36 }) => {
  const cells = render(page, 1e6, cols, rows, { reduced: true });
  return Array.from({ length: rows }, (_, y) => cells.slice(y * cols, y * cols + cols).map((c: { ch: string }) => c.ch).join('').trimEnd()).join('\n');
};
const machineIo = (has = LINUX) => ({ exec: machine(has), platform: 'linux', home: '/home/a', env: {}, sleep, read: (p: string) => (p === '/etc/os-release' ? 'ID=arch\n' : p.endsWith('.credentials.json') ? signedIn : null) });
const versions = (rows: object[]) => versionChecks(async () => rows, (r: object[]) => r);
const OK_VERSIONS = [{ id: 'harness', label: 'harness copy', state: 'ok', found: 'abc' }, { id: 'board', label: 'board server', state: 'ok', found: 'abc on port 4777' }];

describe('the doctor screen', () => {
  it('shows the three groups on one screen, asks nothing on a healthy machine, and stops', async () => {
    const h = harness(['enter']);
    const r = await doctor(h.ui, { ...machineIo(), versions: versions(OK_VERSIONS), running: running({ projects: [project('levain')] }) });
    expect(r).toMatchObject({ ok: true, changes: [], failed: [] });
    const shown = h.pageAt[0];
    for (const g of ['this machine', 'versions', 'running']) expect(shown).toContain(g);
    expect(shown).toMatch(/✓ Claude Code +2\.1\.4/);
    expect(shown).toMatch(/✓ harness copy +abc/);
    expect(shown).toMatch(/✓ the board answers +http:\/\/localhost:4777/);
    expect(shown).toMatch(/– the PC answers|✓ the PC answers/);
    expect(shown).toContain('Everything is ok.');
    expect(shown).toContain('Nothing was changed.');
    expect(shown).not.toContain('1 of 4');
  });

  it('changes nothing when every answer is no: a fix declined, a failure gone past, ok false', async () => {
    const has = { ...LINUX, 'pnpm --version': { code: 127, out: '' }, 'sh -c command -v corepack': { code: 0, out: '/usr/bin/corepack' },
      'systemctl --user is-active ringmaster-board.service': { code: 3, out: 'inactive' }, 'systemctl --user is-enabled ringmaster-board.service': { code: 0, out: 'enabled' } };
    const spawn = () => { throw new Error('ran a fix without a yes'); };
    // pnpm: n, then go on; the board's unit: n, then go on; the board: go on; the end: enter
    const h = harness(['n', 'enter', 'n', 'enter', 'enter', 'enter']);
    const r = await doctor(h.ui, { ...machineIo(has), spawn, versions: versions(OK_VERSIONS), running: running({ has, up: false, pc: '' }) });
    expect(r.ok).toBe(false);
    expect(r.changes).toEqual([]);
    expect(r.failed).toEqual(['pnpm', 'board service', 'the board answers']);
    expect(h.pageAt[0]).toContain('Run it?');
    expect(h.pageAt[1]).toContain('r check again · enter go on · q quit');
    expect(h.pageAt.at(-1)).toContain('3 things to put right: pnpm, board service, the board answers.');
    expect(h.pageAt.at(-1)).toContain('Nothing was changed.');
  });

  it('runs a fix after a yes, checks again, and lists its undo at the end', async () => {
    const has = { ...LINUX, 'systemctl --user is-active ringmaster-board.service': { code: 3, out: 'failed' }, 'systemctl --user is-enabled ringmaster-board.service': { code: 0, out: 'enabled' } };
    const ran: string[] = [];
    const spawn = (_: string, args: string[]) => {
      ran.push(args[1]);
      has['systemctl --user is-active ringmaster-board.service'] = { code: 0, out: 'active' };
      return { stdout: { on: () => {} }, stderr: { on: () => {} }, on: (e: string, f: (c: number) => void) => { if (e === 'close') setTimeout(() => f(0)); } };
    };
    const h = harness(['y', 'enter']);
    const r = await doctor(h.ui, { ...machineIo(has), spawn, versions: versions(OK_VERSIONS), running: running({ has, pc: '' }) });
    expect(ran).toEqual(['systemctl --user start ringmaster-board.service']);
    expect(r).toMatchObject({ ok: true, changes: [{ what: 'Started ringmaster-board.service', undo: 'systemctl --user stop ringmaster-board.service' }] });
    expect(h.pageAt.at(-1)).toMatch(/✓ board service +active/);
    expect(h.pageAt.at(-1)).toContain('undo: systemctl --user stop ringmaster-board.service');
  });

  it('skips Codex (optional) on a no, or on going past it, and never counts it to put right', async () => {
    const has: Record<string, Res> = { ...LINUX, 'sh -c command -v npm': { code: 0, out: '/usr/bin/npm' } };
    delete has['codex --version'];
    const spawn = () => { throw new Error('ran a fix without a yes'); };
    const h = harness(['n', 'enter']);
    const r = await doctor(h.ui, { ...machineIo(has), spawn, versions: versions(OK_VERSIONS), running: [] });
    expect(h.pageAt[0]).toContain("Codex isn't installed. It's optional");
    expect(r).toMatchObject({ ok: true, failed: [], changes: [] });
    expect(h.pageAt.at(-1)).toMatch(/– Codex \(optional, for images\) +not needed without images/);
    expect(h.pageAt.at(-1)).toContain('Everything is ok.');
    // a Mac whose Homebrew can't list the cask's install: a fail with the command, and enter goes on as a skip
    const mac: Record<string, Res> = { 'sw_vers -productVersion': { code: 0, out: '15.1' }, 'brew --version': { code: 0, out: 'Homebrew 4.4.30' }, 'brew --prefix': { code: 0, out: '/opt/homebrew' } };
    const m = harness([...Array(20).fill('enter')]);
    // a stand-in machine config (T393): the doctor reads memberWindows, never this machine's
    const rm = await doctor(m.ui, { exec: machine(mac), platform: 'darwin', home: '/Users/a', env: { PATH: '/opt/homebrew/bin:/usr/bin' }, sleep, read: () => null, spawn, machine: { get: () => undefined, set: () => { throw new Error('wrote the config'); } }, versions: versions([]), running: [] });
    expect(rm.failed).not.toContain('Codex (optional, for images)');
    expect(m.pageAt.at(-1)).toMatch(/– Codex \(optional, for images\)/);
  });

  it('a warn is still ok (exit 0); a version row found again on r', async () => {
    let n = 0;
    const v = versionChecks(async () => (n++ ? [{ id: 'harness', label: 'harness copy', state: 'ok', found: 'abc' }] : [{ id: 'harness', label: 'harness copy', state: 'fail', found: 'none', why: 'no copy', steps: [{ cmd: 'ringmaster install' }] }]), (r: object[]) => r);
    const h = harness(['r', 'enter']);
    const r = await doctor(h.ui, { ...machineIo({ ...LINUX, 'git --version': { code: 0, out: 'git version 2.43.0' } }), versions: v, running: [] });
    expect(r.ok).toBe(true);
    expect(h.pageAt.at(-1)).toMatch(/! git 2\.54 or newer +2\.43\.0/);
    expect(h.pageAt.at(-1)).toMatch(/✓ harness copy +abc/);
  });

  it('keeps the row being checked in view when the list is longer than the box', () => {
    const rows = Array.from({ length: 30 }, (_, i) => ({ label: `r${i}`, state: i <= 20 ? 'ok' : 'todo' }));
    const shown = windowRows(rows, 10);
    expect(shown).toHaveLength(10);
    expect(shown.map(s => s.r.label ?? s.r.more)).toContain('r20');
    expect(shown[0].r.more).toMatch(/more above/);
    expect(shown.at(-1)!.r.more).toMatch(/more below/);
    expect(windowRows(rows.slice(0, 5), 10)).toHaveLength(5);
  });

  it('scrolls a box longer than the screen (↑↓, PgUp PgDn) on any page, the end page too, and says so in its keys', () => {
    let send = (_: string) => {};
    const size = { cols: 120, rows: 36 };
    const ui = pages({ frame: () => {}, keys: (fn: (k: string) => void) => { send = fn; } }, { colour: 'truecolor', reduced: true }, { now: () => 0, size: () => size });
    const rows = Array.from({ length: 40 }, (_, i) => ({ label: `row ${i}`, state: 'ok', found: 'fine' }));
    ui.show({ title: 'this install', rows, body: [{ text: 'Everything is ok.' }], keys: 'enter close' });
    const screen = () => text(ui.page, size);
    // as shown: the last rows (the latest checked), the first ones scrolled above
    expect(screen()).toMatch(/row 39/);
    expect(screen()).toMatch(/↑ \d+ more above/);
    expect(screen()).not.toMatch(/row 0 /);
    expect(screen()).toMatch(/enter close · ↑↓ scroll/);
    send('\x1b[5~'); send('\x1b[5~'); send('\x1b[5~');
    expect(screen()).toMatch(/✓ row 0 +fine/);
    expect(screen()).toMatch(/↓ \d+ more below/);
    send('\x1b[B');
    expect(screen()).toMatch(/↑ 2 more above/);
    send('\x1b[A');
    expect(screen()).toMatch(/✓ row 0 /);
    send('\x1b[6~\x1b[6~\x1b[6~');
    expect(screen()).toMatch(/row 39/);
    expect(screen()).not.toMatch(/more below/);
    // a box that fits: no scroll, no hint
    ui.show({ title: 'this install', rows: rows.slice(0, 5), keys: 'enter close' });
    send('\x1b[A');
    expect(ui.page.scroll).toBeUndefined();
    expect(screen()).not.toMatch(/scroll/);
  });
});

describe('the doctor, plain', () => {
  it('prints the groups as lines and asks as [y/N] prompts', async () => {
    const input = new PassThrough(), output = new PassThrough();
    let printed = '';
    output.on('data', b => { printed += b; });
    const ui = plainPages({ input, output, now: () => 0 });
    const has = { ...LINUX, 'systemctl --user is-active ringmaster-board.service': { code: 3, out: 'inactive' }, 'systemctl --user is-enabled ringmaster-board.service': { code: 0, out: 'enabled' } };
    const done = doctor(ui, { ...machineIo(has), spawn: () => { throw new Error('ran a fix without a yes'); }, versions: versions(OK_VERSIONS), running: running({ has, pc: '' }) });
    await vi.waitFor(() => expect(printed).toContain('Run it? [y/N]'));
    input.write('\n');               // no
    input.write('\n');               // go on
    input.write('\n');               // close
    const r = await done;
    ui.stop();
    expect(r.ok).toBe(false);
    expect(printed).toMatch(/\n {2}this machine\n {2}ok {4}Linux/);
    expect(printed).toMatch(/\n {2}versions\n {2}ok {4}harness copy/);
    expect(printed).toMatch(/\n {2}running\n {2}need {2}board service/);
    expect(printed).toContain('systemctl --user start ringmaster-board.service');
    expect(printed).toContain('1 thing to put right: board service.');
  });
});
