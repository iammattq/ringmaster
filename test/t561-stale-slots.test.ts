// T561: a stale blocker or an idle finished member never holds a slot unseen. A merge or `next close` closes the
// blockers filed on its branch and names its open questions, never closing one (step 1); the pool reads a blocker on a
// merged branch as stale, never a question (step 2); the check-in asks the
// designer once to close a member idle after its card landed or closed (step 3); `team auto`'s refused start puts the
// per-member reasons on the queued card's hold (step 4). Run as the CLI runs them, against a scratch project and repo.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { idleFinished, idleRun } from "../core/checkin.mjs";

const CORE = path.resolve(__dirname, "..", "core");
let dir: string, repo: string, state: string, team: string;

function env(extra: Record<string, string> = {}) {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && !k.startsWith("HEAVY_") && !k.startsWith("CLAUDE")) e[k] = v;
  return { ...e, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: state, RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_TMP: dir + "/tmp", RINGMASTER_MERGE_NO_SYNC: "1", RINGMASTER_SUITE_ON: "laptop", RINGMASTER_CLAUDE_SESSIONS: dir + "/sessions", RINGMASTER_CLAUDE_PROJECTS: dir + "/cp", SESSIONS_PROBE: dir + "/probe.json", SESSIONS_SYSTEMCTL: "false", HEAVY_LOCK_DIR: dir + "/locks", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t", ...extra };
}
const data = (rel: string) => path.join(repo, ".ringmaster", rel);
function write(file: string, value: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value, null, 2));
}
const read = (file: string) => JSON.parse(fs.readFileSync(file, "utf8"));
function run(script: string, args: string[] = [], extra: Record<string, string> = {}) {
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
/** A worktree in the team folder on a new `branch`, with one commit when `msg` is given. */
function tree(name: string, branch: string, msg?: string) {
  const t = path.join(team, name);
  git("worktree", "add", "-q", "-b", branch, t, "main");
  if (msg) commit(t, `${name}.txt`, "x\n", msg);
  return t;
}
const head = (cwd: string) => gitIn(cwd, "rev-parse", "--short=10", "HEAD");
const inbox = (name: string, line: object) => fs.appendFileSync((fs.mkdirSync(data("inbox"), { recursive: true }), data(`inbox/${name}.jsonl`)), JSON.stringify({ at: new Date().toISOString(), text: "x", ...line }) + "\n");
const last = (name: string) => fs.readFileSync(data(`inbox/${name}.jsonl`), "utf8").trim().split("\n").map(l => JSON.parse(l)).at(-1);
/** A --no-ff merge into main, `minAgo` minutes ago. */
function mergeIn(branch: string, msg: string, minAgo = 0) {
  const when = new Date(Date.now() - minAgo * 60_000).toISOString();
  execFileSync("git", ["-C", repo, "merge", "--no-ff", "-q", "-m", msg, branch], { stdio: "pipe", env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t", GIT_AUTHOR_DATE: when, GIT_COMMITTER_DATE: when } });
}
const procStart = () => fs.readFileSync(`/proc/${process.pid}/stat`, "utf8").split(") ")[1].split(" ")[19];

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-t561-"));
  repo = dir + "/proj";
  state = dir + "/state";
  team = dir + "/proj-team";
  fs.mkdirSync(repo, { recursive: true });
  fs.mkdirSync(dir + "/sessions", { recursive: true });
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  write(path.join(repo, ".gitignore"), ".ringmaster/\n");
  commit(repo, "app.txt", "one\n", "start");
  write(data("config.json"), { name: "proj", dataDir: ".ringmaster", suite: "true", pool: 1 });
  write(data("decisions.json"), { decide: [], look: [], run: [] });
  write(data("decisions-answers.json"), {});
  write(data("team-status.json"), { updated: new Date().toISOString(), people: [{ who: "PM" }], done: [] });
  write(dir + "/machine.json", {});
  write(dir + "/probe.json", {});
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

describe("step 1: a merge or a close closes the asks filed on its branch", () => {
  it("a merge closes a blocker on the merged branch (no branch on the line: its worktree's), and leaves other branches' asks", () => {
    const t = tree("eng2", "feature/t205-icon", "T205: the icon");
    tree("eng3", "feature/t206-other", "T206: other");
    inbox("eng2", { kind: "blocked", text: "agy's allowance is under the floor" });
    inbox("eng3", { kind: "blocked", text: "stuck elsewhere" });
    write(data("decisions.json"), { decide: [], look: [{ id: "L-T205", title: "The icon (T205)", what: "open it", kind: "feature", branch: "feature/t205-icon", verifiedAt: head(t) }], run: [] });
    write(data("decisions-answers.json"), { "L-T205": "Good" });
    const r = run("merge", ["feature/t205-icon", "L-T205"]);
    expect(r.code, r.err).toBe(0);
    expect(r.out.split("\n")).toContain("asks: closed eng2's blocker (filed on feature/t205-icon)");
    expect(last("eng2")).toMatchObject({ kind: "answer", by: "harness", branch: "feature/t205-icon", text: "harness: feature/t205-icon merged into main (L-T205), so this blocker is closed: nothing to answer." });
    expect(last("eng3")).toMatchObject({ kind: "blocked", text: "stuck elsewhere" });
  });

  it("a merge never closes a question, even with nothing about it on the queue: it names it as the designer's to answer", () => {
    const t = tree("eng2", "feature/t205-icon", "T205: the icon");
    inbox("eng2", { kind: "question", text: "also cover the Mac?" });
    write(data("decisions.json"), { decide: [], look: [{ id: "L-T205", title: "The icon (T205)", what: "open it", kind: "feature", branch: "feature/t205-icon", verifiedAt: head(t) }], run: [] });
    write(data("decisions-answers.json"), { "L-T205": "Good" });
    const r = run("merge", ["feature/t205-icon", "L-T205"]);
    expect(r.code, r.err).toBe(0);
    expect(r.out).not.toContain("asks: closed");
    expect(r.out.split("\n")).toContain("asks: still open, the designer's to answer: eng2's question (filed on feature/t205-icon)");
    expect(last("eng2")).toMatchObject({ kind: "question", text: "also cover the Mac?" });
  });

  it("ringmaster next close closes a blocker filed on a branch carrying the card's code", () => {
    write(data("taken.json"), [{ id: "T80", text: "card", at: "t" }, { id: "T81", text: "other", at: "t" }]);
    tree("eng3", "fix/t80-columns");
    tree("eng4", "fix/t81-rows");
    inbox("eng3", { kind: "blocked", text: "can't go on" });
    inbox("eng4", { kind: "blocked", text: "can't go on either" });
    const r = run("next", ["close", "T80", "the designer dropped it"]);
    expect(r.code, r.err).toBe(0);
    expect(r.out.split("\n")).toEqual(["Closed: T80 (the designer dropped it)", "Closed with it: eng3's blocker (on fix/t80-columns)"]);
    expect(last("eng3")).toMatchObject({ kind: "answer", text: "harness: T80 was closed (the designer dropped it), so this blocker is closed: nothing to answer." });
    expect(last("eng4")).toMatchObject({ kind: "blocked" });
    // a question on the closed card's branch is named, never closed
    tree("eng5", "fix/t81-more");
    inbox("eng5", { kind: "question", text: "keep the rows?" });
    const q = run("next", ["close", "T81", "dropped too"]);
    expect(q.out.split("\n")).toContain("Still open, the designer's to answer: eng5's question (on fix/t81-more)");
    expect(last("eng5")).toMatchObject({ kind: "question" });
  });
});

describe("step 2: the pool reads a blocker on a merged branch as stale", () => {
  it("a member whose only open ask is a blocker on a merged branch is free; on a fresh or unmerged branch it isn't", () => {
    const t = tree("eng1", "feature/t9-x", "T9: x");
    inbox("eng1", { kind: "blocked", text: "allowance under the floor" });
    expect(run("pool", ["pick"]).err).toContain(`eng1: its blocker is unanswered ("allowance under the floor")`);
    mergeIn("feature/t9-x", "Merge t9-x: x (T9)");
    const r = run("pool", ["pick"]);
    expect(r.code, r.err).toBe(0);
    expect(r.out).toBe("eng1");
    // a question on the merged branch still holds it: the designer's to answer
    inbox("eng1", { kind: "question", text: "also the Mac?" });
    expect(run("pool", ["pick"]).err).toContain("eng1: its question is unanswered");
    // a branch with no commits of its own points at main's own line: that is no merge, the blocker holds
    gitIn(t, "checkout", "-q", "-b", "feature/t10-new", "main");
    inbox("eng1", { kind: "blocked", text: "new blocker" });
    expect(run("pool", ["pick"]).code).toBe(1);
  });

  it("a stacked branch with no commits yet (its tip is its merged base's) isn't merged: its blocker holds", () => {
    const t = tree("eng1", "feature/t9-x", "T9: x");
    mergeIn("feature/t9-x", "Merge t9-x: x (T9)");
    gitIn(t, "checkout", "-q", "-b", "feature/t10-stack", "feature/t9-x");
    inbox("eng1", { kind: "blocked", text: "stacked and stuck" });
    expect(run("pool", ["pick"]).err).toContain("eng1: its blocker is unanswered");
    // git's own merge subject names the branch too
    commit(t, "s.txt", "s\n", "T10: s");
    mergeIn("feature/t10-stack", "Merge branch 'feature/t10-stack'");
    expect(run("pool", ["pick"]).out).toBe("eng1");
  });
});

describe("step 3: the check-in asks once to close a member idle after its card landed or closed", () => {
  const min = 60_000, now = Date.parse("2026-12-06T12:00:00Z");
  const base = () => ({ team: "/t", now, sessions: [{ pid: 7, cwd: "/t/eng2", status: "idle", statusUpdatedAt: now - 40 * min }], branchOf: (t: string) => (t === "/t/eng2" ? "feature/t314-balance" : "") });

  it("names a member idle 15+ minutes after its card closed or merged; not before, not busy, not waiting on anyone", () => {
    const closed = [{ id: "T314", text: "x", at: "t", closed: { why: "kept as is", at: new Date(now - 30 * min).toISOString() } }];
    expect(idleFinished({ ...base(), taken: closed })).toEqual([{ name: "eng2", code: "T314", branch: "feature/t314-balance", pid: 7, idleMin: 30, how: "closed", at: now - 30 * min }]);
    // merged with no taken record: the merge's time
    expect(idleFinished({ ...base(), mergedAt: () => now - 20 * min })).toMatchObject([{ code: "T314", how: "merged", idleMin: 20 }]);
    // landed 10 minutes ago: not yet
    expect(idleFinished({ ...base(), mergedAt: () => now - 10 * min })).toEqual([]);
    // a card still running
    expect(idleFinished({ ...base(), taken: [{ id: "T314", text: "x", at: "t" }] })).toEqual([]);
    // busy, at a prompt, an open question, or a decide about the branch: waiting, not finished
    const landed = { mergedAt: () => now - 30 * min };
    expect(idleFinished({ ...base(), ...landed, sessions: [{ ...base().sessions[0], status: "busy" }] })).toEqual([]);
    expect(idleFinished({ ...base(), ...landed, waiting: () => true })).toEqual([]);
    expect(idleFinished({ ...base(), ...landed, asks: () => "question" })).toEqual([]);
    expect(idleFinished({ ...base(), ...landed, designerAbout: () => ({ id: "D1" }) })).toEqual([]);
    // a session outside the team folder isn't a member's
    expect(idleFinished({ ...base(), ...landed, sessions: [{ ...base().sessions[0], cwd: "/elsewhere/eng2" }] })).toEqual([]);
  });

  it("asks for ringmaster close when the registry opened it, else for the window by hand", () => {
    const m = { name: "eng2", code: "T314", branch: "feature/t314-balance", pid: 7, idleMin: 30, how: "closed", at: now - 30 * min };
    expect(idleRun(m, { registered: true })).toMatchObject({ id: "R-idle-eng2-T314", commands: ["ringmaster close eng2"] });
    const loose = idleRun(m);
    expect(loose.commands).toEqual([]);
    expect(loose.what).toContain("didn't start it, so ringmaster close can't: close its window by hand");
  });

  for (const registered of [false, true]) {
    it(`posts one run for a live idle member${registered ? " the registry started" : " the registry didn't start"}, never twice, and closes nothing`, () => {
      tree("eng2", "feature/t314-balance", "T314: tables");
      write(data("taken.json"), [{ id: "T314", text: "x", at: "t", closed: { why: "kept", at: new Date(Date.now() - 60 * min).toISOString() } }]);
      write(`${dir}/sessions/${process.pid}.json`, { pid: process.pid, procStart: procStart(), cwd: `${team}/eng2`, name: "proj-eng2", status: "idle", statusUpdatedAt: Date.now() - 50 * min });
      if (registered) write(state + "/sessions.json", { members: [{ name: "eng2", unit: "ringmaster-proj-eng2-1", tree: `${team}/eng2`, started: Date.now() - 90 * min }] });
      // idle counts from the later of its last status change (50 min ago) and the close (60 min ago)
      expect(run("checkin", ["idle", "--dry"]).out).toBe(`eng2: Close eng2: idle 50 min since T314 closed (feature/t314-balance, pid ${process.pid})`);
      expect(read(data("decisions.json")).run).toEqual([]);
      expect(run("checkin", ["idle"]).out).toContain(": posted");
      const runs = read(data("decisions.json")).run;
      expect(runs).toMatchObject([{ id: "R-idle-eng2-T314", commands: registered ? ["ringmaster close eng2"] : [] }]);
      // answered and gone from the queue: still not asked again for the same member and card
      write(data("decisions.json"), { decide: [], look: [], run: [] });
      expect(run("checkin", ["idle"]).out).toContain(": asked already");
      expect(read(data("decisions.json")).run).toEqual([]);
      expect(fs.existsSync(dir + "/stops")).toBe(false);
    });
  }
});

describe("step 3 against git: merged, stacked, and the plain check-in", () => {
  const min = 60_000;
  const live = (name: string) => write(`${dir}/sessions/${process.pid}.json`, { pid: process.pid, procStart: procStart(), cwd: `${team}/${name}`, name: `proj-${name}`, status: "idle", statusUpdatedAt: Date.now() - 50 * min });

  it("flags a member idle after its branch merged; never one on a stacked branch with no commits yet, nor one with an open question", () => {
    tree("eng2", "feature/t9-x", "T9: x");
    mergeIn("feature/t9-x", "Merge t9-x: x (T9)", 30);
    live("eng2");
    expect(run("checkin", ["idle", "--dry"]).out).toBe(`eng2: Close eng2: idle 30 min since T9 merged (feature/t9-x, pid ${process.pid})`);
    // a question on the merged branch: waiting on the designer, not idle after its card
    inbox("eng2", { kind: "question", text: "also the Mac?", at: new Date(Date.now() - 40 * min).toISOString() });
    expect(run("checkin", ["idle", "--dry"]).out).toBe("none: no member idle after its card landed or closed");
    // stacked on the merged branch, no commits yet: T10 hasn't started, so it hasn't landed
    git("worktree", "add", "-q", "-b", "feature/t10-stack", path.join(team, "eng3"), "feature/t9-x");
    live("eng3");
    expect(run("checkin", ["idle", "--dry"]).out).toBe("none: no member idle after its card landed or closed");
  });

  it("the plain check-in runs the watch and posts the run", () => {
    tree("eng2", "feature/t314-balance", "T314: tables");
    write(data("taken.json"), [{ id: "T314", text: "x", at: "t", closed: { why: "kept", at: new Date(Date.now() - 60 * min).toISOString() } }]);
    live("eng2");
    const r = run("checkin");
    expect(r.code, r.err).toBe(0);
    expect(read(data("decisions.json")).run).toContainEqual(expect.objectContaining({ id: "R-idle-eng2-T314" }));
    expect(read(state + "/idle-finished.json")).toHaveProperty(["eng2 T314"]);
  });
});

describe("step 4: team auto's refused start puts the reasons on the card's hold", () => {
  it("a queued card gets the per-member reasons in plain words; a free member lifts that hold; the PM's own hold stays", () => {
    tree("eng1", "feature/t9-x", "T9: x");
    inbox("eng1", { kind: "blocked", text: "allowance under the floor" });
    write(data("next.json"), [{ id: "T12", text: "card", at: "t" }]);
    const r = run("pool", ["pick", "--card", "feature/t12-thing", "/data/tasks/T12-thing.md"]);
    expect(r.code).toBe(1);
    expect(r.err).toContain("T12 is held with these reasons");
    const hold = read(data("next.json"))[0].hold;
    expect(hold).toMatchObject({ reason: "no free member to start it (pool of 1): eng1: its blocker is open", pool: true });
    // the brief's file name finds it too, and the same reasons keep the hold's time
    run("pool", ["pick", "--card", "feature/x", "tasks/T12-thing.md"]);
    expect(read(data("next.json"))[0].hold.at).toBe(hold.at);
    // the member is free again: the hold this wrote is lifted
    inbox("eng1", { kind: "answer", text: "go on" });
    const ok = run("pool", ["pick", "--card", "feature/t12-thing", "x.md"]);
    expect(ok.out).toBe("eng1");
    expect(ok.err).toContain("T12's no-free-member hold is lifted");
    expect(read(data("next.json"))[0].hold).toBeUndefined();
    // the PM's own hold is kept
    inbox("eng1", { kind: "blocked", text: "again" });
    write(data("next.json"), [{ id: "T12", text: "card", at: "t", hold: { reason: "waits for v1", at: "t" } }]);
    expect(run("pool", ["pick", "--card", "feature/t12-thing", "x.md"]).err).toContain(`T12 keeps its hold ("waits for v1")`);
    expect(read(data("next.json"))[0].hold).toEqual({ reason: "waits for v1", at: "t" });
  });

  it("a taken card's reasons are printed only", () => {
    tree("eng1", "feature/t9-x", "T9: x");
    inbox("eng1", { kind: "blocked", text: "stuck" });
    write(data("next.json"), []);
    write(data("taken.json"), [{ id: "T12", text: "card", at: "t" }]);
    const r = run("pool", ["pick", "--card", "feature/t12-thing", "x.md"]);
    expect(r.code).toBe(1);
    expect(r.err).toContain("T12 is taken (off the queue), so these reasons aren't on the board.");
    expect(read(data("next.json"))).toEqual([]);
  });
});
