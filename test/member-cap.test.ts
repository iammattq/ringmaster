// T86: the members' context cap (core/member-cap.mjs and team-settings.json's autoCompactWindow) and the commit hook
// (core/commit-hook.mjs, installed by `ringmaster team` as a git config hook), run as Claude Code and git run them
// against a scratch project, its git repo and a member worktree.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "..");
const CORE = ROOT + "/core";
let dir: string, repo: string, state: string, team: string, tree: string;

function env(extra: Record<string, string> = {}) {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && !k.startsWith("GIT_") && k !== "REPORT_NAME") e[k] = v;
  return { ...e, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: state, RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_TMP: dir + "/tmp", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t", ...extra };
}
const data = (rel: string) => path.join(repo, ".ringmaster", rel);
function write(file: string, value: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value, null, 2));
}
const read = (file: string) => JSON.parse(fs.readFileSync(file, "utf8"));
const gitIn = (cwd: string, ...a: string[]) => execFileSync("git", ["-C", cwd, ...a], { stdio: "pipe", encoding: "utf8", env: env() }).trim();
function commit(cwd: string, file: string, body: string, msg: string) {
  write(path.join(cwd, file), body);
  gitIn(cwd, "add", file);
  gitIn(cwd, "commit", "-qm", msg);
}
const inbox = (name = "eng2") => { try { return fs.readFileSync(data(`inbox/${name}.jsonl`), "utf8").trim().split("\n").filter(Boolean).map(l => JSON.parse(l)); } catch { return []; } };
const board = () => read(data("team-status.json"));

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-t86-"));
  repo = dir + "/proj";
  state = dir + "/state";
  team = dir + "/proj-team";
  fs.mkdirSync(repo, { recursive: true });
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  write(path.join(repo, ".gitignore"), ".ringmaster/\n");
  commit(repo, "app.txt", "one\n", "start");
  write(data("config.json"), { name: "proj", dataDir: ".ringmaster" });
  write(data("team-status.json"), { updated: "2026-11-23T10:00:00.000Z", people: [{ who: "PM", now: "T1 review" }, { who: "eng2 (eng)", now: "T86 started", next: ["T9"] }], done: [] });
  write(data("tasks/T86-member-cap.md"), "# T86: Members compact at 200k\n\nTarget:\n");
  tree = path.join(team, "eng2");
  gitIn(repo, "worktree", "add", "-q", "-b", "feature/t86-cap", tree, "main");
  // the registry, as `ringmaster team` leaves it
  write(state + "/sessions.json", { members: [], last: { eng2: { session: "s1", branch: "feature/t86-cap", task: "tasks/T86-member-cap.md", at: 1 } } });
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("the members' context cap", () => {
  const transcript = () => dir + "/s1.jsonl";
  /** The member's transcript, its last reply at `tokens` of context. */
  const at = (tokens: number) => fs.appendFileSync(transcript(), JSON.stringify({ type: "assistant", message: { role: "assistant", usage: { input_tokens: 10, cache_read_input_tokens: tokens - 10, cache_creation_input_tokens: 0 } } }) + "\n");
  const hook = (input: Record<string, unknown>, extra: Record<string, string> = {}) => {
    const r = spawnSync("node", [CORE + "/member-cap.mjs"], { env: env(extra), encoding: "utf8", cwd: tree, input: JSON.stringify({ cwd: tree, session_id: "s1", transcript_path: transcript(), ...input }) });
    return r.stdout;
  };
  const post = (extra: Record<string, unknown> = {}) => { const o = hook({ hook_event_name: "PostToolUse", ...extra }); return o ? JSON.parse(o).hookSpecificOutput.additionalContext as string : null; };
  const handoff = () => `${dir}/tmp/ringmaster/proj/eng2/context-handoff.md`;

  it("Claude Code compacts members at 200k: the window is the cap plus the 33k it keeps back, and the ask comes first", () => {
    // reads: core/settings
    const s = read(CORE + "/settings/team-settings.json");
    const l = read(CORE + "/settings/context-limits.json").members;
    expect(s.autoCompactWindow - 33_000).toBe(l.compactAt);
    expect(l.compactAt).toBe(200_000);
    expect(l.askAt).toBeLessThan(l.compactAt);
    const cmds = (ev: string) => (s.hooks[ev] ?? []).flatMap((h: { hooks: { command: string }[] }) => h.hooks.map(x => x.command)).join(" ");
    for (const ev of ["PostToolUse", "PreCompact", "SessionStart"]) expect(cmds(ev)).toContain("core/member-cap.mjs");
    expect(s.hooks.SessionStart[0].matcher).toBe("compact");
    // the PM's settings carry no window: its compaction is the doorbell's (T50)
    expect(read(CORE + "/settings/pm-settings.json").autoCompactWindow).toBeUndefined();
  });

  it("under the ask line nothing happens", () => {
    at(120_000);
    expect(post()).toBeNull();
    at(184_000);
    expect(post()).toBeNull();
    expect(fs.existsSync(state + "/member-cap/eng2.json")).toBe(false);
  });

  it("over it, asks for the handoff once, then compaction shows it and arms the ask again (no loop)", () => {
    at(190_000);
    const ask = post()!;
    expect(ask).toContain("Your context is at 190k; the harness compacts your session at 200k");
    expect(ask).toContain(handoff());
    expect(ask).toContain(`T86 (${data("tasks/T86-member-cap.md")})`);
    at(196_000);
    expect(post()).toBeNull(); // asked already
    expect(post()).toBeNull();
    // the compaction's instructions keep the task, the commits and the handoff's path
    const pre = hook({ hook_event_name: "PreCompact", trigger: "auto" });
    expect(pre).toContain("You are eng2, a team member on feature/t86-cap");
    expect(pre).toContain("T86");
    expect(pre).toContain(handoff());
    // T446: it stamps the compaction's start on the latch (the watchdog's "compacting"), keeping the ask's state
    const latch = read(state + "/member-cap/eng2.json");
    expect(latch).toMatchObject({ session: "s1", asked: true });
    expect(Date.now() - latch.compacting).toBeLessThan(60_000);
    // the member wrote its handoff; the compacted session is shown it
    write(handoff(), "T86 step 2: the cap; next the hook");
    const after = JSON.parse(hook({ hook_event_name: "SessionStart", source: "compact" })).hookSpecificOutput.additionalContext;
    expect(after).toContain("compacted at the members' 200k cap");
    expect(after).toContain("T86 step 2: the cap; next the hook");
    expect(read(state + "/member-cap/eng2.json").compacting).toBeUndefined(); // over
    // back under the line: nothing; a second crossing asks again, once
    at(40_000);
    expect(post()).toBeNull();
    at(188_000);
    expect(post()).toContain("Your context is at 188k");
    expect(post()).toBeNull();
  });

  it("a compaction in a new session leaves the last session's latch behind: its handoff isn't pasted in (T446)", () => {
    // the job before this one asked for a handoff and wrote it; this session (s2) compacts with no ask of its own
    write(state + "/member-cap/eng2.json", { session: "s0", asked: true, at: Date.now() - 60_000 });
    write(handoff(), "the last job's handoff");
    hook({ hook_event_name: "PreCompact", trigger: "manual", session_id: "s2" });
    const latch = read(state + "/member-cap/eng2.json");
    expect(latch.session).toBe("s2");
    expect(latch.asked).toBeUndefined();
    expect(Date.now() - latch.compacting).toBeLessThan(60_000);
    const after = JSON.parse(hook({ hook_event_name: "SessionStart", source: "compact", session_id: "s2" })).hookSpecificOutput.additionalContext;
    expect(after).not.toContain("the last job's handoff");
    expect(after).toContain("check git status");
  });

  it("a handoff from before the ask isn't shown as this one's", () => {
    write(handoff(), "an old handoff");
    fs.utimesSync(handoff(), new Date(Date.now() - 3600_000), new Date(Date.now() - 3600_000));
    at(190_000);
    post();
    const after = JSON.parse(hook({ hook_event_name: "SessionStart", source: "compact" })).hookSpecificOutput.additionalContext;
    expect(after).not.toContain("an old handoff");
    expect(after).toContain("check git status");
  });

  it("never for the PM, a sub-agent's call, the main checkout, or a session start that isn't a compaction", () => {
    at(250_000);
    expect(post({ agent_id: "a1", agent_type: "Explore" })).toBeNull();
    expect(hook({ hook_event_name: "PostToolUse" }, { RINGMASTER_PM: "1" })).toBe("");
    expect(spawnSync("node", [CORE + "/member-cap.mjs"], { env: env(), encoding: "utf8", cwd: repo, input: JSON.stringify({ cwd: repo, session_id: "s1", transcript_path: transcript(), hook_event_name: "PostToolUse" }) }).stdout).toBe("");
    expect(hook({ hook_event_name: "SessionStart", source: "startup" })).toBe("");
    expect(post()).toContain("250k"); // the member's own call still asks
  });
});

describe("the commit hook", () => {
  /** `ringmaster team`'s install, the harness copy pointing at this checkout. */
  const install = () => {
    fs.mkdirSync(dir + "/h", { recursive: true });
    fs.symlinkSync(ROOT, dir + "/h/current");
    execFileSync("node", [CORE + "/commit-hook.mjs", "install", repo], { env: env() });
  };
  // git runs hooks from config from 2.54 (the laptop has 2.56; the PC's 2.34 skips these two)
  const [maj, min] = /(\d+)\.(\d+)/.exec(execFileSync("git", ["--version"], { encoding: "utf8" }))!.slice(1).map(Number);
  const configHooks = maj > 2 || (maj === 2 && min >= 54);

  it("installs once into the repo's config, idempotently", () => {
    install();
    execFileSync("node", [CORE + "/commit-hook.mjs", "install", repo], { env: env() });
    expect(gitIn(repo, "config", "--get-all", "hook.ringmaster-commit.event")).toBe("post-commit");
    expect(gitIn(repo, "config", "--get-all", "hook.ringmaster-commit.command")).toBe('node "${RINGMASTER_HARNESS:-$HOME/.local/share/ringmaster}/current/core/commit-hook.mjs"');
  });

  it.runIf(configHooks)("a member's commit writes one progress line and its now; the main checkout's writes nothing", () => {
    install();
    commit(tree, "a.txt", "a", "T86 step 2: the cap and its handoff");
    const lines = inbox();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ kind: "progress", text: "T86 step 2: the cap and its handoff", commit: gitIn(tree, "rev-parse", "--short", "HEAD") });
    const eng2 = board().people.find((p: { who: string }) => p.who.startsWith("eng2"));
    expect(eng2.now).toBe("T86: Members compact at 200k — step 2: the cap and its handoff");
    expect(eng2.next).toEqual(["T9"]);
    expect(board().updated).toBe("2026-11-23T10:00:00.000Z"); // the PM's look, not the member's commit
    const since = eng2.since;
    commit(tree, "b.txt", "b", "T86 step 3: the commit hook");
    expect(inbox()).toHaveLength(2);
    const again = board().people.find((p: { who: string }) => p.who.startsWith("eng2"));
    expect(again.now).toBe("T86: Members compact at 200k — step 3: the commit hook");
    expect(again.since).toBe(since); // the same task: since stays
    commit(repo, "main.txt", "m", "the PM's own commit");
    expect(inbox()).toHaveLength(2);
    expect(board().people[0].now).toBe("T1 review");
  });

  it.runIf(configHooks)("a rebase's replayed commits and a merge commit write nothing", () => {
    install();
    commit(tree, "a.txt", "a", "T86 one");
    commit(tree, "b.txt", "b", "T86 two");
    commit(tree, "c.txt", "c", "T86 three");
    commit(repo, "app.txt", "ONE\n", "main moved");
    expect(inbox()).toHaveLength(3);
    gitIn(tree, "rebase", "-q", "main");
    expect(inbox()).toHaveLength(3);
    // a conflicting rebase, resolved and continued
    commit(tree, "app.txt", "mine\n", "T86 four");
    commit(repo, "app.txt", "theirs\n", "main moved again");
    expect(inbox()).toHaveLength(4);
    expect(spawnSync("git", ["-C", tree, "rebase", "-q", "main"], { env: env() }).status).not.toBe(0);
    write(path.join(tree, "app.txt"), "both\n");
    gitIn(tree, "add", "app.txt");
    execFileSync("git", ["-C", tree, "-c", "core.editor=true", "rebase", "--continue"], { env: { ...env(), GIT_EDITOR: "true" }, stdio: "pipe" });
    expect(inbox()).toHaveLength(4);
    // a merge of main into the branch
    commit(repo, "z.txt", "z", "main once more");
    gitIn(tree, "merge", "-q", "--no-ff", "-m", "Merge main", "main");
    expect(inbox()).toHaveLength(4);
  });

  it("without a brief for its branch, the line is written and the board left alone", () => {
    write(state + "/sessions.json", { members: [], last: { eng2: { session: "s1", branch: "feature/other", task: "tasks/T86-member-cap.md", at: 1 } } });
    const r = execFileSync("node", ["--input-type=module", "-e", `import { onCommit } from ${JSON.stringify(CORE + "/commit-hook.mjs")}; console.log(JSON.stringify(onCommit(${JSON.stringify(tree)})));`], { env: env(), encoding: "utf8", cwd: tree }).trim();
    expect(JSON.parse(r)).toEqual({ line: "start" });
    expect(inbox()).toHaveLength(1);
    expect(board().people[1].now).toBe("T86 started");
  });

  /** onCommit in the member's worktree, as the hook runs it. */
  const onCommit = () => JSON.parse(execFileSync("node", ["--input-type=module", "-e", `import { onCommit } from ${JSON.stringify(CORE + "/commit-hook.mjs")}; console.log(JSON.stringify(onCommit(${JSON.stringify(tree)})));`], { env: env(), encoding: "utf8", cwd: tree }).trim());

  it("the member's own card only: eng1's commit never sets eng10's now, and a card with no now stays clear", () => {
    const t1 = path.join(team, "eng1");
    gitIn(repo, "worktree", "add", "-q", "-b", "feature/t87", t1, "main");
    write(data("tasks/T87-x.md"), "# T87: Other\n");
    write(state + "/sessions.json", { members: [], last: { eng1: { session: "s", branch: "feature/t87", task: "tasks/T87-x.md", at: 1 } } });
    write(data("team-status.json"), { updated: "u", people: [{ who: "eng10", now: "T90: ten's work" }], done: [] });
    const run1 = () => JSON.parse(execFileSync("node", ["--input-type=module", "-e", `import { onCommit } from ${JSON.stringify(CORE + "/commit-hook.mjs")}; console.log(JSON.stringify(onCommit(${JSON.stringify(t1)})));`], { env: env(), encoding: "utf8", cwd: t1 }).trim());
    expect(run1()).toEqual({ line: "start" });
    expect(board().people[0].now).toBe("T90: ten's work");
    // eng1's card, merged (no now): the line, no now
    write(data("team-status.json"), { updated: "u", people: [{ who: "eng1 (eng)" }, { who: "eng10", now: "T90: ten's work" }], done: [] });
    expect(run1()).toEqual({ line: "start" });
    expect(board().people[0].now).toBeUndefined();
    expect(inbox("eng1")).toHaveLength(2);
    expect(inbox("eng10")).toHaveLength(0);
  });

  it("a detached HEAD has no brief, so no now", () => {
    gitIn(tree, "checkout", "-q", "--detach");
    expect(onCommit()).toEqual({ line: "start" });
    expect(board().people[1].now).toBe("T86 started");
  });

  it.runIf(configHooks)("a cherry-pick of several commits writes nothing; one picked alone is a commit", () => {
    install();
    gitIn(repo, "checkout", "-q", "-b", "side");
    commit(repo, "s1.txt", "1", "side one");
    commit(repo, "s2.txt", "2", "side two");
    commit(repo, "s3.txt", "3", "side three");
    gitIn(repo, "checkout", "-q", "main");
    gitIn(tree, "cherry-pick", "side~2", "side~1");
    expect(inbox()).toHaveLength(0);
    gitIn(tree, "cherry-pick", "side");
    expect(inbox().map(l => l.text)).toEqual(["side three"]);
  });
});

describe("sessions remember", () => {
  const remember = (branch: string, task: string) => execFileSync("node", [CORE + "/sessions.mjs", "remember", "eng2", "s2", branch, task], { env: env(), encoding: "utf8" });
  it("'-' keeps the brief on the same branch and drops it on another", () => {
    remember("feature/t86-cap", "-");
    expect(read(state + "/sessions.json").last.eng2.task).toBe("tasks/T86-member-cap.md");
    remember("feature/other", "-");
    expect(read(state + "/sessions.json").last.eng2.task).toBe("-");
  });
});
