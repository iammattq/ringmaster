// T311 (D-boardpath): a board row's `tree` is written relative to the project's main checkout ("../proj-team/eng1"),
// so a data folder kept in the repo (docs/ in a project that keeps its data there) holds no home path and its push passes T306's check. Every
// reader resolves it against the project; an older row's full path is read as before and rewritten on the next write.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PROJECT, projectPaths, treeAt, treeRow } from "../core/paths.mjs";
import { tidy } from "../core/status.mjs";
import { memberAt } from "../core/permission.mjs";
import { memberBranches } from "../core/notices.mjs";
import { staleRows } from "../core/pool.mjs";
import { pulse } from "../core/board/pulse.mjs";

const CORE = path.resolve(__dirname, "..", "core");
let dir: string, repo: string, team: string;

function env(extra: Record<string, string> = {}) {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !/^(RINGMASTER_|HEAVY_|CLAUDE)/.test(k)) e[k] = v;
  // HOME is the scratch folder, so the project sits in "the home folder" as the designer's do
  return {
    ...e, HOME: dir, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: dir + "/state", RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json",
    RINGMASTER_TMP: dir + "/tmp", RINGMASTER_TMP_USAGE: "0,100", RINGMASTER_CLAUDE_SESSIONS: dir + "/sessions", RINGMASTER_CLAUDE_PROJECTS: dir + "/cp",
    SESSIONS_PROBE: dir + "/probe.json", SESSIONS_SYSTEMCTL: "false", HEAVY_LOCK_DIR: dir + "/locks", ...extra,
  };
}
const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === "string" ? v : JSON.stringify(v, null, 2)); };
const read = (f: string) => JSON.parse(fs.readFileSync(f, "utf8"));
const data = (rel: string) => path.join(repo, "docs", rel);
const board = () => read(data("team-status.json"));
// run from outside the project, as the watchdog's timer is: a relative row must not resolve against the cwd by luck
const node = (script: string, args: string[] = [], extra: Record<string, string> = {}) => spawnSync("node", [`${CORE}/${script}.mjs`, ...args], { env: env(extra), encoding: "utf8", cwd: dir });
const gitIn = (cwd: string, ...a: string[]) => execFileSync("git", ["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { stdio: "pipe", encoding: "utf8" }).trim();
/** A member's worktree in the team folder, on `branch`. */
const worktree = (name: string, branch: string) => { const t = path.join(team, name); gitIn(repo, "worktree", "add", "-q", "-b", branch, t, "main"); return t; };
/** Every file under a folder, with its text. */
const files = (d: string): [string, string][] => fs.readdirSync(d, { withFileTypes: true }).flatMap(f => f.isDirectory() ? files(path.join(d, f.name)) : [[path.join(d, f.name), fs.readFileSync(path.join(d, f.name), "utf8")] as [string, string]]);
/** A folder far from the project, to run in-process readers from: a relative row (whose "../" climb would stop at "/"
 *  from a shallow folder, landing where it was meant to) can't resolve against the cwd by luck. */
const deep = () => { const d = path.join(dir, "a/b/c/d/e/f/g/h"); fs.mkdirSync(d, { recursive: true }); return d; };
/** A row's two forms: the full path an older board holds, and the relative one T311 writes (against `root`). */
const forms = (abs: string, root = repo) => [["an old full path", abs], ["a relative path", path.relative(root, abs)]] as const;

beforeEach(() => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-t311-")));
  repo = dir + "/proj";
  team = dir + "/proj-team";
  fs.mkdirSync(repo, { recursive: true });
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  // the data folder is in the repo, as a project that keeps its data in docs/ does
  put(repo + "/.ringmaster/config.json", { name: "proj", dataDir: "docs", pool: 3, suite: "true" });
  put(data("team-status.json"), { updated: "x", people: [{ who: "PM" }], done: [] });
  put(dir + "/machine.json", {});
  gitIn(repo, "add", "-A");
  gitIn(repo, "commit", "-qm", "start");
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
/** Waits for the suite a merge started in the background (`node core/suite.mjs _run <id>`) to exit. */
async function suiteDone() {
  const id = read(dir + "/state/main-suite.json").id;
  const running = () => fs.readdirSync("/proc").filter(p => /^\d+$/.test(p)).some(p => {
    try { return fs.readFileSync(`/proc/${p}/cmdline`, "utf8").endsWith(`suite.mjs\0_run\0${id}\0`); } catch { return false; }
  });
  for (let i = 0; i < 300 && running(); i++) await new Promise(r => setTimeout(r, 100));
  expect(running()).toBe(false);
}

describe("treeAt and treeRow (core/paths.mjs)", () => {
  it("writes a full path relative to the project, and reads either form as a full path", () => {
    expect(treeRow("/p/proj-team/eng1", "/p/proj")).toBe("../proj-team/eng1");
    expect(treeRow("../proj-team/eng1", "/p/proj")).toBe("../proj-team/eng1");
    expect(treeRow("/p/proj", "/p/proj")).toBe(".");
    expect(treeAt("../proj-team/eng1", "/p/proj")).toBe("/p/proj-team/eng1");
    expect(treeAt("/old/full/eng1", "/p/proj")).toBe("/old/full/eng1");
    expect(treeAt(undefined, "/p/proj")).toBe("");
    // with no project to resolve against, either form is left as it is
    expect(treeAt("../t/eng1", "")).toBe("../t/eng1");
    expect(treeRow("/t/eng1", "")).toBe("/t/eng1");
  });

  it("tidy rewrites an old row's full path relative, and leaves a relative one", () => {
    const b = tidy({ people: [{ who: "eng1", tree: "/p/proj-team/eng1" }, { who: "eng2", tree: "../proj-team/eng2" }, { who: "lev", tree: "/p/levain-team/lev" }, { who: "PM" }] }, "/p/proj");
    expect(b.people.map((p: { tree?: string }) => p.tree)).toEqual(["../proj-team/eng1", "../proj-team/eng2", "../levain-team/lev", undefined]);
  });
});

describe("the board's data folder holds no home path", () => {
  it("a member's row added by `ringmaster status` and --park is relative; an old row is rewritten; no file in docs/ names the home folder", () => {
    worktree("eng1", "feature/a");
    worktree("eng2", "feature/b");
    // an old row, written in full before T311
    put(data("team-status.json"), { updated: "x", people: [{ who: "PM" }, { who: "eng1", tree: team + "/eng1", now: "T1: a" }], done: [] });
    const r = node("status", [JSON.stringify({ eng2: "T2: b" })]);
    expect(r.status, r.stderr).toBe(0);
    expect(node("status", ["--park", "eng3", "waiting on T2"]).status).toBe(0);
    const rows = board().people;
    expect(rows.map((p: { who: string; tree?: string }) => [p.who, p.tree])).toEqual([["PM", undefined], ["eng1", "../proj-team/eng1"], ["eng2", "../proj-team/eng2"], ["eng3", "../proj-team/eng3"]]);
    // the push check's question: no file the board wrote names the home folder
    for (const [f, text] of files(repo + "/docs")) {
      expect(text, f).not.toContain(dir);
      expect(text, f).not.toContain(os.homedir() + "/");
    }
  });
});

describe("every reader of a row's tree takes both forms", () => {
  for (const [form, which] of [["an old full path", 0], ["a relative path", 1]] as const) {
    it(`check-in finds the member's branch (${form})`, () => {
      const t = worktree("eng1", "feature/c");
      put(data("team-status.json"), { updated: new Date().toISOString(), people: [{ who: "eng1", tree: forms(t)[which][1], now: "T1: a" }], done: [] });
      node("checkin");
      expect(read(dir + "/state/checkin.json").heads.eng1).toMatchObject({ tree: t, branch: "feature/c" });
    });

    it(`the watchdog reads the member's worktree (${form})`, () => {
      const t = worktree("eng1", "feature/d");
      put(data("team-status.json"), { people: [{ who: "eng1", tree: forms(t)[which][1], now: "T1: a" }] });
      expect(node("watchdog").status).toBe(0);
      expect(read(data("watch.json")).people.eng1).toMatchObject({ branch: "feature/d", state: "stopped" });
      // the board itself is left as it was: the watchdog never writes it
      expect(board().people[0].tree).toBe(forms(t)[which][1]);
    });

    it(`a merge's close step sees the member's uncommitted work (${form})`, async () => {
      const t = worktree("eng1", "fix/t80");
      put(path.join(t, "a.txt"), "x\n");
      gitIn(t, "add", "a.txt");
      gitIn(t, "commit", "-qm", "T80: columns snap");
      put(path.join(t, "wip.txt"), "unsaved\n");
      put(data("team-status.json"), { updated: new Date().toISOString(), people: [{ who: "PM" }, { who: "eng1", tree: forms(t)[which][1], now: "T80: columns snap" }], done: [] });
      put(data("decisions.json"), { decide: [], look: [], run: [] });
      put(data("decisions-answers.json"), {});
      put(data("taken.json"), [{ id: "T80", text: "card", at: "t", tier: "S" }]);
      node("reviewed", ["fix/t80", gitIn(t, "rev-parse", "--short=10", "HEAD")], { RINGMASTER_PM: "1" });
      const m = node("merge", ["fix/t80", "--fix", "--area", "harness"], { RINGMASTER_MERGE_NO_SYNC: "1", RINGMASTER_SUITE_ON: "laptop", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" });
      expect(m.status, m.stderr).toBe(0);
      expect(m.stdout.split("\n")).toContain("close: eng1's worktree has uncommitted work; left open");
      // the merge's own board write leaves the row relative
      expect(board().people.find((p: { who: string }) => p.who === "eng1").tree).toBe("../proj-team/eng1");
      // the merge's suite on main runs in the background (core/suite.mjs): done before the scratch folder goes (T327;
      // on a slower machine it still wrote there, and the clean-up failed: ENOTEMPTY)
      await suiteDone();
    }, 60_000);

    it(`the board's pulse reads the member's git and keys it by the row's own tree (${form})`, () => {
      const t = worktree("eng1", "feature/e");
      const row = forms(t)[which][1];
      put(data("team-status.json"), { people: [{ who: "eng1", tree: row }] });
      const was = process.cwd();
      process.chdir(deep());
      try { expect(pulse(projectPaths(repo)).trees[row]).toMatchObject({ branch: "feature/e" }); } finally { process.chdir(was); }
    });

    it(`permission, notices and the pool's stale rows find the member's worktree (${form}; resolved against this process's project)`, () => {
      const t = worktree("eng7", "feature/f");
      const row = forms(t, PROJECT)[which][1];
      const was = process.cwd();
      process.chdir(deep());
      try {
        // a name other than the folder's, which memberAt falls back on
        expect(memberAt(t + "/", { people: [{ who: "lev (x)", tree: row }] })).toBe("lev");
        expect(memberBranches({ people: [{ who: "eng7", tree: row }] }, "")).toEqual([expect.objectContaining({ name: "eng7", tree: t, branch: "feature/f" })]);
        const s = staleRows({ size: 3, board: { people: [{ who: "eng7", tree: row }] }, live: [t + "/sub"] });
        expect(s.keep).toEqual([{ name: "eng7", why: "a Claude session is running in its worktree" }]);
      } finally { process.chdir(was); }
    });

    it(`stats finds the member's transcripts from its row (${form})`, () => {
      // the worktree is outside the team folder (as a role member's in another project's team is), so only its row names it
      const t = path.join(dir, "elsewhere", "eng1");
      fs.mkdirSync(path.dirname(t), { recursive: true });
      gitIn(repo, "worktree", "add", "-q", "-b", "feature/g", t, "main");
      put(data("team-status.json"), { people: [{ who: "eng1", now: "T9: the thing", tree: forms(t)[which][1] }], done: [] });
      const at = (s: number) => new Date(Date.now() - 3600_000 + s * 1000).toISOString();
      const lines = [
        { type: "user", timestamp: at(0), message: { role: "user", content: `<cross-session-message from="x" from-name="pm-proj">\nYour task is T9: the thing. Brief: /x/tasks/T9-thing.md\n</cross-session-message>` } },
        { type: "assistant", timestamp: at(60), message: { id: "m1", model: "claude-opus-5-5", role: "assistant", usage: { input_tokens: 10, output_tokens: 100, cache_read_input_tokens: 0 } } },
      ];
      put(`${dir}/cp/${t.replace(/[^A-Za-z0-9]/g, "-")}/a.jsonl`, lines.map(l => JSON.stringify(l)).join("\n") + "\n");
      const r = node("stats", ["done", "eng1", "T9: landed"]);
      expect(r.stdout, r.stderr).toMatch(/^stats: T9 /);
    });
  }
});
