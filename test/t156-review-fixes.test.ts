// T156: fixes from the v0.10.0 PM review. `withdraw` for an unanswered queue item; `merge --done` on an S branch and
// usage refusals that say what's wrong; `done --edit` rewording a done line by its code (T517 took the red main's held
// merges and the Rerun with it). Run as the CLI runs them against a scratch project and its git repo.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { removeScratch } from "./helpers/scratch-leftovers";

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
const lines = (n: number, tag = "x") => Array.from({ length: n }, (_, i) => `${tag}${i}`).join("\n") + "\n";
const head = (cwd: string) => gitIn(cwd, "rev-parse", "--short=10", "HEAD");
const doneLines = () => read(data("team-status.json")).done as string[];
const setDone = (done: string[]) => { const b = read(data("team-status.json")); b.done = done; write(data("team-status.json"), b); };

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-t156-"));
  repo = dir + "/proj";
  state = dir + "/state";
  team = dir + "/proj-team";
  fs.mkdirSync(repo, { recursive: true });
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  write(path.join(repo, ".gitignore"), ".ringmaster/\n");
  commit(repo, "board/src/a.tsx", lines(10, "a"), "start");
  write(data("config.json"), { name: "proj", dataDir: ".ringmaster", suite: "true" });
  write(data("decisions.json"), { decide: [], look: [], run: [] });
  write(data("decisions-answers.json"), {});
  write(data("team-status.json"), { updated: new Date().toISOString(), people: [{ who: "PM" }], done: [] });
  write(dir + "/machine.json", {});
});
// an S merge leaves the suite on main running detached in dir: wait for it before the dir goes (T358)
afterEach(() => removeScratch(dir), 45_000);

describe("withdraw (T156 finding 4)", () => {
  it("removes an unanswered decide, look or run item, logging the why; refuses one with an answer, or none on the queue", () => {
    write(data("decisions.json"), {
      decide: [{ id: "D-redfix", title: "Fix the red?", q: "?", options: ["A", "B"] }, { id: "D2", title: "Two", q: "?" }],
      look: [{ id: "L1", title: "A look", for: "D-redfix" }],
      run: [{ id: "R-x", title: "Run it", what: "x", commands: [] }],
    });
    write(data("decisions-answers.json"), { D2: "A" });
    const ok = run("withdraw", ["D-redfix", "superseded by T155"]);
    expect(ok.code, ok.err).toBe(0);
    expect(ok.out).toContain("D-redfix withdrawn (decide): superseded by T155");
    expect(ok.out).toContain("its look L1 is still on the queue");
    expect(read(data("decisions.json")).decide.map((d: { id: string }) => d.id)).toEqual(["D2"]);
    expect(read(data("pm-log.json"))[0]).toMatchObject({ text: "Withdrew D-redfix (Fix the red?): superseded by T155", kind: "other" });
    expect(read(state + "/bell-cleared.json")).toContain("D-redfix");
    expect(run("withdraw", ["R-x", "done by hand"]).code).toBe(0);
    expect(read(data("decisions.json")).run).toEqual([]);
    // answered: that's answer's
    const answered = run("withdraw", ["D2", "not needed"]);
    expect(answered.code).toBe(1);
    expect(answered.err).toContain('the designer has answered D2 ("A"): act on it and clear it with ringmaster answer D2');
    expect(read(data("decisions.json")).decide.map((d: { id: string }) => d.id)).toEqual(["D2"]);
    expect(run("withdraw", ["D9", "gone"]).err).toContain("D9 isn't on the queue");
    expect(run("withdraw", ["L1"]).code).toBe(2);
  });
});

describe("done lines for small fixes (T156 finding 3)", () => {
  const merge = (args: string[]) => run("merge", [...args, "--feature"]);
  function sCards(ids: number[], branch: string, name = "eng1") {
    write(data("taken.json"), ids.map(n => ({ id: `T${n}`, text: `card ${n}`, at: "t", tier: "S" })));
    const t = member(name, branch);
    for (const n of ids) commit(t, `src/f${n}.ts`, lines(5, `f${n}`), `T${n}: pileEmpty sits below its hooks ${n}`);
    run("reviewed", [branch, head(t)]);
    return t;
  }

  it("merge --done on an S branch writes those words as its done line", () => {
    sCards([154], "fix/t154");
    const ok = merge(["fix/t154", "--done", "The empty pile's message sits below its hooks"]);
    expect(ok.code, ok.err).toBe(0);
    expect(doneLines()).toContain("The empty pile's message sits below its hooks (T154, eng1)");
    expect(git("log", "-1", "--format=%s", "main")).toBe("Merge t154: The empty pile's message sits below its hooks (T154)");
  });

  it("merge --done on a batch is refused, naming why, and merges nothing", () => {
    sCards([160, 161], "fix/t160-t161");
    const r = merge(["fix/t160-t161", "--done", "Two fixes"]);
    expect(r.code).toBe(1);
    expect(r.err).toContain("--done gives one done line, but fix/t160-t161 is a batch of 2 fixes (T160, T161)");
    expect(r.err).toContain("ringmaster done --edit <code>");
    expect(git("log", "-1", "--format=%s", "main")).toBe("start");
  });

  it("a usage refusal names the flag combination that's wrong", () => {
    const cases: [string[], string][] = [
      [["fix/t1", "--expect", "Merge"], "--expect checks the designer's answer to a decide or look, and an S merge (no id) has none"],
      [["fix/t1", "--look-expect", "Good"], "--look-expect checks the designer's answer"],
      [["fix/t1", "--done"], "--done needs the done line's words"],
      [["fix/t1", "--member"], "--member needs a member's name"],
      [["fix/t1", "--force"], "--force isn't a merge flag"],
      [["fix/t1", "D1", "L1"], "one branch and at most one decide or look, not 3 words"],
      [[], "no branch named"],
    ];
    for (const [args, want] of cases) {
      const r = merge(args);
      expect(r.code, args.join(" ")).toBe(2);
      expect(r.err).toContain(want);
      expect(r.err).toContain("ringmaster merge <branch>");
    }
  });

  it("done --edit rewords the line by its code, keeping the parenthetical; refuses none or several, naming them", () => {
    setDone(["PileEmpty below hooks (T154, eng1)", "Phone menu: Work board row (T153, L-T153, eng2)", "Old one (T150)", "Again (T150, eng3)"]);
    write(data("board-ids.json"), { last: { T: 0, Q: 0, F: 4 }, queued: {}, done: { "PileEmpty below hooks (T154, eng1)": "F4" } });
    const ok = run("done", ["--edit", "T154", "The empty pile's message sits below its hooks"]);
    expect(ok.code, ok.err).toBe(0);
    expect(doneLines()[0]).toBe("The empty pile's message sits below its hooks (T154, eng1)");
    // its card number moves with it
    expect(read(data("board-ids.json")).done).toEqual({ "The empty pile's message sits below its hooks (T154, eng1)": "F4" });
    // a code written as the parenthetical has it
    expect(run("done", ["--edit", "L-T153", "The phone menu has a Work board row"]).code).toBe(0);
    expect(doneLines()[1]).toBe("The phone menu has a Work board row (T153, L-T153, eng2)");
    const none = run("done", ["--edit", "T999", "x"]);
    expect(none.code).toBe(1);
    expect(none.err).toContain("no done line names T999 in its final parenthetical");
    const several = run("done", ["--edit", "T150", "x"]);
    expect(several.code).toBe(1);
    expect(several.err).toContain('2 done lines name T150: "Old one (T150)"; "Again (T150, eng3)"');
    expect(run("done", ["--edit", "T154"]).code).toBe(2);
  });

  it("the release notes read the reworded line: release status, and a Cut item left from before T636 (notes and tag message)", () => {
    setDone(["PileEmpty below hooks (T154, eng1)"]);
    expect(run("release", ["plan", "v0.1.0", "T154"]).code).toBe(0);
    const ready = run("release", ["ready", "v0.1.0"]);
    expect(ready.code, ready.err).toBe(0);
    // ready posts no Cut item since T636; one posted before it is still reworded
    const q = read(data("decisions.json"));
    q.run.push({ id: "R-cut-v0.1.0", title: "Cut v0.1.0", what: "w", note: "Features: PileEmpty below hooks (T154, eng1)", commands: ["git tag -a v0.1.0 main -m 'v0.1.0\n\nFeatures: PileEmpty below hooks (T154, eng1)'"] });
    fs.writeFileSync(data("decisions.json"), JSON.stringify(q));
    const cut = () => read(data("decisions.json")).run.find((r: { id: string }) => r.id === "R-cut-v0.1.0");
    expect(cut().note).toContain("PileEmpty below hooks");
    expect(run("done", ["--edit", "T154", "The pile's empty message isn't hidden by its hooks"]).out).toContain("the Cut item's notes and tag message too");
    expect(run("release", ["status"]).out).toContain("The pile's empty message isn't hidden by its hooks (T154, eng1)");
    expect(cut().note).toContain("The pile's empty message isn't hidden by its hooks");
    expect(cut().note).not.toContain("PileEmpty");
    expect(cut().commands[0]).toContain("The pile'\\''s empty message isn'\\''t hidden by its hooks");
    expect(cut().commands[0]).not.toContain("PileEmpty");
  });
});
