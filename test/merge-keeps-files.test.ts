// T215 (D-lgnotes): a refused or failed `ringmaster merge` leaves the main checkout's working tree exactly as it found
// it: a staged-new file, an unstaged edit and an untracked file all kept, on every refusal path (the guard, a moved
// head, red main, a conflict, a merge already in progress, files in the merge's way). another project lost staged-new board
// files to git merge's own rewind on a refusal (stash create, read-tree --reset -u HEAD, stash apply --index with its
// errors ignored); merge.mjs's unconditional `git merge --abort` was a second way (with a merge already in progress it
// is reset --merge, which deletes files staged as new). Now the guard refuses all of these before git merge runs.
// Run as the CLI runs it, against a scratch project and repo (the
// fixtures of merge-datadir.test.ts).
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "..");
const CORE = ROOT + "/core";
let dir: string, repo: string, state: string, team: string;

function env() {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && !k.startsWith("HEAVY_") && !k.startsWith("CLAUDE")) e[k] = v;
  const safe = { RINGMASTER_TMP: dir + "/tmp", RINGMASTER_TMP_USAGE: "0,100", RINGMASTER_CLAUDE_SESSIONS: dir + "/sessions", SESSIONS_PROBE: dir + "/probe.json", SESSIONS_SYSTEMCTL: "false", HEAVY_LOCK_DIR: dir + "/locks" };
  return { ...e, ...safe, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: state, RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_MERGE_NO_SYNC: "1", RINGMASTER_SUITE_ON: "laptop", RINGMASTER_PM: "1", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
}
const data = (rel: string) => path.join(repo, "docs", rel);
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

/** A project whose data folder docs/ is tracked, as a real project's is. */
function project() {
  write(path.join(repo, ".gitignore"), ".ringmaster/\n");
  write(path.join(repo, ".ringmaster", "config.json"), { name: "proj", dataDir: "docs", suite: "true" });
  write(data("decisions.json"), { decide: [], look: [], run: [] });
  write(data("decisions-answers.json"), {});
  write(data("team-status.json"), { updated: "t", people: [{ who: "PM" }], done: [] });
  write(data("notes.md"), "the board's notes\n");
  write(path.join(repo, "app.txt"), "one\ntwo\nthree\n");
  git("add", "-A");
  git("commit", "-qm", "start");
}
function member(name: string, branch: string) {
  const tree = path.join(team, name);
  git("worktree", "add", "-q", "-b", branch, tree, "main");
  commit(tree, "app.txt", "ONE\ntwo\nthree\n", `${branch.split("/").pop()!.split("-")[0].toUpperCase()}: the change`);
  const b = read(data("team-status.json"));
  b.people.push({ who: name, tree, now: `${name}'s task` });
  write(data("team-status.json"), b);
  return tree;
}
type Setup = { tree: string; code: string; go: () => ReturnType<typeof run>; refuse: () => void };
/** eng1's branch with an answered merge decide at its head; `refuse` makes the answer one that doesn't approve. */
function decideMerge(): Setup {
  const tree = member("eng1", "feature/t65-merge");
  write(data("decisions.json"), { decide: [{ id: "D346", title: "Merge: the merge (T65)", q: "Merge T65?", rec: "Merge", kind: "feature", branch: "feature/t65-merge", head: head(tree) }], look: [], run: [] });
  write(data("decisions-answers.json"), { D346: "Merge" });
  return { tree, code: "T65", go: () => run(["feature/t65-merge", "D346"]), refuse: () => write(data("decisions-answers.json"), { D346: "Not yet" }) };
}
/** eng1's S card T140 on fix/t140, reviewed at its head; `refuse` drops the review. */
function sMerge(): Setup {
  write(data("taken.json"), [{ id: "T140", text: "card 140", at: "t", tier: "S" }]);
  const tree = member("eng1", "fix/t140");
  reviewed("fix/t140", head(tree));
  return { tree, code: "T140", go: () => run(["fix/t140", "--fix", "--area", "harness"]), refuse: () => write(state + "/reviewed.json", {}) };
}

/** The three kinds of local change the merge must keep: staged-new, unstaged, untracked (all in the data folder). */
function localChanges() {
  write(data("staged-new.json"), "a new board file, staged\n");
  git("add", "docs/staged-new.json");
  write(data("notes.md"), "the board's notes, edited\n");
  write(data("untracked.txt"), "untracked\n");
}
/** The working tree and index as they stand: git's status, and the three files' contents. The board's red card
 *  (docs/watch.json, written while main is red) is the board's own write, not one of the files at stake. */
function snapshot() {
  const body = (f: string) => (fs.existsSync(data(f)) ? fs.readFileSync(data(f), "utf8") : null);
  const status = git("status", "--porcelain", "--untracked-files=all").split("\n").filter(l => !l.endsWith("docs/watch.json")).join("\n");
  return { status, staged: body("staged-new.json"), notes: body("notes.md"), untracked: body("untracked.txt") };
}
/** A commit on main that conflicts with the member's change to app.txt. */
const conflictOnMain = () => { commit(repo, "app.txt", "uno\ntwo\nthree\n", "main's own change"); };

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-t215-"));
  repo = dir + "/proj";
  state = dir + "/state";
  team = dir + "/proj-team";
  fs.mkdirSync(repo, { recursive: true });
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  write(dir + "/machine.json", {});
  project();
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe.each([["a decide merge", decideMerge], ["an S merge", sMerge]])("a refused %s keeps every local file (T215)", (_, setup) => {
  const keeps = (prepare: (s: Setup) => void, stop: RegExp | string) => () => {
    const s = setup();
    prepare(s);
    localChanges();
    const before = snapshot(), main = git("rev-parse", "main");
    const r = s.go();
    expect(r.code).not.toBe(0);
    expect(r.err).toMatch(stop);
    expect(snapshot()).toEqual(before);
    expect(git("rev-parse", "main")).toBe(main);
  };

  it("on a guard refusal", keeps(s => s.refuse(), /^ringmaster merge stopped at guard: /));
  it("on a moved head", keeps(s => commit(s.tree, "more.txt", "more\n", `${s.code}: more`), /has moved since/));
  it("on red main", keeps(() => write(state + "/main-suite.json", { id: "r1", label: "main suite after fix/a", commit: git("rev-parse", "--short=10", "main"), after: "fix/a", state: "red", at: new Date().toISOString(), log: dir + "/r1.log" }), /main is red/));
  // a staged file stops git merge from running at all, so the guard refuses first, naming it
  it("on a conflict, refusing up front for the staged file", keeps(() => conflictOnMain(), /^ringmaster merge stopped at guard: .*staged.*docs\/staged-new\.json/));

  it("on a merge already in progress, refused up front naming it; the merge in progress is left as it was", () => {
    const s = setup();
    // a half-done earlier merge, its files only in the data folder (so the tracked-changes check alone doesn't see it)
    git("checkout", "-q", "-b", "side");
    commit(repo, "docs/side.json", "from side\n", "side");
    git("checkout", "-q", "main");
    git("merge", "-q", "--no-commit", "--no-ff", "side");
    localChanges();
    const before = snapshot(), main = git("rev-parse", "main");
    const r = s.go();
    expect(snapshot()).toEqual(before);
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/^ringmaster merge stopped at guard: .*merge .*in progress/);
    expect(fs.existsSync(path.join(repo, ".git", "MERGE_HEAD"))).toBe(true);
    expect(git("rev-parse", "main")).toBe(main);
  });

  it("on a local edit and an untracked file where the branch changes and adds files, refused up front naming both", () => {
    const s = setup();
    // the branch edits notes.md and adds docs/new.json; the checkout has its own edit and an untracked copy of each
    commit(s.tree, "docs/notes.md", "the branch's notes\n", `${s.code}: notes`);
    commit(s.tree, "docs/new.json", "the branch's new file\n", `${s.code}: new`);
    if (s.code === "T140") reviewed("fix/t140", head(s.tree));
    else { const q = read(data("decisions.json")); q.decide[0].head = head(s.tree); write(data("decisions.json"), q); }
    write(data("notes.md"), "the board's notes, edited\n");
    write(data("new.json"), "the checkout's own new file\n");
    write(data("untracked.txt"), "untracked\n");
    const before = snapshot(), main = git("rev-parse", "main");
    const r = s.go();
    expect(snapshot()).toEqual(before);
    expect(fs.readFileSync(data("new.json"), "utf8")).toBe("the checkout's own new file\n");
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/^ringmaster merge stopped at guard: the merge changes files that have local changes in the main checkout: /);
    expect(r.err).toContain("docs/notes.md");
    expect(r.err).toContain("docs/new.json");
    expect(git("rev-parse", "main")).toBe(main);
  });

  it("on a real conflict (no staged file): git's merge is aborted, the unstaged edit and the untracked file kept", () => {
    const s = setup();
    write(data("notes.md"), "the board's notes, edited\n");
    write(data("untracked.txt"), "untracked\n");
    conflictOnMain();
    const before = snapshot(), main = git("rev-parse", "main");
    const r = s.go();
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/merge: git merge failed, conflicts in app\.txt \(aborted; main is as it was\)/);
    expect(snapshot()).toEqual(before);
    expect(fs.existsSync(path.join(repo, ".git", "MERGE_HEAD"))).toBe(false);
    expect(git("rev-parse", "main")).toBe(main);
  });
});
