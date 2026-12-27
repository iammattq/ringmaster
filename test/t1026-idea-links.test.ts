// Everything made from an idea is on that idea (T1026): the walk up its links, alone and through ideasOf.
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
// @ts-expect-error - plain JS module
import { ideaLinks, pageCards, withPageCards } from "../core/board/idea-links.mjs";
import { adoptMark } from "../core/board/idea-extras.mjs";
import { ideasOf } from "../core/board/ideas.mjs";
import { find, searchable } from "../core/board/find.mjs";

// the machine's settings are read as the modules load, so the last block's folder is set before the imports above
const dir = await vi.hoisted(async () => {
  const fs = await import("node:fs"), os = await import("node:os"), path = await import("node:path");
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "t1026-"));
  fs.writeFileSync(path.join(d, "machine.json"), JSON.stringify({ projects: [], previewsDir: path.join(d, "previews") }));
  vi.stubEnv("RINGMASTER_CONFIG", path.join(d, "machine.json"));
  vi.stubEnv("RINGMASTER_STATE_ROOT", path.join(d, "states"));
  vi.stubEnv("RINGMASTER_ASKER", "");
  return d;
});

type Card = { id: string; question?: string; idea?: string; from?: string };
type Page = { name: string; card?: string };
type F = { todo?: Card[]; next?: Card[]; taken?: Card[]; unqueued?: Card[]; studies?: Page[]; marks?: object; completed?: object };
/** The walk over made-up cards and pages; Q1's and Q2's chats are ideas, and Q1's second message is Q11. */
const links = (f: F, made: [string, string][] = []) => {
  const r = ideaLinks(f, { made, threads: new Map([["Q1", "Q1"], ["Q11", "Q1"], ["Q2", "Q2"]]) });
  return { cards: r.cardIdea as Record<string, string>, pages: Object.fromEntries(r.studyIdea) as Record<string, string> };
};

describe("the walk up", () => {
  it("follows a chain of any length to the chat at the top", () => {
    const { cards } = links({ taken: [{ id: "T1", question: "Q11" }, { id: "T2", from: "T1" }, { id: "T3", from: "T2" }], next: [{ id: "T4", from: "T3" }], unqueued: [{ id: "T5", from: "T4" }], todo: [{ id: "T6", from: "T5" }] });
    expect(cards).toEqual({ T1: "Q1", T2: "Q1", T3: "Q1", T4: "Q1", T5: "Q1", T6: "Q1" });
  });

  it("goes through the studies on the way: the page is the chat's too", () => {
    const { cards, pages } = links({ taken: [{ id: "T1" }, { id: "T2", idea: "study:one" }, { id: "T3", from: "T2" }], studies: [{ name: "two", card: "T3" }, { name: "one", card: "T1" }] }, [["T1", "Q1"]]);
    expect(cards).toEqual({ T1: "Q1", T2: "Q1", T3: "Q1" });
    expect(pages).toEqual({ one: "Q1", two: "Q1" });
  });

  it("ends at the topmost study when no chat is above it; the card over that study isn't on it", () => {
    const { cards, pages } = links({ taken: [{ id: "T1" }, { id: "T2", from: "T1" }, { id: "T3", idea: "study:one" }, { id: "T4", from: "T3" }], studies: [{ name: "two", card: "T4" }, { name: "one", card: "T2" }] });
    expect(cards).toEqual({ T2: "study:one", T3: "study:one", T4: "study:one" });
    expect(pages).toEqual({ one: "study:one", two: "study:one" });
  });

  it("ends at a missing card, page or chat, trying the card's next link first", () => {
    expect(links({ next: [{ id: "T2", from: "T1" }] }).cards).toEqual({});
    expect(links({ next: [{ id: "T2", idea: "study:gone" }, { id: "T3", question: "Q9" }] }).cards).toEqual({});
    expect(links({ taken: [{ id: "T1", question: "Q2" }], next: [{ id: "T2", idea: "study:gone", from: "T1" }, { id: "T3", question: "Q9", from: "T1" }] }).cards).toEqual({ T1: "Q2", T2: "Q2", T3: "Q2" });
  });

  it("a card's own link wins over the card it came from", () => {
    const f = { taken: [{ id: "T1", question: "Q1" }, { id: "T5" }], studies: [{ name: "page", card: "T5" }] };
    expect(links({ ...f, next: [{ id: "T2", question: "Q2", from: "T1" }] }).cards.T2).toBe("Q2");
    expect(links({ ...f, next: [{ id: "T2", idea: "study:page", from: "T1" }] }).cards.T2).toBe("study:page");
    // two chats that made it: the oldest, as before
    expect(links({ ...f, next: [{ id: "T2", question: "Q2" }] }, [["T2", "Q1"], ["T2", "Q2"]]).cards.T2).toBe("Q1");
  });

  it("a loop ends the walk, and its cards and pages agree on one idea", () => {
    expect(links({ next: [{ id: "T1", from: "T1" }, { id: "T2", from: "T3" }, { id: "T3", from: "T2" }] }).cards).toEqual({});
    const from = links({ next: [{ id: "T1", from: "T2" }, { id: "T2", from: "T1" }, { id: "T3", from: "T2" }], studies: [{ name: "b", card: "T1" }, { name: "a", card: "T2" }] });
    expect(from).toEqual({ cards: { T1: "study:a", T2: "study:a", T3: "study:a" }, pages: { a: "study:a", b: "study:a" } });
    const idea = links({ next: [{ id: "T1", idea: "study:a" }, { id: "T2", idea: "study:b" }], studies: [{ name: "b", card: "T1" }, { name: "a", card: "T2" }] });
    expect(idea).toEqual({ cards: { T1: "study:a", T2: "study:a" }, pages: { a: "study:a", b: "study:a" } });
    // below a loop with no study in it, a study is still an idea of its own
    expect(links({ next: [{ id: "T1", from: "T2" }, { id: "T2", from: "T1" }, { id: "T3", from: "T2" }], studies: [{ name: "a", card: "T3" }] })).toEqual({ cards: { T3: "study:a" }, pages: { a: "study:a" } });
  });

  it("a card queued for its own page goes on to the card it came from", () => {
    expect(links({ taken: [{ id: "T1", question: "Q1" }, { id: "T2", idea: "study:page", from: "T1" }], studies: [{ name: "page", card: "T2" }] })).toEqual({ cards: { T1: "Q1", T2: "Q1" }, pages: { page: "Q1" } });
  });

  it("two pages of one card with nothing above stay two ideas, the card with the one that recorded it", () => {
    const { cards, pages } = links({ taken: [{ id: "T1" }], next: [{ id: "T2", idea: "study:t1-b" }], studies: [{ name: "t1-b" }, { name: "a", card: "T1" }] });
    expect(pages).toEqual({ "t1-b": "study:t1-b", a: "study:a" });
    expect(cards).toEqual({ T1: "study:a", T2: "study:t1-b" });
  });

  it("a card put aside with an idea stays on it", () => {
    const f = { taken: [{ id: "T1", question: "Q1" }], studies: [{ name: "a" }, { name: "b", card: "T1" }] };
    expect(links({ ...f, marks: { Q2: { cards: [{ id: "T2" }] }, "study:a": { cards: [{ id: "T3" }] }, "study:b": { cards: [{ id: "T4" }] } } }).cards).toEqual({ T1: "Q1", T2: "Q2", T3: "study:a", T4: "Q1" });
  });
});

describe("a page's card from its address", () => {
  const f = { taken: [{ id: "T12" }, { id: "T12b" }, { id: "T40" }], completed: { lines: [{ text: "Fix: a thing (T7)" }] } };
  const card = (name: string, recorded?: string) => pageCards(f)({ name, ...(recorded ? { card: recorded } : {}) });
  it("is the one card of the board its name holds", () => {
    expect([card("t12-lights"), card("T40-lights"), card("lights-t12b"), card("t7-old")]).toEqual(["T12", "T40", "T12b", "T7"]);
  });
  it("is none when no card or more than one fits, and never replaces the recorded one", () => {
    expect([card("lights"), card("t99-lights"), card("t120-lights"), card("start12"), card("t12-t40-both")]).toEqual([undefined, undefined, undefined, undefined, undefined]);
    expect(card("t12-t99-lights")).toBe("T12");
    expect(card("t12-lights", "T40")).toBe("T40");
  });
  it("is filled in on the board's lists, which keep their other fields", () => {
    const studies = [{ name: "t12-lights", at: "x" }, { name: "lights" }];
    expect(withPageCards({ studies, studiesArchived: [], studiesDecided: [] }, f)).toEqual({ studies: [{ name: "t12-lights", at: "x", card: "T12" }, { name: "lights" }], studiesArchived: [], studiesDecided: [] });
    expect(studies[0]).toEqual({ name: "t12-lights", at: "x" });
  });
});

describe("the board's ideas", () => {
  const T0 = Date.parse("2026-12-25T12:00:00.000Z"), ago = (min: number) => new Date(T0 - min * 60_000).toISOString();
  const read = (f: Record<string, unknown>) => ideasOf(f as Parameters<typeof ideasOf>[0], T0);
  const chat = { id: "Q1", at: ago(600), text: "Kettle sounds", brainstorm: true, study: "T1", answer: { at: ago(599), text: "Three to try" } };
  const page = (name: string, card: string | undefined, min: number) => ({ name, title: name, at: ago(min), path: "/p", url: `http://localhost:4790/${name}/`, ...(card ? { card } : {}) });
  const done = (min: number) => ({ finished: { at: ago(min), by: "merge" } });
  const first = { id: "T1", at: ago(590), text: "Study: kettle sounds" }, fix = { id: "T2", at: ago(400), text: "The quiet kettle", from: "T1" }, second = { id: "T3", at: ago(200), text: "Study: the lid", from: "T2" };

  it.each<[string, Record<string, unknown>, string[]]>([
    ["the study is queued", { next: [first] }, ["T1"]],
    ["its page is up", { taken: [first], studies: [page("t1-kettles", "T1", 500)] }, ["T1"]],
    ["a task comes out of it", { taken: [{ ...first, ...done(450) }], next: [fix], studies: [page("t1-kettles", "T1", 500)] }, ["T1", "T2"]],
    ["a second study comes out of the task", { taken: [{ ...first, ...done(450) }, { ...fix, ...done(250) }], next: [second], studies: [page("t1-kettles", "T1", 500)] }, ["T1", "T2", "T3"]],
    ["the second study's page is up, no card recorded", { taken: [{ ...first, ...done(450) }, { ...fix, ...done(250) }, second], studies: [page("t3-lid", undefined, 100), page("t1-kettles", "T1", 500)] }, ["T1", "T2", "T3"]],
  ])("idea → study → task → second study is one row holding all of it: %s", (_, f, cards) => {
    const r = read({ questions: [chat], ...f });
    expect(r.ideas.map(i => i.id)).toEqual(["Q1"]);
    expect([...r.ideas[0]!.cards].sort()).toEqual(cards);
    expect(new Set(Object.values(r.cardIdea))).toEqual(new Set(["Q1"]));
  });

  it("a study's look keeps waiting on the designer on the idea it folds into: its card done, or a look that names only the page", () => {
    const f = { questions: [chat], taken: [{ ...first, ...done(450) }], studies: [page("t1-kettles", "T1", 500)] };
    for (const [id, title] of [["L-T1", "Kettle sounds"], ["L-round2", "Three to hear"]]) {
      const look = { id, title, study: true, link: "http://localhost:4790/t1-kettles/", asked: ago(30) };
      expect(read({ ...f, queue: { look: [look], decide: [], run: [] } }).ideas[0]).toMatchObject({ id: "Q1", state: "active", badge: "Needs you: a look", you: true, needs: { kind: "look", id } });
    }
    expect(read(f).ideas[0]!.you).toBeUndefined();
  });

  it("a Proceed from before its follow-ups were on the idea counts only what started since", () => {
    const at = ago(300), verdict = { how: "proceed", at, study: "t1-kettles", title: "Kettle sounds", url: "http://localhost:4790/t1-kettles/", own: ["T1"], cards: ["T1"], look: { id: "L-T1" } };
    // T2 started before the press, T3 (out of T2) after it
    const f = { questions: [chat], taken: [{ ...first, ...done(450) }, { ...fix, ...done(350) }, second], studies: [page("t1-kettles", "T1", 500)], marks: { Q1: { verdict } } };
    const q = read(f).ideas[0]! as { cards: string[]; build?: object; prototype?: { verdict?: { locked?: string } } };
    expect(q.cards).toEqual(["T1", "T2", "T3"]);
    expect(q.build).toMatchObject({ total: 1, cards: ["T3"] });
    expect(q.prototype?.verdict?.locked).toBe("The PM has started: T3 is on it");
    // one being built whose record hasn't left the queue yet is its build's too
    expect((read({ ...f, taken: f.taken.slice(0, 2), next: [second], progress: { stages: { T3: { stage: "building" } } } }).ideas[0]! as typeof q).build).toMatchObject({ total: 1, cards: ["T3"] });
    // with only T2 beside it the verdict can still be changed
    const alone = read({ ...f, taken: f.taken.slice(0, 2) }).ideas[0]! as typeof q;
    expect(alone.build).toMatchObject({ total: 0 });
    expect(alone.prototype?.verdict?.locked).toBeUndefined();
    // a Proceed a later look's Refine stands over keeps its build the same way
    const over = { how: "refine", at: ago(250), study: "t1-kettles", title: "Kettle sounds", url: verdict.url, cards: ["T1"], look: { id: "L-T1b" }, before: { verdict } };
    expect((read({ ...f, marks: { Q1: { verdict: over } } }).ideas[0]! as typeof q).build).toMatchObject({ total: 1, cards: ["T3"] });
  });

  describe("a study keeps its idea Active, whatever the idea was (T1024)", () => {
    type Row = { id: string; state: string; badge?: string; you?: boolean; needs?: { id: string } };
    const verdict = (more: object) => ({ at: ago(300), study: "t1-kettles", title: "Kettle sounds", url: "u", own: ["T1"], cards: ["T1"], look: { id: "L-T1" }, before: {}, ...more });
    const shut: [string, Record<string, unknown>][] = [
      ["archived", { questions: [{ ...chat, archived: ago(300) }] }],
      ["closed", { questions: [{ ...chat, closed: ago(300) }] }],
      ["Reviewed", { questions: [chat], marks: { Q1: { verdict: verdict({ how: "proceed", reviewed: { at: ago(290), key: "k" } }) } } }],
      ["parked", { questions: [chat], marks: { Q1: { parked: { at: ago(300), reason: "later" } } } }],
      ["dropped", { questions: [chat], marks: { Q1: { dropped: { at: ago(300), reason: "no" } } } }],
    ];
    const studies = [page("t3-lid", "T3", 100), page("t1-kettles", "T1", 500)];
    const row = (f: Record<string, unknown>) => read({ studies, ...f }).ideas.find(i => i.id === "Q1") as Row;
    const landed = [{ ...first, ...done(450) }, { ...fix, ...done(350) }];
    const item = { id: "L-lid", title: "Three lids", asked: ago(30) };

    it.each(shut)("%s, with its last study two steps down", (_, f) => {
      // finished with nothing open: as it was
      expect(row({ ...f, taken: [...landed, { ...second, ...done(90) }] }).state).not.toBe("active");
      // its look, or a decide naming its card
      const look = { ...item, study: true, link: "http://localhost:4790/t3-lid/" }, decide = { id: "D-T3-lid", q: "Which lid?", asked: ago(30) };
      expect(row({ ...f, taken: [...landed, { ...second, ...done(90) }], queue: { look: [look], decide: [], run: [] } })).toMatchObject({ state: "active", badge: "Needs you: a look", you: true, needs: { id: "L-lid" } });
      expect(row({ ...f, taken: [...landed, { ...second, ...done(90) }], queue: { look: [], decide: [decide], run: [] } })).toMatchObject({ state: "active", badge: "Needs you: a decide", you: true, needs: { id: "D-T3-lid" } });
      // being built
      expect(row({ ...f, taken: [...landed, second], progress: { stages: { T3: { stage: "building" } } } })).toMatchObject({ state: "active", badge: "Round 1 being made" });
    });

    it.each(shut.filter(([how]) => how !== "archived" && how !== "closed"))("%s, with a new study queued or being built, its first page not up yet", (_, f) => {
      const lid = { ...second, category: "research" }, up = [page("t1-kettles", "T1", 500)];
      expect(row({ ...f, studies: up, taken: landed, next: [lid] }).state).toBe("active");
      expect(row({ ...f, studies: up, taken: [...landed, lid], progress: { stages: { T3: { stage: "building" } } } }).state).toBe("active");
      // a card that only came out of it doesn't: only a dropped idea opens for one, as a fix
      expect(row({ ...f, studies: up, taken: landed, next: [{ ...lid, category: "feature" }] }).state).toBe(_ === "dropped" ? "active" : _ === "parked" ? "parked" : "done");
    });

    it("parked by hand with a look or decide waiting, it stays Parked; one asked since brings it back", () => {
      const parked = { questions: [chat], taken: [...landed, { ...second, ...done(90) }], marks: { Q1: { parked: { at: ago(60), reason: "later" } } } };
      const look = (name: string, min: number) => ({ id: `L-${name}`, title: name, asked: ago(min), study: true, link: `http://localhost:4790/${name}/` }), decide = (min: number) => ({ id: "D-T3-lid", q: "Which lid?", asked: ago(min) });
      const was = { look: [look("t1-kettles", 200), look("t3-lid", 90)], decide: [decide(80)], run: [] };
      // parked over the three of them, as a Park pressed on one of two looks leaves the other
      expect(row({ ...parked, queue: was })).toMatchObject({ state: "parked", reason: "later", prototype: { look: "L-t3-lid" } });
      expect(row({ ...parked, queue: { ...was, look: [was.look[0], look("t3-lid", 30)] } }).state).toBe("active");
      expect(row({ ...parked, queue: { ...was, decide: [decide(30)] } }).state).toBe("active");
      // on a study's own row too, whose second study is up
      const own = (min: number) => read({ taken: parked.taken, studies, marks: { "study:t1-kettles": { parked: { at: ago(60), reason: "later" } } }, queue: { ...was, look: [look("t3-lid", min)], decide: [] } }).ideas.find(i => i.id === "study:t1-kettles")!.state;
      expect([own(90), own(30)]).toEqual(["parked", "active"]);
    });

    it("a study's own row, one of several its card wrote, stays Parked with its look up", () => {
      const look = { ...item, title: "Kettles (T1)", study: true, link: "http://localhost:4790/kettles-b/" };
      const own = read({ taken: [first], studies: [page("kettles-b", "T1", 400), page("kettles-a", "T1", 500)], queue: { look: [look], decide: [], run: [] }, marks: { "study:kettles-b": { parked: { at: ago(300), reason: "later" } } } }).ideas.find(i => i.id === "study:kettles-b");
      expect(own).toMatchObject({ state: "parked", reason: "later" });
    });

    it("a Park still takes while the study it was given on, or one already going then, finishes", () => {
      const f = { taken: [first], studies: [page("t1-kettles", "T1", 500)], progress: { stages: { T1: { stage: "review" } } }, questions: [chat] };
      expect(row({ ...f, marks: { Q1: { parked: { at: ago(300) }, verdict: verdict({ how: "park" }) } } }).state).toBe("parked");
      expect(row({ ...f, marks: { Q1: { parked: { at: ago(300), reason: "later" } } } }).state).toBe("parked");
    });
  });

  describe("a verdict given on a study before it joined the idea", () => {
    type Row = { state: string; build?: object; prototype?: { verdict?: { how: string; locked?: string } } };
    const given = (how: string, min: number) => ({ how, at: ago(min), study: "t1-kettles", title: "Kettle sounds", url: "u", ...(how === "proceed" ? { own: ["T1"] } : {}), cards: ["T1"], look: { id: "L-T1" }, before: {} });
    // T0's chat card stands beside the study: started before the Proceed, it is no part of the build and no lock
    const f = { questions: [{ ...chat, tasks: ["T8"] }], taken: [{ ...first, ...done(450) }, { id: "T8", at: ago(400), text: "A stand", ...done(380) }], next: [{ ...fix, at: ago(200) }], studies: [page("t1-kettles", "T1", 500)] };
    const row = (marks: object, more = {}) => read({ ...f, ...more, marks }).ideas[0]! as Row;

    it("Proceed and its build, Refine, and Reviewed show on the idea", () => {
      expect(row({ "study:t1-kettles": { verdict: given("proceed", 300) } })).toMatchObject({ state: "active", build: { landed: 0, total: 1, cards: ["T2"] }, prototype: { verdict: { how: "proceed" } } });
      expect(row({ "study:t1-kettles": { verdict: given("refine", 300) } }, { next: [] }).prototype?.verdict).toEqual({ how: "refine", at: ago(300), via: "study:t1-kettles" });
      expect(row({ "study:t1-kettles": { verdict: { ...given("proceed", 300), reviewed: { at: ago(100), key: "k" } } } }, { next: [] })).toMatchObject({ state: "done", reason: "built" });
    });
    it("where both have one, the newest wins", () => {
      const both = (own: number, study: number) => row({ Q1: { verdict: given("refine", own) }, "study:t1-kettles": { verdict: given("proceed", study) } }).prototype?.verdict?.how;
      expect([both(300, 250), both(250, 300)]).toEqual(["proceed", "refine"]);
      expect(row({ Q1: { parked: { at: ago(100), reason: "later" } }, "study:t1-kettles": { verdict: given("proceed", 300) } }).state).toBe("parked");
    });
    describe("where the study was given several, the idea's own Proceed keeps its build", () => {
      // the idea's own: T8's page, with T9 being built from it; the other study came out of T8
      const own = { how: "proceed", at: ago(300), study: "t8-stand", title: "A stand", url: "u", own: ["T8"], cards: ["T8"], look: { id: "L-T8" }, before: {} };
      const more = { questions: [{ ...chat, study: undefined, tasks: ["T8"] }], taken: [{ ...f.taken[0], from: "T8" }, f.taken[1], { id: "T9", at: ago(290), text: "Build the stand", from: "T8" }], next: [], studies: [...f.studies, page("t8-stand", "T8", 390)], progress: { stages: { T9: { stage: "building" } } } };
      const built = { state: "active", build: { total: 1, cards: ["T9"] } };
      const chain = (v?: { how: string; at: string; before?: object }): string[] => (v ? [`${v.how} ${v.at}`, ...chain((v.before as { verdict?: typeof v })?.verdict)] : []);
      const over = (top: object, under: object) => ({ ...top, before: { verdict: under } });
      const at = (how: string, min: number) => `${how} ${ago(min)}`;
      const cases: [string, object, string[]][] = [
        ["refined twice after it", over(given("refine", 200), given("refine", 250)), [at("refine", 200), at("refine", 250), at("proceed", 300)]],
        ["refined before and after it", over(given("refine", 200), given("refine", 350)), [at("refine", 200), at("proceed", 300), at("refine", 350)]],
        ["Proceeded on and Reviewed, then refined", over(given("refine", 200), { ...given("proceed", 280), reviewed: { at: ago(250), key: "k" } }), [at("refine", 200), at("proceed", 300), at("proceed", 280)]],
        ["parked between two", over(given("refine", 200), over({ ...given("park", 220), moved: [] }, given("refine", 250))), [at("refine", 200), at("refine", 250), at("proceed", 300)]],
      ];
      it.each(cases)("%s", (_, verdict, order) => {
        const marks = { Q1: { verdict: own }, "study:t1-kettles": { verdict } };
        expect(row(marks, more)).toMatchObject({ ...built, prototype: { verdict: { how: "refine", at: ago(200) } } });
        // moved to the idea, as a press on it writes, it reads the same
        const moved = adoptMark(marks, "Q1", "study:t1-kettles");
        expect(Object.keys(moved)).toEqual(["Q1"]);
        expect(chain(moved.Q1.verdict)).toEqual(order);
        expect(row(moved, more)).toMatchObject(built);
        // and with its newest taken back
        expect(row({ Q1: moved.Q1.verdict.before }, more)).toMatchObject(built);
      });
      it("Proceeded on and Reviewed: the idea's own isn't Reviewed with it", () => {
        expect(row({ Q1: { verdict: own }, "study:t1-kettles": { verdict: { ...given("proceed", 280), reviewed: { at: ago(250), key: "k" } } } }, more)).toMatchObject(built);
      });
      it("a Park by hand between the study's two is back when the newest is taken back", () => {
        const marks = adoptMark({ Q1: { parked: { at: ago(220), reason: "later" } }, "study:t1-kettles": { verdict: over(given("refine", 200), given("refine", 250)) } }, "Q1", "study:t1-kettles");
        expect(row(marks).state).toBe("active");
        expect(row({ Q1: marks.Q1.verdict.before })).toMatchObject({ state: "parked", reason: "later" });
      });
    });
    it("Picked up since, the idea stands as it was picked up", () => {
      expect(row({ Q1: { pickedUp: ago(100) }, "study:t1-kettles": { verdict: { ...given("proceed", 300), reviewed: { at: ago(250), key: "k" } } } })).toMatchObject({ state: "active", badge: "Building 1 of 2" });
    });
    it("a Park or Drop of the study is not the idea's", () => {
      for (const how of ["park", "drop"]) expect(row({ "study:t1-kettles": { [how === "park" ? "parked" : "dropped"]: { at: ago(300) }, verdict: given(how, 300) } })).toMatchObject({ state: "active" });
    });
  });

  it("a follow-up taken off the queue after a Proceed isn't in its tasks, which are then none; one taken off before leaves them to come (T1027)", () => {
    const verdict = { how: "proceed", at: ago(300), study: "t1-kettles", title: "Kettle sounds", url: "u", own: ["T1"], cards: ["T1"], look: { id: "L-T1" }, before: {} };
    const build = (min: number) => (read({ questions: [chat], taken: [{ ...first, ...done(450) }], unqueued: [{ ...fix, unqueued: { at: ago(min), why: "not needed" } }], studies: [page("t1-kettles", "T1", 500)], marks: { Q1: { verdict } } }).ideas[0]! as { build?: object }).build;
    expect(build(200)).toBeUndefined();
    expect(build(350)).toMatchObject({ total: 0 });
  });

  it("a follow-up queued or saved before a verdict that doesn't name it leaves Change open", () => {
    const verdict = { how: "refine", at: ago(300), study: "t1-kettles", title: "Kettle sounds", url: "u", cards: ["T1"], look: { id: "L-T1" }, before: {} };
    const locked = (more: object) => (read({ questions: [chat], taken: [{ ...first, ...done(450) }], studies: [page("t1-kettles", "T1", 500)], marks: { Q1: { verdict } }, ...more }).ideas[0]! as { prototype?: { verdict?: { locked?: string } } }).prototype?.verdict?.locked;
    expect(locked({ next: [fix] })).toBeUndefined();
    expect(locked({ todo: [fix] })).toBeUndefined();
    expect(locked({ next: [{ ...fix, at: ago(200) }] })).toBe("The PM has started: T2 is on it");
    expect(locked({ taken: [{ ...first, ...done(450) }, { ...fix, at: ago(200) }] })).toBe("The PM has started: T2 is on it");
  });

  it("an empty entry among the cards an idea holds is passed over", () => {
    const r = read({ questions: [chat], taken: [first], marks: { Q1: { parked: { at: ago(100), reason: "later" }, cards: [null, { id: "T2", text: "The quiet kettle" }] } } });
    expect(r.ideas[0]).toMatchObject({ state: "parked", shelved: [{ id: "T2", text: "The quiet kettle" }] });
  });

  it("a Drop takes one study alone only when the idea has more on it", () => {
    const look = { id: "L-T1", title: "Kettle sounds", study: true, link: "http://localhost:4790/t1-kettles/", asked: ago(30) }, queue = { look: [look], decide: [], run: [] };
    const alone = (f: Record<string, unknown>) => (read({ questions: [chat], studies: [page("t1-kettles", "T1", 500)], taken: [first], queue, ...f }).ideas[0]! as { prototype: { alone?: string[] } }).prototype.alone;
    expect(alone({})).toBeUndefined();
    expect(alone({ next: [fix] })).toBeUndefined(); // the study and what came out of it is all there is
    expect(alone({ next: [fix], questions: [{ ...chat, tasks: ["T8"] }], todo: [{ id: "T8", at: ago(300), text: "A stand" }] })).toEqual(["T1", "T2"]);
    // a second study queued or being built, its page not up yet, is its own too, with what came out of it
    const lid = { ...second, category: "research", from: "T1" }, out = { id: "T4", at: ago(20), text: "Lid", from: "T3" };
    expect(alone({ next: [lid, out] })).toEqual(["T1"]);
    expect(alone({ taken: [first, lid], progress: { stages: { T3: { stage: "building" } } } })).toEqual(["T1"]);
    // a second study out of the first's task holds its own cards
    expect(alone({ taken: [first, fix, second], next: [{ id: "T4", at: ago(20), text: "Lid", from: "T3" }], studies: [page("t3-lid", "T3", 100), page("t1-kettles", "T1", 500)] })).toEqual(["T1", "T2"]);
  });

  it("a To do note dropped while it was an idea of its own stays dropped", () => {
    const f = { questions: [chat], taken: [{ ...first, ...done(450) }], todo: [{ id: "T9", at: ago(100), text: "A copper lid", from: "T1" }] };
    expect(read({ ...f, marks: { T9: { dropped: { at: ago(50), reason: "too heavy" } } } }).ideas.find(i => i.id === "T9")).toMatchObject({ state: "done", dropped: true, reason: "too heavy" });
    expect(read(f).ideas.find(i => i.id === "T9")).toMatchObject({ state: "parked", of: "Q1" });
  });

  it("a study with nothing above it is still an idea, and what came out of it is on it", () => {
    const r = read({ taken: [first, fix], studies: [page("t1-kettles", undefined, 500)] });
    expect(r.ideas.map(i => [i.id, i.state, i.cards])).toEqual([["study:t1-kettles", "active", ["T1", "T2"]]]);
  });

  it("a To do note that came out of a card is marked as that idea's and keeps its row", () => {
    expect(read({ questions: [chat], taken: [first], todo: [{ id: "T4", at: ago(5), text: "Later", from: "T1" }] }).ideas.find(i => i.id === "T4")).toMatchObject({ state: "parked", of: "Q1" });
  });
});

describe("a playable study between its rounds, on a board's own files", () => {
  let read: () => ReturnType<typeof import("../core/board/state.mjs").readState>;
  const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === "string" ? v : JSON.stringify(v)); };
  beforeAll(async () => {
    const root = path.join(dir, "proj"), previews = path.join(dir, "previews");
    put(path.join(root, ".ringmaster/config.json"), { name: "proj" });
    put(path.join(root, ".ringmaster/questions.json"), [{ id: "Q1", at: "2026-12-20T10:00:00.000Z", text: "Kettle sounds", brainstorm: true, task: "T1" }]);
    put(path.join(root, ".ringmaster/taken.json"), [{ id: "T1", at: "2026-12-20T11:00:00.000Z", text: "The quiet kettle" }, { id: "T2", at: "2026-12-21T11:00:00.000Z", text: "Study: play the lid", from: "T1" }]);
    for (const name of ["t2-lid", "t9-spoon", "site"]) { put(path.join(previews, name, "index.html"), `<title>${name === "t2-lid" ? "Lid, to play" : name}</title>`); put(path.join(previews, name, "_next/x.js"), "1"); }
    const rec = { project: "proj", at: "2026-12-22T10:00:00.000Z" };
    put(path.join(previews, ".studies.json"), { "t2-lid": { ...rec, study: true }, "t9-spoon": { ...rec, study: true, note: "Wood wins" }, site: rec });
    const { readState } = await import("../core/board/state.mjs");
    read = () => readState(root, { readOnly: true });
  });
  afterAll(() => { vi.unstubAllEnvs(); fs.rmSync(dir, { recursive: true, force: true }); });

  it("is on its idea with no look open, its page with its card; a built app that is no study stays out", () => {
    const s = read();
    expect(s.studies!.map(x => [x.name, x.card])).toEqual([["t2-lid", "T2"], ["t9-spoon", undefined]]);
    expect(s.ideas!.map(i => [i.id, i.cards]).sort()).toEqual([["Q1", ["T1", "T2"]], ["study:t9-spoon", []]]);
  });
  it("the search finds it: the idea it is on by the page's title, one of its own by its note", () => {
    const s = read(), found = (q: string) => { const hits = find(searchable(s), q); return s.ideas!.filter(i => hits.has(i.id)).map(i => i.id); };
    expect(found("lid play")).toEqual(["Q1"]);
    expect(found("wood")).toEqual(["study:t9-spoon"]);
    expect(found("zebra")).toEqual([]);
  });
});
