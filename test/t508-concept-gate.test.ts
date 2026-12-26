// T508, D-T508save: a public project's concept goes through the normal merge path with Save as the designer's go, and
// a branch that changes its one knowledge/<slug>.md only skips both suite runs (the PR's "Test suite", core/pr.mjs, and
// the one after the merge, core/merge.mjs); its PR and private-data scan still run. Anything else beside it runs the
// suite as usual. A local bare repo stands in for GitHub and test/helpers/gh-stub.mjs for its CLI (as pr-merge.test.ts).
import { execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { conceptOnly } from "../core/knowledge.mjs";

const ROOT = path.resolve(__dirname, "..");
const CORE = ROOT + "/core";
const DEV = "https://github.com/o/proj-dev";
let dir: string, repo: string, bare: string, gh: string, state: string;

const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === "string" ? v : JSON.stringify(v, null, 2)); };
const read = (f: string) => JSON.parse(fs.readFileSync(f, "utf8"));
const data = (rel: string) => path.join(repo, ".ringmaster", rel);
const at = (cwd: string, ...a: string[]) => execFileSync("git", ["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const commit = (file: string, body: string, msg: string) => { put(path.join(repo, file), body); at(repo, "add", file); at(repo, "commit", "-qm", msg); };
function env(extra: Record<string, string> = {}) {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && !k.startsWith("HEAVY_") && !k.startsWith("CLAUDE")) e[k] = v;
  return { ...e, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: state, RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_TMP: dir + "/tmp", RINGMASTER_MERGE_NO_SYNC: "1", RINGMASTER_SUITE_ON: "laptop", RINGMASTER_GH: gh, RINGMASTER_CLAUDE_SESSIONS: dir + "/sessions", SESSIONS_PROBE: dir + "/probe.json", SESSIONS_SYSTEMCTL: "false", HEAVY_LOCK_DIR: dir + "/locks", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t", ...extra };
}
const run = (script: string, args: string[], extra: Record<string, string> = {}) => { const r = spawnSync("node", [`${CORE}/${script}.mjs`, ...args], { env: env(extra), encoding: "utf8", cwd: repo }); return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim() }; };
const head = (ref: string) => at(repo, "rev-parse", ref);
const scan = (bucket: string) => put(`${dir}/checks/1.json`, [{ name: "Private-data scan", bucket, link: "https://x/scan" }]);
const statuses = (sha: string) => { const f = `${dir}/statuses/${sha}.json`; return fs.existsSync(f) ? read(f) : []; };
const prRec = (branch: string) => read(state + "/prs.json")[branch];

const CONCEPT = "---\ntype: mechanic\n---\n\n# The lantern\n\n## What it is\n\nA light you carry.\n\n## Why\n\nThe dark.\n\n## Still open\n\n- Its range\n\n## Changes\n\n- 2026-12-06 · Q1 · created from the Brainstorm\n";
/** The concept as a save writes it: the header takes the title (T939). */
const SAVED = CONCEPT.replace("type: mechanic\n", "type: mechanic\ntitle: \"The lantern\"\n");
/** The designer's Save as the board keeps it (questions.mjs saveConceptDraft). */
const saved = (slug = "the-lantern", id = "Q3") => put(data("concepts.json"), { ...(fs.existsSync(data("concepts.json")) ? read(data("concepts.json")) : {}), [id]: { slug, text: CONCEPT, question: "Q1", at: new Date().toISOString() } });

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "t508g-"));
  repo = dir + "/proj"; bare = dir + "/dev.git"; state = dir + "/state";
  gh = dir + "/bin/gh";
  put(gh, `#!/bin/sh\nGH_STUB_DIR='${dir}' GH_STUB_BARE='${bare}' exec node '${ROOT}/test/helpers/gh-stub.mjs' "$@"\n`);
  fs.chmodSync(gh, 0o755);
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", bare]);
  fs.mkdirSync(repo);
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  put(repo + "/.gitignore", ".ringmaster/\n");
  commit("app.txt", "one\n", "start");
  at(repo, "remote", "add", "dev", DEV);
  at(repo, "config", `url.${bare}.insteadOf`, DEV);
  at(repo, "push", "-q", "dev", "main");
  put(data("config.json"), { name: "proj", dataDir: ".ringmaster", suite: "true", devRemote: DEV, suiteAfter: "every" });
  put(data("decisions.json"), { decide: [], look: [], run: [] });
  put(data("decisions-answers.json"), {});
  put(data("team-status.json"), { updated: new Date().toISOString(), people: [{ who: "PM" }], done: [] });
  put(dir + "/machine.json", { projects: [repo] });
});
// a background suite's process can still be writing its log as its record ends: retried
afterEach(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

describe("conceptOnly (D-T508save)", () => {
  // `git diff --raw` lines: old mode, new mode, old and new blob, status, path
  const raw = (status: string, file: string, mode = "100644") => `:${status === "A" ? "000000" : "100644"} ${status === "D" ? "000000" : mode} 1111111 2222222 ${status}\t${file}`;
  it("is the one knowledge/<slug>.md added or changed as a plain file, and nothing else", () => {
    expect(conceptOnly(raw("A", "knowledge/the-lantern.md") + "\n")).toBe("knowledge/the-lantern.md");
    expect(conceptOnly(raw("M", "knowledge/the-lantern.md"))).toBe("knowledge/the-lantern.md");
    expect(conceptOnly(raw("D", "knowledge/the-lantern.md"))).toBe("");
    expect(conceptOnly(raw("A", "knowledge/the-lantern.md") + "\n" + raw("M", "app.txt"))).toBe("");
    expect(conceptOnly(raw("A", "knowledge/a.md") + "\n" + raw("A", "knowledge/b.md"))).toBe("");
    expect(conceptOnly(raw("A", "docs/the-lantern.md"))).toBe("");
    expect(conceptOnly(raw("A", "knowledge/sub/x.md"))).toBe("");
    expect(conceptOnly(raw("A", "knowledge/x.txt"))).toBe("");
    expect(conceptOnly("")).toBe("");
  });
  it("is never a symlink, an executable or a submodule (r1: a symlink would serve its target)", () => {
    expect(conceptOnly(raw("A", "knowledge/the-lantern.md", "120000"))).toBe("");
    expect(conceptOnly(raw("M", "knowledge/the-lantern.md", "120000"))).toBe("");
    expect(conceptOnly(raw("A", "knowledge/the-lantern.md", "100755"))).toBe("");
    expect(conceptOnly(raw("A", "knowledge/the-lantern.md", "160000"))).toBe("");
    // the old --name-status shape is no longer read
    expect(conceptOnly("A\tknowledge/the-lantern.md")).toBe("");
  });
});

describe("concept save on a public project with a dev repo", () => {
  it("one concept file: a PR with the suite skipped and the scan still required, then merged on Save with no suite after", () => {
    saved();
    // the scan still pending: the branch and PR are made, the merge left for later, nothing on main
    scan("pending");
    const main = head("main");
    let r = run("knowledge", ["save", "proj", "the-lantern"], { RINGMASTER_CONCEPT_WAIT_MS: "0" });
    expect(r.code, r.err).toBe(0);
    const sha = head("knowledge/the-lantern");
    expect(at(repo, "show", `${sha}:knowledge/the-lantern.md`)).toBe(SAVED.trim());
    expect(r.out).toContain(`branch: knowledge/the-lantern at ${sha.slice(0, 10)}: knowledge/the-lantern.md`);
    expect(r.out).toContain("pr: #1 opened");
    expect(r.out).toContain('suite: not run: knowledge/the-lantern changes knowledge/the-lantern.md only (D-T508save); "Test suite" posted passed');
    expect(r.out).toMatch(/merge: .*checks still to pass: Private-data scan.*; run ringmaster merge knowledge\/the-lantern once they pass/);
    expect(statuses(sha)).toEqual([expect.objectContaining({ context: "Test suite", state: "success", description: "a concept only (knowledge/the-lantern.md): no suite, D-T508save" })]);
    expect(prRec("knowledge/the-lantern").suite).toMatchObject({ head: sha, state: "green", skipped: "concept" });
    expect(head("main")).toBe(main);
    expect(read(data("concepts.json")).Q3).toMatchObject({ branch: { name: "knowledge/the-lantern", commit: sha } });
    expect(read(data("concepts.json")).Q3.saved).toBeUndefined();
    // a failed scan refuses the merge, as on any PR
    scan("fail");
    r = run("merge", ["knowledge/the-lantern"]);
    expect(r.err).toContain("failed Private-data scan");
    // the scan passes: concept save again merges it, with no suite after and no done line
    scan("pass");
    r = run("knowledge", ["save", "proj", "the-lantern"], { RINGMASTER_CONCEPT_WAIT_MS: "0" });
    expect(r.code, r.err).toBe(0);
    expect(r.out).toContain("merge: knowledge/the-lantern merged into main at");
    expect(r.out).toContain("suite: not run: the merge changed knowledge/the-lantern.md only (D-T508save)");
    expect(r.out).toContain("done: none for a concept");
    expect(r.out).toContain("pr: main pushed to dev: #1 merged");
    expect(fs.readFileSync(repo + "/knowledge/the-lantern.md", "utf8")).toBe(SAVED);
    expect(at(repo, "log", "-1", "--format=%s", "main")).toBe("Merge knowledge/the-lantern: the concept The lantern (Q3, Q1)");
    expect(read(data("concepts.json")).Q3.saved).toMatchObject({ rel: "knowledge/the-lantern.md", file: repo + "/knowledge/the-lantern.md" });
    expect(read(data("team-status.json")).done).toEqual([]);
    // no suite ran anywhere: no run on main, no PR suite log
    expect(fs.existsSync(state + "/main-suite.json")).toBe(false);
    expect(fs.readdirSync(state).filter(f => f.startsWith("pr-suite-"))).toEqual([]);
  });

  it("a concept file with any other file beside it runs the suite on its PR, and isn't a concept's merge", async () => {
    saved();
    at(repo, "checkout", "-qb", "knowledge/the-lantern");
    commit("knowledge/the-lantern.md", CONCEPT, "Concept the-lantern");
    commit("app.txt", "two\n", "and code");
    at(repo, "checkout", "-q", "main");
    const r = run("pr", ["open", "knowledge/the-lantern"]);
    expect(r.code, r.err).toBe(0);
    expect(r.out).toContain("started on the PC at");
    expect(prRec("knowledge/the-lantern").suite).toMatchObject({ state: expect.stringMatching(/running|green/) });
    expect(prRec("knowledge/the-lantern").suite.skipped).toBeUndefined();
    // the Save names this head, but its diff is more than the concept: refused
    const concepts = read(data("concepts.json"));
    put(data("concepts.json"), { Q3: { ...concepts.Q3, branch: { at: "x", name: "knowledge/the-lantern", commit: head("knowledge/the-lantern") } } });
    scan("pass");
    const m = run("merge", ["knowledge/the-lantern"]);
    expect(m.err).toContain("changes more than knowledge/the-lantern.md");
    await waitSuite("knowledge/the-lantern");
  });

  it("a .md outside knowledge/ runs the suite", async () => {
    at(repo, "checkout", "-qb", "feature/t9-notes");
    commit("docs/notes.md", "# Notes\n", "T9: notes");
    at(repo, "checkout", "-q", "main");
    const r = run("pr", ["open", "feature/t9-notes"]);
    expect(r.code, r.err).toBe(0);
    expect(r.out).toContain("started on the PC at");
    expect(prRec("feature/t9-notes").suite.skipped).toBeUndefined();
    await waitSuite("feature/t9-notes");
  });

  it("a concept branch merges only on its Save, at the Save's head", () => {
    at(repo, "checkout", "-qb", "knowledge/the-lantern");
    commit("knowledge/the-lantern.md", CONCEPT, "Concept the-lantern");
    at(repo, "checkout", "-q", "main");
    let r = run("merge", ["knowledge/the-lantern"]);
    expect(r.err).toContain("no Save waits on knowledge/the-lantern");
    saved();
    put(data("concepts.json"), { Q3: { ...read(data("concepts.json")).Q3, branch: { at: "x", name: "knowledge/the-lantern", commit: "0123456789abcdef0123456789abcdef01234567" } } });
    r = run("merge", ["knowledge/the-lantern"]);
    expect(r.err).toMatch(/is at [0-9a-f]{10}, but no Save is at that head \(Q3 at 0123456789\): run ringmaster concept save again/);
  });

  it("with two Saves on one slug, merges on the one at the head, not the first (r1)", () => {
    at(repo, "checkout", "-qb", "knowledge/the-lantern");
    commit("knowledge/the-lantern.md", CONCEPT, "Concept the-lantern");
    at(repo, "checkout", "-q", "main");
    const sha = head("knowledge/the-lantern");
    saved("the-lantern", "Q3"); saved("the-lantern", "Q7");
    const c = read(data("concepts.json"));
    put(data("concepts.json"), { Q3: { ...c.Q3, branch: { at: "x", name: "knowledge/the-lantern", commit: "0123456789abcdef0123456789abcdef01234567" } }, Q7: { ...c.Q7, branch: { at: "y", name: "knowledge/the-lantern", commit: sha } } });
    scan("pass");
    expect(run("pr", ["open", "knowledge/the-lantern"]).code).toBe(0);
    expect(prRec("knowledge/the-lantern").suite.skipped).toBe("concept");
    const r = run("merge", ["knowledge/the-lantern"]);
    expect(r.code, r.err).toBe(0);
    expect(r.out).toContain(`guard: knowledge/the-lantern is at its Save's head ${sha.slice(0, 10)} (Q7, from Q1)`);
    const after = read(data("concepts.json"));
    expect(after.Q7.saved).toMatchObject({ rel: "knowledge/the-lantern.md" });
    expect(after.Q3.saved).toBeUndefined();
  });

  it("merged by hand after concept save left it waiting: the merge marks it saved, and concept save again makes no second commit (r1)", () => {
    saved();
    scan("pending");
    expect(run("knowledge", ["save", "proj", "the-lantern"], { RINGMASTER_CONCEPT_WAIT_MS: "0" }).code).toBe(0);
    const branch = head("knowledge/the-lantern");
    scan("pass");
    const m = run("merge", ["knowledge/the-lantern"]);
    expect(m.code, m.err).toBe(0);
    const main = head("main");
    expect(read(data("concepts.json")).Q3.saved).toMatchObject({ rel: "knowledge/the-lantern.md", commit: main.slice(0, 10) });
    const r = run("knowledge", ["save", "proj", "the-lantern"], { RINGMASTER_CONCEPT_WAIT_MS: "0" });
    expect(r.code, r.err).toBe(0);
    expect(r.out).toBe(`saved already: knowledge/the-lantern.md at ${main.slice(0, 10)} (Q1)`);
    expect(head("main")).toBe(main);
    expect(head("knowledge/the-lantern")).toBe(branch);
    expect(fs.readFileSync(repo + "/knowledge/the-lantern.md", "utf8")).toBe(SAVED);
    expect(fs.readFileSync(repo + "/knowledge/the-lantern.md", "utf8")).not.toContain("updated from");
  });

  it("a Save whose branch is in main already but not marked is marked saved, with no second commit (r1)", () => {
    saved();
    scan("pass");
    expect(run("knowledge", ["save", "proj", "the-lantern"], { RINGMASTER_CONCEPT_WAIT_MS: "0" }).code).toBe(0);
    const main = head("main");
    // as if the merge hadn't recorded it
    const c = read(data("concepts.json"));
    delete c.Q3.saved;
    put(data("concepts.json"), c);
    const r = run("knowledge", ["save", "proj", "the-lantern"], { RINGMASTER_CONCEPT_WAIT_MS: "0" });
    expect(r.code, r.err).toBe(0);
    expect(r.out).toMatch(/^saved: knowledge\/the-lantern at [0-9a-f]{10} is merged into main already; marked saved$/);
    expect(head("main")).toBe(main);
    expect(read(data("concepts.json")).Q3.saved).toMatchObject({ rel: "knowledge/the-lantern.md" });
  });

  it("a knowledge file alone with no Save at its head is an ordinary branch: its PR runs the suite (r1)", async () => {
    at(repo, "checkout", "-qb", "knowledge/the-lantern");
    commit("knowledge/the-lantern.md", CONCEPT, "Concept the-lantern");
    at(repo, "checkout", "-qb", "feature/t9-lantern", "main");
    commit("knowledge/the-lantern.md", CONCEPT, "T9: the lantern");
    at(repo, "checkout", "-q", "main");
    for (const b of ["knowledge/the-lantern", "feature/t9-lantern"]) {
      const r = run("pr", ["open", b]);
      expect(r.code, r.err).toBe(0);
      expect(r.out).toContain("started on the PC at");
      expect(prRec(b).suite.skipped).toBeUndefined();
      expect(statuses(head(b)).some((x: any) => x.state === "success" && /a concept only/.test(x.description))).toBe(false);
      await waitSuite(b);
    }
  });

  it("a symlink at knowledge/<slug>.md isn't a concept: its PR runs the suite and the merge is refused (r1)", async () => {
    at(repo, "checkout", "-qb", "knowledge/the-lantern");
    fs.mkdirSync(repo + "/knowledge", { recursive: true });
    fs.symlinkSync("../app.txt", repo + "/knowledge/the-lantern.md");
    at(repo, "add", "knowledge/the-lantern.md"); at(repo, "commit", "-qm", "a link");
    at(repo, "checkout", "-q", "main");
    saved();
    put(data("concepts.json"), { Q3: { ...read(data("concepts.json")).Q3, branch: { at: "x", name: "knowledge/the-lantern", commit: head("knowledge/the-lantern") } } });
    const r = run("pr", ["open", "knowledge/the-lantern"]);
    expect(r.code, r.err).toBe(0);
    expect(r.out).toContain("started on the PC at");
    expect(prRec("knowledge/the-lantern").suite.skipped).toBeUndefined();
    scan("pass");
    const m = run("merge", ["knowledge/the-lantern"]);
    expect(m.err).toContain("changes more than knowledge/the-lantern.md");
    await waitSuite("knowledge/the-lantern");
  });
});

describe("concept save on a public project with no dev repo", () => {
  it("merges straight away, with no suite after", () => {
    put(data("config.json"), { name: "proj", dataDir: ".ringmaster", suite: "true", suiteAfter: "every" });
    saved();
    const r = run("knowledge", ["save", "proj", "the-lantern"]);
    expect(r.code, r.err).toBe(0);
    expect(r.out).toContain("merge: knowledge/the-lantern merged into main at");
    expect(r.out).toContain("suite: not run: the merge changed knowledge/the-lantern.md only (D-T508save)");
    expect(fs.readFileSync(repo + "/knowledge/the-lantern.md", "utf8")).toBe(SAVED);
    expect(read(data("concepts.json")).Q3.saved).toMatchObject({ rel: "knowledge/the-lantern.md" });
    expect(fs.existsSync(`${dir}/gh.log`)).toBe(false);
  });
  // T542: the save's merge takes merge.lock, as ringmaster merge and the landing queue do
  it("with the merge lock held by another process, waits, reports the busy lock and merges nothing; free again, it merges", async () => {
    put(data("config.json"), { name: "proj", dataDir: ".ringmaster", suite: "true", suiteAfter: "every" });
    saved();
    fs.mkdirSync(state, { recursive: true });
    // another merge, standing in: holds the lock until its stdin closes
    const holder = spawn("flock", ["-n", `${state}/merge.lock`, "-c", "echo held; read x"], { stdio: ["pipe", "pipe", "inherit"] });
    const gone = new Promise<void>(done => holder.on("exit", () => done()));
    await new Promise<void>((done, fail) => { holder.stdout.once("data", () => done()); holder.on("exit", () => fail(new Error("the holder never took merge.lock"))); });
    const main = head("main");
    try {
      const r = run("knowledge", ["save", "proj", "the-lantern"], { RINGMASTER_LOCK_WAIT: "1" });
      expect(r.code).toBe(1);
      expect(r.err).toBe("concept: ringmaster merge knowledge/the-lantern stopped: the merge lock was busy for 1s (another merge or the landing queue held it): nothing was merged; run it again");
      expect(head("main")).toBe(main);
      expect(fs.existsSync(repo + "/knowledge/the-lantern.md")).toBe(false);
      expect(at(repo, "status", "--porcelain", "--untracked-files=no")).toBe("");
      expect(read(data("concepts.json")).Q3.saved).toBeUndefined();
      expect(read(data("concepts.json")).Q3.error).toContain("the merge lock was busy");
    } finally { holder.stdin.end(); await gone; }
    // the lock free: the same save merges, under the lock's default wait
    const r = run("knowledge", ["save", "proj", "the-lantern"]);
    expect(r.code, r.err).toBe(0);
    expect(r.out).toContain("merge: knowledge/the-lantern merged into main at");
    expect(fs.readFileSync(repo + "/knowledge/the-lantern.md", "utf8")).toBe(SAVED);
    expect(read(data("concepts.json")).Q3.saved).toMatchObject({ rel: "knowledge/the-lantern.md" });
    expect(read(data("concepts.json")).Q3.error).toBeUndefined();
  });
  it("a second save of the slug updates the file on main, keeping its Changes", () => {
    put(data("config.json"), { name: "proj", dataDir: ".ringmaster", suite: "true" });
    saved();
    expect(run("knowledge", ["save", "proj", "the-lantern"]).code).toBe(0);
    put(data("concepts.json"), { ...read(data("concepts.json")), Q7: { slug: "the-lantern", text: CONCEPT.replace("A light you carry.", "A light you carry, and drop.").replace("2026-12-06 · Q1", "2026-12-07 · Q5"), question: "Q5", at: new Date().toISOString() } });
    const r = run("knowledge", ["save", "proj", "the-lantern"]);
    expect(r.code, r.err).toBe(0);
    const text = fs.readFileSync(repo + "/knowledge/the-lantern.md", "utf8");
    expect(text).toContain("A light you carry, and drop.");
    expect(text).toContain("- 2026-12-06 · Q1 · created from the Brainstorm\n- 2026-12-07 · Q5 · updated from the Brainstorm\n");
    expect(at(repo, "ls-tree", "-r", "--name-only", "main", "knowledge")).toBe("knowledge/the-lantern.md");
  });
});

/** A PR's background suite, waited for (its log's last line), so the folder isn't removed under it. */
async function waitSuite(branch: string) {
  for (let i = 0; i < 300; i++) {
    const s = prRec(branch)?.suite;
    if (s && s.state !== "running" && s.log && fs.existsSync(s.log) && /^pr suite: \S+ (at|moved on)/m.test(fs.readFileSync(s.log, "utf8"))) return;
    await new Promise(res => setTimeout(res, 100));
  }
}
