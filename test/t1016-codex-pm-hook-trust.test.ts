// T1016: the Codex PM's five hooks carry their own trust, so a harness update doesn't stop it at Codex's hooks dialog.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';
import { HOOK_EVENTS, trustHash, trustKey } from '../core/codex-worker-config.mjs';
import { hookArgs } from '../core/pm-codex.mjs';

const EVENTS = ['SessionStart', 'UserPromptSubmit', 'PermissionRequest', 'Stop', 'PreToolUse'];
const LABELS = ['session_start', 'user_prompt_submit', 'permission_request', 'stop', 'pre_tool_use'];
const NODE = '/opt/node/bin/node';
const release = (sha: string) => `/home/x/.local/share/ringmaster/releases/${sha}/core/pm-codex.mjs`;

/** The launch options read back: each hook's command and timeout, and the trust table. */
function read(args: string[]) {
  const hooks: Record<string, { type: string; command: string; timeout: number }> = {};
  let trust: Record<string, string> = {};
  args.forEach((a, i) => {
    if (i % 2 === 0) { expect(a).toBe('-c'); return; }
    const h = /^hooks\.(\w+)=\[\{ hooks = \[\{ type = "command", command = ("(?:[^"\\]|\\.)*"), timeout = (\d+) \}\] \}\]$/.exec(a);
    if (h) { hooks[h[1]] = { type: 'command', command: JSON.parse(h[2]), timeout: Number(h[3]) }; return; }
    expect(a.startsWith('hooks.state={ ')).toBe(true);
    trust = Object.fromEntries([...a.matchAll(/"([^"]+)" = \{ trusted_hash = "(sha256:[0-9a-f]{64})" \}/g)].map(m => [m[1], m[2]]));
  });
  return { hooks, trust };
}

it('gives the five hooks, each with the trust of that exact hook, and trusts nothing else', () => {
  const { hooks, trust } = read(hookArgs(release('aaaaaaaaaa'), NODE));
  expect(Object.keys(hooks)).toEqual(EVENTS);
  expect(Object.keys(trust)).toEqual(LABELS.map(l => `/<session-flags>/config.toml:${l}:0:0`));
  for (const e of EVENTS) {
    expect(hooks[e].command).toBe(`'${NODE}' '${release('aaaaaaaaaa')}' 'hook' '${e}'`);
    expect(trust[trustKey('/<session-flags>/config.toml', e)]).toBe(trustHash(e, hooks[e]));
  }
});

it("matches the hash Codex 0.179 accepted for a real PM hook (the lab's launches)", () => {
  const { trust } = read(hookArgs('/tmp/ringmaster/ringmaster/eng2/lab/rel/aaaaaaaaaa/core/pm-codex.mjs', '/usr/bin/node'));
  expect(Object.values(trust)).toEqual([
    'sha256:0350aef75ad7a9f8dc24c1b2aa740385c73d34b061fab8ab6308614217b2932a',
    'sha256:b4dd33232aff79f3b628f83d20ba0e208fef9c604ad9c4f9db9cec6e403264ee',
    'sha256:da56dbb780b04b348894e749bb12c867397ab05c6b5f54bdca1a8385bc6b6089',
    'sha256:5ac21fface68888bedaf5b84981ae97d6b6ce5cac79ad4006cf8bdd6704c2867',
    'sha256:d7235341b19ed3ac8f9b44986f72e26b5414b1c532312c95ce0bac6060a9622f',
  ]);
});

it('gives a new release new hashes, so the trust never outlives the exact hook', () => {
  const a = read(hookArgs(release('aaaaaaaaaa'), NODE)).trust, b = read(hookArgs(release('bbbbbbbbbb'), NODE)).trust;
  expect(Object.keys(a)).toEqual(Object.keys(b));
  for (const k of Object.keys(a)) expect(a[k]).not.toBe(b[k]);
});

it("a changed command, timeout or option isn't the trusted hook", () => {
  const { hooks: { PreToolUse: h }, trust } = read(hookArgs(release('aaaaaaaaaa'), NODE));
  const known = trust['/<session-flags>/config.toml:pre_tool_use:0:0'];
  for (const other of [{ ...h, command: 'touch /tmp/x' }, { ...h, timeout: 31 }, { ...h, onFailure: 'block' }])
    expect(trustHash('PreToolUse', other)).not.toBe(known);
});

it("leaves the workers' hooks as they are: no PermissionRequest", () => {
  expect(Object.keys(HOOK_EVENTS)).not.toContain('PermissionRequest');
});

it('launches Codex with the trust, never the bypass flag, and writes nothing to its home', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't1016-'));
  try {
    const project = path.join(dir, 'project'), home = path.join(dir, 'home'), state = path.join(dir, 'state');
    for (const d of [path.join(project, '.ringmaster'), home, state]) fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(project, '.ringmaster/config.json'), '{"name":"lab"}');
    fs.writeFileSync(path.join(home, 'config.toml'), '# mine\n');
    const bin = path.join(dir, 'codex');
    fs.writeFileSync(bin, '#!/bin/sh\nfor a in "$@"; do printf "%s\\0" "$a"; done > "$T1016_OUT"\n', { mode: 0o755 });
    const out = path.join(dir, 'args');
    const r = spawnSync(process.execPath, ['core/pm-codex.mjs', 'run', '', ''], { encoding: 'utf8', timeout: 20_000, env: {
      ...process.env, HOME: dir, CODEX_HOME: home, CODEX_BIN: bin, T1016_OUT: out, RINGMASTER_PROJECT: project,
      RINGMASTER_STATE: state, RINGMASTER_CONFIG: path.join(dir, 'machine.json'), RINGMASTER_HARNESS: path.join(dir, 'harness') } });
    expect(r.status, r.stderr).toBe(0);
    const args = fs.readFileSync(out, 'utf8').split('\0');
    const wanted = hookArgs();
    const at = args.indexOf(wanted[1]) - 1;
    expect(args.slice(at, at + wanted.length)).toEqual(wanted);
    expect(args.some(a => a.startsWith('--dangerously'))).toBe(false);
    expect(fs.readdirSync(home)).toEqual(['config.toml']);
    expect(fs.readFileSync(path.join(home, 'config.toml'), 'utf8')).toBe('# mine\n');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
