import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { apply } from '../board/src/apply.mjs';
import { PM_SETTINGS_FILE, formatBellLine, installPmHooks, lastAgyAssistantText, pmAddDirs, pmAgyArgs, pmHook, pmHooksFor, removePmHooks, resolvePmAgyModel, sanitizeTmuxPrompt, toolOfPm } from '../core/pm-agy.mjs';
import { clearHarnessCache, detectHarnesses, parsePmConfig, pmConfigOf, savePmConfig } from '../core/pm-config.mjs';
import { pmFile, pmProcess, recordPm } from '../core/pm-restart.mjs';

const temps: string[] = [];
function tmpDir(prefix = 'rm-pm-harness-') {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  temps.push(d);
  return d;
}

afterEach(() => {
  clearHarnessCache();
  while (temps.length) {
    try { fs.rmSync(temps.pop()!, { recursive: true, force: true }); } catch {}
  }
});

describe('core/pm-config.mjs', () => {
  it('validates harness, model, and effort combinations', () => {
    expect(parsePmConfig({})).toEqual({ harness: 'claude' });
    expect(parsePmConfig({ harness: 'agy', model: 'gemini-4-neon', effort: 'high' })).toEqual({
      harness: 'agy', model: 'gemini-4-neon', effort: 'high',
    });
    expect(parsePmConfig({ harness: 'claude', model: 'opus', effort: 'max' })).toEqual({
      harness: 'claude', model: 'opus', effort: 'max',
    });
    expect(parsePmConfig({ harness: 'unknown' })).toHaveProperty('error');
    expect(parsePmConfig({ harness: 'agy', model: 'opus' })).toHaveProperty('error');
    expect(parsePmConfig({ harness: 'claude', model: 'gemini-4-neon' })).toHaveProperty('error');
    expect(parsePmConfig({ harness: 'agy', effort: 'max' })).toHaveProperty('error');
  });

  it('resolves project settings over machine default and saves atomically', () => {
    const data = tmpDir();
    fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ pool: 6 }));
    expect(pmConfigOf(data, {})).toEqual({ harness: 'claude' });
    expect(pmConfigOf(data, { pm: { harness: 'agy', model: 'gemini-4-neon' } })).toEqual({
      harness: 'agy', model: 'gemini-4-neon',
    });

    const saved = savePmConfig(data, { harness: 'agy', model: 'gemini-4-carbon', effort: 'medium' });
    expect(saved).toEqual({ harness: 'agy', model: 'gemini-4-carbon', effort: 'medium' });
    expect(pmConfigOf(data, { pm: { harness: 'claude' } })).toEqual(saved);
    // Preserves other settings like `pool`
    const raw = JSON.parse(fs.readFileSync(path.join(data, 'settings.json'), 'utf8'));
    expect(raw.pool).toBe(6);
  });

  it('detectHarnesses returns booleans for claude and agy', () => {
    const h = detectHarnesses({ fresh: true });
    expect(typeof h.claude).toBe('boolean');
    expect(typeof h.agy).toBe('boolean');
  });
});

describe('core/pm-agy.mjs', () => {
  it('maps agy tool calls for PM tool-guard', () => {
    expect(toolOfPm({ name: 'run_command', args: { CommandLine: 'git status' } })).toEqual({
      tool_name: 'Bash',
      tool_input: { command: 'git status', cwd: undefined },
    });
    expect(toolOfPm({ name: 'write_file', args: { Path: '/tmp/a.md' } })).toEqual({
      tool_name: 'Write',
      tool_input: { file_path: '/tmp/a.md' },
    });
    expect(toolOfPm({ name: 'invoke_subagent', args: { TypeName: 'research' } })).toMatchObject({
      tool_name: 'invoke_subagent',
      allowDirect: true,
    });
    // Security: ask_question must route to AskUserQuestion (blocked by tool-guard), never allowDirect
    expect(toolOfPm({ name: 'ask_question', args: { questions: [] } })).toEqual({
      tool_name: 'AskUserQuestion',
      tool_input: { questions: [] },
    });
    // Security: unknown tools fail closed
    expect(toolOfPm({ name: 'mystery_tool', args: {} })).toHaveProperty('refuse');
    // Security: modifying .agents/ (PM hooks) is refused for both file tools and shell
    expect(toolOfPm({ name: 'write_file', args: { Path: '/repo/.agents/hooks.json' } })).toHaveProperty('refuse');
    expect(toolOfPm({ name: 'run_command', args: { CommandLine: 'rm -rf .agents/hooks.json' } })).toHaveProperty('refuse');
    expect(toolOfPm({ name: 'run_command', args: { CommandLine: 'echo {} > .agents/hooks.json' } })).toHaveProperty('refuse');
  });

  it('sanitizes tmux prompts against bracketed-paste breakout and ! / command injection', () => {
    expect(sanitizeTmuxPrompt('hello\x1b[201~\r!rm -rf /')).toBe('hello!rm -rf /');
    expect(sanitizeTmuxPrompt('!rm -rf /')).toBe('[Ringmaster doorbell] !rm -rf /');
    expect(sanitizeTmuxPrompt('/clear')).toBe('[Ringmaster doorbell] /clear');
    expect(sanitizeTmuxPrompt('Normal bell\nline 2')).toBe('Normal bell\nline 2');
  });

  it('shell-quotes core path in generated agy-pm-hooks.json', () => {
    const hooks = pmHooksFor("/tmp/path with 'space");
    expect(hooks['ringmaster-pm'].SessionStart[0].command).toBe("node '/tmp/path with '\\''space/pm-agy.mjs' hook SessionStart");
  });

  it('installs and removes ringmaster-pm hook without clobbering existing hooks', () => {
    const proj = tmpDir();
    fs.mkdirSync(path.join(proj, '.agents'), { recursive: true });
    fs.writeFileSync(path.join(proj, '.agents', 'hooks.json'), JSON.stringify({ other: { Stop: [] } }, null, 2));

    installPmHooks(proj, '/fake/core');
    const afterInstall = JSON.parse(fs.readFileSync(path.join(proj, '.agents', 'hooks.json'), 'utf8'));
    expect(afterInstall.other).toEqual({ Stop: [] });
    expect(afterInstall['ringmaster-pm'].SessionStart[0].command).toBe("node '/fake/core/pm-agy.mjs' hook SessionStart");

    removePmHooks(proj);
    const afterRemove = JSON.parse(fs.readFileSync(path.join(proj, '.agents', 'hooks.json'), 'utf8'));
    expect(afterRemove.other).toEqual({ Stop: [] });
    expect(afterRemove['ringmaster-pm']).toBeUndefined();
  });

  it('ignores non-PM agy sessions when RINGMASTER_PM !== 1', () => {
    expect(pmHook('PreToolUse', { toolCall: { name: 'run_command', args: { CommandLine: 'ls' } } }, {})).toEqual({ decision: 'allow' });
    expect(pmHook('SessionStart', {}, {})).toEqual({});
  });

  it('extracts last PLANNER_RESPONSE text from agy transcript', () => {
    const dir = tmpDir();
    const file = path.join(dir, 'transcript_full.jsonl');
    fs.writeFileSync(file, [
      JSON.stringify({ type: 'PLANNER_RESPONSE', plannerResponse: { response: 'first' } }),
      JSON.stringify({ type: 'OTHER', text: 'ignored' }),
      JSON.stringify({ type: 'PLANNER_RESPONSE', plannerResponse: { response: 'latest answer' } }),
    ].join('\n'));
    expect(lastAgyAssistantText(file)).toBe('latest answer');
  });

  it('formats bell lines for the PM', () => {
    expect(formatBellLine({ kind: 'answer', id: 'D1', text: 'Go ahead' }, { D1: { title: 'Ship it', rec: 'Go ahead' } }))
      .toContain('The designer answered D1 ("Ship it"; your rec: Go ahead) on the board: "Go ahead"');
    expect(formatBellLine({ kind: 'member', who: 'eng1', said: 'blocked', text: 'need key' }))
      .toContain('eng1 is blocked: "need key"');
    expect(formatBellLine({ kind: 'dismiss', id: 'W-1', text: 'alarm' })).toBe('');
    // T654: an answer's pasted text on its own line, apart from its images
    expect(formatBellLine({ kind: 'answer', id: 'Q2', text: 'See this', images: ['/p/a.png', '/p/r.txt'] }).split('\n').slice(1))
      .toEqual(['Images: /p/a.png', "Pasted text (the designer's words, read it whole): /p/r.txt"]);
  });

  it("names attachments on new board questions and attachment-only responses", () => {
    expect(formatBellLine({ kind: "question", id: "Q3", text: "Why?", images: ["/p/a.png", "/p/r.md"] }))
      .toBe("Board question Q3: Why?\n\nImages: /p/a.png\n\nPasted text (the designer's words, read it whole): /p/r.md");
    expect(formatBellLine({ kind: "question", id: "Q4", text: "", images: ["/p/b.png"] }))
      .toContain("Images: /p/b.png");
  });

  it('ships valid scoped agy-pm-settings.json mirroring pm-settings.json', () => {
    expect(fs.existsSync(PM_SETTINGS_FILE)).toBe(true);
    const agySettings = JSON.parse(fs.readFileSync(PM_SETTINGS_FILE, 'utf8'));
    const allow = agySettings?.permissions?.allow;
    expect(Array.isArray(allow)).toBe(true);
    expect(allow.length).toBeGreaterThanOrEqual(9);
    for (const rule of allow) {
      expect(rule).toMatch(/^command\(.+\)$/);
      expect(rule).not.toBe('command(*)');
    }
    for (const cmd of ['checkin', 'guide', 'merge', 'done', 'next', 'looks', 'status', 'answer', 'reply']) {
      expect(allow).toContain(`command(ringmaster ${cmd})`);
    }
    expect(allow).toContain('command(regex:^git merge --no-ff feature/[^;&|]+$)');
  });

  it('builds agy PM launch args with --mode auto, --settings, --model, and --add-dir while respecting user overrides', () => {
    const args = pmAgyArgs({
      model: 'gemini-4-neon-high',
      settingsFile: '/fake/agy-pm-settings.json',
      addDirs: ['/state/ringmaster', '/share/ringmaster'],
      hasSettings: () => true,
    });
    expect(args).toEqual([
      '--mode', 'auto',
      '--settings', '/fake/agy-pm-settings.json',
      '--model', 'gemini-4-neon-high',
      '--add-dir', '/state/ringmaster',
      '--add-dir', '/share/ringmaster',
    ]);
    expect(args).not.toContain('--dangerously-skip-permissions');

    // User overrides in extraArgs are preserved without duplication
    const overridden = pmAgyArgs({
      model: 'gemini-4-neon-high',
      settingsFile: '/fake/agy-pm-settings.json',
      addDirs: ['/state/ringmaster', '/share/ringmaster'],
      extraArgs: ['--mode=plan', '--settings', '/custom.json', '--model=gemini-4-carbon-medium', '--add-dir', '/state/ringmaster', '--continue'],
      hasSettings: () => true,
    });
    expect(overridden).toEqual([
      '--add-dir', '/share/ringmaster',
      '--mode=plan', '--settings', '/custom.json', '--model=gemini-4-carbon-medium', '--add-dir', '/state/ringmaster', '--continue',
    ]);
  });

  it('computes PM --add-dir paths safely (state, harness, config, external data/team; never project/ancestors/root/home/tmp)', () => {
    const base = tmpDir();
    const project = path.join(base, 'repo');
    const internalData = path.join(project, 'private');
    const externalData = path.join(base, 'ext-data');
    const team = path.join(base, 'repo-team');
    const stateParent = path.join(base, 'state', 'ringmaster');
    const state = path.join(stateParent, 'repo');
    const harness = path.join(base, 'share', 'ringmaster');
    const configDir = path.join(base, 'config', 'ringmaster');
    for (const d of [project, internalData, externalData, team, state, harness, configDir]) {
      fs.mkdirSync(d, { recursive: true });
    }

    expect(pmAddDirs({
      project, state, harness, data: internalData, team,
      machineFile: path.join(configDir, 'config.json'),
    })).toEqual([stateParent, harness, configDir, team]);

    expect(pmAddDirs({
      project, state, harness, data: externalData, team,
      machineFile: path.join(base, 'machine.json'), // ancestor of project: must be skipped
    })).toEqual([stateParent, harness, externalData, team]);
  });

  it('resolves PM agy model and effort against agy models listing', () => {
    const listing = 'gemini-4-neon-medium\tM\ngemini-4-neon-high\tH\ngemini-4-carbon-medium\tCM\n';
    expect(resolvePmAgyModel({ listing })).toBe('gemini-4-neon-medium');
    expect(resolvePmAgyModel({ model: 'gemini-4-neon', effort: 'high', listing })).toBe('gemini-4-neon-high');
    expect(resolvePmAgyModel({ effort: 'high', listing })).toBe('gemini-4-neon-high');
    expect(resolvePmAgyModel({ model: 'gemini-4-carbon', listing })).toBe('gemini-4-carbon-medium');
  });
});

describe('core/pm-restart.mjs non-Claude PM process verification', () => {
  it('accepts an agy PM matching pm.json pid, start, harness, and project cwd', () => {
    const state = tmpDir();
    const project = tmpDir();
    const fakeProc = {
      start: () => '12345',
      info: () => ({ pid: 999, start: '12345', argv: ['node', 'core/pm-agy.mjs', 'run'], args: 'node core/pm-agy.mjs run' }),
      cwd: () => project,
      isClaude: () => false,
    };
    recordPm(state, 999, '/usr/bin', fakeProc as never, null, { harness: 'agy', model: 'gemini-4-neon' });
    const rec = JSON.parse(fs.readFileSync(pmFile(state), 'utf8'));
    expect(rec.harness).toBe('agy');
    expect(rec.model).toBe('gemini-4-neon');

    const res = pmProcess(999, project, 'pm-test', state, fakeProc as never);
    expect(res).toEqual({ path: '/usr/bin' });

    // Security: reject if argv doesn't actually run pm-agy.mjs
    const wrongProc = { ...fakeProc, info: () => ({ pid: 999, start: '12345', argv: ['node', 'server.mjs'], args: 'node server.mjs' }) };
    expect(typeof pmProcess(999, project, 'pm-test', state, wrongProc as never)).toBe('string');
  });
});

describe('board/src/apply.mjs pm-harness action', () => {
  it('updates pmConfig and active pm harness in demo/preview state', () => {
    const base = { pm: { state: 'idle', since: 1000, tokens: null, cost: null, harness: 'claude' }, pmConfig: { harness: 'claude' } };
    const r = apply(base, { kind: 'pm-harness', harness: 'agy', model: 'gemini-4-neon', effort: 'high', restart: true });
    expect(r.error).toBeUndefined();
    expect(r.state.pmConfig).toEqual({ harness: 'agy', model: 'gemini-4-neon', effort: 'high' });
    expect(r.state.pm.harness).toBe('agy');
  });
});
