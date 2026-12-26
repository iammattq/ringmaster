// T1024: a study still being worked on is Active in Ideas, never "Parked: <its note>": its card open, or a look or decide
// of it waiting on the designer (core/board/ideas.mjs, the studies). Nothing else about a study's idea moves.
import { describe, expect, it } from "vitest";
import { ideasOf } from "../core/board/ideas.mjs";

const T0 = Date.parse("2026-12-06T12:00:00.000Z");
const ago = (min: number) => new Date(T0 - min * 60_000).toISOString();
type Parts = Parameters<typeof ideasOf>[0];
const NOTE = "Three kettles, one quiet";
const kettle = { name: "kettle", title: "Kettle sounds", at: ago(100), path: "/p", url: "http://localhost:4790/kettle/", note: NOTE };
const study = { ...kettle, card: "T5" };
const taken = (more = {}) => [{ id: "T5", at: ago(200), text: "Study: kettle sounds", ...more }];
const finished = taken({ finished: { at: ago(50), by: "merge" } });
const stage = (s: string) => ({ stages: { T5: { stage: s, who: "eng1" } } });
const look = { id: "L-T5", title: "Kettle sounds, round 2", study: true, link: kettle.url, asked: ago(30) };
const decide = { id: "D-T5-lid", title: "Lid on or off?", q: "On or off?", asked: ago(20) };
const queue = (q: { look?: unknown[]; decide?: unknown[] }) => ({ look: [], decide: [], run: [], ...q });
const idea = (f: Record<string, unknown>) => {
  const all = ideasOf({ studies: [study], ...f } as Parts, T0).ideas.filter(i => i.id === "study:kettle");
  expect(all).toHaveLength(1);
  return all[0]!;
};
const PARKED = { state: "parked", from: "study", reason: NOTE };

describe("a study's idea is Active", () => {
  it.each([
    ["queued", { next: taken() }, "Round 1 being made"],
    ["building", { taken: taken(), progress: stage("building") }, "Round 1 being made"],
    ["in review", { taken: taken(), progress: stage("review") }, "Round 1 being made"],
  ])("while its card is %s, with that badge, its note kept for the search and its chat's line", (_, f, badge) => {
    const i = idea(f);
    expect(i).toMatchObject({ state: "active", from: "study", badge });
    expect(i.reason).toBe(NOTE);
    expect(i.you).toBeUndefined();
  });
  it.each([
    ["its card in review", { taken: taken(), progress: stage("you") }],
    ["its card finished", { taken: finished }],
    ["no card", { studies: [kettle] }],
  ])("while its look waits: %s", (_, f) => {
    const i = idea({ ...f, queue: queue({ look: [look] }) });
    expect(i).toMatchObject({ state: "active", badge: "Needs you: a look", you: true, needs: { kind: "look", id: "L-T5", title: look.title } });
    expect(i.reason).toBe(NOTE);
  });
  it.each([
    ["its card in review", { taken: taken(), progress: stage("you") }],
    ["its card finished", { taken: finished }],
  ])("while a decide of it waits: %s", (_, f) => {
    const i = idea({ ...f, queue: queue({ decide: [decide] }) });
    expect(i).toMatchObject({ state: "active", badge: "Needs you: a decide", you: true, needs: { kind: "decide", id: "D-T5-lid" } });
    expect(i.reason).toBe(NOTE);
  });
  it("while its look names only its page: its card finished, or still building", () => {
    const page = { ...look, id: "L-round2", title: "Three kettles to hear" };
    for (const f of [{ taken: finished }, { taken: taken(), progress: stage("building") }]) expect(idea({ ...f, queue: queue({ look: [page] }) })).toMatchObject({ state: "active", badge: "Needs you: a look", you: true, needs: { kind: "look", id: "L-round2" } });
  });
  it("while one of its cards is open and another has finished; Parked once both have", () => {
    const both = (more = {}) => [...finished, { id: "T6", at: ago(40), text: "Kettle sounds, round 2", idea: "study:kettle", ...more }];
    const i = idea({ taken: both(), progress: { stages: { T6: { stage: "building", who: "eng1" } } } });
    expect(i.cards).toEqual(["T5", "T6"]);
    expect(i).toMatchObject({ state: "active", badge: "Building 0 of 1" });
    expect(idea({ taken: both({ finished: { at: ago(10), by: "merge" } }) })).toMatchObject(PARKED);
  });
  it("and with no note, has no reason", () => {
    expect(idea({ studies: [{ ...study, note: undefined }], taken: taken(), progress: stage("building") })).not.toHaveProperty("reason");
  });
  it("and leads the list while it waits, ahead of the parked ones", () => {
    const other = { ...kettle, name: "teapot", url: "http://localhost:4790/teapot/", at: ago(1) };
    const all = ideasOf({ studies: [other, study], taken: taken(), progress: stage("you"), queue: queue({ look: [look] }) } as unknown as Parts, T0).ideas;
    expect(all.map(i => [i.id, i.state])).toEqual([["study:kettle", "active"], ["study:teapot", "parked"]]);
  });
});

describe("a study's idea stays where it was", () => {
  it("parked by the designer, its card open and its look waiting: Parked, with their reason", () => {
    const marks = { "study:kettle": { parked: { at: ago(5), reason: "After the move" } } };
    for (const q of [{}, { look: [look] }]) {
      const i = idea({ taken: taken(), progress: stage("building"), queue: queue(q), marks });
      expect(i).toMatchObject({ state: "parked", reason: "After the move" });
      expect(i.badge).toBeUndefined();
    }
  });
  it("dropped by the designer, no card open: Done and dropped, a look still up or not", () => {
    const marks = { "study:kettle": { dropped: { at: ago(5), reason: "Too loud" } } };
    for (const q of [{}, { look: [look] }]) expect(idea({ taken: finished, queue: queue(q), marks })).toMatchObject({ state: "done", dropped: true, reason: "Too loud" });
  });
  it("dropped, then its card opened again: Active, and it says the look up first (T1027)", () => {
    const marks = { "study:kettle": { dropped: { at: ago(5), reason: "Too loud" } } };
    for (const [q, badge] of [[{}, "Round 1 being made"], [{ look: [look] }, "Needs you: a look"]] as const) expect(idea({ taken: taken(), progress: stage("building"), queue: queue(q), marks })).toMatchObject({ state: "active", badge });
  });
  it("its card finished, nothing waiting: Parked, its look answered too", () => {
    expect(idea({ taken: finished })).toMatchObject(PARKED);
    expect(idea({ taken: finished, queue: queue({ look: [look] }), answers: { "L-T5": "Good" } })).toMatchObject(PARKED);
  });
  it("no card, nothing waiting: Parked; another study's look or decide is not its own", () => {
    expect(idea({ studies: [kettle] })).toMatchObject(PARKED);
    const others = queue({ look: [{ ...look, id: "L-T6", title: "Teapots", link: "http://localhost:4790/teapot/" }], decide: [{ ...decide, id: "D-T6-lid" }] });
    expect(idea({ studies: [kettle], queue: others })).toMatchObject(PARKED);
    expect(idea({ taken: finished, queue: others })).toMatchObject(PARKED);
  });
  it("decided or archived: Done, a look still up or not; an open card reopens it as a fix", () => {
    const shut = [
      [{ studies: [], studiesDecided: [{ ...study, decided: { how: "go", at: ago(6), words: "The quiet one" } }] }, "The quiet one"],
      [{ studies: [], studiesArchived: [{ ...study, archived: ago(6) }] }, "archived"],
    ] as const;
    for (const [f, reason] of shut) {
      for (const q of [{}, { look: [look] }]) expect(idea({ ...f, taken: finished, queue: queue(q) })).toMatchObject({ state: "done", reason });
      expect(idea({ ...f, taken: taken(), progress: stage("building") })).toMatchObject({ state: "active", badge: "Round 1 being made" });
    }
  });
  it("Proceeded on: its build's count, in the build's words (T909), and Done once Reviewed", () => {
    const verdict = { how: "proceed", at: ago(40), study: "kettle", title: study.title, url: study.url, own: ["T5"], cards: ["T5"] };
    const build = { taken: [...taken(), { id: "T8", at: ago(10), text: "The quiet kettle", idea: "study:kettle" }], progress: { stages: { T5: { stage: "review" }, T8: { stage: "building" } } } };
    expect(idea({ ...build, marks: { "study:kettle": { verdict } } })).toMatchObject({ state: "active", badge: "Building 0 of 1" });
    const reviewed = { ...verdict, reviewed: { at: ago(1), key: "press-1" } };
    expect(idea({ taken: finished, marks: { "study:kettle": { verdict: reviewed } } })).toMatchObject({ state: "done", reason: "built" });
  });
});
