// T535: the board's ideas (core/board/ideas.mjs), read from the Brainstorms, notes and studies where they lie: each
// idea's state, cards, track, badge and events; cardIdea; inReview; doneGroups.
import { describe, expect, it } from "vitest";
import { ideasOf, DONE_SHOWN } from "../core/board/ideas.mjs";

const T0 = Date.parse("2026-12-06T12:00:00.000Z");
const ago = (min: number) => new Date(T0 - min * 60_000).toISOString();
type Parts = Parameters<typeof ideasOf>[0];
const brainstorm = (id: string, over: Record<string, unknown> = {}) => ({ id, at: ago(600), text: `Idea ${id}\nmore words`, brainstorm: true, answer: { at: ago(599), text: "an answer" }, ...over });
const read = (f: Parts) => ideasOf(f, T0);
const idea = (f: Parts, id: string) => { const i = read(f).ideas.find(x => x.id === id); if (!i) throw new Error(`no idea ${id}`); return i; };
const completed = (lines: { text: string; release: string | null }[], releases = [{ tag: "v0.36.0", date: "2026-12-04" }]) => ({ lines, releases });

describe("unread (T633): the PM's last answer in an idea's chat not opened", () => {
  const followUp = (answered: boolean) => ({ thread: [{ id: "Q2", at: ago(500), text: "and?", followUp: "Q1", ...(answered ? { answer: { at: ago(499), text: "yes" } } : {}) }] });
  it("an answered Brainstorm not read is unread; read, it isn't", () => {
    expect(idea({ questions: [brainstorm("Q1")] }, "Q1").unread).toBe(true);
    expect(idea({ questions: [brainstorm("Q1", { read: ago(300) })] }, "Q1").unread).toBeUndefined();
  });
  it("its last turn decides: a response waiting on the PM isn't unread; the answer to it is", () => {
    // the response cleared `read` (addFollowUp); while it waits there is nothing new to read
    expect(idea({ questions: [brainstorm("Q1", followUp(false))] }, "Q1").unread).toBeUndefined();
    expect(idea({ questions: [brainstorm("Q1", followUp(true))] }, "Q1").unread).toBe(true);
    expect(idea({ questions: [brainstorm("Q1", { ...followUp(true), read: ago(400) })] }, "Q1").unread).toBeUndefined();
  });
  it("a Make turn's answer is no message to read", () => {
    const q = brainstorm("Q1", { read: ago(550), thread: [{ id: "Q2", at: ago(500), text: "make", followUp: "Q1", makeTask: "Q1", answer: { at: ago(499), text: "a card" } }] });
    expect(idea({ questions: [q] }, "Q1").unread).toBeUndefined();
  });
  it("only an Active idea: a first message with no answer, a Done or a Parked one has no dot", () => {
    expect(idea({ questions: [brainstorm("Q1", { answer: undefined })] }, "Q1").unread).toBeUndefined();
    expect(idea({ questions: [brainstorm("Q1", { archived: ago(10) })] }, "Q1").unread).toBeUndefined();
    expect(idea({ questions: [brainstorm("Q1")], marks: { Q1: { parked: { at: ago(5), reason: "later" } } } }, "Q1").unread).toBeUndefined();
  });
});

describe("which things are ideas", () => {
  it.each([
    [{ on: "conflict", files: ["app.ts"] }, "main conflict · app.ts"],
    [{ on: "release", versions: ["v0.53.0"] }, "waits for v0.53.0 to be released"],
  ])("includes the wait once on standalone review lines for %j", (waiting, words) => {
    const progress = { stages: { T5: { stage: "landing" } }, facts: { T5: { waiting } } };
    const f = { questions: [brainstorm("Q1")], taken: [{ id: "T5", text: "the card", question: "Q1", at: ago(30) }], progress };
    const line = `Approved · landing · ${words}`;
    expect(read(f).inReview[0].line).toBe(line);
    expect(idea(f, "Q1").track["In review"]?.[0].line).toBe(line);
  });
  it("an open Brainstorm is Active, talking, with its chat on the track", () => {
    const i = idea({ questions: [brainstorm("Q1", { thread: [{ id: "Q2", at: ago(500), text: "and?", followUp: "Q1", answer: { at: ago(499), text: "yes" } }] })] }, "Q1");
    expect(i).toMatchObject({ state: "active", from: "brainstorm", title: "Idea Q1", badge: "Talking", cards: [], messages: 4, at: ago(499) });
    expect(i.track).toEqual({ Talk: [{ text: "This chat", line: "4 messages" }] });
    expect(i.events).toEqual([]);
  });
  it("a Make turn is not a message", () => {
    const i = idea({ questions: [brainstorm("Q1", { thread: [{ id: "Q2", at: ago(500), text: "make", followUp: "Q1", makeTask: "Q1", answer: { at: ago(499), text: "a card" } }] })] }, "Q1");
    expect(i.messages).toBe(2);
  });
  it("a closed Brainstorm is Done, its conclusion's first line the reason; an archived one Done with none", () => {
    const f = { questions: [brainstorm("Q1", { closed: ago(10), archived: ago(10), conclusion: { text: "Go with the rail\nand notes", at: ago(10) } }), brainstorm("Q3", { archived: ago(5) })] };
    expect(idea(f, "Q1")).toMatchObject({ state: "done", reason: "Go with the rail" });
    expect(idea(f, "Q1").badge).toBeUndefined();
    expect(idea(f, "Q3").state).toBe("done");
    expect(idea(f, "Q3").reason).toBeUndefined();
  });
  it("a question asked before questions were features (T639) is a Done idea that claims no card", () => {
    const r = read({ questions: [{ id: "Q9", at: ago(5), text: "what time is it", task: "T9" }], next: [{ id: "T9", at: ago(4), text: "a fix" }] });
    expect(r.ideas).toMatchObject([{ id: "Q9", from: "question", state: "done", cards: [] }]);
    expect(r.cardIdea).toEqual({});
  });
  it("a To do note no Brainstorm made is Parked, saved for later, under its own number", () => {
    const i = idea({ todo: [{ id: "T7", at: ago(50), text: "A thought\nwith more" }] }, "T7");
    expect(i).toMatchObject({ state: "parked", from: "todo", reason: "saved for later", title: "A thought", cards: [], track: {} });
  });
  it("a note a Brainstorm made is that idea's card, and (T661) its own Parked row too, marked as the idea's", () => {
    const f = { questions: [brainstorm("Q1", { ideas: ["T7"] })], todo: [{ id: "T7", at: ago(50), text: "A thought" }, { id: "T8", at: ago(40), text: "By its question", question: "Q1" }] };
    const r = read(f);
    expect(r.ideas.map(i => [i.id, i.state, i.of])).toEqual([["Q1", "active", undefined], ["T8", "parked", "Q1"], ["T7", "parked", "Q1"]]);
    expect(r.cardIdea).toEqual({ T7: "Q1", T8: "Q1" });
    expect(r.ideas[0]!.track.Cards).toEqual([
      { text: "T7 · A thought", line: "saved for later", open: { kind: "card", id: "T7" } },
      { text: "T8 · By its question", line: "saved for later", open: { kind: "card", id: "T8" } },
    ]);
  });
  it("a card a thread's response made is the Brainstorm's", () => {
    const f = { questions: [brainstorm("Q1", { thread: [{ id: "Q2", at: ago(9), text: "r", followUp: "Q1", tasks: ["T5"] }] })], next: [{ id: "T5", at: ago(8), text: "Build it" }] };
    expect(read(f).cardIdea).toEqual({ T5: "Q1" });
  });
  it("a study is Parked while open, Done once decided or archived, its page its doc", () => {
    const s = (name: string, over = {}) => ({ name, title: `Study ${name}`, at: ago(100), path: "/p", url: `http://x/${name}/`, ...over });
    const f = { studies: [s("a", { note: "what it found" })], studiesDecided: [s("b", { decided: { how: "drop", at: ago(5), words: "too slow to read" } }), s("c", { decided: { how: "go", at: ago(6) } })], studiesArchived: [s("d", { archived: ago(3) })] };
    expect(idea(f, "study:a")).toMatchObject({ state: "parked", from: "study", reason: "what it found", doc: "http://x/a/", title: "Study a" });
    expect(idea(f, "study:b")).toMatchObject({ state: "done", dropped: true, reason: "too slow to read" });
    expect(idea(f, "study:c")).toMatchObject({ state: "done" });
    expect(idea(f, "study:c").dropped).toBeUndefined();
    expect(idea(f, "study:d")).toMatchObject({ state: "done", reason: "archived" });
  });
  it("a study a Brainstorm's card wrote is that idea's, not its own", () => {
    const f = { questions: [brainstorm("Q1", { studies: ["T5"] })], taken: [{ id: "T5", at: ago(90), text: "Study it", closed: ago(10) }], studies: [{ name: "t5-x", title: "X", card: "T5", at: ago(20), path: "/p", url: "u" }] };
    expect(read(f).ideas.map(i => i.id)).toEqual(["Q1"]);
  });
});

describe("a card belongs to one idea", () => {
  it("a study under a chat is on it with all that came out of it, however many steps down (T1026)", () => {
    const f = { questions: [brainstorm("Q1", { study: "T1" })], taken: [{ id: "T1", text: "a study", at: ago(90) }, { id: "T2", text: "a fix", from: "T1", at: ago(80) }, { id: "T3", text: "a study of the fix", from: "T2", at: ago(70) }], studies: [{ name: "one", card: "T1", title: "One", at: ago(60), url: "u" }, { name: "two", card: "T3", title: "Two", at: ago(50), url: "u" }] } as Parts;
    expect(read(f).ideas.map(i => i.id)).toEqual(["Q1"]);
    expect(idea(f, "Q1").cards).toEqual(["T1", "T2", "T3"]);
  });
  it("the oldest idea that names it; a quick fix has none", () => {
    const f = { questions: [brainstorm("Q1", { tasks: ["T5"] }), brainstorm("Q3", { tasks: ["T5", "T6"] })], next: [{ id: "T5", at: ago(8), text: "Shared" }, { id: "T6", at: ago(7), text: "Its own" }, { id: "T9", at: ago(6), text: "A quick fix" }] };
    const r = read(f);
    expect(r.cardIdea).toEqual({ T5: "Q1", T6: "Q3" });
    expect(r.ideas.find(i => i.id === "Q1")!.cards).toEqual(["T5"]);
    expect(r.ideas.find(i => i.id === "Q3")!.cards).toEqual(["T6"]);
    expect("T9" in r.cardIdea).toBe(false);
  });
});

describe("the track and the badge", () => {
  const withCard = (stage: string, over: Partial<Parts> = {}, facts = {}): Parts => ({
    questions: [brainstorm("Q1", { tasks: ["T5"] })], taken: [{ id: "T5", at: ago(60), text: "Build the rail\nits brief" }],
    progress: { stages: { T5: { stage, who: "eng2" } }, started: [{ id: "T5", text: "Build the rail", at: ago(60) }], members: { eng2: ["T5"] }, facts: { T5: facts } }, ...over,
  });
  it("Queued: a card in the queue", () => {
    const i = idea({ questions: [brainstorm("Q1", { tasks: ["T5"] })], next: [{ id: "T5", at: ago(8), text: "Build the rail" }] }, "Q1");
    expect(i.badge).toBe("Building 0 of 1");
    expect(i.track.Cards).toEqual([{ text: "T5 · Build the rail", line: "queued", open: { kind: "card", id: "T5" } }]);
  });
  it("Building: its T510 line", () => {
    const i = idea(withCard("building", {}, { last: { text: "T5 step 2: the face, its tests", at: ago(4) } }), "Q1");
    expect(i.badge).toBe("Building 0 of 1");
    expect(i.track.Build).toEqual([{ text: "T5 · Build the rail", line: "eng2 · step 2: the face · 4 min ago", open: { kind: "card", id: "T5" } }]);
    expect(i.track.Cards).toBeUndefined();
  });
  it("In review: its line; a look naming it waits on you and opens the look", () => {
    const f = withCard("review", {}, { doneAt: ago(3) });
    expect(idea(f, "Q1")).toMatchObject({ badge: "Building 0 of 1", track: { "In review": [{ text: "T5 · Build the rail", line: "Waiting for review · 3 min", open: { kind: "card", id: "T5" } }] } });
    expect(idea(f, "Q1").you).toBeUndefined();
    const look = withCard("you", { queue: { decide: [], look: [{ id: "L-T5", title: "The rail (T5)", what: "see it" }] } }, { item: { kind: "look", at: ago(20) } });
    const i = idea(look, "Q1");
    expect(i).toMatchObject({ badge: "Needs you: a look", you: true });
    expect(i.track["In review"]).toEqual([{ text: "T5 · Build the rail", line: "Look · waiting on you · 20 min", open: { kind: "look", id: "L-T5" }, you: true }]);
    expect(read(look).inReview).toEqual([{ id: "T5", text: "Build the rail", line: "Look · waiting on you · 20 min", who: "eng2", you: true }]);
  });
  it("a decide naming it: Decide needs you; an answered one no longer waits", () => {
    const f = withCard("you", { queue: { look: [], decide: [{ id: "D-T5merge", title: "Merge T5", q: "merge?" }] } }, { item: { kind: "decide", at: ago(2) } });
    expect(idea(f, "Q1")).toMatchObject({ badge: "Needs you: a decide", you: true });
    const answered = idea({ ...f, answers: { "D-T5merge": "Merge" } }, "Q1");
    expect(answered.you).toBeUndefined();
    expect(answered.badge).toBe("Building 0 of 1");
    expect(answered.events.map(e => e.text)).toContain("Decide: Merge");
  });
  it("a review running outranks Building; a finished one says its cost", () => {
    const reviews = [{ id: "Q1-R1", at: ago(40), cap: 4, answer: { at: ago(30), text: "r", cost: 0.84, ms: 1 } }, { id: "Q1-R2", at: ago(3), cap: 4, running: true }];
    const f = withCard("building");
    f.questions = [brainstorm("Q1", { tasks: ["T5"], reviews })];
    const i = idea(f, "Q1");
    expect(i.badge).toBe("Fable review running");
    expect(i.track.Review).toEqual([
      { text: "Fable review", open: { kind: "review", id: "Q1-R1" }, line: "done · $0.84" },
      { text: "Fable review", open: { kind: "review", id: "Q1-R2" }, line: "running · 3 min" },
    ]);
  });
  it("Concept: the file's name with draft, saved, updated", () => {
    const concepts = [
      { id: "Q5", at: ago(50), draft: { at: ago(49), text: "# Rail" }, slug: "the-rail" },
      { id: "Q6", at: ago(40), draft: { at: ago(39), text: "# Rail" }, slug: "the-rail", save: { slug: "the-rail", at: ago(38), saved: { at: ago(37), rel: "knowledge/the-rail.md" } } },
      { id: "Q7", at: ago(30), draft: { at: ago(29), text: "# Rail" }, slug: "the-rail", save: { slug: "the-rail", at: ago(28), saved: { at: ago(27), rel: "knowledge/the-rail.md" } } },
    ];
    const i = idea({ questions: [brainstorm("Q1", { concepts })] }, "Q1");
    expect(i.track.Concept!.map(c => [c.text, c.line])).toEqual([["the-rail.md", "draft"], ["the-rail.md", "saved"], ["the-rail.md", "updated"]]);
    expect(i.doc).toBe("knowledge/the-rail.md");
    expect(i.events.map(e => e.text)).toEqual(["Concept saved: the-rail.md", "Concept saved: the-rail.md"]);
  });
  it("Done: the release and when it shipped; an empty stage is absent", () => {
    const f = { questions: [brainstorm("Q1", { tasks: ["T5"] })], taken: [{ id: "T5", at: ago(6000), text: "Build the rail", finished: { by: "merge", at: ago(5000) } }], completed: completed([{ text: "The rail is in (T5)", release: "v0.36.0" }]) };
    const i = idea(f, "Q1");
    expect(i.track).toEqual({ Talk: [{ text: "This chat", line: "2 messages" }], Done: [{ text: "v0.36.0", line: "shipped Dec 4", open: { kind: "release", id: "v0.36.0" } }] });
    expect(i).toMatchObject({ release: "v0.36.0", state: "active", badge: "Shipped, 1 task" });
    expect(i.events.at(-1)).toEqual({ at: "2026-12-04T23:59:59.999Z", text: "T5 shipped in v0.36.0", open: { kind: "release", id: "v0.36.0" } });
  });
  it("a closed card's stale stage is not In review", () => {
    const f = withCard("review", { taken: [{ id: "T5", at: ago(60), text: "Build the rail", closed: ago(5) }] });
    // T632: closed without merging, nothing shipped: it stays as it was
    expect(idea(f, "Q1")).toMatchObject({ state: "active", badge: "Talking" });
    expect(read(f).inReview).toEqual([]);
  });
});

describe("events", () => {
  it("oldest first: queued with its @ references, taken, review started and back", () => {
    const f: Parts = {
      questions: [brainstorm("Q1", { tasks: ["T5"], reviews: [{ id: "Q1-R1", at: ago(300), cap: 4, answer: { at: ago(290), text: "r", cost: 1, ms: 1 } }] })],
      taken: [{ id: "T5", at: ago(100), text: "Build the rail @the-rail @the-rail" }],
      progress: { stages: { T5: { stage: "building", who: "eng2" } }, started: [{ id: "T5", text: "Build the rail", at: ago(100) }], members: {}, facts: {} },
    };
    expect(idea(f, "Q1").events).toEqual([
      { at: ago(300), text: "Fable review started", open: { kind: "review", id: "Q1-R1" } },
      { at: ago(290), text: "Fable review back · $1", open: { kind: "review", id: "Q1-R1" } },
      { at: ago(100), text: "T5 queued · @the-rail", open: { kind: "card", id: "T5" } },
      { at: ago(100), text: "eng2 took T5", open: { kind: "card", id: "T5" } },
    ]);
  });
});

describe("a look or decide on the idea itself (T549)", () => {
  const colour = { id: "D-Q1colour", title: "Should a stalled mixer keep its colour?", q: "keep or grey?", asked: ago(30) };
  it("a decide naming the idea's Q, by its id or in its title, marks the idea as needing you", () => {
    const f = { questions: [brainstorm("Q1"), brainstorm("Q12")], queue: { look: [], decide: [colour] } };
    expect(idea(f, "Q1")).toMatchObject({ badge: "Needs you: a decide", you: true });
    expect(idea(f, "Q1").events).toEqual([{ at: ago(30), text: "Decide asked: Should a stalled mixer keep its colour?", open: { kind: "decide", id: "D-Q1colour" }, you: true }]);
    // Q12 is another idea: "D-Q1colour" isn't its item, and nothing waits on it
    expect(idea(f, "Q12")).toMatchObject({ badge: "Talking", events: [] });
    expect(idea(f, "Q12").you).toBeUndefined();
    const titled = { questions: [brainstorm("Q1")], queue: { look: [], decide: [{ id: "D-colour", title: "Q1: keep its colour?", q: "?" }] } };
    expect(idea(titled, "Q1")).toMatchObject({ badge: "Needs you: a decide", you: true });
    // answered, it no longer waits
    expect(idea({ ...f, answers: { "D-Q1colour": "Keep its colour" } }, "Q1").you).toBeUndefined();
  });
  it("a card's look comes first; itemIdea maps each look and decide to its idea, by its Q or its card", () => {
    const f = {
      questions: [brainstorm("Q1", { tasks: ["T5"] }), brainstorm("Q3")], taken: [{ id: "T5", at: ago(400), text: "Build the rail" }],
      queue: { look: [{ id: "L-T5", title: "The rail (T5)", what: "see it" }], decide: [colour, { id: "D-Q3", title: "Bridges?", q: "?" }, { id: "D-T9m", title: "Merge: a quick fix (T9)", q: "?" }] },
      progress: { stages: { T5: { stage: "you", who: "eng1" } }, started: [], members: {}, facts: {} },
    };
    const r = read(f);
    expect(r.itemIdea).toEqual({ "L-T5": "Q1", "D-Q1colour": "Q1", "D-Q3": "Q3" });
    expect(r.ideas.find(i => i.id === "Q1")).toMatchObject({ badge: "Needs you: a look", you: true });
    expect(r.ideas.find(i => i.id === "Q3")).toMatchObject({ badge: "Needs you: a decide", you: true });
  });
  it("its event stays on the idea once the item is cleared from the queue: what decided.md kept, for the idea and its cards", () => {
    const decisions = [
      { id: "D-Q1colour", date: "2026-12-05", at: ago(2000), title: "Should a stalled mixer keep its colour?", answer: "Keep its colour", release: null },
      { id: "L-T5", date: "2026-12-06", title: "The rail (T5)", answer: "Good", release: null },
      { id: "L-T50", date: "2026-12-06", title: "Another card's look", answer: "Good", release: null },
    ];
    const f = { questions: [brainstorm("Q1", { tasks: ["T5"] })], taken: [{ id: "T5", at: ago(900), text: "Build the rail", closed: ago(10) }], completed: { lines: [], releases: [], decisions } };
    expect(idea(f, "Q1").events.filter(e => /^(Look|Decide)/.test(e.text))).toEqual([
      { at: ago(2000), text: "Decide: Should a stalled mixer keep its colour? — Keep its colour" },
      { at: "2026-12-06", text: "Look: The rail (T5) — Good" },
    ]);
    expect(idea(f, "Q1").you).toBeUndefined();
    // one that names both the idea's Q (its id) and its card (its title) is said once
    const both = { ...f, completed: { lines: [], releases: [], decisions: [] }, queue: { look: [], decide: [{ id: "D-Q1rail", title: "T5: the rail's width", q: "How wide?", asked: ago(50) }] } };
    expect(idea(both, "Q1").events.filter(e => e.text.startsWith("Decide")).map(e => e.text)).toEqual(["Decide asked: T5: the rail's width"]);
    // still on the queue (answered, not cleared yet): the queue's own two lines, not decided.md's as well
    const still = idea({ ...f, queue: { look: [], decide: [colour] }, answers: { "D-Q1colour": "Keep its colour" } }, "Q1");
    expect(still.events.filter(e => e.text.startsWith("Decide")).map(e => e.text)).toEqual(["Decide asked: Should a stalled mixer keep its colour?", "Decide: Keep its colour"]);
  });
});

describe("park, drop and pick up (the marks)", () => {
  it("a parked Brainstorm is Parked with its reason, its queued cards still its own", () => {
    const f = { questions: [brainstorm("Q1", { tasks: ["T5"] })], marks: { Q1: { parked: { at: ago(5), reason: "after the release" }, cards: [{ id: "T5", at: ago(9), text: "Build the rail" }] } } };
    const i = idea(f, "Q1");
    expect(i).toMatchObject({ state: "parked", reason: "after the release", cards: ["T5"], shelved: [{ id: "T5", text: "Build the rail" }], at: ago(5) });
    expect(i.badge).toBeUndefined();
    expect(i.track.Cards).toEqual([{ text: "T5 · Build the rail", line: "out of Queued", open: { kind: "card", id: "T5" } }]);
    expect(i.events).toEqual([{ at: ago(5), text: "Parked: after the release" }]);
  });
  it("a dropped idea is Done, dropped, with its reason: a Brainstorm and a note", () => {
    const f = { questions: [brainstorm("Q1")], todo: [{ id: "T7", at: ago(50), text: "A thought" }], marks: { Q1: { dropped: { at: ago(5), reason: "too slow to read" } }, T7: { dropped: { at: ago(4), reason: "not now" } } } };
    expect(idea(f, "Q1")).toMatchObject({ state: "done", dropped: true, reason: "too slow to read" });
    expect(idea(f, "T7")).toMatchObject({ state: "done", dropped: true, reason: "not now" });
  });
  it("picked up, it is Active again and says so, its cards offered back, not queued", () => {
    const i = idea({ questions: [brainstorm("Q1", { tasks: ["T5"] })], marks: { Q1: { pickedUp: ago(2), cards: [{ id: "T5", at: ago(9), text: "Build the rail" }] } } }, "Q1");
    expect(i).toMatchObject({ state: "active", badge: "Talking", shelved: [{ id: "T5", text: "Build the rail" }] });
    expect(i.events).toEqual([{ at: ago(2), text: "Picked up" }]);
  });
});

describe("a Done idea reopened", () => {
  const done = (cards: string[]) => brainstorm("Q1", { tasks: cards, closed: ago(500), archived: ago(500), conclusion: { text: "Shipped it", at: ago(500) } });
  const shippedCard = { id: "T5", at: ago(900), text: "Build the rail", finished: { by: "merge", at: ago(800) } };
  it("is Active again while a card of it is open, and Done once that card is", () => {
    const f: Parts = {
      questions: [done(["T5", "T8"])], taken: [shippedCard, { id: "T8", at: ago(30), text: "Fix the rail's edge" }],
      completed: completed([{ text: "The rail is in (T5)", release: "v0.36.0" }]),
      progress: { stages: { T8: { stage: "briefed" } }, started: [], members: {}, facts: {} },
    };
    expect(idea(f, "Q1")).toMatchObject({ state: "active", release: "v0.36.0", badge: "Building 1 of 2" });
    const after = { ...f, taken: [shippedCard, { id: "T8", at: ago(30), text: "Fix the rail's edge", finished: { by: "merge", at: ago(1) } }], progress: undefined };
    expect(idea(after, "Q1").state).toBe("done");
  });
  it("its badge counts the fix with what shipped, a look on the fix first; a saved note doesn't reopen it", () => {
    const base = { questions: [done(["T5", "T8"])], completed: completed([{ text: "The rail is in (T5)", release: "v0.36.0" }]) };
    expect(idea({ ...base, taken: [shippedCard], next: [{ id: "T8", at: ago(3), text: "Fix" }] }, "Q1").badge).toBe("Building 1 of 2");
    const look = { ...base, taken: [shippedCard, { id: "T8", at: ago(30), text: "Fix" }], queue: { decide: [], look: [{ id: "L-T8", title: "The fix (T8)", what: "see" }] },
      progress: { stages: { T8: { stage: "you", who: "eng1" } }, started: [], members: {}, facts: {} } };
    expect(idea(look, "Q1")).toMatchObject({ state: "active", badge: "Needs you: a look", you: true });
    expect(idea({ ...base, taken: [shippedCard], todo: [{ id: "T8", at: ago(3), text: "Fix" }] }, "Q1").state).toBe("done");
  });
});

describe("many ideas", () => {
  it("60 ideas in order: Active (the ones waiting on you, then the newest), then Parked, then Done, each newest first", () => {
    const questions = Array.from({ length: 30 }, (_, i) => ({ ...brainstorm(`Q${100 + i}`), at: ago(100 - i), ...(i < 5 ? { archived: ago(50 - i) } : {}) }));
    const todo = Array.from({ length: 20 }, (_, i) => ({ id: `T${200 + i}`, at: ago(i + 1), text: `note ${i}` }));
    const studies = Array.from({ length: 10 }, (_, i) => ({ name: `s${i}`, title: `S ${i}`, at: ago(i + 1), path: "/p", url: "u" }));
    const ideas = read({ questions, todo, studies }).ideas;
    expect(ideas).toHaveLength(60);
    const states = ideas.map(i => i.state);
    expect(states).toEqual([...states].sort((a, b) => ["active", "parked", "done"].indexOf(a) - ["active", "parked", "done"].indexOf(b)));
    for (const st of ["active", "parked", "done"]) {
      const at = ideas.filter(i => i.state === st).map(i => i.at);
      expect(at).toEqual([...at].sort().reverse());
    }
    expect(ideas[0].id).toBe("Q129");
  });
  it("an Active idea waiting on you leads the list, whatever its age", () => {
    const questions = [{ ...brainstorm("Q1"), at: ago(500), tasks: ["T5"] }, { ...brainstorm("Q2"), at: ago(1) }];
    const r = read({ questions, taken: [{ id: "T5", at: ago(400), text: "Build the rail" }], queue: { decide: [], look: [{ id: "L-T5", title: "The rail (T5)", what: "see it" }] },
      progress: { stages: { T5: { stage: "you", who: "eng1" } }, started: [], members: {}, facts: {} } });
    expect(r.ideas.map(i => [i.id, i.you])).toEqual([["Q1", true], ["Q2", undefined]]);
  });
});

describe("doneGroups", () => {
  it("the planned version, the last shipped one, and the lines no version holds", () => {
    const lines = [{ text: "New thing (T9)", release: null }, { text: "Loose line", release: null, id: "F3" }, { text: "The rail is in (T5)", release: "v0.36.0" }, { text: "Older (T2)", release: "v0.35.0" }];
    const releases = { versions: [{ version: "v0.37.0", status: "planned", lines: [{ text: "New thing (T9)", kind: "feature", version: "v0.37.0" }], pending: [] }], lines: [{ text: "New thing (T9)", kind: "feature", version: "v0.37.0" }, { text: "Loose line", id: "F3", kind: "feature", version: null }] };
    const r = read({ completed: completed(lines, [{ tag: "v0.36.0", date: "2026-12-04" }, { tag: "v0.35.0", date: "2026-12-01" }]), releases });
    // T549: a line with no T code has no card id (F3 is the line's own id, never a card's)
    expect(r.doneGroups).toEqual([
      { version: "v0.37.0", status: "planned", cards: [{ id: "T9", text: "New thing (T9)" }], count: 1 },
      { version: "v0.36.0", status: "shipped", at: "2026-12-04", cards: [{ id: "T5", text: "The rail is in (T5)" }], count: 1 },
      { version: null, status: "none", cards: [{ text: "Loose line" }], count: 1 },
    ]);
  });
  it("a Done card says when it finished (taken.json); one with no finish time has none (T549)", () => {
    const lines = [{ text: "New thing (T9)", release: null }, { text: "The rail is in (T5)", release: "v0.36.0" }, { text: "Never taken (T4)", release: "v0.36.0" }];
    const releases = { versions: [{ version: "v0.37.0", status: "planned", lines: [{ text: "New thing (T9)", version: "v0.37.0" }], pending: [] }], lines: [{ text: "New thing (T9)", version: "v0.37.0" }] };
    const taken = [{ id: "T9", at: ago(900), text: "New thing", finished: { by: "merge", at: ago(30) } }, { id: "T5", at: ago(9000), text: "The rail", finished: { by: "merge", at: ago(5000) } }];
    const r = read({ taken, completed: completed(lines), releases });
    expect(r.doneGroups.map(g => g.cards)).toEqual([
      [{ id: "T9", text: "New thing (T9)", at: ago(30) }],
      [{ id: "T5", text: "The rail is in (T5)", at: ago(5000) }, { id: "T4", text: "Never taken (T4)" }],
    ]);
  });
  it("every planned version is listed, oldest first (T627, replacing T549's first only)", () => {
    const v = (version: string, text: string) => ({ version, status: "planned", lines: [{ text, version }], pending: [] });
    const releases = { versions: [v("v0.37.0", "First (T9)"), v("v0.38.0", "Second (T10)")], lines: [{ text: "First (T9)", version: "v0.37.0" }, { text: "Second (T10)", version: "v0.38.0" }] };
    const r = read({ completed: completed([{ text: "Second (T10)", release: null }, { text: "First (T9)", release: null }], []), releases });
    expect(r.doneGroups).toEqual([{ version: "v0.37.0", status: "planned", cards: [{ id: "T9", text: "First (T9)" }], count: 1 }, { version: "v0.38.0", status: "planned", cards: [{ id: "T10", text: "Second (T10)" }], count: 1 }]);
  });
  it("a long group is cut, its count whole; nothing recorded, no groups", () => {
    const lines = Array.from({ length: DONE_SHOWN + 20 }, (_, i) => ({ text: `Line ${i} (T${i + 1})`, release: "v0.36.0" }));
    const g = read({ completed: completed(lines) }).doneGroups[0]!;
    expect([g.cards.length, g.count]).toEqual([DONE_SHOWN, DONE_SHOWN + 20]);
    expect(read({}).doneGroups).toEqual([]);
    expect(read({})).toEqual({ ideas: [], cardIdea: {}, itemIdea: {}, ideaItems: {}, studyIdeas: {}, inReview: [], doneGroups: [] });
  });
});

describe("In review for a card taken under a sentence (T575)", () => {
  it("one T336 card with its real title, no codeless one", async () => {
    const { progression } = await import("../core/board/progress.mjs");
    const taken = [{ id: "Sliders snap to the grid", text: "The sliders should snap to the grid when dragged", at: ago(60), was: "T336" }];
    const queue = { look: [], decide: [{ id: "D-T336sb1", feature: "T336 review", title: "T336 Sliders snap to the grid: send back?", q: "send back?", at: ago(5) }] };
    const progress = progression({ next: [], taken, people: [{ who: "eng3", now: "T336 review fix: the sliders snap" }], registry: [], inbox: {}, queue, briefs: {}, merges: [] });
    const r = read({ taken, queue, progress });
    expect(r.inReview.map(c => [c.id, c.text])).toEqual([["T336", "The sliders should snap to the grid when dragged"]]);
  });
});

describe("an idea whose cards are done moves to Done (T632)", () => {
  // the chat ends at ago(599); its cards land after
  const merged = (id: string, at: number, over = {}) => ({ id, at: ago(at + 100), text: `Card ${id}`, finished: { by: "merge", at: ago(at) }, ...over });
  const twoCards = (over: Partial<Parts> = {}): Parts => ({ questions: [brainstorm("Q1", { tasks: ["T5", "T6"] })], taken: [merged("T5", 300), merged("T6", 200)], ...over });
  it("every card merged, nothing since: Done, its cards the reason, no badge", () => {
    const i = idea(twoCards(), "Q1");
    expect(i).toMatchObject({ state: "done", reason: "its cards are done", cardsDone: true });
    expect(i.badge).toBeUndefined();
    expect(read(twoCards()).ideas.map(x => x.id)).toEqual(["Q1"]);
  });
  it("a card still open holds it Active", () => {
    const f = twoCards({ taken: [merged("T5", 300)], next: [{ id: "T6", at: ago(250), text: "Card T6" }] });
    expect(idea(f, "Q1")).toMatchObject({ state: "active", badge: "Building 1 of 2" });
  });
  it("a To do card doesn't hold it (D-T632todo), as Q730 had T397 done and T396 in the To do", () => {
    const f = { questions: [brainstorm("Q1", { tasks: ["T397"], ideas: ["T396"] })], taken: [merged("T397", 200)], todo: [{ id: "T396", at: ago(590), text: "Later" }] };
    expect(idea(f, "Q1")).toMatchObject({ state: "done", reason: "its cards are done" });
  });
  it("a card closed without merging neither holds it nor counts as done", () => {
    const closed = { id: "T6", at: ago(300), text: "Card T6", closed: { why: "landed inside T5", at: ago(150) } };
    // its only card closed: nothing shipped, but all taken off and nothing since is Done too (D-T650dropped, below)
    // beside a merged card: Done, by the merged card's landing (the close, later, doesn't count)
    expect(idea({ questions: [brainstorm("Q1", { tasks: ["T5", "T6"] })], taken: [merged("T5", 300), { ...closed, closed: { why: "x", at: ago(100) } }] }, "Q1")).toMatchObject({ state: "done", reason: "its cards are done" });
  });
  describe("every card taken off, none merged (D-T650dropped, T651)", () => {
    const off = (at: number) => ({ id: "T6", text: "Card T6", question: "Q1", unqueued: { why: "test card", at: ago(at) } });
    const q = (over = {}) => ({ questions: [brainstorm("Q1", { tasks: ["T6"], ...over })] });
    it("all taken off, nothing after: Done (unqueued, closed or swept)", () => {
      expect(idea({ ...q(), unqueued: [off(150)] } as Parts, "Q1")).toMatchObject({ state: "done", reason: "its cards are done", cardsDone: true });
      expect(idea({ ...q(), taken: [{ id: "T6", at: ago(300), text: "Card T6", closed: { why: "x", at: ago(150) } }] }, "Q1").state).toBe("done");
      expect(idea({ ...q(), taken: [{ id: "T6", at: ago(300), text: "Card T6", finished: { by: "sweep", at: ago(150) } }] }, "Q1").state).toBe("done");
    });
    it("a message after the last take-off keeps it Active", () => {
      const f = { ...q({ thread: [{ id: "Q2", at: ago(100), text: "more", followUp: "Q1" }] }), unqueued: [off(150)] } as Parts;
      expect(idea(f, "Q1")).toMatchObject({ state: "active", badge: "Talking" });
    });
    it("a new queued card keeps it Active", () => {
      const f = { questions: [brainstorm("Q1", { tasks: ["T6", "T9"] })], unqueued: [off(150)], next: [{ id: "T9", at: ago(50), text: "Card T9" }] } as Parts;
      expect(idea(f, "Q1")).toMatchObject({ state: "active", badge: "Building 0 of 1" });
    });
    it("no take-off time known: Active", () => {
      expect(idea({ ...q(), taken: [{ id: "T6", at: ago(300), text: "Card T6", closed: { why: "x" } }] } as Parts, "Q1").state).toBe("active");
    });
    it("no cards: unchanged; one merged + one taken off: Done by the merge as before", () => {
      expect(idea({ questions: [brainstorm("Q1")] }, "Q1").state).toBe("active");
      const f = { questions: [brainstorm("Q1", { tasks: ["T5", "T6"] })], taken: [merged("T5", 300)], unqueued: [off(100)] } as Parts;
      expect(idea(f, "Q1").state).toBe("done");
    });
  });
  it("only To do cards: still Active, nothing has landed", () => {
    const f = { questions: [brainstorm("Q1", { ideas: ["T396"] })], todo: [{ id: "T396", at: ago(590), text: "Later" }] };
    expect(idea(f, "Q1")).toMatchObject({ state: "active", badge: "Talking" });
  });
  it("a message after the last card landed brings it back to Active", () => {
    const f = twoCards({ questions: [brainstorm("Q1", { tasks: ["T5", "T6"], thread: [{ id: "Q2", at: ago(100), text: "one more thing", followUp: "Q1" }] })] });
    expect(idea(f, "Q1")).toMatchObject({ state: "active", badge: "Shipped, 2 tasks" });
    // a message before the last landing doesn't
    const before = twoCards({ questions: [brainstorm("Q1", { tasks: ["T5", "T6"], thread: [{ id: "Q2", at: ago(250), text: "and", followUp: "Q1" }] })] });
    expect(idea(before, "Q1").state).toBe("done");
  });
  it("a new card after the last landing brings it back: a To do note made since, or a card that starts", () => {
    const note = { questions: [brainstorm("Q1", { tasks: ["T5"], ideas: ["T7"] })], taken: [merged("T5", 300)], todo: [{ id: "T7", at: ago(50), text: "A follow-up" }] };
    expect(idea(note, "Q1")).toMatchObject({ state: "active", badge: "Shipped, 1 task" });
    const started = twoCards({ questions: [brainstorm("Q1", { tasks: ["T5", "T6", "T8"] })], taken: [merged("T5", 300), merged("T6", 200), { id: "T8", at: ago(10), text: "A fix" }], progress: { stages: { T8: { stage: "building", who: "eng2" } }, started: [], members: { eng2: ["T8"] }, facts: {} } });
    expect(idea(started, "Q1")).toMatchObject({ state: "active", badge: "Building 2 of 3" });
  });
  it("Pick up after the last landing holds it Active", () => {
    const f = twoCards({ marks: { Q1: { pickedUp: ago(50) } } });
    expect(idea(f, "Q1").state).toBe("active");
  });
  it("a look or decide on the idea still waiting holds it Active", () => {
    const f = twoCards({ queue: { look: [], decide: [{ id: "D-Q1colour", title: "keep its colour?", q: "?", asked: ago(400) }] } });
    expect(idea(f, "Q1")).toMatchObject({ state: "active", badge: "Needs you: a decide" });
  });
  it("a card shipped in a release with no merge time lands the day it shipped", () => {
    const f = { questions: [brainstorm("Q1", { at: "2026-12-01T10:00:00.000Z", answer: { at: "2026-12-01T10:01:00.000Z", text: "a" }, tasks: ["T5"] })], completed: completed([{ text: "The rail is in (T5)", release: "v0.36.0" }]) };
    expect(idea(f, "Q1")).toMatchObject({ state: "done", release: "v0.36.0" });
  });
  it("no cards: unchanged, Active and Talking; parked and dropped ideas unchanged", () => {
    expect(idea({ questions: [brainstorm("Q1")] }, "Q1")).toMatchObject({ state: "active", badge: "Talking" });
    expect(idea(twoCards({ marks: { Q1: { parked: { at: ago(5), reason: "later" } } } }), "Q1")).toMatchObject({ state: "parked", reason: "later" });
    expect(idea(twoCards({ marks: { Q1: { dropped: { at: ago(5), reason: "not now" } } } }), "Q1")).toMatchObject({ state: "done", dropped: true, reason: "not now" });
  });
  it("a closed Brainstorm keeps its own reason", () => {
    const f = twoCards({ questions: [brainstorm("Q1", { tasks: ["T5", "T6"], closed: ago(100), conclusion: { text: "Go with the rail", at: ago(100) } })] });
    expect(idea(f, "Q1")).toMatchObject({ state: "done", reason: "Go with the rail" });
    expect(idea(f, "Q1").cardsDone).toBeUndefined();
  });
});
