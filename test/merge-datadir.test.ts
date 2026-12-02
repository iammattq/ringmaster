// T167 (D-mergeData): a project whose data folder is tracked in git (docs/, D211) gets the board's own writes
// as uncommitted tracked changes in the main checkout. The merge guard ignores those, and only those: any other tracked
// change still refuses, for a decide merge and an S merge alike; a dataDir of "." (the project root) excludes nothing.
// Run as the CLI runs it against a scratch project and its git repo (the fixtures of pm-calls and tiers tests).
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { removeScratch } from "./helpers/scratch-leftovers";

const ROOT = path.resolve(__dirname, "..");
const CORE = ROOT + "/core";
let dir: string, repo: string, state: string, team: string, dataDir: string;

function env(extra: Record<string, string> = {}) {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && !k.startsWith("HEAVY_") && !k.startsWith("CLAUDE")) e[k] = v;
  const safe = { RINGMASTER_TMP: dir + "/tmp", RINGMASTER_TMP_USAGE: "0,100", RINGMASTER_CLAUDE_SESSIONS: dir + "/sessions", SESSIONS_PROBE: dir + "/probe.json", SESSIONS_SYSTEMCTL: "false", HEAVY_LOCK_DIR: dir + "/locks" };
  return { ...e, ...safe, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: state, RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_MERGE_NO_SYNC: "1", RINGMASTER_SUITE_ON: "laptop", RINGMASTER_PM: "1", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t", ...extra };
}
const data = (rel: string) => path.join(repo, dataDir, rel);
function write(file: string, value: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value, null, 2));
}
const read = (file: string) => JSON.parse(fs.readFileSync(file, "utf8"));
function run(args: string[]) {
  const r = spawnSync("node", [`${CORE}/merge.mjs`, ...args], { env: env(), encoding: "utf8", cwd: repo });
  return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim() };
}
const reviewed = (branch: string, head: string) => spawnSync("node", [`${CORE}/reviewed.mjs`, branch, head], { env: env(), encoding: "utf8", cwd: repo });
const gitIn = (cwd: string, ...a: string[]) => execFileSync("git", ["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { stdio: "pipe", encoding: "utf8" }).trim();
const git = (...a: string[]) => gitIn(repo, ...a);
function commit(cwd: string, file: string, body: string, msg: string) {
  write(path.join(cwd, file), body);
  gitIn(cwd, "add", file);
  gitIn(cwd, "commit", "-qm", msg);
}
const head = (cwd: string) => gitIn(cwd, "rev-parse", "--short=10", "HEAD");

/** A project whose data folder `dd` is tracked: its board files are committed on main, as docs/ is. */
function project(dd: string) {
  dataDir = dd;
  write(path.join(repo, ".gitignore"), ".ringmaster/\n");
  write(path.join(repo, ".ringmaster", "config.json"), { name: "proj", dataDir: dd, suite: "true" });
  write(data("decisions.json"), { decide: [], look: [], run: [] });
  write(data("decisions-answers.json"), {});
  write(data("team-status.json"), { updated: "t", people: [{ who: "PM" }], done: [] });
  write(data("notes.md"), "the board's notes\n");
  write(path.join(repo, "app.txt"), "one\ntwo\nthree\n");
  git("add", "-A");
  git("commit", "-qm", "start");
}
/** A member's worktree on `branch` with one commit; the board lists it. */
function member(name: string, branch: string, file = "app.txt", body = "ONE\ntwo\nthree\n") {
  const tree = path.join(team, name);
  git("worktree", "add", "-q", "-b", branch, tree, "main");
  commit(tree, file, body, `${branch.split("/").pop()!.split("-")[0].toUpperCase()}: the change`);
  const b = read(data("team-status.json"));
  b.people.push({ who: name, tree, now: `${name}'s task` });
  write(data("team-status.json"), b);
  return tree;
}
/** eng1's branch with an answered merge decide at its head. */
function decideMerge(file?: string, body?: string) {
  const t = member("eng1", "feature/t65-merge", file, body);
  write(data("decisions.json"), { decide: [{ id: "D346", title: "Merge: the merge (T65)", q: "Merge T65?", rec: "Merge", kind: "feature", branch: "feature/t65-merge", head: head(t) }], look: [], run: [] });
  write(data("decisions-answers.json"), { D346: "Merge" });
  return () => run(["feature/t65-merge", "D346"]);
}
/** eng1's S card T140 on fix/t140, reviewed at its head. */
function sMerge(file?: string, body?: string) {
  write(data("taken.json"), [{ id: "T140", text: "card 140", at: "t", tier: "S" }]);
  const t = member("eng1", "fix/t140", file, body);
  reviewed("fix/t140", head(t));
  return () => run(["fix/t140", "--fix", "--area", "harness"]);
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-t167-"));
  repo = dir + "/proj";
  state = dir + "/state";
  team = dir + "/proj-team";
  fs.mkdirSync(repo, { recursive: true });
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  write(dir + "/machine.json", {});
});
afterEach(() => removeScratch(dir), 45_000);

describe.each([["a decide merge", decideMerge], ["an S merge", sMerge]])("the tracked data folder in %s (T167)", (_, setup) => {
  it("merges with the board's own files changed in the main checkout, saying it ignored them", () => {
    project("docs");
    const go = setup();
    // the fixture's own board writes (the decide, the member's row, taken.json) are uncommitted changes in docs/
    expect(git("status", "--porcelain", "--untracked-files=no")).toMatch(/docs\//);
    const r = go();
    expect(r.err).toBe("");
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/^guard: .*ignoring \d+ changed board files? in docs\//m);
    expect(git("log", "-1", "--format=%P", "main").split(" ").length).toBe(2);
  });

  it("still refuses a change to a tracked file outside the data folder", () => {
    project("docs");
    const go = setup();
    const main = git("rev-parse", "main");
    write(path.join(repo, "app.txt"), "edited\n");
    const r = go();
    expect(r.code).toBe(1);
    expect(r.err).toContain("guard: the main checkout has uncommitted changes to tracked files");
    expect(r.err).toContain("app.txt");
    expect(git("rev-parse", "main")).toBe(main);
  });

  it("excludes nothing when the data folder is the project root", () => {
    project(".");
    const go = setup();
    const main = git("rev-parse", "main");
    const r = go();
    expect(r.code).toBe(1);
    expect(r.err).toContain("guard: the main checkout has uncommitted changes to tracked files");
    write(path.join(repo, "app.txt"), "edited\n");
    expect(go().err).toContain("guard: the main checkout has uncommitted changes to tracked files");
    expect(git("rev-parse", "main")).toBe(main);
  });
});

describe("a branch changing a board file with local edits (T167)", () => {
  it("is refused at the guard, naming the file, before git merge can rewind the tree (T215)", () => {
    project("docs");
    const go = decideMerge("docs/notes.md", "the branch's notes\n");
    write(data("notes.md"), "the board's own edit\n");
    const main = git("rev-parse", "main");
    const r = go();
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/^ringmaster merge stopped at guard: the merge changes files that have local changes in the main checkout: .*docs\/notes\.md/);
    expect(git("rev-parse", "main")).toBe(main);
    expect(fs.readFileSync(data("notes.md"), "utf8")).toBe("the board's own edit\n");
  });
});
