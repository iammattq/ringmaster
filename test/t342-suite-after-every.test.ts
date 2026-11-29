// T342: a project setting, `"suiteAfter": "every"`, runs the whole suite on main after every merge (a decide's, a
// look's, a release/* bump's), once per merge even with --fix-red; unset, a decide or look merge starts none (today's
// behaviour); any other value is refused before anything merges. A red run after such a merge holds the next approved
// merge and refuses a plain one, as after an S merge. Run as the CLI runs them against a scratch project and its git repo.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "..");
const CORE = ROOT + "/core";
let dir: string, repo: string, state: string, team: string;

function env(extra: Record<string, string> = {}) {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && !k.startsWith("HEAVY_") && !k.startsWith("CLAUDE")) e[k] = v;
  const safe = { RINGMASTER_TMP: dir + "/tmp", RINGMASTER_TMP_USAGE: "0,100", RINGMASTER_CLAUDE_SESSIONS: dir + "/sessions", SESSIONS_PROBE: dir + "/probe.json", SESSIONS_SYSTEMCTL: "false", HEAVY_LOCK_DIR: dir + "/locks" };
  return { ...e, ...safe, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: state, RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_MERGE_NO_SYNC: "1", RINGMASTER_SUITE_ON: "laptop", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t", ...extra };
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
function member(name: string, branch: string) {
  const tree = path.join(team, name);
  git("worktree", "add", "-q", "-b", branch, tree, "main");
  const b = read(data("team-status.json"));
  b.people.push({ who: name, tree, now: `${name}'s task` });
  write(data("team-status.json"), b);
  return tree;
}
const head = (cwd: string) => gitIn(cwd, "rev-parse", "--short=10", "HEAD");
const config = (extra: Record<string, unknown> = {}, suite = "true") => write(data("config.json"), { name: "proj", dataDir: ".ringmaster", suite, ...extra });
const suiteFile = () => state + "/main-suite.json";
const lastRun = () => (fs.existsSync(suiteFile()) ? read(suiteFile()) : null);
const suiteLines = (out: string) => out.split("\n").filter(l => l.startsWith("suite: "));
const main = () => git("rev-parse", "--short=10", "main");
const heldList = () => (fs.existsSync(state + "/held-merges.json") ? read(state + "/held-merges.json") : []);
/** The run started on `commit`: the record itself, or its `pending` (on a red main the new run waits beside the red
 *  one until it ends, core/suite.mjs startSuite), so a test never reads whichever happens to be on top. */
const runOn = (commit: string) => [lastRun(), lastRun()?.pending].find(r => r?.commit === commit) ?? null;
/** Waits until the run on `commit` is `want` (a running pending run becomes the record once it ends green). */
async function runState(commit: string, want: string) {
  for (let i = 0; i < 150; i++) {
    if (runOn(commit)?.state === want) return runOn(commit);
    await new Promise(r => setTimeout(r, 100));
  }
  return runOn(commit);
}

/** A card on `branch` with one commit, its merge decide `D-<code>` answered Merge (or a look alone, answered Good). */
function card(code: string, branch: string, { look = false, name = "eng1" } = {}) {
  const t = member(name, branch);
  commit(t, `src/${code.toLowerCase()}.ts`, `${code}\n`, `${code}: the ${code} work`);
  const q = read(data("decisions.json"));
  if (look) q.look.push({ id: `L-${code}`, title: `The ${code} work (${code})`, what: "open it", kind: "feature", branch, verifiedAt: head(t) });
  else q.decide.push({ id: `D-${code}`, title: `Merge: the ${code} work (${code})`, kind: "feature", branch, head: head(t), rec: "Merge" });
  write(data("decisions.json"), q);
  const a = read(data("decisions-answers.json"));
  a[look ? `L-${code}` : `D-${code}`] = look ? "Good" : "Merge";
  write(data("decisions-answers.json"), a);
  return t;
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-t342-"));
  repo = dir + "/proj";
  state = dir + "/state";
  team = dir + "/proj-team";
  fs.mkdirSync(repo, { recursive: true });
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  write(path.join(repo, ".gitignore"), ".ringmaster/\n");
  commit(repo, "README.md", "start\n", "start");
  config();
  write(data("decisions.json"), { decide: [], look: [], run: [] });
  write(data("decisions-answers.json"), {});
  write(data("team-status.json"), { updated: new Date().toISOString(), people: [{ who: "PM" }], done: [] });
  write(dir + "/machine.json", {});
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("suiteAfter (T342)", () => {
  it("unset: a decide merge and a look merge start no suite, as today", () => {
    card("T901", "feature/t901-a");
    const d = run("merge", ["feature/t901-a", "D-T901"]);
    expect(d.code, d.err).toBe(0);
    card("T902", "feature/t902-b", { look: true, name: "eng2" });
    const l = run("merge", ["feature/t902-b", "L-T902"]);
    expect(l.code, l.err).toBe(0);
    expect(suiteLines(d.out + "\n" + l.out)).toEqual([]);
    expect(lastRun()).toBeNull();
  });

  it('"every": a decide merge and a look merge each start the suite once, on the merged commit', async () => {
    config({ suiteAfter: "every" });
    card("T901", "feature/t901-a");
    const d = run("merge", ["feature/t901-a", "D-T901"]);
    expect(d.code, d.err).toBe(0);
    expect(suiteLines(d.out)).toHaveLength(1);
    expect(suiteLines(d.out)[0]).toContain(`suite: started on main at ${main()}, after the merge`);
    expect(runOn(main())).toMatchObject({ after: "feature/t901-a" });
    expect((await runState(main(), "green"))?.state).toBe("green");

    card("T902", "feature/t902-b", { look: true, name: "eng2" });
    const l = run("merge", ["feature/t902-b", "L-T902"]);
    expect(l.code, l.err).toBe(0);
    expect(suiteLines(l.out)).toHaveLength(1);
    expect(runOn(main())).toMatchObject({ after: "feature/t902-b" });
    expect((await runState(main(), "green"))?.state).toBe("green");
  });

  it('"every" with --fix-red: the fix\'s merge starts the suite once, not twice', { timeout: 30_000 }, async () => {
    // a suite that takes a moment, so the run is read while it is still the red record's pending (the PR suite's red)
    config({ suiteAfter: "every" }, "sleep 1");
    write(suiteFile(), { id: "r1", label: "main suite after fix/a", commit: main(), after: "fix/a", state: "red", at: new Date().toISOString(), log: dir + "/r1.log" });
    card("T903", "feature/t903-fix");
    const f = run("merge", ["feature/t903-fix", "D-T903", "--fix-red"]);
    expect(f.code, f.err).toBe(0);
    expect(suiteLines(f.out)).toHaveLength(1);
    expect(suiteLines(f.out)[0]).toContain("main is red since run r1: green clears it");
    expect(runOn(main())).toMatchObject({ after: "feature/t903-fix" });
    // green clears the red: this run becomes the record
    expect((await runState(main(), "green"))?.state).toBe("green");
    expect(lastRun()).toMatchObject({ commit: main(), state: "green" });
  });

  it('"every": a red run after a decide merge holds the next approved merge (exit 4) and refuses a plain one', { timeout: 30_000 }, async () => {
    config({ suiteAfter: "every" }, "false");
    card("T904", "feature/t904-a");
    expect(run("merge", ["feature/t904-a", "D-T904"]).code).toBe(0);
    expect((await runState(main(), "red"))?.state).toBe("red");

    card("T905", "feature/t905-b", { name: "eng2" });
    const held = run("merge", ["feature/t905-b", "D-T905"]);
    expect(held.code, held.err).toBe(4);
    expect(held.err).toContain("main is red");
    expect(held.err).toContain("Held for green: feature/t905-b (D-T905)");
    expect(heldList()).toHaveLength(1);

    card("T906", "feature/t906-c", { name: "eng3" });
    const a = read(data("decisions-answers.json"));
    a["D-T906"] = "Not yet";
    write(data("decisions-answers.json"), a);
    const plain = run("merge", ["feature/t906-c", "D-T906"]);
    expect(plain.code).toBe(1);
    expect(plain.err).toContain("Merge the fix with --fix-red");
    expect(git("log", "--oneline", "main")).not.toMatch(/t905|t906/);
  });

  it('"every": a release/* version bump merge starts the suite too (it is still a merge into main)', async () => {
    config({ suiteAfter: "every" });
    const t = member("eng1", "release/v9.9.9");
    commit(t, "VERSION", "9.9.9\n", "v9.9.9");
    write(data("decisions.json"), { decide: [{ id: "D-v999", title: "Merge: v9.9.9", branch: "release/v9.9.9", head: head(t), rec: "Merge" }], look: [], run: [] });
    write(data("decisions-answers.json"), { "D-v999": "Merge" });
    const r = run("merge", ["release/v9.9.9", "D-v999"]);
    expect(r.code, r.err).toBe(0);
    expect(r.out).toContain("done: none for a version bump");
    expect(suiteLines(r.out)).toHaveLength(1);
    expect(runOn(main())).toMatchObject({ after: "release/v9.9.9" });
    expect((await runState(main(), "green"))?.state).toBe("green");
  });

  it("an unknown value is refused with a clear line before anything merges", () => {
    config({ suiteAfter: "sometimes" });
    card("T907", "feature/t907-a");
    const before = main();
    const r = run("merge", ["feature/t907-a", "D-T907"]);
    expect(r.code).toBe(1);
    expect(r.err).toContain('ringmaster merge stopped at guard: the project config\'s suiteAfter is "sometimes"; the only setting is "every"');
    expect(main()).toBe(before);
    expect(lastRun()).toBeNull();
    expect(read(data("decisions-answers.json"))["D-T907"]).toBe("Merge");
  });
});
