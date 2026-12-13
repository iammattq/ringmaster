// T163 (D-T163kind): a done line always says its kind. `ringmaster done` and `ringmaster merge` take --fix, --feature or
// --breaking (merge also reads a decide's or look's `kind`) and refuse a line without one; `ask` and `looks add` refuse a
// branch item without `kind`; release tagged's own line is left as it is. Run as the CLI runs them, against a scratch
// project and its git repo.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { removeScratch } from "./helpers/scratch-leftovers";

const CORE = path.resolve(__dirname, "..", "core");
let dir: string, repo: string, state: string, team: string;

function env(extra: Record<string, string> = {}) {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && !k.startsWith("HEAVY_") && !k.startsWith("CLAUDE")) e[k] = v;
  return { ...e, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: state, RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_TMP: dir + "/tmp", RINGMASTER_MERGE_NO_SYNC: "1", RINGMASTER_CLAUDE_SESSIONS: dir + "/sessions", SESSIONS_PROBE: dir + "/probe.json", SESSIONS_SYSTEMCTL: "false", HEAVY_LOCK_DIR: dir + "/locks", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t", ...extra };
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
/** A member's worktree on `branch` with one commit, listed on the board; returns the worktree. */
function member(name: string, branch: string, file: string, msg: string) {
  const tree = path.join(team, name);
  git("worktree", "add", "-q", "-b", branch, tree, "main");
  const b = read(data("team-status.json"));
  b.people.push({ who: name, tree });
  write(data("team-status.json"), b);
  commit(tree, file, "x\n", msg);
  return tree;
}
const head = (cwd: string) => gitIn(cwd, "rev-parse", "--short=10", "HEAD");
const done = () => read(data("team-status.json")).done;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "ringmaster-t163-"));
  repo = dir + "/proj";
  state = dir + "/state";
  team = dir + "/proj-team";
  fs.mkdirSync(repo, { recursive: true });
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  write(path.join(repo, ".gitignore"), ".ringmaster/\n");
  commit(repo, "app.txt", "one\n", "start");
  write(data("config.json"), { name: "proj", dataDir: ".ringmaster", suite: "true" });
  write(data("decisions.json"), { decide: [], look: [], run: [] });
  write(data("decisions-answers.json"), {});
  write(data("team-status.json"), { updated: new Date().toISOString(), people: [{ who: "PM" }], done: [] });
  write(dir + "/machine.json", {});
});
// an S merge leaves the suite on main running detached in dir: wait for it before the dir goes (T358)
afterEach(() => removeScratch(dir), 45_000);

describe("ringmaster done", () => {
  it("refuses a line with no kind, naming the three, and writes nothing", () => {
    const r = run("done", ["The rim (T2)"]);
    expect(r.code).toBe(2);
    expect(r.err).toContain("--fix, --feature or --breaking");
    expect(done()).toEqual([]);
  });

  it("writes each kind's prefix, the flag before or after the words", () => {
    expect(run("done", ["--fix", "Columns snap (T1)", "--area", "board"]).out).toBe("Done: Fix: Columns snap (T1); repair logged (board)");
    expect(run("done", ["The tray (T2)", "--feature"]).out).toBe("Done: The tray (T2)");
    expect(run("done", ["--breaking", "The queue moves (T3)"]).out).toBe("Done: Breaking: The queue moves (T3)");
    expect(done()).toEqual(["Breaking: The queue moves (T3)", "The tray (T2)", "Fix: Columns snap (T1)"]);
  });

  it("doesn't prefix twice, and refuses a flag the prefix contradicts, or two flags", () => {
    expect(run("done", ["--fix", "Fix: columns snap (T1)", "--area", "board"]).out).toBe("Done: Fix: columns snap (T1); repair logged (board)");
    expect(run("done", ["--breaking", "breaking: the queue (T3)"]).out).toBe("Done: Breaking: the queue (T3)");
    const bad = run("done", ["--feature", "Fix: the rim (T4)"]);
    expect(bad.code).toBe(2);
    expect(bad.err).toContain(`starts "Fix:", which says fix, but the kind given is feature`);
    expect(run("done", ["--breaking", "Fix: the rim (T4)"]).code).toBe(2);
    expect(run("done", ["--fix", "--feature", "the rim (T4)"]).err).toContain("one kind only, not --fix and --feature");
    expect(done()).toEqual(["Breaking: the queue (T3)", "Fix: columns snap (T1)"]);
  });

  it("--edit with a kind flag changes the line's kind, with or without new words; without one it keeps the line's", () => {
    write(data("team-status.json"), { people: [{ who: "PM" }], done: ["Check on your iPhone: columns snap (T5, eng1)", "Fix: the rim (T6)"] });
    expect(run("done", ["--edit", "T5", "--fix", "--area", "board"]).out).toBe("Reworded: Fix: Check on your iPhone: columns snap (T5, eng1) (was: Check on your iPhone: columns snap (T5, eng1)); repair logged (board)");
    expect(run("done", ["--edit", "T5", "--fix", "Columns snap on the phone"]).code).toBe(0);
    expect(done()[0]).toBe("Fix: Columns snap on the phone (T5, eng1)");
    // new words alone keep the line's kind
    expect(run("done", ["--edit", "T6", "The rim is white"]).code).toBe(0);
    expect(done()[1]).toBe("Fix: The rim is white (T6)");
    // a flag turns it back into a feature, or breaking
    expect(run("done", ["--edit", "T6", "--feature"]).code).toBe(0);
    expect(done()[1]).toBe("The rim is white (T6)");
    expect(run("done", ["--edit", "T6", "--breaking"]).code).toBe(0);
    expect(done()[1]).toBe("Breaking: The rim is white (T6)");
    // words whose prefix contradicts the flag are refused
    expect(run("done", ["--edit", "T6", "--feature", "Fix: x"]).code).toBe(1);
    expect(run("done", ["--edit", "T6"]).code).toBe(2);
  });
});

describe("ringmaster merge", () => {
  /** eng1's branch feature/t70-x with decide D1 (and `kind`, if given) recorded at its head, answered Merge. */
  function decide(kind?: string, extra: object = {}) {
    const t = member("eng1", "feature/t70-x", "x.txt", "T70: the thing");
    write(data("decisions.json"), { decide: [{ id: "D1", title: "Merge: columns snap (T70)", q: "Merge T70?", rec: "Merge", branch: "feature/t70-x", head: head(t), ...(kind ? { kind } : {}), ...extra }], look: [], run: [] });
    write(data("decisions-answers.json"), { D1: "Merge" });
    return t;
  }
  const merge = (...a: string[]) => run("merge", a);

  it("refuses with no kind before merging anything, naming how to give it", () => {
    decide();
    const main = git("rev-parse", "main");
    const r = merge("feature/t70-x", "D1");
    expect(r.code).toBe(1);
    expect(r.err).toBe(`ringmaster merge stopped at guard: no kind for D1's done line: give --fix, --feature or --breaking, or post the decide (or look) with "kind". Nothing was merged`);
    expect(git("rev-parse", "main")).toBe(main);
    expect(read(data("decisions.json")).decide.length).toBe(1);
    expect(done()).toEqual([]);
  });

  it("takes the kind from the flag", () => {
    decide();
    const r = merge("feature/t70-x", "D1", "--fix", "--area", "board");
    expect(r.code, r.err).toBe(0);
    expect(done()).toEqual(["Fix: Columns snap (T70, D1, eng1)"]);
    expect(git("log", "-1", "--format=%s", "main")).toBe("Merge t70-x: columns snap (T70, D1)");
  });

  it("takes the kind from the decide", () => {
    decide("breaking");
    expect(merge("feature/t70-x", "D1").code).toBe(0);
    expect(done()).toEqual(["Breaking: Columns snap (T70, D1, eng1)"]);
  });

  it("a flag wins over the decide's kind", () => {
    decide("feature");
    expect(merge("feature/t70-x", "D1", "--fix", "--area", "board").code).toBe(0);
    expect(done()).toEqual(["Fix: Columns snap (T70, D1, eng1)"]);
  });

  it("refuses --done words whose prefix contradicts the kind, before merging", () => {
    decide("feature");
    const main = git("rev-parse", "main");
    const r = merge("feature/t70-x", "D1", "--done", "Fix: columns snap");
    expect(r.err).toContain(`starts "Fix:", which says fix, but the kind given is feature. Nothing was merged`);
    expect(git("rev-parse", "main")).toBe(main);
    expect(merge("feature/t70-x", "D1", "--fix", "--area", "board", "--done", "Fix: columns snap").code).toBe(0);
    expect(done()).toEqual(["Fix: Columns snap (T70, D1, eng1)"]);
  });

  it("takes the kind from a look merged alone, and a for-look's decide from the decide or the look", () => {
    const t = member("eng1", "feature/t71-y", "y.txt", "T71: the tray");
    write(data("decisions.json"), { decide: [], look: [{ id: "L1", title: "The tray (T71)", what: "the tray", branch: "feature/t71-y", verifiedAt: head(t), kind: "fix", area: "board" }], run: [] });
    write(data("decisions-answers.json"), { L1: "Good" });
    const r = merge("feature/t71-y", "L1");
    expect(r.code, r.err).toBe(0);
    expect(done()[0]).toBe("Fix: The tray (T71, L1, eng1)");
    // a decide paired with a look: the look carries the branch, the kind may sit on either
    const t2 = member("eng2", "feature/t72-z", "z.txt", "T72: the pile");
    write(data("decisions.json"), { decide: [{ id: "D2", title: "Merge: the pile (T72)", q: "Merge?", rec: "Merge" }], look: [{ id: "L2", for: "D2", what: "the pile", branch: "feature/t72-z", verifiedAt: head(t2), kind: "breaking" }], run: [] });
    write(data("decisions-answers.json"), { D2: "Merge", L2: "Good" });
    const p = merge("feature/t72-z", "D2");
    expect(p.code, p.err).toBe(0);
    expect(done()[0]).toBe("Breaking: The pile (T72, D2, eng2)");
  });

  it("an S merge requires the flag (refused before merging), and writes each fix's line with it", () => {
    write(data("taken.json"), [{ id: "T80", text: "card", at: "t", tier: "S" }]);
    const t = member("eng1", "fix/t80", "a.txt", "T80: columns snap");
    run("reviewed", ["fix/t80", head(t)], { RINGMASTER_PM: "1" });
    const main = git("rev-parse", "main");
    const r = run("merge", ["fix/t80"], { RINGMASTER_SUITE_ON: "laptop" });
    expect(r.code).toBe(1);
    expect(r.err).toBe("ringmaster merge stopped at guard: an S merge needs its done line's kind: give --fix, --feature or --breaking (one for every fix in the branch). Nothing was merged");
    expect(git("rev-parse", "main")).toBe(main);
    const ok = run("merge", ["fix/t80", "--fix", "--area", "harness"], { RINGMASTER_SUITE_ON: "laptop" });
    expect(ok.code, ok.err).toBe(0);
    expect(done()).toEqual(["Fix: Columns snap (T80, eng1)"]);
    expect(git("log", "-1", "--format=%s", "main")).toBe("Merge t80: Columns snap (T80)");
  });

  it("a release/* branch needs no kind and writes no line", () => {
    git("checkout", "-qb", "release/v0.2.0");
    commit(repo, "package.json", '{ "version": "0.2.0" }\n', "Release: v0.2.0 version bump");
    const h = head(repo);
    git("checkout", "-q", "main");
    write(data("decisions.json"), { decide: [{ id: "D9", title: "Merge: the v0.2.0 version bump", q: "Merge?", rec: "Merge", branch: "release/v0.2.0", head: h }], look: [], run: [] });
    write(data("decisions-answers.json"), { D9: "Merge" });
    const r = merge("release/v0.2.0", "D9");
    expect(r.code, r.err).toBe(0);
    expect(done()).toEqual([]);
  });
});

describe("ringmaster ask and looks add", () => {
  it("ask refuses a decide with branch and no kind; takes one with it; a decide without branch needs none", () => {
    member("eng1", "feature/t70-x", "x.txt", "T70: the thing");
    const d = { id: "D5", title: "Merge: columns snap (T70)", q: "Merge T70?", rec: "Merge", newBecause: "new", branch: "feature/t70-x" };
    const r = run("ask", [JSON.stringify(d)]);
    expect(r.code).toBe(1);
    expect(r.err).toContain(`D5 not added: a merge decide (with "branch") needs "kind": "fix", "feature" or "breaking"`);
    expect(run("ask", [JSON.stringify({ ...d, kind: "patch" })]).code).toBe(2);
    expect(read(data("decisions.json")).decide).toEqual([]);
    // T180: a fix decide with a branch needs a valid area, as its merge does
    const noArea = run("ask", [JSON.stringify({ ...d, kind: "fix" })]);
    expect(noArea.code).toBe(1);
    expect(noArea.err).toContain(`D5 not added: a fix decide with "branch" needs "area": "harness", "board" or "project"`);
    expect(run("ask", [JSON.stringify({ ...d, kind: "fix", area: "both" })]).err).toContain(`"area" is "harness", "board" or "project", not "both"`);
    expect(read(data("decisions.json")).decide).toEqual([]);
    expect(run("ask", [JSON.stringify({ ...d, kind: "fix", area: "project", fixes: "T60" })]).code).toBe(0); // T652
    expect(read(data("decisions.json")).decide[0]).toMatchObject({ id: "D5", kind: "fix", area: "project", fixes: "T60" });
    expect(run("ask", [JSON.stringify({ id: "D6", title: "Which colour", q: "Which?", newBecause: "new" })]).code).toBe(0);
    expect(run("ask", [JSON.stringify({ kind: "decide", id: "D7", title: "Which size", q: "Which?", newBecause: "new" })]).code).toBe(0);
    expect(read(data("decisions.json")).decide.map((x: { id: string }) => x.id)).toEqual(["D5", "D6", "D7"]);
  });

  it("looks add refuses a look with branch and no kind; a for-look takes its decide's", () => {
    const t = member("eng1", "feature/t71-y", "y.txt", "T71: the tray");
    fs.mkdirSync(path.join(repo, "shots"), { recursive: true });
    const shot = (n: string) => { const f = `shots/${n}.png`; fs.writeFileSync(path.join(repo, f), n); return f; };
    fs.writeFileSync(path.join(repo, "shots/tray-before.png"), "before");
    const look = { id: "L1", what: "the tray", branch: "feature/t71-y", target: "shots/tray-before.png" };
    const r = run("looks", ["add", JSON.stringify(look), "--capture", shot("a")]);
    expect(r.code).toBe(1);
    expect(r.err).toContain(`L1 not added: a look with "branch" needs "kind"`);
    // T180: a fix look with a branch needs a valid area
    expect(run("looks", ["add", JSON.stringify({ ...look, kind: "fix" }), "--capture", shot("b")]).err).toContain(`L1 not added: a fix look with "branch" needs "area": "harness", "board" or "project"`);
    expect(run("looks", ["add", JSON.stringify({ ...look, kind: "fix", area: "web" }), "--capture", shot("b")]).err).toContain(`L1's area is "harness", "board" or "project", not "web"`);
    expect(run("looks", ["add", JSON.stringify({ ...look, kind: "fix", area: "project" }), "--capture", shot("b")]).code).toBe(0); // T652
    // a for-look: its decide's kind serves; with none on either it's refused
    write(data("decisions.json"), { ...read(data("decisions.json")), decide: [{ id: "D2", title: "t", q: "q" }, { id: "D3", title: "t", q: "q", kind: "feature" }] });
    expect(run("looks", ["add", JSON.stringify({ ...look, id: "L2", for: "D2" }), "--capture", shot("c")]).err).toContain("(or D2 carries it)");
    const ok = run("looks", ["add", JSON.stringify({ ...look, id: "L3", for: "D3" }), "--capture", shot("d")]);
    expect(ok.code, ok.err).toBe(0);
    expect(run("looks", ["add", JSON.stringify({ ...look, id: "L4", for: "D2", kind: "breaking" }), "--capture", shot("e")]).code).toBe(0);
    expect(read(data("decisions.json")).look.map((x: { id: string }) => x.id)).toEqual(["L1", "L3", "L4"]);
    // T180: a fix for-look takes its decide's area; with none on either it's refused; a different one is refused
    write(data("decisions.json"), { ...read(data("decisions.json")), decide: [{ id: "D4", title: "t", q: "q", kind: "fix", area: "harness" }, { id: "D5", title: "t", q: "q", kind: "fix" }] });
    expect(run("looks", ["add", JSON.stringify({ ...look, id: "L5", for: "D5" }), "--capture", shot("f")]).err).toContain(`needs "area": "harness", "board" or "project", what broke (its merge logs the repair) (or D5 carries it)`);
    expect(run("looks", ["add", JSON.stringify({ ...look, id: "L5", for: "D4", area: "board" }), "--capture", shot("f")]).err).toContain("L5's area is board, but its decide D4's is harness");
    const fromDecide = run("looks", ["add", JSON.stringify({ ...look, id: "L5", for: "D4" }), "--capture", shot("f")]);
    expect(fromDecide.code, fromDecide.err).toBe(0);
    expect(run("looks", ["add", JSON.stringify({ ...look, id: "L6", for: "D5", area: "board" }), "--capture", shot("g")]).code).toBe(0);
    void t;
  });
});

describe("release tagged", () => {
  it("writes its release line as it always has, with no kind", () => {
    write(data("team-status.json"), { people: [{ who: "PM" }], done: ["Fix: columns snap (T70, D1)"] });
    write(data("releases.json"), [{ version: "v0.1.1", items: ["T70"], status: "ready" }]);
    git("tag", "v0.1.1");
    const r = run("release", ["tagged", "v0.1.1"]);
    expect(r.code, r.err).toBe(0);
    expect(done()).toEqual(["v0.1.1 released: 1 feature or fix", "Fix: columns snap (T70, D1)"]);
  });
});

// T180 (M3 of the metrics plan): a fix says its area, and each fix logs a `repair` event in metrics/events.jsonl.
describe("a fix's area and what it fixes (T180)", () => {
  // the repairs only: a merge logs its answer too (T179)
  const events = () => { try { return fs.readFileSync(data("metrics/events.jsonl"), "utf8").trim().split("\n").filter(Boolean).map(l => JSON.parse(l)).filter(e => e.kind === "repair"); } catch { return []; } };

  it("done refuses a fix without --area, or with one that isn't harness, board or project, writing nothing", () => {
    const r = run("done", ["--fix", "Columns snap (T1)"]);
    expect(r.code).toBe(2);
    expect(r.err).toContain("a fix needs its area: --area harness");
    expect(run("done", ["--fix", "Columns snap (T1)", "--area", "phone"]).err).toContain(`--area is harness, board or project, not "phone"`);
    expect(run("done", ["--fix", "Columns snap (T1)", "--area"]).err).toContain("--area needs harness, board or project");
    expect(run("done", ["--fix", "Columns snap (T1)", "--area", "board", "--fixes", "t1 x"]).code).toBe(2);
    expect(done()).toEqual([]);
    expect(events()).toEqual([]);
  });

  it("done takes --area project, the project's own code (T652)", () => {
    expect(run("done", ["--fix", "Undo keeps the last move (T401)", "--area", "project", "--fixes", "old"]).out).toBe("Done: Fix: Undo keeps the last move (T401); repair logged (project, fixes old)");
    expect(events()).toEqual([expect.objectContaining({ kind: "repair", code: "T401", area: "project", fixes: "old" })]);
  });

  it("a fix no card asked for logs under the decide its line names (T202: D-pmdoc's was null)", () => {
    expect(run("done", ["--fix", "The PM's rulebook catches up (D-pmdoc)", "--area", "harness", "--fixes", "T197"]).code).toBe(0);
    expect(events()).toEqual([expect.objectContaining({ code: "D-pmdoc", fixes: "T197" })]);
  });

  it("done logs the repair with its code, area and fixes; a feature takes neither flag", () => {
    const r = run("done", ["--fix", "Columns snap (T7, eng1)", "--area", "board", "--fixes", "T5"]);
    expect(r.out).toBe("Done: Fix: Columns snap (T7, eng1); repair logged (board, fixes T5)");
    expect(events()).toEqual([expect.objectContaining({ kind: "repair", code: "T7", area: "board", fixes: "T5", line: "Fix: Columns snap (T7, eng1)" })]);
    expect(run("done", ["--fix", "The rim (T8)", "--area", "harness", "--fixes", "old"]).code).toBe(0);
    expect(events()[1]).toMatchObject({ code: "T8", area: "harness", fixes: "old" });
    // the same line again is not added, so not logged again
    expect(run("done", ["--fix", "The rim (T8)", "--area", "harness"]).out).toContain("Already the newest");
    expect(events().length).toBe(2);
    const f = run("done", ["--feature", "The tray (T9)", "--area", "board"]);
    expect(f.code).toBe(2);
    expect(f.err).toContain("--area is for a fix, and this line is a feature");
    expect(run("done", ["--feature", "The tray (T9)"]).code).toBe(0);
    expect(events().length).toBe(2);
  });

  it("done --edit making a line a fix needs --area; an existing fix may be reworded without one", () => {
    write(data("team-status.json"), { people: [{ who: "PM" }], done: ["The tray (T5)", "Fix: the rim (T6)"] });
    expect(run("done", ["--edit", "T5", "--fix"]).err).toContain("a fix needs its area");
    expect(done()[0]).toBe("The tray (T5)");
    expect(run("done", ["--edit", "T6", "The rim is white"]).code).toBe(0);
    expect(run("done", ["--edit", "T6", "The rim is white", "--fixes", "T2"]).err).toContain("--fixes needs --area with it");
    expect(events()).toEqual([]);
    expect(run("done", ["--edit", "T5", "--fix", "--area", "board", "--fixes", "T4"]).code).toBe(0);
    expect(events()).toEqual([expect.objectContaining({ kind: "repair", code: "T5", area: "board", fixes: "T4", line: "Fix: The tray (T5)" })]);
  });

  it("done --edit --area on a card whose repair is logged doesn't log a second", () => {
    write(data("team-status.json"), { people: [{ who: "PM" }], done: [] });
    expect(run("done", ["--fix", "--area", "board", "the rim (T6)"]).code).toBe(0);
    const r = run("done", ["--edit", "T6", "--area", "harness", "The rim is white"]);
    expect(r.code).toBe(0);
    expect(r.out).toContain("T6's repair is already logged, not logged again");
    expect(done()[0]).toBe("Fix: The rim is white (T6)");
    expect(events()).toEqual([expect.objectContaining({ kind: "repair", code: "T6", area: "board" })]);
  });

  /** eng1's branch feature/t70-x with decide D1 recorded at its head, answered Merge. */
  function decide(extra: object = {}) {
    const t = member("eng1", "feature/t70-x", "x.txt", "T70: the thing");
    write(data("decisions.json"), { decide: [{ id: "D1", title: "Merge: columns snap (T70)", q: "Merge T70?", rec: "Merge", branch: "feature/t70-x", head: head(t), ...extra }], look: [], run: [] });
    write(data("decisions-answers.json"), { D1: "Merge" });
  }

  it("merge refuses a fix without an area before merging, and takes it from the flag or the decide", () => {
    decide({ kind: "fix" });
    const main = git("rev-parse", "main");
    const r = run("merge", ["feature/t70-x", "D1"]);
    expect(r.code).toBe(1);
    expect(r.err).toContain(`a fix needs its area: --area harness (core/, doorbell/, bin/, playbook/…) or --area board (board/, what the designer sees) or --area project (the project's own code: a game's, an app's), or post the decide (or look) with "area". Nothing was merged`);
    expect(git("rev-parse", "main")).toBe(main);
    expect(events()).toEqual([]);
    write(data("decisions.json"), { ...read(data("decisions.json")), decide: [{ ...read(data("decisions.json")).decide[0], area: "harness", fixes: "T60" }] });
    const ok = run("merge", ["feature/t70-x", "D1"]);
    expect(ok.code, ok.err).toBe(0);
    expect(ok.out).toContain("; repair logged (harness, fixes T60)");
    expect(events()).toEqual([expect.objectContaining({ kind: "repair", code: "T70", area: "harness", fixes: "T60", line: "Fix: Columns snap (T70, D1, eng1)" })]);
  });

  it("merge: the flag wins over the decide's area; a feature merge refuses the flags", () => {
    decide({ kind: "feature" });
    const r = run("merge", ["feature/t70-x", "D1", "--area", "board"]);
    expect(r.code).toBe(1);
    expect(r.err).toContain("--area is for a fix, and this line is a feature. Nothing was merged");
    write(data("taken.json"), [{ id: "T70", text: "columns", at: "t", category: "polish" }]);
    expect(run("merge", ["feature/t70-x", "D1", "--fix", "--area", "board", "--fixes", "old"]).code).toBe(0);
    expect(events()).toEqual([expect.objectContaining({ code: "T70", area: "board", fixes: "old", category: "polish" })]);
  });

  it("merge takes --area project (T652), and refuses another area from the decide naming all three", () => {
    decide({ kind: "fix", area: "web" });
    const main = git("rev-parse", "main");
    const r = run("merge", ["feature/t70-x", "D1"]);
    expect(r.code).toBe(1);
    expect(r.err).toContain(`D1's area is harness, board or project, not "web". Nothing was merged`);
    expect(git("rev-parse", "main")).toBe(main);
    const ok = run("merge", ["feature/t70-x", "D1", "--area", "project"]);
    expect(ok.code, ok.err).toBe(0);
    expect(ok.out).toContain("; repair logged (project)");
    expect(events()).toEqual([expect.objectContaining({ kind: "repair", code: "T70", area: "project" })]);
  });

  it("an S merge of a fix needs --area, and logs a repair per fix; --fixes refuses a batch", () => {
    write(data("taken.json"), [{ id: "T80", text: "card", at: "t", tier: "S", category: "fix" }, { id: "T81", text: "card", at: "t", tier: "S" }]);
    const t = member("eng1", "fix/t80", "a.txt", "T80: columns snap");
    commit(t, "b.txt", "y\n", "T81: the rim is white");
    run("reviewed", ["fix/t80", head(t)], { RINGMASTER_PM: "1" });
    const main = git("rev-parse", "main");
    expect(run("merge", ["fix/t80", "--fix"], { RINGMASTER_SUITE_ON: "laptop" }).err).toContain("a fix needs its area");
    expect(run("merge", ["fix/t80", "--fix", "--area", "board", "--fixes", "T2"], { RINGMASTER_SUITE_ON: "laptop" }).err).toContain("--fixes names what one fix repairs");
    expect(git("rev-parse", "main")).toBe(main);
    const ok = run("merge", ["fix/t80", "--fix", "--area", "board"], { RINGMASTER_SUITE_ON: "laptop" });
    expect(ok.code, ok.err).toBe(0);
    expect(ok.out).toContain("; 2 repairs logged (board)");
    expect(events().map(e => [e.code, e.area, e.fixes])).toEqual([["T80", "board", null], ["T81", "board", null]]);
    // each carries its taken card's category (T213); a card with none, none
    expect(events().map(e => e.category)).toEqual(["fix", undefined]);
  });
});
