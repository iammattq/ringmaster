// T207: a merge clears the `now` of the member whose branch it merged, even when that member's board row has no `tree`
// (eng2's row on 2026-11-25 was older than T165, which writes `tree` only into the rows it adds). The member lookup falls
// back to the team folder (<team>/<name>, where `ringmaster team` makes every worktree), and setting a pool member's now
// or park fills in the missing `tree`. Run as the CLI runs them, against a scratch project and its git repo.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const CORE = path.resolve(__dirname, "..", "core");
let dir: string, repo: string, state: string, team: string;

function env(extra: Record<string, string> = {}) {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && !k.startsWith("HEAVY_") && !k.startsWith("CLAUDE")) e[k] = v;
  return { ...e, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: state, RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_TMP: dir + "/tmp", RINGMASTER_MERGE_NO_SYNC: "1", RINGMASTER_SUITE_ON: "laptop", RINGMASTER_CLAUDE_SESSIONS: dir + "/sessions", SESSIONS_PROBE: dir + "/probe.json", SESSIONS_SYSTEMCTL: "false", HEAVY_LOCK_DIR: dir + "/locks", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t", ...extra };
}
const data = (rel: string) => path.join(repo, ".ringmaster", rel);
function write(file: string, value: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value, null, 2));
}
const read = (file: string) => JSON.parse(fs.readFileSync(file, "utf8"));
function run(script: string, args: string[] = [], extra: Record<string, string> = {}) {
  const r = spawnSync("node", [`${CORE}/${script}.mjs`, ...args], { env: env(extra), encoding: "utf8", cwd: repo });
  return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim() };
}
const gitIn = (cwd: string, ...a: string[]) => execFileSync("git", ["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { stdio: "pipe", encoding: "utf8" }).trim();
const git = (...a: string[]) => gitIn(repo, ...a);
function commit(cwd: string, file: string, body: string, msg: string) {
  write(path.join(cwd, file), body);
  gitIn(cwd, "add", file);
  gitIn(cwd, "commit", "-qm", msg);
}
/** A pool member's worktree in the team folder on `branch` with one commit; its board row has a now and no `tree`. */
function treeless(name: string, branch: string, file: string, msg: string) {
  const tree = path.join(team, name);
  git("worktree", "add", "-q", "-b", branch, tree, "main");
  const b = read(data("team-status.json"));
  b.people.push({ who: name, now: `${msg}`, since: "2026-11-25T03:00:00Z" });
  write(data("team-status.json"), b);
  commit(tree, file, "x\n", msg);
  return tree;
}
const head = (cwd: string) => gitIn(cwd, "rev-parse", "--short=10", "HEAD");
const row = (name: string) => read(data("team-status.json")).people.find((p: { who: string }) => p.who === name);

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-t207-"));
  repo = dir + "/proj";
  state = dir + "/state";
  team = dir + "/proj-team";
  fs.mkdirSync(repo, { recursive: true });
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  write(path.join(repo, ".gitignore"), ".ringmaster/\n");
  commit(repo, "app.txt", "one\n", "start");
  write(data("config.json"), { name: "proj", dataDir: ".ringmaster", suite: "true" });
  write(data("decisions.json"), { decide: [], look: [], run: [] });
  write(data("decisions-answers.json"), {});
  write(data("team-status.json"), { updated: new Date().toISOString(), people: [{ who: "PM" }], done: [] });
  write(dir + "/machine.json", {});
});
// An S merge starts the whole suite on main in a detached process (core/suite.mjs), which writes into dir (state, locks,
// tmp) until it records its result: wait for that run to end before the folder goes. If it outlasts the wait, kill it
// (matched by its run id on its command line) and fail, so it never lives on writing into a removed dir (T353).
afterEach(async () => {
  const f = state + "/main-suite.json";
  let r: { state?: string; id?: string; pending?: { id?: string } } | null = null, ended = false;
  for (let i = 0; i < 300 && !ended; i++) {
    try { r = JSON.parse(fs.readFileSync(f, "utf8")); } catch { r = null; }
    ended = r ? r.state !== "running" && !r.pending : !fs.existsSync(f); // no record: none started; a bad read: look again
    if (!ended) await new Promise(res => setTimeout(res, 100));
  }
  // the suite process leads its own group (detached), and its heavy.mjs and the suite's sh are in it: kill the group
  if (!ended && r) for (const id of [r.id, r.pending?.id]) if (id) {
    for (const pid of spawnSync("pgrep", ["-f", `suite.mjs _run ${id}`], { encoding: "utf8" }).stdout.split("\n").filter(Boolean))
      try { process.kill(-Number(pid), "SIGKILL"); } catch { /* already gone */ }
  }
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  if (!ended) throw new Error("the after-merge suite was still running after 30 s: killed its group");
}, 45_000); // the wait is up to 30 s; vitest's default hook timeout is 5 s

describe("a merge finds a member whose row has no tree", () => {
  it("a look's Good (the doorbell's routine) clears the member's now", () => {
    const t = treeless("eng2", "feature/t205-icon", "icon.txt", "T205: the icon");
    write(data("decisions.json"), { decide: [], look: [{ id: "L-T205", title: "The icon (T205)", what: "open it", kind: "feature", branch: "feature/t205-icon", verifiedAt: head(t) }], run: [] });
    write(data("decisions-answers.json"), { "L-T205": "Good" });
    const r = run("merge", ["feature/t205-icon", "L-T205"]);
    expect(r.code, r.err).toBe(0);
    const out = r.out.split("\n");
    expect(out).toContain("done: The icon (T205, L-T205, eng2)");
    expect(out).toContain("now: eng2's now cleared");
    expect(out.find(l => l.startsWith("close:"))).not.toBe("close: no member to close");
    expect(row("eng2").now).toBeUndefined();
  });

  it("a hand merge of an S branch clears the member's now", () => {
    write(data("taken.json"), [{ id: "T80", text: "card", at: "t", tier: "S" }]);
    const t = treeless("eng3", "fix/t80", "a.txt", "T80: columns snap");
    run("reviewed", ["fix/t80", head(t)], { RINGMASTER_PM: "1" });
    const r = run("merge", ["fix/t80", "--fix", "--area", "harness"]);
    expect(r.code, r.err).toBe(0);
    expect(r.out.split("\n")).toContain("now: eng3's now cleared");
    expect(read(data("team-status.json")).done).toEqual(["Fix: Columns snap (T80, eng3)"]);
    expect(row("eng3").now).toBeUndefined();
  });

  it("a row with no tree and no worktree in the team folder still finds no one", () => {
    const tree = path.join(dir, "elsewhere");
    git("worktree", "add", "-q", "-b", "feature/t9-x", tree, "main");
    commit(tree, "x.txt", "x\n", "T9: x");
    const b = read(data("team-status.json"));
    b.people.push({ who: "eng4", now: "T9: x" });
    write(data("team-status.json"), b);
    write(data("decisions.json"), { decide: [], look: [{ id: "L9", title: "X (T9)", what: "open it", kind: "feature", branch: "feature/t9-x", verifiedAt: head(tree) }], run: [] });
    write(data("decisions-answers.json"), { L9: "Good" });
    const r = run("merge", ["feature/t9-x", "L9"]);
    expect(r.code, r.err).toBe(0);
    expect(r.out.split("\n")).toContain("now: no member's worktree is on this branch (name one with --member)");
    expect(row("eng4").now).toBe("T9: x");
  });
});

describe("ringmaster status fills in a pool member's missing tree", () => {
  it("setting a now or a park on a row with no tree adds the team folder's worktree; clearing leaves the row as it is", () => {
    fs.mkdirSync(path.join(team, "eng2"), { recursive: true });
    write(data("team-status.json"), { updated: "t", people: [{ who: "PM" }, { who: "eng2" }, { who: "eng4" }, { who: "fable" }], done: [] });
    expect(run("status", [JSON.stringify({ eng2: "T207: the merge" })]).code).toBe(0);
    expect(row("eng2")).toMatchObject({ who: "eng2", tree: "../proj-team/eng2", now: "T207: the merge" });
    // eng4 has no worktree in the team folder yet: nothing invented
    expect(run("status", ["--park", "eng4", "held"]).code).toBe(0);
    expect(row("eng4").tree).toBeUndefined();
    fs.mkdirSync(path.join(team, "eng4"), { recursive: true });
    expect(run("status", ["--park", "eng4", "held"]).code).toBe(0);
    expect(row("eng4").tree).toBe("../proj-team/eng4");
    // a role name isn't a pool member: its row is left alone
    fs.mkdirSync(path.join(team, "fable"), { recursive: true });
    expect(run("status", [JSON.stringify({ fable: "T1: x" })]).code).toBe(0);
    expect(row("fable").tree).toBeUndefined();
  });

  it("prints usage with no arguments instead of crashing", () => {
    const r = run("status");
    expect(r.code).toBe(2);
    expect(r.err).toMatch(/^usage: ringmaster status/);
    expect(r.err).not.toContain("SyntaxError");
  });
});
