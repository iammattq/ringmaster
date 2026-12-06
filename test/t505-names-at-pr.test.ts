// T505 (D-v0361): the release's private-name check runs at the pull request: `ringmaster pr open` refuses a branch
// that brings a private project's name onto main before pushing anything, and `ringmaster merge` refuses it again
// before merging, each naming file:line; a refusal is a refused event ("pr-private-name"). The project's own names and
// `pushAllow` pass, as in every push's check. A local bare repo stands in for GitHub and a stub `gh` for the CLI (as in
// test/pr-merge.test.ts); the names come from a test machine config, never the real one.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "..");
const CORE = ROOT + "/core";
const DEV = "https://github.com/o/proj-dev";
const BRANCH = "feature/t50-dock";
let dir: string, repo: string, bare: string, gh: string, state: string;

const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === "string" || Buffer.isBuffer(v) ? v : JSON.stringify(v, null, 2)); };
const data = (rel: string) => path.join(repo, ".ringmaster", rel);
const at = (cwd: string, ...a: string[]) => execFileSync("git", ["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const commit = (file: string, body: string | Buffer, msg: string) => { put(path.join(repo, file), body); at(repo, "add", file); at(repo, "commit", "-qm", msg); };
function env() {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && !k.startsWith("HEAVY_") && !k.startsWith("CLAUDE")) e[k] = v;
  return { ...e, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: state, RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_TMP: dir + "/tmp", RINGMASTER_MERGE_NO_SYNC: "1", RINGMASTER_SUITE_ON: "laptop", RINGMASTER_GH: gh, RINGMASTER_CLAUDE_SESSIONS: dir + "/sessions", SESSIONS_PROBE: dir + "/probe.json", SESSIONS_SYSTEMCTL: "false", HEAVY_LOCK_DIR: dir + "/locks", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
}
const run = (script: string, args: string[]) => { const r = spawnSync("node", [`${CORE}/${script}.mjs`, ...args], { env: env(), encoding: "utf8", cwd: repo }); return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim() }; };
const onDev = () => spawnSync("git", ["-C", bare, "rev-parse", "-q", "--verify", `refs/heads/${BRANCH}`]).status === 0;
const refusals = () => { try { return fs.readFileSync(data("metrics/events.jsonl"), "utf8").trim().split("\n").map(l => JSON.parse(l)).filter(e => e.kind === "refused"); } catch { return []; } };
// a project with a public copy: the only kind the check runs in (D-T505scope)
const config = (extra: Record<string, unknown> = {}) => put(data("config.json"), { name: "proj", dataDir: ".ringmaster", suite: "true", devRemote: DEV, suiteOncePerCard: false, publicRepo: "https://github.com/o/proj", ...extra });
/** The branch with `file` (its body) committed on it. */
function onBranch(file: string, body: string | Buffer) {
  at(repo, "checkout", "-q", BRANCH);
  commit(file, body, "T50 step 2: more");
  at(repo, "checkout", "-q", "main");
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "t505-"));
  repo = dir + "/proj"; bare = dir + "/dev.git"; state = dir + "/state";
  gh = dir + "/bin/gh";
  put(gh, `#!/bin/sh\nGH_STUB_DIR='${dir}' GH_STUB_BARE='${bare}' exec node '${ROOT}/test/helpers/gh-stub.mjs' "$@"\n`);
  fs.chmodSync(gh, 0o755);
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", bare]);
  fs.mkdirSync(repo);
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  put(repo + "/.gitignore", ".ringmaster/\n");
  // a name already on main is the release's business, not this branch's
  commit("app.txt", "one\nquokka-works on main already\n", "start");
  at(repo, "remote", "add", "dev", DEV);
  at(repo, "config", `url.${bare}.insteadOf`, DEV);
  at(repo, "push", "-q", "dev", "main");
  config();
  put(data("decisions.json"), { decide: [], look: [], run: [] });
  put(data("decisions-answers.json"), {});
  put(data("team-status.json"), { updated: new Date().toISOString(), people: [{ who: "PM" }], done: [] });
  // this project registered (its own name "proj" is then a machine name) beside another's private name
  put(dir + "/machine.json", { projects: [repo], privateNames: ["quokka-works"] });
  at(repo, "checkout", "-qb", BRANCH);
  commit("dock.txt", "dock\n", "T50 step 1: the dock");
  at(repo, "checkout", "-q", "main");
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

describe("pr open's name check (T505)", () => {
  it("refuses a branch adding a private name, naming file:line, pushing nothing, logging the refusal", () => {
    onBranch("dock.txt", "dock\nas Quokka Works does it\n");
    const r = run("pr", ["open", BRANCH]);
    expect(r.code).toBe(1);
    expect(r.err).toContain("dock.txt:2: as Quokka Works does it");
    expect(r.err).toContain(`${BRANCH} not pushed, no PR opened or updated: 1 mention of a private project`);
    expect(r.err).toContain('"pushAllow" in .ringmaster/config.json');
    expect(r.err).toContain("lets a deliberate exception through here, but the release still refuses it");
    expect(onDev()).toBe(false);
    expect(fs.existsSync(state + "/prs.json")).toBe(false);
    expect(refusals()).toMatchObject([{ kind: "refused", role: "pm", rule: "pr-private-name" }]);
  });

  it("names a new file's path and a binary file's bytes", () => {
    onBranch("docs/quokka_works.txt", "plain\n");
    onBranch("logo.png", Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0]), Buffer.from("tEXtquokka-works")]));
    const r = run("pr", ["open", BRANCH]);
    expect(r.code).toBe(1);
    expect(r.err).toContain("docs/quokka_works.txt: (its path)");
    expect(r.err).toContain('logo.png: (binary: "quokka-works" at byte 11)');
  });

  it("passes a clean branch, and the project's own name in its own repo", () => {
    onBranch("dock.txt", "dock\nproj's own notes\n");
    const r = run("pr", ["open", BRANCH]);
    expect(r.code, r.err).toBe(0);
    expect(r.out).toContain("pr: #1 opened");
    expect(onDev()).toBe(true);
    expect(refusals()).toEqual([]);
  });

  it("lets a pushAllow exception through (a path glob, or a /regex/ on the name found)", () => {
    onBranch("dock.txt", "dock\nquokka-works\n");
    config({ pushAllow: ["/^quokka-works$/"] });
    expect(run("pr", ["open", BRANCH]).code).toBe(0);
    onBranch("fixtures/a.txt", "quokka-works\n");
    config({ pushAllow: ["dock.txt", "fixtures/"] });
    const r = run("pr", ["open", BRANCH]);
    expect(r.code, r.err).toBe(0);
    expect(r.out).toContain("pr: #1 updated");
  });

  it("refuses an update when a later commit adds a name", () => {
    expect(run("pr", ["open", BRANCH]).code).toBe(0);
    const was = at(bare, "rev-parse", BRANCH);
    onBranch("dock.txt", "dock\nquokka-works\n");
    const r = run("pr", ["open", BRANCH]);
    expect(r.code).toBe(1);
    expect(r.err).toContain("dock.txt:2: quokka-works");
    expect(at(bare, "rev-parse", BRANCH)).toBe(was);
  });
});

describe("a project with no public copy (D-T505scope)", () => {
  it("skips the check: pr open and merge pass a private name and log nothing", async () => {
    config({ publicRepo: undefined });
    onBranch("dock.txt", "dock\nquokka-works\n");
    const r = run("pr", ["open", BRANCH]);
    expect(r.code, r.err).toBe(0);
    expect(onDev()).toBe(true);
    // merge without a dev repository (no PR gate): the name check alone would stop it
    config({ publicRepo: undefined, devRemote: undefined });
    put(data("decisions.json"), { decide: [], look: [{ id: "L-T50", title: "The dock (T50)", what: "open it", kind: "feature", branch: BRANCH, verifiedAt: at(repo, "rev-parse", BRANCH).slice(0, 10) }], run: [] });
    put(data("decisions-answers.json"), { "L-T50": "Good" });
    const m = run("merge", [BRANCH, "L-T50"]);
    expect(m.code, m.err).toBe(0);
    expect(at(repo, "merge-base", "--is-ancestor", BRANCH, "main")).toBe("");
    expect(refusals()).toEqual([]);
  });
});

describe("merge's name check (T505)", () => {
  it("refuses a branch adding a private name before merging, naming file:line", () => {
    onBranch("dock.txt", "dock\nquokka-works\n");
    put(data("decisions.json"), { decide: [], look: [{ id: "L-T50", title: "The dock (T50)", what: "open it", kind: "feature", branch: BRANCH, verifiedAt: at(repo, "rev-parse", BRANCH).slice(0, 10) }], run: [] });
    put(data("decisions-answers.json"), { "L-T50": "Good" });
    // the reviewer's pass at the head (T515 round 2: a look merges only a reviewed head)
    put(state + "/reviewed.json", { [BRANCH]: { head: at(repo, "rev-parse", BRANCH), at: new Date().toISOString() } });
    const main = at(repo, "rev-parse", "main");
    const r = run("merge", [BRANCH, "L-T50"]);
    expect(r.code).not.toBe(0);
    expect(r.err).toContain("dock.txt:2: quokka-works");
    expect(r.err).toContain(`${BRANCH} not merged: 1 mention of a private project`);
    expect(at(repo, "rev-parse", "main")).toBe(main);
    expect(refusals()).toMatchObject([{ rule: "pr-private-name" }]);
  });

  it("refuses in plain words, with no stack trace, when the branch has no merge base with main", () => {
    // a branch with no history in common with main: git merge-base fails
    at(repo, "checkout", "-q", "--orphan", "feature/t51-alone");
    at(repo, "rm", "-rqf", ".");
    commit("alone.txt", "alone\n", "T51 step 1: alone");
    at(repo, "checkout", "-q", "main");
    put(data("decisions.json"), { decide: [], look: [{ id: "L-T51", title: "Alone (T51)", what: "open it", kind: "feature", branch: "feature/t51-alone", verifiedAt: at(repo, "rev-parse", "feature/t51-alone").slice(0, 10) }], run: [] });
    put(data("decisions-answers.json"), { "L-T51": "Good" });
    put(state + "/reviewed.json", { "feature/t51-alone": { head: at(repo, "rev-parse", "feature/t51-alone"), at: new Date().toISOString() } });
    const main = at(repo, "rev-parse", "main");
    const r = run("merge", ["feature/t51-alone", "L-T51"]);
    expect(r.code).toBe(1);
    // the checkout check meets the missing base first (the name check's own refusal says the same in its words)
    expect(r.err).toMatch(/guard: (feature\/t51-alone can't be compared with main|the private-name check couldn't run on feature\/t51-alone).*no merge base/);
    expect(r.err).toContain("Nothing was merged");
    expect(r.err).not.toMatch(/^\s+at /m);
    expect(at(repo, "rev-parse", "main")).toBe(main);
    expect(refusals()).toEqual([]);
  });
});
