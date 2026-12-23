// T65: the harness commands that cut the PM's calls (checkin, done, next add, status, looks add --capture, merge, the
// rebase notices, the member notices hook), run as the CLI runs them against a scratch project and its git repo.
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
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && !k.startsWith("HEAVY_")) e[k] = v;
  return { ...e, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: state, RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_TMP: dir + "/tmp", RINGMASTER_CLAUDE_SESSIONS: dir + "/sessions", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t", ...extra };
}
const data = (rel: string) => path.join(repo, ".ringmaster", rel);
function write(file: string, value: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value, null, 2));
}
const read = (file: string) => JSON.parse(fs.readFileSync(file, "utf8"));
/** Runs core/<script>.mjs; returns { code, out, err }. */
function run(script: string, args: string[] = [], extra: Record<string, string> = {}, input = "") {
  const r = spawnSync("node", [`${CORE}/${script}.mjs`, ...args], { env: env(extra), encoding: "utf8", input, cwd: repo });
  return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim() };
}
const gitIn = (cwd: string, ...a: string[]) => execFileSync("git", ["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { stdio: "pipe", encoding: "utf8" }).trim();
const git = (...a: string[]) => gitIn(repo, ...a);
/** A commit on the current branch of `cwd` writing `file`. */
function commit(cwd: string, file: string, body: string, msg: string) {
  write(path.join(cwd, file), body);
  gitIn(cwd, "add", file);
  gitIn(cwd, "commit", "-qm", msg);
}
/** A member's worktree on `branch` (made from main), listed on the board with its tree. */
function member(name: string, branch: string) {
  const tree = path.join(team, name);
  git("worktree", "add", "-q", "-b", branch, tree, "main");
  const b = read(data("team-status.json"));
  b.people.push({ who: name, tree });
  write(data("team-status.json"), b);
  return tree;
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-t65-"));
  repo = dir + "/proj";
  state = dir + "/state";
  team = dir + "/proj-team";
  fs.mkdirSync(repo, { recursive: true });
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  write(path.join(repo, ".gitignore"), ".ringmaster/\n");
  commit(repo, "app.txt", "one\ntwo\nthree\n", "start");
  write(data("config.json"), { name: "proj", dataDir: ".ringmaster" });
  write(data("decisions.json"), { decide: [], look: [], run: [] });
  write(data("decisions-answers.json"), {});
  write(data("team-status.json"), { updated: new Date().toISOString(), people: [{ who: "PM" }], done: [] });
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("ringmaster checkin", () => {
  it("says one line when nothing changed, and only the delta when something did", () => {
    const tree = member("eng1", "feature/a");
    member("eng2", "feature/b");
    expect(run("checkin").out).toMatch(/^first check-in: snapshot saved at \d\d:\d\d/);
    const quiet = run("checkin");
    expect(quiet.code).toBe(0);
    expect(quiet.out).toMatch(/^no change since \d\d:\d\d$/);
    commit(tree, "a.txt", "a", "T1: the first step");
    commit(tree, "b.txt", "b", "T1: the second step");
    fs.mkdirSync(data("inbox"), { recursive: true });
    fs.appendFileSync(data("inbox/eng1.jsonl"), JSON.stringify({ at: "t", kind: "progress", text: "step 2 done" }) + "\n");
    write(data("decisions-answers.json"), { D5: "Merge" });
    write(data("watch.json"), { runs: [{ id: "W-eng2", title: "eng2 silent 15 min: check its window" }] });
    const changed = run("checkin").out.split("\n");
    expect(changed).toEqual([
      "eng1: 2 new commits: T1: the second step | T1: the first step",
      "eng1 progress: step 2 done",
      "answered D5: Merge",
      "alarm: eng2 silent 15 min: check its window",
    ]);
    expect(run("checkin").out).toMatch(/^no change since/);
    write(data("watch.json"), { runs: [] });
    expect(run("checkin").out).toBe("alarm cleared: eng2 silent 15 min: check its window");
  });

  it("skips answers the doorbell already rang, and counts a shrunk inbox from its start (T65 review)", () => {
    run("checkin");
    fs.mkdirSync(state, { recursive: true });
    write(state + "/bell-rung.json", { D7: "Merge" });
    write(state + "/bell-cleared.json", ["D8"]);
    write(data("decisions-answers.json"), { D7: "Merge", D8: "Yes", D9: "No" });
    expect(run("checkin").out).toBe("answered D9: No");
    write(data("inbox/eng4.jsonl"), [1, 2, 3].map(i => JSON.stringify({ at: "t", kind: "progress", text: `step ${i}` })).join("\n") + "\n");
    run("checkin");
    write(data("inbox/eng4.jsonl"), JSON.stringify({ at: "t", kind: "progress", text: "T80 started" }) + "\n");
    expect(run("checkin").out).toBe("eng4 progress: T80 started");
  });

  it("names finished PC jobs, a stale board and a changed now", () => {
    run("checkin");
    fs.mkdirSync(state, { recursive: true });
    fs.appendFileSync(state + "/heavy-times.jsonl", JSON.stringify({ at: "t", machine: "pc", kind: "suite", label: "t65", cmd: "x", secs: 292.5, code: 1 }) + "\n");
    write(data("team-status.json"), { updated: "2020-01-01T00:00:00Z", people: [{ who: "PM", now: "merging T50" }], done: [] });
    expect(run("checkin").out.split("\n")).toEqual([
      "PM now: merging T50",
      "board: not updated for over 15 minutes",
      "pc job t65 (suite) on the pc: exit 1, 293 s",
    ]);
  });
});

describe("the small board writes", () => {
  it("ringmaster done adds a done line once; status never leaves an empty now or next", () => {
    write(data("team-status.json"), { updated: "t", people: [{ who: "eng1", now: "T1", since: "t", next: "" }, { who: "eng2", next: ["", "T9"] }], done: ["old"] });
    expect(run("done", ["--feature", "The merge command (T65, D348)"]).out).toBe("Done: The merge command (T65, D348)");
    expect(run("done", ["--feature", "The merge command (T65, D348)"]).out).toContain("Already the newest");
    expect(run("done", []).code).toBe(2);
    let b = read(data("team-status.json"));
    // newest first, as completed.mjs reads it
    expect(b.done).toEqual(["The merge command (T65, D348)", "old"]);
    expect(b.people[0]).toEqual({ who: "eng1", now: "T1", since: "t" });
    expect(b.people[1]).toEqual({ who: "eng2", next: ["T9"] });
    expect(run("status", [JSON.stringify({ eng1: "" })]).code).toBe(0);
    b = read(data("team-status.json"));
    expect(b.people[0]).toEqual({ who: "eng1" });
    expect(JSON.stringify(b)).not.toMatch(/"(now|next)": ""/);
  });

  it("ringmaster next add queues a numbered card, held when --hold gives a reason", () => {
    const one = run("next", ["add", "Tidy the fold row"]);
    // no category yet: queued, with the command that classifies it (T213)
    expect(one.out).toMatch(/^Queued: T\d+ Tidy the fold row\nNo category yet: ringmaster next category T\d+ </);
    expect(run("next", ["add", "After T50", "--hold", "waits on T50's merge", "--category", "fix"]).out).toMatch(/^Queued: T\d+ \[fix\] After T50 \(held: waits on T50's merge\)$/);
    expect(run("next", ["add", "x", "--hold", ""]).code).toBe(2);
    const list = read(data("next.json"));
    expect(list.map((x: { text: string }) => x.text)).toEqual(["Tidy the fold row", "After T50"]);
    expect(list[0].id).not.toBe(list[1].id);
    expect(list[0].hold).toBeUndefined();
    expect(list[1].hold.reason).toBe("waits on T50's merge");
  });

  it("looks add --capture fills the screenshot, and verifiedAt from the branch", () => {
    const tree = member("eng1", "feature/a");
    commit(tree, "a.txt", "a", "T1: a");
    write(path.join(repo, "ref/target.png"), "the reference");
    write(path.join(repo, "shots/a.png"), "pixels");
    const r = run("looks", ["add", JSON.stringify({ id: "L1", what: "the row", branch: "feature/a", kind: "feature", target: "ref/target.png" }), "--capture", "shots/a.png"]);
    expect(r.err).toBe("");
    const look = read(data("decisions.json")).look[0];
    expect(look).toMatchObject({ id: "L1", screenshot: "shots/a.png", verifiedAt: gitIn(tree, "rev-parse", "--short=10", "HEAD") });
  });
});

describe("ringmaster merge", () => {
  /** eng1's finished branch with a merge decide recorded at its head; eng2's branch conflicts with it, eng3's doesn't. */
  function fixture() {
    const t1 = member("eng1", "feature/t65-merge");
    commit(t1, "app.txt", "ONE\ntwo\nthree\n", "T65: the merge command");
    const t2 = member("eng2", "feature/t70-other");
    commit(t2, "app.txt", "uno\ntwo\nthree\n", "T70: another first line");
    const t3 = member("eng3", "feature/t71-apart");
    commit(t3, "other.txt", "x", "T71: a file of its own");
    const b = read(data("team-status.json"));
    for (const p of b.people) if (p.who !== "PM") { p.now = `${p.who}'s task`; p.since = "t"; }
    write(data("team-status.json"), b);
    write(data("decisions.json"), { decide: [{ id: "D346", title: "Merge: one command for the whole merge (T65)", q: "Merge T65?", rec: "Merge", kind: "feature", branch: "feature/t65-merge", head: gitIn(t1, "rev-parse", "--short=10", "HEAD") }], look: [], run: [] });
    write(data("decisions-answers.json"), { D346: "Merge" });
    write(data("watch.json"), { people: { eng2: { state: "done" }, eng3: { state: "active" } }, runs: [] });
    return { t1, t2, t3 };
  }
  const mergeRun = (...a: string[]) => run("merge", a);

  it("refuses a branch that moved since its head was recorded, one with none recorded, and an unanswered decide", () => {
    const { t1 } = fixture();
    const main = git("rev-parse", "main");
    commit(t1, "late.txt", "late", "T65: a late commit");
    let r = mergeRun("feature/t65-merge", "D346");
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/^ringmaster merge stopped at guard: feature\/t65-merge has moved since its head was recorded .*T65: a late commit/);
    expect(git("rev-parse", "main")).toBe(main);
    const q = read(data("decisions.json"));
    delete q.decide[0].head; delete q.decide[0].branch;
    write(data("decisions.json"), q);
    r = mergeRun("feature/t65-merge", "D346");
    expect(r.err).toContain("guard: feature/t65-merge has no recorded head (D339)");
    write(data("decisions-answers.json"), {});
    expect(mergeRun("feature/t65-merge", "D346").err).toContain("guard: the designer hasn't answered D346");
    // no id: the S path (T104), refused for a branch that isn't an S card's
    expect(mergeRun("feature/t65-merge").err).toContain("isn't an S card's branch");
    expect(git("rev-parse", "main")).toBe(main);
    expect(fs.existsSync(state + "/merge-heads.json")).toBe(false);
  });

  it("does each step on the happy path, one line each, and tells only the member whose branch now conflicts", () => {
    fixture();
    const r = mergeRun("feature/t65-merge", "D346");
    expect(r.err).toBe("");
    expect(r.code).toBe(0);
    const out = r.out.split("\n");
    expect(out.map(l => l.split(":")[0])).toEqual(["guard", "merge", "answer", "done", "now", "release", "sync", "conflict notice (merge main in)", "close"]);
    expect(out[3]).toBe("done: One command for the whole merge (T65, D346, eng1)");
    expect(out[4]).toBe("now: eng1's now cleared");
    expect(out[8]).toMatch(/^close: /);
    expect(out[7]).toMatch(/^conflict notice \(merge main in\): eng2 \(feature\/t70-other\) conflicts in app\.txt: told in its inbox; it's idle, so SendMessage proj-eng2: "main moved: feature\/t65-merge merged at \w+ \(D346\); your branch feature\/t70-other conflicts in app\.txt; merge main into your branch \(git merge main, no rebase\)/);
    // git: a --no-ff merge with the decide's title, id and trailer
    expect(git("log", "-1", "--format=%P", "main").split(" ").length).toBe(2);
    expect(git("log", "-1", "--format=%B", "main")).toBe("Merge t65-merge: one command for the whole merge (T65, D346)\n\nCo-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>");
    // the queue, the ledger and the board
    expect(read(data("decisions.json")).decide).toEqual([]);
    expect(read(data("decisions-answers.json"))).toEqual({});
    expect(fs.readFileSync(data("decided.md"), "utf8")).toContain("D346");
    const b = read(data("team-status.json"));
    expect(b.done).toEqual(["One command for the whole merge (T65, D346, eng1)"]);
    expect(b.people.find((p: { who: string }) => p.who === "eng1").now).toBeUndefined();
    expect(b.people.find((p: { who: string }) => p.who === "eng2").now).toBe("eng2's task");
    // only eng2 is told; told once
    const inbox = (n: string) => { try { return fs.readFileSync(data(`inbox/${n}.jsonl`), "utf8").trim().split("\n").map(l => JSON.parse(l)); } catch { return []; } };
    expect(inbox("eng2")).toEqual([expect.objectContaining({ kind: "answer", back: true, notice: "rebase", text: expect.stringContaining("conflicts in app.txt") })]);
    expect(inbox("eng3")).toEqual([]);
    expect(inbox("eng1")).toEqual([]);
    expect(read(state + "/bell-cleared.json")).toEqual(["D346"]);
  });

  it("stops at the first failure and says where: a conflicting merge is aborted, and nothing after it runs", () => {
    fixture();
    commit(repo, "app.txt", "main's own\ntwo\nthree\n", "main moved meanwhile");
    const main = git("rev-parse", "main");
    const r = mergeRun("feature/t65-merge", "D346");
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/^guard: /);
    expect(r.out.split("\n").length).toBe(1);
    expect(r.err).toBe("ringmaster merge stopped at merge: git merge failed, conflicts in app.txt (aborted; main is as it was)");
    expect(git("rev-parse", "main")).toBe(main);
    expect(git("status", "--porcelain", "--untracked-files=no")).toBe("");
    expect(read(data("decisions.json")).decide.length).toBe(1);
    expect(read(data("team-status.json")).done).toEqual([]);
  });

  it("refuses an answer that doesn't approve, printing it; takes Merge, Yes or the rec's option (T65 review)", () => {
    fixture();
    const main = git("rev-parse", "main");
    write(data("decisions-answers.json"), { D346: "Not yet: after T50" });
    expect(mergeRun("feature/t65-merge", "D346").err).toBe('ringmaster merge stopped at guard: the designer\'s answer to D346 doesn\'t approve the merge: "Not yet: after T50"');
    expect(git("rev-parse", "main")).toBe(main);
    const approves = (answer: string, item: object) => execFileSync("node", ["--input-type=module", "-e", `import { approves } from ${JSON.stringify(CORE + "/merge.mjs")}; console.log(approves(${JSON.stringify(answer)}, ${JSON.stringify(item)}))`], { env: env(), encoding: "utf8", cwd: repo }).trim();
    expect(approves("Yes: after the switcher", {})).toBe("true");
    expect(approves("merge", {})).toBe("true");
    expect(approves("Ship it now", { rec: "Ship it: done and checked", options: ["Ship it", "Hold"] })).toBe("true");
    expect(approves("Hold", { rec: "Hold until T50", options: ["Ship it", "Hold"] })).toBe("false");
    expect(approves("Merger later", {})).toBe("false");
  });

  it("matches a recorded head only from 7 characters, as the tool guard does", () => {
    const { t1 } = fixture();
    const q = read(data("decisions.json"));
    q.decide[0].head = gitIn(t1, "rev-parse", "--short=10", "HEAD").slice(0, 5);
    write(data("decisions.json"), q);
    expect(mergeRun("feature/t65-merge", "D346").err).toContain("has moved since its head was recorded");
  });

  it("refuses when the main checkout isn't on main or has changes", () => {
    fixture();
    write(path.join(repo, "app.txt"), "edited\n");
    expect(mergeRun("feature/t65-merge", "D346").err).toContain("guard: the main checkout has uncommitted changes");
  });
});

describe("rebase notices and the member's hook", () => {
  it("the watchdog's part tells a conflicting member once when main moves some other way", () => {
    const t2 = member("eng2", "feature/t70-other");
    commit(t2, "app.txt", "uno\ntwo\nthree\n", "T70");
    const watch = () => execFileSync("node", ["--input-type=module", "-e", `import { watchMain } from ${JSON.stringify(CORE + "/notices.mjs")}; console.log(JSON.stringify(watchMain().map(t => t.name)));`], { env: env(), encoding: "utf8", cwd: repo }).trim();
    expect(watch()).toBe("[]"); // the first look only notes main
    commit(repo, "app.txt", "ONE\ntwo\nthree\n", "a hand merge");
    expect(watch()).toBe('["eng2"]');
    expect(watch()).toBe("[]");
    expect(fs.readFileSync(data("inbox/eng2.jsonl"), "utf8")).toContain("main moved: a hand merge");
  });

  it("shows the PM's lines once, while the member works or at its turn's end; never blocks with nothing unread", () => {
    const tree = member("eng2", "feature/t70-other");
    const hook = (input: Record<string, unknown>) => {
      const r = spawnSync("node", [CORE + "/member-notes.mjs"], { env: env({ RINGMASTER_PROJECT: "" }), encoding: "utf8", cwd: tree, input: JSON.stringify({ cwd: tree, session_id: "s1", ...input }) });
      return r.stdout ? JSON.parse(r.stdout) : null;
    };
    expect(hook({ hook_event_name: "Stop" })).toBeNull(); // the first look sets where the session starts
    expect(hook({ hook_event_name: "Stop" })).toBeNull();
    const add = (l: object) => { fs.mkdirSync(data("inbox"), { recursive: true }); fs.appendFileSync(data("inbox/eng2.jsonl"), JSON.stringify({ at: "t", ...l }) + "\n"); };
    add({ kind: "progress", text: "my own step" });
    expect(hook({ hook_event_name: "Stop" })).toBeNull();
    expect(hook({ hook_event_name: "PostToolUse" })).toBeNull();
    add({ kind: "answer", text: "port 4790" });
    const ctx = hook({ hook_event_name: "PostToolUse" });
    expect(ctx.hookSpecificOutput).toMatchObject({ hookEventName: "PostToolUse", additionalContext: expect.stringContaining("The PM answers: port 4790") });
    expect(hook({ hook_event_name: "PostToolUse" })).toBeNull();
    expect(hook({ hook_event_name: "Stop" })).toBeNull();
    add({ kind: "answer", back: true, notice: "rebase", text: "main moved; rebase" });
    expect(hook({ hook_event_name: "Stop", stop_hook_active: true })).toBeNull();
    const stop = hook({ hook_event_name: "Stop" });
    expect(stop).toMatchObject({ decision: "block", reason: expect.stringContaining("From the harness: main moved; rebase") });
    expect(hook({ hook_event_name: "Stop" })).toBeNull();
    // a sub-agent's call (same session) neither shows nor marks it; the member's own next call does
    add({ kind: "answer", text: "for the member, not its Explore agent" });
    expect(hook({ hook_event_name: "PostToolUse", agent_id: "a1", agent_type: "Explore" })).toBeNull();
    expect(hook({ hook_event_name: "PostToolUse" }).hookSpecificOutput.additionalContext).toContain("not its Explore agent");
    // a new session counts from the inbox as it stands
    add({ kind: "answer", text: "old news" });
    expect(hook({ hook_event_name: "PostToolUse", session_id: "s2" })).toBeNull();
    expect(hook({ hook_event_name: "Stop", session_id: "s2" })).toBeNull();
  });

  it("finds the same conflicts with the old merge-tree (git before 2.38, as on the PC)", () => {
    const t2 = member("eng2", "feature/t70-other");
    commit(t2, "app.txt", "uno\ntwo\nthree\n", "T70");
    commit(t2, "own.txt", "x", "T70 own");
    const t3 = member("eng3", "feature/t71-apart");
    commit(t3, "app.txt", "one\ntwo\nTHREE?\n", "T71 apart");
    commit(repo, "app.txt", "ONE\ntwo\nthree\n", "main moved");
    const old = (b: string) => execFileSync("node", ["--input-type=module", "-e", `import { oldConflictFiles } from ${JSON.stringify(CORE + "/notices.mjs")}; console.log(JSON.stringify(oldConflictFiles(${JSON.stringify(b)})));`], { env: env(), encoding: "utf8", cwd: repo }).trim();
    expect(old("feature/t70-other")).toBe('["app.txt"]');
    expect(old("feature/t71-apart")).toBe("[]");
  });

  it("a rebase notice doesn't close a member's open question (T65 review)", () => {
    write(data("inbox/eng3.jsonl"), [{ at: new Date().toISOString(), kind: "question", text: "which port?" }, { at: new Date().toISOString(), kind: "answer", back: true, notice: "rebase", text: "main moved" }].map(l => JSON.stringify(l)).join("\n") + "\n");
    const latest = execFileSync("node", ["--input-type=module", "-e", `import fs from "node:fs"; import { askOf, latestLine } from ${JSON.stringify(CORE + "/board/asks.mjs")}; const l = fs.readFileSync(${JSON.stringify(data("inbox/eng3.jsonl"))}, "utf8").trim().split("\\n").map(x => JSON.parse(x)); console.log(askOf(latestLine(l)))`], { env: env(), encoding: "utf8" }).trim();
    expect(latest).toBe("asked");
    write(data("team-status.json"), { updated: new Date().toISOString(), people: [{ who: "eng3", now: "T9" }], done: [] });
    const g = spawnSync("node", [CORE + "/pm-guard.mjs"], { env: env({ RINGMASTER_PM: "1" }), encoding: "utf8", input: "{}" });
    expect(g.stdout).toContain('eng3 asked 0m ago: \\"which port?\\"');
    expect(run("reply", ["eng3", "4790"]).out).toContain('answers its question "which port?"');
  });

  it("reply needs no SendMessage for a working member or an idle one with a live mailbox; it does for one without (T101)", () => {
    write(data("watch.json"), { people: { eng3: { state: "active" } } });
    // both Claudes run (T428: reply reads that from the process; one that has exited never reads as working)
    const start = fs.readFileSync(`/proc/${process.pid}/stat`, "utf8").split(") ")[1].split(" ")[19];
    for (const [i, m] of ["eng3", "eng4"].entries()) write(`${dir}/sessions/${9_000_000 + i}.json`, { pid: process.pid, cwd: `${repo}-team/${m}`, procStart: start });
    expect(run("reply", ["eng3", "yes"]).out).toContain("its hook shows it on its next tool call, no SendMessage needed");
    // no heartbeat (a session started before the mailbox), or a stale one: the SendMessage line
    expect(run("reply", ["eng4", "yes"]).out).toContain("eng4 is idle, so send it with SendMessage too (to proj-eng4)");
    write(state + "/mailbox/eng4.json", { session: "s4", at: new Date(Date.now() - 5 * 60_000).toISOString() });
    expect(run("reply", ["eng4", "yes"]).out).toContain("SendMessage too (to proj-eng4)");
    write(state + "/mailbox/eng4.json", { session: "s4", at: new Date().toISOString() });
    const live = run("reply", ["eng4", "yes"]).out;
    expect(live).toContain("eng4 is idle: its mailbox puts it in as its next prompt within seconds, no SendMessage needed");
    expect(live).not.toContain("SendMessage too");
  });
});

describe("replay: the HF6 merge (D346) in one command", () => {
  // What the PM did by hand on 2026-11-23 in 7 calls (read the answer and the queue; git merge; ringmaster answer and a
  // hand edit of team-status.json; a hand fix of decisions-answers.json; SendMessage to the member; git merge-tree over
  // the open branches; SendMessage to eng5, whose ?questions block in board/src/api.ts now conflicted).
  it("merges, records, clears and tells eng5 to rebase", () => {
    write(path.join(repo, "board/src/api.ts"), "// samples\nconst SAMPLE = {};\n");
    git("add", "."); git("commit", "-qm", "the board's samples");
    const hf6 = member("eng7", "feature/hf6-permission-prompts");
    commit(hf6, "board/src/api.ts", "// samples\nconst SAMPLE = { permission: true };\n", "HF6: the ?permission sample");
    commit(hf6, "core/permission.mjs", "// a member's permission prompt on the board\n", "HF6: permission prompts on the board");
    const t59 = member("eng5", "feature/t59-notifications");
    commit(t59, "board/src/api.ts", "// samples\nconst SAMPLE = { questions: true };\n", "T59: the ?questions sample");
    write(data("decided.md"), "# Decided\n\n## General\n- D343 · 2026-11-23 · Merge: permission prompts on the board (HF6) — Merge\n");
    write(data("decisions.json"), { decide: [{ id: "D346", title: "Merge HF6 again: rebased only", q: "Merge HF6 (rebased only)?", rec: "Merge", options: ["Merge", "Not yet"], supersedes: "D343", kind: "feature", branch: "feature/hf6-permission-prompts", head: gitIn(hf6, "rev-parse", "--short=10", "HEAD") }], look: [], run: [] });
    write(data("decisions-answers.json"), { D346: "Merge" });
    const b = read(data("team-status.json"));
    for (const p of b.people) if (p.who === "eng7") { p.now = "HF6: permission prompts, rebased"; p.since = "t"; }
    write(data("team-status.json"), b);
    write(data("watch.json"), { people: { eng5: { state: "active" }, eng7: { state: "done" } }, runs: [] });

    // HF6 changes core/permission.mjs. Replay the missing-card refusal, then
    // give the fixture a cross-provider review and the PM's verdict (T677).
    const args = ["feature/hf6-permission-prompts", "D346", "--done", "A member's permission prompt goes on the board as Allow / Deny"];
    expect(run("merge", args).err).toContain("no matching taken card");
    write(data("taken.json"), [{ id: "HF6", agent: "codex" }]);
    const claude = dir + "/claude";
    write(claude, `#!/bin/sh
echo '{"result":"No findings","total_cost_usd":0}'
`);
    fs.chmodSync(claude, 0o755);
    const head = gitIn(hf6, "rev-parse", "HEAD");
    for (const flags of [[], ["--verdict", head, "clear", "No findings"]]) {
      const review = spawnSync("node", [CORE + "/security-review.mjs", "HF6", ...flags],
        { cwd: hf6, env: env({ CLAUDE_BIN: claude, RINGMASTER_PM: "1" }), encoding: "utf8" });
      expect(review.status, review.stderr).toBe(0);
    }

    const r = run("merge", args);
    expect(r.code, r.err).toBe(0);
    expect(r.out.split("\n")).toEqual([
      expect.stringMatching(/^guard: feature\/hf6-permission-prompts is at its recorded head \w{10}; D346 answered "Merge"$/),
      expect.stringMatching(/^merge: feature\/hf6-permission-prompts merged into main at \w{10}$/),
      "answer: D346 recorded and cleared",
      "done: A member's permission prompt goes on the board as Allow / Deny (HF6, D346, eng7); finished: HF6",
      "now: eng7's now cleared",
      expect.stringMatching(/^release: /),
      "sync: skipped (this project isn't the harness's source)",
      "conflict notice (merge main in): eng5 (feature/t59-notifications) conflicts in board/src/api.ts: told in its inbox; its hook shows it on its next tool call",
      expect.stringMatching(/^close: /),
    ]);
    expect(read(data("releases.json")).flatMap((v: { items: string[] }) => v.items)).toContain("HF6");
    expect(fs.readFileSync(data("decided.md"), "utf8")).toMatch(/D343 .*\(superseded by D346\)/);
    expect(fs.readFileSync(data("decided.md"), "utf8")).toContain("D346 · ");
  });
});

describe("T85: a look alone merges on Good; checkin --ring for the doorbell's timer", () => {
  it("merges a look without `for` on Good, from the look's recorded head; refuses Needs work and a paired look", () => {
    const t1 = member("eng1", "feature/t79-fold");
    commit(t1, "fold.txt", "fold", "T79: the fold row");
    const head = gitIn(t1, "rev-parse", "--short=10", "HEAD");
    write(data("decisions.json"), { decide: [], look: [{ id: "L9", title: "The fold row (T79)", what: "open it", kind: "feature", branch: "feature/t79-fold", verifiedAt: head }, { id: "L10", title: "x", what: "y", branch: "feature/t79-fold", verifiedAt: head, for: "D1" }], run: [] });
    write(data("decisions-answers.json"), { L9: "Needs work: the gap", L10: "Good" });
    const main = git("rev-parse", "main");
    expect(run("merge", ["feature/t79-fold", "L9"]).err).toBe('ringmaster merge stopped at guard: the designer\'s answer to L9 doesn\'t approve the merge: "Needs work: the gap"');
    expect(run("merge", ["feature/t79-fold", "L10"]).err).toBe('ringmaster merge stopped at guard: L10 isn\'t a decide (or a look without "for") on the queue');
    // only a bare Good: notes with it are the PM's to read first (T85 review)
    write(data("decisions-answers.json"), { L9: "Good: tighten the gap" });
    expect(run("merge", ["feature/t79-fold", "L9"]).err).toContain("doesn't approve the merge");
    // --expect: the designer changed the answer since the doorbell read it
    write(data("decisions-answers.json"), { L9: "Good" });
    expect(run("merge", ["feature/t79-fold", "L9", "--expect", "Needs work"]).err).toBe('ringmaster merge stopped at guard: the designer\'s answer to L9 is now "Good", not "Needs work"');
    expect(git("rev-parse", "main")).toBe(main);
    write(data("decisions-answers.json"), { L9: "Good" });
    const r = run("merge", ["feature/t79-fold", "L9"]);
    expect(r.err).toBe("");
    expect(r.out.split("\n").slice(0, 6)).toEqual([
      `guard: feature/t79-fold is at its recorded head ${head}; L9 answered "Good"`,
      expect.stringMatching(/^merge: feature\/t79-fold merged into main at \w{10}$/),
      "answer: L9 recorded and cleared",
      "answer: still on the board for feature/t79-fold, not cleared: L10 (no answer)", // T773
      "done: The fold row (T79, L9, eng1)",
      "now: eng1's now cleared",
    ]);
    expect(git("log", "-1", "--format=%s", "main")).toBe("Merge t79-fold: The fold row (T79, L9)");
    expect(read(data("decisions.json")).look.map((l: { id: string }) => l.id)).toEqual(["L10"]);
  });

  it("merge --look-expect checks the paired look's answer; answer --expect refuses a changed answer (exit 3)", () => {
    const t1 = member("eng1", "feature/t78-tray");
    commit(t1, "tray.txt", "tray", "T78: the tray");
    const head = gitIn(t1, "rev-parse", "--short=10", "HEAD");
    write(data("decisions.json"), { decide: [{ id: "D4", title: "The tray (T78)", q: "Merge?", kind: "feature", options: ["Merge", "Not yet"] }], look: [{ id: "L3", title: "t", what: "w", branch: "feature/t78-tray", verifiedAt: head, for: "D4" }, { id: "L2", what: "a study" }], run: [] });
    write(data("decisions-answers.json"), { D4: "Merge", L3: "Needs work", L2: "Good: but" });
    expect(run("merge", ["feature/t78-tray", "D4", "--expect", "Merge", "--look-expect", "Good"]).err).toBe('ringmaster merge stopped at guard: the designer\'s answer to L3 is now "Needs work", not "Good"');
    const a = run("answer", ["L2", "--expect", "Good"]);
    expect([a.code, a.err]).toEqual([3, 'L2: the designer\'s answer is now "Good: but", not "Good": not cleared']);
    expect(read(data("decisions.json")).look.length).toBe(2);
    write(data("decisions-answers.json"), { D4: "Merge", L3: "Good", L2: "Good" });
    expect(run("answer", ["L2", "--expect", "Good"]).code).toBe(0);
    const r = run("merge", ["feature/t78-tray", "D4", "--expect", "Merge", "--look-expect", "Good"]);
    expect(r.err).toBe("");
    expect(r.out).toContain("answer: L3 and D4 recorded and cleared");
  });

  it("bin/ringmaster runs one merge or answer at a time: a second waits on the lock, then gives up with exit 75", () => {
    write(data("decisions.json"), { decide: [], look: [{ id: "L2", what: "a study" }], run: [] });
    write(data("decisions-answers.json"), { L2: "Good" });
    fs.mkdirSync(state, { recursive: true });
    const holder = spawnSync("bash", ["-c", `flock "${state}/merge.lock" bash ${ROOT}/bin/ringmaster answer L2 --expect Good; echo $?`], { env: env({ RINGMASTER_LOCK_WAIT: "1" }), encoding: "utf8", cwd: repo });
    expect(holder.stdout.trim().split("\n").pop()).toBe("75");
    expect(read(data("decisions.json")).look.length).toBe(1);
    const free = spawnSync("bash", [`${ROOT}/bin/ringmaster`, "answer", "L2", "--expect", "Good"], { env: env(), encoding: "utf8", cwd: repo });
    expect([free.status, free.stdout.trim()]).toEqual([0, "L2 cleared"]);
  });

  it("--ring prints nothing and keeps the snapshot until the delta has a done, a question, a blocker, an alarm or an answer not rung", () => {
    const tree = member("eng1", "feature/a");
    expect(run("checkin", ["--ring"]).out).toBe("");
    expect(fs.existsSync(state + "/checkin.json")).toBe(true);
    commit(tree, "a.txt", "a", "T1: a step");
    fs.mkdirSync(data("inbox"), { recursive: true });
    fs.appendFileSync(data("inbox/eng1.jsonl"), JSON.stringify({ at: "t", kind: "progress", text: "step 1" }) + "\n");
    expect(run("checkin", ["--ring"]).out).toBe("");
    expect(run("checkin", ["--ring"]).out).toBe("");
    fs.appendFileSync(data("inbox/eng1.jsonl"), JSON.stringify({ at: "t", kind: "done", text: "T1 finished" }) + "\n");
    // the quiet changes come with the ring
    expect(run("checkin", ["--ring"]).out.split("\n")).toEqual(["new: eng1 done T1", "eng1: 1 new commit: T1: a step", "eng1 progress: step 1", "eng1 done: T1 finished", "ringmaster guide review"]);
    expect(run("checkin", ["--ring"]).out).toBe("");
    // a done (or a rebase) behind 3+ progress lines is never dropped from the delta (T85 review)
    for (const l of [{ kind: "rebased", text: "T1 rebased onto main" }, ...[1, 2, 3, 4].map(i => ({ kind: "progress", text: `fix ${i}` }))]) fs.appendFileSync(data("inbox/eng1.jsonl"), JSON.stringify({ at: "t", ...l }) + "\n");
    expect(run("checkin", ["--ring"]).out.split("\n")).toEqual(["new: eng1 rebased T1", "eng1 rebased: T1 rebased onto main", "eng1 progress: fix 2", "eng1 progress: fix 3", "eng1 progress: fix 4", "eng1: 1 more inbox line", "ringmaster guide review"]);
    for (const [line, rings] of [["eng2 question: which port?", true], ["eng2 blocked: pc down", true], ["alarm: eng2 silent 15 min", true], ["answered D9: No", true],
      ["alarm cleared: x", false], ["eng2 now: T5", false], ["eng2: 2 new commits: a | b", false], ["pc job t1 (suite) on the pc: exit 0, 3 s", false], ["eng2 rebased: onto main", true]] as const) {
      const r = execFileSync("node", ["--input-type=module", "-e", `import { rings } from ${JSON.stringify(CORE + "/checkin.mjs")}; console.log(rings([${JSON.stringify(line)}]))`], { env: env(), encoding: "utf8", cwd: repo }).trim();
      expect([line, r]).toEqual([line, String(rings)]);
    }
  });
});
