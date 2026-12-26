// Publish a release to the public repo (T304, D-T304; through a release PR, T309): the tag's tracked tree as one commit
// by the public author on release/<v>, a PR to main with the notes; once its checks pass, merged, tagged at the merge
// and released; refused, with nothing pushed, on a private name; every rerun safe. A local bare repo stands in for
// GitHub and a stub `gh` (test/helpers/gh-stub.mjs) for the GitHub CLI.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
// @ts-ignore
import { ghRepo, MAC_CHECK, MAC_WORKFLOW, parseAuthor, publish, releaseRequired, REQUIRED } from "../core/publish.mjs";
// @ts-ignore
import { findNames, namesRegex, privateNames } from "../core/private-check.mjs";
// @ts-ignore
import { newer } from "../core/publish.mjs";
// @ts-ignore
import { cutRun } from "../core/release.mjs";

const ROOT = path.resolve(__dirname, "..");
// the address is put together at run time (a GitHub no-reply address: not personal, D-noreply)
const AUTHOR = { name: "pubname", email: ["1+pubname", "users.noreply.github.com"].join("@") };
const NOTES = "Features: the dock opens (T1)\nFixes: the tower stands (T2)";
let dir: string, src: string, bare: string, gh: string;
const put = (f: string, v: string) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, v); };
const at = (cwd: string, ...a: string[]) => execFileSync("git", ["-C", cwd, "-c", "user.email=private@example.com", "-c", "user.name=private", "-c", "commit.gpgsign=false", "-c", "tag.gpgsign=false", ...a], { encoding: "utf8" }).trim();
const pub = (...a: string[]) => at(bare, ...a);
const checks = (n: number, list: object[] | "none") => put(`${dir}/checks/${n}.json`, JSON.stringify(list));
const GREEN = [{ name: "Test suite", bucket: "pass", link: "https://x/1" }, { name: "Private-data scan", bucket: "pass", link: "https://x/2" }];
const prs = () => (fs.existsSync(dir + "/prs.json") ? JSON.parse(fs.readFileSync(dir + "/prs.json", "utf8")) : []);
const ghLog = () => (fs.existsSync(dir + "/gh.log") ? fs.readFileSync(dir + "/gh.log", "utf8") : "");
const run = (o: object = {}) => publish({ root: src, tag: "v0.2.0", repo: bare, author: AUTHOR, notes: NOTES, names: ["sample-secret"], work: dir + "/work", gh, title: "proj v0.2.0", ...o });
const env = () => {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_")) e[k] = v;
  return { ...e, RINGMASTER_PROJECT: src, RINGMASTER_STATE: dir + "/state", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_TMP: dir + "/tmp", RINGMASTER_GH: gh };
};

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "t304-"));
  src = dir + "/proj";
  bare = dir + "/public.git";
  // the stub gh (test/helpers/gh-stub.mjs): its state in $dir, every call logged to $dir/gh.log
  gh = dir + "/bin/gh";
  put(gh, `#!/bin/sh\nGH_STUB_DIR='${dir}' GH_STUB_BARE='${bare}' exec node '${ROOT}/test/helpers/gh-stub.mjs' "$@"\n`);
  fs.chmodSync(gh, 0o755);
  // the private project: history the public copy must never carry, then the tagged tree
  fs.mkdirSync(src);
  at(src, "init", "-q", "-b", "main");
  put(src + "/history-only.txt", "a private draft, removed before the tag\n");
  put(src + "/app.js", "console.log('old')\n");
  at(src, "add", "-A"); at(src, "commit", "-q", "-m", "private history");
  fs.rmSync(src + "/history-only.txt");
  put(src + "/app.js", "console.log('v0.2.0')\n");
  put(src + "/bin/run", "#!/bin/sh\necho run\n"); fs.chmodSync(src + "/bin/run", 0o755);
  fs.symlinkSync("app.js", src + "/link.js");
  put(src + "/.gitignore", "build/\nprivate/\n");
  put(src + "/build/kept.txt", "tracked though ignored\n");
  put(src + "/logo.bin", "\u0000binary\n");
  at(src, "add", "-A"); at(src, "add", "-f", "build/kept.txt"); at(src, "commit", "-q", "-m", "the release");
  at(src, "tag", "-a", "v0.2.0", "-m", `v0.2.0\n\n${NOTES}`);
  // main moves on past the tag; untracked files never go
  put(src + "/app.js", "console.log('next')\n"); at(src, "commit", "-q", "-am", "next work");
  put(src + "/private/notes.md", "sample-secret's plan\n");
  // the public repo: one earlier snapshot on main
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", bare]);
  const seed = dir + "/seed";
  execFileSync("git", ["clone", "-q", bare, seed], { stdio: "ignore" });
  at(seed, "symbolic-ref", "HEAD", "refs/heads/main");
  put(seed + "/README.md", "first snapshot\n");
  at(seed, "add", "-A"); at(seed, "commit", "-q", "-m", "first snapshot"); at(seed, "push", "-q", "origin", "main");
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("release publish (T304)", () => {
  it("pushes only release/<v>: the tag's tree as one commit by the public author, and opens a PR to main with the notes", () => {
    const seed = pub("rev-parse", "main");
    const r = run();
    expect(r.hits).toEqual([]);
    expect(r.stage).toBe("opened");
    expect(r.did).toEqual(["pushed v0.2.0's snapshot to release/v0.2.0 on the public repo", "opened v0.2.0's release PR to main: https://github.com/o/n/pull/1"]);
    expect(r.pr).toMatchObject({ number: 1, state: "OPEN", url: "https://github.com/o/n/pull/1" });
    // main never moves, no tag goes up: only the release branch
    expect(pub("rev-parse", "main")).toBe(seed);
    expect(pub("for-each-ref", "--format=%(refname)").split("\n")).toEqual(["refs/heads/main", "refs/heads/release/v0.2.0"]);
    const head = pub("rev-parse", "release/v0.2.0");
    expect(pub("rev-list", "--parents", "-n", "1", head)).toBe(`${head} ${seed}`);
    // the commit holds exactly the tag's tracked tree: modes, the link, the force-added file; nothing untracked
    expect(pub("rev-parse", "release/v0.2.0^{tree}")).toBe(at(src, "rev-parse", "v0.2.0^{tree}"));
    expect(pub("ls-tree", "-r", "--name-only", "release/v0.2.0").split("\n")).toEqual([".gitignore", "app.js", "bin/run", "build/kept.txt", "link.js", "logo.bin"]);
    expect(pub("log", "-1", "--format=%an <%ae>|%cn <%ce>|%s", "release/v0.2.0")).toBe(`pubname <${AUTHOR.email}>|pubname <${AUTHOR.email}>|proj v0.2.0`);
    // none of the private history reached the stand-in: no private commit, no removed file's blob
    for (const c of at(src, "rev-list", "--all").split("\n")) expect(spawnSync("git", ["-C", bare, "cat-file", "-e", c]).status).not.toBe(0);
    const draft = at(src, "rev-parse", "main~2:history-only.txt");
    expect(spawnSync("git", ["-C", bare, "cat-file", "-e", draft]).status).not.toBe(0);
    // the PR: release/v0.2.0 into main, the title, the notes as its body; no release made yet
    expect(prs()).toEqual([expect.objectContaining({ number: 1, state: "OPEN", headRefName: "release/v0.2.0", baseRefName: "main", title: "proj v0.2.0", body: NOTES + "\n" })]);
    expect(ghLog()).toContain("auth status");
    expect(ghLog()).not.toContain("release create");
    expect(ghLog()).not.toContain("pr merge");
    expect(r.binaries).toEqual(["logo.bin"]);
    expect(fs.existsSync(dir + "/work")).toBe(false);
  });

  it("finish on green merges the PR (a merge commit by the public author), tags the merge commit and makes the release", () => {
    const seed = pub("rev-parse", "main");
    run();
    const snap = pub("rev-parse", "release/v0.2.0");
    checks(1, GREEN);
    const r = run({ finish: true });
    expect(r.hits).toEqual([]);
    expect(r.stage).toBe("published");
    expect(r.did).toEqual(["merged v0.2.0's release PR #1 into the public main (its checks passed)", "tagged v0.2.0 on the public main at the merge", "made the GitHub release v0.2.0"]);
    // main: a merge commit on top of the last, its second parent the snapshot; its tree the tag's
    const head = pub("rev-parse", "main");
    expect(pub("rev-list", "--parents", "-n", "1", head)).toBe(`${head} ${seed} ${snap}`);
    expect(pub("rev-parse", "main^{tree}")).toBe(at(src, "rev-parse", "v0.2.0^{tree}"));
    expect(pub("log", "-1", "--format=%ae|%s|%b", "main").trim()).toBe(`${AUTHOR.email}|proj v0.2.0|${NOTES}`);
    // merged only at the head the checks passed on
    expect(fs.readFileSync(dir + "/merge.log", "utf8")).toContain(`--merge --match-head-commit ${snap} --author-email ${AUTHOR.email}`);
    // the tag: annotated, by the public author, with the notes, at the merge commit
    expect(pub("rev-parse", "v0.2.0^{commit}")).toBe(head);
    expect(pub("cat-file", "-t", "v0.2.0")).toBe("tag");
    expect(pub("for-each-ref", "refs/tags/v0.2.0", "--format=%(taggername) %(taggeremail)|%(contents:body)").trim()).toBe(`pubname <${AUTHOR.email}>|${NOTES}`);
    expect(ghLog()).toMatch(/release create v0\.2\.0 --repo \S+ --verify-tag --title v0\.2\.0 --notes-file /);
    expect(fs.readFileSync(dir + "/releases/v0.2.0", "utf8")).toBe(NOTES + "\n");
    expect(fs.existsSync(dir + "/work")).toBe(false);
  });

  it("on pending or red checks merges and tags nothing, and says which", () => {
    run();
    const refs = pub("for-each-ref");
    // no checks reported yet (the workflow hasn't started): pending
    let r = run({ finish: true });
    expect(r).toMatchObject({ stage: "pending", did: [], checks: { state: "pending", pending: ["Test suite", "Private-data scan"] } });
    checks(1, [{ name: "Test suite", bucket: "pending" }, { name: "Private-data scan", bucket: "pass" }]);
    r = run();
    expect(r).toMatchObject({ stage: "pending", did: [], checks: { state: "pending", pending: ["Test suite"] } });
    checks(1, [{ name: "Test suite", bucket: "fail", link: "https://x/run/1" }, { name: "Private-data scan", bucket: "pass" }]);
    r = run({ finish: true });
    expect(r).toMatchObject({ stage: "failed", did: [], pr: { number: 1 }, checks: { state: "fail", failed: [{ name: "Test suite", link: "https://x/run/1" }] } });
    // a cancelled check fails too
    checks(1, [{ name: "Test suite", bucket: "cancel" }, { name: "Private-data scan", bucket: "pass" }]);
    expect(run().stage).toBe("failed");
    expect(pub("for-each-ref")).toBe(refs);
    expect(prs()[0].state).toBe("OPEN");
    expect(ghLog()).not.toMatch(/pr merge|release create/);
  });

  it("macCheck defaults on and disabling it ignores even a reported Mac job on the release PR", () => {
    at(src, "tag", "-d", "v0.2.0");
    put(src + "/" + MAC_WORKFLOW, "name: Mac install\n");
    at(src, "add", MAC_WORKFLOW);
    at(src, "commit", "-q", "-m", "the Mac check");
    at(src, "tag", "v0.2.0");
    expect(releaseRequired(src, "v0.2.0")).toEqual([...REQUIRED, MAC_CHECK]);
    put(src + "/.ringmaster/config.json", JSON.stringify({ macCheck: true }));
    expect(releaseRequired(src, "v0.2.0")).toEqual([...REQUIRED, MAC_CHECK]);
    put(src + "/.ringmaster/config.json", JSON.stringify({ macCheck: false }));
    expect(releaseRequired(src, "v0.2.0")).toEqual(["Test suite", "Private-data scan"]);
    run();
    checks(1, [GREEN[0], { name: MAC_CHECK, bucket: "fail" }]);
    expect(run({ finish: true })).toMatchObject({ stage: "pending", checks: { pending: ["Private-data scan"] } });
    checks(1, [...GREEN, { name: MAC_CHECK, bucket: "pending" }]);
    expect(run({ finish: true }).stage).toBe("published");
  });

  it("waits for the Mac install check too when the version holds its workflow, and a failed one stops the merge (T398)", () => {
    // v0.2.0 again, with .github/workflows/mac-install.yml in its tree
    at(src, "tag", "-d", "v0.2.0");
    put(src + "/" + MAC_WORKFLOW, "name: Mac install\n");
    at(src, "add", "-A"); at(src, "commit", "-q", "-m", "the Mac check");
    at(src, "tag", "-a", "v0.2.0", "-m", `v0.2.0\n\n${NOTES}`);
    run();
    const refs = pub("for-each-ref");
    let r = run({ finish: true });
    expect(r).toMatchObject({ stage: "pending", checks: { pending: ["Test suite", "Private-data scan", MAC_CHECK] } });
    // the other two green isn't enough: the Mac's still to come (not reported yet, or running)
    checks(1, GREEN);
    expect(run({ finish: true })).toMatchObject({ stage: "pending", did: [], checks: { state: "pending", pending: [MAC_CHECK] } });
    checks(1, [...GREEN, { name: MAC_CHECK, bucket: "pending", link: "https://x/mac/1" }]);
    expect(run({ finish: true })).toMatchObject({ stage: "pending", checks: { pending: [MAC_CHECK] } });
    // failed: nothing merged or tagged, the check named with its link
    checks(1, [...GREEN, { name: MAC_CHECK, bucket: "fail", link: "https://x/mac/1" }]);
    r = run({ finish: true });
    expect(r).toMatchObject({ stage: "failed", did: [], checks: { state: "fail", failed: [{ name: MAC_CHECK, link: "https://x/mac/1" }] } });
    // skipped (a private repo's run) isn't passed either
    checks(1, [...GREEN, { name: MAC_CHECK, bucket: "skipping" }]);
    expect(run({ finish: true })).toMatchObject({ stage: "pending", checks: { pending: [MAC_CHECK] } });
    expect(pub("for-each-ref")).toBe(refs);
    expect(ghLog()).not.toMatch(/pr merge|release create/);
    // all three green: merged, tagged, released
    checks(1, [...GREEN, { name: MAC_CHECK, bucket: "pass", link: "https://x/mac/1" }]);
    expect(run({ finish: true }).stage).toBe("published");
  });

  it("finish with no PR yet opens nothing; a PR closed unmerged refuses the version", () => {
    const before = pub("for-each-ref");
    expect(() => run({ finish: true })).toThrow(/v0\.2\.0 has no release PR on \S+ yet: `ringmaster release publish v0\.2\.0` opens it/);
    expect(pub("for-each-ref")).toBe(before);
    run();
    const l = prs(); l[0].state = "CLOSED"; fs.writeFileSync(dir + "/prs.json", JSON.stringify(l));
    expect(() => run()).toThrow(/v0\.2\.0's release PR #1 was closed without merging \(https:\/\/github\.com\/o\/n\/pull\/1\): v0\.2\.0 isn't published; its fix goes out in the next version/);
    expect(prs()).toHaveLength(1);
  });

  it("a newer version's PR closes an older one still open (its checks failed), naming the version that supersedes it", () => {
    run();
    checks(1, [{ name: "Test suite", bucket: "fail" }]);
    expect(run().stage).toBe("failed");
    put(src + "/app.js", "console.log('v0.3.0')\n"); at(src, "commit", "-q", "-am", "the fix");
    at(src, "tag", "-a", "v0.3.0", "-m", "v0.3.0\n\nFixes: the suite passes");
    const r = run({ tag: "v0.3.0", notes: "Fixes: the suite passes", title: "proj v0.3.0" });
    expect(r.did).toEqual([
      "pushed v0.3.0's snapshot to release/v0.3.0 on the public repo",
      "opened v0.3.0's release PR to main: https://github.com/o/n/pull/2",
      "closed v0.2.0's release PR #1: superseded by v0.3.0",
    ]);
    expect(prs().map((p: any) => [p.number, p.state])).toEqual([[1, "CLOSED"], [2, "OPEN"]]);
    expect(prs()[0].comment).toBe("Superseded by v0.3.0 (https://github.com/o/n/pull/2): v0.2.0 isn't published; its fixes go out in v0.3.0.");
    expect(pub("for-each-ref", "--format=%(refname)").split("\n")).toEqual(["refs/heads/main", "refs/heads/release/v0.3.0"]);
    // the older one stays unpublished
    expect(() => run()).toThrow(/closed without merging/);
  });

  it("when the public main already holds the tag's tree, tags main's head with no PR", () => {
    run(); checks(1, GREEN); run();
    const head = pub("rev-parse", "main");
    at(src, "tag", "-a", "v0.2.1", "v0.2.0^{commit}", "-m", "v0.2.1\n\nthe same tree");
    const r = run({ tag: "v0.2.1" });
    expect(r.did).toEqual(["tagged the public main v0.2.1 (it already held v0.2.1's tree)", "made the GitHub release v0.2.1"]);
    expect(pub("rev-parse", "v0.2.1^{commit}")).toBe(head);
    expect(prs()).toHaveLength(1);
  });

  it("a private name in the snapshot or the notes refuses it, naming the file and line, with nothing pushed", () => {
    put(src + "/docs/guide.md", "# Guide\n\nas Sample Secret does it\n");
    at(src, "add", "-A"); at(src, "commit", "-q", "-m", "guide");
    at(src, "tag", "-f", "-a", "v0.2.0", "-m", "v0.2.0");
    const before = pub("for-each-ref");
    const r = run();
    expect(r.hits).toEqual([{ file: "docs/guide.md", line: 3, text: "as Sample Secret does it" }]);
    expect(r.did).toEqual([]);
    expect(pub("for-each-ref")).toBe(before);
    expect(ghLog()).not.toContain("release create");
    // in the notes, or in a path
    at(src, "tag", "-d", "v0.2.0"); at(src, "rm", "-q", "docs/guide.md"); put(src + "/sample_secret.txt", "x\n");
    at(src, "add", "-A"); at(src, "commit", "-q", "-m", "renamed"); at(src, "tag", "-a", "v0.2.0", "-m", "v0.2.0");
    const r2 = run({ notes: "Features: the SampleSecret import" });
    expect(r2.hits.map((h: any) => `${h.file}:${h.line}`)).toEqual(["sample_secret.txt:0", "(the release notes):1"]);
    expect(pub("for-each-ref")).toBe(before);
  });

  it("a name in a binary file's raw bytes or a link's target refuses it; changed binaries are listed in --dry", () => {
    put(src + "/docs/shot.png", "\u0089PNG\u0000\u0000tEXtComment\u0000made for Sample-Secret\u0000");
    fs.symlinkSync("../sample_secret/notes.md", src + "/docs/notes.md");
    at(src, "add", "-A"); at(src, "commit", "-q", "-m", "shots"); at(src, "tag", "-f", "-a", "v0.2.0", "-m", "v0.2.0");
    const logged: string[] = [];
    const r = run({ dry: true, log: (l: string) => logged.push(l) });
    expect(r.hits).toEqual([
      { file: "docs/notes.md", line: 0, text: "(its link target: ../sample_secret/notes.md)" },
      { file: "docs/shot.png", line: 0, text: expect.stringMatching(/^\(binary: "Sample-Secret" at byte \d+\)$/) },
    ]);
    expect(r.binaries).toEqual(["docs/shot.png", "logo.bin"]);
    expect(logged.join("\n")).toContain("binary files new or changed since the last public snapshot (look at them): docs/shot.png, logo.bin");
  });

  it("refuses a version older than one the public repo has, on its head or anywhere, with nothing pushed", () => {
    run(); checks(1, GREEN); run();
    const refs = pub("for-each-ref");
    at(src, "tag", "-a", "v0.1.9", "v0.2.0^{commit}", "-m", "v0.1.9");
    expect(() => run({ tag: "v0.1.9" })).toThrow(/the public repo already has v0\.2\.0, newer than v0\.1\.9: the public code never goes back a version/);
    // a newer tag off the head counts too (v0.10.0 > v0.9.0 by number, not by text)
    const seed = dir + "/seed";
    at(seed, "fetch", "-q", "origin"); at(seed, "tag", "v0.10.0", "origin/main~1"); at(seed, "push", "-q", "origin", "v0.10.0");
    at(src, "tag", "-a", "v0.9.0", "v0.2.0^{commit}", "-m", "v0.9.0");
    expect(() => run({ tag: "v0.9.0" })).toThrow(/already has v0\.10\.0, newer than v0\.9\.0/);
    expect(pub("for-each-ref").split("\n").filter(l => !l.endsWith("refs/tags/v0.10.0"))).toEqual(refs.split("\n"));
    expect(ghLog()).not.toMatch(/release create v0\.(1\.9|9\.0)|pr create .*release\/v0\.(1\.9|9\.0)/);
  });

  it("run again at every stage is safe: each run does only what's left", () => {
    // opened, then run again while pending: nothing pushed, no second PR
    run();
    let refs = pub("for-each-ref");
    expect(run()).toMatchObject({ stage: "pending", did: [] });
    expect(pub("for-each-ref")).toBe(refs);
    expect(prs()).toHaveLength(1);
    // the branch pushed but the PR never opened (gh failed): the next run pushes again and opens it
    fs.writeFileSync(dir + "/prs.json", "[]");
    expect(run().did).toEqual(["pushed v0.2.0's snapshot to release/v0.2.0 on the public repo", "opened v0.2.0's release PR to main: https://github.com/o/n/pull/1"]);
    // merged (by hand on GitHub, or a run stopped after the merge): the next run only tags and releases
    checks(1, GREEN);
    execFileSync(gh, ["pr", "merge", "1", "--repo", "o/n", "--merge", "--match-head-commit", pub("rev-parse", "release/v0.2.0")]);
    const merge = pub("rev-parse", "main");
    expect(run().did).toEqual(["tagged v0.2.0 on the public main at PR #1's merge", "made the GitHub release v0.2.0"]);
    expect(pub("rev-parse", "v0.2.0^{commit}")).toBe(merge);
    // all there: nothing
    refs = pub("for-each-ref");
    const calls = ghLog().split("\n").length;
    expect(run()).toEqual({ did: [], hits: [], binaries: [], stage: "published" });
    expect(run({ finish: true })).toEqual({ did: [], hits: [], binaries: [], stage: "published" });
    expect(pub("for-each-ref")).toBe(refs);
    expect(ghLog().split("\n").slice(calls - 1).join("\n")).not.toMatch(/release create|pr merge|pr create/);
    // the release gone (the stub knows a release by its file), the tag still there: only the release
    fs.rmSync(dir + "/releases/v0.2.0");
    expect(run().did).toEqual(["made the GitHub release v0.2.0"]);
    expect(pub("for-each-ref")).toBe(refs);
  });

  it("a merge GitHub refuses (checks not passed by its rules) merges and tags nothing", () => {
    run(); checks(1, GREEN);
    fs.writeFileSync(dir + "/merge-fails", "");
    const refs = pub("for-each-ref");
    expect(() => run()).toThrow(/gh pr merge 1 failed: merge refused/);
    expect(pub("for-each-ref")).toBe(refs);
    fs.rmSync(dir + "/merge-fails");
    expect(run().stage).toBe("published");
  });

  it("both required checks must be reported and passed: only the scan reported (or a passed check of another name) merges nothing", () => {
    run();
    const refs = pub("for-each-ref");
    checks(1, [{ name: "Private-data scan", bucket: "pass" }]);
    expect(run({ finish: true })).toMatchObject({ stage: "pending", checks: { state: "pending", pending: ["Test suite"], failed: [] } });
    checks(1, [{ name: "Private-data scan", bucket: "pass" }, { name: "test suite (fork)", bucket: "pass" }, { name: "Test suite", bucket: "skipping" }]);
    expect(run().checks.pending).toEqual(["Test suite"]);
    expect(pub("for-each-ref")).toBe(refs);
    expect(ghLog()).not.toMatch(/pr merge|release create/);
    checks(1, GREEN);
    expect(run().stage).toBe("published");
  });

  it("merges only the version's own tree: a hand push to release/<v> after the checks merges and tags nothing", () => {
    run(); checks(1, GREEN);
    const w = dir + "/hand";
    execFileSync("git", ["clone", "-q", "--branch", "release/v0.2.0", bare, w], { stdio: "ignore" });
    put(w + "/app.js", "console.log('not the release')\n");
    at(w, "commit", "-q", "-am", "by hand"); at(w, "push", "-q", "origin", "release/v0.2.0");
    const refs = pub("for-each-ref");
    expect(() => run({ finish: true })).toThrow(/release\/v0\.2\.0's head \w+ isn't v0\.2\.0's snapshot .*something was pushed to it by hand\): nothing merged; close PR #1/);
    expect(pub("for-each-ref")).toBe(refs);
    expect(fs.existsSync(dir + "/merge.log")).toBe(false);
    expect(ghLog()).not.toContain("release create");
  });

  it("main moved since the release branch was cut: merges nothing; a merge made anyway (by hand) is never tagged", () => {
    run(); checks(1, GREEN);
    // someone else's commit lands on main after the PR opened: a merge would bring both
    const w = dir + "/other";
    execFileSync("git", ["clone", "-q", "--branch", "main", bare, w], { stdio: "ignore" });
    put(w + "/OTHER.md", "not in v0.2.0\n");
    at(w, "add", "-A"); at(w, "commit", "-q", "-m", "other"); at(w, "push", "-q", "origin", "main");
    const refs = pub("for-each-ref");
    expect(() => run({ finish: true })).toThrow(/the public main moved since release\/v0\.2\.0 was cut from it .*: nothing merged, as the merge wouldn't be v0\.2\.0's tree/);
    expect(pub("for-each-ref")).toBe(refs);
    expect(fs.existsSync(dir + "/merge.log")).toBe(false);
    expect(prs()[0].state).toBe("OPEN");
    // the backstop: merged by hand on GitHub anyway, the merge commit isn't the version's tree, so nothing is tagged
    const head = pub("rev-parse", "release/v0.2.0");
    expect(spawnSync(gh, ["pr", "merge", "1", "--merge", "--match-head-commit", head], { encoding: "utf8" }).status).toBe(0);
    expect(() => run()).toThrow(/on the public main doesn't hold v0\.2\.0's tree .*main moved, or something was pushed by hand\): v0\.2\.0 isn't tagged or released/);
    expect(pub("tag", "-l")).toBe("");
    expect(ghLog()).not.toContain("release create");
  });

  it("gh not signed in, or no such tag: stops before anything is cloned or pushed", () => {
    const before = pub("for-each-ref");
    fs.writeFileSync(dir + "/auth", "1");
    expect(() => run()).toThrow(/gh isn't signed in to GitHub/);
    expect(() => run({ gh: dir + "/bin/no-gh" })).toThrow(/gh isn't installed/);
    fs.writeFileSync(dir + "/auth", "0");
    expect(() => run({ tag: "v9.9.9" })).toThrow(/there's no tag v9\.9\.9/);
    expect(pub("for-each-ref")).toBe(before);
    expect(fs.existsSync(dir + "/work")).toBe(false);
  });

  it("--dry checks the snapshot and pushes nothing", () => {
    const before = pub("for-each-ref");
    const r = run({ dry: true });
    expect(r).toEqual({ did: [], hits: [], binaries: ["logo.bin"], stage: "checked" });
    expect(pub("for-each-ref")).toBe(before);
    expect(ghLog()).toBe("");
  });

  it("goes through every push's check (T306): a stranger's address in the new snapshot refuses it, nothing pushed", () => {
    put(src + "/docs/who.md", `ask ${["someone", "elsewhere.org"].join("@")}\n`);
    at(src, "add", "-A"); at(src, "commit", "-q", "-m", "who"); at(src, "tag", "-f", "-a", "v0.2.0", "-m", "v0.2.0");
    const before = pub("for-each-ref");
    const r = run();
    expect(r.hits).toEqual([{ file: "docs/who.md", line: 1, text: expect.stringMatching(/^email "someone@elsewhere\.org": ask /) }]);
    expect(pub("for-each-ref")).toBe(before);
    expect(ghLog()).not.toContain("release create");
  });

  it("replaces older public watches and preserves newer records through publication", () => {
    put(src + "/.ringmaster/config.json", JSON.stringify({ name: "proj", publicRepo: bare, publicAuthor: `pubname <${AUTHOR.email}>` }));
    const file = dir + "/state/publishing.json";
    const later = { repo: bare, pr: 27, required: REQUIRED };
    put(file, JSON.stringify({ "v0.1.0": { repo: bare, pr: 25 }, "v0.10.0": later }));
    const publishVersion = () => execFileSync("node", [ROOT + "/core/release.mjs", "publish", "v0.2.0"], { cwd: src, encoding: "utf8", env: env() });
    publishVersion();
    expect(JSON.parse(fs.readFileSync(file, "utf8"))).toEqual({ "v0.2.0": expect.objectContaining({ pr: 1 }), "v0.10.0": later });
    checks(1, GREEN);
    publishVersion();
    expect(JSON.parse(fs.readFileSync(file, "utf8"))).toEqual({ "v0.10.0": later });
  });

  it("the CLI: notes from the tag, names from the machine config, author from the config; a hit exits 2", () => {
    put(src + "/.ringmaster/config.json", JSON.stringify({ name: "proj", publicRepo: bare, publicAuthor: `pubname <${AUTHOR.email}>` }));
    // (not src itself: every push's check, T306, would refuse the publish commit's own title, "proj v0.3.0", as it names a
    // registered project that isn't levain or ringmaster)
    put(dir + "/machine.json", JSON.stringify({ projects: [dir + "/sample-secret", dir + "/levain-ds"] }));
    put(dir + "/sample-secret/.ringmaster/config.json", JSON.stringify({ name: "sample-secret", pmName: "pm-codeword" }));
    put(src + "/x.md", "the codeword\n");
    at(src, "add", "-f", "x.md"); at(src, "commit", "-q", "-m", "x"); at(src, "tag", "-f", "-a", "v0.3.0", "-m", `v0.3.0\n\n${NOTES}`);
    const cli = (...a: string[]) => spawnSync("node", [ROOT + "/core/release.mjs", "publish", ...a], { cwd: src, encoding: "utf8", env: env() });
    let r = cli("v0.3.0");
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("x.md:1: the codeword");
    expect(r.stderr).toContain("v0.3.0 not published: 1 mention of a private project");
    at(src, "rm", "-q", "x.md"); at(src, "commit", "-q", "-m", "gone"); at(src, "tag", "-f", "-a", "v0.3.0", "-m", `v0.3.0\n\n${NOTES}`);
    // the first run opens the PR, and the check-in watches it (STATE/publishing.json)
    const watch = () => JSON.parse(fs.readFileSync(dir + "/state/publishing.json", "utf8"));
    r = cli("v0.3.0");
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("pushed v0.3.0's snapshot to release/v0.3.0 on the public repo");
    expect(r.stdout).toContain("the check-in tells you when they finish, then `ringmaster release publish v0.3.0 --finish` merges, tags and releases it");
    // with the checks publish waits for (T398): this tag has no Mac workflow, so the two
    expect(watch()).toEqual({ "v0.3.0": { repo: bare, pr: 1, url: "https://github.com/o/n/pull/1", at: expect.any(String), required: REQUIRED } });
    // pending: exit 0, says so
    r = cli("v0.3.0", "--finish");
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("PR #1's checks haven't passed yet (waiting on Test suite, Private-data scan)");
    // red: exit 2, names the failed check, nothing merged
    checks(1, [{ name: "Test suite", bucket: "fail", link: "https://x/run/9" }]);
    r = cli("v0.3.0", "--finish");
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("failed: Test suite https://x/run/9");
    expect(r.stderr).toContain("v0.3.0 not published: PR #1's checks failed (Test suite; https://github.com/o/n/pull/1). Nothing merged or tagged");
    // The failure reported by the CLI is quiet, but the next job still rings.
    expect(watch()["v0.3.0"]).toMatchObject({ pr: 1, required: REQUIRED, reported: { state: "fail" } });
    const ring = () => execFileSync("node", [ROOT + "/core/checkin.mjs", "--ring"], { cwd: src, encoding: "utf8", env: env() });
    expect(ring()).not.toContain("PR #1's checks failed");
    checks(1, [{ name: "Test suite", bucket: "fail", link: "https://x/run/10" }]);
    expect(ring()).toContain("PR #1's checks failed");
    expect(ring()).not.toContain("PR #1's checks failed");
    // green (its checks run again): merged, tagged, released; no longer watched
    checks(1, GREEN);
    r = cli("v0.3.0", "--finish");
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("merged v0.3.0's release PR #1 into the public main");
    expect(fs.readFileSync(dir + "/releases/v0.3.0", "utf8")).toBe(NOTES + "\n");
    expect(pub("log", "-1", "--format=%ae|%s", "main")).toBe(`${AUTHOR.email}|proj v0.3.0`);
    expect(pub("log", "-1", "--format=%an|%s", "main^2")).toBe("pubname|proj v0.3.0");
    expect(fs.existsSync(dir + "/state/publishing.json")).toBe(false);
    r = cli("v0.3.0");
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("already published");
  });

  it("the CLI without publicAuthor or publicRepo says which is missing", () => {
    put(src + "/.ringmaster/config.json", JSON.stringify({ name: "proj" }));
    const cli = () => spawnSync("node", [ROOT + "/core/release.mjs", "publish", "v0.2.0"], { cwd: src, encoding: "utf8", env: env() });
    expect(cli().stderr).toContain('no public repository ("publicRepo"');
    put(src + "/.ringmaster/config.json", JSON.stringify({ name: "proj", publicRepo: bare }));
    expect(cli().stderr).toContain("publicAuthor should read");
  });
});

describe("the Cut item's tag command (T304)", () => {
  it("ends with release publish when the project has a public repo, and not otherwise", () => {
    const v = { version: "v0.2.0", items: ["T1"], status: "ready" };
    const lines = [{ text: "the dock opens (T1)", release: null }];
    put(src + "/.ringmaster/config.json", JSON.stringify({ name: "proj" }));
    expect(cutRun(v, lines, src).commands[0]).not.toContain("release publish");
    put(src + "/.ringmaster/config.json", JSON.stringify({ name: "proj", publicRepo: bare }));
    expect(cutRun(v, lines, src).commands[0]).toMatch(/push origin v0\.2\.0; fi && RINGMASTER_PROJECT='[^']+\/proj' ringmaster release publish v0\.2\.0$/);
  });
});

describe("the private-names check (T249, core/private-check.mjs)", () => {
  it("names each project by its name, folder and PM, leaving levain and ringmaster out", () => {
    expect(privateNames([
      { name: "codename", project: "/p/sample-game", pmName: "pm-codename" },
      { name: "levain", project: "/p/levain-ds", pmName: "pm-levain" },
      { name: "ringmaster", project: "/p/ringmaster", pmName: "pm-ringmaster" },
    ], ["Other Thing"])).toEqual(["codename", "sample-game", "other thing"]);
  });
  it("matches any case and any join", () => {
    const re = namesRegex(["sample-game"]);
    for (const s of ["sample-game", "Sample Game", "samplegame", "SAMPLE_GAME", "sample.game"]) expect(re.test(s)).toBe(true);
    expect(re.test("a sample of the game")).toBe(false);
    expect(namesRegex([])).toBe(null);
    expect(findNames(dir, [])).toEqual([]);
  });
  it("compares versions by number", () => {
    expect(newer("v0.10.0", "v0.9.3")).toBe(true);
    expect(newer("v0.2.0", "v0.2.0")).toBe(false);
    expect(newer("v1.0.0", "v0.99.99")).toBe(true);
    expect(newer("latest", "v0.1.0")).toBe(false);
  });
  it("reads GitHub URLs and the author", () => {
    for (const u of ["https://github.com/o/n", "https://github.com/o/n.git", "git@github.com:o/n.git", "ssh://git@github.com/o/n"]) expect(ghRepo(u)).toBe("o/n");
    expect(parseAuthor(`pubname <${AUTHOR.email}>`)).toEqual({ name: "pubname", email: AUTHOR.email });
    expect(() => parseAuthor("pubname")).toThrow(/Name <email>/);
  });
});

describe("the release PR's checks in CI (T309, .github/workflows/release-check.yml)", () => {
  const WF = fs.readFileSync(ROOT + "/.github/workflows/release-check.yml", "utf8");
  const SCAN = fs.readFileSync(ROOT + "/.github/workflows/private-data-scan.yml", "utf8");
  const scan = (cwd: string, base: string, head: string) => spawnSync("node", [ROOT + "/core/release-scan.mjs", base, head], { cwd, encoding: "utf8", env: { PATH: process.env.PATH ?? "", HOME: dir } });

  it("runs on a pull request to main: the suite (frozen install, pnpm test in parts) and the scan of what the PR brings", () => {
    expect(WF).toMatch(/^on:\n  pull_request:\n    branches: \[main\]\n/m);
    expect(WF).toContain("permissions:\n  contents: read");
    // the scan is its own workflow, run from main's copy (T486, D-T486scan)
    expect(SCAN).toContain("name: Private-data scan");
    expect(WF).toContain("name: Test suite");
    expect(WF).toContain("pnpm install --frozen-lockfile");
    expect(WF).toContain("pnpm --dir board install --frozen-lockfile");
    // T1012: parts side by side, each file in one of them; "Test suite" passes only when every part did, and is never skipped
    expect(WF).toContain("run: pnpm test --shard=${{ matrix.part }}/${{ strategy.job-total }}\n");
    const parts = /^        part: \[(.*)\]$/m.exec(WF)![1]!.split(", ").map(Number);
    expect(parts).toEqual(parts.map((_, i) => i + 1));
    const suite = /\n  suite:\n([\s\S]*)$/.exec(WF)![1]!;
    expect(suite).toContain("needs: suite-part\n    if: ${{ always() && !github.event.repository.private }}\n");
    expect(suite).toContain("PARTS: ${{ needs.suite-part.result }}");
    expect(suite).toContain('[ "$PARTS" = success ]');
    expect(SCAN).toContain('run: node core/release-scan.mjs "$BASE" "$HEAD"');
    expect(SCAN).toContain("BASE: ${{ github.event.pull_request.base.sha }}");
    expect(SCAN).toContain("HEAD: ${{ github.event.pull_request.head.sha }}");
    // the scan needs main's history to tell what the PR brings
    expect(SCAN).toMatch(/name: Private-data scan[\s\S]*?fetch-depth: 0[\s\S]*?release-scan/);
    // the jobs' names are the checks publish requires (and main's protection)
    expect(REQUIRED).toEqual(["Test suite", "Private-data scan"]);
    expect(WF).toContain("    name: Test suite\n");
    expect(SCAN).toContain("    name: Private-data scan\n");
  });

  it("the Mac install runs on a PR to main too, under the job name a release requires (T398)", () => {
    const MAC = fs.readFileSync(ROOT + "/" + MAC_WORKFLOW, "utf8");
    expect(MAC).toMatch(/^on:\n  push:\n    branches: \[main\]\n  pull_request:\n    branches: \[main\]\n  workflow_dispatch:\n/m);
    expect(MAC).toContain(`    name: ${MAC_CHECK}\n`);
    expect(MAC_CHECK).toBe("A new Mac user installs Ringmaster");
  });

  it("pins every action to a full commit, its version in a comment", () => {
    const uses = (WF + "\n" + SCAN).split("\n").filter(l => /^\s*(- )?uses:/.test(l));
    expect(uses.length).toBe(7);
    for (const l of uses) expect(l).toMatch(/uses: [\w.-]+\/[\w.-]+@[0-9a-f]{40} # v\d+\.\d+\.\d+$/);
  });

  it("the scan fails on a planted secret or a stranger's address in what the PR brings, and passes a clean one", () => {
    // a public repo's main, then a release branch on it (the scan runs from this checkout's core/, as CI runs the PR's own)
    const repo = dir + "/ci";
    fs.mkdirSync(repo);
    at(repo, "init", "-q", "-b", "main");
    put(repo + "/.ringmaster/config.json", JSON.stringify({ name: "proj", publicAuthor: `pubname <${AUTHOR.email}>` }));
    // an old secret already on main isn't what this PR brings
    put(repo + "/old.env", `API_KEY=${["k3y", "Old9", "Value7"].join("")}\n`);
    at(repo, "add", "-A"); at(repo, "commit", "-q", "-m", "the last release");
    const base = at(repo, "rev-parse", "HEAD");
    put(repo + "/app.js", `// by pubname <${AUTHOR.email}>\nconsole.log('clean')\n`);
    at(repo, "add", "-A"); at(repo, "commit", "-q", "-m", "proj v0.2.0", "--author", `pubname <${AUTHOR.email}>`);
    let r = scan(repo, base, at(repo, "rev-parse", "HEAD"));
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("holds no keys, secrets or strangers' addresses");
    // a planted key (put together at run time, so this file holds none)
    const key = ["AKIA", "Q3EGRIT7NBX5ZL2M"].join("");
    // (it is an AWS key and an .env secret both: 3 hits with the address)
    put(repo + "/deploy.sh", `export AWS_ACCESS_KEY_ID=${key}\n`);
    put(repo + "/docs/who.md", `ask ${["someone", "elsewhere.org"].join("@")}\n`);
    at(repo, "add", "-A"); at(repo, "commit", "-q", "-m", "oops", "--author", `pubname <${AUTHOR.email}>`);
    r = scan(repo, base, at(repo, "rev-parse", "HEAD"));
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("release scan (T309): 3 private things in this release; don't merge it");
    expect(r.stderr).toMatch(/deploy\.sh:1: AWS access key: export AWS_ACCESS_KEY_ID=\*\*\*\*/);
    expect(r.stderr).not.toContain(key);
    expect(r.stderr).toContain(`docs/who.md:1: email "someone@elsewhere.org"`);
    // the config's pushAllow lets a deliberate one through
    put(repo + "/.ringmaster/config.json", JSON.stringify({ name: "proj", publicAuthor: `pubname <${AUTHOR.email}>`, pushAllow: ["docs/who.md", "deploy.sh"] }));
    at(repo, "add", "-A"); at(repo, "commit", "-q", "-m", "allow", "--author", `pubname <${AUTHOR.email}>`);
    expect(scan(repo, base, at(repo, "rev-parse", "HEAD")).status).toBe(0);
    // a scan that can't run fails
    r = scan(repo, base, "0123456789abcdef0123456789abcdef01234567");
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("couldn't run");
  });
});

describe("the check-in on a release PR (T309)", () => {
  it("rings once when its checks pass or fail, and not while they're pending", () => {
    const state = dir + "/state";
    put(src + "/.ringmaster/config.json", JSON.stringify({ name: "proj", dataDir: ".ringmaster" }));
    put(src + "/.ringmaster/team-status.json", JSON.stringify({ updated: new Date().toISOString(), people: [{ who: "PM" }], done: [] }));
    put(src + "/.ringmaster/decisions-answers.json", "{}");
    put(state + "/publishing.json", JSON.stringify({ "v0.2.0": { repo: bare, pr: 1, url: "https://github.com/o/n/pull/1", at: "2026-11-28T00:00:00Z" } }));
    const checkin = (...a: string[]) => spawnSync("node", [ROOT + "/core/checkin.mjs", ...a], { cwd: src, encoding: "utf8", env: env() }).stdout.trim().split("\n").filter(l => !l.startsWith("new: ")).join("\n");
    checkin();
    checks(1, [{ name: "Test suite", bucket: "pending" }]);
    expect(checkin("--ring")).toBe("");
    checks(1, GREEN);
    expect(checkin("--ring")).toBe("release v0.2.0: PR #1's checks passed: run `ringmaster release publish v0.2.0 --finish` to merge, tag and release it\nringmaster guide release");
    expect(checkin("--ring")).toBe("");
    // gh failing says nothing new: the passed state stands, and gh back again doesn't ring it twice
    put(dir + "/checks/1.json", "broken");
    expect(checkin("--ring")).toBe("");
    checks(1, GREEN);
    expect(checkin("--ring")).toBe("");
    // A failure stays watched across a GitHub error until the retry passes.
    put(state + "/publishing.json", JSON.stringify({ "v0.3.0": { repo: bare, pr: 2, url: "https://github.com/o/n/pull/2", at: "2026-11-28T00:00:00Z" } }));
    checks(2, [{ name: "Test suite", bucket: "fail" }, { name: "Private-data scan", bucket: "pass" }]);
    expect(checkin("--ring")).toBe("release v0.3.0: PR #2's checks failed (Test suite; https://github.com/o/n/pull/2): nothing merged or tagged; tell the designer\nringmaster guide release");
    expect(fs.existsSync(state + "/publishing.json")).toBe(true);
    put(dir + "/checks/2.json", "broken");
    expect(checkin("--ring")).toBe("");
    checks(2, GREEN);
    expect(checkin("--ring")).toContain("PR #2's checks passed");
    expect(checkin("--ring")).toBe("");
    // a failed Mac install (T398) is named the same way, with the PR's link (its page links the run)
    put(state + "/publishing.json", JSON.stringify({ "v0.4.0": { repo: bare, pr: 3, url: "https://github.com/o/n/pull/3", at: "2026-12-01T00:00:00Z" } }));
    checks(3, [...GREEN, { name: MAC_CHECK, bucket: "fail", link: "https://x/mac/3" }]);
    expect(checkin("--ring")).toBe(`release v0.4.0: PR #3's checks failed (${MAC_CHECK}; https://github.com/o/n/pull/3): nothing merged or tagged; tell the designer\nringmaster guide release`);
    // a release whose publish waits for the Mac check (its stored `required`) doesn't ring "passed" on the two alone:
    // the Mac job not listed yet is pending, so the ring waits for it (else it rings once, early, and never again)
    put(state + "/publishing.json", JSON.stringify({ "v0.5.0": { repo: bare, pr: 4, url: "https://github.com/o/n/pull/4", at: "2026-12-01T00:00:00Z", required: [...REQUIRED, MAC_CHECK] } }));
    checks(4, GREEN);
    expect(checkin("--ring")).toBe("");
    checks(4, [...GREEN, { name: MAC_CHECK, bucket: "pending" }]);
    expect(checkin("--ring")).toBe("");
    checks(4, [...GREEN, { name: MAC_CHECK, bucket: "pass" }]);
    expect(checkin("--ring")).toBe("release v0.5.0: PR #4's checks passed: run `ringmaster release publish v0.5.0 --finish` to merge, tag and release it\nringmaster guide release");
    expect(checkin("--ring")).toBe("");
    // and one stored before T398 (no `required`) keeps the two
    put(state + "/publishing.json", JSON.stringify({ "v0.6.0": { repo: bare, pr: 5, url: "https://github.com/o/n/pull/5", at: "2026-12-01T00:00:00Z" } }));
    checks(5, GREEN);
    expect(checkin("--ring")).toBe("release v0.6.0: PR #5's checks passed: run `ringmaster release publish v0.6.0 --finish` to merge, tag and release it\nringmaster guide release");
    // Disabling the gate also overrides a requirement saved before the switch.
    put(src + "/.ringmaster/config.json", JSON.stringify({ name: "proj", macCheck: false }));
    put(state + "/publishing.json", JSON.stringify({ "v0.7.0": { repo: bare, pr: 6, required: [...REQUIRED, MAC_CHECK] } }));
    checks(6, [...GREEN, { name: MAC_CHECK, bucket: "pending" }]);
    expect(checkin("--ring")).toContain("release v0.7.0: PR #6's checks passed");
  });
});
