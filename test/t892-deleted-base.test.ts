// T892 (T889's review): merge's guard took any stacked branch whose base was no longer a branch as not stacked. A stacked
// branch holds its base's commits, so a base deleted before it merged landed with it, approved by nobody. A deleted base
// now counts as merged only when main shows it (core/stack.mjs baseLanded); otherwise the merge, the landing queue's check
// and _ff, ask and looks add stop, naming the base's card. Each test runs the CLI on a two-branch stack.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const CORE = path.resolve(__dirname, "..", "core");
let dir: string, repo: string;

function env() {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && !k.startsWith("HEAVY_") && !k.startsWith("CLAUDE")) e[k] = v;
  const safe = { RINGMASTER_TMP: dir + "/tmp", RINGMASTER_TMP_USAGE: "0,100", RINGMASTER_CLAUDE_SESSIONS: dir + "/sessions", RINGMASTER_CLAUDE_PROJECTS: dir + "/cp", SESSIONS_PROBE: dir + "/probe.json", SESSIONS_SYSTEMCTL: "false", HEAVY_LOCK_DIR: dir + "/locks" };
  return { ...e, ...safe, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: dir + "/state", RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_MERGE_NO_SYNC: "1", RINGMASTER_SUITE_ON: "laptop", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
}
const data = (rel: string) => path.join(repo, ".ringmaster", rel);
function write(file: string, value: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value, null, 2));
}
const git = (...a: string[]) => execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { stdio: "pipe", encoding: "utf8" }).trim();
function commit(file: string, body: string, msg: string) {
  write(path.join(repo, file), body);
  git("add", file);
  git("commit", "-qm", msg);
}
const node = (...args: string[]) => {
  const r = spawnSync("node", args, { env: env(), encoding: "utf8", cwd: repo });
  return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim() };
};
const merge = (...args: string[]) => node(`${CORE}/merge.mjs`, ...args);
const suite = (code: string) => { const r = node("--input-type=module", "-e", `const m = await import(${JSON.stringify(CORE + "/suite.mjs")}); ${code}`); expect(r.code, r.err).toBe(0); return r.out; };
const mains = () => git("log", "--first-parent", "--format=%s", "main").split("\n");
const BASE = "feature/t239-base", TOP = "feature/t238-top";
const config = (more: object = {}) => write(data("config.json"), { name: "proj", dataDir: ".ringmaster", suite: "true", ...more });
const look = (id: string, branch: string) => ({ id, title: `${id} look`, what: "the row", branch, kind: "feature", verifiedAt: git("rev-parse", "--short=10", branch) });
/** Each branch's look, answered Good (or `answers`' words). */
function looks(...of: [string, string, string?][]) {
  write(data("decisions.json"), { decide: [], look: of.map(([id, b]) => look(id, b)), run: [] });
  write(data("decisions-answers.json"), Object.fromEntries(of.map(([id, , a]) => [id, a ?? "Good"])));
}
/** The base merged on its own Good, then its branch deleted. */
function landBase() {
  looks(["L-T239", BASE]);
  const r = merge(BASE, "L-T239");
  expect(r.code, r.err).toBe(0);
}
const drop = (branch = BASE) => git("branch", "-qD", branch);
/** The stacked branch cut from the base as it is now, as `ringmaster team --base` cuts it. */
function stack() {
  git("branch", TOP, BASE);
  git("config", `branch.${TOP}.ringmasterBase`, BASE);
}
function on(branch: string, f: () => void) { git("checkout", "-q", branch); f(); git("checkout", "-q", "main"); }
const top = () => on(TOP, () => commit("src/top.ts", "top\n", "T238: the top"));
/** Nothing landed, and the stop names the base and its card. */
function refused(r: { code: number | null; err: string }, was: string[]) {
  expect(r.code, r.err).toBe(1);
  expect(r.err).toContain(`${TOP} is stacked on ${BASE} (T239), which is no longer a branch`);
  expect(mains()).toEqual(was);
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-t892-"));
  repo = dir + "/proj";
  fs.mkdirSync(repo, { recursive: true });
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  write(path.join(repo, ".gitignore"), ".ringmaster/\nshots/\n");
  commit("src/a.ts", "a\n", "start");
  git("branch", BASE);
  on(BASE, () => commit("src/base.ts", "base\n", "T239: the base"));
  config();
  write(data("decisions-answers.json"), {});
  write(data("team-status.json"), { updated: new Date().toISOString(), people: [{ who: "PM" }], done: [] });
  write(dir + "/machine.json", {});
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("merge: a stacked branch whose base was deleted (T892)", () => {
  it("refuses when the base never merged: nothing lands, the base's card and the way out named", () => {
    stack(); top();
    const base = git("rev-parse", "--short=10", BASE);
    drop();
    looks(["L-T238", TOP]);
    const r = merge(TOP, "L-T238", "--expect", "Good");
    refused(r, ["start"]);
    expect(r.err).toContain(`git branch ${BASE} ${base}`);
    expect(r.err).toContain("Nothing was merged");
    expect(fs.existsSync(repo + "/src/base.ts")).toBe(false);
  });

  it("refuses a concept or release notes branch at --landed too, which merges it for real", () => {
    for (const doc of ["knowledge/t238-top", "release-notes/v0.1.0"]) {
      if (!git("branch", "--list", BASE)) git("branch", BASE, "knowledge/t238-top~1");
      git("branch", doc, BASE);
      git("config", `branch.${doc}.ringmasterBase`, BASE);
      on(doc, () => commit("docs/concepts/top.html", doc, "T238: the page"));
      drop();
      const was = mains();
      const r = merge(doc, "--landed", git("rev-parse", "main"));
      expect(r.code, r.err).toBe(1);
      expect(r.err).toContain(`${doc} is stacked on ${BASE} (T239), which is no longer a branch`);
      expect(mains()).toEqual(was);
    }
  });

  it("refuses the base's later commit taken in by a cherry-pick that fast-forwards", () => {
    stack(); landBase();
    on(BASE, () => commit("src/more.ts", "more\n", "T239: more, never approved"));
    on(TOP, () => git("cherry-pick", "--ff", BASE));
    drop();
    const was = mains();
    looks(["L-T238", TOP]);
    refused(merge(TOP, "L-T238"), was);
  });

  it("refuses when a tag named main holds the base: only the branch main counts", () => {
    stack(); top();
    const was = mains();
    git("tag", "main", BASE);
    drop();
    looks(["L-T238", TOP]);
    const r = merge(TOP, "L-T238");
    git("tag", "-d", "main");
    refused(r, was);
    expect(r.err).toContain("took in");
  });

  it("refuses on Merge and on Merge after the base's card", () => {
    stack(); top(); drop();
    for (const answer of ["Merge", "Merge after T239"]) {
      write(data("decisions.json"), { decide: [{ id: "D-T238m", title: "Merge: the top (T238)", q: "Merge?", rec: "Merge", options: ["Merge", "Merge after T239", "Not yet"], kind: "feature", branch: TOP, head: git("rev-parse", "--short=10", TOP) }], look: [], run: [] });
      write(data("decisions-answers.json"), { "D-T238m": answer });
      refused(merge(TOP, "D-T238m"), ["start"]);
    }
  });

  it("merges when the base merged before it was deleted", () => {
    stack(); top(); landBase(); drop();
    looks(["L-T238", TOP]);
    const r = merge(TOP, "L-T238", "--expect", "Good");
    expect(r.code, r.err).toBe(0);
    expect(r.out).toContain(`guard: ${TOP} was stacked on ${BASE}, which is no longer a branch and is in main: merged as not stacked`);
    expect(mains().slice(0, 2)).toEqual(["Merge t238-top: L-T238 look (T238, L-T238)", "Merge t239-base: L-T239 look (T239, L-T239)"]);
  });

  it("refuses once git has dropped where the branch was cut, merged or not; bringing the base back clears a merged one", () => {
    stack(); top();
    const base = git("rev-parse", "--short=10", BASE);
    landBase(); drop();
    const was = mains();
    git("reflog", "expire", "--expire=all", "--all");
    looks(["L-T238", TOP]);
    const no = merge(TOP, "L-T238");
    refused(no, was);
    expect(no.err).toContain(`git no longer has the commit ${TOP} was cut at`);
    expect(no.err).toContain(`git branch ${BASE} <its last commit>`); // never a head in main: the base back there would pass
    git("branch", BASE, base);
    const yes = merge(TOP, "L-T238");
    expect(yes.code, yes.err).toBe(0);
  });

  it("takes a Codex worker's commits as the branch's own work", () => {
    // reads: core/codex-commit.mjs
    const message = /"update-ref", "-m", "([^"]+)"/.exec(fs.readFileSync(`${CORE}/codex-commit.mjs`, "utf8"))![1];
    stack(); landBase();
    const at = git("rev-parse", TOP);
    const made = git("commit-tree", `${TOP}^{tree}`, "-p", at, "-m", "T238: a worker's commit");
    git("update-ref", "-m", message, `refs/heads/${TOP}`, made, at);
    drop();
    looks(["L-T238", TOP]);
    const r = merge(TOP, "L-T238");
    expect(r.code, r.err).toBe(0);
  });

  it("refuses when git can't read the branch's reflog, saying so", () => {
    stack(); top(); landBase(); drop();
    const was = mains();
    looks(["L-T238", TOP]);
    write(dir + "/bin/git", `#!/bin/sh\ncase " $* " in *" reflog "*) echo "fatal: bad reflog" >&2; exit 128;; esac\nexec ${execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim()} "$@"\n`);
    fs.chmodSync(dir + "/bin/git", 0o755);
    const r = spawnSync("node", [`${CORE}/merge.mjs`, TOP, "L-T238"], { env: { ...env(), PATH: `${dir}/bin:${process.env.PATH}` }, encoding: "utf8", cwd: repo });
    refused({ code: r.status, err: r.stderr }, was);
    expect(r.stderr).toContain("it couldn't be checked (git reflog failed: fatal: bad reflog)");
  });

  it("refuses a branch cut from main that merged its base in, the base older than the cut", () => {
    commit("src/b.ts", "b\n", "main moves");
    const was = mains();
    git("branch", TOP, "main");
    git("config", `branch.${TOP}.ringmasterBase`, BASE);
    on(TOP, () => git("merge", "-q", "--no-edit", BASE));
    top(); drop();
    looks(["L-T238", TOP]);
    refused(merge(TOP, "L-T238"), was);
  });

  it("refuses a branch reset or rebased onto the base's later commits; one reset to its own commit merges", () => {
    for (const move of [["reset", "-q", "--hard", BASE], ["rebase", "-q", BASE]]) {
      stack(); top();
      if (!mains().some(m => m.startsWith("Merge t239-base"))) landBase();
      const was = mains();
      on(BASE, () => commit(`src/${move[0]}.ts`, "x\n", "T239: more, never approved"));
      on(TOP, () => git(...move));
      if (move[0] === "reset") top();
      drop();
      looks(["L-T238", TOP]);
      refused(merge(TOP, "L-T238"), was);
      git("branch", "-qD", TOP);
      git("branch", BASE, "main");
    }
    stack(); top();
    on(TOP, () => { commit("src/oops.ts", "x\n", "T238: oops"); git("reset", "-q", "--hard", "HEAD~1"); });
    const own = git("rev-parse", TOP);
    commit("src/moved.ts", "x\n", "main moves");
    on(TOP, () => { git("rebase", "-q", "main"); git("reset", "-q", "--hard", own); });
    drop();
    looks(["L-T238", TOP]);
    const r = merge(TOP, "L-T238");
    expect(r.code, r.err).toBe(0);
  });

  it("refuses when another branch of the base's card merged, and not the base", () => {
    git("branch", "feature/t239-first");
    on("feature/t239-first", () => commit("src/first.ts", "first\n", "T239: the first part"));
    looks(["L-T239a", "feature/t239-first"]);
    expect(merge("feature/t239-first", "L-T239a").code).toBe(0);
    const was = mains();
    stack(); top(); drop();
    looks(["L-T238", TOP]);
    refused(merge(TOP, "L-T238"), was);
  });

  it("refuses when the base merged, then grew the commits this branch was cut from", () => {
    landBase();
    const was = mains();
    on(BASE, () => commit("src/more.ts", "more\n", "T239: more, never approved"));
    stack(); top(); drop();
    looks(["L-T238", TOP]);
    refused(merge(TOP, "L-T238"), was);
  });

  it("refuses when the base's later commits were merged into the branch, by a merge commit or a fast-forward", () => {
    landBase();
    const was = mains();
    stack();
    on(BASE, () => commit("src/more.ts", "more\n", "T239: more, never approved"));
    on(TOP, () => git("merge", "-q", BASE));
    top(); drop();
    looks(["L-T238", TOP]);
    refused(merge(TOP, "L-T238"), was);

    git("branch", BASE, "main");
    git("branch", "-qD", TOP);
    stack(); top();
    on(BASE, () => commit("src/again.ts", "again\n", "T239: again, never approved"));
    on(TOP, () => git("merge", "-q", "--no-edit", BASE));
    drop();
    looks(["L-T238", TOP]);
    refused(merge(TOP, "L-T238"), was);
  });

  it("refuses a branch rebased onto main while its base was unmerged: the base's commits are in it under new hashes", () => {
    stack(); top();
    commit("src/b.ts", "b\n", "main moves");
    const was = mains();
    on(TOP, () => git("rebase", "-q", "main"));
    drop();
    looks(["L-T238", TOP]);
    refused(merge(TOP, "L-T238"), was);
  });

  it("refuses when the base was rewritten after the cut and merged in, or merged in and then rebased away", () => {
    stack(); top(); landBase();
    git("branch", "-f", BASE, "main~1");
    on(BASE, () => commit("src/new.ts", "new\n", "T239: rewritten, never approved"));
    on(TOP, () => git("merge", "-q", "--no-edit", BASE));
    drop();
    const was = mains();
    looks(["L-T238", TOP]);
    const r = merge(TOP, "L-T238");
    refused(r, was);
    expect(r.err).toContain(`git branch ${BASE} <its last commit>`);
    on(TOP, () => git("rebase", "-q", "main"));
    looks(["L-T238", TOP]);
    refused(merge(TOP, "L-T238"), was);
  });

  it("refuses a branch that took in another branch not in main, and merges it once that one is", () => {
    git("branch", "docs/plans");
    on("docs/plans", () => commit("docs/plan.md", "plan\n", "the plans"));
    stack(); top();
    on(TOP, () => git("merge", "-q", "--no-edit", "docs/plans"));
    landBase(); drop();
    const was = mains();
    looks(["L-T238", TOP]);
    refused(merge(TOP, "L-T238"), was);
    git("merge", "-q", "--no-ff", "--no-edit", "docs/plans");
    looks(["L-T238", TOP]);
    const r = merge(TOP, "L-T238");
    expect(r.code, r.err).toBe(0);
  });

  it("merges a branch that took main in, its base merged and deleted", () => {
    stack(); top(); landBase();
    commit("src/b.ts", "b\n", "main moves");
    on(TOP, () => git("merge", "-q", "--no-edit", "main"));
    drop();
    looks(["L-T238", TOP]);
    const r = merge(TOP, "L-T238");
    expect(r.code, r.err).toBe(0);
  });
});

describe("the landing queue: a stacked branch whose base was deleted (T892)", () => {
  const held = () => write(dir + "/state/held-merges.json", [{ branch: TOP, id: "L-T238", args: [TOP, "L-T238", "--feature", "--expect", "Good"], answers: { "L-T238": "Good" }, codes: ["T238"], at: new Date().toISOString(), sha: git("rev-parse", TOP) }]);
  const tested = () => suite(`const { tip } = m.chain("main", [{ sha: ${JSON.stringify(git("rev-parse", TOP))}, msg: "x" }]); const fp = m.fingerprint(tip); m.notePassed(fp); console.log(fp);`);

  it("the queue's check and _ff refuse a base that never merged", () => {
    config({ landing: true });
    stack(); top(); drop();
    looks(["L-T238", TOP]);
    held();
    refused(merge(TOP, "L-T238", "--expect", "Good", "--check"), ["start"]);
    const r = merge("_ff", tested(), TOP);
    expect(r.code, r.err).toBe(3);
    expect(r.err).toContain(`${TOP} is stacked on ${BASE} (T239), which is no longer a branch`);
    expect(mains()).toEqual(["start"]);
  });

  it("the go is refused before it joins the queue", () => {
    config({ landing: true });
    stack(); top(); drop();
    looks(["L-T238", TOP]);
    refused(merge(TOP, "L-T238"), ["start"]);
    expect(fs.existsSync(dir + "/state/held-merges.json")).toBe(false);
  });

  it("_ff lands a branch whose base merged before it was deleted", () => {
    stack(); top(); landBase(); drop();
    config({ landing: true });
    looks(["L-T238", TOP]);
    held();
    const r = merge("_ff", tested(), TOP);
    expect(r.code, `${r.out}\n${r.err}`).toBe(0);
    expect(mains()[0]).toBe("Merge t238-top: L-T238 look (T238, L-T238)");
  });

  it("--landed closes the books of a card main already holds, carried or not, whatever became of its base", () => {
    for (const carried of [[], ["--carried"]]) {
      const branch = carried.length ? "feature/t240-top" : TOP, id = carried.length ? "L-T240" : "L-T238";
      git("branch", "-f", BASE, "main");
      on(BASE, () => commit(`src/base${carried.length}.ts`, "base\n", "T239: the base"));
      git("branch", branch, BASE);
      git("config", `branch.${branch}.ringmasterBase`, BASE);
      on(branch, () => commit(`src/top${carried.length}.ts`, "top\n", "the top"));
      drop();
      git("reflog", "expire", "--expire=all", "--all");
      git("merge", "-q", "--no-ff", "-m", `Merge ${branch.split("/")[1]}: landed`, branch);
      config({ landing: true });
      looks([id, branch]);
      const args = [branch, id, "--feature", "--expect", "Good"];
      write(dir + "/state/held-merges.json", [{ branch, id, args, answers: { [id]: "Good" }, codes: [], at: new Date().toISOString(), sha: git("rev-parse", branch) }]);
      const r = merge(...args, "--landed", git("rev-parse", "main"), ...carried);
      expect(r.code, `${carried} ${r.out}\n${r.err}`).toBe(0);
    }
  });
});

describe("ask and looks add: a branch whose base was deleted (T892)", () => {
  const item = () => JSON.stringify({ id: "D-T238m", title: "Merge: the top (T238)", q: "Merge the top?", rec: "Merge", options: ["Merge", "Not yet"], kind: "feature", branch: TOP, newBecause: "new work" });
  it("refuse a merge the guard would stop, and take one it wouldn't", () => {
    stack(); top();
    const base = git("rev-parse", BASE);
    drop();
    write(data("decisions.json"), { decide: [], look: [], run: [] });
    const no = node(`${CORE}/ask.mjs`, item());
    expect(no.code).toBe(1);
    expect(no.err).toContain(`D-T238m not added: ${TOP} is stacked on ${BASE} (T239), which is no longer a branch`);
    git("branch", BASE, base);
    landBase(); drop();
    write(data("decisions.json"), { decide: [], look: [], run: [] });
    const yes = node(`${CORE}/ask.mjs`, item());
    expect(yes.code, yes.err).toBe(0);
  });
});
