// The board's actions in memory (board/src/apply.mjs: the preview build and the e2e fixture server): a to-do's images
// (T23) as core/board/actions.mjs keeps them on todo.json.
import { describe, expect, it } from "vitest";
import { apply as typed } from "../board/src/apply.mjs";

// the fixtures are partial states
const apply = typed as (s: unknown, a: unknown, now?: string) => any;

const base = () => ({ todo: [{ at: "t", text: "fix the rim", id: "T1" }], next: [], ids: { last: { T: 1, Q: 0, F: 0 }, queued: {}, done: {} }, answers: {}, watch: null });

describe("the category pick on an In progress card, in memory (T583)", () => {
  // `open` holds the cards' real codes (a card taken under a sentence is listed as its code, T581)
  const st = () => ({ ...base(), categories: { list: [{ name: "fix", meaning: "m" }], of: {}, open: ["T40"] } });
  it("finds the card by its code; an unknown code is refused", () => {
    expect(apply(st(), { kind: "category", id: "T40", category: "Fix" }).state.categories.of).toEqual({ T40: "fix" });
    expect(apply(st(), { kind: "category", id: "T41", category: "fix" }).error).toMatch(/no Queued or In progress card T41/);
  });
});

describe("a to-do's images, in memory", () => {
  it("todo keeps them (none: no key); 5 are refused", () => {
    const s = apply(base(), { kind: "todo", text: "see these", images: ["attachments/a.png", "attachments/b.png"] }).state;
    expect(s.todo.at(-1)).toMatchObject({ id: "T2", text: "see these", images: ["attachments/a.png", "attachments/b.png"] });
    expect(apply(base(), { kind: "todo", text: "plain" }).state.todo.at(-1)).not.toHaveProperty("images");
    expect(apply(base(), { kind: "todo", text: "five", images: ["1", "2", "3", "4", "5"] })).toEqual({ error: "A to-do holds 4 images at most" });
  });
  it("edit: left out keeps them, a list replaces them, an empty list clears them; queue carries them", () => {
    let s = apply(base(), { kind: "edit", id: "T1", text: "fix the rim", images: ["attachments/a.png"] }).state;
    s = apply(s, { kind: "edit", id: "T1", text: "fix the rim!" }).state;
    expect(s.todo[0].images).toEqual(["attachments/a.png"]);
    expect(apply(s, { kind: "edit", id: "T1", text: "x", images: [] }).state.todo[0]).not.toHaveProperty("images");
    expect(apply(s, { kind: "edit", id: "T1", text: "x", images: ["1", "2", "3", "4", "5"] }).error).toBe("A to-do holds 4 images at most");
    expect(apply(s, { kind: "queue", id: "T1" }).state.next[0].images).toEqual(["attachments/a.png"]);
  });
});

describe("the worker count, in memory (MP1)", () => {
  it("sets pool to a whole number from 1 to 10, and refuses anything else", () => {
    expect(apply(base(), { kind: "pool", size: 6 }).state.pool).toBe(6);
    for (const size of [0, 11, 2.5, "3"]) expect(apply(base(), { kind: "pool", size }).error).toBe("the worker count is a whole number from 1 to 10");
  });
});

describe("Prep next release, in memory (T61, T635)", () => {
  const warn = (prep?: object) => ({ ...base(), releases: { warning: { title: "t", what: "w", ...(prep ? { prep } : {}) } } });
  it("marks the release caution asked once; refused while a version is ready (no prep) or under the caution", () => {
    const s = apply(warn({ version: "v0.4.0", count: 10 }), { kind: "release-prep" }).state;
    expect(s.releases.warning.prep).toEqual({ version: "v0.4.0", count: 10, asked: expect.any(String) });
    const again = apply(s, { kind: "release-prep" }).state;
    expect(again.releases.warning.prep.asked).toBe(s.releases.warning.prep.asked);
    expect(apply(warn(), { kind: "release-prep" }).error).toMatch(/ready/);
    expect(apply(base(), { kind: "release-prep" }).error).toMatch(/nothing to prep/);
  });
});

describe("Release, in memory (T87)", () => {
  const cut = { version: "v0.4.0", planned: "v0.4.0", status: "ready", lines: [], moved: [], to: null, command: "git tag" };
  const st = () => ({ ...base(), queue: { ...base().queue, run: [{ id: "R-cut-v0.4.0", what: "w", commands: [] }] }, releases: { latest: null, count: 0, lines: [], versions: [{ version: "v0.4.0", status: "ready", lines: [], pending: [] }], targets: {}, next: "v0.4.0", nextKind: "minor", cut } });
  it("gives the cut its go and answers its Cut item; only the cut's version", () => {
    const s = apply(st(), { kind: "release-go", version: "v0.4.0", lines: [] }).state;
    expect(s.releases.cut.go).toEqual(expect.any(String));
    expect(s.answers["R-cut-v0.4.0"]).toBe("Release");
    expect(s.releases.versions[0].go).toBe(s.releases.cut.go);
    expect(apply(st(), { kind: "release-go", version: "v0.5.0", lines: [] }).error).toBe("the next release is v0.4.0, not v0.5.0");
    expect(apply(base(), { kind: "release-go", version: "v0.4.0", lines: [] }).error).toBe("there's no release to cut");
    expect(apply(st(), { kind: "release-go", version: "v0.4.0", lines: ["a line it no longer has"] }).error).toMatch(/changed since you opened it/);
    expect(apply(st(), { kind: "release-go", version: "v0.4.0", lines: [] }).error).toBeUndefined();
    expect(apply(st(), { kind: "release-go", version: "v0.4.0" }).error).toMatch(/didn't say which lines it showed/);
  });
  it("Keep adding (T307): back to planned and held, its Cut item gone; again changes nothing; not while releasing", () => {
    const s = apply(st(), { kind: "release-hold", version: "v0.4.0" }, "h").state;
    expect(s.releases.cut.status).toBe("planned");
    expect(s.releases.versions[0]).toMatchObject({ status: "planned", held: "h" });
    expect(s.queue.run).toEqual([]);
    expect(apply(s, { kind: "release-hold", version: "v0.4.0" }, "later").state.releases.versions[0].held).toBe("h");
    expect(apply(st(), { kind: "release-hold", version: "v0.5.0" }).error).toBe("the next release is v0.4.0, not v0.5.0");
    expect(apply(base(), { kind: "release-hold", version: "v0.4.0" }).error).toBe("there's no release to cut");
    const going = apply(st(), { kind: "release-go", version: "v0.4.0", lines: [] }).state;
    expect(apply(going, { kind: "release-hold", version: "v0.4.0" }).error).toMatch(/is releasing/);
  });
});

describe("Restart anyway, in memory (T172)", () => {
  const pm = (more: object = {}) => ({ ...base(), pm: { state: "waiting", since: 1, tokens: null, cost: null, restart: null, ...more } });
  it("a stuck PM starts `ending`, forced, and is no longer offered it; refused for a PM that isn't stuck or isn't there", () => {
    const s = apply(pm({ stuck: { why: "prompt", since: 1, what: "", dialog: true } }), { kind: "pm-restart-force" }).state;
    expect(s.pm.restart).toEqual({ at: expect.any(String), updated: expect.any(String), step: "ending", forced: true });
    expect(s.pm).not.toHaveProperty("stuck");
    expect(apply(s, { kind: "pm-restart-force" }).error).toBe("The PM isn't stuck: Restart PM waits for it to be between turns");
    expect(apply(base(), { kind: "pm-restart-force" }).error).toBe("The PM isn't running: start it with ringmaster pm");
  });
});

describe("Needs work on a paired look, in memory (T325), as core/board/actions.mjs pairEnd", () => {
  const st = (answers = {}) => ({ ...base(), answers, queue: { decide: [{ id: "D1", q: "?" }], look: [{ id: "L1", what: "w", for: "D1" }, { id: "L2", what: "w" }], run: [] } });
  const decides = (s: any) => s.queue.decide.map((d: { id: string }) => d.id);
  it("withdraws the decide, unanswered; Good, an unpaired look and an answered decide leave it", () => {
    const s = apply(st(), { kind: "answers", answers: [{ id: "L1", text: "Needs work: x" }] }).state;
    expect(decides(s)).toEqual([]);
    expect(s.answers).toEqual({ L1: "Needs work: x" });
    expect(decides(apply(st(), { kind: "answers", answers: [{ id: "L1", text: "Good" }, { id: "D1", text: "Merge" }] }).state)).toEqual(["D1"]);
    expect(decides(apply(st(), { kind: "answers", answers: [{ id: "L2", text: "Needs work: x" }] }).state)).toEqual(["D1"]);
    expect(decides(apply(st({ D1: "Merge" }), { kind: "answers", answers: [{ id: "L1", text: "Needs work: x" }] }).state)).toEqual(["D1"]);
  });
});

describe("Park, Drop and Pick up on an idea, in memory (T535)", () => {
  const idea = { id: "Q7", from: "brainstorm", title: "a rim", state: "active", badge: "Queued", at: "t", cards: ["T9"], track: [], events: [] };
  const s0 = () => ({ ...base(), next: [{ id: "T9", at: "t", text: "build the rim" }, { id: "T10", at: "t", text: "other" }], ideas: [idea] });
  it("park takes its queued cards out of Queued and keeps them to offer back; pick up puts the named ones back", () => {
    expect(apply(s0(), { kind: "idea-park", id: "Q7", how: "later", reason: "x".repeat(201) }).error).toMatch(/at most 200 characters/);
    expect(apply(s0(), { kind: "idea-park", id: "Q7", how: "later" }).state.ideas[0]).not.toHaveProperty("reason"); // none asked for (T1027)
    let s = apply(s0(), { kind: "idea-park", id: "Q7", how: "later", reason: "after the release" }).state;
    expect(s.next.map((t: any) => t.id)).toEqual(["T10"]);
    expect(s.ideas[0]).toMatchObject({ state: "parked", reason: "after the release", shelved: [{ id: "T9", text: "build the rim" }] });
    expect(s.ideas[0]).not.toHaveProperty("badge");
    expect(apply(s, { kind: "idea-park", id: "Q7", how: "later", reason: "again" }).error).toBe("Q7 is parked already");
    expect(apply(s, { kind: "idea-pickup", id: "Q7", cards: ["T10"] }).error).toBe("T10 isn't a card Q7 offers back");
    s = apply(s, { kind: "idea-pickup", id: "Q7", cards: ["T9"] }).state;
    expect(s.next.map((t: any) => t.id)).toEqual(["T10", "T9"]);
    expect(s.ideas[0]).toMatchObject({ state: "active", badge: "Building 0 of 1" });
    expect(s.ideas[0]).not.toHaveProperty("reason");
    expect(s.ideas[0]).not.toHaveProperty("shelved");
    expect(apply(s, { kind: "idea-pickup", id: "Q7" }).error).toBe("Q7 is Active already");
  });
  it("a message in a parked one picks it up with its queued cards (T1027)", () => {
    const q = { id: "Q7", at: "t", text: "a rim", brainstorm: true, answer: { at: "t", text: "Here is how." } };
    let s = apply({ ...s0(), questions: [q] }, { kind: "idea-park", id: "Q7", how: "later" }).state;
    s = apply(s, { kind: "question", text: "and the phone?", followUp: "Q7" }).state;
    expect(s.ideas[0]).toMatchObject({ state: "active" });
    expect(s.ideas[0]).not.toHaveProperty("shelved");
    expect(s.next.map((t: any) => t.id)).toEqual(["T10", "T9"]);
  });
  it("a message in one Active over a Park lifts it, its badge as it was (T1027)", () => {
    const q = { id: "Q7", at: "t", text: "a rim", brainstorm: true, answer: { at: "t", text: "Here is how." } };
    const held = { ...idea, badge: "Needs you: a look", you: true, held: true, shelved: [{ id: "T9", text: "build the rim" }] };
    const s = apply({ ...s0(), next: [], questions: [q], ideas: [held] }, { kind: "question", text: "and the phone?", followUp: "Q7" }).state;
    expect(s.ideas[0]).toMatchObject({ state: "active", badge: "Needs you: a look" });
    for (const gone of ["held", "shelved"]) expect(s.ideas[0]).not.toHaveProperty(gone);
    expect(s.next.map((t: any) => t.id)).toEqual(["T9"]);
  });
  it("what goes on with one Active over a Park lifts it, as the server does (T1027)", () => {
    const q = { id: "Q7", at: "t", text: "a rim", brainstorm: true, answer: { at: "t", text: "Here is how." } };
    const held = { ...idea, badge: "Needs you: a look", you: true, held: true, shelved: [{ id: "T9", text: "build the rim" }], prototype: { study: "rim", title: "The rim", url: "", look: "L-T5" } };
    const look = { id: "L-T5", title: "The rim" }, decide = { id: "D-rim", title: "Which rim?", options: ["Thin", "Thick"] }, task = { id: "L-T8", title: "A task of it" };
    const s1 = { ...s0(), next: [], questions: [q], ideas: [held], answers: {}, queue: { look: [look, task], decide: [decide], run: [] }, studies: [{ name: "rim", title: "The rim" }], studyIdeas: { rim: "Q7" }, ideaItems: { "L-T5": "Q7", "D-rim": "Q7" } };
    const after = (a: object) => { const r = apply(s1, a as any, "now"); expect(r.error).toBeUndefined(); return r.state; };
    for (const a of [{ kind: "question", makeTask: "Q7" }, { kind: "question", makeStudy: "Q7", option: "Study it" }, { kind: "study-needs-work", name: "rim", text: "thinner" }, { kind: "study-go", name: "rim" },
      { kind: "answer", id: "L-T5", text: "Needs work: thinner" }, { kind: "answer", id: "D-rim", text: "Thin: on the phone" }, { kind: "answers", answers: [{ id: "D-rim", text: "Neither" }] },
      { kind: "idea-verdict", id: "Q7", look: "L-T5", verdict: "refine", text: "thinner" }, { kind: "idea-verdict", id: "Q7", look: "L-T5", verdict: "proceed" }]) {
      const s = after(a);
      expect(s.ideas[0].state).toBe("active");
      for (const gone of ["held", "shelved"]) expect(s.ideas[0]).not.toHaveProperty(gone);
      expect(s.next.map((t: any) => t.id)).toEqual(["T9"]);
    }
    for (const a of [{ kind: "answer", id: "L-T5", text: "Good" }, { kind: "answer", id: "D-rim", text: "Thin" }, { kind: "answer", id: "L-T8", text: "Needs work: thinner" }]) {
      const s = after(a);
      expect(s.ideas[0]).toHaveProperty("held", true);
      expect(s.next).toEqual([]);
    }
  });
  it("Refine on an approved study opens it again and makes a Done idea Active; Approve on it is refused (T1030)", () => {
    const s0b = { ...s0(), next: [], ideas: [{ ...idea, state: "done" }], queue: { look: [], decide: [], run: [] }, studies: [], studiesDecided: [{ name: "rim", title: "The rim", url: "/p/", decided: { how: "go", at: "then" } }], studyIdeas: { rim: "Q7" } };
    const s = apply(s0b, { kind: "idea-verdict", id: "Q7", study: "rim", verdict: "refine", text: "thinner" } as any, "now").state;
    expect([s.studies.map((x: any) => [x.name, x.round, x.decided]), s.studiesDecided, s.ideas[0].state]).toEqual([[["rim", 2, undefined]], [], "active"]);
    expect(apply(s0b, { kind: "idea-verdict", id: "Q7", study: "rim", verdict: "approve" } as any, "now").error).toMatch(/look again/);
  });
  it("Approve on a Parked idea's study leaves it Parked, its cards out of Queued (T1030)", () => {
    const held = { ...idea, state: "parked", held: true, reason: "not now", still: "a card being built", shelved: [{ id: "T9", text: "build the rim" }], prototype: { study: "rim", title: "The rim", url: "", look: "L-T5" } };
    const s1 = { ...s0(), next: [], ideas: [held], answers: {}, queue: { look: [{ id: "L-T5", title: "The rim" }], decide: [], run: [] }, studies: [{ name: "rim", title: "The rim" }], studyIdeas: { rim: "Q7" } };
    const s = apply(s1, { kind: "idea-verdict", id: "Q7", look: "L-T5", verdict: "approve" } as any, "now").state;
    expect(s.ideas[0]).toMatchObject({ state: "parked", held: true, reason: "not now", still: "a card being built", shelved: [{ id: "T9" }], prototype: { verdict: { how: "approve" } } });
    expect([s.next, s.queue.look, "badge" in s.ideas[0]]).toEqual([[], [], false]);
  });
  it("the server's rule (T549): a parked, a dropped or a closed idea takes no Park", () => {
    let s = apply(s0(), { kind: "idea-park", id: "Q7", how: "later", reason: "after the release" }).state;
    s = { ...s, ideas: [{ ...s.ideas[0], state: "done", dropped: true }] };
    expect(apply(s, { kind: "idea-park", id: "Q7", how: "later", reason: "x" }).error).toBe("Q7 is dropped already");
    const note = { ...s0(), ideas: [{ ...idea, id: "T7", from: "todo", state: "parked", cards: [] }] };
    expect(apply(note, { kind: "idea-park", id: "T7", how: "later", reason: "x" }).error).toBe("T7 is parked already");
    for (const [q, word] of [[{ closed: "t", archived: "t" }, "closed"], [{ archived: "t" }, "archived"]] as const) {
      const done = { ...s0(), questions: [{ id: "Q7", at: "t", text: "a rim", brainstorm: true, ...q }], ideas: [{ ...idea, state: "done" }] };
      expect(apply(done, { kind: "idea-park", id: "Q7", how: "later", reason: "x" }).error).toBe(`Q7 is done already: it's ${word}`);
    }
    const study = { ...s0(), studiesDecided: [{ name: "rim", title: "Rim" }], ideas: [{ ...idea, id: "study:rim", from: "study", state: "done", cards: [] }] };
    expect(apply(study, { kind: "idea-park", id: "study:rim", how: "later", reason: "x" }).error).toBe("study:rim is done already: it's decided");
  });
  it("an old page's Drop is refused, whatever the idea: it asks first now (T1028)", () => {
    expect(apply(s0(), { kind: "idea-park", id: "Q7", how: "no", reason: "too slow to read" }).error).toMatch(/deletes for good, so it asks first/);
  });
});

describe("a Brainstorm is an idea from its first message, in memory (T590), as the server's ideasOf lists it", () => {
  it("New idea's question adds an Active, Talking idea of the same id; a plain question adds none", () => {
    const s0 = () => ({ ...base(), questions: [], ideas: [] });
    const s = apply(s0(), { kind: "question", text: "a rim light\nmore words", brainstorm: true }, "2026-12-12T00:00:00Z").state;
    expect(s.questions.map((q: { id: string }) => q.id)).toEqual(["Q1"]);
    expect(s.ideas).toEqual([expect.objectContaining({ id: "Q1", title: "a rim light", state: "active", from: "brainstorm", badge: "Talking", cards: [] })]);
    expect(apply(s0(), { kind: "question", text: "just asking" }).state.ideas).toEqual([]);
  });
});
