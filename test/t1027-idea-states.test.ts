// T1027: an idea is Active, Parked or Done, and only the designer's Done ends one (core/board/ideas.mjs settle). A question
// nothing was made from and an old study's page are in the closed line at the list's foot (`aside`). Nothing vanishes: every
// idea, question and study is in one of those four places. The presses: test/t909-idea-stays-active.test.ts.
import { describe, expect, it } from "vitest";
import { DONE_FROM, ideasOf } from "../core/board/ideas.mjs";
import type { Idea } from "../core/types";

const DAY = 86_400_000, cut = Date.parse(DONE_FROM), NOW = cut + 20 * DAY;
/** `d` days after (or before) the day only Done ended an idea. */
const at = (d: number) => new Date(cut + d * DAY).toISOString();
type F = Record<string, unknown>;
const run = (f: F) => ideasOf(f, NOW).ideas;
const one = (f: F, id = "Q1") => run(f).find(i => i.id === id)!;
const place = (i: Idea) => (i.aside ? "line" : i.state);
const chat = (o: F = {}) => ({ id: "Q1", at: at(-9), text: "A rail for ideas", brainstorm: true, answer: { at: at(-9), text: "Here is how." }, ...o });
const asked = (o: F = {}) => ({ ...chat(o), brainstorm: undefined });
const queued = (id: string, d = -8, o: F = {}) => ({ id, at: at(d), text: id, category: "feature", ...o });
const landed = (id: string, d: number, o: F = {}) => ({ ...queued(id, d - 1), finished: { at: at(d), by: "merge" }, ...o });
const building = (...ids: string[]) => ({ stages: Object.fromEntries(ids.map(id => [id, { stage: "building", who: "eng1" }])) });
const page = (o: F = {}) => ({ name: "rail", title: "The rail", url: "http://localhost:4790/rail/", at: at(-9), card: "T5", ...o });
const look = (o: F = {}) => ({ id: "L-T5", title: "Rail (T5): the prototype", link: "http://localhost:4790/rail/", study: true, asked: at(1), ...o });
const verdict = (how: string, d: number, o: F = {}) => ({ how, at: at(d), study: "rail", title: "The rail", url: "", cards: ["T5"], own: ["T5"], before: {}, ...o });

describe("only the designer's Done ends an idea", () => {
  const both = { questions: [chat({ tasks: ["T1", "T2"] })], taken: [landed("T1", 1), landed("T2", 2)] };

  it("stays Active once its tasks land, and says so", () => {
    expect(one({ ...both, taken: [landed("T1", 1), queued("T2", 1)], progress: building("T2") })).toMatchObject({ state: "active", badge: "Building 1 of 2" });
    expect(one(both)).toMatchObject({ state: "active", badge: "Shipped, 2 tasks", build: { landed: 2, total: 2 } });
    expect(one(both).you).toBeUndefined();
    expect(one({ questions: [chat({ tasks: ["T1"] })], taken: [landed("T1", 1)] }).badge).toBe("Shipped, 1 task");
  });

  it("goes to Done by its mark", () => {
    expect(one({ ...both, marks: { Q1: { done: { at: at(3), cards: [], items: [] } } } })).toMatchObject({ state: "done" });
  });

  it("stays in Done what the rule before had there, and nothing that ended after", () => {
    const q = [chat({ tasks: ["T1"] })];
    expect(one({ questions: q, taken: [landed("T1", -1)] })).toMatchObject({ state: "done", cardsDone: true });
    expect(one({ questions: q, taken: [landed("T1", 1)] })).toMatchObject({ state: "active", badge: "Shipped, 1 task" });
    // one card landed before, another closed unmerged since: not all had ended
    expect(one({ questions: [chat({ tasks: ["T1", "T2"] })], taken: [landed("T1", -1), { ...queued("T2"), closed: { at: at(1) } }] })).toMatchObject({ state: "active", badge: "Shipped, 1 task" });
    expect(one({ questions: [chat({ tasks: ["T1"] })], taken: [{ ...queued("T1"), closed: { at: at(-1) } }] }).state).toBe("done");
  });

  it("a card that finished without a merge ended then, not at the release that shipped it since", () => {
    const day = (d: number) => at(d).slice(0, 10), lines = [{ text: "The rail (T1)", release: "v2.0.0" }];
    const f = (d: number) => ({ questions: [chat({ tasks: ["T1"], closed: at(-3) })], taken: [{ ...queued("T1"), finished: { at: at(d), by: "done" } }], completed: { lines, releases: [{ tag: "v2.0.0", date: day(5) }], decisions: [] } });
    expect(one(f(-4)).state).toBe("done");
    expect(one(f(1)).state).toBe("active");
  });

  it("never ends one by a finished card with no stored date", () => {
    const f = { questions: [chat({ tasks: ["T1"] })], completed: { lines: [{ text: "The rail (T1)", release: null }], releases: [], decisions: [] } };
    expect(one(f)).toMatchObject({ state: "active", badge: "Shipped, 1 task" });
  });

  it.each([
    ["a message", { questions: [chat({ tasks: ["T1"], thread: [{ id: "Q2", at: at(1), text: "And the phone?", followUp: "Q1" }] })] }],
    ["a task", { questions: [chat({ tasks: ["T1", "T2"] })], next: [queued("T2", 1)] }],
    ["a decide", { queue: { decide: [{ id: "D-Q1rail", q: "Which side?", asked: at(1) }] } }],
    ["a decide answered since", { completed: { lines: [], releases: [], decisions: [{ id: "D-Q1rail", at: at(1), title: "Which side?", answer: "Left" }] } }],
    ["a Pick up", { marks: { Q1: { pickedUp: at(1) } } }],
  ])("comes back from the old Done by %s", (_what, more) => {
    const f = { questions: [chat({ tasks: ["T1"] })], taken: [landed("T1", -1)] };
    expect(one(f).state).toBe("done");
    expect(one({ ...f, ...more }).state).toBe("active");
  });

  it("keeps a closed or archived chat in Done until something comes to it", () => {
    expect(one({ questions: [chat({ closed: at(-3), conclusion: { text: "Left side", at: at(-3) } })] })).toMatchObject({ state: "done", reason: "Left side" });
    const f = { questions: [chat({ archived: at(-3), tasks: ["T1"] })], taken: [landed("T1", 2)] };
    expect(one(f).state).toBe("active"); // its task landed since
    expect(one({ ...f, taken: [landed("T1", -4)] }).state).toBe("done");
  });
});

describe("Done with things going on", () => {
  const done = (o: F = {}) => ({ Q1: { done: { at: at(2), cards: ["T1", "T2"], items: [], ...o } } });
  const f = { questions: [chat({ tasks: ["T1", "T2"] })], taken: [queued("T1", 1)], next: [queued("T2", 1)], progress: building("T1") };

  it("stays Done while its tasks finish, and says what still goes on", () => {
    expect(one({ ...f, marks: done() })).toMatchObject({ state: "done", still: "1 task still being built, 1 task still queued" });
    // the queued one is taken, and both land
    expect(one({ ...f, next: [], taken: [queued("T1", 1), queued("T2", 3)], progress: building("T1", "T2"), marks: done() })).toMatchObject({ state: "done", still: "2 tasks still being built" });
    const all = one({ ...f, next: [], taken: [landed("T1", 4), landed("T2", 5)], progress: {}, marks: done() });
    expect(all.state).toBe("done");
    expect(all.still).toBeUndefined();
  });

  it("comes back by a message, another task, a new decide or a Pick up", () => {
    const back = (more: F) => one({ ...f, marks: done(), ...more }).state;
    expect(back({ questions: [chat({ tasks: ["T1", "T2"], thread: [{ id: "Q2", at: at(3), text: "One more", followUp: "Q1" }] })] })).toBe("active");
    expect(back({ questions: [chat({ tasks: ["T1", "T2", "T3"] })], next: [queued("T2", 1), queued("T3", 3)] })).toBe("active");
    expect(back({ queue: { decide: [{ id: "D-side", title: "Which side? (T1)", asked: at(3) }] } })).toBe("active");
    expect(back({ marks: { Q1: { ...done().Q1, pickedUp: at(3) } } })).toBe("active");
  });

  it("isn't brought back by the decide that waited at the press, nor by its answer", () => {
    const marks = done({ items: ["D-side"] });
    expect(one({ ...f, marks, queue: { decide: [{ id: "D-side", title: "Which side? (T1)", asked: at(1) }] } }).state).toBe("done");
    expect(one({ ...f, marks, completed: { lines: [], releases: [], decisions: [{ id: "D-side", at: at(3), title: "Which side? (T1)", answer: "Left" }] } }).state).toBe("done");
  });
});

describe("Parked by hand", () => {
  const f = { questions: [chat({ tasks: ["T1"], studies: ["T5"] })], studies: [page()], taken: [queued("T1", 1), queued("T5", 1, { category: "research", text: "A study of the rail" })] };
  const marks = { Q1: { parked: { at: at(2), reason: "" } } };

  it("holds over a build and a look that waited, and says what still goes on", () => {
    const built = { ...f, taken: [f.taken[0], { ...f.taken[1], finished: { at: at(1), by: "merge" } }], progress: building("T1") };
    expect(one({ ...built, marks })).toMatchObject({ state: "parked", still: "1 task still being built" });
    expect(one({ ...built, marks: { Q1: { parked: { at: at(2), reason: "" }, verdict: verdict("proceed", 1) } } }).state).toBe("parked");
    expect(one({ ...f, marks, queue: { look: [look()] } }).state).toBe("parked");
    expect(one({ ...f, marks, queue: { look: [look({ asked: at(3) })] } })).toMatchObject({ state: "active", badge: "Needs you: a look" });
  });

  it("keeps an old reason, and needs none", () => {
    expect(one({ questions: [chat()], marks: { Q1: { parked: { at: at(-2), reason: "after the launch" } } } }).reason).toBe("after the launch");
    expect(one({ questions: [chat()], marks }).reason).toBeUndefined();
  });

  it("shows a study made from a parked study before its first page is up", () => {
    const own = { studies: [page()], taken: [queued("T5", -9, { category: "research", text: "A study of the rail", finished: { at: at(-8), by: "merge" } })], marks: { "study:rail": { parked: { at: at(2), reason: "" } } } };
    expect(one(own, "study:rail").state).toBe("parked");
    expect(one({ ...own, next: [{ id: "T6", at: at(3), from: "T5", category: "research", text: "A study of the phone's rail" }] }, "study:rail")).toMatchObject({ state: "active", badge: "Round 1 being made" });
  });
});

describe("how an Active one stands", () => {
  const f = { questions: [chat({ tasks: ["T1"], studies: ["T5"] })], studies: [page()], taken: [queued("T5", -9, { category: "research", text: "A study of the rail" })] };
  it("says what needs the designer, the round, the build, or that it's the talk", () => {
    expect(one({ questions: [chat()] })).toMatchObject({ state: "active", badge: "Talking" });
    expect(one({ ...f, queue: { look: [look()] } })).toMatchObject({ badge: "Needs you: a look", you: true });
    expect(one({ ...f, queue: { decide: [{ id: "D-Q1rail", q: "Which side?", asked: at(1) }] } })).toMatchObject({ badge: "Needs you: a decide", you: true });
    expect(one(f).badge).toBe("Round 1 being made");
    expect(one({ ...f, studies: [page({ round: 3 })], marks: { Q1: { verdict: verdict("refine", 1) } } }).badge).toBe("Round 3 being made");
    expect(one({ ...f, questions: [chat({ studies: ["T5"] })], marks: { Q1: { verdict: verdict("proceed", 1) } } }).badge).toBe("Proceed: tasks being written");
    expect(one({ ...f, taken: [...f.taken, queued("T1", 2)], progress: building("T1"), marks: { Q1: { verdict: verdict("proceed", 1) } } }).badge).toBe("Building 0 of 1");
  });
});

describe("the closed line", () => {
  it("holds a question nothing was made from, until something is", () => {
    expect(one({ questions: [asked()] })).toMatchObject({ aside: "question" });
    expect(one({ questions: [asked({ archived: at(-2) })] })).toMatchObject({ aside: "question" });
    expect(one({ questions: [asked({ writingTask: at(1) })] }).aside).toBeUndefined(); // its task is being written
    expect(one({ questions: [asked({ task: "T1" })], next: [queued("T1", 1)] })).toMatchObject({ state: "active", badge: "Building 0 of 1" });
    expect(one({ questions: [asked({ task: "T1" })], next: [queued("T1", 1)] }).aside).toBeUndefined();
    // one from before questions were features, too
    const old = { questionsFrom: at(-5) };
    expect(one({ ...old, questions: [asked()] })).toMatchObject({ aside: "question" });
    expect(place(one({ ...old, questions: [asked({ task: "T1" })], next: [queued("T1", 1)] }))).toBe("active");
    expect(place(one({ ...old, questions: [asked({ task: "T1" })], taken: [landed("T1", -6)] }))).toBe("done");
  });

  it("gives a question back its row once it is parked, done or waited on", () => {
    expect(place(one({ questions: [asked()], marks: { Q1: { parked: { at: at(1), reason: "" } } } }))).toBe("parked");
    expect(place(one({ questions: [asked()], marks: { Q1: { done: { at: at(1), cards: [], items: [] } } } }))).toBe("done");
    expect(place(one({ questions: [asked()], queue: { decide: [{ id: "D-Q1rail", q: "Which?", asked: at(1) }] } }))).toBe("active");
  });

  it("holds a study's page that is decided, archived or shipped, not one still open", () => {
    const T5 = queued("T5", -9, { category: "research", text: "A study of the rail" }), id = "study:rail";
    expect(place(one({ studies: [page()], taken: [T5] }, id))).toBe("active");
    expect(one({ studies: [page()], taken: [{ ...T5, finished: { at: at(1), by: "merge" } }] }, id)).toMatchObject({ aside: "study" });
    expect(one({ studiesArchived: [page({ archived: at(-1) })] }, id)).toMatchObject({ aside: "study" });
    expect(one({ studiesDecided: [page({ decided: { how: "go", at: at(-1) } })] }, id)).toMatchObject({ aside: "study" });
    expect(place(one({ studies: [page()], marks: { [id]: { pickedUp: at(1) } } }, id))).toBe("active");
  });
});

describe("nothing vanishes", () => {
  // every way a chat, a note and a study can lie, with every way their cards and marks can
  const cards: [string, F][] = [
    ["no card", {}], ["queued", { next: [queued("T1")] }], ["building", { taken: [queued("T1")], progress: building("T1") }], ["in review", { taken: [queued("T1")], progress: { stages: { T1: { stage: "review" } } } }],
    ["landed before", { taken: [landed("T1", -1)] }], ["landed since", { taken: [landed("T1", 1)] }], ["closed", { taken: [{ ...queued("T1"), closed: { at: at(1) } }] }], ["a note", { todo: [queued("T1")] }], ["gone", {}],
  ];
  const marks: [string, F | undefined][] = [["no mark", undefined], ["done", { done: { at: at(2), cards: ["T1"], items: [] } }], ["parked", { parked: { at: at(2), reason: "" } }], ["dropped", { dropped: { at: at(2), reason: "no" } }],
    ["picked up", { pickedUp: at(2) }], ...["proceed", "refine"].map((how): [string, F] => [how, { verdict: verdict(how, 1) }]), ["reviewed", { verdict: verdict("proceed", -2, { reviewed: { at: at(-1), key: "k" } }) }]];
  const chats: [string, F][] = [["open", {}], ["archived", { archived: at(-2) }], ["closed", { closed: at(-2) }], ["old", { at: "2026-12-01T10:00:00.000Z", answer: { at: "2026-12-01T10:01:00.000Z", text: "So." } }]];
  const looks: [string, F][] = [["no look", {}], ["a look", { queue: { look: [look()] } }]];
  const pages: [string, F][] = [["open", { studies: [page()] }], ["archived", { studiesArchived: [page({ archived: at(-1) })] }], ["decided", { studiesDecided: [page({ decided: { how: "go", at: at(-1) } })] }], ["dropped", { studiesDecided: [page({ decided: { how: "drop", at: at(-1) } })] }]];
  const T5 = { ...queued("T5", -9), category: "research", text: "A study of the rail" };

  /** Each row once, in one place, with how it stands; and everything made from an idea on a row that shows. */
  const whole = (f: F, ids: string[], what: string) => {
    const { ideas, cardIdea } = ideasOf(f, NOW), rows = ideas.map(i => i.id);
    expect(new Set(rows).size, what).toBe(rows.length);
    for (const id of [...ids, ...Object.values(cardIdea)]) expect(rows, what).toContain(id);
    for (const i of ideas) {
      expect(["active", "parked", "done", "line"], what).toContain(place(i));
      if (place(i) === "active") expect(i.badge, `${what}: ${i.id}`).toBeTruthy();
      // what is being made shows: on an Active row, or in the words of a Parked or Done one
      const going = i.cards.some(c => ["building"].includes(((f.progress as { stages?: Record<string, { stage: string }> })?.stages ?? {})[c]?.stage ?? ""));
      if (going && place(i) !== "active") expect(i.still, `${what}: ${i.id}`).toBeTruthy();
    }
  };

  it("keeps every chat and question in one of the four places", () => {
    for (const kind of [chat, asked]) for (const [c, o] of chats) for (const [k, cs] of cards) for (const [m, mark] of marks) for (const [l, q] of looks)
      whole({ questions: [kind({ ...o, ...(k === "no card" ? {} : { tasks: ["T1"] }) })], ...cs, ...q, marks: mark ? { Q1: mark } : {} }, ["Q1"], `${kind === chat ? "chat" : "question"} ${c}, ${k}, ${m}, ${l}`);
  });

  it("keeps every note and study in one of them, and a study made from a study", () => {
    for (const [m, mark] of marks.slice(0, 4)) whole({ todo: [queued("T1")], marks: mark ? { T1: mark } : {} }, ["T1"], `note, ${m}`);
    for (const [p, s] of pages) for (const own of [undefined, "open", "finished"]) for (const [k, cs] of cards) for (const [m, mark] of marks) for (const [l, q] of looks) for (const child of [false, true]) {
      const t5 = own === "open" ? [T5] : own ? [{ ...T5, finished: { at: at(-1), by: "merge" } }] : [];
      const link = (l?: unknown) => ((l ?? []) as F[]).map(c => ({ ...c, from: "T5" }));
      const f = { ...cs, ...s, ...q, taken: [...t5, ...link(cs.taken)], next: [...link(cs.next), ...(child ? [{ id: "T6", at: at(3), from: "T5", category: "research", text: "A study of the phone's rail" }] : [])], marks: mark ? { "study:rail": mark } : {} };
      const what = `study ${p}, its card ${own ?? "unknown"}, ${k}, ${m}, ${l}, child ${child}`;
      whole(f, ["study:rail"], what);
      if (child && own && !(m === "done")) expect(place(one(f, "study:rail")), what).toBe("active");
    }
  });
});
