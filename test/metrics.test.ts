// The release metrics (T181): core/metrics.mjs against fixtures.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
// @ts-expect-error plain .mjs
import { fastLane } from "../core/stats.mjs";
// @ts-expect-error plain .mjs
import { bankPmCost, inWindow, pmCostIn, pmLines, unbankedSince, windows } from "../core/metrics.mjs";

let dir = "";
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), "metrics-")); });
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

const releases = [
  { version: "v0.2.0", status: "tagged", at: "2026-11-23T12:00:00.000Z", items: ["T3"] },
  { version: "v0.1.0", status: "tagged", at: "2026-11-23T10:00:00.000Z", items: ["T1", "T2"] },
  { version: "v0.3.0", status: "planned", items: ["T4"] },
];

describe("windows", () => {
  it("runs each tagged release from the previous tag to its own, oldest first; planned ones aren't windows", () => {
    expect(windows(releases)).toEqual([
      { version: "v0.1.0", from: null, to: "2026-11-23T10:00:00.000Z", items: ["T1", "T2"] },
      { version: "v0.2.0", from: "2026-11-23T10:00:00.000Z", to: "2026-11-23T12:00:00.000Z", items: ["T3"] },
    ]);
  });
  it("holds a time after its from and up to its to; the first holds anything before its to", () => {
    const [a, b] = windows(releases);
    expect(inWindow(a, "2020-01-01T00:00:00Z")).toBe(true);
    expect(inWindow(a, "2026-11-23T10:00:00.000Z")).toBe(true);
    expect(inWindow(b, "2026-11-23T10:00:00.000Z")).toBe(false);
    expect(inWindow(b, "2026-11-23T12:00:00.000Z")).toBe(true);
    expect(inWindow(b, "2026-11-23T12:00:01.000Z")).toBe(false);
    expect(inWindow(b, undefined)).toBe(false);
  });
});

const reply = (at: string, id: string, usage: Record<string, unknown>, model = "claude-opus-5-5") => ({ type: "assistant", timestamp: at, message: { id, model, usage } });
const u = (input: number, output: number, write = 0, read = 0) => ({ input_tokens: input, output_tokens: output, cache_creation_input_tokens: write, cache_read_input_tokens: read });
const write = (file: string, lines: object[]) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, lines.map(l => JSON.stringify(l)).join("\n") + "\n"); };

describe("the PM's cost", () => {
  beforeEach(() => {
    write(`${dir}/s1.jsonl`, [
      { type: "custom-title", customTitle: "pm" },
      { type: "user", timestamp: "2026-11-23T09:00:00.000Z", message: { content: "go" } },
      reply("2026-11-23T09:01:00.000Z", "m1", u(1_000_000, 0)),
      reply("2026-11-23T09:01:01.000Z", "m1", u(1_000_000, 0)), // the same reply's second line
      reply("2026-11-23T11:00:00.000Z", "m2", u(0, 100_000, 200_000, 9_000_000)),
    ]);
    // a sub-agent's reply, and a resumed session that repeats m2
    write(`${dir}/s1/subagents/agent-a.jsonl`, [{ ...reply("2026-11-23T11:30:00.000Z", "m3", u(10, 1_000_000), "claude-sonnet-5-5"), isSidechain: true }]);
    write(`${dir}/s2.jsonl`, [reply("2026-11-23T11:00:00.000Z", "m2", u(0, 100_000, 200_000, 9_000_000))]);
  });

  it("sums usd, output and fresh input (input + cache write, no cache reads) per window, each reply once, sub-agents in", async () => {
    const { lines } = await pmLines(dir);
    const [a, b] = windows(releases);
    const opts = { oldest: "2026-11-23T09:00:00.000Z", start: "2026-11-23T08:00:00.000Z" };
    // the project began before the oldest line left: the first window may have lost some
    // T461: "go" woke it (other); its own turns leave the sub-agent's reply out; `in` counts cache reads too
    const none = { member: 0, checkin: 0, board: 0, guard: 0, reviewer: 0, other: 0 };
    expect(pmCostIn(a, lines, opts)).toEqual({ usd: 4, out: 0, fresh: 1_000_000, in: 1_000_000, replies: 1, turns: 1, wakes: { ...none, other: 1 }, sessions: 1, partial: true, why: "the oldest PM transcript line left is 2026-11-23T09:00:00.000Z, after the window's start" });
    // m2: 100k out × $20 + 200k write × $5 + 9M read × $0.2 = 2 + 1 + 1.8; m3: 10 × $2 + 1M × $10
    const c = pmCostIn(b, lines, opts);
    expect(c).toEqual({ usd: 14.80002, out: 1_100_000, fresh: 200_010, in: 9_200_010, replies: 2, turns: 1, wakes: none, sessions: 2, partial: false });
    expect(pmCostIn(a, lines, { ...opts, start: "2026-11-23T09:00:00.000Z" }).partial).toBe(false);
  });

  it("banks each window once: a rerun changes nothing, a shrunk folder keeps the banked sums, more replies replace them", async () => {
    const wins = windows(releases), start = "2026-11-23T09:00:00.000Z";
    const now = new Date("2026-11-25T00:00:00Z");
    const first = bankPmCost(null, wins, (await pmLines(dir)).lines, { start, now });
    expect(first.changed).toEqual(["v0.1.0", "v0.2.0"]);
    expect(first.bank.windows["v0.2.0"]).toMatchObject({ from: wins[0].to, to: wins[1].to, usd: 14.80002, replies: 2, at: now.toISOString() });
    const again = bankPmCost(first.bank, wins, (await pmLines(dir)).lines, { start, now: new Date() });
    expect(again.changed).toEqual([]);
    expect(again.bank).toEqual(first.bank);
    // the transcripts go (deleted after 30 days): the bank keeps what it had
    fs.rmSync(`${dir}/s1.jsonl`); fs.rmSync(`${dir}/s1`, { recursive: true });
    const gone = bankPmCost(first.bank, wins, (await pmLines(dir)).lines, { start });
    expect(gone.changed).toEqual([]);
    expect(gone.bank.windows["v0.1.0"].usd).toBe(4);
    // with nothing banked, a window with no transcripts left is partial
    expect(bankPmCost(null, wins, [], { start }).bank.windows["v0.1.0"]).toMatchObject({ usd: 0, replies: 0, partial: true, why: "no PM transcripts left" });
  });

  it("works out again a window banked before turns were counted (T461) while its replies are all there, else leaves its turns null", async () => {
    const wins = windows(releases), start = "2026-11-23T09:00:00.000Z";
    const { lines } = await pmLines(dir);
    const older = { windows: { "v0.1.0": { from: null, to: wins[0].to, usd: 4, replies: 1 }, "v0.2.0": { from: wins[0].to, to: wins[1].to, usd: 99, replies: 5 } } };
    const b = bankPmCost(older, wins, lines, { start });
    expect(b.changed).toEqual(["v0.1.0", "v0.2.0"]);
    expect(b.bank.windows["v0.1.0"]).toMatchObject({ usd: 4, replies: 1, turns: 1, in: 1_000_000 });
    expect(b.bank.windows["v0.1.0"].wakes.other).toBe(1);
    // fewer replies than banked: the old sums stay, turns can't be known
    expect(b.bank.windows["v0.2.0"]).toEqual({ ...older.windows["v0.2.0"], turns: null, wakes: null, in: null });
    expect(bankPmCost(b.bank, wins, lines, { start }).changed).toEqual([]);
  });

  it("streams each file, keeping only replies' usage, one per reply; a line it can't parse or a file it can't read is skipped", async () => {
    // a long tool-output line (8 MB) and a broken one, beside the replies
    fs.appendFileSync(`${dir}/s1.jsonl`, JSON.stringify({ type: "user", timestamp: "2026-11-23T11:40:00.000Z", message: { content: [{ type: "tool_result", content: "x".repeat(8 << 20) }] } }) + "\n{not json\n");
    fs.mkdirSync(`${dir}/broken.jsonl`); // a folder named like a transcript
    const { lines, oldest } = await pmLines(dir);
    expect(lines).toHaveLength(5); // the "go" prompt (a wake), m1 once, m2 per session (s1, s2), m3
    expect(lines.find((l: { message: { id: string } }) => l.message.id === "m1")).toEqual({ type: "assistant", timestamp: "2026-11-23T09:01:01.000Z", session: "s1", message: { id: "m1", model: "claude-opus-5-5", usage: u(1_000_000, 0) } });
    expect(lines.find((l: { type: string }) => l.type === "wake")).toEqual({ type: "wake", timestamp: "2026-11-23T09:00:00.000Z", session: "s1", wake: "other", message: { id: "wake:2026-11-23T09:00:00.000Z" } });
    expect(lines.find((l: { message: { id: string } }) => l.message.id === "m3").sidechain).toBe(true);
    expect(oldest).toBe("2026-11-23T09:00:00.000Z");
  });

  it("skips a file last written before the earliest window not yet banked; its time stands in for the oldest line", async () => {
    const old = new Date("2026-11-23T08:30:00.000Z");
    fs.utimesSync(`${dir}/s2.jsonl`, old, old);
    const since = unbankedSince({ windows: { "v0.1.0": { turns: 1 } } }, windows(releases));
    expect(since).toBe(Date.parse("2026-11-23T10:00:00.000Z"));
    const kept = await pmLines(dir, { since: Date.parse("2026-11-23T09:00:00.000Z") });
    expect(kept.lines.map((l: { session: string }) => l.session).sort()).toEqual(["s1", "s1", "s1", "s1"]);
    expect(kept.oldest).toBe(old.toISOString());
    expect(unbankedSince(null, windows(releases))).toBe(-Infinity);
    expect(unbankedSince({ windows: { "v0.1.0": { turns: 1 }, "v0.2.0": { turns: 1 } } }, windows(releases))).toBe(Infinity);
    // a window banked before T461 (no turns) is read again
    expect(unbankedSince({ windows: { "v0.1.0": { turns: 1 }, "v0.2.0": {} } }, windows(releases))).toBe(Date.parse("2026-11-23T10:00:00.000Z"));
    // bankPmCost takes the oldest it's given when that's older than the lines'
    const b = bankPmCost(null, windows(releases), kept.lines, { start: "2026-11-23T08:00:00.000Z", oldest: kept.oldest });
    expect(b.bank.windows["v0.2.0"].partial).toBe(false);
  });

  it("leaves the cost unknown for a model with no price, naming it; the window isn't partial for that (T631: its turns count)", () => {
    const lines = [reply("2026-11-23T09:30:00.000Z", "x", u(1, 1), "claude-new-9")];
    const c = pmCostIn(windows(releases)[0], lines, { oldest: "2026-11-23T09:00:00.000Z", start: "2026-11-23T09:00:00.000Z" });
    expect(c).toMatchObject({ usd: null, partial: false, turns: 1, why: "a reply's model isn't priced (claude-new-9)" });
  });
});

// ---------------- the snapshot ----------------
// @ts-expect-error plain .mjs
import { activeMinutes, askAndFollowUps, askOf, cardsOf, covers, deltas, heldSpans, ledgerEntries, lookBranch, pastRepairs, placed, sendBacks, snapshot, spanMinutes } from "../core/metrics.mjs";

const H = (h: number, m = 0) => new Date(Date.UTC(2026, 10, 24, h, m)).toISOString();
/** Two windows: v0.1.0 up to 10:00 (the project began at 01:00), v0.2.0 from 10:00 to 20:00. */
const rel = [
  { version: "v0.1.0", status: "tagged", at: H(10), items: ["T1", "T2", "F9"] },
  { version: "v0.2.0", status: "tagged", at: H(20), items: ["T3", "T4", "V0", "T6"] },
];
const doneLines = [
  { text: "v0.2.0 released: 4 features and fixes" },
  { text: "Phone pills (T6, L-T6, eng1)" },
  { text: "V0.1.0 review fixes (T5, D-T5m, eng2)" },
  { text: "Fix: the board's dot shows again (T4, L-T4, eng1)" },
  { text: "Queue waits after T3 (T3, D-T3m, eng2)" },
  { text: "v0.1.0 released: 3 features and fixes" },
  { text: "A hand-made line with no code", id: "F9" },
  { text: "Breaking: new data folder (T2, D-T2m, eng1)" },
  { text: "Fix: the PM starts (T1, eng1)" },
];
const src = (over: Record<string, unknown> = {}) => ({
  releases: rel, lines: doneLines, start: H(1), bellStart: H(2),
  bell: [] as object[], ledger: [] as object[], inbox: [] as object[], events: [] as object[], stats: {} as Record<string, object>,
  merges: [] as object[], pmCost: null as object | null, ...over,
});

describe("merged cards", () => {
  it("finds each item's own line (code, card number, a line that names it), its code and kind; release lines aren't cards", () => {
    const [a, b] = windows(rel);
    expect(cardsOf(a, doneLines)).toEqual([
      { item: "T1", code: "T1", kind: "fix", line: "Fix: the PM starts (T1, eng1)" },
      { item: "T2", code: "T2", kind: "breaking", line: "Breaking: new data folder (T2, D-T2m, eng1)" },
      { item: "F9", code: null, kind: "feature", line: "A hand-made line with no code" },
    ]);
    // "Queue waits after T3" names T3 too, but T4's own line is its card; V0 names "V0.1.0 review fixes" whose card is T5
    expect(cardsOf(b, doneLines).map((c: { item: string; code: string }) => `${c.item}:${c.code}`)).toEqual(["T3:T3", "T4:T4", "V0:T5", "T6:T6"]);
  });

  it("counts merged, feature (breaking included) and fix", () => {
    const s = snapshot(windows(rel)[0], src());
    expect(s.cards).toMatchObject({ merged: 3, feature: 2, fix: 1 });
    expect(s).toMatchObject({ v: 3, version: "v0.1.0", from: null, to: H(10) });
  });

  it("leaves out a card closed without a merge (next close); before closes were kept, merged is partial", () => {
    const taken = [{ id: "T6", closed: { why: "folded into T4", at: H(19) } }, { id: "T3" }];
    const s = snapshot(windows(rel)[1], src({ taken }));
    expect(s.cards).toMatchObject({ merged: 3, feature: 2, fix: 1 });
    // a project that began before `next close` existed: its first window can't tell a PM-only close from a merge
    const early = snapshot(windows(rel)[0], src({ start: "2026-11-23T12:00:00.000Z" }));
    expect(early.cards).toMatchObject({ merged: null, feature: null, fix: null });
    expect(early.partial).toEqual(expect.arrayContaining(["cards.merged", "cards.feature", "cards.fix", "perCard.minutes"]));
  });
});

describe("first-pass rate", () => {
  const inbox = [
    { who: "eng1", kind: "done", at: H(11), text: "T4 done: the dot" },
    { who: "eng1", kind: "answer", at: H(12), back: true, text: "Review: two fixes" }, // T4, by eng1's last done
    { who: "eng2", kind: "answer", at: H(12, 5), back: true, text: "main moved: T9 merged; rebase" }, // a rebase notice
    { who: "eng2", kind: "answer", at: H(12, 6), back: true, text: "Designer on L-T6 (D-T6x): T6 needs a border" }, // T6, by its text
    { who: "eng2", kind: "answer", at: H(12, 7), text: "T3: yes" }, // not a send-back
  ];
  it("is the share of merged cards never sent back; inbox lines before the events log, then its back events", () => {
    const events = [{ kind: "answered", at: H(15), id: "D-x" }, { kind: "back", at: H(16), code: "T3" }, { kind: "back", at: H(21), code: "T5" }];
    const s = src({ inbox, events, releases: [...rel.slice(0, 1), { ...rel[1] }] });
    expect(sendBacks(s)).toEqual([{ at: H(12), code: "T4" }, { at: H(12, 6), code: "T6" }, { at: H(16), code: "T3", why: null }, { at: H(21), code: "T5", why: null }]);
    // T3, T4, T6 sent back by 20:00; T5 only after the window
    const w = { version: "v0.2.0", from: "2026-11-23T23:00:00.000Z", to: H(20), items: ["T3", "T4", "V0", "T6"] };
    expect(snapshot(w, s).cards.firstPass).toBe(0.25);
  });
  it("leaves rebase notices out (T467): a notice inbox line or a notice back event changes neither the send-backs nor the rate", () => {
    const w = { version: "v0.2.0", from: "2026-11-23T23:00:00.000Z", to: H(20), items: ["T3", "T4", "V0", "T6"] };
    const events = [{ kind: "answered", at: H(15), id: "D-x" }, { kind: "back", at: H(16), code: "T3" }];
    const base = snapshot(w, src({ inbox, events })).cards.firstPass;
    expect(base).toBe(0.25); // T5 (item V0) alone went through first time
    const noticeLine = { who: "eng3", kind: "answer", at: H(12, 8), back: true, notice: "rebase", text: "T5 needs a rebase: T2 merged" };
    const noticeEvent = { kind: "back", at: H(17), code: "T5", why: "conflict", notice: "rebase" };
    const s = src({ inbox: [...inbox, noticeLine], events: [...events, noticeEvent] });
    expect(sendBacks(s).filter(b => !b.notice).map(b => b.at)).toEqual(sendBacks(src({ inbox, events })).map(b => b.at));
    expect(snapshot(w, s).cards.firstPass).toBe(base);
  });
  it("is partial for a window that starts before send-backs were kept", () => {
    const w = { version: "v0.2.0", from: "2026-11-23T20:00:00.000Z", to: H(20), items: ["T3", "T4", "V0", "T6"] };
    const s = snapshot(w, src({ inbox }));
    expect(s.cards.firstPass).toBeNull();
    expect(s.partial).toContain("cards.firstPass");
  });
});

describe("card size", () => {
  it("is the median of the window's merges' sizes, a merge once however many cards it holds; partial when a card has no merge", () => {
    const merges = [
      { hash: "c", at: H(19), codes: ["T6"], size: 300, files: [] },
      { hash: "b", at: H(15), codes: ["T3", "T4"], size: 100, files: [] },
      { hash: "a", at: H(14), codes: ["T5"], size: 40, files: [] },
    ];
    const w = windows(rel)[1];
    expect(snapshot(w, src({ merges })).cards.sizeMedian).toBe(100);
    const s = snapshot(w, src({ merges: merges.slice(1) }));
    expect(s.cards.sizeMedian).toBeNull();
    expect(s.partial).toContain("cards.sizeMedian");
  });
});

describe("your load", () => {
  const bell = [
    { kind: "answer", at: H(11), id: "D-T3m", text: "Merge" },
    { kind: "answer", at: H(11, 2), id: "L-T4", text: "Needs work: the dot is off" },
    { kind: "answer", at: H(11, 3), id: "L-T6", text: "Good" },
    { kind: "answer", at: H(12), id: "D-T5m", text: "Not yet" }, // a merge decide not approved
    { kind: "answer", at: H(12, 30), id: "D-T5m", text: "Merge" }, // answered again: the last answer counts
    { kind: "answer", at: H(13), id: "D300", text: "Blue" },
    { kind: "answer", at: H(13, 1), id: "R-cut-v0.2.0", text: "Release" }, // a run item isn't an answer
    { kind: "next", at: H(14), text: "an idea" },
    { kind: "nudge", at: H(14, 1), id: "T3", text: "not the designer's time" },
  ];
  const ledger = [
    { id: "D-T3m", date: "2026-11-24", title: "Merge: queue waits (T3)", answer: "Merge", rec: "Merge", bucket: "with", at: H(11) },
    { id: "D-T5m", date: "2026-11-24", title: "Merge: review fixes (T5)", answer: "Merge", rec: "Merge", bucket: "with", at: H(12, 30) },
    { id: "D300", date: "2026-11-24", title: "Which colour?", answer: "Blue", rec: "Red", bucket: "against", at: H(13) },
  ];
  const merges = [{ hash: "m4", at: H(15), codes: ["T4"], size: 1, files: [] }];
  it("counts decides and looks answered (each once), Needs work, and active minutes", () => {
    const s = snapshot(windows(rel)[1], src({ bell, ledger, merges }));
    expect(s.you).toMatchObject({ answered: 5, decides: 3, looks: 2, needsWork: 1 });
    // 11:00, 11:02, 11:03 → 3 min; 12:00 lone 1; 12:30 lone 1; 13:00, 13:01 → 1; 14:00 lone 1 (the nudge isn't counted)
    expect(s.you.minutes).toBe(7);
    expect(s.perCard.answered).toBe(1.25);
    expect(s.perCard.minutes).toBe(1.75);
  });
  it("takes Needs work from the events log's approved when it has the answer", () => {
    const events = [{ kind: "answered", at: H(11, 3), id: "L-T6", merge: true, approved: false, asked: H(11), answered: H(11, 3) }];
    expect(snapshot(windows(rel)[1], src({ bell, ledger, events, merges })).you.needsWork).toBe(2);
    // a look the log says carried no branch isn't Needs work
    expect(snapshot(windows(rel)[1], src({ bell, ledger, merges, events: [{ ...events[0], id: "L-T4", approved: false, merge: false }] })).you.needsWork).toBe(0);
  });
  it("counts a look as Needs work only when it carried a branch: the look heads name it, or its card merged; else partial", () => {
    const w = windows(rel)[1];
    expect(snapshot(w, src({ bell, ledger, lookBranches: new Set(["L-T4"]) })).you.needsWork).toBe(1);
    const s = snapshot(w, src({ bell, ledger }));
    expect(s.you.needsWork).toBeNull();
    expect(s.partial).toContain("you.needsWork");
    expect(lookBranch("L-T185study", src({ merges: [{ hash: "x", at: H(1), codes: ["T185"], size: 1, files: [] }] }))).toBe(true);
    expect(lookBranch("L2", src())).toBeNull();
  });
  it("is partial before the bell began, and Needs work is partial for a decide the ledger lacks", () => {
    const a = snapshot(windows(rel)[0], src({ bell }));
    expect(a.partial).toEqual(expect.arrayContaining(["you.answered", "you.decides", "you.looks", "you.needsWork", "you.minutes", "perCard.minutes", "perCard.answered"]));
    const b = snapshot(windows(rel)[1], src({ bell, ledger: ledger.slice(1), merges }));
    expect(b.you.needsWork).toBeNull();
    expect(b.you.answered).toBe(5);
  });
  it("gives active minutes as gaps of 5 minutes or less plus a minute per lone event", () => {
    const m = (x: number) => x * 60_000;
    expect(activeMinutes([])).toBe(0);
    expect(activeMinutes([m(0)])).toBe(1);
    expect(activeMinutes([m(0), m(5), m(11), m(30)])).toBe(5 + 1 + 1);
  });
  it("gives the median wait from the events log only, partial before it began", () => {
    const events = [
      { kind: "back", at: H(10, 30), code: "T9" }, // the log's first event: it began here
      { kind: "answered", at: H(12), id: "D-a", asked: H(11, 50), answered: H(12) },
      { kind: "answered", at: H(13), id: "L-b", asked: H(12), answered: H(13) },
      { kind: "answered", at: H(14), id: "D-c", asked: H(13, 40), answered: H(14) },
      { kind: "answered", at: H(14), id: "R-x", asked: H(1), answered: H(14) }, // a run item: not an answer
    ];
    const w = { version: "v0.2.0", from: H(11), to: H(20), items: [] as string[] };
    expect(snapshot(w, src({ events })).you.answerMedianMin).toBe(20);
    expect(snapshot(windows(rel)[1], src({ events })).partial).toContain("you.answerMedianMin");
    // covered, but an answer has no asked: partial, not a median of the rest; covered with no answers: null, nothing missing
    const noAsk = [...events.slice(0, 2), { kind: "answered", at: H(13), id: "L-b", asked: null, answered: H(13) }];
    const s = snapshot(w, src({ events: noAsk }));
    expect(s.you.answerMedianMin).toBeNull();
    expect(s.partial).toContain("you.answerMedianMin");
    const none = snapshot(w, src({ events: events.slice(0, 1) }));
    expect(none.you.answerMedianMin).toBeNull();
    expect(none.partial).not.toContain("you.answerMedianMin");
    // answers on the bell but none on the log: partial
    expect(snapshot(w, src({ events: events.slice(0, 1), bell: [{ kind: "answer", at: H(12), id: "D-a", text: "Yes" }] })).partial).toContain("you.answerMedianMin");
  });
  it("gives approval to main (T605): the median from the designer's go on an approved merge to its landing, placed by the landing", () => {
    const go = (id: string, answered: string, cleared: string, more = {}) => ({ kind: "answered", at: cleared, id, asked: H(11), answered, cleared, merge: true, approved: true, ...more });
    const events = [
      go("D-early", H(10, 30), H(10, 40)), // the log's first cleared, landed before the window
      go("D-a", H(12), H(12, 10)), // 10 min
      go("L-b", H(13), H(13, 30)), // 30 min
      go("D-c", H(14), H(16)), // 120 min
      go("D-held", H(14), H(14, 1), { approved: false }), // a Hold: not a go
      go("D-choice", H(14), H(14, 1), { merge: false }), // not a merge
      go("R-x", H(14), H(15)), // a run item
      go("D-late", H(19), H(21)), // landed after the window
      go("D-typed", H(15), H(15)), // the PM typed it: no board answer, no wait on the designer's go
    ];
    const w = { version: "v0.2.0", from: H(11), to: H(20), items: [] as string[] };
    const s = snapshot(w, src({ events }));
    expect(s.you.approvalToMainMin).toBe(30);
    // the answer time is the board's (asked to answered), apart from the landing
    expect(s.you.answerMedianMin).toBe(180);
    // before the log kept `cleared`: partial; a go missing it once it did: partial; covered with no goes: null, nothing missing
    expect(snapshot(windows(rel)[1], src({ events })).partial).toContain("you.approvalToMainMin");
    const old = { kind: "answered", at: H(12, 5), id: "D-old", asked: H(11), answered: H(12, 5), merge: true, approved: true };
    expect(snapshot(w, src({ events: [events[1], old] })).partial).toContain("you.approvalToMainMin");
    const none = snapshot(w, src({ events: events.slice(0, 1).concat(go("D-z", H(9), H(9, 5))) }));
    expect(none.you.approvalToMainMin).toBeNull();
    expect(none.partial).not.toContain("you.approvalToMainMin");
  });
});

describe("ask to main and follow-ups (T607)", () => {
  // T3: queued 11:00, held on the designer 11:10 to 11:40 (lifted on the board: its queue-state turns free), taken 12:00,
  // a decide on it 12:20 to 12:40, done 13:00, a look 13:05 to 13:35, merged 14:00. T4: a follow-up from T3, held on
  // another card (stays in the wait), queued 11:00, taken 11:30, done 12:30, merged 13:00. T6: merged, no take recorded.
  const events = [
    { kind: "started", at: H(9), code: "T0", queued: H(8) }, // the first take that kept `queued`: recorded since
    { kind: "held", at: H(11, 5), code: "T4", on: "other" },
    { kind: "held", at: H(11, 10), code: "T3", on: "designer" },
    { kind: "queue-state", at: H(11, 15), code: "T3", state: "blocked" },
    { kind: "started", at: H(11, 30), code: "T4", queued: H(11), from: "T3" },
    { kind: "queue-state", at: H(11, 40), code: "T3", state: "free" },
    { kind: "started", at: H(12), code: "T3", queued: H(11) },
    { kind: "answered", at: H(12, 41), id: "D-T3x", code: "T3", asked: H(12, 20), answered: H(12, 40) },
    { kind: "answered", at: H(13, 40), id: "L-T3", asked: H(13, 5), answered: H(13, 35) },
  ];
  const inbox = [
    { kind: "done", at: H(12, 30), who: "eng2", text: "T4 done", branch: "fix/t4-dot" },
    { kind: "done", at: H(13), who: "eng1", text: "T3 done", branch: "feature/t3-queue" },
    { kind: "done", at: H(13, 50), who: "eng1", text: "T3 recheck", branch: "feature/t3-queue" },
  ];
  const merges = [{ codes: ["T4"], at: H(13), hash: "a", size: 1 }, { codes: ["T3"], at: H(14), hash: "b", size: 1 }, { codes: ["T6"], at: H(15), hash: "c", size: 1 }];
  const mergeOf = (c: string) => merges.find(m => m.codes.includes(c));
  const w = { version: "v0.2.0", from: H(10), to: H(20), items: [] as string[] };

  it("T673: started means taken for ask to main, while build time keeps the first launch across resumes", () => {
    const et = (time: string) => `2026-12-12T${time}-05:00`;
    const code = "T673", done = et("17:39:48.590"), merge = { at: et("18:02:37.713") };
    const launch = (time: string) => ({ kind: "launched", codes: [code], at: et(time) });
    const log = [
      launch("17:20:36.068"), launch("17:22:38.376"),
      { kind: "answered", id: "D-T673run", asked: et("17:21:46.557"), answered: et("17:23:12.216") },
      { kind: "started", code, queued: et("16:44:22.461"), at: et("17:36:03.452") },
      launch("17:36:11.919"),
      { kind: "answered", id: "D-T673m", code, asked: et("17:46:57.460"), answered: et("17:59:00.452") },
      { kind: "pr", action: "merged", codes: [code], ...merge },
    ];
    const ask = askOf(code, { events: log, inbox: [{ kind: "done", text: "T673: instructions", at: done }], merge });
    expect(ask.queue).toBeCloseTo((3100.991 - 85.659) / 60);
    expect(ask.building).toBeCloseTo(225.138 / 60);
    expect(ask.landing).toBeCloseTo((1369.123 - 722.992) / 60);
    expect(ask.total).toBeCloseTo(64.777);
    expect(fastLane(log, { T673: done })[0]).toMatchObject({ launched: et("17:20:36.068"), buildMs: 1152522 });
  });

  it("counts overlapping spans once, inside the part only", () => {
    const m = (x: number) => x * 60_000;
    expect(spanMinutes([[m(0), m(10)], [m(5), m(20)], [m(30), Infinity]], m(2), m(40))).toBe(18 + 10);
  });
  it("leaves a card's holds on the designer out of each part; a hold on another card stays in", () => {
    expect(heldSpans("T3", events)).toEqual([[Date.parse(H(11, 10)), Date.parse(H(11, 40))], [Date.parse(H(12, 20)), Date.parse(H(12, 40))], [Date.parse(H(13, 5)), Date.parse(H(13, 35))]]);
    expect(askOf("T3", { events, inbox, merge: mergeOf("T3") })).toEqual({ queue: 30, building: 40, landing: 30, total: 100 });
    expect(askOf("T4", { events, inbox, merge: mergeOf("T4") })).toEqual({ queue: 30, building: 60, landing: 30, total: 120 });
  });
  it("a hold on a release runs to the take", () => {
    const es = [{ kind: "held", at: H(11, 10), code: "T7", on: "release" }, { kind: "started", at: H(12), code: "T7", queued: H(11) }];
    const a = askOf("T7", { events: es, inbox: [{ kind: "done", at: H(13), text: "T7: x" }], merge: { at: H(13, 10) } });
    expect(a).toEqual({ queue: 10, building: 60, landing: 10, total: 80 });
  });
  it("is partial, and null, when a card lacks its take: no median of the rest; a follow-up counts", () => {
    const r = askAndFollowUps(w, src({ events, inbox, merges }), new Set(["T3", "T4", "T6"]), mergeOf);
    expect(r).toEqual({ askToMain: null, followUps: null, partial: ["askToMain", "followUps"] });
    // every card with its events: whole, nothing partial; each part its own median
    const whole = askAndFollowUps(w, src({ events, inbox, merges }), new Set(["T3", "T4"]), mergeOf);
    expect(whole.askToMain).toEqual({ medianMin: 110, queueMin: 30, buildingMin: 50, landingMin: 30, of: 2 });
    expect(whole.followUps).toEqual({ share: 0.5, count: 1, of: 2 });
    expect(whole.partial).toEqual([]);
  });
  it("finds the holds of a card taken --as under the code it was queued as", () => {
    const es = [{ kind: "held", at: H(11, 10), code: "T8", on: "designer" }, { kind: "held", at: H(11, 40), code: "T8", on: null },
      { kind: "started", at: H(12), code: "QC1", queued: H(11), was: "T8" }];
    expect(askOf("QC1", { events: es, inbox: [{ kind: "done", at: H(13), text: "QC1: x" }], merge: { at: H(13, 10) } }))
      .toEqual({ queue: 30, building: 60, landing: 10, total: 100 });
  });
  it("a card with no done line, or none after its take, is missing", () => {
    expect(askOf("T3", { events, inbox: inbox.filter(l => l.who !== "eng1"), merge: mergeOf("T3") })).toBeNull();
    expect(askOf("T3", { events, inbox: [{ kind: "done", at: H(11), text: "T3 early", branch: "feature/t3-queue" }], merge: mergeOf("T3") })).toBeNull();
  });
  it("a release before the takes kept `queued` shows both partial and null, nothing guessed", () => {
    const old = { version: "v0.1.0", from: null, to: H(10), items: [] as string[] };
    expect(askAndFollowUps(old, src({ events, inbox, merges }), new Set(["T1"]), mergeOf)).toEqual({ askToMain: null, followUps: null, partial: ["askToMain", "followUps"] });
  });
  it("goes in the snapshot as askToMain and followUps", () => {
    // v0.2.0's cards: T3, T4, T6 and V0's T5 (no take recorded for T5 and T6)
    const s = snapshot(windows(rel)[1], src({ events, inbox, merges }));
    expect(s.askToMain).toBeNull();
    expect(s.followUps).toBeNull();
    expect(s.partial).toEqual(expect.arrayContaining(["askToMain", "followUps"]));
    const before = snapshot(windows(rel)[0], src({ events, inbox, merges }));
    expect(before.askToMain).toBeNull();
    expect(before.partial).toEqual(expect.arrayContaining(["askToMain", "followUps"]));
  });
});

describe("the ledger split", () => {
  it("splits answers into merges and choices, each with, against or own", () => {
    const ledger = [
      { id: "D1", date: "2026-11-24", title: "Merge: a (T3)", answer: "Merge", rec: "Merge", bucket: "with", at: H(11) },
      { id: "D2", date: "2026-11-24", title: "Ship it?", answer: "No", rec: "Merge: ship", bucket: "against", at: H(12) },
      { id: "D3", date: "2026-11-24", title: "Colour", answer: "Teal", rec: "Red", bucket: "own", at: H(13) },
      { id: "D4", date: "2026-11-24", title: "Colour 2", answer: "Red", rec: "Red", bucket: "with", at: H(9) }, // v0.1.0
    ];
    expect(snapshot(windows(rel)[1], src({ ledger })).ledger).toEqual({ merge: { with: 1, against: 1, own: 0 }, choice: { with: 0, against: 0, own: 1 } });
  });
  it("is partial where an answer has no rec tag, or can't be placed in a window", () => {
    const ledger = [{ id: "D5", date: "2026-11-24", title: "Colour", answer: "Red", at: H(11) }];
    const s = snapshot(windows(rel)[1], src({ ledger }));
    expect(s.ledger).toEqual({ merge: { with: 0, against: 0, own: 0 }, choice: null });
    expect(s.partial).toContain("ledger.choice");
  });
  it("places an untimed entry by its day and its section's timed neighbours", () => {
    const sections = [{ feature: "Board", entries: [
      { id: "D1", date: "2026-11-24", title: "a", answer: "x" },
      { id: "D2", date: "2026-11-24", title: "b", answer: "y" },
      { id: "D3", date: "2026-11-24", title: "c", answer: "z" },
      { id: "D4", date: "2026-11-24", title: "d", answer: "answer unknown (backfilled)" },
    ] }];
    const es = ledgerEntries(sections, [{ kind: "answer", id: "D1", at: H(12) }, { kind: "answer", id: "D3", at: H(15) }]);
    expect(es).toEqual([
      { id: "D1", date: "2026-11-24", title: "a", answer: "x", at: H(12) },
      { id: "D2", date: "2026-11-24", title: "b", answer: "y", after: H(12), before: H(15) },
      { id: "D3", date: "2026-11-24", title: "c", answer: "z", at: H(15) },
    ]);
    const [a, b] = windows(rel);
    expect(placed(b, es[1], src())).toBe(true);
    expect(placed(a, es[1], src())).toBe(false);
    // with only its day, it straddles v0.1.0's edge
    expect(placed(a, { id: "D9", date: "2026-11-24" }, src())).toBeNull();
  });
});

describe("breakages", () => {
  const events = [
    { kind: "repair", at: H(15), code: "T4", area: "board", fixes: "T2", line: "Fix: …" },
    { kind: "repair", at: H(5), code: "T1", area: "harness", fixes: null, line: "Fix: …" },
    { kind: "incident", at: H(16), area: "harness", what: "main red after T6" },
    { kind: "incident", at: H(17), area: "board", what: "ringmaster-board.service restarted once" },
    { kind: "incident", at: H(21), area: "board", what: "after the window" },
  ];
  it("counts repairs by area for the window's cards and incidents by time, once incidents are kept", () => {
    const w = { version: "v0.2.0", from: "2026-11-26T00:00:00.000Z", to: "2026-11-26T20:00:00.000Z", items: ["T3", "T4", "V0", "T6"] };
    const ev = events.map(e => (e.kind === "incident" ? { ...e, at: e.at.replace("11-24", "11-26") } : e));
    const s = snapshot(w, src({ events: ev }));
    expect(s.breakages).toEqual({
      harness: { repairs: 0, breaks: 0, oldFixes: 0, incidents: 1, items: ["main red after T6"] },
      board: { repairs: 1, breaks: 1, oldFixes: 0, incidents: 1, items: ["T4 fixes T2", "ringmaster-board.service restarted once"] },
      project: { repairs: 0, breaks: 0, oldFixes: 0, incidents: 0, items: [] },
    });
    expect(s.perCard.breakages).toBe(0.75);
  });
  it("leaves incidents partial before they were kept, and repairs partial while a fix line has no repair event", () => {
    const s = snapshot(windows(rel)[1], src({ events }));
    expect(s.breakages.board).toEqual({ repairs: 1, breaks: 1, oldFixes: 0, incidents: null, items: ["T4 fixes T2"] });
    expect(s.partial).toEqual(expect.arrayContaining(["breakages.harness.incidents", "breakages.board.incidents", "perCard.breakages"]));
    const a = snapshot(windows(rel)[0], src({ events: events.slice(0, 1) }));
    expect(a.breakages.harness.repairs).toBeNull();
    expect(a.partial).toContain("breakages.harness.repairs");
  });
  it("proposes an area for each past fix line with no repair event, from its merge's files, unless the table gives it", () => {
    const merges = [{ hash: "b", at: H(15), codes: ["T4"], size: 9, files: [{ path: "board/src/a.tsx", lines: 30 }, { path: "core/board/state.mjs", lines: 5 }, { path: "core/x.mjs", lines: 20 }, { path: "test/a.test.ts", lines: 99 }] }];
    const rows = pastRepairs(src({ merges }));
    expect(rows.map((r: { code: string; version: string; area: string; why: string }) => [r.code, r.version, r.area, r.why])).toEqual([
      ["T1", "v0.1.0", null, "no merge found"],
      ["T4", "v0.2.0", "board", "proposed: board 35 lines, harness 20"],
    ]);
    expect(pastRepairs(src({ merges }), { T1: { area: "harness", fixes: "old" } })[0]).toMatchObject({ code: "T1", area: "harness", fixes: "old", why: "checked", at: H(10) });
    expect(pastRepairs(src({ merges, events: events.slice(0, 2) }))).toEqual([]);
  });
});

describe("cost", () => {
  it("takes the PM's from the bank and the members' from the cards' stats; per card is both over merged cards", () => {
    const stats = { T3: { cost: 10, tokens: { output: 100, fresh: 1000 } }, T4: { cost: 5, tokens: { output: 50, fresh: 500 } }, T5: { cost: 1, tokens: { output: 1, fresh: 1 } }, T6: { cost: 4, tokens: { output: 4, fresh: 4 } } };
    const pmCost = { windows: { "v0.2.0": { usd: 20.004, out: 7, fresh: 8, partial: false } } };
    const s = snapshot(windows(rel)[1], src({ stats, pmCost }));
    expect(s.cost).toEqual({ pm: { usd: 20, out: 7, fresh: 8 }, members: { usd: 20, out: 155, fresh: 1505 } });
    expect(s.perCard.usd).toBe(10);
  });
  it("is partial for a card with no stats, or a PM window not banked or banked partial", () => {
    const s = snapshot(windows(rel)[1], src({ stats: { T3: { cost: 1, tokens: {} } }, pmCost: { windows: { "v0.2.0": { usd: 1, out: 1, fresh: 1, partial: true } } } }));
    expect(s.cost).toEqual({ pm: null, members: null });
    expect(s.partial).toEqual(expect.arrayContaining(["cost.pm", "cost.members", "perCard.usd"]));
  });

  it("v3 (T461): PM turns, tokens (PM and members, in and out) and wakes per merged card, from the bank and the stats", () => {
    const tok = (i: number, o: number) => ({ input: i, output: o, cacheWrite: i, cacheRead: 2 * i, fresh: 2 * i });
    const stats = { T3: { cost: 1, tokens: tok(10, 1) }, T4: { cost: 1, tokens: tok(10, 1) }, T5: { cost: 1, tokens: tok(10, 1) }, T6: { cost: 1, tokens: tok(10, 1) } };
    const wakes = { member: 8, checkin: 4, board: 2, guard: 0, reviewer: 1, other: 1 };
    const pmCost = { windows: { "v0.2.0": { usd: 4, out: 40, fresh: 8, in: 400, replies: 50, turns: 30, wakes, partial: false } } };
    const s = snapshot(windows(rel)[1], src({ stats, pmCost }));
    expect(s.perCard.pmTurns).toBe(7.5);
    // PM 400 in + 40 out, members 4 × (40 in + 1 out): 604 over 4 cards
    expect(s.perCard.tokens).toEqual({ total: 151, pm: { in: 100, out: 10 }, members: { in: 40, out: 1 } });
    expect(s.perCard.wakes).toEqual({ member: 2, checkin: 1, board: 0.5, guard: 0, reviewer: 0.25, other: 0.25 });
    expect(s.partial).not.toEqual(expect.arrayContaining(["perCard.pmTurns"]));
  });
  it("v3: a window banked before T461 (no turns) leaves PM turns, tokens and wakes partial", () => {
    const stats = { T3: { cost: 1, tokens: {} }, T4: { cost: 1, tokens: {} }, T5: { cost: 1, tokens: {} }, T6: { cost: 1, tokens: {} } };
    const s = snapshot(windows(rel)[1], src({ stats, pmCost: { windows: { "v0.2.0": { usd: 4, out: 4, fresh: 4, replies: 9, turns: null, wakes: null, in: null, partial: false } } } }));
    expect(s.perCard).toMatchObject({ pmTurns: null, tokens: null, wakes: null });
    expect(s.partial).toEqual(expect.arrayContaining(["perCard.pmTurns", "perCard.tokens", "perCard.wakes"]));
  });
  it("v3: cards per day are the cards merged in the 7 days up to the window's end, over those days (T461 send-back)", () => {
    const D = (d: number, h = 12) => new Date(Date.UTC(2026, 10, 24 + d, h)).toISOString();
    const merges = [
      { hash: "a", at: D(-8), codes: ["T1"] }, // before the 7 days
      { hash: "b", at: D(-6), codes: ["T2", "T3"] },
      { hash: "c", at: D(-1), codes: ["T4"] },
      { hash: "d", at: D(-1, 13), codes: [] }, // no card
      { hash: "e", at: D(0, 19), codes: ["T6"] },
      { hash: "f", at: D(0, 21), codes: ["T7"] }, // after the tag
      { hash: "g", at: D(-2), codes: ["T8"] }, // closed, not merged
    ];
    const taken = [{ id: "T8", closed: { at: D(-2), why: "x" } }];
    // v0.2.0 ends at 20:00 on the 24th: T2, T3, T4, T6 over 7 days, whatever the window's own length (10 hours)
    expect(snapshot(windows(rel)[1], src({ merges, taken, start: D(-30) })).cardsPerDay).toBe(0.57);
    // a project younger than 7 days: over its days, a day at least
    expect(snapshot(windows(rel)[1], src({ merges, taken, start: D(-2, 20) })).cardsPerDay).toBe(1); // T4, T6 in 2 days
    expect(snapshot(windows(rel)[1], src({ merges, taken, start: D(0, 10) })).cardsPerDay).toBe(1); // T6 in 10 hours: a day
    expect(snapshot(windows(rel)[1], src({ merges: [], start: D(-30) })).cardsPerDay).toBe(0);
    // no project start known: the 7 days
    expect(snapshot(windows(rel)[1], src({ merges, taken, start: null })).cardsPerDay).toBe(0.57);
  });
});

describe("the deltas", () => {
  const snap = (version: string, merged: number, usd: number | null) => ({ version, cards: { merged, firstPass: 0.5 }, you: { needsWork: 1 }, perCard: { usd, answered: 2, minutes: 3, breakages: null } });
  it("gives each headline number against the previous release and the first; a release under 3 cards isn't compared", () => {
    const out = deltas(snap("v0.3.0", 10, 6), snap("v0.2.0", 10, 8), snap("v0.1.0", 10, 12.5));
    expect(out).toContain("$ per card: 6 (vs v0.2.0 -2, v0.1.0 -6.5)");
    expect(out).toContain("breakages per card: n/a (vs v0.2.0 n/a, v0.1.0 n/a)");
    expect(deltas(snap("v0.3.0", 10, 6), snap("v0.2.0", 2, 8), null)).toContain("$ per card: 6");
  });
  it("covers a window only when it starts at or after a recording began", () => {
    const s = src();
    expect(covers(windows(rel)[0], H(1), s)).toBe(true);
    expect(covers(windows(rel)[0], H(2), s)).toBe(false);
    expect(covers(windows(rel)[1], H(10), s)).toBe(true);
  });
});
