// T510: each card's one status line (core/board/status-line.mjs), each from its source (progression's facts:
// core/board/progress.mjs), and the card face drawing it (board/src/ly1/faces.tsx StatusLine).
// @vitest-environment jsdom
import { act, createElement } from "../board/node_modules/react";
import { createRoot, type Root } from "../board/node_modules/react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { ideasOf } from "../core/board/ideas.mjs";
import { holdersFor } from "../core/board/holder.mjs";
import { progression } from "../core/board/progress.mjs";
import { checksRecord } from "../core/pr.mjs";
import { clause, span, statusLine, STALE_MIN } from "../core/board/status-line.mjs";
import { StatusLine } from "../board/src/ly1/faces";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const T0 = Date.parse("2026-12-06T12:00:00.000Z");
const ago = (min: number) => new Date(T0 - min * 60_000).toISOString();
type Line = { at: string; kind: string; text: string; back?: boolean };
const facts = (over: Record<string, unknown> = {}) => ({
  next: [] as { id: string; text: string; at: string; hold?: object }[],
  taken: [{ id: "T5", text: "the status line", at: ago(60) }],
  people: [{ who: "eng3", now: "T5: the status line" }],
  registry: [] as { name: string; task?: string }[],
  inbox: { eng3: [] as Line[] } as Record<string, Line[]>,
  queue: { decide: [] as object[], look: [] as object[] },
  briefs: {} as Record<string, string>,
  merges: [] as string[],
  ...over,
});
/** Its words with plain spaces (ages keep theirs together with non-breaking ones). */
const plain = (t?: string) => t?.replace(/[\u00a0\u202f]/g, " ");
/** The line for T5 from these facts (progression first, as the board's state does), at T0: kind, phase, text (plain), at. */
const lineOf = (f: ReturnType<typeof facts>, card: Record<string, string> = {}) => {
  const progress = progression(f);
  const l = statusLine({ code: "T5", ...card }, { progress, next: f.next }, T0);
  return l && { kind: l.kind, phase: l.phase, text: plain(l.text), ...(l.at ? { at: l.at } : {}) };
};

describe("words", () => {
  it("spans in minutes, hours and days", () => {
    expect(plain(span(4.9))).toBe("4 min");
    expect(plain(span(80))).toBe("1 h 20 min");
    expect(plain(span(120))).toBe("2 h");
    expect(plain(span(60 * 50))).toBe("2 d");
  });
  it("an age never wraps inside itself, and comes apart from the words before it", () => {
    const f = facts({ inbox: { eng3: [{ at: ago(6), kind: "progress", text: "T5 step 2: the card face" }] } });
    const l = statusLine({ code: "T5" }, { progress: progression(f), next: [] }, T0)!;
    expect(l.age).toBe("6\u00a0min\u00a0ago");
    expect(l.lead).toBe("eng3 · step 2: the card face");
    expect(l.text).toBe(`${l.lead} · ${l.age}`);
    expect(span(80)).not.toMatch(/ /);
  });
  it("a progress line's first clause, its codes dropped", () => {
    expect(clause("T5 step 2: the face; tests next")).toBe("step 2: the face");
    expect(clause("T5 · T6: captures — both themes")).toBe("captures");
    expect(clause("rebased. Checks green")).toBe("rebased");
    expect(clause("T5 r1: suite cap 3, few-file runs on their own")).toBe("r1: suite cap 3");
    expect(clause("T5 r1: a merge marks it saved (no second commit)")).toBe("r1: a merge marks it saved");
  });
});

describe("approved cards in the landing queue", () => {
  const inbox = { eng3: [
    { kind: "done", text: "T5 done", at: ago(80) },
    { kind: "answer", text: "fix the title", at: ago(73), back: true },
  ] };
  it("a base wait wins over an old send-back, including on a bundled card", () => {
    const held = [{ codes: ["T4", "T5"], at: ago(12), waiting: { on: "card", card: "T425" } }];
    const f = facts({ inbox, held });
    const progress = progression(f);
    expect(progress.stages.T5.stage).toBe("landing");
    expect(ideasOf({ ...f, progress }).inReview).toContainEqual(expect.objectContaining({
      id: "T5", line: "Approved · landing · waits for T425",
    }));
    expect(holdersFor({ progress, held }).T5.lead).toBe("Landing · waits for T425");
  });
  it.each([
    [{ on: "conflict", files: ["a.ts", "b.ts"] }, "main conflict · a.ts, b.ts"],
    [{ on: "card", card: "T425", versions: ["v0.53.0"], files: ["a.ts"] }, "waits for T425 (after v0.53.0) · main conflict · a.ts"],
    [{ on: "guard" }, "waits for the merge guard"],
  ] as const)("names the pending guard only on the holder for %j", (waiting, words) => {
    const held = [{ id: "T5", waiting }];
    const f = facts({ held });
    expect(lineOf(f)?.text).toBe("Approved · landing");
    expect(holdersFor({ progress: progression(f), held }).T5.lead).toBe(`Landing · ${words}`);
  });
  it("ignores only the look retained for the approved decide", () => {
    const held = [{ id: "D5", codes: ["T5"] }];
    const look = [{ id: "L5", for: "D5", title: "T5 approval" }];
    const f = facts({ held, queue: { look } });
    expect(lineOf(f)?.kind).toBe("landing");
    expect(ideasOf({ ...f, progress: progression(f) }).inReview[0]).not.toHaveProperty("you");
    look.push({ id: "L6", for: "D6", title: "T5 follow-up" });
    expect(lineOf(facts({ held, queue: { look } }))?.kind).toBe("you");
  });
  it.each(["look", "decide"])("an open %s wins over approval until answered", kind => {
    const held = [{ id: "T5" }], queue = { [kind]: [{ id: "Q1", title: "T5: the line" }] };
    expect(lineOf(facts({ held, queue }))?.kind).toBe("you");
    expect(lineOf(facts({ held, queue, answers: { Q1: "ok" } }))?.kind).toBe("landing");
  });
  it("names the releases once on the holder line", () => {
    const held = [{ id: "T5", waiting: { on: "release", versions: ["v0.53.0", "v0.54.0"] } }];
    const f = facts({ held, inbox: { eng3: [{ kind: "progress", text: "T5 tests", at: ago(248) }] } });
    expect(lineOf(f)?.text).toBe("Approved · landing");
    expect(holdersFor({ progress: progression(f), held }).T5.lead).toBe("Landing · waits for v0.53.0 and v0.54.0 to be released");
  });
  it("only calls the suite running for a card in the active round", () => {
    const held = [{ id: "T5", waiting: { on: "pc" } }];
    const round = (id: string) => facts({ held, landing: { state: "running", cards: [id], step: "whole suite" } });
    expect(lineOf(round("T4"))?.text).toBe("Approved · landing");
    expect(holdersFor({ progress: progression(round("T4")), held }).T5.lead).toBe("Landing · waiting for the PC");
    expect(lineOf(round("T5"))?.text).toBe("Approved · landing · whole suite running");
  });
  it.each([
    ["rerun", "rerunning failed tests"],
    ["finding which card", "finding which card failed"],
    ["main alone", "testing main on its own"],
    ["landing", "merging into main"],
  ])("describes the round step %s", (step, words) => {
    const f = facts({ held: [{ id: "T5" }], landing: { state: "running", cards: ["T5"], step } });
    expect(lineOf(f)?.text).toBe(`Approved · landing · ${words}`);
  });
  it("leaves a landing send-back with its member", () => {
    const held = [{ id: "T5", back: { at: ago(73) }, waiting: { on: "member" } }];
    expect(lineOf(facts({ inbox, held }))).toMatchObject({ kind: "building", text: "eng3 · sent back · 1 h 13 min ago" });
  });
  it("shows approval before the first wait and respects a completed merge", () => {
    const held = [{ id: "T5" }];
    expect(lineOf(facts({ held }))?.text).toBe("Approved · landing");
    expect(lineOf(facts({ held, merges: ["Merge t5: status (T5)"] }))).toBeNull();
  });
});

describe("each source gives its line", () => {
  it("a card built outside the pool: its session, and its branch's newest commit; then its recorded review (T852)", () => {
    const over = { people: [], inbox: {}, briefs: { T5: "# T5\n\nTarget: feature/alpha.\nBuilt by the designer's night session.\n" }, heads: () => "h1", ahead: () => ({ text: "Second part", at: ago(9) }) };
    expect(lineOf(facts(over))).toEqual({ kind: "building", phase: "finished", text: "night session · Second part · 9 min ago", at: ago(9) });
    expect(lineOf(facts({ ...over, reviewed: { "feature/alpha": { head: "h1", at: ago(4) } } }))).toEqual({ kind: "review", phase: "finished", text: "night session · reviewed · 4 min ago", at: ago(4) });
  });
  it("held: the queue's hold reason and how long it's held", () => {
    const f = facts({ next: [{ id: "T5", text: "x", at: ago(90), hold: { reason: "after T4's merge", at: ago(12) } }], taken: [], people: [] });
    expect(lineOf(f)).toEqual({ kind: "held", phase: "started", text: "Waiting: after T4's merge · 12 min", at: ago(12) });
  });
  it("held: a parked member's reason, over its building line", () => {
    const f = facts({ inbox: { eng3: [{ at: ago(3), kind: "progress", text: "T5 step 1: server" }] } });
    expect(lineOf(f, { held: "PC down" })?.text).toBe("Waiting: PC down");
  });
  it("building: the member, its last progress line's clause, how long ago", () => {
    const f = facts({ inbox: { eng3: [{ at: ago(20), kind: "progress", text: "T5 step 1: server" }, { at: ago(4), kind: "progress", text: "T5 step 2: the card face; tests next" }, { at: ago(1), kind: "progress", text: "T9 step 3: not this card" }] } });
    expect(lineOf(f)).toEqual({ kind: "building", phase: "finished", text: "eng3 · step 2: the card face · 4 min ago", at: ago(4) });
  });
  it(`building: a progress line older than ${STALE_MIN} min says there's been no word`, () => {
    const f = facts({ inbox: { eng3: [{ at: ago(40), kind: "progress", text: "T5 step 2: the card face" }] } });
    expect(lineOf(f)?.text).toBe("eng3 · no word for 40 min · step 2: the card face");
    const fresh = facts({ inbox: { eng3: [{ at: ago(STALE_MIN), kind: "progress", text: "T5 step 2: x" }] } });
    expect(lineOf(fresh)?.text).toBe("eng3 · step 2: x · 30 min ago");
  });
  it("building: nothing reported yet counts from the card's start; after a send-back, from it", () => {
    expect(lineOf(facts())?.text).toBe("eng3 · started · 1 h ago");
    const f = facts({ inbox: { eng3: [{ at: ago(30), kind: "progress", text: "T5 step 1: x" }, { at: ago(20), kind: "done", text: "T5: landed" }, { at: ago(5), kind: "answer", text: "fix the face", back: true }] } });
    expect(lineOf(f)?.text).toBe("eng3 · sent back · 5 min ago");
  });
  describe("review: waiting since the last done, finished by the latest review file written since", () => {
    const base = { people: [{ who: "eng3" }], registry: [{ name: "eng3", task: "/x/tasks/T5-status.md" }] };
    const sent = [{ at: ago(30), kind: "done", text: "T5: landed" }, { at: ago(25), kind: "answer", text: "fix it", back: true }, { at: ago(9), kind: "done", text: "T5 round 2: fixed" }];
    it("waiting, no round number (done lines don't count rounds)", () => {
      expect(lineOf(facts({ ...base, inbox: { eng3: sent } }))).toEqual({ kind: "review", phase: "started", text: "Waiting for review · 9 min", at: ago(9) });
    });
    it("finished: its round from the file's name, the last round's file not counting", () => {
      const f = facts({ ...base, inbox: { eng3: sent } });
      expect(lineOf({ ...f, reviews: { T5: [{ round: 1, at: ago(27) }] } })?.text).toBe("Waiting for review · 9 min");
      expect(lineOf({ ...f, reviews: (c: string) => (c === "T5" ? [{ round: 1, at: ago(27) }, { round: 2, at: ago(2) }] : []) }))
        .toEqual({ kind: "review", phase: "finished", text: "Review round 2 finished · 2 min ago", at: ago(2) });
    });
    it("three done lines and only round 1's review file (T472, T475): round 1 finished", () => {
      const dones = [{ at: ago(50), kind: "done", text: "T5: landed" }, { at: ago(40), kind: "done", text: "T5: also the docs" }, { at: ago(30), kind: "done", text: "T5: and the report" }];
      expect(lineOf({ ...facts({ ...base, inbox: { eng3: dones } }), reviews: { T5: [{ round: 1, at: ago(10) }] } })?.text).toBe("Review round 1 finished · 10 min ago");
    });
    it("a rebase after the review keeps it finished", () => {
      const inbox = { eng3: [{ at: ago(30), kind: "done", text: "T5: landed" }, { at: ago(5), kind: "rebased", text: "T5: rebased on main" }] };
      expect(lineOf({ ...facts({ ...base, inbox }), reviews: { T5: [{ round: 1, at: ago(20) }] } })?.text).toBe("Review round 1 finished · 20 min ago");
    });
    it("the PM's log isn't read: a reviewing line, or 'review passed', leaves it waiting", () => {
      const f = facts({ ...base, inbox: { eng3: sent } });
      expect(lineOf({ ...f, pmLog: [{ at: ago(6), text: "Reviewing T5 round 2", kind: "reviewing" }] } as never)?.text).toBe("Waiting for review · 9 min");
      expect(lineOf({ ...f, pmLog: [{ at: ago(3), text: "T5 review passed, opening PR", kind: "reviewing" }] } as never)?.text).toBe("Waiting for review · 9 min");
    });
  });
  describe("checks: its PR's", () => {
    const HEAD = "abc123";
    const inChecks = (pr: object) => facts({
      people: [{ who: "eng3" }], registry: [{ name: "eng3", task: "/x/tasks/T5-status.md" }],
      inbox: { eng3: [{ at: ago(40), kind: "done", text: "T5: landed" }] },
      prs: { "t5-status": { state: "open", head: HEAD, codes: ["T5"], number: 7, opened: ago(30), ...pr } }, heads: () => HEAD,
    });
    it("running: on the PC since the suite started", () => {
      expect(lineOf(inChecks({ suite: { head: HEAD, state: "running", at: ago(4) } }))).toEqual({ kind: "checks", phase: "started", text: "Tests on the PC · running · 4 min", at: ago(4) });
    });
    it("running: the suite green on the PC, GitHub's still to come (its Test suite pending too), from the suite's end", () => {
      expect(lineOf(inChecks({ suite: { head: HEAD, state: "green", at: ago(8), ended: ago(6) }, checks: { state: "pending", failed: [], pending: ["Test suite"], head: HEAD } })))
        .toEqual({ kind: "checks", phase: "started", text: "Tests passed on the PC · checks running · 6 min", at: ago(6) });
    });
    it("running: no suite at the head, only other checks to come, from the PR's opening", () => {
      expect(lineOf(inChecks({ checks: { state: "pending", failed: [], pending: ["CodeRabbit"], head: HEAD } }))?.text).toBe("Checks running: CodeRabbit · 30 min");
    });
    it("unrun: the PC was down, its own line from when the run gave up", () => {
      expect(lineOf(inChecks({ suite: { head: HEAD, state: "unrun", at: ago(9), ended: ago(5) }, checks: { state: "pending", failed: [], pending: ["Test suite"], head: HEAD } })))
        .toEqual({ kind: "checks", phase: "finished", text: "Tests not run: PC down · 5 min ago", at: ago(5) });
    });
    it("failed: from when first read failed, not the last read", () => {
      const failing = { state: "fail", failed: [{ name: "CodeRabbit" }], pending: [] };
      const first = checksRecord(undefined, failing, HEAD, ago(7));
      const again = checksRecord(first, failing, HEAD, ago(0));
      expect(again).toMatchObject({ at: ago(0), failedAt: ago(7) });
      expect(checksRecord(again, failing, "def456", ago(0)).failedAt).toBe(ago(0));
      expect(checksRecord(again, { state: "pass", failed: [], pending: [] }, HEAD, ago(0)).failedAt).toBeUndefined();
      expect(lineOf(inChecks({ suite: { head: HEAD, state: "green", at: ago(20), ended: ago(15) }, checks: again }))?.text).toBe("Checks failed: CodeRabbit · 7 min ago");
    });
    it("passed and failed: finished, how long ago", () => {
      expect(lineOf(inChecks({ suite: { head: HEAD, state: "green", at: ago(8), ended: ago(6) }, checks: { state: "pass", failed: [], pending: [], head: HEAD, passedAt: ago(3) } })))
        .toEqual({ kind: "checks", phase: "finished", text: "Tests passed · 3 min ago", at: ago(3) });
      expect(lineOf(inChecks({ suite: { head: HEAD, state: "red", at: ago(8), ended: ago(2) } }))?.text).toBe("Tests failed · 2 min ago");
      expect(lineOf(inChecks({ suite: { head: HEAD, state: "green", at: ago(8), ended: ago(6) }, checks: { state: "fail", failed: [{ name: "CodeRabbit" }], pending: [], head: HEAD, at: ago(0), failedAt: ago(1) } }))?.text).toBe("Checks failed: CodeRabbit · 1 min ago");
    });
  });
  it("you: the look or decide naming it, since it was asked", () => {
    const base = { people: [{ who: "eng3" }], registry: [{ name: "eng3", task: "/x/tasks/T5-status.md" }], inbox: { eng3: [{ at: ago(40), kind: "done", text: "T5: landed" }] } };
    expect(lineOf(facts({ ...base, queue: { decide: [], look: [{ id: "L-T5", what: "T5: the line", asked: ago(20) }] } })))
      .toEqual({ kind: "you", phase: "started", text: "Look · waiting on you · 20 min", at: ago(20) });
    expect(lineOf(facts({ ...base, queue: { decide: [{ id: "D-T5m", title: "Merge: the line (T5)", q: "Merge T5?" }], look: [] } }))?.text).toBe("Decide · waiting on you");
  });
  it("none for a card that's only queued, or merged", () => {
    expect(lineOf(facts({ next: [{ id: "T5", text: "x", at: ago(5) }], taken: [], people: [] }))).toBeNull();
    expect(lineOf(facts({ merges: ["Merge t5-status: the line (T5)"] }))).toBeNull();
    expect(statusLine({ code: "T5" }, { progress: { stages: {}, started: [], members: {} }, next: [] }, T0)).toBeNull();
  });
});

describe("the card face", () => {
  let host: HTMLDivElement | null = null, root: Root | null = null;
  afterEach(() => { act(() => root?.unmount()); host?.remove(); host = root = null; });
  const draw = (state: object) => {
    host = document.createElement("div"); document.body.append(host); root = createRoot(host);
    act(() => root!.render(createElement(StatusLine, { code: "T5", who: "eng3", state: state as never })));
    return host.querySelector<HTMLElement>("[data-status-line]");
  };
  it("draws the line, one line with its whole text as its title, and nothing without one", () => {
    const now = new Date().toISOString();
    const state = { next: [], progress: { stages: { T5: { stage: "building", who: "eng3" } }, facts: { T5: { last: { text: "T5 step 2: the card face", at: now } } }, started: [], members: {} } };
    const p = draw(state)!;
    expect(plain(p.textContent!)).toBe("eng3 · step 2: the card face · just now");
    expect(plain(p.title)).toBe(plain(p.textContent!));
    // the words cut, the age whole after them; the join's space ends the words, so a cut takes it (T559)
    expect(p.querySelector(".status-lead")?.textContent).toBe("eng3 · step 2: the card face\u202f");
    expect(plain(p.querySelector(".status-age")?.textContent ?? "")).toBe("· just now");
    expect(p.dataset.statusLine).toBe("building");
    expect(p.dataset.phase).toBe("finished");
    act(() => root!.unmount()); host!.remove();
    expect(draw({ next: [], progress: { stages: {}, started: [], members: {} } })).toBeNull();
  });
});
