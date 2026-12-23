// T376: the harness's "main moved, rebase" notice for a branch that conflicts writes a back-like event with why
// conflict (marked `notice`), once per notice; a branch that doesn't conflict gets none.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const CORE = path.resolve(__dirname, "../core");
let dir: string, repo: string, state: string, team: string;

function env() {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && !k.startsWith("HEAVY_")) e[k] = v;
  return { ...e, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: state, RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_TMP: dir + "/tmp", RINGMASTER_CLAUDE_SESSIONS: dir + "/sessions", RINGMASTER_TMP_USAGE: "0,100", SESSIONS_PROBE: dir + "/probe.json", SESSIONS_SYSTEMCTL: "false", HEAVY_LOCK_DIR: dir + "/locks", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
}
const data = (rel: string) => path.join(repo, ".ringmaster", rel);
function write(file: string, value: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value, null, 2));
}
const read = (file: string) => JSON.parse(fs.readFileSync(file, "utf8"));
const events = () => { try { return fs.readFileSync(data("metrics/events.jsonl"), "utf8").trim().split("\n").filter(Boolean).map(l => JSON.parse(l)); } catch { return []; } };
const gitIn = (cwd: string, ...a: string[]) => execFileSync("git", ["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { stdio: "pipe", encoding: "utf8" }).trim();
function commit(cwd: string, file: string, body: string, msg: string) {
  write(path.join(cwd, file), body);
  gitIn(cwd, "add", file);
  gitIn(cwd, "commit", "-qm", msg);
}
function member(name: string, branch: string, base = "main") {
  const tree = path.join(team, name);
  gitIn(repo, "worktree", "add", "-q", "-b", branch, tree, base);
  const b = read(data("team-status.json"));
  b.people.push({ who: name, tree });
  write(data("team-status.json"), b);
  return tree;
}
const notices = (code: string) => execFileSync("node", ["--input-type=module", "-e", `const m = await import(${JSON.stringify(`${CORE}/notices.mjs`)}); ${code}`], { env: env(), encoding: "utf8", cwd: repo }).trim();

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-t376-"));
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

describe("the rebase notice's conflict round", () => {
  it("logs {kind: back, why: conflict, notice: rebase} with the card, member and branch, once per notice", () => {
    const t1 = member("eng1", "feature/t118-a");
    commit(t1, "app.txt", "uno\ntwo\nthree\n", "T118");
    const t2 = member("eng2", "feature/t119-b");
    commit(t2, "other.txt", "x", "T119: no conflict");
    commit(repo, "app.txt", "ONE\ntwo\nthree\n", "T88");
    const told = JSON.parse(notices(`console.log(JSON.stringify(m.rebaseNotices("T88 merged").map(t => [t.name, t.text])))`));
    expect(told.map((t: string[]) => t[0])).toEqual(["eng1"]);
    // T519: merge main in, never rebase
    expect(told[0][1]).toMatch(/^main moved: T88 merged; your branch feature\/t118-a conflicts in app\.txt; merge main into your branch \(git merge main, no rebase\), fix the conflict in those files only, rerun the touched tests/);
    expect(told[0][1]).toContain("Never rebase or force-push");
    expect(events()).toEqual([expect.objectContaining({ kind: "back", code: "T118", member: "eng1", branch: "feature/t118-a", why: "conflict", notice: "rebase" })]);
    // told once per conflict (T775): no second notice, no second event
    notices(`m.rebaseNotices("T88 merged")`);
    expect(events()).toHaveLength(1);
  });
});

describe("one notice and one round per conflict (T775)", () => {
  const BRANCH = "feature/t118-a";
  const send = (what = "main moved") => Number(notices(`console.log(m.rebaseNotices(${JSON.stringify(what)}).length)`));
  const watch = () => Number(notices("console.log(m.watchMain().length)"));
  const inbox = () => { try { return fs.readFileSync(data("inbox/eng1.jsonl"), "utf8").trim().split("\n").map(l => JSON.parse(l)); } catch { return []; } };
  const counts = () => [inbox().filter(l => l.notice === "rebase").length, events().filter(e => e.kind === "back" && e.why === "conflict").length];
  /** eng1 conflicting with main in app.txt, not told yet. */
  function clash() {
    commit(repo, "b.txt", "b\n", "a second file");
    const tree = member("eng1", BRANCH);
    commit(tree, "app.txt", "uno\ntwo\nthree\n", "T118");
    commit(tree, "b.txt", "bee\n", "T118 b");
    commit(repo, "app.txt", "ONE\ntwo\nthree\n", "T88");
    return tree;
  }

  it("main moving on with the same head and files sends nothing and logs no round", () => {
    clash();
    expect(send()).toBe(1);
    commit(repo, "extra.txt", "x", "T89");
    expect(send()).toBe(0);
    commit(repo, "app.txt", "ONE!\ntwo\nthree\n", "T90: the same file again");
    expect(send()).toBe(0);
    expect(counts()).toEqual([1, 1]);
  });

  it("a new conflicted file, then a new head that still conflicts, each sends and logs once", () => {
    const tree = clash();
    expect(send()).toBe(1);
    commit(repo, "b.txt", "BE\n", "T89");
    expect(send()).toBe(1);
    expect(inbox().at(-1).text).toContain("conflicts in app.txt, b.txt;");
    expect(send()).toBe(0);
    commit(tree, "own.txt", "x", "T118 more");
    expect(send()).toBe(1);
    expect(send()).toBe(0);
    expect(counts()).toEqual([3, 3]);
  });

  it("a told entry written before T775 still counts for the same files, and not for a new one", () => {
    const tree = clash();
    write(state + "/rebase-told.json", { eng1: `${gitIn(repo, "rev-parse", "main")}:${gitIn(tree, "rev-parse", "HEAD")}` });
    commit(repo, "extra.txt", "x", "T89");
    expect(send()).toBe(0);
    expect(counts()).toEqual([0, 0]);
    commit(repo, "b.txt", "BE\n", "T90");
    expect(send()).toBe(1);
    expect(counts()).toEqual([1, 1]);
  });

  it("a notice dropped before it was seen, or a conflict that went away, is told again when it conflicts again", () => {
    const tree = clash();
    expect(send()).toBe(1);
    // it waits in the landing queue: the unseen notice is voided; then it leaves the queue, still conflicting
    write(state + "/held-merges.json", [{ branch: BRANCH, args: [BRANCH], on: "landing" }]);
    expect(notices("console.log(m.dropStale().length)")).toBe("1");
    write(state + "/held-merges.json", []);
    expect(send()).toBe(1);
    expect(send()).toBe(0);
    expect(counts()).toEqual([2, 1]); // sent again, still the one round
    // seen, so nothing is voided; main takes its change back, then makes it again
    write(state + "/member-notes/eng1.json", { session: "s1", n: inbox().length });
    commit(repo, "app.txt", "one\ntwo\nthree\n", "T88 taken back");
    expect(send()).toBe(0);
    commit(repo, "app.txt", "ONE\ntwo\nthree\n", "T88 again");
    expect(send()).toBe(1);
    expect(counts()).toEqual([3, 2]);
    expect(gitIn(tree, "status", "--porcelain")).toBe("");
  });

  it("a main move that changes only the board's files sends nothing; one that moves a file out of the code does", () => {
    const tree = clash();
    const track = (file: string, body: string) => { write(data(file), body); gitIn(repo, "add", "-f", ".ringmaster/" + file); gitIn(repo, "commit", "-qm", "board: " + file); };
    expect(watch()).toBe(0); // the first look only notes main
    track("todo.json", "[]");
    track("tasks/T1.md", "a brief\n");
    expect(notices(`console.log(m.conflictFiles("${BRANCH}").join())`)).toBe("app.txt");
    expect(watch()).toBe(0);
    expect(counts()).toEqual([0, 0]);
    // a rename into the board's folder names a code file too
    gitIn(repo, "mv", "-f", "b.txt", ".ringmaster/tasks/b.txt");
    gitIn(repo, "commit", "-qm", "b moves");
    expect(watch()).toBe(1);
    expect(counts()).toEqual([1, 1]);
    expect(gitIn(tree, "status", "--porcelain")).toBe("");
  });
});

describe("parked workers (T688)", () => {
  it("defers queued cards, voids pending delivery, and preserves the park when a real conflict needs work", () => {
    const branch = "feature/t431", tree = member("eng1", branch);
    commit(tree, "app.txt", "ours\ntwo\nthree\n", "T431");
    commit(repo, "app.txt", "theirs\ntwo\nthree\n", "T430");
    expect(notices(`console.log(m.conflictFiles("${branch}").join())`)).toBe("app.txt");
    const board = read(data("team-status.json"));
    Object.assign(board.people[1], { now: "T431", park: "held" });
    write(data("team-status.json"), board);
    const queue = state + "/held-merges.json", card = { branch, args: [branch], on: "landing" };
    const send = () => notices('console.log(m.rebaseNotices("main moved").length)');
    write(queue, [card]);
    expect(send()).toBe("0");
    expect(events()).toEqual([]);
    write(queue, [{ ...card, back: { head: gitIn(tree, "rev-parse", "HEAD") } }]);
    expect(send()).toBe("1");
    expect(read(data("team-status.json")).people[1].park).toBe("held");
    write(queue, [card]);
    expect(notices("console.log(m.dropStale().length)")).toBe("1");
    expect(read(data("inbox/eng1.jsonl")).kind).toBe("voided");
  });

  it("parks T431 behind T425, advances main twice, then checks in with an old watchdog alarm", () => {
    const base = "feature/t425-base", top = "feature/t431-liquid-upgrade-polish";
    gitIn(repo, "checkout", "-qb", base);
    commit(repo, "app.txt", "base\ntwo\nthree\n", "T425");
    gitIn(repo, "checkout", "-q", "main");
    const tree = member("eng1", top, base);
    gitIn(repo, "config", `branch.${top}.ringmasterBase`, base);
    commit(tree, "other.txt", "extra", "T431");
    const check = () => execFileSync("node", [CORE + "/checkin.mjs", "--ring"], { env: env(), encoding: "utf8", cwd: repo });
    write(state + "/held-merges.json", [base, top].map(branch => ({ branch, args: [branch], on: "landing" })));
    check();
    const board = read(data("team-status.json"));
    Object.assign(board.people[1], { who: "eng1 (interface)", now: "T431 approved", park: "queued behind T425" });
    write(data("team-status.json"), board);
    notices("m.watchMain()");
    commit(repo, "app.txt", "main\ntwo\nthree\n", "T430");
    expect(notices(`console.log(m.conflictFiles("${top}").join())`)).toBe("app.txt");
    notices("m.watchMain()");
    commit(repo, "extra.txt", "another", "T432");
    notices("m.watchMain()");
    write(data("watch.json"), { runs: [{ id: "W-eng1", title: "eng1 silent 33 min: Watch it on the board" }] });
    expect(check()).not.toContain("eng1 silent");
    expect(events().filter(e => e.notice)).toEqual([]);
    expect(read(data("team-status.json")).people[1].park).toBe("queued behind T425");
    delete board.people[1].park;
    write(data("team-status.json"), board);
    expect(check()).toContain("alarm: eng1 silent 33 min");
  });
});
