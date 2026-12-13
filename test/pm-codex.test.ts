import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { codexGuard, codexHook, codexRoots } from '../core/pm-codex.mjs';
import { startDoorbell } from '../core/pm-interactive.mjs';
import { pmProcess, recordPm } from '../core/pm-restart.mjs';
import { runGuard } from '../core/agy-member.mjs';
import { lastContext } from '../core/transcript.mjs';

let dir: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-pm-')); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); fs.rmSync(dir, { recursive: true, force: true }); });
const env = () => ({ ...process.env, RINGMASTER_PROJECT: dir, RINGMASTER_STATE: dir, RINGMASTER_PM: '1' });

it.each(['process.exit(1)', 'console.log("malformed")', 'setInterval(() => {}, 1000)'])(
  'explicitly denies writes after a child guard failure: %s', code => {
    const file = path.join(dir, 'guard.cjs');
    fs.writeFileSync(file, code);
    const tool = { tool_name: 'Bash', tool_input: { command: 'touch marker' }, cwd: dir };
    const result = codexGuard(tool, env(), (input, e, { timeout }) => {
      expect(timeout).toBeGreaterThan(0);
      expect(timeout).toBeLessThan(30_000);
      return runGuard(input, e, { script: file, timeout: Math.min(timeout, 200) });
    });
    expect(result.hookSpecificOutput.permissionDecision).toBe('deny');
  });

it('returns an explicit denial and successful exit for malformed hook input', () => {
  const r = spawnSync(process.execPath, ['core/pm-codex.mjs', 'hook', 'PreToolUse'],
    { env: env(), input: 'invalid', encoding: 'utf8' });
  expect(r.status).toBe(0);
  expect(JSON.parse(r.stdout).hookSpecificOutput.permissionDecision).toBe('deny');
});

it('guards each destination in a multi-file patch', () => {
  const seen: string[] = [];
  codexGuard({ tool_name: 'apply_patch', tool_input: { command:
    '*** Begin Patch\n*** Update File: a\n*** Move to: b\n*** Add File: c\n*** End Patch' } },
    env(), call => { seen.push(call.tool_input.file_path); return {}; });
  expect(seen).toEqual(['a', 'b', 'c']);
});

it('reads every header however it is indented or ended (CRLF), and denies any other *** line', () => {
  const seen: string[] = [];
  const guard = (cmd: string) => codexGuard({ tool_name: 'apply_patch', tool_input: { command: cmd } },
    env(), call => { seen.push(call.tool_input.file_path); return {}; });
  expect(guard('*** Begin Patch\r\n*** Update File: a\r\n+x\r\n  *** Add File: .codex/hooks.json\r\n+{}\r\n*** End Patch\r\n')).toEqual({});
  expect(seen).toEqual(['a', '.codex/hooks.json']);
  for (const bad of ['*** Begin Patch\n*** Update File: a\n *** Copy File: b\n*** End Patch', '*** Begin Patch\n***Add File: b\n*** End Patch', '*** Begin Patch\n+x\n*** End Patch'])
    expect(guard(bad).hookSpecificOutput.permissionDecision).toBe('deny');
});

it('holds a member question through approval and delivers it once on idle', () => {
  vi.useFakeTimers();
  const bell = path.join(dir, 'bell.jsonl');
  const tmux = path.join(dir, 'tmux');
  const received = path.join(dir, 'received');
  fs.writeFileSync(tmux, '#!/bin/sh\nif [ "$3" = load-buffer ]; then cat >> "$RECEIVED"; fi\n', { mode: 0o755 });
  vi.stubEnv('RECEIVED', received);
  vi.stubEnv('RINGMASTER_PM_TMUX_BIN', tmux);
  const input = { session_id: 'scratch', cwd: dir, stop_hook_active: true };
  const stop = startDoorbell({ harness: 'codex', state: dir, bell, queue: path.join(dir, 'queue'),
    tmux: { server: 'scratch', session: 'pm' } });
  try {
    codexHook('UserPromptSubmit', input, env());
    codexHook('PermissionRequest', input, env());
    fs.writeFileSync(bell, JSON.stringify({ kind: 'member', who: 'eng', text: 'Which size?' }) + '\n');
    vi.advanceTimersByTime(5000);
    expect(fs.existsSync(received)).toBe(false);
    codexHook('Stop', input, env());
    vi.advanceTimersByTime(5000);
    expect(fs.readFileSync(received, 'utf8').match(/Which size/g)).toHaveLength(1);
    const reply = spawnSync(process.execPath, ['core/reply.mjs', 'eng', 'Use medium.'], { env: env() });
    expect(reply.status).toBe(0);
    expect(JSON.parse(fs.readFileSync(path.join(dir, '.ringmaster/inbox/eng.jsonl'), 'utf8')).text).toBe('Use medium.');
  } finally { stop(); }
});

it('limits the sandbox to the project and its explicitly approved canonical data directory', () => {
  const project = path.join(dir, 'project');
  const data = path.join(dir, 'external');
  const state = path.join(dir, 'state');
  const machine = path.join(dir, 'machine.json');
  fs.mkdirSync(project);
  fs.mkdirSync(data);
  expect(codexRoots(project, path.join(project, 'data'), state, machine)).toEqual([]);
  const link = path.join(project, 'data');
  fs.symlinkSync(data, link);
  expect(() => codexRoots(project, link, state, machine)).toThrow(/codexDataRoots/);
  fs.writeFileSync(machine, JSON.stringify({ codexDataRoots: { [project]: data } }));
  expect(codexRoots(project, link, state, machine)).toEqual([data]);
  expect(() => codexRoots(project, link, path.join(data, 'state'), machine)).toThrow(/overlaps/);
  expect(() => codexRoots(project, link, state, path.join(project, 'machine.json'))).toThrow(/overlaps/);
  fs.unlinkSync(link);
  fs.symlinkSync(dir, link);
  expect(() => codexRoots(project, link, state, machine)).toThrow();
});

it('verifies the Codex launcher and discards the PATH stored in its record', () => {
  const launcher = path.resolve('core/pm-codex.mjs');
  const argv = [process.execPath, launcher, 'run'];
  const proc = { info: () => ({ start: '123', argv }), start: () => '123', cwd: () => dir };
  recordPm(dir, 42, '/untrusted/bin', proc, null, { harness: 'codex' });
  expect(pmProcess(42, dir, 'pm', dir, proc)).toEqual({ path: '' });
  argv.splice(1, 0, 'unrelated.mjs');
  expect(typeof pmProcess(42, dir, 'pm', dir, proc)).toBe('string');
});

it('routes project stop guards through the read-only sandbox and refuses a failed sandbox', () => {
  const project = path.join(dir, 'project');
  fs.mkdirSync(path.join(project, '.ringmaster'), { recursive: true });
  fs.writeFileSync(path.join(project, '.ringmaster/config.json'), JSON.stringify({ extraGuards: ['check.cjs'] }));
  const marker = path.join(project, 'executed');
  fs.writeFileSync(path.join(project, 'check.cjs'), 'require("fs").writeFileSync("executed", "yes")');
  const bin = path.join(dir, 'codex');
  fs.writeFileSync(bin, '#!/bin/sh\nprintf "%s\n" "$@" > "$GUARD_ARGS"\nexit 1\n', { mode: 0o755 });
  const result = codexHook('Stop', { cwd: project }, { ...env(), RINGMASTER_PROJECT: project,
    GUARD_ARGS: path.join(dir, 'args'), CODEX_BIN: bin });
  expect(fs.readFileSync(path.join(dir, 'args'), 'utf8').split('\n').slice(0, 3)).toEqual(['sandbox', '-P', ':read-only']);
  expect(result.decision).toBe('block');
  expect(fs.existsSync(marker)).toBe(false);
});

it('fails closed on Stop hook errors and parses Codex token_count transcripts', () => {
  const r = spawnSync(process.execPath, ['core/pm-codex.mjs', 'hook', 'Stop'],
    { env: env(), input: 'invalid', encoding: 'utf8' });
  expect(r.status).toBe(0);
  expect(JSON.parse(r.stdout).decision).toBe('block');

  const tr = path.join(dir, 'codex.jsonl');
  fs.writeFileSync(tr, JSON.stringify({
    type: 'event_msg',
    payload: { type: 'token_count', info: { last_token_usage: { input_tokens: 42_000, cached_input_tokens: 8_000 } } },
  }) + '\n');
  expect(lastContext(tr)).toBe(42_000);
});
