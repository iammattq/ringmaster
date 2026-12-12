// T595: landing queue tidy-ups (core/suite.mjs). A (T534): fenceQueue takes no lock when every entry is marked; a pre-T517
// main-suite.json run left `running` is ended once its runner is gone. B (T547): a "nothing ready" round line only on
// a change; a thrown round logged once, with its runs and cap; only the cards _ff landed marked landed; a log write that
// fails said once. C: suite log's median, waits from before the window, cards tested once, a flake not landed. D: the
// check-in's reviveLanding and ringStuck end to end. E/F (T591 minors): what a card past the cap waits on; the
// checkout's path with a `$&` in it; the not-on-main ring says "land:" once.
// A round runs as t531-landing-log.test.ts runs it: the real queue, chain and git, its PC run, guard and _ff faked.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "t595-"));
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

const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
function card(b: string, code: string, file: string, at = ago(5)) {
  git("checkout", "-q", "-b", b, "main");
  commit(file, `${code}\n`, `${code}: ${b}`);
  git("checkout", "-q", "main");
  return { branch: b, id: null, args: [b, "--fix"], codes: [code], at };
}
const queue = (cards: object[]) => { fs.mkdirSync(state, { recursive: true }); fs.writeFileSync(state + "/held-merges.json", JSON.stringify(cards)); };
const held = () => (fs.existsSync(state + "/held-merges.json") ? read(state + "/held-merges.json") : []);
const ok = (h: { branch: string }) => ({ ok: true, sha: git("rev-parse", h.branch), msg: `Merge ${h.branch}` });
const green = () => ({ state: "green", code: 0, text: "" });
const lines = () => (fs.existsSync(state + "/landing-rounds.jsonl") ? fs.readFileSync(state + "/landing-rounds.jsonl", "utf8").trim().split("\n").filter(Boolean).map(l => JSON.parse(l)) : []);
const rounds = () => lines().filter(l => l.kind === "round");
const waits = (branch?: string) => lines().filter(l => l.kind === "wait" && (!branch || l.branch === branch));
const bell = () => (fs.existsSync(state + "/bell.jsonl") ? fs.readFileSync(state + "/bell.jsonl", "utf8") : "");
const lands = (batch: { codes: string[] }[]) => ({ ok: true, landed: batch.flatMap(x => x.codes) });
const quiet = () => {};
const pending = () => ({ pending: true, why: "guard: its PR #1 has checks still to pass: scan" });

let n = 0;
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
beforeEach(() => {
  git("checkout", "-q", "main");
  git("reset", "-q", "--hard", git("rev-list", "--max-parents=0", "main"));
  fs.rmSync(state, { recursive: true, force: true });
  n++;
});

describe("A: the queue's fence and the pre-T517 main suite (T534)", () => {
  it("fenceQueue takes no lock when every entry is marked: a held lock doesn't hold it up", () => {
    S.holdMerge({ branch: "t1-x", args: ["t1-x"], codes: ["T1"] });
    fs.writeFileSync(state + "/held.lock", ""); // another process holds the queue (fresh, not a crashed holder's)
    const t = Date.now();
    S.fenceQueue();
    expect(Date.now() - t).toBeLessThan(1000);
    expect(fs.existsSync(state + "/held.lock")).toBe(true); // never taken over
    fs.rmSync(state + "/held.lock");
    // an unmarked entry is still marked
    queue([{ branch: "old", args: ["old"] }]);
    S.fenceQueue();
    expect(held()[0].on).toBe("landing");
  });

  it("a main-suite.json run left running by a release before T517: ended once its runner is gone; a live one, or an ended one, is left alone", () => {
    fs.mkdirSync(state, { recursive: true });
    const rec = { id: "mxcgmjxn", label: "main suite after t518-bench-followups", state: "running", at: "2026-12-06T23:15:47.435Z", log: state + "/main-suite-mxcgmjxn.log" };
    fs.writeFileSync(S.OLD_SUITE(), JSON.stringify(rec));
    // its runner still alive: untouched (the brief's stop: never drop a live run)
    expect(S.clearOldSuite(() => [{ args: "node /x/releases/38b2de28a3/core/suite.mjs _run mxcgmjxn" }])).toBe(false);
    expect(read(S.OLD_SUITE())).toEqual(rec);
    // another id's runner doesn't count
    expect(S.clearOldSuite(() => [{ args: "node suite.mjs _run mxcgmjxnZ" }, { args: "node suite.mjs _run other" }])).toBe(true);
    expect(read(S.OLD_SUITE())).toMatchObject({ ...rec, state: "unrun", ended: expect.any(String), why: expect.stringContaining("release before T517") });
    // once: ended now, so no process is looked at
    expect(S.clearOldSuite(() => { throw new Error("looked"); })).toBe(false);
    for (const state of ["green", "red"]) {
      fs.writeFileSync(S.OLD_SUITE(), JSON.stringify({ ...rec, state }));
      expect(S.clearOldSuite(() => [])).toBe(false);
    }
  });

  it("no process listed at all (a platform that couldn't list): unknown, the run left as it is", () => {
    fs.mkdirSync(state, { recursive: true });
    const rec = { id: "mxcgmjxn", state: "running", at: ago(600) };
    fs.writeFileSync(S.OLD_SUITE(), JSON.stringify(rec));
    expect(S.clearOldSuite(() => [])).toBe(false);
    expect(read(S.OLD_SUITE())).toEqual(rec);
  });

  it("the dead runner's check ends it (reviveLanding, which the check-in and the runner call)", () => {
    fs.mkdirSync(state, { recursive: true });
    fs.writeFileSync(S.OLD_SUITE(), JSON.stringify({ id: "zz9noproc", state: "running", at: ago(60) }));
    S.reviveLanding();
    expect(read(S.OLD_SUITE()).state).toBe("unrun");
  });
});

describe("B: the rounds' lines (T547)", () => {
  it("nothing ready, the same again: one line; a change in what a card waits on, or another outcome between, logs it", async () => {
    const a = card(`a${n}`, "T1", "b1.txt");
    queue([a]);
    for (let i = 0; i < 3; i++) await S.round(quiet, { checkOf: pending, run: green, ff: lands });
    expect(rounds().map(r => `${r.outcome}: ${r.why}`)).toEqual(["nothing ready: T1 on checks"]);
    // what it waits on changes: logged
    await S.round(quiet, { checkOf: () => ({ pending: true, why: "it lands once the reviewer passes its fix" }), run: green, ff: lands });
    expect(rounds().map(r => r.why)).toEqual(["T1 on checks", "T1 on reviewer"]);
    // back to checks: a change again
    await S.round(quiet, { checkOf: pending, run: green, ff: lands });
    expect(rounds()).toHaveLength(3);
    // another outcome between two equal nothing-ready rounds: both logged
    const b = card(`b${n}`, "T2", "b2.txt");
    queue([a, b]);
    await S.round(quiet, { checkOf: (h: { branch: string }) => (h.branch === b.branch ? ok(h) : pending()), run: green, ff: lands });
    queue([a]);
    await S.round(quiet, { checkOf: pending, run: green, ff: lands });
    expect(rounds().map(r => r.outcome)).toEqual(["nothing ready", "nothing ready", "nothing ready", "landed", "nothing ready"]);
  });

  it("a round that throws is logged once, as the runner dying, with its runs and its cap", async () => {
    const a = card(`a${n}`, "T1", "b1.txt");
    queue([a]);
    fs.writeFileSync(state + "/landing.json", JSON.stringify({ state: "idle", cap: 4 }));
    await expect(S.round(quiet, { checkOf: ok, run: green, ff: () => { throw new Error("ff broke"); } })).rejects.toMatchObject({ message: "ff broke", roundLogged: true });
    expect(rounds()).toEqual([expect.objectContaining({ outcome: "runner died", why: "the runner stopped: ff broke", cap: 4, cards: [expect.objectContaining({ code: "T1" })], runs: [expect.objectContaining({ step: "whole suite", verdict: "green" })] })]);
  });

  it("a round that throws after its end was logged isn't logged twice", async () => {
    const a = card(`a${n}`, "T1", "b1.txt");
    queue([a]);
    fs.mkdirSync(state + "/bell-digest.json", { recursive: true }); // the digest after the landed line can't be written
    await expect(S.round(quiet, { checkOf: ok, run: green, ff: lands })).rejects.toMatchObject({ roundLogged: true });
    expect(rounds().map(r => r.outcome)).toEqual(["landed"]);
  });

  it("only the cards _ff says landed are marked landed and counted; the other stays queued, waiting as it was", async () => {
    const a = card(`a${n}`, "T1", "b1.txt"), b = card(`b${n}`, "T2", "b2.txt");
    queue([a, b]);
    await S.round(quiet, { checkOf: ok, run: green, ff: () => { S.dropHeld(a.branch); return { ok: true, landed: ["T1"] }; } });
    expect(waits().filter(w => w.on === "landed").map(w => w.code)).toEqual(["T1"]);
    expect(rounds()[0]).toMatchObject({ outcome: "landed", cards: [expect.objectContaining({ code: "T1" })] });
    expect(rounds()[0].cards).toHaveLength(1);
    expect(held().find((h: { branch: string }) => h.branch === b.branch).waiting).toMatchObject({ on: "pc" });
  });

  it("a log write that fails says so once, not once per line", () => {
    fs.mkdirSync(S.ROUNDS(), { recursive: true }); // the log's path is a folder: every append fails
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      S.logRound({ started: ago(1), outcome: "unrun", why: "x" });
      S.logRound({ started: ago(1), outcome: "split", why: "y" });
      expect(err.mock.calls.filter(c => /the queue's log .* wasn't written/.test(String(c[0])))).toHaveLength(1);
    } finally { err.mockRestore(); }
  });
});

describe("C: suite log's numbers (T547)", () => {
  const day = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m).toISOString();
  const now = new Date(2026, 11, 6, 14).getTime();
  const landedRound = (at: string, cards: [string, string][]) => ({ at, kind: "round", started: at, outcome: "landed", cards: cards.map(([code, queuedAt]) => ({ code, branch: code.toLowerCase(), queuedAt })), runs: [{ step: "whole suite", secs: 1, verdict: "green" }], culprits: [], flake: null });

  it("the median of an even count is the mean of the two middle ones", () => {
    // go to main: 10 and 30 min
    const s = S.summary([landedRound(day(6, 10, 30), [["T1", day(6, 10, 20)], ["T2", day(6, 10)]])], { days: 1, now });
    expect(s.all.goToMain.median).toBe(20);
  });

  it("a wait that started before the window counts from the window's start", () => {
    const s = S.summary([{ at: day(4, 20), kind: "wait", code: "T1", branch: "t1", on: "member", since: day(4, 20) }, { at: day(6, 2), kind: "wait", code: "T1", branch: "t1", on: "pc", since: day(6, 2) }], { days: 1, now });
    // the window starts at 6 Dec 00:00: member 120 min of it, then pc (gone, no end line: nothing open)
    expect(s.all.waited).toEqual({ member: 120 });
    expect(s.days[0].waited).toEqual({ member: 120 });
  });

  it("a card tested in several rounds counts as one tested card", () => {
    const red = { kind: "round", outcome: "split", cards: [{ code: "T1", branch: "t1" }, { code: "T2", branch: "t2" }], runs: [{ step: "whole suite", secs: 1, verdict: "red" }], culprits: [] };
    const s = S.summary([{ ...red, at: day(6, 9) }, { ...red, at: day(6, 10) }, { ...red, at: day(6, 11), outcome: "sent back", cards: [{ code: "T1", branch: "t1" }], culprits: ["T1"] }], { days: 1, now });
    expect(s.limits.find((l: { what: string }) => /guessed/.test(l.what)).measured).toBe("1 in 2 tested");
  });

  it("a flake whose batch then wasn't landed (its fast-forward refused) is still a flake", () => {
    const s = S.summary([{ at: day(6, 9), kind: "round", outcome: "tested green but not landed", cards: [{ code: "T1", branch: "t1" }], runs: [{ step: "whole suite", secs: 1, verdict: "red" }, { step: "rerun", secs: 1, verdict: "green" }], culprits: [], flake: ["test/f.test.ts"], why: "guard: the main checkout has x" }], { days: 1, now });
    expect(s.all.red).toEqual({ break: 0, flake: 1, unrun: 0 });
  });
});

describe("E/F: a card past the cap, and the not-landed ring's words (T591 minors)", () => {
  it("a card past the cap behind a refused checkout waits on that refusal, rung: no 'waited on the PC' ring later", async () => {
    const a = card(`a${n}`, "T1", "b1.txt"), b = card(`b${n}`, "T2", "b2.txt");
    queue([a, b]);
    fs.writeFileSync(state + "/landing.json", JSON.stringify({ state: "idle", cap: 1 }));
    const refuse = () => ({ ok: false, why: "guard: the main checkout has uncommitted changes to tracked files: x.txt", again: false });
    // each check-in retries it: the same refusal, the same waits, no new lines
    for (let i = 0; i < 3; i++) await S.round(quiet, { checkOf: ok, run: green, ff: refuse });
    const t2 = () => held().find((h: { branch: string }) => h.branch === b.branch);
    expect(t2().waiting).toMatchObject({ on: "checkout", rung: true });
    // on the round while the batch runs (T595 review: at once), then on the refusal; no new lines after
    expect(waits(b.branch).map(w => w.on)).toEqual(["pc", "checkout"]);
    expect(S.ringStuck(Date.now() + 5 * 3600_000)).toEqual([]);
    expect(bell()).not.toContain("has waited in the landing queue");
  });

  it("a card past the cap behind a run waits on the PC, whatever it waited on when last checked (its checks, say)", async () => {
    const a = card(`a${n}`, "T1", "b1.txt"), b = card(`b${n}`, "T2", "b2.txt");
    queue([a, { ...b, waiting: { on: "checks", since: ago(30) } }]);
    fs.writeFileSync(state + "/landing.json", JSON.stringify({ state: "idle", cap: 1 }));
    await S.round(quiet, { checkOf: ok, run: green, ff: lands });
    expect(held().find((h: { branch: string }) => h.branch === b.branch).waiting).toEqual({ on: "pc", since: expect.any(String) });
  });

  it("a card past the cap waits on the round at once: no stale 'checks still running' ring while the batch runs", async () => {
    const a = card(`a${n}`, "T1", "b1.txt"), b = card(`b${n}`, "T2", "b2.txt");
    queue([a, { ...b, waiting: { on: "checks", since: ago(70) } }]);
    fs.writeFileSync(state + "/landing.json", JSON.stringify({ state: "idle", cap: 1 }));
    let during: unknown[] = [];
    const run = () => { during = S.ringStuck(); return green(); }; // the check-in's ringStuck, mid-run
    await S.round(quiet, { checkOf: ok, run, ff: lands });
    expect(during).toEqual([]);
    expect(bell()).not.toContain("checks are still running");
    expect(bell()).not.toContain("has waited in the landing queue");
  });

  it("the checkout on another branch: \"didn't land: the main checkout …\", its \"land:\" not said twice", async () => {
    const a = card(`a${n}`, "T1", "b1.txt");
    queue([a]);
    await S.round(quiet, { checkOf: ok, run: green, ff: () => ({ ok: false, why: "land: the main checkout is on dev, not main: nothing landed", again: false }) });
    const text = JSON.parse(bell().trim()).text;
    expect(text).toContain(`tested green but didn't land: the main checkout (${repo}) is on dev, not main: nothing landed. Check out main there`);
    expect(text).not.toContain("land: land:");
    expect(text).not.toContain("didn't land: land:");
  });

  it("a checkout whose path holds `$&` is named as it is", () => {
    const p = dir + "/we$&ird$'";
    fs.mkdirSync(p + "/.ringmaster", { recursive: true });
    fs.writeFileSync(p + "/.ringmaster/config.json", JSON.stringify({ name: "weird", dataDir: ".ringmaster" }));
    const st = dir + "/weird-state";
    const code = `const S = await import(${JSON.stringify(path.resolve("core/suite.mjs"))}); S.notLanded([{ branch: "b", id: null, args: [], codes: ["T1"] }], "fp", "guard: the main checkout has uncommitted changes to tracked files: x", () => {});`;
    const r = spawnSync(process.execPath, ["--input-type=module", "-e", code], { env: { ...process.env, RINGMASTER_PROJECT: p, RINGMASTER_STATE: st }, encoding: "utf8" });
    expect(r.status, r.stderr).toBe(0);
    const text = JSON.parse(fs.readFileSync(st + "/bell.jsonl", "utf8").trim()).text;
    expect(text).toContain(`the main checkout (${p}) has uncommitted changes`);
  });
});

describe("D: the check-in's landing steps, end to end (T547)", () => {
  // `checkin.mjs` as the timer runs it, on this scratch project: reviveLanding, then kickLanding (a real runner starts
  // and runs a round), then ringStuck
  const env = () => {
    const e: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && !k.startsWith("HEAVY_")) e[k] = v;
    return { ...e, RINGMASTER_PROJECT: repo, RINGMASTER_STATE: state, RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_HARNESS: dir + "/h", RINGMASTER_GH: "false",
      RINGMASTER_TMP: dir + "/tmp", RINGMASTER_TMP_USAGE: "0,100", RINGMASTER_CLAUDE_SESSIONS: dir + "/sessions", RINGMASTER_CLAUDE_PROJECTS: dir + "/cp", SESSIONS_PROBE: dir + "/probe.json", SESSIONS_SYSTEMCTL: "false" };
  };
  const data = (f: string, v: unknown) => fs.writeFileSync(repo + "/.ringmaster/" + f, JSON.stringify(v));

  it("a runner that died mid-round: logged once and its cards' round started again; a card stuck past the limit rung once; the old main suite ended", { timeout: 60_000 }, async () => {
    data("decisions.json", { decide: [], look: [], run: [] });
    data("decisions-answers.json", {});
    data("team-status.json", { updated: new Date().toISOString(), people: [{ who: "PM" }], done: [] });
    const a = card(`a${n}`, "T1", "b1.txt", ago(120));
    // sent back 90 min ago, its branch not moved: it waits on its member, past the hour
    queue([{ ...a, on: "landing", back: { at: ago(90), why: "a conflict", head: git("rev-parse", a.branch) }, waiting: { on: "member", since: ago(90) } }]);
    fs.writeFileSync(state + "/landing.json", JSON.stringify({ state: "running", cards: ["T1"], at: ago(20), step: "whole suite", cap: 8 }));
    fs.writeFileSync(state + "/landing.lock", JSON.stringify({ pid: 999999 }));
    fs.writeFileSync(state + "/main-suite.json", JSON.stringify({ id: "zz9noproc", state: "running", at: ago(600) }));
    const r = spawnSync("node", [path.resolve("core/checkin.mjs"), "--ring"], { cwd: repo, env: env(), encoding: "utf8" });
    expect(r.status, r.stderr).toBe(0);
    expect(r.stderr).not.toMatch(/the landing queue's .*(wasn't|weren't)/);
    // the runner the check-in started runs its round (nothing ready: the card waits on its member) and ends
    for (let i = 0; i < 200 && fs.existsSync(state + "/landing.lock"); i++) await new Promise(res => setTimeout(res, 100));
    expect(fs.existsSync(state + "/landing.lock")).toBe(false);
    expect(rounds().map(l => l.outcome)).toEqual(["runner died", "nothing ready"]);
    expect(rounds()[0]).toMatchObject({ cards: [expect.objectContaining({ code: "T1" })], why: expect.stringContaining("died mid-round (whole suite on T1") });
    expect(read(state + "/landing.json").state).toBe("idle");
    expect(fs.readFileSync(repo + "/.ringmaster/metrics/events.jsonl", "utf8")).toContain("the landing runner died mid-round");
    expect(bell().split("has waited in the landing queue on its member for 90 min").length - 1).toBe(1);
    expect(held()[0].waiting).toMatchObject({ on: "member", rung: true });
    expect(read(state + "/main-suite.json").state).toBe("unrun");
    // the next check-in: nothing new (no second death, no second ring)
    spawnSync("node", [path.resolve("core/checkin.mjs"), "--ring"], { cwd: repo, env: env(), encoding: "utf8" });
    for (let i = 0; i < 200 && fs.existsSync(state + "/landing.lock"); i++) await new Promise(res => setTimeout(res, 100));
    expect(rounds().map(l => l.outcome)).toEqual(["runner died", "nothing ready"]);
    expect(bell().split("has waited in the landing queue").length - 1).toBe(1);
  });
});
