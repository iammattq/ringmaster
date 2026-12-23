// T125 (D-T122fix remedy 1, D-T130): stacked holds. A hold "after X" can lift when X is done, not merged: the check-in
// rings the PM once per state, `team --base` starts the held card on X's branch, the base's merge tells the stacked
// member to rebase, and a stacked branch can't merge before its base. Run as the CLI runs them, against a scratch
// project and its git repo.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { removeScratch } from "./helpers/scratch-leftovers";

const CORE = path.resolve(__dirname, "..", "core");
let dir: string, repo: string, state: string, team: string;

function env(extra: Record<string, string> = {}) {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && !k.startsWith("HEAVY_") && !k.startsWith("CLAUDE")) e[k] = v;
  const safe = { RINGMASTER_TMP: dir + "/tmp", RINGMASTER_TMP_USAGE: "0,100", RINGMASTER_CLAUDE_SESSIONS: dir + "/sessions", RINGMASTER_CLAUDE_PROJECTS: dir + "/cp", SESSIONS_PROBE: dir + "/probe.json", SESSIONS_SYSTEMCTL: "false", HEAVY_LOCK_DIR: dir + "/locks" };
  return { ...e, ...safe, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: state, RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_MERGE_NO_SYNC: "1", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t", ...extra };
}
const PM = { RINGMASTER_PM: "1" };
const data = (rel: string) => path.join(repo, ".ringmaster", rel);
function write(file: string, value: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value, null, 2));
}
const read = (file: string) => JSON.parse(fs.readFileSync(file, "utf8"));
function run(script: string, args: string[] = [], extra: Record<string, string> = PM) {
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
/** A member on the board; with `branch`, in a worktree on it made from `from`. */
function member(name: string, branch?: string, from = "main") {
  const tree = path.join(team, name);
  if (branch) git("worktree", "add", "-q", "-b", branch, tree, from);
  const b = read(data("team-status.json"));
  b.people.push({ who: name, ...(branch ? { tree } : {}), now: `${name}'s task` });
  write(data("team-status.json"), b);
  return tree;
}
/** A line in a member's inbox, as report.sh (or a notice) writes it. */
const inbox = (name: string, line: Record<string, unknown>) => {
  fs.mkdirSync(data("inbox"), { recursive: true });
  fs.appendFileSync(data(`inbox/${name}.jsonl`), JSON.stringify({ at: new Date().toISOString(), ...line }) + "\n");
};
const inboxLines = (name: string) => fs.readFileSync(data(`inbox/${name}.jsonl`), "utf8").trim().split("\n").map(l => JSON.parse(l));
const ring = () => run("checkin", ["--ring"]).out;
/** The check-in's lines that wake the PM: done, rebased, can start (quiet lines held over ride along with them). */
const loud = (out: string) => out.split("\n").filter(l => !l.startsWith("new: ") && / (done|rebased): | can start: /.test(l));

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-t125-"));
  repo = dir + "/proj";
  state = dir + "/state";
  team = dir + "/proj-team";
  fs.mkdirSync(repo, { recursive: true });
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  write(path.join(repo, ".gitignore"), ".ringmaster/\n");
  commit(repo, "src/a.ts", "a\n", "start");
  write(data("config.json"), { name: "proj", dataDir: ".ringmaster", suite: "true" });
  write(data("decisions.json"), { decide: [], look: [], run: [] });
  write(data("decisions-answers.json"), {});
  write(data("team-status.json"), { updated: new Date().toISOString(), people: [{ who: "PM" }], done: [] });
  write(dir + "/machine.json", {});
});
afterEach(() => removeScratch(dir), 45_000);

describe("the check-in says when a held card can start (T125 1)", () => {
  /** T105 taken and carried by eng1 on its branch; T116 queued, held after it. */
  function held(after = ["T105"]) {
    write(data("taken.json"), [{ id: "T105", text: "answers", at: "t" }, { id: "T108", text: "other", at: "t" }]);
    write(data("next.json"), [{ id: "T116", text: "waiting-for links", at: "t", hold: { reason: "after T105, same file", at: "t", after } }]);
    member("eng1", "feature/t105-answer-respond");
    run("checkin");
  }

  it("rings once when the blocker's member reports done, naming the branch to stack on; not again on the next tick", () => {
    held();
    inbox("eng1", { kind: "progress", text: "T105 step 2: the button" });
    expect(ring()).toBe("");
    inbox("eng1", { kind: "done", text: "T105 Respond and Make an idea", hash: "abc", branch: "feature/t105-answer-respond" });
    expect(loud(ring())).toEqual(["eng1 done: T105 Respond and Make an idea", "T116 can start: T105 is done (stack on feature/t105-answer-respond)"]);
    expect(ring()).toBe("");
    expect(run("checkin").out).toMatch(/^no change since/);
  });

  it("a real send-back holds the dependent through a merge of main until the next done", () => {
    held();
    inbox("eng1", { kind: "done", text: "T105 first pass", branch: "feature/t105-answer-respond" });
    inbox("eng1", { kind: "answer", back: true, text: "fix the label" });
    expect(loud(ring())).toEqual(["eng1 done: T105 first pass"]);
    inbox("eng1", { kind: "rebased", text: "T105 rebased onto main, checks green" });
    expect(loud(ring())).toEqual(["eng1 rebased: T105 rebased onto main, checks green"]);
    inbox("eng1", { kind: "done", text: "T105 fixed", branch: "feature/t105-answer-respond" });
    expect(loud(ring())).toEqual(["eng1 done: T105 fixed", "T116 can start: T105 is done (stack on feature/t105-answer-respond)"]);
  });

  it("a conflict during review restores the original branch when resolved", () => {
    held();
    inbox("eng1", { kind: "done", text: "T105 first pass", branch: "feature/t105-answer-respond" });
    inbox("eng1", { kind: "answer", back: true, notice: "rebase", text: "main moved" });
    expect(loud(ring())).toEqual(["eng1 done: T105 first pass"]);
    inbox("eng1", { kind: "rebased", text: "T105 rebased onto main, checks green" });
    expect(loud(ring())).toEqual(["eng1 rebased: T105 rebased onto main, checks green", "T116 can start: T105 is done (stack on feature/t105-answer-respond)"]);
  });

  it("a done line with no branch names the member's worktree branch", () => {
    held();
    inbox("eng1", { kind: "done", text: "T105: answers" });
    expect(ring()).toContain("T116 can start: T105 is done (stack on feature/t105-answer-respond)");
  });

  it("waits for every blocker; a merged or closed one counts, and a new state rings again", () => {
    held(["T105", "T108"]);
    inbox("eng1", { kind: "done", text: "T105 answers", branch: "feature/t105-answer-respond" });
    expect(ring()).not.toContain("can start");
    write(data("taken.json"), [{ id: "T105", text: "answers", at: "t" }, { id: "T108", text: "other", at: "t", closed: { why: "PM work", at: "t" } }]);
    // a closed card is no inbox line: it shows on the next check-in that rings, or a plain one
    expect(run("checkin").out).toContain("T116 can start: T105 is done (stack on feature/t105-answer-respond); T108 closed");
    expect(run("checkin").out).toMatch(/^no change since/);
    // T105 merges: a new state, said once
    commit(path.join(team, "eng1"), "src/b.ts", "b\n", "T105 step 1");
    git("merge", "--no-ff", "-q", "-m", "Merge t105-answer-respond: answers (T105, D1)", "feature/t105-answer-respond");
    expect(loud(ring())).toEqual(["T116 can start: T105 merged; T108 closed"]);
    expect(ring()).toBe("");
  });

  it("a plain hold, or an automatic one, never says can start", () => {
    write(data("next.json"), [{ id: "T116", text: "x", at: "t", hold: { reason: "waiting on the designer", at: "t" } }, { id: "T117", text: "y", at: "t", hold: { reason: "after T105, same f", at: "t", auto: { after: "T105", why: "touches" } } }]);
    member("eng1", "feature/t105-answer-respond");
    run("checkin");
    inbox("eng1", { kind: "done", text: "T105 answers" });
    expect(ring()).toBe("new: eng1 done T105\neng1 done: T105 answers\nringmaster guide review");
  });
});

describe("a stacked branch's whole path (T125 2, 3)", () => {
  const merge = (args: string[]) => run("merge", [...args, "--feature"], { ...PM, RINGMASTER_SUITE_ON: "laptop" });
  /** `ringmaster team` with a fake terminal that records the command instead of opening a window. */
  function teamSh(args: string[]) {
    write(dir + "/term", `#!/bin/sh\nfor a in "$@"; do printf '%s\\n' "$a"; done > ${dir}/argv\n`);
    fs.chmodSync(dir + "/term", 0o755);
    write(dir + "/machine.json", { terminal: dir + "/term" });
    return spawnSync("bash", [CORE + "/team.sh", ...args], { env: env(), encoding: "utf8" });
  }
  const notices = () => JSON.parse(execFileSync("node", ["--input-type=module", "-e", `import { rebaseNotices } from ${JSON.stringify(CORE + "/notices.mjs")}; console.log(JSON.stringify(rebaseNotices("x")))`], { env: env(), encoding: "utf8", cwd: repo }));

  it("hold → done → ring → team --base → base merges → no notice → merge as it is (T519)", () => {
    // T105 (an S card) on eng1's branch; T116 held after it
    write(data("taken.json"), [{ id: "T105", text: "answers", at: "t", tier: "S" }]);
    const t105 = member("eng1", "feature/t105-answer-respond");
    commit(t105, "src/answers.ts", "answers\n", "T105: answers");
    write(data("next.json"), [{ category: "feature", id: "T116", text: "waiting-for links", at: "t", hold: { reason: "after T105", at: "t", after: ["T105"] } }]);
    run("checkin");
    inbox("eng1", { kind: "done", text: "T105 answers", branch: "feature/t105-answer-respond" });
    expect(ring()).toContain("T116 can start: T105 is done (stack on feature/t105-answer-respond)");

    // the PM takes T116 and starts it stacked
    expect(run("next", ["take", "T116", "--tier", "S"]).code).toBe(0);
    const r = teamSh(["eng9", "feature/t116-links", "-", "--base", "feature/t105-answer-respond"]);
    expect(r.status, r.stderr).toBe(0);
    expect(r.stderr).toContain("feature/t116-links stacked on feature/t105-answer-respond");
    expect(git("config", "--get", "branch.feature/t116-links.ringmasterBase")).toBe("feature/t105-answer-respond");
    expect(git("rev-parse", "feature/t116-links")).toBe(git("rev-parse", "feature/t105-answer-respond"));
    const t116 = path.join(team, "eng9");
    // the worktree reads the base too (the repo's common config)
    expect(gitIn(t116, "config", "--get", "branch.feature/t116-links.ringmasterBase")).toBe("feature/t105-answer-respond");
    const b = read(data("team-status.json"));
    b.people.push({ who: "eng9", tree: t116, now: "T116: links" });
    write(data("team-status.json"), b);
    commit(t116, "src/links.ts", "links\n", "T116: links");

    // the stacked branch can't go first
    run("reviewed", ["feature/t116-links", gitIn(t116, "rev-parse", "HEAD")]);
    const early = merge(["feature/t116-links"]);
    expect(early.code).toBe(1);
    expect(early.err).toContain("feature/t116-links is stacked on feature/t105-answer-respond, which isn't in main yet: merge feature/t105-answer-respond first");
    expect(git("log", "-1", "--format=%s", "main")).toBe("start");
    // no notice while the base isn't merged
    expect(notices()).toEqual([]);

    // the base merges: the stacked member isn't told (T519): main's code is already under its branch
    run("reviewed", ["feature/t105-answer-respond", gitIn(t105, "rev-parse", "HEAD")]);
    const base = merge(["feature/t105-answer-respond"]);
    expect(base.code, base.err).toBe(0);
    expect(base.out).toContain("conflict notice (merge main in): no other member's branch conflicts with main");
    expect(fs.existsSync(data("inbox/eng9.jsonl")) ? inboxLines("eng9").filter(l => l.notice === "rebase") : []).toHaveLength(0);
    expect(notices()).toEqual([]);

    // the stacked branch merges as it is: no rebase, its reviewed head unchanged
    const ok = merge(["feature/t116-links"]);
    expect(ok.code, ok.err).toBe(0);
    expect(git("log", "--first-parent", "-2", "--format=%s", "main").split("\n")).toEqual(["Merge t116-links: Links (T116)", "Merge t105-answer-respond: Answers (T105)"]);
  });

  it("a stacked branch that conflicts is told once, the conflict named", () => {
    const t105 = member("eng1", "feature/t105-x");
    commit(t105, "src/a.ts", "b\n", "T105: x");
    const t116 = member("eng2", "feature/t116-y", "feature/t105-x");
    git("config", "branch.feature/t116-y.ringmasterBase", "feature/t105-x");
    commit(t116, "src/c.ts", "c\n", "T116: y");
    // main moves under both: a file the stacked branch also changes
    commit(repo, "src/c.ts", "main\n", "main's c");
    expect(notices()).toEqual([]); // open base
    // The base now conflicts too. Only its queue entry defers eng1's notice.
    commit(repo, "src/a.ts", "main\n", "main's a");
    write(state + "/held-merges.json", [{ branch: "feature/t105-x", args: [], on: "landing" }]);
    expect(notices()).toEqual([]);
    git("merge", "-X", "theirs", "--no-ff", "-q", "-m", "Merge t105-x: x (T105, D1)", "feature/t105-x");
    const n = notices();
    expect(n).toHaveLength(1);
    expect(n[0]).toMatchObject({ name: "eng2", files: ["src/c.ts"] });
    expect(n[0].text).toContain("your branch feature/t116-y conflicts in src/c.ts; merge main into your branch (git merge main, no rebase)");
    expect(n[0].text).not.toMatch(/rebase onto/);
    expect(notices()).toEqual([]);
  });

  it("a stacked branch whose base merged is told nothing; a later conflict gets the usual main-moved notice, once (T519)", () => {
    const t105 = member("eng1", "feature/t105-x");
    commit(t105, "src/a.ts", "b\n", "T105: x");
    const t116 = member("eng2", "feature/t116-y", "feature/t105-x");
    git("config", "branch.feature/t116-y.ringmasterBase", "feature/t105-x");
    commit(t116, "src/c.ts", "c\n", "T116: y");
    git("merge", "--no-ff", "-q", "-m", "Merge t105-x: x (T105, D1)", "feature/t105-x");
    expect(notices()).toEqual([]);
    // another card lands on main, changing the stacked branch's file
    git("checkout", "-q", "-b", "feature/t120-z");
    commit(repo, "src/c.ts", "z\n", "T120: z");
    git("checkout", "-q", "main");
    git("merge", "--no-ff", "-q", "-m", "Merge t120-z: z (T120, D2)", "feature/t120-z");
    const n = notices();
    expect(n).toHaveLength(1);
    expect(n[0].base).toBeUndefined();
    expect(n[0].text).toMatch(/^main moved: x; your branch feature\/t116-y conflicts in src\/c\.ts; merge main into your branch/);
    expect(notices()).toEqual([]);
  });

  it("a stacked branch whose base is no longer a branch merges as not stacked, and the guard says so", () => {
    write(data("taken.json"), [{ id: "T116", text: "y", at: "t", tier: "S" }]);
    git("branch", "feature/t105-x");
    const t116 = member("eng2", "feature/t116-y", "feature/t105-x");
    git("config", "branch.feature/t116-y.ringmasterBase", "feature/t105-x");
    commit(t116, "src/c.ts", "c\n", "T116: y");
    git("branch", "-D", "feature/t105-x");
    run("reviewed", ["feature/t116-y", gitIn(t116, "rev-parse", "HEAD")]);
    const ok = merge(["feature/t116-y"]);
    expect(ok.code, ok.err).toBe(0);
    expect(ok.out).toContain("guard: feature/t116-y was stacked on feature/t105-x, which is no longer a branch and is in main: merged as not stacked");
    expect(git("log", "-1", "--format=%s", "main")).toBe("Merge t116-y: Y (T116)");
  });

  it("team --base refuses a base that isn't a branch, and an existing branch that doesn't hold it", () => {
    expect(teamSh(["eng9", "feature/t116-links", "-", "--base", "feature/nope"]).stderr).toContain("--base feature/nope isn't a branch");
    git("branch", "feature/t105-x");
    commit(repo, "src/a.ts", "moved\n", "main moves");
    git("branch", "feature/t116-old");
    git("checkout", "-q", "feature/t105-x");
    commit(repo, "src/b.ts", "b\n", "T105: b");
    git("checkout", "-q", "main");
    const r = teamSh(["eng9", "feature/t116-old", "-", "--base", "feature/t105-x"]);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("feature/t116-old exists and doesn't hold feature/t105-x");
    expect(r.stderr).toContain("merge feature/t105-x into it first, or use a new branch");
    expect(r.stderr).not.toContain("rebase");
    expect(spawnSync("git", ["-C", repo, "config", "--get-regexp", "ringmasterBase"], { encoding: "utf8" }).stdout).toBe("");
  });
});
