// T121: clean-up from the v0.5.0 PM review (findings 2, 4, 7). A rebase notice is checked again when delivered; a PC
// slot held by a job whose branch merged is freed and the board shows held slots; `ringmaster sync` drops stale people
// rows. Run against a scratch project and its git repo, as the CLI runs them.
import { type ChildProcess, execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { agentOf } from "../board/src/ly1/faces";

const ROOT = path.resolve(__dirname, "..");
const CORE = ROOT + "/core";
let dir: string, repo: string, state: string, team: string;

function env(extra: Record<string, string> = {}) {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && !k.startsWith("HEAVY_")) e[k] = v;
  return { ...e, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: state, RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_TMP: dir + "/tmp", RINGMASTER_CLAUDE_SESSIONS: dir + "/sessions", RINGMASTER_TMP_USAGE: "0,100", SESSIONS_PROBE: dir + "/probe.json", SESSIONS_SYSTEMCTL: "false", HEAVY_LOCK_DIR: dir + "/locks", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t", ...extra };
}
const data = (rel: string) => path.join(repo, ".ringmaster", rel);
function write(file: string, value: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value, null, 2));
}
const read = (file: string) => JSON.parse(fs.readFileSync(file, "utf8"));
const lines = (file: string) => fs.readFileSync(file, "utf8").trim().split("\n").map(l => JSON.parse(l));
const gitIn = (cwd: string, ...a: string[]) => execFileSync("git", ["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { stdio: "pipe", encoding: "utf8" }).trim();
const git = (...a: string[]) => gitIn(repo, ...a);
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
/** Runs `code` (an ES module body) with `m` bound to core/<mod>.mjs; returns its stdout. */
const mod = (name: string, code: string, extra: Record<string, string> = {}) =>
  execFileSync("node", ["--input-type=module", "-e", `const m = await import(${JSON.stringify(`${CORE}/${name}.mjs`)}); ${code}`], { env: env(extra), encoding: "utf8", cwd: repo }).trim();

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-t121-"));
  repo = dir + "/proj";
  state = dir + "/state";
  team = dir + "/proj-team";
  fs.mkdirSync(repo, { recursive: true });
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  write(path.join(repo, ".gitignore"), ".ringmaster/\n");
  commit(repo, "app.txt", "one\ntwo\nthree\n", "start");
  write(data("config.json"), { name: "proj", dataDir: ".ringmaster" });
  write(data("team-status.json"), { updated: new Date().toISOString(), people: [{ who: "PM" }], done: [] });
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("(2) a rebase notice is checked again when delivered", () => {
  /** eng1 on feature/t118 conflicting with main in app.txt; main moved, so the watchdog's tick told it. */
  function told() {
    const tree = member("eng1", "feature/t118");
    commit(tree, "app.txt", "uno\ntwo\nthree\n", "T118");
    mod("notices", "m.watchMain()"); // the first look only notes main
    commit(repo, "app.txt", "ONE\ntwo\nthree\n", "T88");
    expect(mod("notices", "console.log(JSON.stringify(m.watchMain().map(t => t.name)))")).toBe('["eng1"]');
    const notice = lines(data("inbox/eng1.jsonl")).at(-1);
    expect(notice).toMatchObject({ kind: "answer", notice: "rebase", branch: "feature/t118" });
    return tree;
  }
  const hook = (tree: string, input: Record<string, unknown>) => {
    const r = spawnSync("node", [CORE + "/member-notes.mjs"], { env: env({ RINGMASTER_PROJECT: "" }), encoding: "utf8", cwd: tree, input: JSON.stringify({ cwd: tree, session_id: "s1", ...input }) });
    return r.stdout ? JSON.parse(r.stdout) : null;
  };
  /** The member's hook starts its count before the notice, so the notice is unseen. */
  const seenNothing = (tree: string) => write(`${state}/member-notes/eng1.json`, { session: "s1", n: 0 });

  it("the member's hook drops a notice whose branch merged meanwhile (11:42: eng1 told after T118 merged)", () => {
    const tree = told();
    seenNothing(tree);
    // T118 merges (resolving the clash) before eng1 sees the notice
    git("merge", "-q", "--no-ff", "-X", "theirs", "-m", "Merge t118", "feature/t118");
    expect(hook(tree, { hook_event_name: "PostToolUse" })).toBeNull();
    expect(hook(tree, { hook_event_name: "Stop" })).toBeNull();
    expect(lines(data("inbox/eng1.jsonl")).at(-1)).toMatchObject({ kind: "voided", notice: "rebase" });
    expect(lines(`${state}/agents.jsonl`).at(-1)).toMatchObject({ event: "rebase-notice-dropped", name: "eng1", branch: "feature/t118", why: "feature/t118 is in main" });
  });

  it("the hook drops one that no longer conflicts (the member rebased), and still shows one that holds", () => {
    const tree = told();
    seenNothing(tree);
    const shown = hook(tree, { hook_event_name: "PostToolUse" });
    expect(shown.hookSpecificOutput.additionalContext).toContain("From the harness: main moved: T88");
    // a second notice (a new head that still conflicts, T775), then the member rebases before seeing it
    commit(tree, "more.txt", "x", "T118 more");
    write(`${state}/member-notes/eng1.json`, { session: "s1", n: lines(data("inbox/eng1.jsonl")).length });
    commit(repo, "app.txt", "ONE!\ntwo\nthree\n", "T89");
    expect(mod("notices", "console.log(m.watchMain().length)")).toBe("1");
    gitIn(tree, "reset", "-q", "--hard", "main");
    commit(tree, "own.txt", "x", "T118 again");
    expect(hook(tree, { hook_event_name: "Stop" })).toBeNull();
    expect(lines(data("inbox/eng1.jsonl")).at(-1)).toMatchObject({ kind: "voided", text: expect.stringContaining("T89") });
    expect(lines(`${state}/agents.jsonl`).at(-1).why).toBe("feature/t118 no longer conflicts with main");
  });

  it("the watchdog's tick drops it for an idle member's mailbox, with main unchanged; a merge does too", () => {
    const tree = told();
    seenNothing(tree);
    gitIn(tree, "reset", "-q", "--hard", "main");
    mod("notices", "m.watchMain()"); // main hasn't moved: no new notice, but the stale one is voided
    expect(lines(data("inbox/eng1.jsonl")).filter(l => l.kind === "answer")).toEqual([]);
    // the mailbox reads only answer lines: a voided one is nothing to submit
    const t2 = member("eng2", "feature/t70");
    commit(t2, "app.txt", "eins\ntwo\nthree\n", "T70");
    commit(repo, "app.txt", "ONE?\ntwo\nthree\n", "T90");
    expect(mod("notices", `console.log(JSON.stringify(m.rebaseNotices("T90 merged").map(t => t.name)))`)).toBe('["eng2"]');
    write(`${state}/member-notes/eng2.json`, { session: "s9", n: 0 });
    git("merge", "-q", "--no-ff", "-X", "theirs", "-m", "Merge t70", "feature/t70");
    // the next merge's notices (core/merge.mjs step 7) drop eng2's first
    mod("notices", `m.rebaseNotices("t70 merged", { skip: "feature/t70" })`);
    expect(lines(data("inbox/eng2.jsonl")).map(l => l.kind)).toEqual(["voided"]);
  });

  it("leaves a seen notice, an old notice naming no branch, and a stacked one until main is under the branch", () => {
    const tree = member("eng1", "feature/t118");
    commit(tree, "own.txt", "x", "T118");
    write(`${state}/member-notes/eng1.json`, { session: "s1", n: 1 });
    write(data("inbox/eng1.jsonl"), [
      { at: "a", kind: "answer", back: true, notice: "rebase", text: "seen", branch: "feature/t118" },
      { at: "b", kind: "answer", back: true, notice: "rebase", text: "old" },
      { at: "c", kind: "answer", back: true, notice: "rebase", text: "stacked", branch: "feature/t118", base: "feature/base" },
    ].map(l => JSON.stringify(l)).join("\n") + "\n");
    commit(repo, "other.txt", "x", "main moves");
    expect(mod("notices", `console.log(JSON.stringify(m.dropStale()))`)).toBe("[]");
    gitIn(tree, "rebase", "-q", "main");
    expect(mod("notices", `console.log(JSON.stringify(m.dropStale()))`)).toBe('[{"name":"eng1","branch":"feature/t118","why":"main is under feature/t118"}]');
    expect(lines(data("inbox/eng1.jsonl")).map(l => l.kind)).toEqual(["answer", "answer", "voided"]);
  });
});

describe("(4) a PC slot held by a job whose branch merged is freed; the board lists held slots", () => {
  /** Job cards as `ringmaster heavy` writes them (T96, T121: with its branch and head). */
  const card = (pid: number, fields: Record<string, unknown>) =>
    write(`${dir}/locks/heavy-jobs/${pid}.json`, { label: "t50-suite", kind: "suite", machine: "pc", state: "running", since: new Date(Date.now() - 3 * 3600_000).toISOString(), ...fields });
  const merged = (list: object[]) => mod("heavy", `console.log(JSON.stringify(m.mergedJobs(${JSON.stringify(list)}, ${JSON.stringify(repo)}).map(j => j.pid)))`);

  /** Another project's repo with a branch of the same name checked out (the heavy-jobs folder is the machine's). */
  function otherRepo(branch: string) {
    const o = dir + "/other";
    execFileSync("git", ["init", "-q", "-b", "main", o]);
    commit(o, "o.txt", "o", "other start");
    gitIn(o, "checkout", "-q", "-b", branch);
    commit(o, "o2.txt", "o2", "other work");
    return o;
  }

  it("takes a job for merged only when its branch came into main through a merge", () => {
    const t1 = member("eng1", "feature/t50");
    commit(t1, "own.txt", "x", "T50");
    fs.mkdirSync(t1 + "/board"); // a job started in a subfolder of the worktree
    const t2 = member("eng2", "feature/t51-fresh"); // made from main, nothing of its own yet
    const t3 = member("eng3", "feature/t52");
    commit(t3, "other.txt", "y", "T52");
    const job = (pid: number, branch: string, tree: string, more = {}) => ({ pid, state: "running", machine: "pc", branch, tree, ...more });
    const list = [job(1, "feature/t50", t1 + "/board"), job(2, "feature/t51-fresh", t2), job(3, "feature/t52", t3), job(4, "main", repo), job(5, "feature/t50", t1, { state: "waiting" }), job(7, "feature/t50", t1, { machine: "laptop" })];
    expect(merged(list)).toBe("[]");
    git("merge", "-q", "--no-ff", "-m", "Merge t50", "feature/t50");
    expect(merged(list)).toBe("[1]");
    // the branch deleted after its merge (the worktree detached): the head the job started on
    const head = gitIn(t1, "rev-parse", "HEAD");
    gitIn(t1, "checkout", "-q", "--detach");
    git("branch", "-D", "feature/t50");
    expect(merged([job(1, "feature/t50", t1, { head }), job(6, "feature/gone", t1)])).toBe("[1]");
    // its tree gone too: its repo can't be told, so it's left
    git("worktree", "remove", "--force", t1);
    expect(merged([job(1, "feature/t50", t1, { head })])).toBe("[]");
  });

  it("leaves another project's job on a branch of the same name, and a merged branch rebuilt with new commits", () => {
    const t1 = member("eng1", "release/v0.9.0");
    commit(t1, "own.txt", "x", "R1");
    const other = otherRepo("release/v0.9.0");
    const job = (pid: number, tree: string) => ({ pid, state: "running", machine: "pc", branch: "release/v0.9.0", tree });
    git("merge", "-q", "--no-ff", "-m", "Merge release", "release/v0.9.0");
    expect(merged([job(1, t1), job(2, other)])).toBe("[1]");
    // the merged branch takes new commits while its job runs: the run is on new work, kept
    commit(t1, "more.txt", "z", "R2");
    expect(merged([job(1, t1), job(2, other)])).toBe("[]");
  });

  describe("the watchdog's tick", () => {
    const kids: ChildProcess[] = [];
    afterEach(() => { for (const k of kids.splice(0)) k.kill("SIGKILL"); });
    /** A stand-in `ringmaster heavy` laptop process: a node script named heavy.mjs that sits there, ignoring TERM. */
    async function heavy() {
      const f = `${dir}/stub/core/heavy.mjs`;
      write(f, `process.on("SIGTERM", () => {}); setInterval(() => {}, 1000);`);
      const k = spawn("node", [f, "t50-suite"], { stdio: "ignore" });
      kids.push(k);
      await new Promise(r => setTimeout(r, 150));
      return k;
    }
    const tick = (...a: string[]) => {
      const r = spawnSync("node", [CORE + "/watchdog.mjs", ...a], { env: env(), encoding: "utf8", cwd: repo });
      return { err: r.stderr, out: r.stdout };
    };

    it("stops a merged branch's job (logged) and lists the other held slots with label, member and since", async () => {
      const t1 = member("eng1", "feature/t50");
      commit(t1, "own.txt", "x", "T50");
      const t3 = member("eng3", "feature/t52");
      commit(t3, "other.txt", "y", "T52");
      const old = await heavy(), live = await heavy();
      card(old.pid!, { tree: t1, branch: "feature/t50" });
      card(live.pid!, { tree: t3 + "/board", branch: "feature/t52", label: "t52-suite", since: "2026-11-24T08:00:00-05:00" });
      git("merge", "-q", "--no-ff", "-m", "Merge t50", "feature/t50");
      // --dry names it and stops nothing
      const dry = tick("--dry");
      expect(dry.err).toContain(`watchdog: would free the PC slot of t50-suite (pid ${old.pid}): feature/t50 has merged into main`);
      expect(old.exitCode).toBeNull();
      const exited = new Promise(r => old.on("exit", (_c, sig) => r(sig)));
      expect(tick().err).toContain(`watchdog: freed the PC slot of t50-suite (pid ${old.pid})`);
      expect(await exited).toBe("SIGKILL");
      expect(live.exitCode).toBeNull();
      expect(lines(`${state}/agents.jsonl`).filter(l => l.event === "heavy-freed")).toEqual([
        expect.objectContaining({ pid: old.pid, label: "t50-suite", branch: "feature/t50", member: "eng1", machine: "pc", why: "feature/t50 merged into main" }),
      ]);
      expect(read(data("watch.json")).slots).toEqual([{ pid: live.pid, label: "t52-suite", kind: "suite", machine: "pc", since: "2026-11-24T08:00:00-05:00", member: "eng3" }]);
    });

    it("a tick after a merge leaves the suite on main, another project's same-named branch and a laptop job", async () => {
      const t1 = member("eng1", "feature/t50");
      commit(t1, "own.txt", "x", "T50");
      const other = otherRepo("feature/t50");
      const suite = await heavy(), theirs = await heavy(), local = await heavy();
      git("merge", "-q", "--no-ff", "-m", "Merge t50", "feature/t50");
      card(suite.pid!, { tree: repo, branch: "main", label: "main-suite" }); // the suite run on main after the merge
      card(theirs.pid!, { tree: other, branch: "feature/t50", label: "other-suite" });
      card(local.pid!, { tree: t1, branch: "feature/t50", machine: "laptop", label: "t50-local" });
      expect(tick().err).not.toContain("freed");
      await new Promise(r => setTimeout(r, 100));
      expect([suite.exitCode, theirs.exitCode, local.exitCode, suite.signalCode, theirs.signalCode, local.signalCode]).toEqual([null, null, null, null, null, null]);
      expect(read(data("watch.json")).slots.map((x: { label: string }) => x.label).sort()).toEqual(["main-suite", "other-suite", "t50-local"]);
    });

    it("never stops a pid that is no longer a ringmaster heavy", async () => {
      const t1 = member("eng1", "feature/t50");
      commit(t1, "own.txt", "x", "T50");
      const other = spawn("sleep", ["30"], { stdio: "ignore" });
      kids.push(other);
      card(other.pid!, { tree: t1, branch: "feature/t50" });
      git("merge", "-q", "--no-ff", "-m", "Merge t50", "feature/t50");
      expect(tick().err).not.toContain("freed");
      expect(other.exitCode).toBeNull();
      expect(read(data("watch.json")).slots).toEqual([expect.objectContaining({ pid: other.pid, member: "eng1" })]);
    });
  });
});

describe("(4) the board reads the held slots", () => {
  const slots = [
    { pid: 1, label: "t52-suite", kind: "suite", machine: "pc", since: "2026-11-24T08:00:00-05:00", member: "eng3" },
    { pid: 2, label: "t50", kind: null, machine: "pc", since: "2026-11-24T05:00:00-05:00", member: null },
  ];
  const state = { inbox: {}, watch: { people: {}, runs: [], slots }, progress: null, releases: null } as any;
  it("the PM's card has every held slot; a member's card its own", () => {
    expect(agentOf({ who: "PM" } as any, state, null).slots.map(x => x.pid)).toEqual([1, 2]);
    expect(agentOf({ who: "eng3", tree: "/w/eng3" } as any, state, null).slots.map(x => x.pid)).toEqual([1]);
    expect(agentOf({ who: "eng1", tree: "/w/eng1" } as any, state, null).slots).toEqual([]);
  });
});

describe("(7) ringmaster sync drops stale people rows", () => {
  /** The board: the PM, pool members, members past the pool, role names; pool of 3. */
  function board() {
    write(data("settings.json"), { pool: 3 });
    fs.mkdirSync(team + "/eng8", { recursive: true });
    write(data("team-status.json"), { updated: "x", done: [], people: [
      { who: "PM" }, { who: "eng1", tree: team + "/eng1" }, { who: "eng3" },
      { who: "eng4", tree: team + "/eng4" }, { who: "eng9" }, { who: "eng36" },
      { who: "eng5", now: "T5: a task" }, { who: "eng6" }, { who: "eng8", tree: team + "/eng8" },
      { who: "harness", tree: team + "/harness" }, { who: "lev", tree: dir + "/elsewhere/lev" }, { who: "fable" },
      { who: "eng7", next: ["Q: a queued line"] }, { who: "design" },
    ] });
    // a live Claude session in eng8's worktree (this test's own process stands for it)
    const start = fs.readFileSync(`/proc/${process.pid}/stat`, "utf8").split(") ")[1].split(" ")[19];
    write(`${dir}/sessions/${process.pid}.json`, { pid: process.pid, cwd: team + "/eng8/board", procStart: Number(start), sessionId: "x" });
    // eng6 asked a question nobody has answered; eng9's was answered
    write(data("inbox/eng6.jsonl"), JSON.stringify({ at: new Date().toISOString(), kind: "question", text: "which port?" }) + "\n");
    write(data("inbox/eng9.jsonl"), [{ at: "2026-11-24T01:00:00Z", kind: "question", text: "?" }, { at: "2026-11-24T01:05:00Z", kind: "answer", text: "4790" }].map(l => JSON.stringify(l)).join("\n") + "\n");
  }
  const who = () => read(data("team-status.json")).people.map((p: { who: string }) => p.who);
  const rows = (...a: string[]) => spawnSync("node", [CORE + "/pool.mjs", "rows", ...a], { env: env(), encoding: "utf8", cwd: repo }).stdout;

  it("--dry lists what it would drop and why, and writes nothing", () => {
    board();
    const out = rows("--dry");
    expect(out).toContain("proj: would drop 3 people rows from the board: eng4, eng9, eng36");
    expect(out).toContain("drop eng9\toutside the pool (3): no task, no queued work, no session, nothing open");
    for (const n of ["harness", "lev", "fable", "design"]) expect(out).toContain(`keep ${n}\ta role name`);
    expect(out).toContain("keep eng8\ta Claude session is running in its worktree");
    expect(out).toContain("keep eng6\tits question is open");
    expect(out).toContain("keep eng5\thas a task (T5: a task)");
    expect(out).toContain("keep eng7\thas queued work");
    expect(who()).toHaveLength(14);
  });

  it("keeps the PM, the pool, every role name, and any eng past the pool with a session, a now, queued work or an open question; logs each drop", () => {
    board();
    expect(rows()).toContain("proj: dropped 3 people rows from the board: eng4, eng9, eng36");
    expect(who()).toEqual(["PM", "eng1", "eng3", "eng5", "eng6", "eng8", "harness", "lev", "fable", "eng7", "design"]);
    expect(lines(`${state}/agents.jsonl`).map(l => [l.event, l.name])).toEqual([["row-dropped", "eng4"], ["row-dropped", "eng9"], ["row-dropped", "eng36"]]);
    expect(rows()).toContain("proj: no stale people rows");
  });

  it("runs after `ringmaster sync` for each registered project; sync --dry copies nothing", () => {
    board();
    write(dir + "/machine.json", { projects: [repo] });
    const r = spawnSync("bash", [ROOT + "/bin/ringmaster", "sync", "--dry"], { env: env(), encoding: "utf8", cwd: repo });
    expect(r.stdout).toContain("proj: would drop 3 people rows");
    expect(fs.existsSync(dir + "/h/current")).toBe(false);
    expect(who()).toHaveLength(14);
  });
});
