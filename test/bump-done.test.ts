// T129 (D-bumpDone): a version bump is not a feature. `ringmaster merge release/<v> <D>` writes no done line and marks
// nothing finished; `release plan` leaves a version-bump line out; `ringmaster done --help` prints usage and writes
// nothing, and a line starting with "-" is refused. Run as the CLI runs them, against a scratch project and its git repo.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
// @ts-ignore
import { autoPlan, isBumpLine, notesOf, releaseState } from "../core/release.mjs";

const CORE = path.resolve(__dirname, "..", "core");
let dir: string, repo: string, state: string;

function env() {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && !k.startsWith("HEAVY_")) e[k] = v;
  return { ...e, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: state, RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_TMP: dir + "/tmp", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
}
const data = (rel: string) => path.join(repo, ".ringmaster", rel);
function write(file: string, value: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value, null, 2));
}
const read = (file: string) => JSON.parse(fs.readFileSync(file, "utf8"));
function run(script: string, args: string[] = []) {
  const r = spawnSync("node", [`${CORE}/${script}.mjs`, ...args], { env: env(), encoding: "utf8", cwd: repo });
  return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim() };
}
const git = (...a: string[]) => execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { stdio: "pipe", encoding: "utf8" }).trim();
function commit(file: string, body: string, msg: string) {
  write(path.join(repo, file), body);
  git("add", file);
  git("commit", "-qm", msg);
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-t129-"));
  repo = dir + "/proj";
  state = dir + "/state";
  fs.mkdirSync(repo, { recursive: true });
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  write(path.join(repo, ".gitignore"), ".ringmaster/\n");
  commit("package.json", '{ "version": "0.6.0" }\n', "start");
  write(data("config.json"), { name: "proj", dataDir: ".ringmaster" });
  write(data("decisions.json"), { decide: [], look: [], run: [] });
  write(data("decisions-answers.json"), {});
  write(data("team-status.json"), { updated: new Date().toISOString(), people: [{ who: "PM" }], done: [] });
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("ringmaster merge of a release/* branch", () => {
  /** release/<v> with a bump commit, its merge decide (naming a taken card) answered Merge. */
  function bumpBranch(v: string, id: string) {
    git("checkout", "-qb", `release/${v}`);
    commit("package.json", `{ "version": "${v.slice(1)}" }\n`, `Release: ${v} version bump`);
    const head = git("rev-parse", "--short=10", "HEAD");
    git("checkout", "-q", "main");
    write(data("decisions.json"), { decide: [{ id, title: `Merge: the ${v} version bump (T7)`, q: `Merge ${v}?`, rec: "Merge", branch: `release/${v}`, head }], look: [], run: [] });
    write(data("decisions-answers.json"), { [id]: "Merge" });
    write(data("taken.json"), [{ id: "T7", text: "a card" }]);
  }

  it("merges and answers as any merge, but writes no done line and marks nothing finished", () => {
    bumpBranch("v0.7.0", "D9");
    const r = run("merge", ["release/v0.7.0", "D9"]);
    expect(r.err).toBe("");
    expect(r.code).toBe(0);
    const out = r.out.split("\n");
    expect(out.map(l => l.split(":")[0])).toEqual(["guard", "merge", "answer", "done", "now", "release", "sync", "conflict notice (merge main in)", "close"]);
    expect(out[3]).toBe("done: none for a version bump (release/v0.7.0)");
    expect(git("log", "-1", "--format=%s", "main")).toBe("Merge v0.7.0: the v0.7.0 version bump (T7, D9)");
    expect(read(data("decisions.json")).decide).toEqual([]);
    expect(read(data("team-status.json")).done).toEqual([]);
    expect(read(data("taken.json"))[0].finished).toBeUndefined();
  });

  it("any release/* branch, not only a version name", () => {
    bumpBranch("v0.7.1", "D10");
    git("branch", "-m", "release/v0.7.1", "release/next");
    const q = read(data("decisions.json"));
    q.decide[0].branch = "release/next";
    write(data("decisions.json"), q);
    const r = run("merge", ["release/next", "D10"]);
    expect(r.code).toBe(0);
    expect(r.out).toContain("done: none for a version bump (release/next)");
    expect(read(data("team-status.json")).done).toEqual([]);
  });
});

describe("release plan leaves a version bump out", () => {
  const L = (text: string, extra: object = {}) => ({ text, release: null as string | null, by: "none", ...extra });

  it("reads bump lines as bumps, and nothing else", () => {
    for (const t of ["v0.7.0 version bump", "The v0.7.0 version bump (Q-v070bump)", "Bump version to 0.7.0", "bumped the version to v1.2.0 (T3)", "Release: v0.7.0 version bump"]) expect(isBumpLine(t), t).toBe(true);
    for (const t of ["Search (T2)", "Fix: the version label shows v0.x.x (T108)", "Bump the rim's shadow (T4)", "Version pills on cards (T44)"]) expect(isBumpLine(t), t).toBe(false);
  });

  it("counts no bump line in the state, the plan or the notes", () => {
    const lines = [L("The v0.7.0 version bump (T7, Q-v070bump)", { id: "F37" }), L("Bump version to 0.7.0", { id: "F36" }), L("Fix: the rim (T2)"), L("Search (T3)")];
    const s = releaseState(lines, [{ tag: "v0.6.0" }], []);
    expect(s.count).toBe(2);
    expect(s.lines.map((l: { text: string }) => l.text)).toEqual(["Fix: the rim (T2)", "Search (T3)"]);
    const plan = autoPlan(lines, [{ tag: "v0.6.0" }], []);
    expect(plan).toEqual([{ version: "v0.7.0", items: ["T3", "T2"], status: "planned" }]);
    // a bump only: nothing to plan, nothing counted
    const bumpOnly = [L("Bump version to 0.7.0", { id: "F36" })];
    expect(releaseState(bumpOnly, [{ tag: "v0.6.0" }], []).count).toBe(0);
    expect(autoPlan(bumpOnly, [{ tag: "v0.6.0" }], [])).toEqual([]);
    // a version that names a bump line by hand leaves it out of its notes
    expect(notesOf({ version: "v0.7.0", items: ["T7", "T3"], status: "planned" }, lines)).toBe("Features: Search (T3)");
  });

  it("the CLI's plan leaves a done line that reads as a bump out", () => {
    write(data("team-status.json"), { updated: new Date().toISOString(), people: [{ who: "PM" }], done: ["The v0.7.0 version bump (T7, Q-v070bump)", "Search (T3)"] });
    const r = run("release", ["plan"]);
    expect(r.code).toBe(0);
    const plan = read(data("releases.json"));
    expect(plan.flatMap((v: { items: string[] }) => v.items)).toEqual(["T3"]);
  });
});

describe("ringmaster done", () => {
  it("--help and -h print the usage and write nothing", () => {
    for (const flag of ["--help", "-h"]) {
      const r = run("done", [flag]);
      expect(r.code).toBe(0);
      expect(r.out).toBe("usage: ringmaster done --fix|--feature|--breaking '<text>' [--area harness|board|project] [--fixes <code>|old] | ringmaster done --edit <code> [--fix|--feature|--breaking] [--area …] [--fixes …] '<words>' | ringmaster done --drop [<n>|'<text>']");
    }
    expect(read(data("team-status.json")).done).toEqual([]);
  });

  it("refuses a line starting with \"-\"", () => {
    for (const args of [["-x the rim"], ["--done", "the rim"], ["-"]]) {
      const r = run("done", args);
      expect(r.code).toBe(2);
      expect(r.err).toContain(`a done line can't start with "-"`);
    }
    expect(read(data("team-status.json")).done).toEqual([]);
  });

  it("still writes an ordinary line", () => {
    const r = run("done", ["--feature", "The rim (T2)"]);
    expect(r.code).toBe(0);
    expect(read(data("team-status.json")).done).toEqual(["The rim (T2)"]);
  });
});
