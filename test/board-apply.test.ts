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

describe("Prep next release, in memory (T61)", () => {
  const warn = (prep?: object) => ({ ...base(), watch: { runs: [{ id: "W-release", what: "w", commands: [], ...(prep ? { prep } : {}) }] } });
  it("marks the warning asked once; refused while a version is ready (no prep)", () => {
    const s = apply(warn({ version: "v0.4.0", count: 10 }), { kind: "release-prep", id: "W-release" }).state;
    expect(s.watch.runs[0].prep).toEqual({ version: "v0.4.0", count: 10, asked: expect.any(String) });
    const again = apply(s, { kind: "release-prep", id: "W-release" }).state;
    expect(again.watch.runs[0].prep.asked).toBe(s.watch.runs[0].prep.asked);
    expect(apply(warn(), { kind: "release-prep", id: "W-release" }).error).toMatch(/ready/);
    expect(apply(warn(), { kind: "release-prep", id: "W-x" }).error).toBe("no such alarm");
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
    expect(apply(s0(), { kind: "idea-park", id: "Q7", how: "later", reason: " " }).error).toBe("Say why it's parked, in a line");
    let s = apply(s0(), { kind: "idea-park", id: "Q7", how: "later", reason: "after the release" }).state;
    expect(s.next.map((t: any) => t.id)).toEqual(["T10"]);
    expect(s.ideas[0]).toMatchObject({ state: "parked", reason: "after the release", shelved: [{ id: "T9", text: "build the rim" }] });
    expect(s.ideas[0]).not.toHaveProperty("badge");
    expect(apply(s, { kind: "idea-park", id: "Q7", how: "later", reason: "again" }).error).toBe("Q7 is parked already");
    expect(apply(s, { kind: "idea-pickup", id: "Q7", cards: ["T10"] }).error).toBe("T10 isn't a card Q7 offers back");
    s = apply(s, { kind: "idea-pickup", id: "Q7", cards: ["T9"] }).state;
    expect(s.next.map((t: any) => t.id)).toEqual(["T10", "T9"]);
    expect(s.ideas[0]).toMatchObject({ state: "active", badge: "Queued" });
    expect(s.ideas[0]).not.toHaveProperty("reason");
    expect(s.ideas[0]).not.toHaveProperty("shelved");
    expect(apply(s, { kind: "idea-pickup", id: "Q7" }).error).toBe("Q7 isn't parked");
  });
  it("the server's rule (T549): a parked idea can be dropped; a dropped or a closed one takes neither", () => {
    let s = apply(s0(), { kind: "idea-park", id: "Q7", how: "later", reason: "after the release" }).state;
    s = apply(s, { kind: "idea-park", id: "Q7", how: "no", reason: "not after all" }).state;
    expect(s.ideas[0]).toMatchObject({ state: "done", dropped: true, reason: "not after all", shelved: [{ id: "T9", text: "build the rim" }] });
    expect(apply(s, { kind: "idea-park", id: "Q7", how: "later", reason: "x" }).error).toBe("Q7 is dropped already");
    expect(apply(s, { kind: "idea-park", id: "Q7", how: "no", reason: "x" }).error).toBe("Q7 is dropped already");
    const note = { ...s0(), ideas: [{ ...idea, id: "T7", from: "todo", state: "parked", cards: [] }] };
    expect(apply(note, { kind: "idea-park", id: "T7", how: "later", reason: "x" }).error).toBe("T7 is parked already");
    expect(apply(note, { kind: "idea-park", id: "T7", how: "no", reason: "x" }).state.ideas[0]).toMatchObject({ state: "done", dropped: true });
    for (const [q, word] of [[{ closed: "t", archived: "t" }, "closed"], [{ archived: "t" }, "archived"]] as const) {
      const done = { ...s0(), questions: [{ id: "Q7", at: "t", text: "a rim", brainstorm: true, ...q }], ideas: [{ ...idea, state: "done" }] };
      expect(apply(done, { kind: "idea-park", id: "Q7", how: "later", reason: "x" }).error).toBe(`Q7 is done already: it's ${word}`);
      expect(apply(done, { kind: "idea-park", id: "Q7", how: "no", reason: "x" }).error).toBe(`Q7 is done already: it's ${word}`);
    }
    const study = { ...s0(), studiesDecided: [{ name: "rim", title: "Rim" }], ideas: [{ ...idea, id: "study:rim", from: "study", state: "done", cards: [] }] };
    expect(apply(study, { kind: "idea-park", id: "study:rim", how: "no", reason: "x" }).error).toBe("study:rim is done already: it's decided");
  });
  it("no drops it: Done, with the reason", () => {
    const s = apply(s0(), { kind: "idea-park", id: "Q7", how: "no", reason: "too slow to read" }).state;
    expect(s.ideas[0]).toMatchObject({ state: "done", dropped: true, reason: "too slow to read" });
    expect(apply(s, { kind: "idea-pickup", id: "Q7" }).state.ideas[0]).toMatchObject({ state: "active", badge: "Talking" });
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
