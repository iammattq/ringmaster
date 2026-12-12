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

  it("a taken card has no hold line: its reasons go on its thread, once per wording (T597 item 14)", () => {
    tree("eng1", "feature/t9-x", "T9: x");
    inbox("eng1", { kind: "blocked", text: "stuck" });
    write(data("next.json"), []);
    write(data("taken.json"), [{ id: "T12", text: "card", at: "t" }]);
    const r = run("pool", ["pick", "--card", "feature/t12-thing", "x.md"]);
    expect(r.code).toBe(1);
    expect(r.err).toContain("T12 is taken (off the queue), so it has no hold line: these reasons are on its thread.");
    expect(read(data("next.json"))).toEqual([]);
    const thread = () => fs.readFileSync(data("card-chats/T12.jsonl"), "utf8").trim().split("\n").map(l => JSON.parse(l));
    expect(thread()).toMatchObject([{ from: "pm", text: "harness: team auto couldn't start T12: no free member to start it (pool of 1): eng1: its blocker is open" }]);
    expect(run("pool", ["pick", "--card", "feature/t12-thing", "x.md"]).err).toContain("its thread has these reasons already");
    expect(thread()).toHaveLength(1);
  });

  it("a card neither queued nor taken is said, not silently skipped (T597 item 14)", () => {
    tree("eng1", "feature/t9-x", "T9: x");
    inbox("eng1", { kind: "blocked", text: "stuck" });
    write(data("next.json"), []);
    const r = run("pool", ["pick", "--card", "feature/t99-gone", "x.md"]);
    expect(r.code).toBe(1);
    expect(r.err).toContain("feature/t99-gone names no queued or taken card, so these reasons are on no card's hold.");
  });
});

describe("T597: holds and the idle watch (T563 minors)", () => {
  const min = 60_000, now = Date.parse("2026-12-06T12:00:00Z");
  const base = () => ({ team: "/t", now, sessions: [{ pid: 7, cwd: "/t/eng2", status: "idle", statusUpdatedAt: now - 40 * min }], branchOf: (t: string) => (t.startsWith("/t/") ? "feature/t314-balance" : "") });
  const card = (finished?: object) => [{ id: "T314", text: "x", at: "t", ...(finished ? { finished } : {}) }];

  it("11. ringmaster show prints a card's hold and a question's text with its answers", () => {
    write(data("next.json"), [{ id: "T40", text: "card", at: "t", hold: { reason: "waits for the header", after: ["T38", "T39"], merged: true, at: "2026-12-11T10:00:00Z" } }, { id: "T41", text: "free", at: "t" }]);
    let r = run("show", ["T40"]);
    expect(r.code, r.err).toBe(0);
    expect(JSON.parse(r.out).id).toBe("T40");
    expect(r.err).toBe(`T40: a queued card; held since 2026-12-11T10:00:00Z: "waits for the header"; --after T38, T39 (merged)`);
    expect(run("show", ["T41"]).err).toBe("T41: a queued card; not held");
    write(data("taken.json"), [{ id: "T42", text: "t", at: "t", closed: { why: "dropped", at: "t" } }]);
    expect(run("show", ["T42"]).err).toBe("T42: a taken card, closed (dropped); not held");
    write(data("questions.json"), [{ id: "Q9", at: "t", text: "Why the gap?" }, { id: "Q10", at: "t", text: "And now?", followUp: "Q9" }]);
    write(data("question-answers.json"), { Q9: { at: "t", text: "The header pads it." } });
    r = run("show", ["Q9"]);
    expect(r.code, r.err).toBe(0);
    expect(JSON.parse(r.out)).toMatchObject({ question: { id: "Q9" }, answer: { text: "The header pads it." }, thread: [{ id: "Q10", answer: null }] });
    expect(r.err.split("\n")).toEqual([`Q9: "Why the gap?"`, `  answer: "The header pads it."`, `Q10 (follow-up): "And now?"`, "  answer: none yet"]);
    expect(run("show", ["Q99"]).code).toBe(1);
  });

  it("12. a fast-forward merge reads as merged; a fresh branch, or one stacked with no commits, doesn't", async () => {
    const { mergedBranch } = await import("../core/pool.mjs");
    tree("eng2", "feature/t50-ff", "T50: ff");
    git("worktree", "add", "-q", "-b", "feature/t51-fresh", path.join(team, "eng3"), "main");
    expect(mergedBranch("feature/t50-ff", repo)).toBe(false);
    git("merge", "-q", "--ff-only", "feature/t50-ff");
    expect(mergedBranch("feature/t50-ff", repo)).toBe(true);
    // made from main before the merge, never moved: still on main's line, but not merged
    expect(mergedBranch("feature/t51-fresh", repo)).toBe(false);
    git("worktree", "add", "-q", "-b", "feature/t52-stack", path.join(team, "eng4"), "feature/t50-ff");
    expect(mergedBranch("feature/t52-stack", repo)).toBe(false);
    // main fast-forwarded into a branch with no commits of its own (a project's brief branch): not merged either
    gitIn(path.join(team, "eng3"), "merge", "-q", "--ff-only", "main");
    expect(mergedBranch("feature/t51-fresh", repo)).toBe(false);
    // a branch merged --no-ff, then main fast-forwarded into it (a project's stacked part): merged
    const t = tree("eng5", "feature/t53-later", "T53: later");
    mergeIn("feature/t53-later", "Merge t53");
    gitIn(t, "merge", "-q", "--ff-only", "main");
    expect(mergedBranch("feature/t53-later", repo)).toBe(true);
    // a used branch reset onto main (a recycled worktree): its old commits don't make it merged
    const r = tree("eng6", "feature/t54-reused", "T54: never merged");
    gitIn(r, "reset", "-q", "--hard", "main");
    expect(mergedBranch("feature/t54-reused", repo)).toBe(false);
    // a stacked branch with no commits, rebased onto main after its base merged --no-ff: its tip is main's merge commit
    // and its reflog says only "rebase (finish)": not merged
    tree("eng7", "feature/t56-base", "T56: base");
    const st = path.join(team, "eng8");
    git("worktree", "add", "-q", "-b", "feature/t57-stack", st, "feature/t56-base");
    mergeIn("feature/t56-base", "Merge t56");
    gitIn(st, "rebase", "-q", "main");
    expect(gitIn(st, "reflog", "show", "--format=%gs", "refs/heads/feature/t57-stack")).toMatch(/^rebase \(finish\)/);
    expect(mergedBranch("feature/t57-stack", repo)).toBe(false);
  });

  it("15. plainWhy drops a whole quoted excerpt, a parenthesis left open, and close()'s refusal's name, flag and path", async () => {
    const { plainWhy } = await import("../core/pool.mjs");
    expect(plainWhy(`its question is unanswered ("why (the gap: ringmaster reply eng9 x"): ringmaster reply eng1 first`)).toBe("its question is open");
    expect(plainWhy(`its blocker is unanswered ("a (b) c (d"): ringmaster reply eng1 first`)).toBe("its blocker is open");
    expect(plainWhy("eng1 is keeping 2 uncommitted files in /x/proj-team/eng1: its Claude not ended (--force ends it anyway).", "eng1")).toBe("its window is keeping 2 uncommitted files: its Claude not ended.");
    expect(plainWhy("eng1 isn't in the registry: ringmaster team didn't open it, or it is closed already. Not touching it.", "eng1")).toBe("its window isn't in the registry");
    expect(plainWhy("has a task (T9: x), Claude running, idle 3 min")).toBe("has a task, Claude running, idle 3 min");
  });

  it("16. a card finished by a done line reads closed, not merged; by ringmaster merge, merged", () => {
    const at = new Date(now - 30 * min).toISOString();
    expect(idleFinished({ ...base(), taken: card({ by: "done", at }) })).toMatchObject([{ how: "closed" }]);
    expect(idleFinished({ ...base(), taken: card({ by: "merge", at }) })).toMatchObject([{ how: "merged" }]);
    expect(idleFinished({ ...base(), taken: card({ by: "done", at }), mergedAt: () => now - 20 * min })).toMatchObject([{ how: "merged" }]);
  });

  it("17. a dirty worktree: the run says so and its command forces the close", () => {
    const at = new Date(now - 30 * min).toISOString();
    const [m] = idleFinished({ ...base(), taken: card({ by: "merge", at }), dirty: (t: string) => (t === "/t/eng2" ? 2 : 0) });
    expect(m).toMatchObject({ dirty: 2, tree: "/t/eng2" });
    const r = idleRun(m, { registered: true });
    expect(r.commands).toEqual(["ringmaster close eng2 --force"]);
    expect(r.what).toContain("keeps 2 uncommitted files (/t/eng2)");
    expect(idleRun({ ...m, dirty: undefined }, { registered: true }).commands).toEqual(["ringmaster close eng2"]);
  });

  it("18. idle-finished.json drops a pair no longer flagged after a week", () => {
    write(state + "/idle-finished.json", { "eng7 T1": new Date(Date.now() - 8 * 86_400_000).toISOString(), "eng7 T2": new Date(Date.now() - 86_400_000).toISOString() });
    expect(run("checkin", ["idle"]).code).toBe(0);
    expect(Object.keys(read(state + "/idle-finished.json"))).toEqual(["eng7 T2"]);
  });

  it("19. a role member (fable) isn't flagged; a config keep or roles name neither", () => {
    const at = new Date(now - 30 * min).toISOString();
    const fable = { ...base(), sessions: [{ pid: 8, cwd: "/t/fable", status: "idle", statusUpdatedAt: now - 40 * min }], taken: card({ by: "merge", at }) };
    expect(idleFinished(fable)).toEqual([]);
    expect(idleFinished({ ...base(), taken: card({ by: "merge", at }), member: (n: string) => n !== "eng2" })).toEqual([]);
  });

  it("20. next close of one card keeps a blocker on a two-code branch while the other card runs", () => {
    write(data("taken.json"), [{ id: "T561", text: "a", at: "t" }, { id: "T562", text: "b", at: "t" }]);
    tree("eng3", "fix/t561-t562-x");
    inbox("eng3", { kind: "blocked", text: "can't go on" });
    expect(run("next", ["close", "T562", "folded"]).out).toBe("Closed: T562 (folded)");
    expect(last("eng3")).toMatchObject({ kind: "blocked" });
    expect(run("next", ["close", "T561", "dropped"]).out).toContain("Closed with it: eng3's blocker (on fix/t561-t562-x)");
  });
});
