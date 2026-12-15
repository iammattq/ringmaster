// T656: the Codex worker's commit end to end, isolated: a disposable repo (main, the worker's worktree on
// feature/t235-x, another member's worktree on feature/t236-y), no real Codex and no credentials (HOME is the scratch
// one, with no ~/.codex). The launcher (core/codex-member.mjs) drives the codex stand-in of test/helpers/codex-member.ts,
// which edits and asks to finish through the hooks; the launcher commits (core/codex-commit.mjs) and reports done.
// Each step prints what it saw, for the T656 report.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { dir, env, data, inbox, repo, tree } from "./helpers/agy-member";
import { git, hooksRun, run, runs } from "./helpers/codex-member";
import { commitFiles, finishRefusal, start, startMerge, snapshotCommit } from "../core/codex-commit.mjs";
import { mainMergedIn } from "../core/notices.mjs";

let other: string;
const BR = "feature/t235-x";
/** Every ref but the worker's branch, with its hash. */
const otherRefs = () => git(repo, "for-each-ref", "--format=%(refname) %(objectname)").split("\n").filter(l => !l.startsWith(`refs/heads/${BR} `)).join("\n");
const head = () => git(repo, "rev-parse", `refs/heads/${BR}`);
const say = (...l: string[]) => console.log(l.join(" "));

beforeEach(() => {
  other = path.join(dir, "proj-team", "eng3");
  execFileSync("git", ["-C", repo, "worktree", "add", "-q", "-b", "feature/t236-y", other, "main"], { env: env() });
  fs.writeFileSync(other + "/theirs.txt", "eng3's work\n");
  git(other, "add", "theirs.txt"); git(other, "commit", "-qm", "T236 step 1: theirs");
});

describe("protected Git files in a merge from main (T722)", () => {
  const attrs = "supabase/functions/_shared/sim.mjs merge=ours\n";
  const refusal = ".gitattributes sets git filters or submodules";
  function record(root: string, file: string, content: string) {
    fs.writeFileSync(path.join(root, file), content);
    git(root, "add", file);
    git(root, "commit", "-qm", "change " + file);
  }

  it.each([
    [".gitattributes", attrs],
    [".gitmodules", '[submodule "lib"]\n\tpath = lib\n\turl = ../lib.git\n'],
  ])("commits main's unchanged %s", (file, content) => {
    record(tree, "work", "branch work\n");
    record(repo, file, content);
    const at = start(tree, BR, repo);
    at.merge = startMerge(at);
    expect(finishRefusal(at, [file])).toBeNull();
    const merged = commitFiles({ at, files: [file], message: "merge main" });
    expect(head()).toBe(merged);
    expect(git(repo, "rev-parse", merged + ":" + file)).toBe(git(repo, "rev-parse", "main:" + file));
  });

  it("refuses a worker's own attributes at finish", () => {
    const at = start(tree, BR, repo);
    fs.writeFileSync(tree + "/.gitattributes", attrs);
    expect(finishRefusal(at, [".gitattributes"])).toBe(refusal);
    expect(finishRefusal(at, [])).toBe(".gitattributes changed and sets git filters or submodules");
  });

  it("aborts a conflict in attributes", () => {
    record(tree, ".gitattributes", "*.txt text\n");
    record(repo, ".gitattributes", attrs);
    expect(() => startMerge(start(tree, BR, repo))).toThrow(refusal);
    expect(git(tree, "status", "--porcelain")).toBe("");
  });

  it("refuses a clean automatic merge that combines attributes from both sides", () => {
    const base = "a text\nb text\nc text\nd text\ne text\n";
    record(repo, ".gitattributes", base);
    git(tree, "merge", "--ff-only", "main");
    record(tree, ".gitattributes", "ours text\n" + base);
    record(repo, ".gitattributes", base + attrs);
    expect(() => startMerge(start(tree, BR, repo))).toThrow(refusal);
  });

  it("refuses an edit to main's attributes after resolving another conflict", () => {
    record(tree, "both", "ours\n");
    record(repo, "both", "theirs\n");
    record(repo, ".gitattributes", attrs);
    const at = start(tree, BR, repo);
    at.merge = startMerge(at);
    fs.writeFileSync(tree + "/both", "resolved\n");
    expect(finishRefusal(at, at.merge.files)).toBeNull();
    fs.writeFileSync(tree + "/.gitattributes", "*.txt text\n");
    expect(finishRefusal(at, at.merge.files)).toBe(".gitattributes changed outside conflict resolution");
  });
});

describe("a Codex worker's commit, end to end (T656)", () => {
  it("keeps the approved head and main as parents and confines edits to conflicts (T701)", () => {
    for (const root of [tree, repo]) {
      fs.writeFileSync(root + "/both", root === repo ? "theirs\n" : "ours\n");
      if (root === repo) fs.writeFileSync(root + "/clean", "clean\n");
      git(root, "add", "."); git(root, "commit", "-qm", "diverge");
    }
    const at = start(tree, BR, repo);
    at.merge = startMerge(at);
    const files = ["both", "clean"];
    expect(finishRefusal(at, files)).toMatch(/both.*conflict markers/);
    fs.writeFileSync(tree + "/both", "ours and theirs\n");
    fs.writeFileSync(tree + "/extra", "new work");
    expect(finishRefusal(at, [...files, "extra"])).toMatch(/extra.*outside/);
    fs.unlinkSync(tree + "/extra");
    fs.writeFileSync(tree + "/clean", "new work");
    expect(finishRefusal(at, files)).toMatch(/clean.*outside/);
    fs.writeFileSync(tree + "/clean", "clean\n");
    expect(finishRefusal(at, files)).toBeNull();
    const snapshot = snapshotCommit(at);
    expect(git(repo, "show", snapshot.commit + ":both")).toBe("ours and theirs");
    expect(head()).toBe(at.head);
    const merged = commitFiles({ at, files, message: "T235 merge main in" });
    expect(git(repo, "show", "-s", "--format=%P", merged)).toBe(at.head + " " + at.merge.main);
    expect(mainMergedIn(at.head, merged, "main", repo)).toMatchObject({ merges: [merged], fix: ["both"] });
    expect(git(tree, "status", "--porcelain")).toBe("");
    expect(fs.existsSync(path.join(at.gitDir, "MERGE_HEAD"))).toBe(false);
  });

  it("commits, resumes across the new head, reports the branch head; leaves every other ref alone; a failed run, a question and a moved branch commit nothing", () => {
    const before = otherRefs(), start = head();
    say("start:", BR, "at", start.slice(0, 8), "| other refs:", before.replace(/\n/g, ", "));

    // 1. a new run: the worker writes worked.txt and asks to finish; the launcher commits it
    let r = run(["--", "Read your brief. DO: touch worked.txt"], { FAKE_MODE: "done" });
    expect(r.status, r.stderr + r.stdout).toBe(0);
    const h1 = head();
    expect(git(repo, "rev-parse", `${h1}^`)).toBe(start);
    expect(git(repo, "show", "--name-status", "--format=%s", h1).split("\n").filter(Boolean)).toEqual(["T235 step 1: the work", "A\tworked.txt"]);
    expect(git(repo, "show", `${h1}:worked.txt`)).toBe("made by thread-new");
    expect(inbox().at(-1)).toMatchObject({ kind: "done", hash: h1.slice(0, 8), branch: BR });
    expect(git(tree, "status", "--porcelain")).toBe("");
    expect(otherRefs()).toBe(before);
    say("1 commit:", `exit ${r.status},`, BR, start.slice(0, 8), "->", h1.slice(0, 8), `(parent ${start.slice(0, 8)}), files: worked.txt,`, "done reported hash", inbox().at(-1).hash, "== branch head", h1.slice(0, 8), "| worktree clean | other refs unchanged");

    // 2. a resume in the same thread: the prompt starts at the new head; a second commit on top
    r = run(["--conversation", "thread-new", "--", "Fix the review. DO: touch second.txt"], { FAKE_MODE: "done", FAKE_MESSAGE: "T235 step 2: the review" });
    expect(r.status, r.stderr + r.stdout).toBe(0);
    const resumed = runs().at(-1);
    expect(resumed.args.slice(0, 3)).toEqual(["exec", "resume", "--json"]);
    const told = hooksRun().filter(h => h.ev === "SessionStart").at(-1).o.hookSpecificOutput.additionalContext;
    expect(told).toContain(`Ringmaster: your branch ${BR} is at ${h1.slice(0, 7)}`);
    expect(told).toContain("git status --short:\n(clean)");
    const h2 = head();
    expect(git(repo, "show", "-s", "--format=%P", h2)).toBe(h1);
    expect(git(repo, "show", "--name-only", "--format=%s", h2).split("\n").filter(Boolean)).toEqual(["T235 step 2: the review", "second.txt"]);
    expect(inbox().at(-1)).toMatchObject({ kind: "done", hash: h2.slice(0, 8) });
    expect(otherRefs()).toBe(before);
    say("2 resume:", `exit ${r.status},`, `codex ${resumed.args.slice(0, 2).join(" ")} … thread-new, told "${told.split("\n").find((l: string) => l.startsWith("Ringmaster: your branch"))}" + (clean);`, h1.slice(0, 8), "->", h2.slice(0, 8), "| done hash", inbox().at(-1).hash, "| other refs unchanged");

    // 3. finishes, then the turn fails: nothing committed, reported blocked
    r = run(["--conversation", "thread-new", "--", "DO: touch failed.txt"], { FAKE_MODE: "failed-after" });
    expect(r.status).toBe(1);
    expect(head()).toBe(h2);
    expect(inbox().at(-1)).toMatchObject({ kind: "blocked" });
    expect(inbox().at(-1).text).toMatch(/Codex asked to finish, but its run then ended badly \(exit 1: You've hit your usage limit\.\), so nothing was committed/);
    say("3 failed run:", `exit ${r.status},`, BR, "still", head().slice(0, 8), "| blocked:", inbox().at(-1).text.slice(0, 90));

    // 4. a question: filed by the hook, nothing committed
    r = run(["--conversation", "thread-new", "--", "DO: touch q.txt"], { FAKE_MODE: "question" });
    expect(r.status).toBe(0);
    expect(head()).toBe(h2);
    expect(inbox().at(-1)).toMatchObject({ kind: "question", text: "Which API?", branch: BR });
    say("4 question:", `exit ${r.status},`, BR, "still", head().slice(0, 8), "| inbox:", inbox().at(-1).kind, JSON.stringify(inbox().at(-1).text));

    // 5. the branch moves under the run after the finish is recorded: the commit is refused, the move kept
    r = run(["--conversation", "thread-new", "--", "DO: touch m.txt"], { FAKE_MODE: "moved", FAKE_FILES: "failed.txt,q.txt,m.txt" });
    expect(r.status).toBe(9);
    const moved = head();
    expect(git(repo, "log", "-1", "--format=%s", moved)).toBe("someone else");
    expect(git(repo, "rev-parse", `${moved}^`)).toBe(h2);
    expect(inbox().at(-1).text).toMatch(/No commit: feature\/t235-x moved during the run/);
    say("5 moved branch:", `exit ${r.status},`, BR, h2.slice(0, 8), "->", moved.slice(0, 8), "(the other commit only) | blocked:", inbox().at(-1).text.slice(0, 70));

    expect(otherRefs()).toBe(before);
    expect(git(repo, "log", "--format=%s", BR).split("\n")).toEqual(["someone else", "T235 step 2: the review", "T235 step 1: the work", "start"]);
    say("end: other refs unchanged:", otherRefs().replace(/\n/g, ", "));
  });

  it("the report goes into the data repo when the tasks folder has its own (as ringmaster's private/)", () => {
    execFileSync("git", ["init", "-q", "-b", "main", data("")], { env: env() });
    execFileSync("git", ["-C", data(""), "add", "."], { env: env() });
    execFileSync("git", ["-C", data(""), "commit", "-qm", "data"], { env: env() });
    const r = run(["--", "DO: touch worked.txt"], { FAKE_MODE: "done" });
    expect(r.status, r.stderr + r.stdout).toBe(0);
    expect(git(data(""), "log", "-1", "--format=%s", "--name-only").split("\n").filter(Boolean)).toEqual(["T235 report (eng2, Codex)", "tasks/reports/T235.md"]);
    expect(git(data(""), "status", "--porcelain", "tasks/reports")).toBe("");
    expect(git(repo, "show", "--name-only", "--format=", head())).toBe("worked.txt");
    say("data repo:", git(data(""), "log", "-1", "--format=%h %s"), "| branch commit holds only worked.txt");
  });

  it("a subject naming another card is refused: its report isn't written outside the sandbox, nothing committed (T656 review)", () => {
    const before = head();
    fs.mkdirSync(data("tasks/reports"), { recursive: true });
    fs.writeFileSync(data("tasks/reports/T001.md"), "T001's report\n");
    const r = run(["--", "DO: touch worked.txt"], { FAKE_MODE: "done", FAKE_MESSAGE: "T001 step 1: not this card" });
    expect(r.status).toBe(9);
    expect(head()).toBe(before);
    expect(fs.readFileSync(data("tasks/reports/T001.md"), "utf8")).toBe("T001's report\n");
    expect(inbox().at(-1).text).toMatch(/No commit: the subject starts with T001, which isn't feature\/t235-x's card \(T235\)/);
    say("other card's subject:", `exit ${r.status},`, BR, "still", head().slice(0, 8), "| T001.md unchanged | blocked:", inbox().at(-1).text.slice(0, 90));
  });

  it("git runs on the git dir recorded at the start, from the project's repo: a .git file redirected in the worktree is ignored (T656 review)", () => {
    const at = start(tree, BR, repo);
    expect(at.gitDir).toBe(fs.realpathSync(git(repo, "rev-parse", "--path-format=absolute", "--git-common-dir") + "/worktrees/" + path.basename(tree)));
    // a decoy repo, and the worktree's .git file pointed at it
    const decoy = path.join(dir, "decoy");
    execFileSync("git", ["init", "-q", "-b", BR, decoy], { env: env() });
    fs.writeFileSync(decoy + "/d.txt", "d\n");
    git(decoy, "add", "."); git(decoy, "commit", "-qm", "decoy");
    const decoyHead = git(decoy, "rev-parse", "HEAD");
    fs.writeFileSync(tree + "/.git", `gitdir: ${decoy}/.git\n`);
    fs.writeFileSync(tree + "/worked.txt", "w\n");
    expect(finishRefusal(at, ["worked.txt"])).toBeNull();
    const h = commitFiles({ at, files: ["worked.txt"], message: "T235 step 1: w" });
    expect(head()).toBe(h);
    expect(git(repo, "show", "--name-only", "--format=", h)).toBe("worked.txt");
    expect(git(decoy, "rev-parse", "HEAD")).toBe(decoyHead);
    // a tree that isn't one of the project's worktrees isn't started
    expect(start(decoy, BR, repo)).toMatchObject({ error: expect.stringMatching(/isn't a worktree of/) });
  });

  it("the index reset after the commit reads the worker's paths literally: a file named a*.txt leaves a staged ab.txt staged (T656 review)", () => {
    fs.writeFileSync(tree + "/ab.txt", "staged by hand\n");
    git(tree, "add", "ab.txt");
    fs.writeFileSync(tree + "/a*.txt", "glob-looking name\n");
    const at = start(tree, BR, repo);
    const h = commitFiles({ at, files: ["a*.txt"], message: "T235 step 1: star" });
    expect(git(repo, "show", "--name-only", "--format=", h)).toBe("a*.txt");
    expect(git(tree, "diff", "--cached", "--name-only")).toBe("ab.txt");
  });

  describe("the tasks folder in the project's repo (not ignored): the report rides in the branch's commit", () => {
    const REPORT = ".ringmaster/tasks/reports/T235.md";
    let outside: string;
    beforeEach(() => {
      // the worktree's .gitignore no longer hides .ringmaster/; `hop` stays ignored (an invisible link, below)
      fs.writeFileSync(tree + "/.gitignore", "hop\n");
      git(tree, "commit", "-qam", "T235 step 0: tasks in the repo");
      outside = path.join(dir, "outside.txt");
      fs.writeFileSync(outside, "the user's file\n");
    });

    it("commits the worker's files and the report together; done finds the report in the worktree", () => {
      const r = run(["--", "DO: touch worked.txt"], { FAKE_MODE: "done" });
      expect(r.status, r.stderr + r.stdout).toBe(0);
      expect(git(repo, "show", "--name-only", "--format=", head()).split("\n").sort()).toEqual([REPORT, "worked.txt"]);
      expect(fs.readFileSync(path.join(tree, REPORT), "utf8")).toMatch(/## Self-review/);
      expect(git(tree, "status", "--porcelain")).toBe("");
      expect(inbox().at(-1)).toMatchObject({ kind: "done", hash: head().slice(0, 8) });
    });

    it("a link planted at the report's place (two hops, the first ignored) is refused; nothing outside is written, nothing committed (T656 security review)", () => {
      fs.symlinkSync(outside, tree + "/hop");
      fs.mkdirSync(path.join(tree, path.dirname(REPORT)), { recursive: true });
      fs.symlinkSync("../../../hop", path.join(tree, REPORT));
      const before = head();
      // named in files: (the hook refuses it, so no finish is recorded) and left out of files: (changed, not asked)
      for (const files of [`worked.txt,${REPORT}`, "worked.txt"]) {
        run(["--", "DO: touch worked.txt"], { FAKE_MODE: "done", FAKE_FILES: files });
        expect(head()).toBe(before);
        expect(fs.readFileSync(outside, "utf8")).toBe("the user's file\n");
      }
      const refusals = hooksRun().filter(h => h.o?.hookSpecificOutput?.permissionDecisionReason?.startsWith("Finish not recorded")).map(h => h.o.hookSpecificOutput.permissionDecisionReason);
      expect(refusals.some((w: string) => /T235\.md is a link out of the worktree/.test(w))).toBe(true);
      expect(refusals.some((w: string) => /changed but not in the request: \.ringmaster\/tasks\/reports\/T235\.md/.test(w))).toBe(true);
      say("planted link: branch still", head().slice(0, 8), "| outside file unchanged | refusals:", refusals.map((w: string) => w.split(".")[0]).join(" / "));
    });
  });
});
