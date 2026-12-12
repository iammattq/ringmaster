// T514 (D-pcload2): a red PR check reruns its failed files once, on their own; all passing makes it green. Every rerun
// is logged (STATE/pr-reruns.jsonl). End to end: core/pr.mjs's background run (`_suite`) on the laptop, through
// ringmaster heavy. T517: the PR runs its touched tests (never the whole suite), so the stand-in runner takes files: its
// first run fails each file named in `whole`, a later run fails a file again only when told.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const CORE = path.resolve(__dirname, "../core");
const BRANCH = "feature/t9-x";
let dir: string, repo: string, state: string, sha: string;

const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === "string" ? v : JSON.stringify(v, null, 2)); };
const git = (...a: string[]) => execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...a], { encoding: "utf8" }).trim();
function env() {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && !k.startsWith("HEAVY_") && !k.startsWith("CLAUDE")) e[k] = v;
  return { ...e, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: state, RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_TMP: dir + "/tmp", RINGMASTER_SUITE_ON: "laptop", RINGMASTER_GH: "false", HEAVY_LOCK_DIR: dir + "/locks" };
}
/** The stand-in runner: its first run (no `ran` marker yet) prints FAIL for each name in `whole` and exits 1 when any;
 *  a later run fails each file that has a fail-<name> marker. */
const SUITE = (ran: string) => `if [ ! -e ${ran} ]; then : > ${ran}; n=0; for f in $(cat ${dir}/whole); do echo " FAIL  $f > a test"; n=1; done; exit $n; fi
rc=0; for f in "$@"; do if [ -e "${dir}/fail-$(basename "$f")" ]; then echo " FAIL  $f > still"; rc=1; else echo " ✓ $f"; fi; done; exit $rc`;
/** Runs the PR's suite to its end; returns the record's suite and the log lines. */
function suite() {
  const r = spawnSync("node", [`${CORE}/pr.mjs`, "_suite", BRANCH, sha], { cwd: repo, env: env(), encoding: "utf8", timeout: 60_000 });
  const reruns = fs.existsSync(state + "/pr-reruns.jsonl") ? fs.readFileSync(state + "/pr-reruns.jsonl", "utf8").trim().split("\n").map((l) => JSON.parse(l)) : [];
  return { out: r.stdout + r.stderr, rec: JSON.parse(fs.readFileSync(state + "/prs.json", "utf8"))[BRANCH].suite, reruns };
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "t514-pr-"));
  repo = dir + "/proj"; state = dir + "/state";
  fs.mkdirSync(repo);
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  put(repo + "/.gitignore", ".ringmaster/\n");
  // T578: a laptop run of the PR's head runs that commit's files, so the committed suite.sh hands over to the runner
  // and its markers outside the repo, where each test changes them
  put(repo + "/suite.sh", `exec sh ${dir}/suite-body.sh "$@"\n`);
  put(dir + "/suite-body.sh", SUITE(dir + "/ran"));
  put(dir + "/whole", "test/a.test.ts test/b.test.ts\n");
  git("add", "."); git("commit", "-qm", "start");
  // the branch adds the two test files: its touched tests
  git("checkout", "-qb", BRANCH);
  put(repo + "/test/a.test.ts", "a\n"); put(repo + "/test/b.test.ts", "b\n");
  git("add", "."); git("commit", "-qm", "T9: two tests");
  sha = git("rev-parse", "HEAD");
  put(repo + "/.ringmaster/config.json", { name: "proj", dataDir: ".ringmaster", suite: "sh suite.sh", touchedTests: "sh suite.sh" });
  put(dir + "/machine.json", {});
  put(state + "/prs.json", { [BRANCH]: { number: 1, repo: "o/proj-dev", head: sha, state: "open", suite: { head: sha, state: "running", log: state + "/pr-suite-x.log" } } });
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("a red PR check reruns its failed files once (T514)", () => {
  it("both pass on the rerun: the suite is green, and the rerun is logged", () => {
    const r = suite();
    expect(r.out).toContain(`pr suite: ${BRANCH} at ${sha.slice(0, 10)} failed 2 files; rerunning them once: test/a.test.ts test/b.test.ts`);
    expect(r.out).toContain("pr suite: the rerun passed: test/a.test.ts pass, test/b.test.ts pass");
    expect(r.out).toContain(`pr suite: ${BRANCH} at ${sha.slice(0, 10)}: green`);
    expect(r.rec).toMatchObject({ state: "green", code: 1, rerun: { files: ["test/a.test.ts", "test/b.test.ts"], code: 0, green: true } });
    expect(r.reruns).toEqual([expect.objectContaining({ branch: BRANCH, sha, files: ["test/a.test.ts", "test/b.test.ts"], results: { "test/a.test.ts": "pass", "test/b.test.ts": "pass" }, code: 0, green: true })]);
    // only the files ran again, booked as a suite run of files
    const times = fs.readFileSync(state + "/heavy-times.jsonl", "utf8").trim().split("\n").map((l) => JSON.parse(l));
    expect(times.map((t) => [t.label, t.cmd, t.code])).toEqual([[`pr suite ${BRANCH}`, "sh -c sh suite.sh test/a.test.ts test/b.test.ts", 1], [`pr rerun ${BRANCH}`, "sh -c sh suite.sh test/a.test.ts test/b.test.ts", 0]]);
  });

  it("a file failing again keeps it red; each file's result is logged", () => {
    put(dir + "/fail-b.test.ts", "");
    const r = suite();
    expect(r.out).toContain("pr suite: the rerun failed: test/a.test.ts pass, test/b.test.ts fail");
    expect(r.rec).toMatchObject({ state: "red", rerun: { green: false, code: 1 } });
    expect(r.reruns[0]).toMatchObject({ results: { "test/a.test.ts": "pass", "test/b.test.ts": "fail" }, green: false });
  });

  it("no rerun when no failed file can be read from the output", () => {
    put(dir + "/whole", "");
    put(dir + "/suite-body.sh", "echo 'Error: the config is broken'; exit 1");
    const r = suite();
    expect(r.rec).toMatchObject({ state: "red" });
    expect(r.rec.rerun).toBeUndefined();
    expect(r.out).not.toContain("rerunning");
    expect(r.reruns).toEqual([]);
  });

  it("no rerun when more than 10 files failed: a real break stays red at once", () => {
    put(dir + "/whole", Array.from({ length: 11 }, (_, i) => `test/f${i}.test.ts`).join(" ") + "\n");
    const r = suite();
    expect(r.rec).toMatchObject({ state: "red" });
    expect(r.rec.rerun).toBeUndefined();
    expect(r.reruns).toEqual([]);
  });

  it("a rerun that ignores its files and exits 0 stays red: a file only passes when the output shows it ran", () => {
    // like a suite ending in --testPathIgnorePatterns (the files become more patterns) or passWithNoTests
    put(dir + "/suite-body.sh", `if [ ! -e ${dir}/ran ]; then : > ${dir}/ran; echo " FAIL  test/a.test.ts > a test"; exit 1; fi; echo " ✓ test/other.test.ts (3 tests)"; exit 0`);
    const r = suite();
    expect(r.out).toContain("pr suite: the rerun failed: test/a.test.ts fail");
    expect(r.rec).toMatchObject({ state: "red", rerun: { code: 0, green: false } });
    expect(r.reruns[0]).toMatchObject({ results: { "test/a.test.ts": "fail" }, green: false });
  });

  it("no rerun when the suite also had unhandled errors", () => {
    put(dir + "/suite-body.sh", `echo " FAIL  test/a.test.ts > a test"; echo "⎯⎯⎯ Unhandled Errors ⎯⎯⎯"; echo "Error: teardown"; exit 1`);
    const r = suite();
    expect(r.rec).toMatchObject({ state: "red" });
    expect(r.rec.rerun).toBeUndefined();
    expect(r.reruns).toEqual([]);
  });

  it("a green suite never reruns", () => {
    put(dir + "/whole", "");
    const r = suite();
    expect(r.rec).toMatchObject({ state: "green" });
    expect(r.reruns).toEqual([]);
  });
});
