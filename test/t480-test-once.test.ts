// T480 (D-testonce): the suite after a merge doesn't run again when the merged code (its tree) already passed the whole
// suite, the PR suite's run or a member's own: the merge says which run covered it and records main green, so a red
// clears as on a passing run. A partial run, a failed one, or another tree (main moved in between) starts the suite as
// before. Unit tests for how a whole-suite run is told; the merges run as the CLI runs them against a scratch project.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { coveringRun, passedRun, wholeSuiteCmds } from "../core/suite.mjs";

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
const treeOf = (cwd: string) => gitIn(cwd, "rev-parse", "HEAD^{tree}");
const config = (extra: Record<string, unknown> = {}, suite = "true") => write(data("config.json"), { name: "proj", dataDir: ".ringmaster", suite, ...extra });
const suiteFile = () => state + "/main-suite.json";
const lastRun = () => (fs.existsSync(suiteFile()) ? read(suiteFile()) : null);
const suiteLines = (out: string) => out.split("\n").filter(l => l.startsWith("suite: "));
const main = () => git("rev-parse", "--short=10", "main");
const suiteLogs = () => (fs.existsSync(state) ? fs.readdirSync(state).filter(f => /^main-suite-.*\.log$/.test(f)) : []);
const heldList = () => (fs.existsSync(state + "/held-merges.json") ? read(state + "/held-merges.json") : []);
const redCard = () => (fs.existsSync(data("watch.json")) ? read(data("watch.json")).runs : []).find((x: { id: string }) => x.id === "W-main-red");
/** A line in heavy's times, as heavy writes one (only the fields coveringRun reads, and the label and time it names). */
function ran(entry: { tree: string; cmd: string; code?: number; kind?: string; label?: string; at?: string }) {
  const row = { at: "2026-12-05T10:00:00.000Z", machine: "pc", kind: "suite", label: "pr suite feature/x", secs: 60, code: 0, ...entry };
  fs.mkdirSync(state, { recursive: true });
  fs.appendFileSync(state + "/heavy-times.jsonl", JSON.stringify(row) + "\n");
}
async function until(ok: () => boolean) {
  for (let i = 0; i < 200 && !ok(); i++) await new Promise(r => setTimeout(r, 100));
  return ok();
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
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-t480-"));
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

describe("a whole-suite run, told from heavy's times (T480)", () => {
  const cmds = wholeSuiteCmds("pnpm test", { test: "vitest run" });
  const row = (x: Record<string, unknown>) => ({ kind: "suite", machine: "pc", code: 0, tree: "t1", cmd: "sh -c pnpm test", label: "pr suite b", ...x });

  it("the suite as the harness books it, as a member types it, or its package script run bare", () => {
    expect(cmds).toEqual(["pnpm test", "sh -c pnpm test", "vitest run", "npx vitest run", "pnpm exec vitest run", "pnpm vitest run"]);
    expect(wholeSuiteCmds("pnpm test:all", { "test:all": "TEST_ALL=1 vitest run" })).toContain("pnpm exec TEST_ALL=1 vitest run");
    // a script with shell syntax, a script not in the package, or a suite that isn't a script: only the suite itself
    expect(wholeSuiteCmds("pnpm test", { test: "vitest run && echo ok" })).toEqual(["pnpm test", "sh -c pnpm test"]);
    expect(wholeSuiteCmds("pnpm test", {})).toEqual(["pnpm test", "sh -c pnpm test"]);
    expect(wholeSuiteCmds("true", { true: "x" })).toEqual(["true", "sh -c true"]);
  });

  it("same tree, a green whole run: found (the latest)", () => {
    expect(passedRun([row({ label: "a" }), row({ cmd: "pnpm exec vitest run", label: "b" })], "t1", cmds)?.label).toBe("b");
    expect(passedRun([row({ cmd: "-- pnpm test" })], "t1", cmds)).not.toBeNull();
  });

  it("a partial run, a failed run, a laptop run, another tree, another kind or no tree: not found", () => {
    for (const r of [
      row({ cmd: "pnpm exec vitest run test/a.test.ts" }), row({ cmd: "pnpm test -t name" }), row({ cmd: "env X=1 pnpm test" }),
      row({ cmd: "pnpm test; true" }), row({ cmd: "pnpm install && pnpm test" }), row({ cmd: "pnpm exec vitest run --maxWorkers=2" }),
      row({ code: 1 }), row({ code: 124 }), row({ code: null }), row({ tree: "t2" }), row({ kind: "repeat" }), row({ kind: null }), row({ tree: null }),
      // a laptop run runs the live folder, not surely the tree it books
      row({ machine: "laptop" }),
    ]) expect(passedRun([r], "t1", cmds), JSON.stringify(r)).toBeNull();
    expect(passedRun([row({})], "", cmds)).toBeNull();
  });

  it("a git error (a commit git can't read) is no cover: the suite runs", () => {
    expect(coveringRun("no-such-commit-t480", [row({})])).toBeNull();
  });
});

describe("the suite after a merge runs once per code (T480)", () => {
  it("covered: a merge whose code already passed starts no suite, says which run, and records main green", () => {
    config({ suiteAfter: "every" });
    const t = card("T901", "feature/t901-a");
    ran({ tree: treeOf(t), cmd: "sh -c true", label: "pr suite feature/t901-a", at: "2026-12-05T09:30:00.000Z" });
    const r = run("merge", ["feature/t901-a", "D-T901"]);
    expect(r.code, r.err).toBe(0);
    expect(suiteLines(r.out)).toEqual([`suite: not run again: this code already passed the whole suite (pr suite feature/t901-a, 2026-12-05T09:30:00.000Z); main is green at ${main()}`]);
    expect(lastRun()).toMatchObject({ commit: main(), after: "feature/t901-a", state: "green", covered: { label: "pr suite feature/t901-a", tree: treeOf(t) } });
    expect(suiteLogs()).toEqual([]);
    expect(run("suite", ["status"]).out).toContain("green");
    expect(run("suite", ["status"]).out).toContain("covered by pr suite feature/t901-a's pass");
  });

  it("not covered: only a partial run or a failed run of that code, or no run: the suite starts as before", async () => {
    config({ suiteAfter: "every" });
    const t = card("T902", "feature/t902-a");
    ran({ tree: treeOf(t), cmd: "true src/t902.ts", label: "t902-touched" });
    ran({ tree: treeOf(t), cmd: "sh -c true", code: 1, label: "pr suite feature/t902-a" });
    const r = run("merge", ["feature/t902-a", "D-T902"]);
    expect(r.code, r.err).toBe(0);
    expect(suiteLines(r.out)).toHaveLength(1);
    expect(suiteLines(r.out)[0]).toContain(`suite: started on main at ${main()}, after the merge`);
    expect(await until(() => lastRun()?.state === "green")).toBe(true);
    expect(lastRun().covered).toBeUndefined();
  });

  it("main moved after the passing run: the merged tree differs, so the suite runs", async () => {
    config({ suiteAfter: "every" });
    const t = card("T903", "feature/t903-a");
    ran({ tree: treeOf(t), cmd: "true", label: "t903-full" });
    commit(repo, "src/other.ts", "other\n", "another merge's work");
    const r = run("merge", ["feature/t903-a", "D-T903"]);
    expect(r.code, r.err).toBe(0);
    expect(suiteLines(r.out)[0]).toContain("suite: started on main at");
    expect(await until(() => lastRun()?.state === "green")).toBe(true);
  });

  it("a red main is cleared by a covered --fix-red merge: the red card goes and the merges held for green run", { timeout: 40_000 }, async () => {
    // a suite that would fail if it ran: green can only come from the covering run
    config({}, "false");
    write(suiteFile(), { id: "r1", label: "main suite after fix/a", commit: main(), after: "fix/a", state: "red", at: new Date().toISOString(), log: dir + "/r1.log" });
    card("T904", "feature/t904-look", { look: true, name: "eng2" });
    const held = run("merge", ["feature/t904-look", "L-T904", "--feature"]);
    expect(held.code, held.err).toBe(4);
    expect(heldList()).toHaveLength(1);
    expect(redCard()).toBeDefined();

    const f = card("T905", "feature/t905-fix");
    ran({ tree: treeOf(f), cmd: "false", label: "t905-full", at: "2026-12-05T11:00:00.000Z" });
    const r = run("merge", ["feature/t905-fix", "D-T905", "--fix-red"]);
    expect(r.code, r.err).toBe(0);
    expect(suiteLines(r.out)).toEqual([`suite: not run again: this code already passed the whole suite (t905-full, 2026-12-05T11:00:00.000Z); main is green at ${main()}, which clears the red of run r1`]);
    expect(lastRun()).toMatchObject({ state: "green", after: "feature/t905-fix" });
    expect(lastRun().pending).toBeUndefined();
    expect(redCard()).toBeUndefined();
    expect(suiteLogs()).toEqual([]);
    // the held look merges in the background once this merge is done
    expect(await until(() => heldList().length === 0 && git("log", "--oneline", "main").includes("t904"))).toBe(true);
  });

  it("a covered green drops an older run still going: its later red isn't recorded", { timeout: 40_000 }, async () => {
    config({ suiteAfter: "every" }, "sleep 2 && false");
    // the designer's rerun on main as it is now: going, and about to fail
    expect(run("suite", ["run"], {}).code).toBe(0);
    const old = lastRun();
    expect(old.state).toBe("running");
    const t = card("T906", "feature/t906-a");
    ran({ tree: treeOf(t), cmd: "sleep 2 && false", label: "t906-full" });
    const r = run("merge", ["feature/t906-a", "D-T906"]);
    expect(r.code, r.err).toBe(0);
    expect(suiteLines(r.out)[0]).toContain("suite: not run again");
    const log = state + `/main-suite-${old.id}.log`;
    expect(await until(() => fs.existsSync(log) && fs.readFileSync(log, "utf8").includes(": red"))).toBe(true);
    expect(lastRun()).toMatchObject({ state: "green", after: "feature/t906-a", covered: { label: "t906-full" } });
    expect(redCard()).toBeUndefined();
  });

  it("two passes over the same held list run each held merge once (T480 review)", () => {
    // a stand-in for bin/ringmaster: notes each merge; the first one starts a second pass (a cover's _held) inside it
    const calls = dir + "/calls", bin = dir + "/fake-ringmaster";
    write(bin, `#!/bin/sh\necho "$2" >> ${calls}\nif [ ! -e ${dir}/nested ]; then : > ${dir}/nested; node ${CORE}/suite.mjs _held; fi\nexit 0\n`);
    fs.chmodSync(bin, 0o755);
    const at = new Date().toISOString();
    write(state + "/held-merges.json", [
      { branch: "feature/a", id: "L-A", args: ["feature/a", "L-A", "--expect", "Good"], answers: {}, at },
      { branch: "feature/b", id: "L-B", args: ["feature/b", "L-B", "--expect", "Good"], answers: {}, at },
    ]);
    const r = run("suite", ["_held"], { RINGMASTER_BIN: bin });
    expect(r.code, r.err).toBe(0);
    expect(fs.readFileSync(calls, "utf8").trim().split("\n")).toEqual(["feature/a", "feature/b"]);
    expect(heldList()).toEqual([]);
  });
});
