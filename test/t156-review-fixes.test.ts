// T156: fixes from the v0.10.0 PM review. `withdraw` for an unanswered queue item; `merge --done` on an S branch and
// usage refusals that say what's wrong; `done --edit` rewording a done line by its code; held merges on a red main that
// run on green; the red card's Rerun. Run as the CLI runs them against a scratch project and its git repo.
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

  it("the release notes read the reworded line: release status, and a Cut item already posted (notes and tag message)", () => {
    setDone(["PileEmpty below hooks (T154, eng1)"]);
    expect(run("release", ["plan", "v0.1.0", "T154"]).code).toBe(0);
    const ready = run("release", ["ready", "v0.1.0"]);
    expect(ready.code, ready.err).toBe(0);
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

describe("merges held while main is red, run on green (T156 finding 1)", () => {
  const RED = () => ({ id: "r1", label: "main suite after fix/a", commit: git("rev-parse", "--short=10", "main"), after: "fix/a", state: "red", at: new Date().toISOString(), log: dir + "/r1.log" });
  const suiteState = async (want: string, until: () => boolean = () => true) => {
    for (let i = 0; i < 150; i++) {
      const s = fs.existsSync(state + "/main-suite.json") ? read(state + "/main-suite.json") : null;
      if (s?.state === want && until()) return s;
      await new Promise(r => setTimeout(r, 100));
    }
    return read(state + "/main-suite.json");
  };
  const heldList = () => (fs.existsSync(state + "/held-merges.json") ? read(state + "/held-merges.json") : []);
  const redCard = () => (fs.existsSync(data("watch.json")) ? read(data("watch.json")).runs : []).find((x: { id: string }) => x.id === "W-main-red");
  const bells = () => [state + "/bell.jsonl", data("bell.jsonl")].filter(f => fs.existsSync(f))
    .flatMap(f => fs.readFileSync(f, "utf8").split("\n").filter(Boolean).map(l => JSON.parse(l)));
  const digestText = () => (fs.existsSync(state + "/bell-digest.json") ? read(state + "/bell-digest.json") : []).map((d: { text: string }) => d.text).join("\n");
  /** A look-only card on feature/t153-x (look L-T153, answered `answer`), red main. */
  function lookCard(answer: string) {
    const t = member("eng1", "feature/t153-x");
    commit(t, "src/t153.ts", lines(5, "w"), "T153: the work board row");
    write(data("decisions.json"), { decide: [], look: [{ id: "L-T153", title: "The work board row (T153)", what: "open it", kind: "feature", branch: "feature/t153-x", verifiedAt: head(t) }], run: [] });
    write(data("decisions-answers.json"), { "L-T153": answer });
    write(state + "/main-suite.json", RED());
    return t;
  }

  it("an approved merge refused only for red is held with --expect and listed on the card; on green it merges once", { timeout: 40_000 }, async () => {
    lookCard("Good");
    const held = run("merge", ["feature/t153-x", "L-T153"]);
    expect(held.code, held.err).toBe(4);
    expect(held.err).toContain("main is red: run r1");
    expect(held.err).toContain("Held for green: feature/t153-x (L-T153) merges by itself, once, when the suite on main passes");
    expect(heldList().map((h: { args: string[] }) => h.args)).toEqual([["feature/t153-x", "L-T153", "--expect", "Good"]]);
    // the same merge again replaces it, keeping one
    // a kind flag goes with the held merge (T163), and a fix's area and what it fixes (T180); a fix without an area isn't held
    expect(run("merge", ["feature/t153-x", "L-T153", "--member", "eng1", "--fix"]).err).toContain("a fix needs its area");
    expect(run("merge", ["feature/t153-x", "L-T153", "--member", "eng1", "--fix", "--area", "board", "--fixes", "T150"]).code).toBe(4);
    expect(heldList()).toHaveLength(1);
    expect(heldList()[0].args).toEqual(["feature/t153-x", "L-T153", "--fix", "--area", "board", "--fixes", "T150", "--member", "eng1", "--expect", "Good"]);
    expect(redCard().held).toEqual(["T153 (L-T153)"]);
    expect(redCard().what).toContain("Held: T153 (L-T153).");
    expect(git("log", "--oneline", "main")).not.toContain("T153");
    // the designer's rerun (not the PM's) goes green: the held merge runs, is told in the digest, and leaves the list
    const rerun = run("suite", ["run"], {});
    expect(rerun.code, rerun.err).toBe(0);
    await suiteState("green", () => heldList().length === 0 && digestText().includes("merged"));
    expect(git("log", "--oneline", "main")).toContain("t153");
    expect(heldList()).toEqual([]);
    expect(digestText()).toContain("merged feature/t153-x on green (L-T153 Good, held while main was red)");
    expect(read(data("team-status.json")).done[0]).toMatch(/^Fix: /);
    expect(redCard()).toBeUndefined();
    expect(bells().filter(b => b.kind === "held-merge")).toEqual([]);
  });

  it("an approved merge with no kind is refused, not held (T163): no one is there to give it on green", () => {
    lookCard("Good");
    const q = read(data("decisions.json"));
    delete q.look[0].kind;
    write(data("decisions.json"), q);
    const r = run("merge", ["feature/t153-x", "L-T153"]);
    expect(r.code).toBe(1);
    expect(r.err).toContain("no kind for L-T153's done line");
    expect(heldList()).toEqual([]);
  });

  it("a held merge whose answer changed meanwhile rings the PM on green instead of merging", { timeout: 40_000 }, async () => {
    lookCard("Good");
    expect(run("merge", ["feature/t153-x", "L-T153"]).code).toBe(4);
    write(data("decisions-answers.json"), { "L-T153": "Needs work: the gap" });
    expect(run("suite", ["run"], {}).code).toBe(0);
    await suiteState("green", () => bells().some(b => b.kind === "held-merge"));
    const ring = bells().find(b => b.kind === "held-merge");
    expect(ring.id).toBe("L-T153");
    expect(ring.text).toContain('the designer\'s answer to L-T153 is now "Needs work: the gap", not "Good"');
    expect(ring.text).toContain("Nothing was merged");
    expect(git("log", "--oneline", "main")).not.toContain("t153");
    expect(heldList()).toEqual([]);
  });

  it("an unapproved merge and a fix merge are never held", { timeout: 40_000 }, async () => {
    lookCard("Needs work");
    const no = run("merge", ["feature/t153-x", "L-T153"]);
    expect(no.code).toBe(1);
    expect(no.err).toContain("main is red: run r1");
    expect(no.err).toContain("Merge the fix with --fix-red");
    expect(heldList()).toEqual([]);
    // the fix (an S card with --fix-red) merges at once
    write(data("taken.json"), [{ id: "T171", text: "card", at: "t", tier: "S" }]);
    const f = member("eng2", "fix/t171");
    commit(f, "board/src/a.tsx", lines(10, "fix"), "T171: the fix");
    run("reviewed", ["fix/t171", head(f)]);
    const fix = run("merge", ["fix/t171", "--fix-red", "--feature"]);
    expect(fix.code, fix.err).toBe(0);
    expect(heldList()).toEqual([]);
    await suiteState("green");
  });

  it("the red card says Rerunning while a newer run is queued or going", () => {
    write(state + "/main-suite.json", { ...RED(), pending: { id: "r2", label: "main suite after a rerun", at: "t" } });
    const r = spawnSync("node", ["-e", `import("${CORE}/suite.mjs").then(m => console.log(JSON.stringify(m.redItem(m.lastRun()))))`], { env: env(), encoding: "utf8", cwd: repo });
    const card = JSON.parse(r.stdout);
    expect(card.what).toContain("Rerunning the suite…");
    expect(card.rerun).toEqual({ at: "t", label: "main suite after a rerun" });
  });
});

describe("Rerun on the Main is red card (T156 finding 1)", () => {
  /** The board server's action, as it runs it: `env` is the server's own (RINGMASTER_PM in it must not reach the suite). */
  const rerun = (id = "W-main-red") => {
    const r = spawnSync("node", ["--input-type=module", "-e", `import { apply } from "${CORE}/board/actions.mjs"; console.log(JSON.stringify(apply(${JSON.stringify(repo)}, { kind: "suite-rerun", id: ${JSON.stringify(id)} })));`], { env: env(PM), encoding: "utf8", cwd: repo });
    if (r.status !== 0) throw new Error(r.stderr);
    return JSON.parse(r.stdout.trim().split("\n").pop()!);
  };
  const red = () => ({ id: "r1", label: "main suite after fix/a", commit: git("rev-parse", "--short=10", "main"), after: "fix/a", state: "red", at: new Date().toISOString(), log: dir + "/r1.log" });
  const card = () => (fs.existsSync(data("watch.json")) ? read(data("watch.json")).runs : []).find((x: { id: string }) => x.id === "W-main-red");

  it("runs the suite on main as the designer (even from a server started in the PM's session); the card says Rerunning; green clears it", { timeout: 30_000 }, async () => {
    write(data("config.json"), { name: "proj", dataDir: ".ringmaster", suite: "sleep 1" });
    write(state + "/main-suite.json", red());
    expect(rerun()).toBe("");
    const now = read(state + "/main-suite.json");
    expect(now.state).toBe("red");
    expect(now.pending.label).toBe("main suite after a rerun");
    expect(card().rerun).toEqual({ at: now.pending.at, label: "main suite after a rerun" });
    expect(card().what).toContain("Rerunning the suite…");
    // a second press while it runs is refused
    expect(rerun()).toBe("a run is already going (main suite after a rerun)");
    for (let i = 0; i < 100 && read(state + "/main-suite.json").state !== "green"; i++) await new Promise(r => setTimeout(r, 100));
    expect(read(state + "/main-suite.json").state).toBe("green");
    expect(card()).toBeUndefined();
  });

  it("red again keeps the card with the new run; refused when main isn't red or on another alarm", { timeout: 30_000 }, async () => {
    write(data("config.json"), { name: "proj", dataDir: ".ringmaster", suite: "false" });
    write(state + "/main-suite.json", red());
    expect(rerun()).toBe("");
    for (let i = 0; i < 100 && read(state + "/main-suite.json").id === "r1"; i++) await new Promise(r => setTimeout(r, 100));
    const again = read(state + "/main-suite.json");
    expect(again).toMatchObject({ state: "red", after: "a rerun" });
    expect(card().title).toContain(`(run ${again.id})`);
    expect(card().rerun).toBeUndefined();
    expect(rerun("W-x")).toBe("W-x has no suite to rerun");
    write(state + "/main-suite.json", { ...again, state: "green" });
    expect(rerun()).toBe("main isn't red: there's nothing to rerun");
  });
});

describe("held merges: the fix's green and a run that died (T156 review)", () => {
  const RED = () => ({ id: "r1", label: "main suite after fix/a", commit: git("rev-parse", "--short=10", "main"), after: "fix/a", state: "red", at: new Date().toISOString(), log: dir + "/r1.log" });
  const heldList = () => (fs.existsSync(state + "/held-merges.json") ? read(state + "/held-merges.json") : []);
  const digestText = () => (fs.existsSync(state + "/bell-digest.json") ? read(state + "/bell-digest.json") : []).map((d: { text: string }) => d.text).join("\n");
  const until = async (ok: () => boolean) => { for (let i = 0; i < 200 && !ok(); i++) await new Promise(r => setTimeout(r, 100)); };
  /** `ringmaster merge` as the PM and the doorbell run it: through bin/ringmaster, under flock on the merge lock. */
  const viaBin = (args: string[]) => { const r = spawnSync(ROOT + "/bin/ringmaster", ["merge", ...args], { env: env(PM), encoding: "utf8", cwd: repo }); return { code: r.status, out: r.stdout, err: r.stderr }; };
  function lookCard() {
    const t = member("eng1", "feature/t153-x");
    commit(t, "src/t153.ts", lines(5, "w"), "T153: the work board row");
    write(data("decisions.json"), { decide: [], look: [{ id: "L-T153", title: "The work board row (T153)", what: "open it", kind: "feature", branch: "feature/t153-x", verifiedAt: head(t) }], run: [] });
    write(data("decisions-answers.json"), { "L-T153": "Good" });
    write(state + "/main-suite.json", RED());
  }

  it("a --fix-red merge under the merge lock goes green and the held merge goes through: the suite holds no lock", { timeout: 60_000 }, async () => {
    lookCard();
    expect(viaBin(["feature/t153-x", "L-T153"]).code).toBe(4);
    expect(heldList()[0].answers).toEqual({ "L-T153": "Good" });
    write(data("taken.json"), [{ id: "T171", text: "card", at: "t", tier: "S" }]);
    const f = member("eng2", "fix/t171");
    commit(f, "board/src/a.tsx", lines(10, "fix"), "T171: the fix");
    run("reviewed", ["fix/t171", head(f)]);
    write(data("config.json"), { name: "proj", dataDir: ".ringmaster", suite: "sleep 1" });
    const fix = viaBin(["fix/t171", "--fix-red", "--fix", "--area", "board"]);
    expect(fix.code, fix.err).toBe(0);
    await until(() => digestText().includes("merged feature/t153-x"));
    expect(digestText()).toContain("merged feature/t153-x on green (L-T153 Good, held while main was red)");
    expect(git("log", "--oneline", "main")).toContain("t153");
    expect(heldList()).toEqual([]);
  });

  it("a held merge whose run died (a stale running mark) runs on the next green, a fresh mark is left alone", { timeout: 60_000 }, async () => {
    lookCard();
    expect(run("merge", ["feature/t153-x", "L-T153"]).code).toBe(4);
    const h = heldList()[0];
    // another green's runHeld has it in hand (marked a minute ago): left alone
    write(state + "/held-merges.json", [{ ...h, running: new Date(Date.now() - 60_000).toISOString() }]);
    expect(run("suite", ["run"], {}).code).toBe(0);
    await until(() => read(state + "/main-suite.json").state === "green");
    await new Promise(r => setTimeout(r, 500));
    expect(git("log", "--oneline", "main")).not.toContain("t153");
    expect(heldList()).toHaveLength(1);
    // marked 11 minutes ago and never finished: the run died; this green runs it
    write(state + "/held-merges.json", [{ ...h, running: new Date(Date.now() - 11 * 60_000).toISOString() }]);
    write(state + "/main-suite.json", RED());
    expect(run("suite", ["run"], {}).code).toBe(0);
    await until(() => digestText().includes("merged feature/t153-x"));
    expect(git("log", "--oneline", "main")).toContain("t153");
    expect(heldList()).toEqual([]);
  });
});
