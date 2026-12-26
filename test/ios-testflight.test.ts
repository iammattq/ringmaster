import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

/* The TestFlight scripts' laptop halves, in a repo of their own, with stand-ins for ssh and ringmaster that only note what
   they were given. Then the last step on the Mac, send_to_apple, with a stand-in for altool. The Mac's own half (openssl,
   codesign, xcodebuild) is tried on the Mac, through heavy. */

const root = mkdtempSync(join(tmpdir(), 'testflight-')), repo = join(root, 'repo'), bin = join(root, 'bin');
const sent = join(root, 'sent'), profile = join(root, 'app.mobileprovision');
const quiet = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' };
const env = { ...quiet, PATH: bin + ':' + process.env.PATH, RINGMASTER_MAC: 'builder@mac.test' };
const git = (...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: repo, env: quiet, encoding: 'utf8' });
const tool = (name: string, body: string) => { writeFileSync(join(bin, name), '#!/bin/sh\n' + body); chmodSync(join(bin, name), 0o755); };
const run = (script: string, args: string[], extra: NodeJS.ProcessEnv = {}) =>
  spawnSync('bash', [`ios/tools/${script}.sh`, ...args], { cwd: repo, env: { ...env, ...extra }, encoding: 'utf8' });

mkdirSync(join(repo, 'ios/tools'), { recursive: true });
mkdirSync(bin);
for (const s of ['setup-signing', 'upload-testflight']) cpSync(`ios/tools/${s}.sh`, join(repo, `ios/tools/${s}.sh`));
tool('ssh', `{ echo "ARGS $*"; tail -n 1; } >> '${sent}'\nexit "\${SSH_EXIT:-0}"\n`);
tool('ringmaster', `echo "ARGS $*" >> '${sent}'\necho "COMMIT $HEAVY_COMMIT" >> '${sent}'\n`);
writeFileSync(profile, 'a profile\n');
git('init', '-q', '-b', 'main');
git('add', '.');
git('commit', '-qm', 'work');

const reached = () => existsSync(sent) ? readFileSync(sent, 'utf8') : '';
function refused(r: ReturnType<typeof run>, why: RegExp) {
  expect(r.status, r.stdout).toBe(1);
  expect(r.stderr).toMatch(why);
  expect(reached()).toBe('');
}
beforeEach(() => rmSync(sent, { force: true }));
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe('setup-signing on the laptop', () => {
  it('sends the profile after the script, then checks over a second connection', () => {
    const r = run('setup-signing', ['install', profile]);
    expect(r.status, r.stderr).toBe(0);
    const lines = reached().split('\n').filter(Boolean);
    expect(lines).toHaveLength(4);
    expect(lines[0]).toMatch(/builder@mac\.test \/bin\/bash -s -- --on-mac install$/);
    expect(Buffer.from(lines[1], 'base64').toString()).toBe('a profile\n');
    expect(lines[2]).toMatch(/--on-mac check$/);
    expect(lines[3]).toBe('main "$@"; exit $?');
  });
  it('does not go on to the check when the Mac refuses the profile', () => {
    const r = run('setup-signing', ['install', profile], { SSH_EXIT: '1' });
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/not installed/);
    expect(reached()).not.toContain('check');
  });
  it('refuses a file that is no profile, one it cannot read, and an address that is an option', () => {
    refused(run('setup-signing', ['install', 'app.p8']), /a \.mobileprovision/);
    refused(run('setup-signing', ['install', join(root, 'none.mobileprovision')]), /can't read/);
    refused(run('setup-signing', ['check'], { RINGMASTER_MAC: '-oProxyCommand=x' }), /must be an SSH host/);
    refused(run('setup-signing', []), /use: install/);
  });
});

describe('upload-testflight on the laptop', () => {
  it('sends the head of main to the Mac as a heavy job, pinned to that commit whatever the environment says', () => {
    const r = run('upload-testflight', [], { HEAVY_COMMIT: 'other' });
    expect(r.status, r.stderr).toBe(0);
    expect(reached()).toMatch(/^ARGS heavy testflight-[0-9a-f]{8} --on mac --kind ios .*upload-testflight\.sh --on-mac 0\n/);
    expect(reached()).toContain('COMMIT ' + git('rev-parse', 'HEAD'));
  });
  it('takes only main for a real upload, any commit for a dry run, and nothing uncommitted', () => {
    git('checkout', '-qb', 'feature/x');
    git('commit', '-qm', 'more', '--allow-empty');
    refused(run('upload-testflight', []), /not the head of main/);
    expect(run('upload-testflight', ['--dry-run']).status).toBe(0);
    expect(reached()).toMatch(/--on-mac 1\n/);
    rmSync(sent);
    writeFileSync(join(repo, 'new'), '');
    refused(run('upload-testflight', ['--dry-run']), /uncommitted/);
    rmSync(join(repo, 'new'));
    git('checkout', '-q', 'main');
    git('commit', '-qm', 'newer', '--allow-empty');
    git('checkout', '-q', '--detach', 'HEAD~1');
    refused(run('upload-testflight', []), /not the head of main/);
    git('checkout', '-q', 'main');
    refused(run('upload-testflight', ['--dryrun']), /use:/);
  });
});

/* altool's own words, with made-up times and ids. */
const altoolLog = (...lines: string[]) => ["Running altool at path '/Applications/Xcode.app/altool'...", '', ...lines, ''].join('\n');
const succeeded = (what: string) => `2026-01-01 00:00:00.256  INFO: [ContentDelivery.Uploader.0000000000] \n====\n${what} SUCCEEDED with no errors\n====`;
const noResume = "2026-01-01 00:00:00.254 ERROR: [ContentDelivery.Uploader.0000000000] Failed to create URL for 'CDUploaderStateInfoResumeFilePath'. The file doesn’t exist. (4) The file doesn’t exist.";
const otherError = '2026-01-01 00:00:00.255 ERROR: [ContentDelivery.Uploader.0000000000] The upload by TEAM123456 was refused.';

describe("reading Apple's answer on the Mac", () => {
  const mac = join(root, 'mac');
  // the script without its last line, which would run it
  const functions = readFileSync('ios/tools/upload-testflight.sh', 'utf8').trimEnd().split('\n').slice(0, -1).join('\n');
  function onMac(body: string, extra: NodeJS.ProcessEnv = {}) {
    return spawnSync('bash', ['-c', `${functions}\nDIR=$MAC; SHARED=$MAC; LOGS=$MAC; N=0; BUILD=20261222.1\n${body}`], { env: { ...env, MAC: mac, ...extra }, encoding: 'utf8' });
  }
  function send({ check = altoolLog(succeeded('VERIFY')), uploadLog = altoolLog(noResume, succeeded('UPLOAD')), exit = 0 }) {
    writeFileSync(join(mac, 'check'), check);
    writeFileSync(join(mac, 'upload'), uploadLog);
    const r = onMac(`altool() { echo "$1" >> "$MAC/calls"; case $1 in --validate-app) cat "$MAC/check";; *) cat "$MAC/upload"; return $EXIT;; esac; }
      send_to_apple App.ipa; echo REACHED THE END`, { EXIT: String(exit) });
    return { ...r, calls: readFileSync(join(mac, 'calls'), 'utf8').trim().split('\n') };
  }
  const stopped = (r: ReturnType<typeof send>, why: RegExp) => {
    expect(r.status, r.stdout).toBe(1);
    expect(r.stdout).not.toContain('REACHED THE END');
    expect(r.stderr).toMatch(why);
  };
  beforeEach(() => {
    rmSync(mac, { recursive: true, force: true });
    mkdirSync(mac);
    writeFileSync(join(mac, 'settings'), 'TEAM=TEAM123456\nKEY_ID=KEY1234567\nISSUER_ID=0000-issuer\n');
  });

  it('takes an upload that succeeded, with the line about nothing to resume, and keeps its number', () => {
    const r = send({});
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(r.calls).toEqual(['--validate-app', '--upload-package']);
    expect(readFileSync(join(mac, 'last-build'), 'utf8')).toBe('20261222.1\n');
  });
  it('stops at any other error line, though altool exits 0, and does not print the Team', () => {
    const up = send({ uploadLog: altoolLog(noResume, otherError, succeeded('UPLOAD')) });
    stopped(up, /stopped at: upload/);
    expect(up.stdout).toContain('The upload by <Team> was refused');
    expect(up.stdout).not.toContain('TEAM123456');
    rmSync(join(mac, 'calls'));
    // a NUL makes grep take the log for a binary file, and keep its lines to itself
    const check = send({ check: altoolLog('\0', otherError, succeeded('VERIFY')) });
    stopped(check, /stopped at: Apple's check/);
    expect(check.calls).toEqual(['--validate-app']);
  });
  it('calls the result unclear when altool never says it succeeded, and stops when it exits non-zero', () => {
    stopped(send({ uploadLog: altoolLog(noResume) }), /unclear.*Look in TestFlight before trying again/);
    stopped(send({ exit: 1 }), /stopped at: upload/);
  });
  it('gives a number above the last upload, whatever the clock says', () => {
    const number = (last?: string) => { if (last) writeFileSync(join(mac, 'last-build'), last + '\n'); return onMac('next_build').stdout.trim(); };
    expect(number()).toMatch(/^20\d{6}\.\d{1,4}$/);
    expect(number('29991231.77')).toBe('29991231.78');
    expect(number('20200101.1439')).toMatch(/^202[6-9]|^20[3-9]/);
  });
});
