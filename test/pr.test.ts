// T321: every merge goes through a checked PR on the project's private dev repository. `ringmaster pr open` pushes the
// branch's head there, opens its PR (or updates the open one) with a body from the briefs and reports, and runs the suite
// in the background, posting its result as the "Test suite" status. A local bare repo stands in for GitHub (reached
// through a url.insteadOf, so the remote's URL is the dev repo's) and a stub `gh` (test/helpers/gh-stub.mjs) for the CLI.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
// @ts-ignore
import { briefTitle, prCheck, prText, section, stuckPrItems, touchedTests } from "../core/pr.mjs";

const ROOT = path.resolve(__dirname, "..");
const CORE = ROOT + "/core";
const DEV = "https://github.com/o/proj-dev";
let dir: string, repo: string, bare: string, gh: string, state: string;

const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === "string" ? v : JSON.stringify(v, null, 2)); };
const read = (f: string) => JSON.parse(fs.readFileSync(f, "utf8"));
const at = (cwd: string, ...a: string[]) => execFileSync("git", ["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const commit = (file: string, body: string, msg: string) => { put(path.join(repo, file), body); at(repo, "add", file); at(repo, "commit", "-qm", msg); };
function env(extra: Record<string, string> = {}) {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && !k.startsWith("HEAVY_") && !k.startsWith("CLAUDE")) e[k] = v;
  return { ...e, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: state, RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_TMP: dir + "/tmp", RINGMASTER_SUITE_ON: "laptop", RINGMASTER_GH: gh, HEAVY_LOCK_DIR: dir + "/locks", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t", ...extra };
}
const prWith = (extra: Record<string, string>, ...a: string[]) => { const r = spawnSync("node", [`${CORE}/pr.mjs`, ...a], { env: env(extra), encoding: "utf8", cwd: repo }); return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim() }; };
const pr = (...a: string[]) => prWith({}, ...a);
const stubPrs = () => (fs.existsSync(dir + "/prs.json") ? read(dir + "/prs.json") : []);
const record = () => read(state + "/prs.json");
const statuses = (sha: string) => (fs.existsSync(`${dir}/statuses/${sha}.json`) ? read(`${dir}/statuses/${sha}.json`) : []);
const events = () => fs.readFileSync(repo + "/.ringmaster/metrics/events.jsonl", "utf8").trim().split("\n").map(l => JSON.parse(l));
/** Waits (up to 30s) for the background suite to end: its record and its status posted. */
async function suiteEnds(branch: string) {
  for (let i = 0; i < 300; i++) {
    // the record ends before the status is posted: the run's last line says it's all done
    const s = record()[branch]?.suite;
    if (s && s.state !== "running" && fs.existsSync(s.log) && /^pr suite: \S+ (at [0-9a-f]{10}: |moved on)/m.test(fs.readFileSync(s.log, "utf8"))) return s;
    await new Promise(r => setTimeout(r, 100));
  }
  throw new Error("the suite never ended");
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "t321-"));
  repo = dir + "/proj"; bare = dir + "/dev.git"; state = dir + "/state";
  gh = dir + "/bin/gh";
  put(gh, `#!/bin/sh\nGH_STUB_DIR='${dir}' GH_STUB_BARE='${bare}' exec node '${ROOT}/test/helpers/gh-stub.mjs' "$@"\n`);
  fs.chmodSync(gh, 0o755);
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", bare]);
  fs.mkdirSync(repo);
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  put(repo + "/.gitignore", ".ringmaster/\n");
  commit("app.txt", "one\n", "start");
  // the dev remote's URL is GitHub's; git sends it to the bare repo
  at(repo, "remote", "add", "dev", DEV);
  at(repo, "config", `url.${bare}.insteadOf`, DEV);
  at(repo, "push", "-q", "dev", "main");
  put(repo + "/.ringmaster/config.json", { name: "proj", dataDir: ".ringmaster", suite: "true", devRemote: DEV, suiteOncePerCard: false });
  put(repo + "/.ringmaster/tasks/T50-dock.md", "# T50: the dock opens\n\nTarget: the dock opens on a tap.\n\n## Steps\n\n1. build it\n\nDone = the dock opens; tests green.\n");
  put(repo + "/.ringmaster/tasks/reports/T50.md", "# T50 report\n\nThe dock opens. 3 tests added, all green.\n");
  put(dir + "/machine.json", {});
  at(repo, "checkout", "-qb", "feature/t50-dock");
  commit("dock.txt", "dock\n", "T50 step 1: the dock");
  at(repo, "checkout", "-q", "main");
});
// a background suite's process can still be writing its log as its record ends: retried
afterEach(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

describe("pr open (T321)", () => {
  it("pushes the head to the dev repo, opens one PR with the brief and report, and posts the suite's result as 'Test suite'", async () => {
    const sha = at(repo, "rev-parse", "feature/t50-dock");
    const r = pr("open", "feature/t50-dock");
    expect(r.code, r.err).toBe(0);
    expect(r.out).toContain("pr: #1 opened (https://github.com/o/n/pull/1)");
    expect(at(bare, "rev-parse", "feature/t50-dock")).toBe(sha);
    const [p] = stubPrs();
    expect(p).toMatchObject({ number: 1, state: "OPEN", baseRefName: "main", headRefName: "feature/t50-dock", title: "T50: the dock opens" });
    expect(p.body).toContain("**T50**: the dock opens");
    expect(p.body).toContain("the dock opens on a tap.");
    expect(p.body).toContain("## Done =\n\nthe dock opens; tests green.");
    expect(p.body).toContain("The dock opens. 3 tests added, all green.");
    expect(p.body).toContain("- T50 step 1: the dock");
    expect(record()["feature/t50-dock"]).toMatchObject({ number: 1, head: sha, codes: ["T50"], state: "open", repo: "o/proj-dev" });
    const s = await suiteEnds("feature/t50-dock");
    expect(s).toMatchObject({ head: sha, state: "green" });
    expect(statuses(sha)).toEqual([expect.objectContaining({ context: "Test suite", state: "success" })]);
    expect(events().filter(e => e.kind === "pr")).toEqual([expect.objectContaining({ action: "opened", branch: "feature/t50-dock", number: 1, codes: ["T50"] })]);
  });

  it("a rerun at the same head keeps the passed suite; a new head updates the same PR and runs it again", async () => {
    expect(pr("open", "feature/t50-dock").code).toBe(0);
    await suiteEnds("feature/t50-dock");
    const again = pr("open", "feature/t50-dock");
    expect(again.out).toContain("pr: #1 updated");
    expect(again.out).toContain("suite: passed at this head already");
    at(repo, "checkout", "-q", "feature/t50-dock");
    commit("dock.txt", "dock 2\n", "T50 review 1: the dock's rim");
    const sha2 = at(repo, "rev-parse", "HEAD");
    const r = pr("open", "feature/t50-dock");
    expect(r.out).toContain("pr: #1 updated");
    expect(r.out).toContain("started on the PC");
    expect(stubPrs()).toHaveLength(1);
    expect(stubPrs()[0].body).toContain("- T50 review 1: the dock's rim");
    expect((await suiteEnds("feature/t50-dock")).head).toBe(sha2);
    expect(statuses(sha2)[0].state).toBe("success");
    expect(events().filter(e => e.kind === "pr")).toHaveLength(1);
  });

  it("a suite that ends as a newer head's pr open lands leaves that head's record alone", async () => {
    // while the suite posts its result, a pr open at a newer head takes the record (simulated in gh's status call):
    // the ended suite mustn't write its head and state over it
    const NEWER = "ab".repeat(20);
    put(dir + "/newer.cjs", `const fs = require("fs"), f = ${JSON.stringify(state + "/prs.json")}; const a = JSON.parse(fs.readFileSync(f, "utf8")); a["feature/t50-dock"].suite = { ...a["feature/t50-dock"].suite, head: "${NEWER}", state: "running" }; fs.writeFileSync(f, JSON.stringify(a));`);
    put(gh, `#!/bin/sh\ncase "$*" in *state=success*) node '${dir}/newer.cjs' ;; esac\nGH_STUB_DIR='${dir}' GH_STUB_BARE='${bare}' exec node '${ROOT}/test/helpers/gh-stub.mjs' "$@"\n`);
    expect(pr("open", "feature/t50-dock").code).toBe(0);
    const log = record()["feature/t50-dock"].suite.log;
    for (let i = 0; i < 300 && !(fs.existsSync(log) && /pr suite: feature\/t50-dock at [0-9a-f]{10}: /.test(fs.readFileSync(log, "utf8"))); i++) await new Promise(r => setTimeout(r, 100));
    expect(fs.readFileSync(log, "utf8")).toMatch(/pr suite: feature\/t50-dock at [0-9a-f]{10}: green/);
    expect(record()["feature/t50-dock"].suite).toMatchObject({ head: NEWER, state: "running" });
  });

  it("a failing check posts failure", async () => {
    const c = read(repo + "/.ringmaster/config.json");
    put(repo + "/.ringmaster/config.json", { ...c, fastChecks: "false" });
    const sha = at(repo, "rev-parse", "feature/t50-dock");
    expect(pr("open", "feature/t50-dock").code).toBe(0);
    expect((await suiteEnds("feature/t50-dock")).state).toBe("red");
    expect(statuses(sha)[0].state).toBe("failure");
  });

  it("refuses a branch with nothing new, and a project without a dev remote, naming the fix", () => {
    at(repo, "branch", "feature/t51-empty", "main");
    expect(pr("open", "feature/t51-empty").err).toContain("has nothing main doesn't");
    at(repo, "remote", "remove", "dev");
    expect(pr("open", "feature/t50-dock").err).toContain(`git remote add dev ${DEV}`);
    put(repo + "/.ringmaster/config.json", { name: "proj", dataDir: ".ringmaster" });
    expect(pr("open", "feature/t50-dock").err).toContain(`set "devRemote"`);
    expect(stubPrs()).toEqual([]);
  });

  it("refuses a body holding a secret, pushing nothing", () => {
    put(repo + "/.ringmaster/tasks/reports/T50.md", "the key: ghp_" + "A".repeat(36) + "\n");
    const r = pr("open", "feature/t50-dock");
    expect(r.code).toBe(1);
    expect(r.err).toContain("nothing was pushed");
    expect(r.err).not.toContain("AAAAAAAA");
    expect(() => at(bare, "rev-parse", "-q", "--verify", "feature/t50-dock")).toThrow();
  });

  it("review posts a review comment; close closes it and logs the event", () => {
    expect(pr("open", "feature/t50-dock").code).toBe(0);
    put(dir + "/review.md", "Reviewed: good.\n");
    expect(pr("review", "feature/t50-dock", dir + "/review.md").code).toBe(0);
    expect(fs.readFileSync(dir + "/comments/1", "utf8")).toContain("[review]\nReviewed: good.");
    expect(pr("close", "feature/t50-dock", "--why", "dropped").code).toBe(0);
    expect(stubPrs()[0].state).toBe("CLOSED");
    expect(record()["feature/t50-dock"].state).toBe("closed");
    expect(events().filter(e => e.kind === "pr").map(e => e.action)).toEqual(["opened", "closed"]);
  });
});

describe("pr open at the member's first done, before review (T515)", () => {
  const on = () => put(repo + "/.ringmaster/config.json", { name: "proj", dataDir: ".ringmaster", suite: "true", devRemote: DEV, suiteOncePerCard: true });

  it("opens a branch with no review pass recorded (T487's refusal is gone), and a moved head updates it", async () => {
    on();
    const r = pr("open", "feature/t50-dock");
    expect(r.code, r.err).toBe(0);
    expect(r.out).toContain("pr: #1 opened");
    await suiteEnds("feature/t50-dock");
    at(repo, "checkout", "-q", "feature/t50-dock");
    commit("dock.txt", "dock 2\n", "T50 review 1: the dock's rim");
    const moved = pr("open", "feature/t50-dock");
    expect(moved.code, moved.err).toBe(0);
    expect(moved.out).toContain("pr: #1 updated");
    expect(at(bare, "rev-parse", "feature/t50-dock")).toBe(at(repo, "rev-parse", "HEAD"));
  });

  it("its check is the harness's, never a member's: a slot in pr open's env doesn't get it refused (CodeRabbit on #122)", async () => {
    on();
    const sha = at(repo, "rev-parse", "feature/t50-dock");
    const r = prWith({ RINGMASTER_SLOT: "eng1", RINGMASTER_AGY_NAME: "agy1" }, "open", "feature/t50-dock");
    expect(r.code, r.err).toBe(0);
    const s = await suiteEnds("feature/t50-dock");
    expect(s).toMatchObject({ head: sha, state: "green" });
    expect(fs.readFileSync(s.log, "utf8")).not.toContain("a member doesn't run the whole suite");
  });
});

describe("the PR's check: touched tests, not the whole suite (T515)", () => {
  it("touchedTests: changed test files still there, and tests named for a changed source file", () => {
    const all = ["test/pr.test.ts", "test/pr-merge.test.ts", "test/t486-pr-gaps.test.ts", "test/harness-core-pm-guard.test.ts", "test/prs.test.ts", "test/helpers/gh-stub.mjs", "test/suite.test.ts", "core/pr.mjs"];
    expect(touchedTests(["core/pr.mjs", "core/pm-guard.mjs", "test/suite.test.ts", "test/gone.test.ts", "test/helpers/gh-stub.mjs"], all))
      .toEqual(["test/harness-core-pm-guard.test.ts", "test/pr-merge.test.ts", "test/pr.test.ts", "test/suite.test.ts", "test/t486-pr-gaps.test.ts"]);
    expect(touchedTests(["README.md"], all)).toEqual([]);
  });

  it("touchedTests: a test that names a changed file by its path and reads it (T1036)", () => {
    const text = {
      "test/a.test.ts": 'const sh = fs.readFileSync(ROOT + "/core/team.sh", "utf8");',
      "test/b.test.ts": 'const css = readFileSync("board/src/board.css", "utf8");',
      "test/c.test.ts": "run(`${ROOT}/core/team.sh`);",
      "test/d.test.ts": 'const LIST = ["bin/x", "core/team.sh"];',
    };
    const all = [...Object.keys(text), "core/team.sh", "core/other.sh", "board/src/board.css"];
    expect(touchedTests(["core/team.sh"], all, text)).toEqual(["test/a.test.ts", "test/c.test.ts", "test/d.test.ts"]);
    expect(touchedTests(["board/src/board.css"], all, text)).toEqual(["test/b.test.ts"]);
    expect(touchedTests(["core/other.sh"], all, text)).toEqual([]);
    expect(touchedTests(["core/team.sh"], all)).toEqual([]); // no text given: names alone, as before
  });

  it("touchedTests: an import, part of a longer path, and a root file's name are not a read (T1036)", () => {
    const text = {
      "test/a.test.ts": 'import {\n  x,\n} from "../core/x-lib.mjs";\nimport "../core/x-lib.mjs";\nconst y = await import("../core/x-lib.mjs");\nvi.fn();',
      "test/b.test.ts": 'read("core/x-lib.mjs.bak"); read("score/x-lib.mjs");',
      "test/c.test.ts": 'put("package.json", {});',
    };
    expect(touchedTests(["core/x-lib.mjs", "package.json"], Object.keys(text), text)).toEqual([]);
  });

  it("touchedTests: a test that goes through a folder holding a changed file, told by its line or its comment (T1036)", () => {
    const text = {
      "test/a.test.ts": "const files = fs.readdirSync(`${ROOT}/core`, { recursive: true });",
      "test/b.test.ts": 'for (const f of globSync("../board/src/**/*.css")) read(f);',
      "test/c.test.ts": '  // reads: board/src core/\n  for (const f of walk(src)) read(f);',
      "test/d.test.ts": '// reads: .\nconst files = git("ls-files");',
      "test/e.test.ts": 'fs.readdirSync(dir); // the made-up project\nconst core = "core";',
    };
    const all = Object.keys(text), pick = (f: string) => touchedTests([f], all, text).map((t: string) => t[5]).join("");
    expect(pick("core/board/new.mjs")).toBe("acd");
    expect(pick("board/src/ly1/a.css")).toBe("bcd");
    expect(pick("board/dist.txt")).toBe("d");
    expect(pick("docs/score/a.md")).toBe("d");
  });

  it("touchedTests: a path given in pieces, and a folder with a name put after it (T1036's review)", () => {
    const text = {
      "test/a.test.ts": 'read(path.join(__dirname, "..", "doorbell", "hooks", "bell.ts"));',
      "test/b.test.ts": "const src = (f: string) => read(new URL(`../board/src/ly1/${f}`, import.meta.url));",
      "test/c.test.ts": 'const src = (p: string) => read(new URL("../board/src/" + p, import.meta.url));',
      "test/d.test.ts": 'read(path.join(ROOT, "playbook", "pm", `${topic}.md`));',
      "test/e.test.ts": 'read(path.join(dir, "bell.ts")); put(`${dir}/src/${f}`, "");',
      "test/f.test.ts": 'for (const f of NAMES) read(path.join(ROOT, "ios", "App", f));',
    };
    const all = Object.keys(text), pick = (f: string) => touchedTests([f], all, text).map((t: string) => t[5]).join("");
    expect(pick("doorbell/hooks/bell.ts")).toBe("a");
    expect(pick("board/src/ly1/Board.tsx")).toBe("bc");
    expect(pick("board/src/main.tsx")).toBe("c");
    expect(pick("playbook/pm/looks.md")).toBe("d");
    expect(pick("ios/App/Main.swift")).toBe("f");
    expect(pick("doorbell/hooks/ask.ts")).toBe("");
  });

  it("touchedTests: a path put on a folder constant is told by the comment, which may name a file; the constant alone picks nothing (T1036's review)", () => {
    const text = {
      "test/a.test.ts": '// reads: core/settings\nconst l = read(CORE + "/settings/limits.json");',
      "test/b.test.ts": 'const l = read(CORE + "/settings/limits.json"); node(CORE + "/ask.mjs");',
      "test/c.test.ts": '// reads: board/index.html board/public\nconst html = read(B + "/index.html");',
      "test/d.test.ts": "// reads: site vercel.json\nfor (const f of sources()) read(f);",
    };
    const all = Object.keys(text), pick = (f: string) => touchedTests([f], all, text).map((t: string) => t[5]).join("");
    expect(pick("core/settings/limits.json")).toBe("a");
    expect(pick("core/ask.mjs")).toBe("");
    expect(pick("board/index.html")).toBe("c");
    expect(pick("board/public/icon.png")).toBe("c");
    expect(pick("board/src/main.tsx")).toBe("");
    expect(pick("vercel.json")).toBe("d");
    expect(pick("site/app/globals.css")).toBe("d");
  });

  it("touchedTests: this repo's own tests that read the source are picked for the files they read, not for others (T1036)", () => {
    const names = ["board-screen", "pm-settings", "t813-foryou-bar-hides", "portable"].map(n => `test/${n}.test.ts`);
    const text = Object.fromEntries(names.map(f => [f, fs.readFileSync(`${ROOT}/${f}`, "utf8")]));
    expect(touchedTests(["core/team.sh"], names, text)).toEqual(["test/pm-settings.test.ts", "test/portable.test.ts"]);
    // board-screen by its name (T515), t813 by its text
    expect(touchedTests(["board/src/ly1/board.css"], names, text)).toEqual(["test/board-screen.test.ts", "test/t813-foryou-bar-hides.test.ts"]);
    expect(touchedTests(["core/new-part.mjs"], names, text)).toEqual(["test/portable.test.ts"]);
    expect(touchedTests(["core/board/server.mjs"], names, text)).toEqual(["test/board-screen.test.ts", "test/portable.test.ts"]);
    expect(touchedTests(["docs/unrelated.md", "ios/App.swift"], names, text)).toEqual([]);
  });

  it("prCheck: the suite's own runner with the files, fast checks first; a compound suite needs touchedTests", () => {
    expect(prCheck(["test/a.test.ts", "test/b c.test.ts"], { config: { suite: "pnpm test" }, scripts: { test: "vitest run" } }))
      .toEqual({ cmd: "pnpm exec vitest run test/a.test.ts 'test/b c.test.ts'", words: "2 touched test files" });
    expect(prCheck(["test/a.test.ts"], { config: { suite: "pnpm typecheck && pnpm test:all", touchedTests: "pnpm exec vitest run", fastChecks: "pnpm typecheck" } }))
      .toEqual({ cmd: "pnpm typecheck && pnpm exec vitest run test/a.test.ts", words: "the fast checks and 1 touched test file" });
    expect(prCheck([], { config: { suite: "pnpm test" }, scripts: { test: "vitest run" } })).toEqual({ cmd: "", words: "no touched tests" });
    // never the whole suite (T517: it runs once, in the landing queue)
    expect(prCheck([], { config: { suite: "pnpm typecheck && pnpm test:all" } }).cmd).toBe("");
    // a script with a leading env setting can't take files after `pnpm exec`: no runner, said
    expect(prCheck(["a.test.ts"], { config: { suite: "pnpm test:all" }, scripts: { "test:all": "TEST_ALL=1 vitest run" } }))
      .toEqual({ cmd: "", words: `1 touched test file not run (no runner for touched tests: set "touchedTests" in the config; the landing queue runs the whole suite)` });
    // prTestsCmd: project-supplied dependency-graph selector (e.g. tools/test-changed.mjs or vitest --changed) with {base}
    expect(prCheck([], { config: { fastChecks: "pnpm typecheck", prTestsCmd: "pnpm test:changed {base}" }, base: "abc1234" }))
      .toEqual({ cmd: "pnpm typecheck && pnpm test:changed abc1234", words: "the fast checks and the changed tests" });
    expect(prCheck([], { config: { prTestsCmd: "pnpm exec vitest run --changed {base} --passWithNoTests" } }))
      .toEqual({ cmd: "pnpm exec vitest run --changed main --passWithNoTests", words: "the changed tests" });
  });

  it("prCheck: a change to a file every test leans on (package.json, a lockfile, the vitest config) still runs no whole suite (T517)", () => {
    const config = { suite: "pnpm test", fastChecks: "pnpm typecheck" }, scripts = { test: "vitest run" };
    for (const f of ["package.json", "pnpm-lock.yaml", "vitest.config.mjs"]) {
      const r = prCheck([], { config, scripts, changed: ["core/x.mjs", f] });
      expect(r.cmd, f).toBe("pnpm typecheck");
      expect(r.words, f).toBe("the fast checks");
    }
  });

  it("pr open runs only the touched tests on the PR, and passes at once with none", async () => {
    put(repo + "/.ringmaster/config.json", { name: "proj", dataDir: ".ringmaster", suite: "pnpm test", touchedTests: "sh run.sh", devRemote: DEV });
    at(repo, "checkout", "-q", "feature/t50-dock");
    put(repo + "/run.sh", 'echo "ran $*"\n'); // committed: the check runs the PR's head (T578)
    at(repo, "add", "run.sh");
    commit("dock.test.mjs", "x\n", "T50 step 2: its test");
    const sha = at(repo, "rev-parse", "HEAD");
    at(repo, "checkout", "-q", "main");
    expect(pr("open", "feature/t50-dock").code).toBe(0);
    const s = await suiteEnds("feature/t50-dock");
    expect(s.state).toBe("green");
    expect(fs.readFileSync(s.log, "utf8")).toContain("ran dock.test.mjs");
    expect(statuses(sha)[0]).toMatchObject({ state: "success", description: expect.stringContaining("1 touched test file: passed") });
  });

  it("pr open also runs a test that reads a file the branch changed, told from the test's text at the head (T1036)", async () => {
    put(repo + "/.ringmaster/config.json", { name: "proj", dataDir: ".ringmaster", suite: "pnpm test", touchedTests: "sh run.sh", devRemote: DEV });
    put(repo + "/run.sh", 'echo "ran $*"\n');
    put(repo + "/wording.test.mjs", 'read("src/panel.txt");\n');
    put(repo + "/other.test.mjs", 'read("src/other.txt");\n');
    at(repo, "add", "run.sh", "wording.test.mjs", "other.test.mjs");
    commit("src/panel.txt", "one\n", "the panel and its tests");
    at(repo, "checkout", "-q", "feature/t50-dock");
    at(repo, "merge", "-q", "--no-edit", "main");
    commit("src/panel.txt", "two\n", "T50 step 2: the panel");
    at(repo, "checkout", "-q", "main");
    put(repo + "/wording.test.mjs", "// changed in the folder, not at the head\n");
    expect(pr("open", "feature/t50-dock").code).toBe(0);
    const log = fs.readFileSync((await suiteEnds("feature/t50-dock")).log, "utf8");
    expect(log).toContain("ran wording.test.mjs\n");
    expect(log).not.toContain("other.test.mjs");
  });
});

describe("the PR's text", () => {
  it("takes a brief's title, sections and a report", () => {
    expect(briefTitle("# T321: every merge through a PR\n")).toBe("every merge through a PR");
    expect(section("Target: one\ntwo\n\nDone = three\n", "Target")).toBe("one\ntwo");
    expect(section("## Done =\n\nall green\n\n## Next\n", "Done =")).toBe("all green");
    const t = prText({ codes: ["T1", "T2"], branch: "feature/t1-t2-x", sha: "abcdef1234567", commits: ["T1: a"], files: (c: string) => ({ brief: `# ${c}: thing ${c}\n\nDone = ${c} done\n`, report: "" }) });
    expect(t.title).toBe("T1, T2: thing T1");
    expect(t.body).toContain("### T2\n\nT2 done");
    expect(t.body).toContain("No report yet.");
  });
});

describe("the PR's checks on GitHub (.github/workflows/release-check.yml, T321)", () => {
  it("the private dev repo runs the scan only; the public repo's release PR runs the suite too", () => {
    const yml = fs.readFileSync(ROOT + "/.github/workflows/release-check.yml", "utf8");
    const job = (name: string) => { const m = new RegExp(`\\n  ${name}:\\n([\\s\\S]*?)(?=\\n  [a-z-]+:\\n|$)`).exec(yml); return m?.[1] ?? ""; };
    expect(job("suite")).toContain("name: Test suite");
    expect(job("suite")).toContain("if: ${{ always() && !github.event.repository.private }}");
    expect(job("suite-part")).toContain("if: ${{ !github.event.repository.private }}");
    // the scan is its own workflow, run from main's copy on every PR (T486, D-T486scan)
    // the scan here covers PRs before main holds private-data-scan.yml (T486 round 1); that file is the real one
    expect(job("scan")).toContain("name: Private-data scan");
    expect(job("scan")).not.toContain("if:");
    const scan = fs.readFileSync(ROOT + "/.github/workflows/private-data-scan.yml", "utf8");
    expect(scan).toContain("    name: Private-data scan\n");
    expect(scan).not.toMatch(/^\s+if:/m);
    expect(yml).toMatch(/on:\n  pull_request:\n    branches: \[main\]/);
  });
});

describe("the check-in on a merge PR (T321)", () => {
  it("rings once when its checks pass or fail, and not while they're pending or gh fails", () => {
    put(repo + "/.ringmaster/team-status.json", { updated: new Date().toISOString(), people: [{ who: "PM" }], done: [] });
    put(repo + "/.ringmaster/decisions-answers.json", {});
    put(state + "/prs.json", { "feature/t50-dock": { number: 1, url: "https://github.com/o/n/pull/1", repo: "o/proj-dev", head: "abc", state: "open" } });
    put(dir + "/prs.json", [{ number: 1, state: "OPEN", url: "https://github.com/o/n/pull/1", headRefName: "feature/t50-dock", baseRefName: "main" }]);
    const checkin = (...a: string[]) => spawnSync("node", [CORE + "/checkin.mjs", ...a], { cwd: repo, encoding: "utf8", env: env() }).stdout.trim();
    const checks = (l: object[] | string) => put(dir + "/checks/1.json", l);
    checkin();
    checks([{ name: "Test suite", bucket: "pending" }, { name: "Private-data scan", bucket: "pass" }]);
    expect(checkin("--ring")).toBe("");
    checks([{ name: "Test suite", bucket: "pass" }, { name: "Private-data scan", bucket: "pass" }]);
    expect(checkin("--ring")).toBe("new: pr feature/t50-dock: PR #1's checks passed: it merges on the designer's answer\npr feature/t50-dock: PR #1's checks passed (https://github.com/o/n/pull/1): it merges on the designer's answer\nringmaster guide review");
    expect(record()["feature/t50-dock"].checks.state).toBe("pass");
    expect(checkin("--ring")).toBe("");
    checks("broken");
    expect(checkin("--ring")).toBe("");
    checks([{ name: "Test suite", bucket: "fail" }, { name: "Private-data scan", bucket: "pass" }]);
    expect(checkin("--ring")).toBe("new: pr feature/t50-dock: PR #1's checks failed: back to its member\npr feature/t50-dock: PR #1's checks failed (Test suite; https://github.com/o/n/pull/1): back to its member\nringmaster guide review");
    // a merged PR isn't asked about
    put(state + "/prs.json", { "feature/t50-dock": { ...record()["feature/t50-dock"], state: "merged" } });
    checks([{ name: "Test suite", bucket: "pass" }, { name: "Private-data scan", bucket: "pass" }]);
    expect(checkin("--ring")).toBe("");
  });

  it("rings again when a new head's checks pass after an earlier head passed (T387: PR #42's review-3 head never rang)", () => {
    put(repo + "/.ringmaster/team-status.json", { updated: new Date().toISOString(), people: [{ who: "PM" }], done: [] });
    put(repo + "/.ringmaster/decisions-answers.json", {});
    const rec = (head: string) => put(state + "/prs.json", { "feature/t50-dock": { ...(fs.existsSync(state + "/prs.json") ? record()["feature/t50-dock"] : {}), number: 1, url: "https://github.com/o/n/pull/1", repo: "o/proj-dev", head, state: "open" } });
    rec("abc");
    put(dir + "/prs.json", [{ number: 1, state: "OPEN", url: "https://github.com/o/n/pull/1", headRefName: "feature/t50-dock", baseRefName: "main" }]);
    const checkin = (...a: string[]) => spawnSync("node", [CORE + "/checkin.mjs", ...a], { cwd: repo, encoding: "utf8", env: env() }).stdout.trim();
    const pass = () => put(dir + "/checks/1.json", [{ name: "Test suite", bucket: "pass" }, { name: "Private-data scan", bucket: "pass" }]);
    const line = "pr feature/t50-dock: PR #1's checks passed (https://github.com/o/n/pull/1): it merges on the designer's answer";
    checkin();
    pass();
    expect(checkin("--ring")).toContain(line);
    // the member pushes review fixes: a new head, whose checks pass before any check-in sees them pending
    rec("def");
    expect(checkin("--ring")).toContain(line);
    expect(checkin("--ring")).toBe("");
  });

  it("a snapshot from before T387 (no head) doesn't ring an old pass again", () => {
    put(repo + "/.ringmaster/team-status.json", { updated: new Date().toISOString(), people: [{ who: "PM" }], done: [] });
    put(repo + "/.ringmaster/decisions-answers.json", {});
    put(state + "/prs.json", { "feature/t50-dock": { number: 1, url: "https://github.com/o/n/pull/1", repo: "o/proj-dev", head: "abc", state: "open" } });
    put(dir + "/prs.json", [{ number: 1, state: "OPEN", url: "https://github.com/o/n/pull/1", headRefName: "feature/t50-dock", baseRefName: "main" }]);
    put(dir + "/checks/1.json", [{ name: "Test suite", bucket: "pass" }, { name: "Private-data scan", bucket: "pass" }]);
    const checkin = (...a: string[]) => spawnSync("node", [CORE + "/checkin.mjs", ...a], { cwd: repo, encoding: "utf8", env: env() }).stdout.trim();
    checkin();
    const snap = read(state + "/checkin.json");
    delete snap.pulls["feature/t50-dock"].head;
    put(state + "/checkin.json", snap);
    expect(checkin("--ring")).toBe("");
  });
});

describe("CodeRabbit once per release (T515)", () => {
  const call = (v: string, close = false) => {
    const r = spawnSync("node", ["--input-type=module", "-e", `const m = await import(${JSON.stringify(CORE + "/pr.mjs")}); try { m.releaseReview(${JSON.stringify(v)}, { close: ${close} }); } catch (e) { console.error(e.message); process.exit(1); }`], { env: env(), encoding: "utf8", cwd: repo });
    return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim() };
  };

  it(".coderabbit.yaml has per-PR auto review off", () => {
    // reads: .coderabbit.yaml
    expect(fs.readFileSync(ROOT + "/.coderabbit.yaml", "utf8")).toMatch(/auto_review:(\n\s+#[^\n]*)*\n\s+enabled: false/);
  });

  it("opens the release's diff since the tag before it as one PR, asks for a full review, and records it as a review", () => {
    at(repo, "tag", "v0.1.0");
    at(repo, "merge", "-q", "--no-ff", "-m", "Merge t50-dock: the dock (T50, D1)", "feature/t50-dock");
    const r = call("v0.2.0");
    expect(r.code, r.err).toBe(0);
    expect(r.out).toContain("pr: #1 opened");
    expect(r.out).toContain("asked CodeRabbit for a full review on #1");
    const p = stubPrs()[0];
    expect(p).toMatchObject({ headRefName: "review/v0.2.0", baseRefName: "review/v0.2.0-base", title: "Release review v0.2.0: v0.1.0..main" });
    expect(p.body).toContain("(1 merges)");
    expect(fs.readFileSync(dir + "/comments/1", "utf8")).toContain("@coderabbitai full review");
    expect(at(bare, "rev-parse", "review/v0.2.0-base")).toBe(at(repo, "rev-parse", "v0.1.0"));
    expect(at(bare, "rev-parse", "review/v0.2.0")).toBe(at(repo, "rev-parse", "main"));
    expect(record()["review/v0.2.0"]).toMatchObject({ number: 1, state: "open", review: true, head: at(repo, "rev-parse", "main") });
    // never a stuck PR: nothing merges it
    const passed = { ...record()["review/v0.2.0"], checks: { state: "pass", head: at(repo, "rev-parse", "main"), passedAt: new Date(0).toISOString() } };
    expect(stuckPrItems({ "review/v0.2.0": passed }, { decide: [], look: [] })).toEqual([]);
    const c = call("v0.2.0", true);
    expect(c.code, c.err).toBe(0);
    expect(c.out).toContain("pr: #1 closed");
    expect(stubPrs()[0].state).toBe("CLOSED");
    expect(record()["review/v0.2.0"].state).toBe("closed");
    expect(() => at(bare, "rev-parse", "--verify", "-q", "review/v0.2.0")).toThrow();
  });

  it("refuses with no tag to diff against, or nothing since it", () => {
    expect(call("v0.1.0").err).toContain("no v* tag before v0.1.0");
    at(repo, "tag", "v0.1.0");
    expect(call("v0.2.0").err).toContain("main is at v0.1.0: the release has nothing to review yet");
    expect(call("0.2").err).toContain("usage: ringmaster release review <v>");
  });
});
