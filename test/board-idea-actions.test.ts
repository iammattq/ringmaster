// T535: Park, Drop and Pick up on an idea (core/board/actions.mjs idea-park, idea-pickup): kept in <data>/ideas.json,
// each rung to the PM; a picked-up idea's next turn starts a fresh model session from its concept and conclusion.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
let DROP_ASKS: typeof import("../core/board/idea-drop.mjs").DROP_ASKS;
let olderDrop: typeof import("./older-drop").olderDrop;

type Job = { id: string; thread: string; text: string; full?: string; since?: string; images?: string[]; brainstorm?: boolean };
let dir: string, root: string, data: string;
let jobs: Job[];
let mod: typeof import("../core/board/actions.mjs");
let ideas: typeof import("../core/board/ideas.mjs");
let qmod: typeof import("../core/board/questions.mjs");
let paths: typeof import("../core/paths.mjs");
const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v)); };
const read = (f: string) => JSON.parse(fs.readFileSync(f, "utf8"));
const file = (name: string) => path.join(data, name);
const have = (name: string, or: unknown) => (fs.existsSync(file(name)) ? read(file(name)) : or);
const bells = () => { try { return fs.readFileSync(path.join(dir, "states/proj/bell.jsonl"), "utf8").trim().split("\n").filter(Boolean).map(l => JSON.parse(l)); } catch { return []; } };
const answer = (id: string, text: string) => put(file("question-answers.json"), { ...have("question-answers.json", {}), [id]: { at: new Date().toISOString(), text } });
const marks = () => have("ideas.json", {}) as Record<string, Record<string, unknown>>;
/** The board's ideas as its state reads them (the same parts, from the files). */
const state = () => { const p = paths.projectPaths(root); return ideas.ideasOf({ questions: qmod.questionsFor(p), todo: have("todo.json", []), next: have("next.json", []), taken: have("taken.json", []), marks: marks() }); };
const idea = (id: string) => state().ideas.find(i => i.id === id)!;
/** A Brainstorm Q1 with an answer, and (with `card`) a card it made, queued as T1. */
const start = (card = false) => {
  mod.apply(root, { kind: "question", text: "A rail for ideas\nwith more words", brainstorm: true });
  answer("Q1", "Here is how.");
  if (card) {
    put(file("next.json"), [{ id: "T1", at: "2026-12-06T10:00:00.000Z", text: "Build the rail", category: "feature" }, { id: "T2", at: "2026-12-06T10:01:00.000Z", text: "A quick fix" }]);
    put(file("questions.json"), read(file("questions.json")).map((q: { id: string }) => (q.id === "Q1" ? { ...q, tasks: ["T1"] } : q)));
    put(file("board-ids.json"), { ...have("board-ids.json", { last: { Q: 1 } }), last: { ...have("board-ids.json", { last: { Q: 1 } }).last, T: 2 } });
  }
  jobs = [];
};

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "t535-ideas-"));
  put(path.join(dir, "machine.json"), { projects: [] });
  vi.stubEnv("RINGMASTER_CONFIG", path.join(dir, "machine.json"));
  vi.stubEnv("RINGMASTER_STATE_ROOT", path.join(dir, "states"));
  mod = await import("../core/board/actions.mjs");
  ({ DROP_ASKS } = await import("../core/board/idea-drop.mjs"));
  ({ olderDrop } = await import("./older-drop"));
  ideas = await import("../core/board/ideas.mjs");
  qmod = await import("../core/board/questions.mjs");
  paths = await import("../core/paths.mjs");
});
afterAll(() => { vi.unstubAllEnvs(); fs.rmSync(dir, { recursive: true, force: true }); });
/** A fresh, empty project: its own folder and no state left from the one before. */
const fresh = () => {
  root = fs.mkdtempSync(path.join(dir, "proj-"));
  data = path.join(root, ".ringmaster");
  put(path.join(data, "config.json"), { name: "proj" });
  fs.rmSync(path.join(dir, "states"), { recursive: true, force: true });
  jobs = [];
};
beforeEach(() => {
  fresh();
  mod.setAskerStarter((_p: unknown, job: Job) => { jobs.push(job); });
  vi.stubEnv("RINGMASTER_ASKER", "");
});
afterEach(() => mod.setAskerStarter(null));

describe("idea-park", () => {
  it("takes a reason of one line at most; and an idea on the board", () => {
    start();
    expect(mod.apply(root, { kind: "idea-park", id: "Q1", how: "later", reason: "x".repeat(201) })).toMatch(/at most 200 characters/);
    expect(mod.apply(root, { kind: "idea-park", id: "Q9", how: "later", reason: "later" })).toBe("no idea Q9 on this board");
    expect(mod.apply(root, { kind: "idea-park", id: "Q1", how: "maybe", reason: "later" })).toBe("Park it for later");
    expect(marks()).toEqual({});
    expect(bells()).toEqual([]);
  });
  it.each([["later", "parked"]] as const)("needs no reason (T1027): %s leaves it %s, and the bell says no more", (how, word) => {
    start();
    expect(mod.apply(root, { kind: "idea-park", id: "Q1", how, reason: "  " })).toBe("");
    expect(marks().Q1).toEqual({ [word]: { at: expect.any(String) } });
    expect(idea("Q1").reason).toBeUndefined();
    expect(bells()).toMatchObject([{ kind: "idea", id: "Q1", how, text: `The designer ${word} the idea Q1 (A rail for ideas). Cards of it already in progress finish.` }]);
  });
  it("Later: Parked with its reason; its queued card leaves Queued and stays on the idea; the PM is rung", () => {
    start(true);
    expect(mod.apply(root, { kind: "idea-park", id: "Q1", how: "later", reason: "after the release" })).toBe("");
    expect(idea("Q1")).toMatchObject({ state: "parked", reason: "after the release", cards: ["T1"], shelved: [{ id: "T1", text: "Build the rail" }] });
    expect(read(file("next.json")).map((t: { id: string }) => t.id)).toEqual(["T2"]);
    expect(marks().Q1!.cards).toEqual([{ id: "T1", at: "2026-12-06T10:00:00.000Z", text: "Build the rail", category: "feature" }]);
    expect(bells()).toMatchObject([
      { kind: "idea", id: "Q1", how: "later", cards: ["T1"], text: "The designer parked the idea Q1 (A rail for ideas): after the release. Its queued card T1 left Queued and stays on the idea; don't start it. Cards of it already in progress finish." },
      { kind: "cancel", id: "T1", text: "Build the rail", whose: "PM" },
    ]);
    expect(mod.apply(root, { kind: "idea-park", id: "Q1", how: "later", reason: "again" })).toBe("Q1 is parked already");
  });
  it("No, an older page's Drop, does nothing (T1028); one dropped before is Done, with its reason", () => {
    start();
    const was = marks();
    expect(mod.apply(root, { kind: "idea-park", id: "Q1", how: "no", reason: "too slow to read" })).toBe(DROP_ASKS);
    expect(marks()).toEqual(was);
    expect(bells()).toEqual([]);
    olderDrop(root, "Q1", "too slow to read");
    expect(idea("Q1")).toMatchObject({ state: "done", dropped: true, reason: "too slow to read" });
  });
  it("a To do idea is parked already; one dropped before keeps its note", () => {
    put(file("todo.json"), [{ id: "T7", at: "2026-12-06T09:00:00.000Z", text: "A thought" }]);
    expect(mod.apply(root, { kind: "idea-park", id: "T7", how: "later", reason: "later" })).toBe("T7 is parked already");
    olderDrop(root, "T7", "not this year");
    expect(idea("T7")).toMatchObject({ state: "done", dropped: true, reason: "not this year" });
    expect(read(file("todo.json"))).toHaveLength(1);
  });
  it("summarize: the Summarize to doc turn runs first, on the idea's own thread", () => {
    start();
    expect(mod.apply(root, { kind: "idea-park", id: "Q1", how: "later", reason: "later", summarize: true })).toBe("");
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({ thread: "Q1", brainstorm: true });
    // when it was asked (T549): the asker keeps a session it starts as of then, however long it waited its turn
    expect(Date.parse((jobs[0] as unknown as { queued: string }).queued)).toBeLessThanOrEqual(Date.now());
    expect(jobs[0]!.text).toMatch(/^Summarize Q1 to doc/);
    expect(idea("Q1").state).toBe("parked");
  });
  it("an archived or closed Brainstorm is Done already: not parked, no mark, no bell; Pick up brings it back (T1027)", () => {
    for (const [field, word] of [["archived", "archived"], ["closed", "closed"]] as const) {
      fresh();
      start();
      const at = "2026-12-06T11:00:00.000Z";
      put(file("questions.json"), read(file("questions.json")).map((q: { id: string }) => (q.id === "Q1" ? { ...q, archived: at, ...(field === "closed" ? { closed: at, conclusion: { text: "Go with the rail", at } } : {}) } : q)));
      const rung = bells().length;
      expect(mod.apply(root, { kind: "idea-park", id: "Q1", how: "later", reason: "later" })).toBe(`Q1 is done already: it's ${word}`);
      expect(marks()).toEqual({});
      expect(bells()).toHaveLength(rung);
      expect(idea("Q1").state).toBe("done");
      // one parked before, then closed
      put(file("ideas.json"), { Q1: { parked: { at, reason: "later" } } });
      expect(mod.apply(root, { kind: "idea-pickup", id: "Q1" })).toBe("");
      expect(marks().Q1).not.toHaveProperty("parked");
      expect(idea("Q1").state).toBe("active");
      expect(bells()).toHaveLength(rung + 1);
    }
  });
  it("a dropped Brainstorm takes no Park (T549)", () => {
    start(true);
    mod.apply(root, { kind: "idea-park", id: "Q1", how: "later", reason: "after the release" });
    olderDrop(root, "Q1", "not after all");
    expect(marks().Q1).toMatchObject({ dropped: { reason: "not after all" }, cards: [{ id: "T1" }] });
    expect(marks().Q1).not.toHaveProperty("parked");
    expect(idea("Q1")).toMatchObject({ state: "done", dropped: true, reason: "not after all" });
    expect(mod.apply(root, { kind: "idea-park", id: "Q1", how: "later", reason: "later" })).toBe("Q1 is dropped already");
  });
  it("a To do note a Brainstorm made is that idea's card, not an idea (T549): neither parked nor picked up", () => {
    start();
    put(file("todo.json"), [{ id: "T7", at: "2026-12-06T09:00:00.000Z", text: "A note of Q1's" }, { id: "T8", at: "2026-12-06T09:01:00.000Z", text: "A thought" }]);
    put(file("questions.json"), read(file("questions.json")).map((q: { id: string }) => (q.id === "Q1" ? { ...q, ideas: ["T7"] } : q)));
    expect(state().cardIdea).toMatchObject({ T7: "Q1" });
    expect(mod.apply(root, { kind: "idea-park", id: "T7", how: "later", reason: "no" })).toBe("no idea T7 on this board");
    expect(mod.apply(root, { kind: "idea-pickup", id: "T7" })).toBe("no idea T7 on this board");
    expect(marks()).toEqual({});
    expect(read(file("todo.json"))).toHaveLength(2);
    expect(jobs).toEqual([]);
    // the note beside it, which no Brainstorm made, is an idea
    expect(mod.apply(root, { kind: "idea-park", id: "T8", how: "later" })).toBe("T8 is parked already");
  });
  it("summarize refused (the thread still waits on its answer): nothing is parked", () => {
    mod.apply(root, { kind: "question", text: "A rail", brainstorm: true });
    expect(mod.apply(root, { kind: "idea-park", id: "Q1", how: "later", reason: "later", summarize: true })).toMatch(/waiting on its answer/);
    expect(marks()).toEqual({});
  });
});

describe("the Done groups' release notes (T536) on the ideas' part of the state", () => {
  it("a group whose version has a notes file names it; the others are left as they are", async () => {
    const { withIdeaNotes } = await import("../core/board/state.mjs");
    fs.mkdirSync(path.join(root, "knowledge/releases"), { recursive: true });
    fs.writeFileSync(path.join(root, "knowledge/releases/v0.36.0.md"), "# v0.36.0\n");
    const part = ideas.ideasOf({ completed: { lines: [{ text: "T510 the status line", release: "v0.36.0" }, { text: "loose", release: null }], releases: [{ tag: "v0.36.0", date: "2026-12-04" }] }, releases: { versions: [{ version: "v0.37.0", lines: [] }], lines: [{ text: "loose" }] } } as never);
    const out = withIdeaNotes(paths.projectPaths(root), part);
    expect(out.doneGroups.map((g: { version: string | null; notes?: string }) => [g.version, g.notes])).toEqual([["v0.37.0", undefined], ["v0.36.0", "releases/v0.36.0"], [null, undefined]]);
    expect(out.ideas).toBe(part.ideas);
  });
});

describe("a message in a Parked idea (T1027)", () => {
  it("picks it up as Pick up in its view does: its queued card is back in Queued, and the PM is told", () => {
    start(true);
    mod.apply(root, { kind: "idea-park", id: "Q1", how: "later" });
    const before = bells().length;
    expect(mod.apply(root, { kind: "question", text: "And on the phone?", followUp: "Q1" })).toBe("");
    expect(idea("Q1")).toMatchObject({ state: "active", cards: ["T1"] });
    expect(idea("Q1").shelved).toBeUndefined();
    expect(read(file("next.json")).map((t: { id: string }) => t.id)).toEqual(["T2", "T1"]);
    expect(bells().slice(before)).toMatchObject([
      { kind: "idea", id: "Q1", how: "pickup", cards: ["T1"], text: "The designer wrote in the parked idea Q1 (A rail for ideas): it is Active again. Back in Queued: T1." },
      { kind: "next", id: "T1", text: "Build the rail" },
    ]);
    expect(jobs).toHaveLength(1);
  });
  it("is refused with nothing saved while the queue is busy", () => {
    start(true);
    mod.apply(root, { kind: "idea-park", id: "Q1", how: "later" });
    const was = [read(file("questions.json")), marks(), read(file("next.json"))];
    const lock = fs.openSync(path.join(data, ".queue-lock"), "r");
    try {
      expect(spawnSync("flock", ["-n", "3"], { stdio: ["ignore", "ignore", "ignore", lock] }).status).toBe(0);
      expect(mod.apply(root, { kind: "question", text: "And on the phone?", followUp: "Q1" })).toBe("The queue is busy, try again");
    } finally { fs.closeSync(lock); }
    expect([read(file("questions.json")), marks(), read(file("next.json"))]).toEqual(was);
    expect(jobs).toEqual([]);
  });
  it("Close with a conclusion on a dropped one is refused, with nothing written (a page from before)", () => {
    start();
    olderDrop(root, "Q1");
    expect(mod.apply(root, { kind: "brainstorm-close", id: "Q1", text: "Left side" }, { designer: true })).toBe("Q1 is dropped already");
    expect(read(file("questions.json"))[0].closed).toBeUndefined();
    expect(fs.existsSync(file("decided.md"))).toBe(false);
  });
});

describe("idea-pickup", () => {
  it("a parked idea is Active again, the same id; its card is offered back, not queued", () => {
    start(true);
    mod.apply(root, { kind: "idea-park", id: "Q1", how: "later", reason: "after the release" });
    expect(mod.apply(root, { kind: "idea-pickup", id: "Q1" })).toBe("");
    expect(idea("Q1")).toMatchObject({ id: "Q1", state: "active", badge: "Talking", shelved: [{ id: "T1", text: "Build the rail" }] });
    expect(read(file("next.json")).map((t: { id: string }) => t.id)).toEqual(["T2"]);
    expect(bells().at(-1)).toMatchObject({ kind: "idea", id: "Q1", how: "pickup", text: "The designer picked the idea Q1 (A rail for ideas) up again. Offered back, not queued: T1." });
    expect(mod.apply(root, { kind: "idea-pickup", id: "Q1" })).toBe("Q1 is Active already");
  });
  it("its offered card goes back to Queued only when named", () => {
    start(true);
    mod.apply(root, { kind: "idea-park", id: "Q1", how: "later", reason: "later" });
    mod.apply(root, { kind: "idea-pickup", id: "Q1" });
    expect(mod.apply(root, { kind: "idea-pickup", id: "Q1", cards: ["T9"] })).toBe("T9 isn't a card Q1 offers back");
    expect(mod.apply(root, { kind: "idea-pickup", id: "Q1", cards: ["T1"] })).toBe("");
    expect(read(file("next.json")).map((t: { id: string }) => t.id)).toEqual(["T2", "T1"]);
    expect(idea("Q1")).toMatchObject({ badge: "Building 0 of 1", cards: ["T1"] });
    expect(idea("Q1").shelved).toBeUndefined();
    expect(bells().at(-1)).toMatchObject({ kind: "next", id: "T1", text: "Build the rail" });
  });
  it("its next turn starts a fresh session from its concept and conclusion, never the old chat", () => {
    start();
    put(file("asker-sessions.json"), { Q1: { session: "old-session", model: "opus", at: "2026-12-06T09:00:00.000Z" }, Q5: { session: "other", model: "sonnet", at: "x" } });
    mod.apply(root, { kind: "brainstorm-pick", id: "Q1", from: "Q1" });
    put(file("questions.json"), read(file("questions.json")).map((q: { id: string }) => (q.id === "Q1" ? { ...q, conclusion: { text: "Go with the rail", at: "2026-12-06T09:30:00.000Z" } } : q)));
    mod.apply(root, { kind: "idea-park", id: "Q1", how: "later", reason: "after the release" });
    expect(mod.apply(root, { kind: "idea-pickup", id: "Q1" })).toBe("");
    expect(read(file("asker-sessions.json"))).toEqual({ Q5: { session: "other", model: "sonnet", at: "x" } });
    expect(mod.apply(root, { kind: "question", text: "so where were we?", followUp: "Q1" })).toBe("");
    const j = jobs.at(-1)!;
    expect(j.thread).toBe("Q1");
    expect(j.full).toContain("The designer picked the idea Q1 up again (it was parked: after the release). This is a fresh session");
    expect(j.full).toContain("Its conclusion: Go with the rail");
    expect(j.full).toContain("No concept was written for it.");
    expect(j.full).toContain("The designer now responds: so where were we?");
    expect(j.full).not.toContain("Here is how.");
  });
  it("every turn after the pick-up carries its time (`since`), so a session older than it is never resumed", () => {
    start();
    mod.apply(root, { kind: "idea-park", id: "Q1", how: "later", reason: "later" });
    mod.apply(root, { kind: "idea-pickup", id: "Q1" });
    const at = (marks().Q1!.seed as { at: string }).at;
    mod.apply(root, { kind: "question", text: "so where were we?", followUp: "Q1" });
    expect(jobs.at(-1)).toMatchObject({ thread: "Q1", since: at });
    // an idea never picked up has none: its session is resumed as ever
    mod.apply(root, { kind: "question", text: "Another idea", brainstorm: true });
    const other = jobs.at(-1)!.id;
    answer(other, "Yes.");
    mod.apply(root, { kind: "question", text: "go on", followUp: other });
    expect(jobs.at(-1)).toMatchObject({ thread: other });
    expect(jobs.at(-1)).not.toHaveProperty("since");
  });
  it("a Summarize or a Make after the pick-up is seeded too: the concept, the conclusion and the turns since, never the old chat", ({ onTestFinished }) => {
    // Only turns strictly later than the pick-up belong in the seed.
    vi.useFakeTimers({ toFake: ["Date"] });
    onTestFinished(() => { vi.useRealTimers(); });
    start();
    vi.advanceTimersByTime(1);
    mod.apply(root, { kind: "idea-park", id: "Q1", how: "later", reason: "after the release" });
    vi.advanceTimersByTime(1);
    mod.apply(root, { kind: "idea-pickup", id: "Q1" });
    const at = (marks().Q1!.seed as { at: string }).at;
    vi.advanceTimersByTime(1);
    expect(mod.apply(root, { kind: "question", makeConcept: "Q1" })).toBe("");
    const sum = jobs.at(-1)!;
    expect(sum.text).toMatch(/^Summarize Q1 to doc/);
    expect(sum).toMatchObject({ thread: "Q1", since: at });
    expect(sum.full).toContain("The designer picked the idea Q1 up again (it was parked: after the release). This is a fresh session");
    expect(sum.full!.endsWith(sum.text)).toBe(true);
    expect(sum.full).not.toContain("Here is how.");
    vi.advanceTimersByTime(1);
    answer(sum.id, "# The rail");
    // a turn since the pick-up is in a later turn's seed; the chat before it still isn't
    vi.advanceTimersByTime(1);
    mod.apply(root, { kind: "question", text: "what about the phone?", followUp: "Q1" });
    vi.advanceTimersByTime(1);
    answer(jobs.at(-1)!.id, "The phone gets a strip.");
    vi.advanceTimersByTime(1);
    expect(mod.apply(root, { kind: "question", makeTask: "Q1" })).toBe("");
    const make = jobs.at(-1)!;
    expect(make).toMatchObject({ thread: "Q1", since: at });
    expect(make.full).toContain("This is a fresh session");
    expect(make.full).toContain("The designer: what about the phone?\n\nYou answered: The phone gets a strip.");
    expect(make.full!.endsWith(make.text)).toBe(true);
    expect(make.full).not.toContain("Here is how.");
    // parked again with Summarize: that turn is seeded as well
    vi.advanceTimersByTime(1);
    expect(mod.apply(root, { kind: "idea-park", id: "Q1", how: "later", reason: "later still", summarize: true })).toBe("");
    expect(jobs.at(-1)).toMatchObject({ thread: "Q1", since: at });
    expect(jobs.at(-1)!.full).not.toContain("Here is how.");
  });
  it("a To do idea starts a Brainstorm from its words: the new Q is the idea, the note leaves To do", () => {
    put(file("todo.json"), [{ id: "T7", at: "2026-12-06T09:00:00.000Z", text: "A thought\nin two lines" }]);
    expect(mod.apply(root, { kind: "idea-pickup", id: "T7" })).toBe("");
    expect(read(file("todo.json"))).toEqual([]);
    expect(jobs).toMatchObject([{ id: "Q1", thread: "Q1", brainstorm: true, text: "Q1, the designer starts a brainstorm: A thought\nin two lines" }]);
    expect(state().ideas.map(i => [i.id, i.state])).toEqual([["Q1", "active"]]);
    expect(bells()).toMatchObject([{ kind: "idea", id: "Q1", how: "pickup", text: "The designer picked up the To do idea T7 (A thought): it is the Brainstorm Q1 now, and T7 is off To do." }]);
  });
  it("an idea or a study not on the board is refused", () => {
    expect(mod.apply(root, { kind: "idea-pickup", id: "Q4" })).toBe("no idea Q4 on this board");
    expect(mod.apply(root, { kind: "idea-pickup", id: "study:x" })).toBe("no idea study:x on this board");
  });
});
