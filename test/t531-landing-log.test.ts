// T531: the landing queue's own log (core/suite.mjs, STATE/landing-rounds.jsonl): a round line at every place a round
// ends, with its cards, outcome and timed runs; a wait line per change in what a queued card waits on; the stuck ring
// (once per wait, at the config's landingStuckMins); the dead runner noticed; `suite log`'s numbers from a fixture.
// A round runs as t517-landing.test.ts runs it: the real queue, chain and git, with its PC run, guard and fast-forward
// faked. The real seams (merge.mjs's guard, heavy, _ff) are in pr-merge.test.ts's landing describe.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "t531-"));
const repo = dir + "/proj", state = dir + "/state";
process.env.RINGMASTER_PROJECT = repo;
process.env.RINGMASTER_STATE = state;
process.env.RINGMASTER_CONFIG = dir + "/machine.json"; // no machine's projects: the bell is the state's (bellFile)
fs.mkdirSync(repo + "/.ringmaster", { recursive: true });
fs.writeFileSync(repo + "/.ringmaster/config.json", JSON.stringify({ name: "proj", dataDir: ".ringmaster", suite: "true" }));
execFileSync("git", ["init", "-q", "-b", "main", repo]);

const git = (...a: string[]) => execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...a], { encoding: "utf8" }).trim();
const put = (f: string, body: string) => { fs.mkdirSync(path.dirname(path.join(repo, f)), { recursive: true }); fs.writeFileSync(path.join(repo, f), body); };
const commit = (f: string, body: string, msg: string) => { put(f, body); git("add", f); git("commit", "-qm", msg); return git("rev-parse", "HEAD"); };
const read = (f: string) => JSON.parse(fs.readFileSync(f, "utf8"));
fs.writeFileSync(repo + "/.gitignore", ".ringmaster/\n");
commit("a.txt", "one\n", "start");

const S = await import("../core/suite.mjs");

type Card = { branch: string; id: null; args: string[]; codes: string[]; at: string };
const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
function card(b: string, code: string, file: string, body = `${code}\n`, at = ago(5)): Card {
  git("checkout", "-q", "-b", b, "main");
  commit(file, body, `${code}: ${b}`);
  git("checkout", "-q", "main");
  return { branch: b, id: null, args: [b, "--fix"], codes: [code], at };
}
const queue = (cards: object[]) => { fs.mkdirSync(state, { recursive: true }); fs.writeFileSync(state + "/held-merges.json", JSON.stringify(cards)); };
const held = () => (fs.existsSync(state + "/held-merges.json") ? read(state + "/held-merges.json") : []);
const ok = (h: { branch: string }) => ({ ok: true, sha: git("rev-parse", h.branch), msg: `Merge ${h.branch}` });
function pc(red: (commit: string, cmd: string) => string[] = () => []) {
  const calls: string[] = [];
  const run = (label: string, cmd: string, commit: string) => {
    calls.push(label);
    const failed = red(commit, cmd);
    if (!failed.length) return { state: "green", code: 0, text: cmd.split(" ").filter(w => w.endsWith(".test.ts")).map(f => ` ✓ ${f} (1 test)`).join("\n") };
    return { state: "red", code: 1, text: `${failed.map(f => ` FAIL  ${f} > it`).join("\n")}\n Test Files  ${failed.length} failed | 3 passed` };
  };
  return { calls, run };
}
const has = (commit: string, file: string) => git("ls-tree", "-r", "--name-only", commit).split("\n").includes(file);
const lines = () => (fs.existsSync(state + "/landing-rounds.jsonl") ? fs.readFileSync(state + "/landing-rounds.jsonl", "utf8").trim().split("\n").filter(Boolean).map(l => JSON.parse(l)) : []);
const rounds = () => lines().filter(l => l.kind === "round");
const waits = (branch?: string) => lines().filter(l => l.kind === "wait" && (!branch || l.branch === branch));
const bell = () => (fs.existsSync(state + "/bell.jsonl") ? fs.readFileSync(state + "/bell.jsonl", "utf8") : "");
const lands = (batch: { codes: string[] }[]) => ({ ok: true, landed: batch.flatMap(x => x.codes) });
const quiet = () => {};

let n = 0;
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
beforeEach(() => {
  git("checkout", "-q", "main");
  git("reset", "-q", "--hard", git("rev-list", "--max-parents=0", "main"));
  fs.rmSync(state, { recursive: true, force: true });
  fs.rmSync(repo + "/.ringmaster/taken.json", { force: true });
  n++;
});

describe("a round line at every place a round ends (T531 step 2)", () => {
  it("landed: the batch's cards with their go, the whole run timed and green; a conflict sent back is a culprit", async () => {
    const a = card(`a${n}`, "T1", "b1.txt"), b = card(`b${n}`, "T2", "a.txt", "theirs\n"), c = card(`c${n}`, "T3", "b3.txt");
    commit("a.txt", "main moved\n", "main");
    queue([a, b, c]);
    await S.round(quiet, { checkOf: ok, run: pc().run, ff: lands });
    const [r] = rounds();
    expect(r).toMatchObject({ kind: "round", outcome: "landed", cap: 8, culprits: ["T2"], flake: null, cards: [{ code: "T1", branch: a.branch, queuedAt: a.at }, { code: "T3", branch: c.branch, queuedAt: c.at }] });
    expect(r.runs).toEqual([{ step: "whole suite", secs: expect.any(Number), verdict: "green" }]);
    expect(Date.parse(r.started)).toBeLessThanOrEqual(Date.parse(r.at));
    // the same code again: already passed, no run
    // T4 is new code: one run; T5 is the same tree again: no run
    queue([card(`d${n}`, "T4", "b4.txt")]);
    await S.round(quiet, { checkOf: ok, run: pc().run, ff: lands });
    queue([card(`e${n}`, "T5", "b4.txt", "T4\n")]);
    await S.round(quiet, { checkOf: ok, run: pc().run, ff: lands });
    expect(rounds().map(l => l.outcome)).toEqual(["landed", "landed", "already passed"]);
    expect(rounds()[2].runs).toEqual([]);
  });

  it("sent back: a red with one culprit names it, the runs in order with their verdicts", async () => {
    const a = card(`a${n}`, "T1", "b1.txt"), b = card(`b${n}`, "T2", "b2.txt");
    queue([a, b]);
    const { run } = pc(commit => (has(commit, "b2.txt") ? ["test/b.test.ts"] : []));
    await S.round(quiet, { checkOf: ok, run, ff: lands });
    expect(rounds()[0]).toMatchObject({ outcome: "sent back", culprits: ["T2"], why: "1 test file failed (test/b.test.ts)", cards: [{ code: "T1" }, { code: "T2" }] });
    expect(rounds()[0].runs.map((r: { step: string; verdict: string }) => `${r.step} ${r.verdict}`)).toEqual(["whole suite red", "rerun red", "T1 alone green", "T2 alone red"]);
  });

  it("a conflict alone (nothing left to test) is a sent-back round with no run", async () => {
    const b = card(`b${n}`, "T2", "a.txt", "theirs\n");
    commit("a.txt", "main moved\n", "main");
    queue([b]);
    await S.round(quiet, { checkOf: ok, run: pc().run, ff: lands });
    expect(rounds()[0]).toMatchObject({ outcome: "sent back", culprits: ["T2"], runs: [], cards: [{ code: "T2" }] });
  });

  it("a flake lands after its rerun; a split names the next cap; an unrun says why; green but not landed says why", async () => {
    const a = card(`a${n}`, "T1", "b1.txt");
    queue([a]);
    let first = true;
    await S.round(quiet, { checkOf: ok, run: pc(() => (first ? ((first = false), ["test/f.test.ts"]) : [])).run, ff: lands });
    expect(rounds()[0]).toMatchObject({ outcome: "landed after a flake", flake: ["test/f.test.ts"] });

    const b = card(`b${n}`, "T2", "b2.txt"), c = card(`c${n}`, "T3", "b3.txt");
    queue([b, c]);
    await S.round(quiet, { checkOf: ok, run: pc(commit => (has(commit, "b2.txt") && has(commit, "b3.txt") ? ["test/x.test.ts"] : [])).run, ff: lands });
    expect(rounds()[1]).toMatchObject({ outcome: "split", why: expect.stringContaining("the next round takes 1"), culprits: [] });

    const unrun = () => ({ state: "unrun", why: "the link to the PC dropped", code: 76, text: "" });
    await S.round(quiet, { checkOf: ok, run: unrun, ff: lands });
    expect(rounds()[2]).toMatchObject({ outcome: "unrun", why: "the whole suite didn't run: the link to the PC dropped", runs: [{ step: "whole suite", verdict: "unrun" }] });

    await S.round(quiet, { checkOf: ok, run: pc().run, ff: () => ({ ok: false, why: "main moved", again: false }) });
    expect(rounds()[3]).toMatchObject({ outcome: "tested green but not landed", why: "main moved" });
  });

  it("nothing ready: the line says what each card waits on", async () => {
    const a = card(`a${n}`, "T1", "b1.txt");
    queue([a]);
    expect(await S.round(quiet, { checkOf: () => ({ pending: true, why: "guard: a's PR #1 has checks still to pass: scan" }), run: pc().run, ff: lands })).toBe(false);
    expect(rounds()[0]).toMatchObject({ outcome: "nothing ready", cards: [], why: "T1 on checks", runs: [] });
  });
});

describe("what each queued card waits on (T531 step 3)", () => {
  it("checks, pc, member, reviewer, pc: one wait line per change, none while it stays the same; landed ends it", async () => {
    const a = card(`a${n}`, "T1", "b1.txt", "T1\n", ago(30));
    queue([a]);
    const reviewer = { pending: true, why: `guard: ${a.branch} moved after its send-back (x); it lands once the reviewer passes its fix (ringmaster reviewed ${a.branch} x)` };
    // its PR's checks run
    await S.round(quiet, { checkOf: () => ({ pending: true, why: "guard: its PR #1 has checks still to pass: scan" }), run: pc().run, ff: lands });
    await S.round(quiet, { checkOf: () => ({ pending: true, why: "guard: its PR #1 has checks still to pass: scan" }), run: pc().run, ff: lands });
    expect(waits().map(w => w.on)).toEqual(["checks"]);
    expect(waits()[0]).toMatchObject({ code: "T1", branch: a.branch, since: a.at }); // the first wait counts from the go
    expect(held()[0].waiting).toEqual({ on: "checks", since: a.at });
    // they pass: ready (pc), then red alone: sent back (member)
    await S.round(quiet, { checkOf: ok, run: pc(c => (has(c, "b1.txt") ? ["test/a.test.ts"] : [])).run, ff: lands });
    expect(waits().map(w => w.on)).toEqual(["checks", "pc", "member"]);
    // nothing moves while its branch hasn't
    await S.round(quiet, { checkOf: ok, run: pc().run, ff: lands });
    expect(waits().map(w => w.on)).toEqual(["checks", "pc", "member"]);
    // the fix is pushed: the reviewer
    git("checkout", "-q", a.branch); commit("b1.txt", "fixed\n", "T1 fix"); git("checkout", "-q", "main");
    await S.round(quiet, { checkOf: () => reviewer, run: pc().run, ff: lands });
    expect(waits().map(w => w.on)).toEqual(["checks", "pc", "member", "reviewer"]);
    // reviewed: ready, lands
    await S.round(quiet, { checkOf: ok, run: pc().run, ff: (batch: { branch: string; codes: string[] }[]) => { for (const c of batch) S.dropHeld(c.branch); return lands(batch); } });
    expect(waits().map(w => w.on)).toEqual(["checks", "pc", "member", "reviewer", "pc", "landed"]);
    // each later wait starts when it was seen: the summed minutes cover the card's whole stay
    const ws = waits();
    for (let i = 1; i < ws.length; i++) expect(Date.parse(ws[i].since)).toBeGreaterThanOrEqual(Date.parse(ws[i - 1].since));
  });

  it("a second send-back is a new wait: member, a push, failed checks at once: a second member line, rung again after the limit", async () => {
    const a = card(`a${n}`, "T1", "b1.txt");
    queue([a]);
    const failed = () => ({ back: true, why: "guard: its PR #1 failed Private-data scan" });
    await S.round(quiet, { checkOf: failed, run: pc().run, ff: lands });
    expect(waits().map(w => w.on)).toEqual(["member"]);
    expect(waits()[0].since).toBe(held()[0].back.at);
    expect(S.ringStuck(Date.now() + 61 * 60_000)).toHaveLength(1);
    // the fix is pushed and its checks fail straight away: sent back again, a wait of its own
    git("checkout", "-q", a.branch); commit("b1.txt", "fix 1\n", "T1 fix"); git("checkout", "-q", "main");
    await new Promise(res => setTimeout(res, 5));
    await S.round(quiet, { checkOf: failed, run: pc().run, ff: lands });
    expect(waits().map(w => w.on)).toEqual(["member", "member"]);
    expect(waits()[1].since).toBe(held()[0].back.at);
    expect(Date.parse(waits()[1].since)).toBeGreaterThan(Date.parse(waits()[0].since));
    expect(held()[0].waiting).toEqual({ on: "member", since: held()[0].back.at });
    expect(S.ringStuck(Date.now() + 30 * 60_000)).toEqual([]);
    expect(S.ringStuck(Date.now() + 61 * 60_000)).toHaveLength(1);
    expect(bell().split("has waited in the landing queue on its member").length - 1).toBe(2);
  });

  it("a card the guard refuses leaves: its wait ends with `left`", async () => {
    const a = card(`a${n}`, "T1", "b1.txt");
    queue([a]);
    await S.round(quiet, { checkOf: () => ({ pending: true, why: "checks still to pass" }), run: pc().run, ff: lands });
    await S.round(quiet, { checkOf: () => ({ why: "the answer changed" }), run: pc().run, ff: lands });
    expect(waits().map(w => w.on)).toEqual(["checks", "left"]);
    expect(held()).toEqual([]);
  });

  it("a card queued again keeps what it waits on", () => {
    const a = card(`a${n}`, "T1", "b1.txt");
    queue([{ ...a, waiting: { on: "checks", since: a.at } }]);
    S.holdMerge({ branch: a.branch, args: a.args, codes: ["T1"] });
    expect(held()[0].waiting).toEqual({ on: "checks", since: a.at });
  });
});

describe("the stuck ring (T531 step 4)", () => {
  it("T690: T431 waits quietly behind T425, even when main moves into a conflict", async () => {
    const base = card(`base${n}`, "T425", "a.txt", "base change\n", ago(70));
    const top = { ...base, branch: `top${n}`, codes: ["T431"], args: [`top${n}`, "--fix"] };
    git("checkout", "-qb", top.branch, base.branch);
    commit("top.txt", "polish\n", "T431");
    git("checkout", "-q", "main");
    git("config", `branch.${top.branch}.ringmasterBase`, base.branch);
    queue([base, top]);
    const plan = [{ version: "v0.53.0", items: [] }, { version: "v0.54.0", items: ["T425"] }];
    put(".ringmaster/taken.json", JSON.stringify([{ id: "T431" }])); // unplanned, but a card the board knows (T884)
    // Its one reported check passed. The gate still returns exit 4 for the missing scan.
    const { checksState } = await import("../core/publish.mjs");
    const checks = checksState([{ name: "Test suite", bucket: "pass" }]);
    expect(checks.pending).toEqual(["Private-data scan"]);
    const checkOf = (h: Card) => ({ pending: true, why: `guard: ${h.branch}'s PR #1 has checks still to pass: ${checks.pending.join(", ")}` });
    await S.round(quiet, { checkOf, plan });
    expect(held().map(h => h.waiting)).toMatchObject([
      { on: "release", versions: ["v0.53.0"] },
      { on: "card", card: "T425", versions: ["v0.53.0"] },
    ]);
    expect(bell()).toBe("");
    commit("a.txt", "main moved\n", "main");
    await S.round(quiet, { checkOf, plan });
    expect(held()[1].waiting).toMatchObject({ on: "card", card: "T425", versions: ["v0.53.0"], files: ["a.txt"] });
    expect(rounds().at(-1).why).toContain("T431 on T425 (which waits for v0.53.0 to be released) and a conflict with main in a.txt");
    expect(S.ringStuck(Date.now() + 61 * 60_000)).toEqual([]);

    // After release only the base rings, naming the file. Its child still waits quietly.
    await S.round(quiet, { checkOf, plan: [] });
    expect(held()[1].waiting.versions).toBeUndefined();
    expect(S.ringStuck(Date.now() + 61 * 60_000).map(h => h.branch)).toEqual([base.branch]);
    expect(bell()).toContain("on a conflict with main in a.txt");
    expect(bell()).not.toContain("its PR's checks");
  });

  it("T690: a queued base with a running check rings alone", async () => {
    const base = card(`base${n}`, "T1", "base.txt", "base\n", ago(70));
    const top = card(`top${n}`, "T2", "top.txt", "top\n", ago(70));
    git("config", `branch.${top.branch}.ringmasterBase`, base.branch);
    queue([base, top]);
    await S.round(quiet, { checkOf: () => ({ pending: true, why: "guard: its PR #1 has checks still to pass: Test suite" }) });
    expect(held()[1].waiting).toMatchObject({ on: "card", card: "T1" });
    expect(JSON.parse(bell())).toMatchObject({ id: "T1", text: expect.stringContaining("has waited in the landing queue on its PR's checks") });
  });

  it("T690: an unfamiliar pending guard still rings once without blaming PR checks", async () => {
    queue([card(`guard${n}`, "T1", "guard.txt", "change\n", ago(70))]);
    await S.round(quiet, { checkOf: () => ({ pending: true, why: "guard: awaiting another condition" }) });
    expect(held()[0].waiting).toMatchObject({ on: "guard", rung: true });
    expect(JSON.parse(bell()).text).toContain("on the merge guard for 70 min");
    expect(bell()).not.toContain("its PR's checks");
    expect(S.ringStuck()).toEqual([]);
  });

  it("rings once when a wait passes the limit, in plain words with the one thing to do; a new wait can ring again", async () => {
    const a = card(`a${n}`, "T1", "b1.txt", "T1\n", ago(59));
    queue([a]);
    const pending = () => ({ pending: true, why: "guard: its PR #1 has checks still to pass: scan" });
    await S.round(quiet, { checkOf: pending, run: pc().run, ff: lands });
    expect(bell()).toBe(""); // 59 min: under the limit
    expect(S.ringStuck(Date.now() + 2 * 60_000).map((h: { branch: string }) => h.branch)).toEqual([a.branch]);
    expect(bell()).toContain(`has waited in the landing queue on its PR's checks for 61 min (since ${a.at}): its PR's checks are still running`);
    expect(held()[0].waiting).toMatchObject({ on: "checks", rung: true });
    // not again for the same wait: the next ring, the next round
    expect(S.ringStuck(Date.now() + 30 * 60_000)).toEqual([]);
    await S.round(quiet, { checkOf: pending, run: pc().run, ff: lands });
    expect(bell().trim().split("\n")).toHaveLength(1);
    // a new wait (the reviewer) is its own: it rings after its own hour
    git("checkout", "-q", a.branch); commit("b1.txt", "fixed\n", "T1 fix"); git("checkout", "-q", "main");
    await S.round(quiet, { checkOf: () => ({ pending: true, why: "it lands once the reviewer passes its fix" }), run: pc().run, ff: lands });
    expect(S.ringStuck(Date.now() + 30 * 60_000)).toEqual([]);
    expect(S.ringStuck(Date.now() + 61 * 60_000)).toHaveLength(1);
    expect(bell()).toContain("its fix is pushed and not reviewed: run the reviewer on it, then `ringmaster reviewed");
  });

  it("the round rings at its start for a card already past the limit; the config's landingStuckMins sets it", async () => {
    expect(S.stuckMins({})).toBe(60);
    expect(S.goToMainMins({})).toBe(null);
    expect(S.goToMainMins({ landingGoToMainMins: 4 })).toBe(4);
    expect(S.goToMainMins({ landingGoToMainMins: "soon" })).toBe(null);
    expect(S.stuckMins({ landingStuckMins: 15 })).toBe(15);
    expect(S.stuckMins({ landingStuckMins: "x" })).toBe(60);
    expect(S.stuckMins({ landingStuckMins: 0 })).toBe(60);
    const a = card(`a${n}`, "T1", "b1.txt");
    queue([{ ...a, back: { at: ago(90), why: "a conflict", head: git("rev-parse", a.branch) }, waiting: { on: "member", since: ago(90) } }]);
    await S.round(quiet, { checkOf: ok, run: pc().run, ff: lands });
    expect(bell()).toContain("has waited in the landing queue on its member for 90 min");
    expect(bell()).toContain("it was sent back (a conflict) and its branch hasn't moved: make sure its member is on the fix");
  });
});

describe("the dead runner (T531 step 5)", () => {
  it("running with no live runner: set idle, a `runner died` round line with its cards, an incident; a live one is left alone", () => {
    const a = card(`a${n}`, "T1", "b1.txt");
    queue([a]);
    fs.writeFileSync(state + "/landing.json", JSON.stringify({ state: "running", cards: ["T1"], at: ago(20), step: "rerun", cap: 4 }));
    fs.writeFileSync(state + "/landing.lock", JSON.stringify({ pid: 999999 }));
    expect(S.reviveLanding()).toBe(true);
    expect(read(state + "/landing.json")).toMatchObject({ state: "idle", cards: [] });
    expect(rounds()[0]).toMatchObject({ outcome: "runner died", cap: 4, cards: [{ code: "T1", branch: a.branch, queuedAt: a.at }], why: expect.stringContaining("died mid-round (rerun on T1") });
    expect(fs.readFileSync(repo + "/.ringmaster/metrics/events.jsonl", "utf8")).toContain("the landing runner died mid-round");
    // once: idle now
    expect(S.reviveLanding()).toBe(false);
    expect(rounds()).toHaveLength(1);
  });

  it("idle is never a dead runner", () => {
    fs.mkdirSync(state, { recursive: true });
    fs.writeFileSync(state + "/landing.json", JSON.stringify({ state: "idle" }));
    expect(S.reviveLanding()).toBe(false);
    expect(rounds()).toEqual([]);
  });
});

describe("ringmaster suite log's numbers (T531 step 6)", () => {
  // a fixed day, local time: three rounds and a card's waits
  const day = (h: number, m = 0) => new Date(2026, 11, 6, h, m).toISOString();
  const fixture = [
    { at: day(10, 20), kind: "round", started: day(10, 10), outcome: "landed", cards: [{ code: "T1", branch: "t1", queuedAt: day(10) }, { code: "T2", branch: "t2", queuedAt: day(10, 5) }], runs: [{ step: "whole suite", secs: 600, verdict: "green" }], culprits: [], flake: null, cap: 8 },
    { at: day(11, 30), kind: "round", started: day(11), outcome: "sent back", cards: [{ code: "T3", branch: "t3", queuedAt: day(10, 50) }, { code: "T4", branch: "t4", queuedAt: day(10, 55) }], runs: [{ step: "whole suite", secs: 600, verdict: "red" }, { step: "rerun", secs: 60, verdict: "red" }, { step: "T3 alone", secs: 60, verdict: "green" }, { step: "T4 alone", secs: 60, verdict: "red" }], culprits: ["T4"], flake: null, cap: 8 },
    { at: day(12, 0), kind: "round", started: day(11, 40), outcome: "landed after a flake", cards: [{ code: "T3", branch: "t3", queuedAt: day(10, 50) }], runs: [{ step: "whole suite", secs: 600, verdict: "red" }, { step: "rerun", secs: 60, verdict: "green" }], culprits: [], flake: ["test/f.test.ts"], cap: 8 },
    { at: day(13), kind: "round", started: day(13), outcome: "unrun", cards: [{ code: "T4", branch: "t4", queuedAt: day(10, 55) }], runs: [{ step: "whole suite", secs: 5, verdict: "unrun" }], culprits: [], flake: null, cap: 8 },
    { at: day(10, 50), kind: "wait", code: "T3", branch: "t3", on: "checks", since: day(10, 50) },
    { at: day(11), kind: "wait", code: "T3", branch: "t3", on: "pc", since: day(11) },
    { at: day(12), kind: "wait", code: "T3", branch: "t3", on: "landed", since: day(12) },
    { at: day(11, 30), kind: "wait", code: "T4", branch: "t4", on: "member", since: day(11, 30) },
    { at: day(13), kind: "wait", code: "T5", branch: "t5", on: "pc", since: day(13) },
  ];
  const now = new Date(2026, 11, 6, 14).getTime();

  it("per day: cards landed, go to main, whole runs per card, rounds by outcome, red split, minutes waited", () => {
    const s = S.summary(fixture, { days: 2, now, queued: ["t4"], goLimit: 4 });
    expect(s.days.map((d: { day: string }) => d.day)).toEqual(["2026-12-05", "2026-12-06"]);
    expect(s.days[0]).toMatchObject({ landed: 0, rounds: {}, wholeRuns: 0 });
    const d = s.days[1];
    expect(d.landed).toBe(3);
    // T1 20 min, T2 15 min, T3 70 min
    expect(d.goToMain).toEqual({ median: 20, slowestTenth: 70 });
    expect(d.wholeRuns).toBe(3); // the unrun one doesn't count
    expect(d.runsPerCard).toBe(1);
    expect(d.rounds).toEqual({ landed: 1, "sent back": 1, "landed after a flake": 1, unrun: 1 });
    expect(d.red).toEqual({ break: 1, flake: 1, unrun: 1 });
    // T3: checks 10 min, pc 60 min; T4 (still queued) member 150 min to now; T5 (gone, no end line) nothing open
    expect(d.waited).toEqual({ checks: 10, pc: 60, member: 150 });
    expect(s.limits.find((l: { what: string }) => l.what === "go to main, median")).toMatchObject({ limit: "4 min or less", measured: "20 min", over: true });
    expect(s.limits.find((l: { what: string }) => l.what === "whole runs red from a real break")).toMatchObject({ measured: "1 in 3", over: true });
    expect(s.limits.find((l: { what: string }) => /flake/.test(l.what))).toMatchObject({ measured: "1 in 3", over: true });
    expect(s.limits.find((l: { what: string }) => /guessed/.test(l.what))).toMatchObject({ measured: "1 in 4 tested" }); // T3, tested in two rounds, once (T595)
  });

  it("prints it, and reads the log file the queue writes", () => {
    fs.mkdirSync(state, { recursive: true });
    fs.writeFileSync(state + "/landing-rounds.jsonl", fixture.map(l => JSON.stringify(l)).join("\n") + "\nnot json\n");
    expect(S.readRounds()).toHaveLength(fixture.length);
    const text = S.logText(S.summary(S.readRounds(), { days: 1, now, goLimit: 15 }));
    expect(text).toContain("2026-12-06: 3 cards landed; go to main median 20 min, slowest tenth 70 min; 3 whole runs (1 per landed card)");
    expect(text).toContain("rounds: landed 1, sent back 1, landed after a flake 1, unrun 1; red: real break 1, flake after the rerun 1, unrun 1");
    expect(text).toContain("go to main, median: 20 min (limit 15 min or less)");
    expect(text).toContain("OVER whole runs per landed card: 1 (limit under 0.8)");
    expect(S.logText(S.summary(S.readRounds(), { days: 1, now, goLimit: null }))).toContain("go to main, median: 20 min (limit none set (landingGoToMainMins))");
  });
});
