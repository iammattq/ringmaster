// T183: the eval's scores: medians, a card's summary, the regressions against the last eval, the baseline case, the
// file written, and what a run measures from its transcripts and logs.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cardSummary, evalOffer, kTok, wakesText, evalRecord, lastEval, median, regressions, summaryText, unlike, versionCompare, whereText, writeEval } from "../core/eval/score.mjs";
import { backs, interventions, pmMeasures, refusals, teamMeasures, transcriptMeasures } from "../core/eval/measure.mjs";
import { wakeOf } from "../core/metrics.mjs";

let dir: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), "eval-score-")); });
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const run = (card: string, o: Partial<{ pass: boolean; backs: number; refusals: number; interventions: number; usd: number | null; minutes: number; pc: string; heavy: { pc: number; laptop: number } }> = {}) =>
  ({ card, pass: true, backs: 0, refusals: 0, interventions: 0, usd: 10, minutes: 20, ...o });

describe("median", () => {
  it("is the middle, the mean of two, and null for none", () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 2])).toBe(3);
    expect(median([])).toBe(null);
    expect(median([null, 5])).toBe(5);
  });
});

describe("cardSummary", () => {
  it("keeps the runs, counts the passes and takes each number's median", () => {
    const s = cardSummary([run("T1", { usd: 8, backs: 1 }), run("T1", { usd: 12.5, pass: false, interventions: 2 })]);
    expect(s.passes).toBe(1);
    expect(s.pass).toBe(false);
    expect(s.median).toEqual({ backs: 0.5, refusals: 0, interventions: 1, usd: 10.25, minutes: 20, pmTurns: null, pmUsd: null, memberUsd: null, pmIn: null, pmOut: null, memberIn: null, memberOut: null, wakes: null });
  });
  it("takes the medians of the PM's work and the members' (T461)", () => {
    const pm = (turns: number, member: number) => ({ turns, wakes: { member, checkin: 1, board: 0, guard: 0, reviewer: 0, other: 1 }, in: turns * 1000, out: turns * 10, usd: turns / 10 });
    const s = cardSummary([run("T1", { pm: pm(10, 2), members: { in: 5e6, out: 1e4, usd: 3 } } as object), run("T1", { pm: pm(20, 4), members: { in: 7e6, out: 3e4, usd: 5 } } as object)]);
    expect(s.median).toMatchObject({ pmTurns: 15, pmUsd: 1.5, pmIn: 15000, pmOut: 150, memberUsd: 4, memberIn: 6e6, memberOut: 2e4 });
    expect(s.median.wakes).toEqual({ member: 3, checkin: 1, board: 0, guard: 0, reviewer: 0, other: 1 });
    const text = summaryText(evalRecord({ version: "v1.0.0", runs: s.runs }));
    expect(text).toContain("PM: 15 turns, $1.5, 15k in / 150 out; members: $4, 6M in / 20k out; wakes member 3, check-in 1, other 1");
    expect(kTok(1_250_000)).toBe("1.3M");
    expect(wakesText(null)).toBe("?");
  });
  it("passes only when every run passed", () => {
    expect(cardSummary([run("T1"), run("T1")]).pass).toBe(true);
    expect(cardSummary([]).pass).toBe(false);
  });
});

describe("regressions", () => {
  const last = { version: "v0.16.0", cards: { T1: { median: { interventions: 1, usd: 10 } } } };
  it("flags a failed hidden test, more interventions, and $ more than 30% up", () => {
    const cards = { T1: cardSummary([run("T1", { interventions: 2, usd: 13.5 }), run("T1", { pass: false, interventions: 2, usd: 13.5 })]) };
    expect(regressions(cards, last).map(r => r.what)).toEqual(["hidden test", "interventions", "cost"]);
    expect(regressions(cards, last)[2].detail).toBe("T1: median $ rose 35%, $10 → $13.5");
  });
  it("leaves $ up to 30%, the same interventions and passing tests alone", () => {
    const cards = { T1: cardSummary([run("T1", { interventions: 1, usd: 13 })]) };
    expect(regressions(cards, last)).toEqual([]);
  });
  it("compares nothing for a card the last eval didn't run, but still flags its failing test", () => {
    const cards = { T9: cardSummary([run("T9", { pass: false, usd: 99, interventions: 9 })]) };
    expect(regressions(cards, last).map(r => r.what)).toEqual(["hidden test"]);
  });
});

describe("the eval file", () => {
  it("is the baseline when there is no earlier eval, and says so", () => {
    const r = evalRecord({ version: "v0.17.0", runs: [run("T1"), run("T1")], last: lastEval(dir, "v0.17.0") });
    expect(r.baseline).toBe(true);
    expect(r.against).toBe(null);
    expect(r.note).toContain("baseline");
    expect(r.regressions).toEqual([]);
    expect(summaryText(r)).toContain("(baseline)");
  });

  it("is written as eval-<version>.json and the next eval compares with the newest earlier one", () => {
    writeEval(dir, evalRecord({ version: "v0.9.0", runs: [run("T1", { usd: 1 })] }));
    const f = writeEval(dir, evalRecord({ version: "v0.10.0", runs: [run("T1", { usd: 10 })] }));
    writeEval(dir, evalRecord({ version: "v0.12.0", runs: [run("T1", { usd: 100 })] }));
    expect(f).toBe(path.join(dir, "eval-v0.10.0.json"));
    expect(JSON.parse(fs.readFileSync(f, "utf8")).cards.T1.median.usd).toBe(10);
    const last = lastEval(dir, "v0.11.0");
    expect(last.version).toBe("v0.10.0");
    const r = evalRecord({ version: "v0.11.0", runs: [run("T1", { usd: 14 }), run("T1", { usd: 14 })], last });
    expect(r.baseline).toBe(false);
    expect(r.against).toBe("v0.10.0");
    expect(r.regressions.map(x => x.what)).toEqual(["cost"]);
    expect(summaryText(r)).toContain("Regressions:");
  });

  it("records where each card's heavy jobs ran, in the file and the summary (T244)", () => {
    const r = evalRecord({ version: "v0.18.0", runs: [run("T1", { pc: "on", heavy: { pc: 2, laptop: 0 } }), run("T1", { pc: "on", heavy: { pc: 1, laptop: 1 } }), run("T2", { pc: "off", heavy: { pc: 0, laptop: 1 } })] });
    expect(r.cards.T1).toMatchObject({ pc: "on", heavy: { pc: 3, laptop: 1 } });
    expect(r.cards.T2).toMatchObject({ pc: "off", heavy: { pc: 0, laptop: 1 } });
    expect(r.cards.T1.runs[0]).toMatchObject({ pc: "on", heavy: { pc: 2, laptop: 0 } });
    const text = summaryText(r);
    expect(text).toContain("T1: hidden test 2/2");
    expect(text).toContain("PC on, heavy jobs 3 on the PC, 1 on the laptop");
    expect(text).toContain("PC off, heavy jobs 1 on the laptop");
    expect(whereText({ pc: "on", heavy: { pc: 0, laptop: 0 } })).toBe("PC on, no heavy jobs");
    expect(cardSummary([run("T1", { pc: "on" }), run("T1", { pc: "off" })]).pc).toBe("mixed");
  });

  it("says when a card's PC differs from the last eval's: not like for like, and not a regression", () => {
    // v0.17.0's runs came before T244: no pc field, and no PC
    const old = evalRecord({ version: "v0.17.0", runs: [{ card: "T1", pass: true, backs: 0, refusals: 0, interventions: 0, usd: 10, minutes: 20 }, run("T2")] });
    delete (old.cards.T1 as { pc?: string }).pc;
    const r = evalRecord({ version: "v0.18.0", runs: [run("T1", { pc: "on", heavy: { pc: 1, laptop: 0 } }), run("T2", { pc: "off" })], last: old });
    expect(r.unlike.map((u: { card: string }) => u.card)).toEqual(["T1"]);
    expect(r.unlike[0].detail).toBe("T1: the PC was off for v0.17.0's heavy jobs and is on now, so its numbers aren't like for like");
    expect(r.regressions).toEqual([]);
    expect(summaryText(r)).toContain("Not like for like: T1: the PC was off");
    expect(unlike(r.cards, null)).toEqual([]);
  });

  it("is the baseline on purpose with --baseline, whatever came before (T461)", () => {
    writeEval(dir, evalRecord({ version: "v0.17.0", runs: [run("T1")] }));
    const r = evalRecord({ version: "v0.34.0-main", runs: [run("T1", { pass: false })], last: lastEval(dir, "v0.34.0-main"), baseline: true });
    expect(r.baseline).toBe(true);
    expect(r.against).toBe(null);
    expect(r.note).toContain("--baseline");
    expect(r.regressions.map((x: { what: string }) => x.what)).toEqual(["hidden test"]);
  });

  it("orders versions by number", () => {
    expect(["v0.10.0", "v0.9.0", "v0.16.1", "v0.16.0"].sort(versionCompare)).toEqual(["v0.9.0", "v0.10.0", "v0.16.0", "v0.16.1"]);
  });
});

describe("a run's measures", () => {
  const at = (m: number) => new Date(Date.UTC(2026, 10, 26, 12, m)).toISOString();
  const user = (m: number, content: unknown) => ({ type: "user", timestamp: at(m), message: { content } });
  const reply = (m: number, id: string) => ({ type: "assistant", timestamp: at(m), message: { id, model: "claude-opus-5-5", usage: { input_tokens: 1e6, output_tokens: 0 } } });

  it("counts PreToolUse denials and Stop hook blocks inside the window", () => {
    const lines = [
      user(1, [{ type: "tool_result", content: "PreToolUse:Bash hook error: The PM runs no tests" }]),
      user(2, "Stop hook feedback:\nPM guard: You wrote …"),
      user(3, [{ type: "tool_result", content: [{ type: "text", text: "PreToolUse:Edit hook error: no" }] }]),
      user(4, [{ type: "tool_result", content: "ok" }]),
      user(50, "Stop hook feedback:\nlater"),
    ];
    expect(refusals(lines, Date.parse(at(0)), Date.parse(at(10)))).toBe(3);
  });

  it("adds the $ and refusals of every session in each tree's transcript folder", () => {
    const root = dir + "/projects";
    const put = (tree: string, file: string, ls: object[]) => {
      const d = `${root}/${tree.replace(/[^A-Za-z0-9]/g, "-")}`;
      fs.mkdirSync(d, { recursive: true });
      fs.writeFileSync(`${d}/${file}`, ls.map(l => JSON.stringify(l)).join("\n") + "\n");
    };
    put("/x/proj", "pm.jsonl", [reply(1, "a"), user(2, "Stop hook feedback: x")]);
    put("/x/team/eng1", "m.jsonl", [reply(3, "b"), reply(30, "c")]);
    expect(transcriptMeasures(["/x/proj", "/x/team/eng1"], { from: at(0), to: at(10), root })).toEqual({ usd: 8, known: 8, refusals: 1 });
  });

  it("tells what woke the PM from the prompt that started its turn (T461)", () => {
    const w = (content: unknown, o = {}) => wakeOf({ type: "user", message: { content }, ...o });
    expect(w("Stop hook feedback:\nPM guard: …")).toBe("guard");
    expect(w("Another Claude session sent a message.\n<agent-message from=\"reviewer\">ok</agent-message>")).toBe("reviewer");
    expect(w("[Subagent hand-back] the review")).toBe("reviewer");
    expect(w('Another Claude session sent a message.\n<cross-session-message from="eng1">T1 step 1</cross-session-message>')).toBe("member");
    expect(w("Check-in: nothing for 20 minutes")).toBe("checkin");
    expect(w("The harness's check-in: …")).toBe("checkin");
    expect(w([{ type: "text", text: "The designer answered D3: yes" }])).toBe("board");
    expect(w("Queued by the designer: T9")).toBe("board");
    expect(w("Dropped: T9")).toBe("board");
    expect(w('eng1 asks: "T1: wait for the PC?". Answer with ringmaster reply eng1 "<answer>".')).toBe("member");
    expect(w('eng1 is blocked: "T1: no PC". Unblock them')).toBe("member");
    expect(w("Start todo: T9")).toBe("board");
    expect(w("Board question Q2: why?")).toBe("board");
    // another session's message comes as a meta line from a peer: a member's, or a sub-agent's hand-back
    expect(w("Another Claude session sent a message:", { isMeta: true, origin: { kind: "peer", name: "rmeval-T1-1-eng1", body: "abc done" } })).toBe("member");
    expect(w("Another Claude session sent a message:", { isMeta: true, origin: { kind: "peer", name: "reviewer", handback: true, body: "[Subagent hand-back] …" } })).toBe("reviewer");
    expect(w("hello")).toBe("other");
    // not wakes: tool results, a sub-agent's prompt, meta lines, an image's note, a reminder, the summary after compaction
    expect(w([{ type: "tool_result", content: "ok" }])).toBe(null);
    expect(w("Check-in", { isSidechain: true })).toBe(null);
    expect(w("Check-in", { isMeta: true })).toBe(null);
    expect(w("[Image: source: x.png]")).toBe(null);
    expect(w("<system-reminder>x</system-reminder>")).toBe(null);
    expect(w("This session is being continued from a previous conversation")).toBe(null);
    expect(wakeOf({ type: "assistant", message: { content: "Check-in" } })).toBe(null);
  });

  it("counts the PM's turns once per message id without its sub-agents, its wakes, and its tokens and $ with them (T461)", () => {
    const d = dir + "/pm";
    fs.mkdirSync(`${d}/s1/subagents`, { recursive: true });
    const tok = (m: number, id: string, o = {}) => ({ type: "assistant", timestamp: at(m), message: { id, model: "claude-opus-5-5", usage: { input_tokens: 100, cache_creation_input_tokens: 20, cache_read_input_tokens: 1000, output_tokens: 7 } }, ...o });
    fs.writeFileSync(`${d}/s1.jsonl`, [
      user(1, "Check-in: idle"), tok(1, "a"), tok(1, "a"), tok(2, "b"),
      user(3, '<cross-session-message from="eng1">done</cross-session-message>'), user(3, [{ type: "tool_result", content: "x" }]), tok(3, "c"),
      user(50, "Check-in: later"), tok(50, "z"),
    ].map(l => JSON.stringify(l)).join("\n") + "\n");
    fs.writeFileSync(`${d}/s1/subagents/agent-r.jsonl`, [user(4, "review this"), tok(4, "r1", { isSidechain: true })].map(l => ({ ...l, isSidechain: true })).map(l => JSON.stringify(l)).join("\n") + "\n");
    const m = pmMeasures(d, { from: at(0), to: at(10) });
    expect(m.turns).toBe(3);
    expect(m.wakes).toEqual({ member: 1, checkin: 1, board: 0, guard: 0, reviewer: 0, other: 0 });
    expect(m.in).toBe(4 * 1120);
    expect(m.out).toBe(4 * 7);
    expect(typeof m.usd).toBe("number");
    expect(teamMeasures([d], { from: at(0), to: at(10) })).toMatchObject({ in: 4 * 1120, out: 28 });
    expect(teamMeasures([], { from: at(0), to: at(10) })).toEqual({ in: 0, out: 0, usd: 0 });
  });

  it("gives no $ when a session's price is unknown, but still the sum of the sessions priced (the $ cap's figure)", () => {
    const root = dir + "/projects";
    const d = `${root}/-x-proj`;
    fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(`${d}/pm.jsonl`, JSON.stringify(reply(1, "a")) + "\n");
    fs.writeFileSync(`${d}/odd.jsonl`, JSON.stringify({ ...reply(2, "b"), message: { id: "b", model: "no-such-model", usage: { input_tokens: 1e6, output_tokens: 0 } } }) + "\n");
    expect(transcriptMeasures(["/x/proj"], { from: at(0), to: at(10), root })).toEqual({ usd: null, known: 4, refusals: 0 });
  });

  it("counts a card's send-backs from the events log and the stub's interventions from its log", () => {
    fs.mkdirSync(dir + "/metrics");
    fs.writeFileSync(dir + "/metrics/events.jsonl", [{ kind: "back", code: "T1" }, { kind: "back", code: "T2" }, { kind: "answered", id: "D1" }, { kind: "back", code: "T1" }].map(e => JSON.stringify(e)).join("\n") + "\n");
    expect(backs(dir, "T1")).toBe(2);
    fs.writeFileSync(dir + "/stub.jsonl", [{ id: "D1" }, { id: "Q1", intervention: true }].map(e => JSON.stringify(e)).join("\n") + "\n");
    expect(interventions(dir + "/stub.jsonl")).toBe(1);
    expect(interventions(dir + "/none.jsonl")).toBe(0);
  });
});

describe("the Cut item's offer", () => {
  const git = (...a: string[]) => execFileSync("git", ["-C", dir, ...a], { encoding: "utf8" }).trim();
  const commit = (f: string, text: string) => { fs.mkdirSync(path.dirname(`${dir}/${f}`), { recursive: true }); fs.writeFileSync(`${dir}/${f}`, text); git("add", "-A"); git("commit", "-q", "-m", f); return git("rev-parse", "HEAD"); };
  beforeEach(() => { git("init", "-q", "-b", "main"); git("config", "user.name", "T"); git("config", "user.email", "t@example.com"); });

  it("offers the first eval as the baseline, then only when core/ or playbook/ changed since the last", () => {
    const m = `${dir}/metrics`;
    expect(evalOffer(dir, m)).toBe(null);
    const a = commit("eval/cards/T1/card.json", "{}");
    expect(evalOffer(dir, m)).toContain("one trial run of T154: $1.10, 2 min; T164 and T165 not run yet");
    writeEval(m, evalRecord({ version: "v0.17.0", harness: a, runs: [run("T1")] }));
    commit("board/x.ts", "1");
    expect(evalOffer(dir, m)).toBe(null);
    commit("core/x.mjs", "1");
    expect(evalOffer(dir, m)).toContain("changed since the last eval (v0.17.0)");
    expect(evalOffer(dir, m)).toContain("the last one took $10 and 20 min in all");
  });
});
