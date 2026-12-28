// T570: who has each card now (core/board/holder.mjs holderOf, holdersFor, holderWords), each state and its red rule,
// and the card's story (cardStory, verdictOf).
import { describe, expect, it } from "vitest";
import { cardStory, holderOf, holdersFor, holderWords, MEMBER_LATE, PM_LATE, usualChecksMin, verdictOf } from "../core/board/holder.mjs";

const T0 = Date.parse("2026-12-06T12:00:00.000Z");
const ago = (min: number) => new Date(T0 - min * 60_000).toISOString();
const plain = (t?: string) => t?.replace(/\u00a0/g, " ");
/** The holder's line for these facts, at T0, as the card reads it: [text, red]. */
const line = (code: string, f: Parameters<typeof holderOf>[1]) => { const w = holderWords(holderOf(code, f), T0); return w && [plain(w.text), w.red]; };

describe("holderOf: each state", () => {
  it("member building: who and how long it has had the card", () => {
    expect(line("T5", { stage: { stage: "building", who: "eng2" }, started: ago(12), w: { state: "active" } })).toEqual(["eng2 building · 12 min", false]);
  });
  it("built outside the pool: the session's whole name (T852)", () => {
    expect(line("T5", { stage: { stage: "building", who: "night session", outside: true }, started: ago(12) })).toEqual(["night session building · 12 min", false]);
  });
  it("built outside the pool and reviewed: its session's, never the PM's, and never late (T852)", () => {
    const over = { stage: { stage: "review", who: "night session", outside: true }, fact: { doneAt: ago(180), reviewed: ago(180) }, started: ago(300) };
    expect(line("T5", over)).toEqual(["With night session · 3 h", false]);
    expect(holderOf("T5", over as never)).toEqual({ kind: "member", who: "night session", lead: "With night session", at: ago(180) });
  });
  it("a sent-back card counts from the send-back", () => {
    expect(line("T5", { stage: { stage: "building", who: "eng2", since: ago(3) }, started: ago(90) })).toEqual(["eng2 building · 3 min", false]);
  });
  it("review not started: from the member's done, with no look or decide yet", () => {
    expect(line("T5", { stage: { stage: "review", who: "eng2" }, fact: { doneAt: ago(5) }, started: ago(60) })).toEqual(["PM · review not started · 5 min", false]);
  });
  it("review not started falls back to the member's latest done line", () => {
    expect(line("T5", { stage: { stage: "review", who: "eng2" }, fact: {}, line: { kind: "done", at: ago(4) } })).toEqual(["PM · review not started · 4 min", false]);
  });
  it("checks running: from the suite's start at the PR's head", () => {
    const pr = { head: "abc", opened: ago(10), suite: { head: "abc", at: ago(3) } };
    expect(line("T5", { stage: { stage: "checks", who: "eng2", checks: { state: "running" } }, fact: { at: ago(3) }, pr, usualChecks: 4 })).toEqual(["Checks running · 3 min", false]);
  });
  it("checks passed is the PM's again, from the done; failed says so", () => {
    expect(line("T5", { stage: { stage: "checks", checks: { state: "passed" } }, fact: { at: ago(1) }, line: { kind: "done", at: ago(6) } })).toEqual(["PM · review not started · 6 min", false]);
    expect(line("T5", { stage: { stage: "checks", checks: { state: "failed" } }, fact: { at: ago(2) } })).toEqual(["PM · checks failed · 2 min", false]);
  });
  it("waiting on you: a look or a decide naming it", () => {
    expect(line("T5", { stage: { stage: "you" }, fact: { item: { kind: "look", at: ago(20) } } })).toEqual(["Waiting on you · look · 20 min", false]);
    expect(line("T5", { stage: { stage: "you" }, fact: { item: { kind: "decide", at: ago(2) } } })).toEqual(["Waiting on you · decide · 2 min", false]);
  });
  it("waiting on you: an open item naming its member's card says the item's kind (Decide, Run, Look), a prompt says permission", () => {
    const f = (wait: object) => line("T5", { stage: { stage: "building", who: "eng2" }, wait: { kind: "you", at: ago(3), ...wait } })![0];
    expect(f({ id: "D-T5", item: "Decide:D-T5" })).toBe("Waiting on you · decide · 3 min");
    expect(f({ id: "R-T5cap", item: "Run:R-T5cap" })).toBe("Waiting on you · run · 3 min");
    expect(f({ id: "L-T5", item: "Look:L-T5" })).toBe("Waiting on you · look · 3 min");
    expect(f({ text: "A permission prompt in its window" })).toBe("Waiting on you · permission · 3 min");
  });
  it("waiting on you: its member's question past the PM's 15 minutes; the PM's before", () => {
    expect(line("T5", { stage: { stage: "building", who: "eng2" }, wait: { kind: "question", to: "you", at: ago(30) } })).toEqual(["Waiting on you · question · 30 min", false]);
    expect(line("T5", { stage: { stage: "building", who: "eng2" }, wait: { kind: "question", to: "the PM", at: ago(5) } })).toEqual(["eng2 waiting on PM · 5 min", false]);
  });
  it("landing: the round's suite against its usual time", () => {
    const landing = { state: "running", cards: ["T4", "T5"], at: ago(4), about: 9 * 60 };
    expect(line("T5", { stage: { stage: "landing" }, landing })).toEqual(["Landing · suite 4 of 9 min", false]);
  });
  it("landing: queued for the next round, or sent back by it", () => {
    expect(line("T5", { stage: { stage: "landing" }, held: [{ codes: ["T5"], at: ago(2), waiting: { on: "pc", since: ago(2) } }] })).toEqual(["Landing · waiting for the PC · 2 min", false]);
    expect(line("T5", { stage: { stage: "landing" }, held: [{ id: "T5", at: ago(2) }] })).toEqual(["In landing queue · 2 min", false]);
    for (const [on, says] of [["checks", "checks"], ["laptop", "the laptop"], ["checkout", "the main checkout"], ["landing", "its landing"]])
      expect(line("T5", { stage: { stage: "landing" }, held: [{ codes: ["T5"], at: ago(2), waiting: { on, since: ago(2) } }] })).toEqual([`Landing · waiting for ${says} · 2 min`, false]); // T582
    expect(line("T5", { stage: { stage: "review" }, held: [{ codes: ["T5"], at: ago(9), back: { why: "2 tests failed", at: ago(1) } }] })).toEqual(["PM · landing failed · 1 min", false]);
  });
  it("held: the hold's reason, shortened", () => {
    expect(line("T5", { stage: { stage: "building", who: "eng2" }, wait: { kind: "parked", text: "waits for the designer's pick on the colours" } })).toEqual(["Held · waits for the designer's pick on the colours", false]);
    const long = "x".repeat(100);
    expect(plain(holderWords(holderOf("T5", { stage: { stage: "building", who: "eng2" }, wait: { kind: "project", text: long } }), T0)!.text)).toBe(`Held · ${"x".repeat(59)}…`);
  });
  it("a member's hold or question to you holds only the card it's building, not its In review ones (T574)", () => {
    const parked = { kind: "parked", text: "waits for the pick", at: ago(5) };
    const asks = { kind: "question", to: "you", at: ago(30) };
    const review = { stage: { stage: "review", who: "eng2" }, fact: { doneAt: ago(8) } };
    expect(line("T4", { ...review, wait: parked })).toEqual(["PM · review not started · 8 min", false]);
    expect(line("T4", { ...review, wait: asks })).toEqual(["PM · review not started · 8 min", false]);
    expect(line("T4", { ...review, wait: { kind: "you", at: ago(3), text: "A permission prompt" } })).toEqual(["PM · review not started · 8 min", false]);
    expect(line("T4", { stage: { stage: "checks", who: "eng2", checks: { state: "passed" } }, fact: { doneAt: ago(8) }, wait: parked })).toEqual(["PM · review not started · 8 min", false]);
    // the card being built still carries them
    expect(line("T5", { stage: { stage: "building", who: "eng2" }, wait: parked })).toEqual(["Held · waits for the pick · 5 min", false]);
    expect(line("T5", { stage: { stage: "building", who: "eng2" }, wait: asks })).toEqual(["Waiting on you · question · 30 min", false]);
  });
  it("holdersFor: one member, one card building and one In review: only the building card is held (T574)", () => {
    const hs = holdersFor({
      progress: { stages: { T4: { stage: "review", who: "eng2" }, T5: { stage: "building", who: "eng2" } }, facts: { T4: { doneAt: ago(8) } } },
      waiting: { eng2: { kind: "parked", text: "waits for the pick", at: ago(5) } },
    });
    expect(plain(holderWords(hs.T4, T0)!.text)).toBe("PM · review not started · 8 min");
    expect(plain(holderWords(hs.T5, T0)!.text)).toBe("Held · waits for the pick · 5 min");
  });
  it("a stacked card is still its member's to build (waitsOf's \"card\": it merges after its base, not held)", () => {
    expect(line("T5", { stage: { stage: "building", who: "eng2" }, started: ago(30), wait: { kind: "card", branch: "t4-x", text: "Stacked on t4-x: merges after it" } })).toEqual(["eng2 building · 30 min", false]);
  });
  it("blocked is red at once", () => {
    expect(line("T5", { stage: { stage: "building", who: "eng2" }, wait: { kind: "blocked", text: "no PC", at: ago(1) } })).toEqual(["eng2 blocked · no PC · 1 min", true]);
  });
  it("no holder for queued, briefed or merged cards", () => {
    for (const stage of ["queued", "briefed", "merged"]) expect(holderOf("T5", { stage: { stage } })).toBeNull();
    expect(holderOf("T5", {})).toBeNull();
  });
});

describe("holderOf: why a card waits, is blocked or stopped, in a few words (T902)", () => {
  const building = { stage: "building", who: "eng3" };
  const says = (wait: object | null, more: object = {}) => line("T5", { stage: building, started: ago(40), wait: wait as never, ...more });
  it("a question to the PM: its first clause, plain for its first 15 minutes, also when its run ended by asking (T881)", () => {
    const asks = (min: number) => ({ kind: "question", to: "the PM", at: ago(min), text: "T881 should the hunt cover the old captures as well, or only this week's?" });
    expect(says(asks(3), { w: { state: "stopped", alive: false, lastSeen: ago(3) } })).toEqual(["eng3 waiting on PM · should the hunt cover the old captures as well · 3 min", false]);
    expect(says(asks(MEMBER_LATE))![1]).toBe(false);
    expect(says({ ...asks(3), text: "Yes, but which port?" })![0]).toBe("eng3 waiting on PM · Yes, but which port? · 3 min");
    expect(says({ ...asks(3), text: "x".repeat(100) })![0]).toBe(`eng3 waiting on PM · ${"x".repeat(59)}… · 3 min`);
  });
  it("a question to the designer, as before", () => {
    expect(says({ kind: "question", to: "you", at: ago(20), text: "which layout?" })).toEqual(["Waiting on you · question · 20 min", false]);
  });
  it("a blocker: its first clause, red", () => {
    expect(says({ kind: "blocked", at: ago(2), text: "the PC is down, so its browser check can't run" })).toEqual(["eng3 blocked · the PC is down · 2 min", true]);
    expect(says({ kind: "blocked", at: ago(2), text: "the capture job was refused; it needs a slot" })).toEqual(["eng3 blocked · the capture job was refused · 2 min", true]);
  });
  it("a usage limit: stopped by it, red; a blocker that only names a limit isn't one", () => {
    for (const text of ["Codex reports its Weekly (7-day) limit is used up (100%): no Codex run starts until it resets, Mon, Dec 21, 4:06 pm.",
      "T5 Codex run ended without done (exit 1: You've hit your usage limit. Try again at 6:15 PM.).",
      "Codex asked to finish, but its run then ended badly (exit 1: You've hit your usage limit.), so nothing was committed."])
      expect(says({ kind: "blocked", at: ago(8), text })).toEqual(["eng3 stopped · hit its usage limit · 8 min", true]);
    for (const text of ["the 'usage limit reached' test fails here", "T5 Codex run ended without done (exit 1). The test expects: You've hit your usage limit."])
      expect(says({ kind: "blocked", at: ago(8), text })![0]).toMatch(/^eng3 blocked · /);
    expect(says({ kind: "blocked", at: ago(8), text: "the frame is over the 1 ms limit" })![0]).toBe("eng3 blocked · the frame is over the 1 ms limit · 8 min");
  });
  it("a session that ended with nothing recorded: reason unknown, red; not once the member has written since the snapshot (T881)", () => {
    const f = (at: number, seen?: string) => says(null, { w: { state: "stopped", alive: false, lastSeen: ago(6) }, line: { kind: "progress", at: ago(at) }, seen });
    expect(f(9, ago(4))).toEqual(["eng3 stopped · reason unknown · 6 min", true]);
    expect(f(1, ago(4))).toEqual(["eng3 building · 40 min", false]);
    expect(f(1)).toEqual(["eng3 stopped · reason unknown · 6 min", true]); // a snapshot with no time
    const hs = (at: number) => holdersFor({ progress: { stages: { T5: building } }, watch: { at: ago(4), people: { eng3: { state: "stopped", lastSeen: ago(6) } } }, inbox: { eng3: { kind: "answer", at: ago(at) } } });
    expect([hs(9).T5.lead, hs(2).T5.lead]).toEqual(["eng3 stopped · reason unknown", "eng3 building"]);
  });
  it("the same words on the one card in review of a member building nothing (T559)", () => {
    const review = { stage: { stage: "review", who: "eng3" }, fallback: true };
    expect(line("T5", { ...review, wait: { kind: "question", to: "the PM", at: ago(4), text: "which name should it have?" } })).toEqual(["eng3 waiting on PM · which name should it have? · 4 min", false]);
    expect(line("T5", { ...review, wait: { kind: "blocked", at: ago(4), text: "Codex reports its Weekly (7-day) limit is used up (100%): no Codex run starts until it resets." } })).toEqual(["eng3 stopped · hit its usage limit · 4 min", true]);
  });
});

describe("holderOf: the red rules", () => {
  it("the PM past 20 minutes", () => {
    const f = (min: number) => line("T5", { stage: { stage: "review" }, fact: { doneAt: ago(min) } });
    expect(f(PM_LATE)).toEqual(["PM · review not started · 20 min", false]);
    expect(f(PM_LATE + 1)).toEqual(["PM · review not started · 21 min", true]);
  });
  it("a member silent past 15 minutes (the watchdog's silent alarm), unless its PC job is running; or its Claude stopped", () => {
    const f = (w: object) => line("T5", { stage: { stage: "building", who: "eng2" }, started: ago(40), w });
    expect(f({ state: "quiet" })![1]).toBe(false);
    expect(f({ state: "silent" })![1]).toBe(true);
    expect(f({ state: "silent", busy: true })![1]).toBe(false);
    expect(f({ state: "stopped" })![1]).toBe(true);
  });
  it("a member whose session ended with the card still building says so, red", () => {
    const f = (w: object) => line("T5", { stage: { stage: "building", who: "eng4" }, started: ago(40), w });
    expect(f({ state: "stopped" })).toEqual(["eng4 stopped · reason unknown · 40 min", true]);
    expect(f({ state: "done", alive: false })).toEqual(["eng4 stopped · reason unknown · 40 min", true]);
    expect(f({ state: "active", alive: true })).toEqual(["eng4 building · 40 min", false]);
  });
  it("a stopped member's age counts from its session's end (watch.json lastSeen, as the status line reads it), not the stage's start (T574)", () => {
    const f = (w: object) => line("T5", { stage: { stage: "building", who: "eng4", since: ago(300) }, started: ago(400), w });
    expect(f({ state: "stopped", alive: false, lastSeen: ago(180) })).toEqual(["eng4 stopped · reason unknown · 3 h", true]);
    // no lastSeen: from the stage's start, as before
    expect(f({ state: "stopped" })).toEqual(["eng4 stopped · reason unknown · 5 h", true]);
  });
  it("a question with the PM past 15 minutes", () => {
    const f = (min: number) => line("T5", { stage: { stage: "building", who: "eng2" }, wait: { kind: "question", to: "the PM", at: ago(min) } })![1];
    expect(f(MEMBER_LATE)).toBe(false);
    expect(f(MEMBER_LATE + 1)).toBe(true);
  });
  it("checks past twice their usual time", () => {
    const f = (min: number) => line("T5", { stage: { stage: "checks", checks: { state: "running" } }, fact: { at: ago(min) }, usualChecks: 5 })![1];
    expect(f(10)).toBe(false);
    expect(f(11)).toBe(true);
    // no usual time: never red
    expect(line("T5", { stage: { stage: "checks" }, fact: { at: ago(500) } })![1]).toBe(false);
  });
  it("landing past twice its usual time", () => {
    const f = (min: number) => line("T5", { stage: { stage: "landing" }, landing: { state: "running", cards: ["T5"], at: ago(min), about: 4 * 60 } })!;
    expect(f(8)).toEqual(["Landing · suite 8 of 4 min", false]);
    expect(f(9)).toEqual(["Landing · suite 9 of 4 min", true]);
  });
  it("the age ticks: the same holder turns red later", () => {
    const h = holderOf("T5", { stage: { stage: "review" }, fact: { doneAt: ago(10) } });
    expect(holderWords(h, T0)!.red).toBe(false);
    expect(holderWords(h, T0 + 11 * 60_000)!.red).toBe(true);
  });
});

describe("holdersFor and the usual checks time", () => {
  it("the median of the latest PRs' start-to-pass", () => {
    const pr = (opened: number, start: number, pass: number) => ({ opened: ago(opened), head: "h", suite: { head: "h", at: ago(start) }, checks: { passedAt: ago(pass) } });
    expect(usualChecksMin({ a: pr(50, 40, 36), b: pr(40, 30, 24), c: pr(30, 20, 18) })).toBe(4);
    expect(usualChecksMin({})).toBeNull();
  });
  it("one holder per card past queued, its member's wait and watch read by name", () => {
    const hs = holdersFor({
      progress: {
        stages: { T1: { stage: "queued" }, T2: { stage: "building", who: "eng4" }, T3: { stage: "review", who: "eng5" }, T4: { stage: "checks", who: "eng6", checks: { state: "running" } } },
        facts: { T3: { doneAt: ago(25) }, T4: { at: ago(2) } },
        started: [{ id: "T2", at: ago(7) }, { id: "T3", at: ago(60) }, { id: "T4", at: ago(80) }],
      },
      watch: { people: { eng4: { state: "silent" } } },
      prs: { "t4-x": { state: "open", codes: ["T4"], head: "h", opened: ago(2), suite: { head: "h", at: ago(2) } } },
    });
    expect(Object.keys(hs)).toEqual(["T2", "T3", "T4"]);
    const w = (c: string) => { const x = holderWords(hs[c], T0)!; return [plain(x.text), x.red]; };
    expect(w("T2")).toEqual(["eng4 building · 7 min", true]);
    expect(w("T3")).toEqual(["PM · review not started · 25 min", true]);
    expect(w("T4")).toEqual(["Checks running · 2 min", false]);
  });
});

describe("the card's story", () => {
  it("newest first, from its history, progress lines, reviews and PR", () => {
    const story = cardStory({
      history: [
        { at: ago(60), kind: "filed", text: "the words" },
        { at: ago(50), kind: "taken", text: "" },
        { at: ago(49), kind: "started", text: "eng4", who: "eng4" },
        { at: ago(20), kind: "done", text: "eng4: T5 holder line on t5-x", who: "eng4" },
        { at: ago(15), kind: "back", text: "to eng4: fix the red rule", who: "eng4" },
        { at: ago(3), kind: "decide", text: "Merge T5?: Merge" },
      ],
      progress: [{ at: ago(30), text: "T5 step 1: the function" }, { at: ago(49), text: "T5 started" }],
      reviews: [{ at: ago(16), name: "T5-review.md", verdict: "send back" }],
      pr: { number: 9, head: "h", opened: ago(19), suite: { head: "h", state: "green", at: ago(18), ended: ago(12) }, checks: { head: "h", state: "pass", passedAt: ago(11) } },
    });
    expect(story.map(l => l.text)).toEqual([
      "You answered: Merge T5?: Merge",
      "Checks passed",
      "Tests passed on the PC",
      "PM sent it back to eng4: fix the red rule",
      "Review: send back (T5-review.md)",
      "Tests started on the PC",
      "PR #9 opened",
      "Reported done: T5 holder line on t5-x",
      "T5 step 1: the function",
      "eng4 started",
      "Taken",
    ]);
    expect(story[0]!.by).toBe("you");
  });
  it("failed checks name the failures", () => {
    const story = cardStory({ pr: { number: 2, head: "h", checks: { head: "h", state: "fail", failedAt: ago(1), failed: [{ name: "CodeRabbit" }] } } });
    expect(story.map(l => l.text)).toEqual(["Checks failed: CodeRabbit"]);
  });
  it("a review file's verdict: its Verdict line, else its pass or send-back words", () => {
    expect(verdictOf("# T571 review\n\nVerdict: pass on the brief; sent back for two defects.")).toBe("pass on the brief; sent back for two defects.");
    expect(verdictOf("# T562 review 1 (Opus reviewer) at 92ae3f5b — send back\n\nDefects:")).toBe("send back");
    expect(verdictOf("# T554 review\n\nDiff-only Sonnet reviewer (S route). PASS, no defects.")).toBe("PASS, no defects.");
    expect(verdictOf("# notes\n\nnothing")).toBe("");
  });
});
