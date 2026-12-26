// T1037: a member whose branch is stacked on another card's hears when that one is sent back, is done at a head its own
// branch doesn't have, or is dropped (core/stack.mjs watchBases, on the watchdog's tick). Once each, only while its own
// card is being built (a drop: always), and never in a way that makes its card read as sent back. A base whose card was
// only closed is a question for the PM: a study is closed when it succeeds, and its branch never merges.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const CORE = path.resolve(__dirname, "../core");
const A = "feature/t118-a", B = "feature/t119-b";
let dir: string, repo: string, state: string, team: string, treeA: string, treeB: string, clock: number;

function env(extra: Record<string, string> = {}) {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && !k.startsWith("HEAVY_") && !k.startsWith("CLAUDE")) e[k] = v;
  return { ...e, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: state, RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_TMP: dir + "/tmp", RINGMASTER_CLAUDE_SESSIONS: dir + "/sessions", RINGMASTER_CLAUDE_PROJECTS: dir + "/cp", RINGMASTER_TMP_USAGE: "0,100", SESSIONS_PROBE: dir + "/probe.json", SESSIONS_SYSTEMCTL: "false", HEAVY_LOCK_DIR: dir + "/locks", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t", ...extra };
}
const data = (rel: string) => path.join(repo, ".ringmaster", rel);
function write(file: string, value: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value, null, 2));
}
const text = (file: string) => { try { return fs.readFileSync(file, "utf8"); } catch { return ""; } };
const jsonl = (file: string) => text(file).split("\n").filter(Boolean).map(l => JSON.parse(l));
const git = (cwd: string, ...a: string[]) => execFileSync("git", ["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { stdio: "pipe", encoding: "utf8" }).trim();
function commit(cwd: string, file: string, body: string, msg: string) {
  write(path.join(cwd, file), body);
  git(cwd, "add", file);
  git(cwd, "commit", "-qm", msg);
}
function member(name: string, branch: string, from: string) {
  const tree = path.join(team, name);
  git(repo, "worktree", "add", "-q", "-b", branch, tree, from);
  const b = JSON.parse(text(data("team-status.json")));
  b.people.push({ who: name, tree });
  write(data("team-status.json"), b);
  return tree;
}
/** The next stamp: events in order, a minute apart. */
const tick = () => new Date(clock += 60_000).toISOString();
const line = (who: string, l: object) => { fs.mkdirSync(data("inbox"), { recursive: true }); fs.appendFileSync(data(`inbox/${who}.jsonl`), JSON.stringify({ at: tick(), ...l }) + "\n"); };
/** report.sh done, from the member's worktree. */
const done = (who: string, tree: string, branch: string, code: string) => line(who, { kind: "done", text: `${code}: built`, hash: git(tree, "rev-parse", "--short=8", "HEAD"), branch });
/** ringmaster reply --back. */
function back(who: string, branch: string, code: string, why = "review") {
  const at = tick();
  line(who, { at, kind: "answer", back: true, text: "fix it", branch });
  fs.mkdirSync(data("metrics"), { recursive: true });
  fs.appendFileSync(data("metrics/events.jsonl"), JSON.stringify({ at, kind: "back", code, member: who, branch, why }) + "\n");
}
const doneA = () => done("eng1", treeA, A, "T118"), backA = (why?: string) => back("eng1", A, "T118", why);
const doneB = () => done("eng2", treeB, B, "T119"), backB = () => back("eng2", B, "T119");
const node = (code: string, extra = {}) => {
  const r = spawnSync("node", ["--input-type=module", "-e", `const s = await import(${JSON.stringify(CORE + "/stack.mjs")}), n = await import(${JSON.stringify(CORE + "/notices.mjs")}), t = await import(${JSON.stringify(CORE + "/tiers.mjs")}), p = await import(${JSON.stringify(CORE + "/board/progress.mjs")}); ${code}`], { env: env(extra), encoding: "utf8", cwd: repo });
  expect(r.status, r.stderr).toBe(0);
  return { out: r.stdout.trim(), err: r.stderr };
};
/** One tick of the watch: the moves it told, each `<member> <move>`; its bell lines in dir/rings. */
const watch = (extra = {}) => JSON.parse(node(`import fs from "node:fs"; n.dropStale(); console.log(JSON.stringify(s.watchBases({ ring: (id, text) => fs.appendFileSync(${JSON.stringify(dir + "/rings")}, JSON.stringify({ id, text }) + "\\n") }).map(o => o.name + " " + o.move)))`, extra).out);
const inbox = (who = "eng2") => jsonl(data(`inbox/${who}.jsonl`)).filter(l => l.notice === "base");
const live = () => inbox().filter(l => l.kind === "answer");
const rings = () => jsonl(dir + "/rings");
const clashes = () => jsonl(data("metrics/events.jsonl")).filter(e => e.kind === "base-conflict");
const taken = (...l: object[]) => write(data("taken.json"), l);
const cards = (a: object = {}, b: object = {}) => taken({ id: "T118", at: "2026-01-01T00:00:00.000Z", tier: "H", ...a }, { id: "T119", at: "2026-01-01T00:00:00.000Z", tier: "H", ...b });
/** The base's branch deleted without landing; `restore` brings it back at its last commit. */
const drop = () => { const at = git(treeA, "rev-parse", "HEAD"); git(repo, "worktree", "remove", "--force", treeA); git(repo, "branch", "-qD", A); return at; };
const restore = (at: string) => { git(repo, "branch", A, at); git(repo, "worktree", "add", "-q", treeA, A); };
const closed = (why = "not wanted") => ({ closed: { why, at: tick() } });

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-t1037-"));
  repo = dir + "/proj"; state = dir + "/state"; team = dir + "/proj-team";
  clock = Date.now() - 86_400_000;
  fs.mkdirSync(repo, { recursive: true });
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  write(path.join(repo, ".gitignore"), ".ringmaster/\n");
  commit(repo, "app.txt", "one\ntwo\nthree\n", "start");
  write(data("config.json"), { name: "proj", dataDir: ".ringmaster" });
  write(data("team-status.json"), { updated: new Date().toISOString(), people: [{ who: "PM" }], done: [] });
  write(dir + "/machine.json", { projects: [repo] });
  // eng1's card, done once; eng2's built on it
  treeA = member("eng1", A, "main");
  commit(treeA, "a.txt", "a\n", "T118");
  doneA();
  treeB = member("eng2", B, A);
  git(repo, "config", `branch.${B}.ringmasterBase`, A);
  commit(treeB, "b.txt", "b\n", "T119");
  cards();
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("the card under it is sent back, then done again", () => {
  it("an unchanged base, a branch stacked on nothing, and a base with work not reported done say nothing", () => {
    expect(watch()).toEqual([]);
    commit(treeA, "a.txt", "more\n", "T118: after its done");
    expect(watch()).toEqual([]);
    expect(fs.existsSync(state + "/base-told.json")).toBe(false);
  });

  it("each send-back is told once with why; each new done head once, with the merge to make", () => {
    backA("designer");
    expect(watch()).toEqual(["eng2 back"]);
    expect(watch()).toEqual([]);
    expect(live()[0].text).toBe(`From the harness, not the PM: ${A}, which your branch ${B} is built on, was sent back: the designer asked for changes. It is being changed. Keep going on what doesn't depend on it. You'll be told when it is done again with changes to take in.`);
    commit(treeA, "a.txt", "a2\n", "T118 fixed");
    expect(watch()).toEqual([]);
    doneA();
    expect(watch()).toEqual(["eng2 done"]);
    expect(watch()).toEqual([]);
    // the send-back line, never shown and over now, was dropped (dropStale)
    expect(live()).toHaveLength(1);
    expect(live()[0].text).toContain(`is done at ${git(treeA, "rev-parse", "--short=8", "HEAD")}, which you don't have. At your next commit, run git merge ${A} (never a rebase). It merges cleanly, then rerun the touched tests.`);
    git(treeB, "merge", "-q", "--no-edit", A);
    expect(watch()).toEqual([]);
    backA();
    commit(treeA, "a.txt", "a3\n", "T118 again");
    expect(watch()).toEqual(["eng2 back"]);
    doneA();
    expect(watch()).toEqual(["eng2 done"]);
    expect(inbox("eng1")).toEqual([]);
    expect([clashes(), rings()]).toEqual([[], []]);
  });

  it("done again with no new commit: never told to merge a head it has", () => {
    backA(); doneA();
    expect(watch()).toEqual([]);
  });

  it("done again at the head it was told of and hasn't taken in: told again, a clash still counted once", () => {
    commit(treeB, "a.txt", "mine\n", "T119 a");
    commit(treeA, "a.txt", "a2\n", "T118 more"); doneA();
    expect(watch()).toEqual(["eng2 done"]);
    write(state + "/member-notes/eng2.json", { session: "s", n: 99 }); // eng2 has read it: it isn't voided
    backA("designer");
    expect(watch()).toEqual(["eng2 back"]);
    doneA();
    expect(watch()).toEqual(["eng2 done"]);
    expect(watch()).toEqual([]);
    expect(inbox().map(l => [l.move, l.kind])).toEqual([["done", "answer"], ["back", "answer"], ["done", "answer"]]);
    expect(clashes()).toHaveLength(1);
  });

  it("a card closed itself hears nothing while its base goes on, and an unread line is dropped", () => {
    cards({}, closed("cancelled"));
    backA();
    expect(watch()).toEqual([]);
    commit(treeA, "a.txt", "a2\n", "T118 fixed"); doneA();
    expect(watch()).toEqual([]);
    cards();
    expect(watch()).toEqual(["eng2 done"]);
    cards({}, closed("cancelled"));
    expect(watch()).toEqual([]);
    expect(live()).toEqual([]);
  });

  it("a member the designer stopped gets no line; once the PM writes again it hears what still holds", () => {
    line("eng2", { kind: "answer", stop: true, said: "stop", text: "stop", branch: B, supersedes: [] });
    backA();
    expect(watch()).toEqual([]);
    line("eng2", { kind: "answer", end: true, text: "stop now, no report", branch: B });
    line("eng2", { kind: "answer", by: "harness", text: "blocker closed", branch: B });
    expect(watch()).toEqual([]);
    line("eng2", { kind: "answer", text: "go on", branch: B });
    expect(watch()).toEqual(["eng2 back"]);
  });

  it("a conflict with main open on the base says nothing; once repaired, its new head is told", () => {
    line("eng1", { kind: "answer", back: true, notice: "rebase", text: "main moved", branch: A });
    write(state + "/member-notes/eng1.json", { session: "s", n: 99 }); // eng1 has seen it: it stays
    commit(repo, "main.txt", "m\n", "T90");
    git(treeA, "merge", "-q", "--no-edit", "main");
    expect(watch()).toEqual([]);
    line("eng1", { kind: "rebased", text: "T118 merged main in, checks green" });
    expect(watch()).toEqual(["eng2 done"]);
  });

  it("a clash is named and counted once, as neither a send-back nor main's conflict", () => {
    commit(treeB, "a.txt", "mine\n", "T119 a");
    backA(); commit(treeA, "a.txt", "theirs\n", "T118 a"); doneA();
    expect(watch()).toEqual(["eng2 done"]);
    expect(watch()).toEqual([]);
    expect(live().at(-1).text).toContain("It conflicts in a.txt: fix those files only, then rerun the touched tests.");
    expect(clashes()).toEqual([{ at: expect.any(String), kind: "base-conflict", code: "T119", member: "eng2", branch: B, base: A, head: git(treeA, "rev-parse", "HEAD"), files: ["a.txt"] }]);
    expect(jsonl(data("metrics/events.jsonl")).filter(e => e.kind === "back" && e.branch === B)).toEqual([]);
  });

  it("a card in review hears neither; sent back itself, it hears what still holds", () => {
    doneB();
    backA();
    expect(watch()).toEqual([]);
    commit(treeA, "a.txt", "a2\n", "T118 fixed"); doneA();
    expect(watch()).toEqual([]);
    backB();
    expect(watch()).toEqual(["eng2 done"]);
  });

  it("a card sent back to another member than the one that reported it done still hears", () => {
    line("eng9", { kind: "done", text: "T119: built", hash: git(treeB, "rev-parse", "--short=8", "HEAD"), branch: B });
    backA();
    expect(watch()).toEqual([]);
    backB();
    expect(watch()).toEqual(["eng2 back"]);
  });

  it("a base that landed says nothing, its branch there or deleted", () => {
    backA(); commit(treeA, "a.txt", "a2\n", "T118 fixed"); doneA();
    git(repo, "merge", "-q", "--no-ff", "--no-edit", A);
    expect(watch()).toEqual([]);
    git(repo, "worktree", "remove", "--force", treeA);
    git(repo, "branch", "-qD", A);
    cards(closed("landed"));
    expect(watch()).toEqual([]);
    expect(rings()).toEqual([]);
  });
});

describe("the card under it is dropped", () => {
  it("its branch deleted unmerged: the PM rung once with the ways out, the member told once, in review or not", () => {
    doneB();
    const at = drop();
    expect(watch()).toEqual(["eng2 dropped"]);
    expect(watch()).toEqual([]);
    expect(live()).toHaveLength(1);
    expect(live()[0].text).toContain("was dropped. Stop and wait for the PM, who has been told.");
    expect(rings()).toEqual([{ id: "T119", text: expect.stringMatching(/^The card T119 \(eng2\) is built on was dropped: .*which is no longer a branch and doesn't show as merged: .*Bring it back at its last commit \(git branch feature\/t118-a [0-9a-f]{10}\) and merge it first, or put feature\/t119-b's own commits on a new branch cut from main\. eng2 was told to stop and wait for you\.$/) }]);
    // brought back, then deleted once more: a new drop
    restore(at); expect(watch()).toEqual([]);
    drop(); expect(watch()).toEqual(["eng2 dropped"]);
    expect(rings()).toHaveLength(2);
  });

  it("a deleted branch whose card is marked finished landed, whatever else the member's branch took in", () => {
    drop();
    cards({ finished: { by: "merge", at: tick() } });
    expect(watch()).toEqual([]);
    expect(rings()).toEqual([]);
  });

  it("a member the designer stopped isn't told, then or later; the PM is", () => {
    line("eng2", { kind: "answer", stop: true, said: "stop", text: "stop", branch: B, supersedes: [] });
    drop();
    expect(watch()).toEqual(["eng2 dropped"]);
    line("eng2", { kind: "answer", text: "go on", branch: B });
    expect(watch()).toEqual([]);
    expect(live()).toEqual([]);
    expect(rings()).toEqual([{ id: "T119", text: expect.stringContaining("eng2 is stopped by the designer, so wasn't told.") }]);
  });

  it("a card closed itself says nothing", () => {
    drop();
    cards({}, closed());
    expect(watch()).toEqual([]);
    expect(rings()).toEqual([]);
  });

  it("the watchdog's own tick rings the project's bell and tells the member; --dry does neither", () => {
    drop();
    const run = (...a: string[]) => spawnSync("node", [CORE + "/watchdog.mjs", ...a], { env: env(), encoding: "utf8", cwd: repo });
    const bells = () => jsonl(data("bell.jsonl")).filter(l => l.id === "T119");
    let r = run("--dry");
    expect(r.status, r.stderr).toBe(0);
    expect([bells(), live()]).toEqual([[], []]);
    r = run(); run();
    expect(r.status, r.stderr).toBe(0);
    expect(bells()).toEqual([expect.objectContaining({ v: 1, kind: "held-merge", text: expect.stringContaining("(eng2) is built on was dropped") })]);
    expect(live().map(l => l.move)).toEqual(["dropped"]);
  }, 60_000);
});

describe("the card under it is closed without a merge", () => {
  it("a study closed as finished: only the PM is asked, once, with the reason; the member hears nothing", () => {
    cards(closed("study done: the designer pressed Proceed on L-T118-b"));
    expect(watch()).toEqual(["eng2 closed"]);
    expect(watch()).toEqual([]);
    expect(inbox()).toEqual([]);
    expect(rings()).toEqual([{ id: "T119", text: `Was the card T119 (eng2) is built on dropped? T118 was closed: "study done: the designer pressed Proceed on L-T118-b", and ${A} isn't in main. If its work still counts, do nothing: eng2 wasn't told. If it was dropped, tell eng2 to stop, then merge ${A} first after all, or put ${B}'s own commits on a new branch cut from main.` }]);
    // its branch deleted afterwards is a drop
    drop();
    expect(watch()).toEqual(["eng2 dropped"]);
    expect(live().map(l => l.move)).toEqual(["dropped"]);
    expect(rings()).toHaveLength(2);
  });

  it("asked of a member the designer stopped, it says so", () => {
    line("eng2", { kind: "answer", stop: true, said: "stop", text: "stop", branch: B, supersedes: [] });
    cards(closed());
    expect(watch()).toEqual(["eng2 closed"]);
    expect(rings()[0].text).toContain(`eng2 wasn't told, and is stopped by the designer already. If it was dropped, merge ${A} first`);
  });

  it("asked again only when it is taken up and closed once more", () => {
    cards(closed()); expect(watch()).toEqual(["eng2 closed"]);
    cards(); expect(watch()).toEqual([]);
    cards(closed()); expect(watch()).toEqual(["eng2 closed"]);
    expect(rings()).toHaveLength(2);
  });

  it("closed before the card on it was taken: nothing, to anyone, sent back or done again later too", () => {
    cards(closed("study done: round 2 is T119"), { at: tick() });
    expect(watch()).toEqual([]);
    backA();
    expect(watch()).toEqual([]);
    expect([rings(), inbox()]).toEqual([[], []]);
  });
});

describe("a base notice is no send-back", () => {
  const reads = () => JSON.parse(node(`import fs from "node:fs";
    const box = t.readInboxes(), h = p.handoffs(box.eng2 ?? []).branches.get(${JSON.stringify(B)});
    const { sendBacks } = await import(${JSON.stringify(CORE + "/metrics-events.mjs")});
    const block = t.harnessBlock("T200", { touches: ["core/other.mjs"] });
    console.log(JSON.stringify({ finished: !!p.handoffs(box.eng2 ?? []).finished, built: t.isBuilt({ id: "T119" }, box), ready: !!h?.ready, sentBack: !!h?.sentBack, backs: sendBacks(${JSON.stringify(data("."))}, ${JSON.stringify(B)}).length, building: block?.building.map(c => c.id) ?? [], cards: block?.cards.map(c => c.id) ?? [] }))`).out);
  it("its card reads as built, as sent back and as placed on the harness line as before each line", () => {
    const building = reads();
    expect(building).toMatchObject({ built: false, backs: 0, building: ["T119"], cards: ["T118", "T119"] });
    commit(treeA, "a.txt", "a2\n", "T118 more"); doneA();
    expect(watch()).toEqual(["eng2 done"]);
    expect(reads()).toEqual(building);
    backA();
    const sent = reads();
    expect(watch()).toEqual(["eng2 back"]);
    expect(reads()).toEqual(sent);
    // done, then the drop: still built
    doneB();
    const at = drop(), built = reads();
    expect(built).toMatchObject({ finished: true, built: true, ready: true, sentBack: false, backs: 0 });
    expect(watch()).toEqual(["eng2 dropped"]);
    expect(reads()).toEqual(built);
    // the base brought back: the line, written after the done, is voided, and the card is still finished
    restore(at);
    expect(watch()).toEqual([]);
    expect(inbox().at(-1)).toMatchObject({ move: "dropped", kind: "voided" });
    expect(reads()).toEqual(built);
    expect(node(`const { reportedDone } = await import(${JSON.stringify(CORE + "/sessions.mjs")}); console.log(reportedDone("eng2"))`).out).toBe("true");
  });
});

describe("a line that no longer holds is dropped before it is read", () => {
  const ready = () => { commit(treeA, "a.txt", "a2\n", "T118 more"); doneA(); expect(watch()).toEqual(["eng2 done"]); };
  it("the base landed: voided and logged, never sent again", () => {
    ready();
    git(repo, "merge", "-q", "--no-ff", "--no-edit", A);
    expect(watch()).toEqual([]);
    expect(inbox().map(l => l.kind)).toEqual(["voided"]);
    expect(jsonl(state + "/agents.jsonl").at(-1)).toMatchObject({ event: "base-notice-dropped", name: "eng2", branch: B, why: `${A} is in main` });
  });
  it("the branch took the base in, or was done itself; sent back after, it is told again with no second count", () => {
    commit(treeB, "a.txt", "mine\n", "T119 a");
    ready();
    doneB();
    expect(watch()).toEqual([]);
    expect(live()).toEqual([]);
    backB();
    expect(watch()).toEqual(["eng2 done"]);
    expect(clashes()).toHaveLength(1);
    git(treeB, "merge", "-q", "--no-edit", "-X", "ours", A);
    expect(watch()).toEqual([]);
    expect(live()).toEqual([]);
  });
  it("the base dropped before the merge line is read, then brought back before the stop is", () => {
    ready();
    const at = drop();
    expect(watch()).toEqual(["eng2 dropped"]);
    expect(live().map(l => l.move)).toEqual(["dropped"]);
    restore(at);
    expect(watch()).toEqual(["eng2 done"]);
    expect(live().map(l => l.move)).toEqual(["done"]);
  });
  it("the member's own hook doesn't show it", () => {
    ready();
    const hook = () => execFileSync("node", [CORE + "/member-notes.mjs"], { env: env(), cwd: treeB, encoding: "utf8", input: JSON.stringify({ hook_event_name: "PostToolUse", session_id: "s", cwd: treeB }) });
    write(state + "/member-notes/eng2.json", { session: "s", n: 0 });
    expect(hook()).toContain("From the harness: From the harness, not the PM");
    write(state + "/member-notes/eng2.json", { session: "s", n: 0 });
    expect(hook()).toContain(`run git merge ${A}`);
    write(state + "/member-notes/eng2.json", { session: "s", n: 0 });
    doneB();
    expect(hook()).toBe("");
  });
});

describe("git can't say", () => {
  /** A git that fails on any call naming `what`. */
  const broken = (what: string) => {
    const real = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
    write(dir + "/bin/git", `#!/bin/sh\ncase " $* " in *"${what}"*) echo "fatal: broken" >&2; exit 128;; esac\nexec ${real} "$@"\n`);
    fs.chmodSync(dir + "/bin/git", 0o755);
    return { PATH: `${dir}/bin:${process.env.PATH}` };
  };
  it("sends nothing, counts nothing and leaves what was told as it was; the next good tick tells", () => {
    backA();
    expect(watch()).toEqual(["eng2 back"]);
    commit(treeA, "a.txt", "a2\n", "T118 fixed"); doneA();
    const was = text(state + "/base-told.json");
    for (const what of ["merge-base", "merge-tree", "ringmasterBase", `refs/heads/${A}`]) {
      expect(watch(broken(what)), what).toEqual([]);
      expect(text(state + "/base-told.json"), what).toBe(was);
    }
    expect([inbox().filter(l => l.move !== "back"), rings(), clashes()]).toEqual([[], [], []]);
    expect(watch()).toEqual(["eng2 done"]);
  });
  it("nor does a failed check on git before 2.38", () => {
    commit(treeA, "a.txt", "a2\n", "T118 more"); doneA();
    const old = broken("merge-tree");
    write(dir + "/bin/git", text(dir + "/bin/git").replace("#!/bin/sh\n", '#!/bin/sh\ncase " $* " in *"--write-tree"*) exit 129;; esac\n'));
    fs.chmodSync(dir + "/bin/git", 0o755);
    expect(watch(old)).toEqual([]);
    expect(live()).toEqual([]);
    expect(watch()).toEqual(["eng2 done"]);
  });
  it("a deleted base whose history git can't read isn't dropped", () => {
    git(repo, "worktree", "remove", "--force", treeA);
    git(repo, "branch", "-qD", A);
    expect(watch(broken("reflog"))).toEqual([]);
    expect([rings(), live()]).toEqual([[], []]);
    expect(watch()).toEqual(["eng2 dropped"]);
  });
});
