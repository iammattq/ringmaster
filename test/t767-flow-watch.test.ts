// T767: the check-in rings once for a PC job, a card or a worktree well past its own history, and again at double.
import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { flowWatch, jobClass } from "../core/flow-watch.mjs";
import { rings } from "../core/checkin.mjs";
import { CORE, data, dir, env, read, repo, state, write } from "./helpers/harness";
import { memberTree } from "./helpers/member-tree";

const now = Date.now();
const ago = (min: number, from = now) => new Date(from - min * 60_000).toISOString();
const times = <T,>(n: number, f: (i: number) => T) => Array.from({ length: n }, (_, i) => f(i));

const run = (over = {}) => ({ at: ago(600), machine: "pc", kind: "suite", label: "t1-tests", secs: 300, code: 0, branch: "feature/t1-x", ...over });
const suites = times(10, i => run({ label: `t${i}-tests` }));
const job = (min: number, over = {}) => ({ pid: 7, own: true, label: "t9-tests", kind: "suite", branch: "feature/t9-x", state: "running", since: ago(min), startedAt: ago(min), ...over });

describe("a PC job past twice its class's p90", () => {
  const at = (min: number, over = {}, seen = {}, runs: object[] = suites) => flowWatch({ now, jobs: [job(min, over)], runs }, seen);

  it("rings once, stays quiet, and rings again at double its first ringing age", () => {
    const first = at(11);
    expect(first.lines).toEqual(["alarm: PC job t9-tests (T9) running 11 min: 9 in 10 of 10 past runs like it (suite) ended within 5 min"]);
    expect(rings(first.lines)).toBe(true);
    const next = at(21, {}, first.seen);
    expect(next.lines).toEqual([]);
    const twice = at(22, {}, next.seen);
    expect(twice.lines).toHaveLength(1);
    expect(at(43, {}, twice.seen).lines).toEqual([]);
    expect(at(44, {}, twice.seen).lines).toHaveLength(1);
  });

  it("stays quiet at the limit, with under 5 past runs, while waiting, and for another project's job", () => {
    expect(at(10).lines).toEqual([]);
    expect(at(99, {}, {}, suites.slice(0, 4)).lines).toEqual([]);
    expect(at(99, { state: "waiting" }).lines).toEqual([]);
    expect(at(99, { own: false }).lines).toEqual([]);
  });

  it("leaves its wait for a slot out, in its own age and in the past runs' (T1103)", () => {
    // waited 90 minutes, running 10; then one whose command hasn't started
    expect(at(10, { since: ago(100) }).lines).toEqual([]);
    expect(at(11, { since: ago(100) }).lines[0]).toContain("running 11 min");
    expect(at(99, { startedAt: undefined }).lines).toEqual([]);
    // past runs that waited: what they ran counts, and an old line without it counts whole
    const waited = suites.map(r => ({ ...r, secs: 6000, runSecs: 300 }));
    expect(at(11, {}, {}, waited).lines[0]).toContain("ended within 5 min");
    expect(at(11, {}, {}, waited.map(({ runSecs: _, ...r }) => r)).lines).toEqual([]);
  });

  it("counts only PC runs of its own kind that ended by themselves", () => {
    const others = [...times(9, () => run({ machine: "laptop" })), ...times(9, () => run({ kind: "capture" })),
      ...[76, 124, 255].flatMap(code => times(3, () => run({ code })))];
    expect(at(99, {}, {}, others).lines).toEqual([]);
    expect(at(99, {}, {}, [...others, ...suites.slice(0, 5)]).lines).toHaveLength(1);
  });

  it("classes a card's label by kind, any other label by itself with its card codes taken out", () => {
    const c = (label: string, kind: string | null = "suite") => jobClass({ label, kind });
    expect(c("t774-c")).toBe(c("T12 shots"));
    expect(c("t774-c")).not.toBe(c("t774-c", "capture"));
    expect(c("landing T822")).toBe(c("landing T1, T2a"));
    expect(c("pr suite feature/t846-flow")).toBe(c("pr suite t12-x"));
    expect(c("landing main")).not.toBe(c("landing T822"));
    expect(c("board page build", "build")).not.toBe(c("t1-build", "build"));
    // a slow class doesn't lend its history to another label
    expect(at(99, { label: "landing main" }).lines).toEqual([]);
  });

  it("keeps what it rang through a blind tick and a wait, and forgets a job that is gone", () => {
    const first = at(11);
    const blind = flowWatch({ now, jobs: null, runs: suites }, first.seen);
    expect(blind).toEqual({ lines: [], seen: first.seen });
    const wait = at(1, { state: "waiting" }, first.seen);
    expect(at(12, {}, wait.seen).lines).toEqual([]);
    const gone = flowWatch({ now, jobs: [], runs: suites }, first.seen);
    expect(gone.seen).toEqual({});
    expect(at(12, {}, gone.seen).lines).toHaveLength(1);
  });
});

describe("a card past 1.5x its tier's p90 from launch to first PR", () => {
  const launched = (code: string, min: number, over = {}) => ({ kind: "launched", codes: [code], member: "eng1", tier: "H", resume: false, at: ago(min), ...over });
  const opened = (code: string, min: number) => ({ kind: "pr", action: "opened", codes: [code], at: ago(min) });
  const past = times(6, i => [launched(`T${i}`, 5000), opened(`T${i}`, 4960)]).flat();
  // T9 launches at `now`; the check-in looks `min` minutes later
  const at = (min: number, seen = {}, over = {}, events: object[] = past) =>
    flowWatch({ now: now + min * 60_000, events: [...events, launched("T9", 0, over)], cards: { T9: false } }, seen);

  it("rings once, stays quiet, and rings again at double", () => {
    const first = at(61);
    expect(first.lines).toEqual(["alarm: T9 (eng1) 61 min since its launch with no PR: 9 in 10 tier H cards open one within 40 min (6 cards)"]);
    const next = at(121, first.seen);
    expect(next.lines).toEqual([]);
    expect(at(122, next.seen).lines).toHaveLength(1);
  });

  it("stays quiet at the limit, for a tier with under 5 past cards or no tier, and once a PR is open", () => {
    expect(at(60).lines).toEqual([]);
    expect(at(999, {}, { tier: "S" }).lines).toEqual([]);
    expect(at(999, {}, { tier: null }).lines).toEqual([]);
    expect(at(999, {}, {}, past.slice(0, 8)).lines).toEqual([]);
    expect(at(999, {}, {}, [...past, opened("T9", -5)]).lines).toEqual([]);
  });

  it("counts from the latest fresh launch, not a resume", () => {
    expect(at(10, {}, { resume: true }, [...past, launched("T9", 90)]).lines[0]).toContain("100 min since its launch");
    expect(at(10, {}, {}, [...past, launched("T9", 90)]).lines).toEqual([]);
  });

  it("holds its ring for a quiet card (parked, or with the designer) and forgets one that is gone", () => {
    const events = [...past, launched("T9", 70)];
    expect(flowWatch({ now, events, cards: { T9: true } }).lines).toEqual([]);
    const first = flowWatch({ now, events, cards: { T9: false } });
    expect(first.lines).toHaveLength(1);
    expect(flowWatch({ now, events, cards: { T9: true } }, first.seen).seen).toEqual(first.seen);
    expect(flowWatch({ now, events: [], cards: { T9: false } }, first.seen).seen).toEqual(first.seen);
    expect(flowWatch({ now, events, cards: {} }, first.seen).seen).toEqual({});
  });
});

describe("a worktree with 20 or more uncommitted files and no PC run in 20 minutes", () => {
  const tree = (dirty: number, over = {}) => ({ who: "eng1", tree: "/t/eng1", branch: "feature/t9-x", head: "a1", dirty, ...over });
  const at = (dirty: number, seen = {}, over = {}, more = {}) => flowWatch({ now, trees: [tree(dirty, over)], ...more }, seen);

  it("rings once, stays quiet, and rings again at double the files", () => {
    const first = at(20);
    expect(first.lines).toEqual(["alarm: eng1 has 20 uncommitted files and no PC run in 20 min (feature/t9-x): ask it to test and commit"]);
    expect(at(39, first.seen).lines).toEqual([]);
    expect(at(40, first.seen).lines).toHaveLength(1);
  });

  it("stays quiet under 20 files, in a merge, when parked, and with a recent or live PC run of its branch", () => {
    expect(at(19).lines).toEqual([]);
    expect(at(50, {}, { merging: true }).lines).toEqual([]);
    expect(at(50, {}, { quiet: true }).lines).toEqual([]);
    const ran = (min: number, over = {}) => ({ runs: [run({ branch: "feature/t9-x", at: ago(min), ...over })] });
    expect(at(50, {}, {}, ran(19)).lines).toEqual([]);
    expect(at(50, {}, {}, ran(21)).lines).toHaveLength(1);
    expect(at(50, {}, {}, ran(5, { branch: "feature/t8-y" })).lines).toHaveLength(1);
    expect(at(50, {}, {}, ran(5, { machine: "laptop" })).lines).toHaveLength(1);
    expect(at(50, {}, {}, ran(5, { machine: "n1", on: "workshop" })).lines).toEqual([]); // a computer that was added (T988)
    expect(at(50, {}, {}, { jobs: [job(3)] }).lines).toEqual([]);
  });

  it("a count wavering round 20 is one issue; a committed pile, a new branch or a gone tree is forgotten", () => {
    const first = at(20);
    expect(at(21, at(19, first.seen).seen).lines).toEqual([]);
    expect(at(0, first.seen, { head: "b2" }).seen).toEqual({});
    expect(at(25, first.seen, { head: "b2" }).lines).toEqual([]);
    expect(at(25, first.seen, { branch: "feature/t10-z" }).lines).toHaveLength(1);
    expect(flowWatch({ now, trees: [] }, first.seen).seen).toEqual({});
  });

  it("a pile partly committed or discarded rings again when what's left doubles", () => {
    const first = at(50);
    const left = at(25, first.seen, { head: "b2" });
    expect(left.lines).toEqual([]);
    expect(at(49, left.seen, { head: "b2" }).lines).toEqual([]);
    expect(at(50, left.seen, { head: "b2" }).lines).toHaveLength(1);
    const thrown = at(0, first.seen);
    expect(thrown.seen).toEqual({});
    expect(at(40, thrown.seen).lines).toHaveLength(1);
  });

  it("holds its ring with no PC sample, keeps what rang while quiet, and matches a detached head's runs", () => {
    expect(at(50, {}, {}, { jobs: null }).lines).toEqual([]);
    const first = at(50);
    expect(at(50, at(50, first.seen, { quiet: true }).seen).lines).toEqual([]);
    expect(at(50, {}, { branch: "" }, { runs: [run({ branch: null, at: ago(5) })] }).lines).toEqual([]);
  });
});

it("rings through the check-in's timer once, keeps it over a stale sample, and forgets an ended job", () => {
  const ring = () => execFileSync("node", [CORE + "/checkin.mjs", "--ring"], { cwd: repo, env: env(), encoding: "utf8" });
  write(state + "/heavy-times.jsonl", suites.map(r => JSON.stringify(r)).join("\n") + "\n");
  write(data("team-status.json"), { updated: new Date().toISOString(), people: [{ who: "PM" }] });
  const sample = (over = {}) => write(state + "/queue-watch.json", { idleSince: {}, pcJobs: [job(15)], at: Date.now(), blind: false, ...over });
  ring();
  sample();
  expect(ring()).toContain("alarm: PC job t9-tests (T9) running 15 min");
  expect(ring()).toBe("");
  sample({ at: Date.now() - 16 * 60_000 });
  expect(ring()).toBe("");
  sample({ blind: true, pcJobs: [] });
  expect(ring()).toBe("");
  sample();
  expect(ring()).toBe("");
  sample({ pcJobs: [] });
  expect(ring()).toBe("");
  expect(read(state + "/checkin.json").alerts.flow).toBeUndefined();
});

it("rings through the check-in for a running card and a member's untested pile, not for a finished card", () => {
  const ring = () => execFileSync("node", [CORE + "/checkin.mjs", "--ring"], { cwd: repo, env: env(), encoding: "utf8" });
  write(data("team-status.json"), { updated: new Date().toISOString(), people: [{ who: "PM" }] });
  ring();
  write(state + "/queue-watch.json", { idleSince: {}, pcJobs: [], at: Date.now(), blind: false });
  const tree = memberTree(repo, dir + "/eng1", 0, "feature/t9-x");
  for (let i = 0; i < 20; i++) write(`${tree}/f${i}.txt`, "x");
  const launch = (code: string, min: number) => ({ kind: "launched", codes: [code], member: "eng1", tier: "H", resume: false, at: ago(min) });
  const events = [...times(5, i => [launch(`T${i}`, 5000), { kind: "pr", action: "opened", codes: [`T${i}`], at: ago(4990) }]).flat(), ...["T9", "T8", "T7", "T6", "T5"].map(c => launch(c, 30))];
  write(data("metrics/events.jsonl"), events.map(e => JSON.stringify(e)).join("\n") + "\n");
  write(data("taken.json"), [{ id: "T9", text: "nine", tier: "H" }, { id: "T8", text: "eight", tier: "H", closed: { at: ago(5) } }, { id: "T7", text: "seven" }, { id: "T6", text: "six" }, { id: "T5", text: "five" }]);
  write(data("decisions.json"), { decide: [{ id: "D-T6", q: "Which way for T6?" }], look: [], run: [] });
  write(data("team-status.json"), { updated: new Date().toISOString(), people: [{ who: "PM", now: "T7: seven" }, { who: "eng1", tree, now: "T9: nine" },
    { who: "eng2", now: "T6: six" }, { who: "eng3", now: "T5: five", park: "waits for the PC", parkSince: ago(1) }, { who: "eng4", now: "T8: eight" }] });
  const out = ring();
  expect(out).toContain("alarm: T9 (eng1) 30 min since its launch with no PR");
  expect(out).toContain("alarm: eng1 has 20 uncommitted files");
  // closed (T8), nobody on it (T7), with the designer (T6), its member parked (T5)
  expect(out).not.toMatch(/T[5-8] \(eng1\)/);
  expect(ring()).toBe("");
  // the member's card cleared and set again: the same pile, so no second ring
  const people = read(data("team-status.json")).people;
  const set = (now: string) => write(data("team-status.json"), { updated: new Date().toISOString(), people: people.map((p: { who: string }) => p.who === "eng1" ? { ...p, now } : p) });
  set("");
  ring();
  set("T9: nine");
  expect(ring()).toBe("");
});
