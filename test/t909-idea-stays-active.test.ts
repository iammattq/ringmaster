// T909: an idea the designer said Proceed on stays in Ideas while its cards are built, counting them as they land, until
// they press Done (T1027; core/board/idea-extras.mjs buildOf, ideas.mjs settle, actions.mjs idea-done; an old page's Reviewed
// does the same). The page's side: test/t909-ideas-list.test.ts; the states: test/t1027-idea-states.test.ts.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
let olderDrop: typeof import("./older-drop").olderDrop;
let olderDropVerdict: typeof import("./older-drop").olderDropVerdict;

let dir: string, root: string, data: string, previews: string;
let mod: typeof import("../core/board/actions.mjs");
let setWorkStarter: typeof import("../core/discovery.mjs").setWorkStarter;
let st: typeof import("../core/board/state.mjs");
let ledger: typeof import("../core/ledger.mjs");
let DONE_FROM: string; // ideas.mjs reads the paths as it loads: only after beforeAll sets them
let extras: typeof import("../core/board/idea-extras.mjs");
type Card = { id: string } & Record<string, unknown>;
const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === "string" ? v : JSON.stringify(v)); };
const file = (name: string) => path.join(data, name);
const have = (name: string, or: unknown) => (fs.existsSync(file(name)) ? JSON.parse(fs.readFileSync(file(name), "utf8")) : or);
const bells = () => { try { return fs.readFileSync(path.join(dir, "states/proj/bell.jsonl"), "utf8").trim().split("\n"); } catch { return []; } };
const entries = () => ledger.readLedger(file("decided.md")).flatMap(s => s.entries.map(e => ({ ...e, feature: s.feature })));
const idea = (id = "Q1") => st.readState(root, { readOnly: true }).ideas!.find(i => i.id === id)!;
const act = (a: Record<string, unknown>, by = { designer: true }) => mod.apply(root, a as never, by);
const proceed = () => act({ kind: "idea-verdict", id: "Q1", look: "L-T5", verdict: "proceed" });
const done = (by = { designer: true }) => act({ kind: "idea-done", id: "Q1" }, by);
/** Reviewed as a page or app from before T1027 sends it: with the build it shows, and an ID of its own. */
const reviewed = (id = "Q1") => act({ kind: "idea-reviewed", id, build: { at: idea(id).prototype?.verdict?.at, cards: idea(id).build?.cards }, key: "press-1001" });
const change = () => act({ kind: "idea-change", id: "Q1" });
const say = (text: string) => act({ kind: "question", text, followUp: "Q1" });
const mark = () => have("ideas.json", {}).Q1, mark2 = (id: string) => have("ideas.json", {})[id];
const at = (min: number) => new Date(Date.now() + min * 60_000).toISOString();

/** Q1's cards are `ids`: linked as the PM's `ringmaster next add --idea` leaves them. */
const link = (...ids: string[]) => put(file("questions.json"), [{ id: "Q1", at: at(-90), text: "A rail for ideas", brainstorm: true, tasks: ids, studies: ["T5"] }]);
/** What is queued, and what has been taken beside the study's own T5 (its look up, its session not done: it stays in review). */
const queue = (...cards: string[]) => put(file("next.json"), cards.map(id => ({ id, at: at(-1), text: id, category: "feature" })));
const taken = (...cards: Card[]) => put(file("taken.json"), [{ id: "T5", text: "A study of the rail", at: at(-80) }, ...cards.map(c => ({ text: c.id, at: at(0), ...c }))]);
/** Who is on what: eng1 building `id`. */
const busy = (id: string) => put(file("team-status.json"), { people: [{ who: "PM", now: "" }, { who: "eng1", now: `${id}: building it` }] });
const landed = (id: string) => ({ id, finished: { at: at(0), by: "merge" } });
const start = () => {
  link(); queue(); taken();
  put(file("question-answers.json"), { Q1: { at: at(-89), text: "Here is how." } });
  put(file("board-ids.json"), { last: { Q: 1, T: 20 } });
  put(path.join(previews, "rail/index.html"), "<title>The rail</title>");
  put(path.join(previews, ".studies.json"), { rail: { project: "proj", card: "T5", at: at(-35) } });
  put(file("decisions.json"), { decide: [], run: [], look: [{ id: "L-T5", title: "Rail (T5): the prototype", what: "Open it", link: "http://localhost:4790/rail/", study: true, feature: "Rail", asked: at(-30) }] });
};
/** Proceed pressed, then three cards queued from it, all landed. */
const built = () => { start(); expect(proceed()).toBe(""); link("T10", "T11", "T12"); taken(landed("T10"), landed("T11"), landed("T12")); };

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "t909-"));
  previews = path.join(dir, "previews");
  put(path.join(dir, "machine.json"), { projects: [], previewsDir: previews });
  vi.stubEnv("RINGMASTER_CONFIG", path.join(dir, "machine.json"));
  vi.stubEnv("RINGMASTER_STATE_ROOT", path.join(dir, "states"));
  mod = await import("../core/board/actions.mjs");
  ({ setWorkStarter } = await import("../core/discovery.mjs"));
  ({ olderDrop, olderDropVerdict } = await import("./older-drop"));
  st = await import("../core/board/state.mjs");
  ledger = await import("../core/ledger.mjs");
  ({ DONE_FROM } = await import("../core/board/ideas.mjs"));
  extras = await import("../core/board/idea-extras.mjs");
});
afterAll(() => { vi.unstubAllEnvs(); fs.rmSync(dir, { recursive: true, force: true }); });
beforeEach(() => {
  setWorkStarter({ spawn: () => ({ on() {}, unref() {} }), problem: () => "" } as never); // no discovery worker (T1042) is run
  root = fs.mkdtempSync(path.join(dir, "proj-"));
  data = path.join(root, ".ringmaster");
  put(path.join(data, "config.json"), { name: "proj" });
  fs.rmSync(path.join(dir, "states"), { recursive: true, force: true });
  mod.setAskerStarter(() => {});
  vi.stubEnv("RINGMASTER_ASKER", "");
});
afterEach(() => { mod.setAskerStarter(null); setWorkStarter(null); });

describe("an idea after Proceed", () => {
  it("stays in Ideas from the press, and counts its cards as they are queued, started and landed", () => {
    start();
    expect(proceed()).toBe("");
    expect(idea()).toMatchObject({ state: "active", badge: "Tasks being written", build: { landed: 0, total: 0 } });
    link("T10", "T11", "T12"); queue("T10", "T11", "T12");
    expect(idea()).toMatchObject({ state: "active", badge: "Building 0 of 3" });
    queue("T12"); taken(landed("T10"), { id: "T11" });
    expect(idea()).toMatchObject({ badge: "Building 1 of 3", build: { landed: 1, total: 3 } });
    expect(idea().you).toBeUndefined();
  });
  it("all landed: Shipped, and still Active until the designer says Done", () => {
    built();
    expect(idea()).toMatchObject({ state: "active", badge: "Shipped, 3 tasks", build: { landed: 3, total: 3 } });
    expect(idea().you).toBeUndefined();
  });
  it("the prototype's own card, still in review, isn't counted", () => {
    built();
    expect(idea().cards).toContain("T5");
    expect(idea().build!.total).toBe(3);
  });
  it("a card closed or dropped leaves the count (T1027), one queued before the press too", () => {
    start(); link("T9"); queue("T9");
    expect(proceed()).toBe("");
    expect(idea().badge).toBe("Building 0 of 1");
    link("T9", "T10", "T11"); queue(); // T9 dropped from Queued
    taken({ id: "T10", closed: { at: at(0), reason: "not needed" } }, { id: "T11" });
    expect(idea()).toMatchObject({ badge: "Building 0 of 1", build: { cards: ["T11"] } });
  });
  it("a card queued after it was built takes it back to Building", () => {
    built();
    link("T10", "T11", "T12", "T13"); queue("T13");
    expect(idea().badge).toBe("Building 3 of 4");
  });
  it("a decide of the build waiting on the designer is said", () => {
    start();
    expect(proceed()).toBe("");
    link("T10", "T11"); queue("T11"); taken({ id: "T10" });
    put(file("decisions.json"), { look: [], run: [], decide: [{ id: "D-Q1rail", title: "Rail: left or right?", q: "Left or right?", asked: at(0) }] });
    expect(idea()).toMatchObject({ badge: "Needs you: a decide", you: true });
  });
});

describe("a Proceed from before T909", () => {
  /** The mark as it was kept then: no `own`. */
  const older = () => { const { own: _o, ...v } = have("ideas.json", {}).Q1.verdict; put(file("ideas.json"), { Q1: { verdict: v } }); };
  it("with no cards queued from it, is out of Ideas as it was", () => {
    start();
    expect(proceed()).toBe(""); older();
    const was = mark().verdict, before = new Date(Date.parse(DONE_FROM) - 86_400_000).toISOString();
    put(file("questions.json"), [{ ...have("questions.json", [])[0], at: before }]); put(file("question-answers.json"), { Q1: { at: before, text: "Here is how." } });
    put(file("ideas.json"), { Q1: { verdict: { ...was, at: before } } }); put(file("taken.json"), []);
    expect(idea()).toMatchObject({ state: "done", reason: "in Build and Deploy" });
    expect(idea().build).toBeUndefined();
  });
  it("with cards queued from it, is in Ideas with its count, until Done", () => {
    built(); older();
    expect(idea()).toMatchObject({ state: "active", badge: "Shipped, 3 tasks", build: { landed: 3, total: 3 } });
    expect(done()).toBe("");
    expect(idea().state).toBe("done");
  });
});

describe("Done", () => {
  it("moves the idea to Done, with no ledger line and no bell; a second press changes nothing", () => {
    built();
    const was = [bells(), entries()];
    expect(done()).toBe("");
    expect(idea()).toMatchObject({ state: "done", prototype: { verdict: { how: "proceed" } } });
    expect(idea().badge).toBeUndefined();
    const now = have("ideas.json", {});
    expect(done()).toBe("");
    expect(have("ideas.json", {})).toEqual(now);
    expect([bells(), entries()]).toEqual(was);
  });
  it("is taken while its tasks are still being built or queued: they go on, and none of them brings it back", () => {
    start(); expect(proceed()).toBe("");
    link("T10", "T11"); queue("T11"); taken({ id: "T10" }); busy("T10");
    expect(done()).toBe("");
    expect(idea()).toMatchObject({ state: "done", still: "1 task still being built, 1 task still queued" });
    expect(have("next.json", [])).toHaveLength(1);
    queue(); taken(landed("T10"), landed("T11"));
    expect(idea().state).toBe("done");
    expect(idea().still).toBeUndefined();
  });
  it("Pick up brings it back, and so does a message, which rings as any does", async () => {
    built();
    expect(done()).toBe("");
    expect(act({ kind: "idea-pickup", id: "Q1" })).toBe("");
    expect(idea()).toMatchObject({ state: "active", badge: "Shipped, 3 tasks" });
    expect(act({ kind: "idea-pickup", id: "Q1" })).toBe("Q1 is Active already");
    await new Promise(r => setTimeout(r, 5));
    expect(done()).toBe("");
    await new Promise(r => setTimeout(r, 5));
    expect(say("And on the phone?")).toBe("");
    expect(idea().state).toBe("active");
    expect(mark().pickedUp).toEqual(expect.any(String));
  });
  it("is taken from a parked idea, and takes no idea that is dropped or isn't there", () => {
    start();
    expect(act({ kind: "idea-park", id: "Q1", how: "later" })).toBe("");
    expect(done()).toBe("");
    expect(idea().state).toBe("done");
    expect(mark().parked).toBeUndefined();
    start(); put(file("ideas.json"), { Q1: { dropped: { at: at(3), reason: "no use" } } }); put(file("decisions.json"), {}); put(file("taken.json"), []);
    expect(done()).toBe("Q1 is dropped already");
    expect(act({ kind: "idea-done", id: "Q9" })).toBe("no idea Q9 on this board");
  });
  it("needs the board page's key: no tool presses it, nor Change", () => {
    built();
    const was = have("ideas.json", {});
    expect(done({ designer: false })).toMatch(/^Only the designer/);
    expect(act({ kind: "idea-reviewed", id: "Q1" }, { designer: false })).toMatch(/^Only the designer/);
    expect(act({ kind: "idea-change", id: "Q1" }, { designer: false })).toMatch(/^Only the designer/);
    expect(have("ideas.json", {})).toEqual(was);
  });
  it("Change on its Proceed is refused as ever once the PM has started", () => {
    built(); expect(done()).toBe("");
    expect(change()).toMatch(/^The PM has started/);
  });
});

describe("what brings a Done idea back is kept (T1027): only Done puts it back in Done", () => {
  /** The board's own look, which keeps it; any other look writes nothing. */
  const seen = () => { st.readState(root); };
  const asks = (kind: "look" | "decide", item: Record<string, unknown>) => put(file("decisions.json"), { decide: [], run: [], look: [], [kind]: [{ asked: at(1), ...item }] });

  it.each([
    ["a look answered Good", "look", { id: "L-Q1rail", title: "The rail (Q1), again", what: "Open it", link: "http://localhost:4790/rail/", study: true, feature: "Rail" }],
    ["a decide withdrawn", "decide", { id: "D-Q1rail", q: "The rail (Q1): which side?", what: "Which side?", options: ["Left", "Right"], rec: "Left" }],
  ] as const)("%s leaves it Active", (_what, kind, item) => {
    built();
    expect(done()).toBe("");
    asks(kind, item);
    expect(idea()).toMatchObject({ state: "active", you: true });
    expect(mark().done).toBeTruthy(); // a look at the board that may write nothing wrote nothing
    seen();
    expect(mark()).toMatchObject({ back: expect.any(String) });
    expect(mark().done).toBeUndefined();
    put(file("decisions.json"), { decide: [], run: [], look: [] });
    expect(idea()).toMatchObject({ state: "active", badge: "Shipped, 3 tasks" });
    expect(done()).toBe("");
    seen();
    expect(idea().state).toBe("done");
  });
  it("a Done idea nothing came to keeps its Done", () => {
    built();
    done();
    const was = mark();
    seen();
    expect(mark()).toEqual(was);
  });

  /** Q1 as the rules before the designer's Done left it: its one card landed before that day, no mark. */
  const older = () => {
    const before = (days: number) => new Date(Date.parse(DONE_FROM) - days * 86_400_000).toISOString();
    start();
    put(file("questions.json"), [{ id: "Q1", at: before(9), text: "A rail for ideas", brainstorm: true, tasks: ["T10"] }]);
    put(file("question-answers.json"), { Q1: { at: before(9), text: "Here is how." } });
    put(file("taken.json"), [{ id: "T10", text: "T10", at: before(8), finished: { at: before(7), by: "merge" } }]);
    put(file("decisions.json"), { decide: [], run: [], look: [] });
    fs.rmSync(path.join(previews, "rail"), { recursive: true, force: true }); put(path.join(previews, ".studies.json"), {});
  };
  it("one in Done by the rules before: nothing is written until something comes, then it stays Active once that is withdrawn", () => {
    older();
    seen();
    expect(idea()).toMatchObject({ state: "done", cardsDone: true });
    expect(mark()).toBeUndefined();
    asks("decide", { id: "D-Q1rail", q: "The rail (Q1): which side?", what: "Which side?", options: ["Left", "Right"], rec: "Left" });
    expect(idea()).toMatchObject({ state: "active", you: true });
    expect(mark()).toBeUndefined();
    seen();
    expect(mark()).toEqual({ back: expect.any(String) });
    const was = mark();
    seen();
    expect(mark()).toEqual(was); // once
    put(file("decisions.json"), { decide: [], run: [], look: [] });
    seen();
    expect(idea().state).toBe("active");
    expect(done()).toBe("");
    expect(idea().state).toBe("done");
  });
});

describe("Done while a task is being written from the chat (T1027)", () => {
  it("holds once that card is made, and the next one made brings it back", async () => {
    built();
    const make = (id: string, more = {}) => ({ id, at: at(0), text: "Make a task", makeTask: "Q1", ...more });
    const [root1] = have("questions.json", []);
    put(file("questions.json"), [root1, make("Q2")]);
    expect(done()).toBe("");
    expect(mark().done.makes).toEqual(["Q2"]);
    put(file("question-answers.json"), { ...have("question-answers.json", {}), Q2: { at: at(1), text: "Turn the rail by itself" } });
    await new Promise(r => setTimeout(r, 5));
    st.readState(root); // the board makes the card
    const [card] = have("next.json", []);
    expect(card.at > mark().done.at).toBe(true);
    expect(mark().done.cards).toContain(card.id);
    expect(mark().done.makes).toBeUndefined();
    st.readState(root);
    expect(idea()).toMatchObject({ state: "done", still: "1 task still queued" });
    expect(mark().done).toBeTruthy();
    put(file("next.json"), [...have("next.json", []), { id: "T14", at: at(2), text: "T14", category: "feature", question: "Q1" }]);
    expect(idea().state).toBe("active");
  });
});

describe("a decide that names cards of two ideas (T1027)", () => {
  it("waiting at the Done of either, it brings neither back once answered", () => {
    built();
    const [root1] = have("questions.json", []);
    put(file("questions.json"), [root1, { id: "Q3", at: at(-50), text: "A drawer for ideas", brainstorm: true, tasks: ["T15"] }]);
    put(file("question-answers.json"), { ...have("question-answers.json", {}), Q3: { at: at(-49), text: "So." } });
    put(file("taken.json"), [...have("taken.json", []), { text: "T15", at: at(-40), ...landed("T15") }]);
    put(file("decisions.json"), { look: [], run: [], decide: [{ id: "D-both", q: "Which first?", title: "T10 or T15 first?", asked: at(1) }] });
    for (const id of ["Q1", "Q3"]) { expect(act({ kind: "idea-done", id })).toBe(""); expect(mark2(id).done.items).toEqual(["D-both"]); expect(idea(id).state).toBe("done"); }
  });
});

describe("Active over a Park, for a look asked after it (T1027)", () => {
  const over = () => {
    start(); put(file("taken.json"), []);
    link("T10"); queue("T10");
    expect(act({ kind: "idea-park", id: "Q1", how: "later" })).toBe("");
    put(file("decisions.json"), { decide: [], run: [], look: [{ id: "L-T5", title: "Rail (T5): again", what: "Open it", link: "http://localhost:4790/rail/", study: true, feature: "Rail", asked: at(1) }] });
    expect(idea()).toMatchObject({ state: "active", you: true, held: true });
  };
  it("a message in it lifts the Park: it stays Active once the look is gone, its queued card back", () => {
    over();
    expect(say("And on the phone?")).toBe("");
    expect(mark().parked).toBeUndefined();
    expect(have("next.json", []).map((c: Card) => c.id)).toEqual(["T10"]);
    expect(bells().join("\n")).toContain("wrote in the parked idea Q1");
    put(file("decisions.json"), { decide: [], run: [], look: [] });
    expect(idea()).toMatchObject({ state: "active" });
    expect(idea().held).toBeUndefined();
  });
  it("untouched, it is Parked again once the look is gone", () => {
    over();
    put(file("decisions.json"), { decide: [], run: [], look: [] });
    expect(idea()).toMatchObject({ state: "parked", held: true });
  });
  const answer = (text: string, id = "L-T5") => act({ kind: "answer", id, text });
  const wide = { id: "D-Q1rail", title: "The rail (Q1)", q: "Which side?", what: "Which side?", options: ["Left", "Right"], rec: "Left" };
  const ask = (asked = at(1)) => put(file("decisions.json"), { look: [], run: [], decide: [{ ...wide, asked }] });
  /** What goes on with an idea, each pressed on one that is Active over a Park. */
  it.each<[string, () => unknown, string]>([
    ["a message in a side thread", () => act({ kind: "idea-side", id: "Q1", on: "Q1", line: "Here is how", text: "how wide?" }), "wrote in"],
    ["a Make", () => act({ kind: "question", makeTask: "Q1" }), "asked for a task from"],
    ["an option that has a study made", () => {
      put(file("question-answers.json"), { Q1: { at: at(-89), text: "What next?\n\nOptions:\na. Study: the rail\nb. Leave it" } });
      return act({ kind: "question", makeStudy: "Q1", option: "Study: the rail" });
    }, "asked for a study from"],
    ["Refine", () => act({ kind: "idea-verdict", id: "Q1", look: "L-T5", verdict: "refine", text: "thinner" }), ""],
    ["Proceed", () => proceed(), ""],
    ["Needs work on the study's own card", () => act({ kind: "study-needs-work", name: "rail", text: "thinner" }), "asked for another round of rail, on"],
    ["Go ahead on the study's own card", () => act({ kind: "study-go", name: "rail" }), "said Go ahead on rail, on"],
    ["Needs work on its look", () => answer("Needs work: thinner"), "answered L-T5 in their own words, on"],
    ["Good with a note on its look", () => answer("Good: ship it with the grey"), "answered L-T5 in their own words, on"],
    ["an option with a note on its decide", () => { ask(); return answer("Left: on the phone too", "D-Q1rail"); }, "answered D-Q1rail in their own words, on"],
    ["their own words on its decide, sent with others", () => { ask(); return act({ kind: "answers", answers: [{ id: "D-Q1rail", text: "Neither, a drawer" }] }); }, "answered D-Q1rail in their own words, on"],
  ])("%s lifts the Park: Active once the look is gone, its queued card back", (_what, press, said) => {
    over();
    expect(press()).toBe("");
    expect(mark().parked).toBeUndefined();
    expect(have("next.json", []).map((c: Card) => c.id)).toEqual(["T10"]);
    expect(bells().filter(l => JSON.parse(l).kind === "next" && JSON.parse(l).id === "T10").length).toBeGreaterThan(0);
    if (said) expect(bells().join("\n")).toContain(`The designer ${said} the parked idea Q1`);
    put(file("decisions.json"), { decide: [], run: [], look: [] });
    expect(idea().state).toBe("active");
    for (const gone of ["held", "shelved"]) expect(idea()).not.toHaveProperty(gone, expect.anything());
  });
  it("an option or a Good alone settles the item: the idea is Parked again, as the Park left it", () => {
    over();
    expect(answer("Good")).toBe("");
    expect(mark().parked).toBeDefined();
    ask();
    expect(answer("Left", "D-Q1rail")).toBe("");
    expect(mark().parked).toBeDefined();
    expect(have("next.json", [])).toEqual([]);
  });
  it("an answer a tool writes down for them, without the board page's key, lifts nothing", () => {
    over();
    expect(act({ kind: "answer", id: "L-T5", text: "Needs work: thinner" }, { designer: false })).toBe("");
    expect(mark().parked).toBeDefined();
  });
  it("words on a task of it, which finishes under the Park, don't lift it", () => {
    start(); link("T10"); taken({ id: "T10" });
    expect(act({ kind: "idea-park", id: "Q1", how: "later" })).toBe("");
    put(file("decisions.json"), { decide: [], run: [], look: [{ id: "L-T10", title: "The rail (T10)", what: "Open it", asked: at(1) }] });
    expect(answer("Needs work: thinner", "L-T10")).toBe("");
    expect(mark().parked).toBeDefined();
  });
  it("the card a Make asks for comes in Queued, and the PM is rung", () => {
    over();
    expect(act({ kind: "question", makeTask: "Q1" })).toBe("");
    const turn = have("questions.json", []).find((q: Card) => q.makeTask).id;
    put(file("question-answers.json"), { ...have("question-answers.json", {}), [turn]: { at: at(0), text: "Build the rail." } });
    put(file("decisions.json"), { decide: [], run: [], look: [] });
    st.readState(root);
    const made = have("next.json", []).find((c: Card) => c.id !== "T10");
    expect(made).toMatchObject({ text: expect.stringContaining("Build the rail.") });
    expect(bells().some(l => { const b = JSON.parse(l); return b.kind === "next" && b.id === made.id; })).toBe(true);
    expect(idea()).toMatchObject({ state: "active", cards: expect.arrayContaining(["T10", made.id]) });
    expect(idea().shelved).toBeUndefined();
  });
  it("Change on a Refine over a Park puts it back as it was: Parked, its cards out of Queued", () => {
    over();
    expect(act({ kind: "idea-verdict", id: "Q1", look: "L-T5", verdict: "refine", text: "thinner" })).toBe("");
    expect(have("next.json", [])).toHaveLength(1);
    expect(change()).toBe("");
    expect(have("next.json", [])).toEqual([]);
    expect(mark()).toMatchObject({ parked: {}, cards: [{ id: "T10" }] });
    expect(JSON.parse(bells().at(-1)!)).toMatchObject({ kind: "cancel", id: "T10" });
  });
  it("a dropped idea in Done takes a Make as before: Pick up alone brings it back", () => {
    start(); put(file("taken.json"), []); put(file("decisions.json"), {});
    olderDrop(root, "Q1");
    act({ kind: "question", makeTask: "Q1" });
    expect(mark().dropped).toBeDefined();
    expect(idea()).toMatchObject({ state: "done", dropped: true });
  });
  it("a hand Drop over a Proceed with a task open is marked for the page (held), and a message lifts it", () => {
    start(); expect(proceed()).toBe(""); link("T10"); taken({ id: "T10" });
    olderDrop(root, "Q1");
    expect(idea()).toMatchObject({ state: "active", held: true });
    expect(say("Keep it after all")).toBe("");
    expect(mark().dropped).toBeUndefined();
    expect(idea().held).toBeUndefined();
  });
});

describe("Reviewed, from a page or an app that still has it", () => {
  it("is Done: whatever build it names, and while a decide waits", () => {
    built();
    put(file("decisions.json"), { look: [], run: [], decide: [{ id: "D-Q1rail", title: "Rail: left or right?", q: "Left or right?", asked: at(0) }] });
    expect(idea().badge).toBe("Needs you: a decide");
    expect(reviewed()).toBe("");
    expect(idea().state).toBe("done");
    expect(mark().verdict.reviewed).toBeUndefined();
    expect(entries()).toHaveLength(1); // the Proceed's
    // the decide stays in For you
    expect(have("decisions.json", {}).decide).toHaveLength(1);
    expect(act({ kind: "idea-reviewed", id: "Q1", build: { at: at(-5), cards: ["T99"] } })).toBe("");
  });
  it("one given before T1027 isn't changed any more: Pick up goes on with the idea", () => {
    built();
    put(file("ideas.json"), { Q1: { ...mark(), verdict: { ...mark().verdict, reviewed: { at: at(5), key: "press-1", id: "L-T5-reviewed" } } } });
    for (const key of ["press-1", "", null]) expect(act({ kind: "idea-change", id: "Q1", reviewed: key })).toBe("Q1 is done: pick it up to go on with it");
  });
});

describe("a verdict on a later look, the idea not Done yet", () => {
  const later = () => new Promise(r => setTimeout(r, 5));
  /** Proceed, T10 landed and T11 being built from it, `queued` waiting; then a second study's look on the same idea. */
  const second = async (...queued: string[]) => {
    start(); expect(proceed()).toBe(""); await later();
    const now = new Date().toISOString();
    link("T10", "T11", ...queued); queue(...queued); taken({ id: "T10", at: now, finished: { at: now, by: "merge" } }, { id: "T11", at: now });
    await later();
    put(path.join(previews, "rail-2/index.html"), "<title>The rail again</title>");
    put(path.join(previews, ".studies.json"), { rail: { project: "proj", card: "T5", at: at(-35) }, "rail-2": { project: "proj", card: "T5", at: new Date().toISOString() } });
    put(file("decisions.json"), { decide: [], run: [], look: [{ id: "L-T5b", title: "Rail again (T5): the prototype", what: "Open it", link: "http://localhost:4790/rail-2/", study: true, feature: "Rail", asked: new Date().toISOString() }] });
    expect(idea()).toMatchObject({ badge: "Needs you: a look", prototype: { look: "L-T5b" } });
  };
  const verdict = (how: string, text?: string) => how === "drop" ? olderDropVerdict(root, "Q1", text) : act({ kind: "idea-verdict", id: "Q1", look: "L-T5b", verdict: how, ...(text ? { text } : {}) });
  /** T11 lands, as it was taken. */
  const finish = (...ids: string[]) => put(file("taken.json"), have("taken.json", []).map((c: Card) => (ids.includes(c.id) ? { ...c, finished: { at: at(0), by: "merge" } } : c)));

  it("a second Proceed: the first one's cards are still counted, with its own", async () => {
    await second();
    expect(verdict("proceed")).toBe("");
    expect(idea()).toMatchObject({ state: "active", badge: "Building 1 of 2", build: { cards: ["T10", "T11"] } });
    link("T10", "T11", "T12"); put(file("taken.json"), [...have("taken.json", []), { id: "T12", text: "T12", ...landed("T12"), at: at(0) }]);
    expect(idea().badge).toBe("Building 2 of 3");
    finish("T11");
    expect(idea().badge).toBe("Shipped, 3 tasks");
    expect(done()).toBe("");
    expect(idea().state).toBe("done");
  });
  it("a Park: the idea is Parked at once, with its why, and what is being built finishes (T1027)", async () => {
    await second("T12"); busy("T11");
    expect(verdict("park", "Not this month")).toBe("");
    // T12, never started, left Queued with it; T11 is finished, and the row says so
    expect(idea()).toMatchObject({ state: "parked", reason: "Not this month", still: "1 task still being built" });
    expect(have("next.json", [])).toEqual([]);
    finish("T11");
    expect(idea().state).toBe("parked");
    expect(idea().still).toBeUndefined();
  });
  it.each([["drop", "No use"], ["refine", "Quieter"]])("a %s: the build stays on the row; its Change goes back to the first Proceed", async (how, text) => {
    await second();
    const was = idea().build, badge = how === "refine" ? "Round 2 being made" : "Building 1 of 2";
    expect(verdict(how, text)).toBe("");
    expect(idea()).toMatchObject({ state: "active", badge, build: was });
    expect(change()).toBe("");
    expect(idea()).toMatchObject({ badge: "Needs you: a look", prototype: { look: "L-T5b", verdict: { how: "proceed" } } });
    expect(verdict(how, text)).toBe("");
    finish("T11", "T5"); // the study's own card too. The Drop took the second study alone, not the idea it is on (T1026)
    expect(idea()).toMatchObject({ state: "active", build: { landed: 2, total: 2 } });
    expect(done()).toBe("");
    expect(idea().state).toBe("done");
  });
  it("parked over its build, then picked up, or dropped by hand: picking up keeps the build, dropping says it is dropped", async () => {
    await second("T12");
    expect(verdict("park", "Not this month")).toBe("");
    expect(act({ kind: "idea-pickup", id: "Q1", cards: ["T12"] })).toBe("");
    expect(idea()).toMatchObject({ state: "active", badge: "Building 1 of 3", prototype: { verdict: { how: "proceed" } } });
    olderDrop(root, "Q1", "No use");
    expect(idea()).toMatchObject({ state: "active", dropped: true, reason: "No use" }); // T11 is still open
  });
  it("a Drop mark over a Proceed whose tasks all ended is dropped, not Shipped (T1027)", () => {
    built();
    put(file("ideas.json"), { Q1: { ...mark(), dropped: { at: at(1), reason: "No use" } } }); put(file("taken.json"), have("taken.json", []).map((t: Card) => ({ ...t, finished: { at: at(0), by: "merge" } })));
    expect(idea()).toMatchObject({ state: "done", dropped: true, reason: "No use" });
    put(file("next.json"), [{ id: "T16", at: at(1), text: "T16", question: "Q1", category: "feature" }]);
    expect(idea().state).toBe("active");
  });
  it("a Drop over the build takes the second study alone (T1026): a card can still be queued on the idea", async () => {
    await second();
    expect(verdict("drop", "No use")).toBe("");
    expect(idea()).toMatchObject({ state: "active", badge: "Building 1 of 2" });
    expect(idea().dropped).toBeUndefined();
    const add = spawnSync(process.execPath, [path.join(process.cwd(), "core/next.mjs"), "add", "More of it", "--category", "feature", "--idea", "Q1"], { encoding: "utf8", cwd: root, env: { ...process.env, RINGMASTER_PROJECT: root } });
    expect(add.stderr).not.toContain("dropped");
    expect(have("next.json", [])).toHaveLength(1);
  });
  it("a card still queued at the first Proceed, taken out by a Park, isn't lost by Pick up and then Change", async () => {
    start(); link("T12"); queue("T12"); expect(proceed()).toBe("");
    put(path.join(previews, "rail-2/index.html"), "<title>The rail again</title>");
    put(path.join(previews, ".studies.json"), { rail: { project: "proj", card: "T5", at: at(-35) }, "rail-2": { project: "proj", card: "T5", at: at(0) } });
    put(file("decisions.json"), { decide: [], run: [], look: [{ id: "L-T5b", title: "Rail again", what: "Open it", link: "http://localhost:4790/rail-2/", study: true, feature: "Rail", asked: at(0) }] });
    expect(verdict("park", "Not this month")).toBe("");
    expect(idea().state).toBe("parked");
    expect(act({ kind: "idea-pickup", id: "Q1" })).toBe("");
    expect(idea()).toMatchObject({ state: "active", badge: "Tasks being written" });
    expect(change()).toBe("");
    expect(have("ideas.json", {}).Q1.cards).toMatchObject([{ id: "T12" }]);
  });
  it("a Proceed from before T909 with no card stays off a picked-up idea", async () => {
    start(); expect(proceed()).toBe("");
    const { own: _o, ...old } = have("ideas.json", {}).Q1.verdict;
    put(file("ideas.json"), { Q1: { parked: { at: at(0), reason: "Later" }, verdict: { ...old, how: "park", at: at(0), before: { verdict: old } } } });
    expect(act({ kind: "idea-pickup", id: "Q1" })).toBe("");
    expect(idea()).toMatchObject({ state: "active" });
    expect(idea().build).toBeUndefined();
  });
  it("one given after the first was Reviewed (before T1027) starts its own count", async () => {
    await second();
    finish("T11");
    put(file("decisions.json"), { ...have("decisions.json", {}), look: [] });
    const look = { id: "L-T5b", title: "Rail again (T5): the prototype", what: "Open it", link: "http://localhost:4790/rail-2/", study: true, feature: "Rail", asked: new Date().toISOString() };
    put(file("ideas.json"), { Q1: { ...mark(), verdict: { ...mark().verdict, reviewed: { at: new Date().toISOString(), key: "press-1" } } } });
    put(file("decisions.json"), { decide: [], run: [], look: [look] });
    put(file("taken.json"), have("taken.json", []).map((c: Card) => (c.finished ? { ...c, finished: { at: new Date().toISOString(), by: "merge" } } : c)));
    expect(verdict("park", "Not this month")).toBe("");
    expect(idea()).toMatchObject({ state: "parked", reason: "Not this month" });
  });
});

describe("a saved Decided option pressed after Proceed is Done (T1027)", () => {
  const decided = () => { put(file("question-answers.json"), { Q1: { at: at(-89), text: "Here is how.\n\nOptions:\na. Decided: we build the rail\nb. Something else" } }); return act({ kind: "idea-option", id: "Q1", on: "Q1", option: "Decided: we build the rail" }); };
  it.each(["no card", "a build"])("with %s", (on) => {
    if (on === "a build") built(); else { start(); expect(proceed()).toBe(""); }
    expect(decided()).toBe("");
    expect(idea().state).toBe("done");
    // its words stay, as the conclusion
    expect(have("questions.json", [])[0].conclusion).toMatchObject({ text: "we build the rail" });
    expect(have("questions.json", [])[0].closed).toBeUndefined();
  });
});

describe("a study's own idea, Proceeded on, with no card", () => {
  const lone = () => {
    start(); put(file("questions.json"), []); put(file("taken.json"), []);
    put(path.join(previews, ".studies.json"), { rail: { project: "proj", at: at(-35) } });
    expect(act({ kind: "idea-verdict", id: "study:rail", look: "L-T5", verdict: "proceed" })).toBe("");
  };
  const on = () => idea("study:rail");
  it.each(["idea-done", "idea-reviewed"])("is done by %s, and picked up again", (kind) => {
    lone();
    expect(on()).toMatchObject({ state: "active", badge: "Tasks being written" });
    expect(act({ kind, id: "study:rail" })).toBe("");
    expect(on().state).toBe("done");
    expect(act({ kind: "idea-pickup", id: "study:rail" })).toBe("");
    expect(on()).toMatchObject({ state: "active", badge: "Tasks being written" });
  });
});

it("a build's words", () => {
  expect([[2, 5], [5, 5], [0, 0]].map(([landed, total]) => extras.buildWords({ landed: landed!, total: total! }))).toEqual(["Building 2 of 5", "Shipped, 5 tasks", "Tasks being written"]);
});
