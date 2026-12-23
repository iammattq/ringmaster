// T881: a command run through Claude Code's Monitor tool gets the Bash rules (core/tool-guard.mjs), for the PM and for
// members: the same command is refused by the same rule with the same words, and a harmless one passes. What each rule
// refuses is its own test file's.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { CORE, PM, ROOT, config, data, dir, env, git, read, repo, write } from "./helpers/harness";

type Env = Record<string, string>;
const MEMBER: Env = { RINGMASTER_SLOT: "eng2" };
const other = () => dir + "/levain", brief = () => data("tasks/T900-x.md"), report = () => dir + "/s/feedback/R-1.json";

/** The guard's answer to a call: its output, and the rules it counted (the metrics log's refused events). */
function call(tool_name: string, tool_input: unknown, extra: Env) {
  fs.rmSync(data("metrics"), { recursive: true, force: true });
  const r = spawnSync("node", [CORE + "/tool-guard.mjs"], {
    input: JSON.stringify({ hook_event_name: "PreToolUse", tool_name, tool_input, cwd: repo }), encoding: "utf8",
    env: env({ RINGMASTER_STATE_ROOT: dir + "/s", RINGMASTER_PC: "pc", ...extra }),
  });
  expect(r.status, r.stderr).toBe(0);
  const rules = fs.existsSync(data("metrics"))
    ? fs.readdirSync(data("metrics")).flatMap(f => fs.readFileSync(data("metrics/" + f), "utf8").trim().split("\n")).map(l => JSON.parse(l)).filter(e => e.kind === "refused").map(e => e.rule) : [];
  return { out: r.stdout ? JSON.parse(r.stdout).hookSpecificOutput : null, rules };
}
/** A Monitor call as Claude Code sends it. */
const monitor = (command: string, extra: Env) => call("Monitor", { command, description: "watch it", timeout_ms: 300000 }, extra);

beforeEach(() => {
  config();
  write(report(), {}); write(brief(), "# T900\n");
  git("init", "-q", "-b", "main"); git("commit", "-q", "--allow-empty", "-m", "one");
  execFileSync("git", ["init", "-q", "-b", "main", other()]);
});

const BOTH: [string, Env][] = [["the PM", PM], ["a member", MEMBER]];
// [the rule, whom it holds for, the command]
const RULES: [string, string[], () => string][] = [
  ["feedback-read", ["the PM", "a member"], () => `cat ${report()}`],
  ["board-by-hand", ["the PM"], () => "echo '{}' > .ringmaster/team-status.json"],
  ["records-by-hand", ["the PM", "a member"], () => "echo '{}' >> .ringmaster/bell.jsonl"],
  ["push-other-main", ["the PM", "a member"], () => `git -C ${other()} push origin feature/x:main`],
  ["gate-chain", ["the PM"], () => `ringmaster ask "$(cat d.json)" && ls`],
  ["member-brief", ["a member"], () => `cat <<'EOF' >> ${brief()}\nBench: close-pc\nEOF`],
];

describe.each(BOTH)("a Monitor command from %s", (who, extra) => {
  it.each(RULES.filter(([, whom]) => whom.includes(who)))("is refused by %s, in the words Bash gets", (rule, _whom, command) => {
    const m = monitor(command(), extra);
    expect(m.out?.permissionDecision).toBe("deny");
    expect(m.rules).toEqual([rule]);
    expect(m).toEqual(call("Bash", { command: command() }, extra));
  });

  it.each(RULES.filter(([, whom]) => !whom.includes(who)))("passes %s, which isn't this session's rule for Bash either", (_rule, _whom, command) => {
    expect(monitor(command(), extra)).toEqual({ out: null, rules: [] });
    expect(call("Bash", { command: command() }, extra)).toEqual({ out: null, rules: [] });
  });

  it("passes when it is harmless, and so does a call with no command (a WebSocket)", () => {
    for (const c of ["true", "timeout 600 tail -f run.log | grep --line-buffered Error", "git log --oneline -3", "cat .ringmaster/team-status.json"]) expect(monitor(c, extra), c).toEqual({ out: null, rules: [] });
    for (const i of [{ ws: { url: "wss://example.com/x" }, description: "x", timeout_ms: 1000 }, { description: "x" }]) expect(call("Monitor", i, extra)).toEqual({ out: null, rules: [] });
  });
});

it("lets a member's Monitor wait without a deadline of its own, since Monitor has one; Bash's is still refused, and so is a wait that breaks another rule", () => {
  for (const c of ["until grep -q done run.log; do sleep 5; done", "while kill -0 1 2>/dev/null; do sleep 5; done", "tail -n +1 -f run.log | grep --line-buffered Error"]) {
    expect(monitor(c, MEMBER), c).toEqual({ out: null, rules: [] });
    expect(call("Bash", { command: c }, MEMBER).rules, c).toEqual(["unbounded-wait"]);
  }
  expect(monitor(`tail -f ${report()}`, MEMBER).rules).toEqual(["feedback-read"]);
  // a rule checked after the wait's
  expect(monitor("until pnpm exec vitest run; do sleep 5; done", MEMBER).rules).toEqual(["suite-on-laptop"]);
});

it("refuses a member's persistent Monitor an unbounded wait, in the words Bash gets: it runs until the session ends, whatever its timeout_ms", () => {
  const persistent = (command: string, on: unknown = true) => call("Monitor", { command, description: "watch it", timeout_ms: 300000, persistent: on }, MEMBER);
  for (const c of ["until grep -q done run.log; do sleep 5; done", "tail -f run.log | grep --line-buffered Error"]) {
    expect(persistent(c).rules, c).toEqual(["unbounded-wait"]);
    expect(persistent(c), c).toEqual(call("Bash", { command: c }, MEMBER));
    for (const on of ["true", 1]) expect(persistent(c, on).rules, `${c} ${JSON.stringify(on)}`).toEqual(["unbounded-wait"]);
    expect(persistent(c, false), c).toEqual({ out: null, rules: [] });
  }
  expect(persistent("timeout 600 tail -f run.log")).toEqual({ out: null, rules: [] });
});

it("refuses the PM's Monitor a piped gate as it does Bash, rewriting nothing", () => {
  const m = monitor(`ringmaster ask "$(cat d.json)" | tail -2`, PM);
  expect(m.rules).toEqual(["gate-chain"]);
  expect(m.out?.updatedInput).toBeUndefined();
  expect(m.out?.permissionDecisionReason).toMatch(/\n\nringmaster ask "\$\(cat d\.json\)"$/);
});

it("still refuses the asker a Monitor call, by its own name", () => {
  const m = monitor("ls", { RINGMASTER_ASKER: "1" });
  expect(m.rules).toEqual(["asker-tools"]);
  expect(m.out.permissionDecisionReason).toContain("Monitor");
});

it.each(["pm", "team"])("reaches the guard: Monitor is in the %s settings' matcher", (who) => {
  const m = read(`${ROOT}/core/settings/${who}-settings.json`).hooks.PreToolUse.find((h: any) => JSON.stringify(h).includes("tool-guard.mjs")).matcher.split("|");
  expect(m).toContain("Monitor");
  expect(m).toContain("Bash");
});
