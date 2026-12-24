// T909: an idea the designer said Proceed on stays in Ideas while its cards are built, counting them as they land, until
// they press Reviewed (core/board/idea-extras.mjs buildOf, ideas.mjs settle, actions.mjs idea-reviewed). The page's side:
// test/t909-ideas-list.test.ts.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

let dir: string, root: string, data: string, previews: string;
let mod: typeof import("../core/board/actions.mjs");
let st: typeof import("../core/board/state.mjs");
let ledger: typeof import("../core/ledger.mjs");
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
let presses = 1000;
/** Reviewed as the page sends it: with the build it shows, and an ID of its own. */
const shown = () => ({ at: idea().prototype?.verdict?.at, cards: idea().build?.cards });
const reviewed = (by = { designer: true }, build: unknown = shown(), key = `press-${++presses}`) => act({ kind: "idea-reviewed", id: "Q1", build, key }, by);
const change = () => act({ kind: "idea-change", id: "Q1" });
/** Change as the page sends it on a Reviewed idea: naming the Reviewed it shows. */
const key = () => idea().prototype?.verdict?.reviewed?.key;
const unreview = (reviewed = key()) => act({ kind: "idea-change", id: "Q1", reviewed });
const at = (min: number) => new Date(Date.now() + min * 60_000).toISOString();

/** Q1's cards are `ids`: linked as the PM's `ringmaster next add --idea` leaves them. */
const link = (...ids: string[]) => put(file("questions.json"), [{ id: "Q1", at: at(-90), text: "A rail for ideas", brainstorm: true, tasks: ids, studies: ["T5"] }]);
/** What is queued, and what has been taken beside the study's own T5 (its look up, its session not done: it stays in review). */
const queue = (...cards: string[]) => put(file("next.json"), cards.map(id => ({ id, at: at(-1), text: id, category: "feature" })));
const taken = (...cards: Card[]) => put(file("taken.json"), [{ id: "T5", text: "A study of the rail", at: at(-80) }, ...cards.map(c => ({ text: c.id, at: at(1), ...c }))]);
const landed = (id: string) => ({ id, finished: { at: at(2), by: "merge" } });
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
  st = await import("../core/board/state.mjs");
  ledger = await import("../core/ledger.mjs");
  extras = await import("../core/board/idea-extras.mjs");
});
afterAll(() => { vi.unstubAllEnvs(); fs.rmSync(dir, { recursive: true, force: true }); });
beforeEach(() => {
  root = fs.mkdtempSync(path.join(dir, "proj-"));
  data = path.join(root, ".ringmaster");
  put(path.join(data, "config.json"), { name: "proj" });
  fs.rmSync(path.join(dir, "states"), { recursive: true, force: true });
  mod.setAskerStarter(() => {});
  vi.stubEnv("RINGMASTER_ASKER", "");
});
afterEach(() => mod.setAskerStarter(null));

describe("an idea after Proceed", () => {
  it("stays in Ideas from the press, and counts its cards as they are queued, started and landed", () => {
    start();
    expect(proceed()).toBe("");
    expect(idea()).toMatchObject({ state: "active", badge: "Building · no cards yet", build: { landed: 0, total: 0 } });
    link("T10", "T11", "T12"); queue("T10", "T11", "T12");
    expect(idea()).toMatchObject({ state: "active", badge: "Building · 0 of 3 landed" });
    queue("T12"); taken(landed("T10"), { id: "T11" });
    expect(idea()).toMatchObject({ badge: "Building · 1 of 3 landed", build: { landed: 1, total: 3 } });
    expect(idea().you).toBeUndefined();
  });
  it("all landed: Built, and it waits on the designer", () => {
    built();
    expect(idea()).toMatchObject({ state: "active", badge: "Built: review it", you: true, build: { landed: 3, total: 3 } });
  });
  it("the prototype's own card, still in review, isn't counted", () => {
    built();
    expect(idea().cards).toContain("T5");
    expect(idea().build!.total).toBe(3);
  });
  it("a card closed or dropped counts as finished, one queued before the press too", () => {
    start(); link("T9"); queue("T9");
    expect(proceed()).toBe("");
    expect(idea().badge).toBe("Building · 0 of 1 landed");
    link("T9", "T10", "T11"); queue(); // T9 dropped from Queued
    taken({ id: "T10", closed: { at: at(2), reason: "not needed" } }, { id: "T11" });
    expect(idea().badge).toBe("Building · 2 of 3 landed");
  });
  it("a card queued after it was built takes it back to Building", () => {
    built();
    link("T10", "T11", "T12", "T13"); queue("T13");
    expect(idea().badge).toBe("Building · 3 of 4 landed");
    expect(reviewed()).toBe("Q1 isn't built yet: 3 of 4 landed");
  });
  it("a decide of the build waiting on the designer is said, with the count", () => {
    start();
    expect(proceed()).toBe("");
    link("T10", "T11"); queue("T11"); taken({ id: "T10" });
    put(file("decisions.json"), { look: [], run: [], decide: [{ id: "D-Q1rail", title: "Rail: left or right?", q: "Left or right?", asked: at(0) }] });
    expect(idea()).toMatchObject({ badge: "Decide needs you · 0 of 2 landed", you: true });
  });
});

describe("a Proceed from before T909", () => {
  /** The mark as it was kept then: no `own`. */
  const older = () => { const { own: _o, ...v } = have("ideas.json", {}).Q1.verdict; put(file("ideas.json"), { Q1: { verdict: v } }); };
  it("with no cards queued from it, is out of Ideas as it was", () => {
    start();
    expect(proceed()).toBe(""); older();
    expect(idea()).toMatchObject({ state: "done", reason: "in Build and Deploy" });
    expect(idea().build).toBeUndefined();
    expect(reviewed()).toBe("Nothing is being built for Q1");
  });
  it("with cards queued from it, is back in Ideas with its count, and can be Reviewed", () => {
    built(); older();
    expect(idea()).toMatchObject({ state: "active", badge: "Built: review it", build: { landed: 3, total: 3 } });
    expect(reviewed()).toBe("");
    expect(idea().state).toBe("done");
  });
});

describe("Reviewed", () => {
  it("takes the idea out of Ideas, with one ledger line under the look's feature, and rings nobody", () => {
    built();
    const rung = bells();
    expect(reviewed()).toBe("");
    expect(idea()).toMatchObject({ state: "done", reason: "built and reviewed", prototype: { verdict: { how: "proceed", reviewed: { at: expect.any(String), key: expect.any(String) } } } });
    expect(idea().badge).toBeUndefined();
    expect(idea().events!.filter(e => /Reviewed/.test(e.text))).toHaveLength(1);
    expect(entries()).toMatchObject([{ id: "L-T5", answer: "Proceed" }, { id: "L-T5-reviewed", feature: "Rail", title: "A rail for ideas", answer: "Reviewed" }]);
    expect(bells()).toEqual(rung);
    expect(reviewed()).toBe("Q1 is reviewed already");
    expect(entries()).toHaveLength(2);
  });
  it("Change takes it back: its line gone, the idea waiting on it again, the Proceed standing", () => {
    built();
    const was = { mark: have("ideas.json", {}), idea: idea() };
    expect(reviewed()).toBe("");
    expect(idea().prototype!.verdict!.locked).toBeUndefined();
    expect(change()).toBe("Q1 has changed since: look again");
    expect(unreview()).toBe("");
    expect(entries()).toMatchObject([{ id: "L-T5", answer: "Proceed" }]);
    expect(have("ideas.json", {})).toEqual(was.mark);
    expect(idea()).toEqual(was.idea);
    // the Proceed itself is locked as ever
    expect(change()).toMatch(/^The PM has started/);
    expect(reviewed()).toBe("");
  });
  it("is refused while a card is being built, with no card, with no Proceed, on no idea, and without the board page's key", () => {
    const refused = (press: () => string, why: string | RegExp) => {
      const was = [have("ideas.json", {}), entries()];
      expect(press()).toMatch(why);
      expect([have("ideas.json", {}), entries()]).toEqual(was);
    };
    start();
    refused(reviewed, "Nothing is being built for Q1");
    refused(() => act({ kind: "idea-reviewed", id: "Q9" }), "no idea Q9 on this board");
    expect(proceed()).toBe("");
    refused(reviewed, "Q1 isn't built yet: it has no cards");
    link("T10", "T11"); queue("T11"); taken(landed("T10"));
    refused(reviewed, "Q1 isn't built yet: 1 of 2 landed");
    queue(); taken(landed("T10"), landed("T11"));
    refused(() => reviewed({ designer: false }), /^Only the designer/);
    expect(reviewed()).toBe("");
    refused(() => act({ kind: "idea-change", id: "Q1" }, { designer: false }), /^Only the designer/);
  });
  it("is refused on a build that has changed since the page showed it, or none", () => {
    built();
    const was = shown();
    link("T10", "T11", "T12", "T13"); taken(...["T10", "T11", "T12", "T13"].map(landed));
    for (const b of [was, { ...shown(), at: at(-5) }, null, undefined, {}]) expect(act({ kind: "idea-reviewed", id: "Q1", build: b })).toBe("Q1's build has changed since: 4 landed now, look again");
    // as many cards, another in the place of one
    link("T10", "T11", "T14"); taken(...["T10", "T11", "T14"].map(landed));
    expect(act({ kind: "idea-reviewed", id: "Q1", build: was })).toBe("Q1's build has changed since: 3 landed now, look again");
    expect(entries()).toHaveLength(1);
    expect(reviewed()).toBe("");
  });
  it("two Changes on one Reviewed take back that alone, though the Proceed could be changed", () => {
    start(); link("T10"); queue("T10");
    expect(proceed()).toBe("");
    queue(); // T10 dropped from Queued: nothing the PM started locks the Proceed
    expect(idea().badge).toBe("Built: review it");
    expect(idea().prototype!.verdict!.locked).toBeUndefined();
    expect(reviewed()).toBe("");
    const first = key();
    expect(unreview()).toBe("");
    const now = [have("ideas.json", {}), entries()];
    expect(unreview(first)).toBe("Q1 has changed since: look again");
    expect([have("ideas.json", {}), entries()]).toEqual(now);
  });
  it("a late Change from an earlier Reviewed leaves the later one", () => {
    built();
    expect(reviewed()).toBe("");
    const first = key();
    expect(unreview()).toBe("");
    expect(reviewed()).toBe("");
    expect(key()).not.toBe(first);
    const now = [have("ideas.json", {}), entries()];
    for (const late of [first, true, "", null]) expect(act({ kind: "idea-change", id: "Q1", reviewed: late })).toBe("Q1 has changed since: look again");
    expect([have("ideas.json", {}), entries()]).toEqual(now);
    expect(unreview()).toBe("");
  });
  it("is refused with no ID of its own, or one that isn't an ID", () => {
    built();
    for (const k of [undefined, "", 7, "a b c d e f", "x".repeat(65)]) expect(act({ kind: "idea-reviewed", id: "Q1", build: shown(), key: k })).toMatch(/^Reviewed needs an ID/);
    expect(entries()).toHaveLength(1);
  });
  it("never takes another line's ID, and Change never takes another line off", () => {
    built();
    const other = { id: "L-T5-reviewed", date: "2026-12-20", title: "Another", answer: "Reviewed" };
    ledger.record(other, "Else", undefined, file("decided.md"));
    expect(reviewed()).toBe("");
    expect(have("ideas.json", {}).Q1.verdict.reviewed.id).toBe("L-T5-reviewed-2");
    expect(unreview()).toBe("");
    expect(entries().filter(e => e.answer === "Reviewed")).toMatchObject([{ id: "L-T5-reviewed", title: "Another" }]);
    expect(reviewed()).toBe("");
    // a line written since under the review's own ID: neither is touched
    ledger.record({ ...other, id: "L-T5-reviewed-2" }, "Else", undefined, file("decided.md"));
    const now = entries();
    expect(unreview()).toMatch(/isn't this review's any more/);
    expect(entries()).toEqual(now);
  });
  it("Change is refused when the line in the ledger was changed since", () => {
    built();
    expect(reviewed()).toBe("");
    const f = file("decided.md"), was = fs.readFileSync(f, "utf8");
    // other words, another title, superseded, or under another feature
    for (const now of [was.replace(/— Reviewed$/m, "— Reviewed twice"), was.replace("A rail for ideas — Reviewed", "Another — Reviewed"), was.replace(/— Reviewed$/m, "— Reviewed (superseded by L-T9)"), was.replace("## Rail", "## Else")]) {
      expect(now).not.toBe(was);
      put(f, now);
      expect(unreview()).toMatch(/^L-T5-reviewed's line in the ledger isn't this review's/);
      expect(fs.readFileSync(f, "utf8")).toBe(now);
    }
    expect(idea().state).toBe("done");
  });
});

describe("a verdict on a later look, the build not Reviewed yet", () => {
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
    expect(idea()).toMatchObject({ badge: `Look needs you · 1 of ${2 + queued.length} landed`, prototype: { look: "L-T5b" } });
  };
  const verdict = (how: string, text?: string) => act({ kind: "idea-verdict", id: "Q1", look: "L-T5b", verdict: how, ...(text ? { text } : {}) });
  /** T11 lands, as it was taken. */
  const finish = (...ids: string[]) => put(file("taken.json"), have("taken.json", []).map((c: Card) => (ids.includes(c.id) ? { ...c, finished: { at: at(1), by: "merge" } } : c)));

  it("a second Proceed: the first one's cards are still counted, with its own", async () => {
    await second();
    expect(verdict("proceed")).toBe("");
    expect(idea()).toMatchObject({ state: "active", badge: "Building · 1 of 2 landed", build: { cards: ["T10", "T11"] } });
    link("T10", "T11", "T12"); put(file("taken.json"), [...have("taken.json", []), { id: "T12", text: "T12", ...landed("T12"), at: at(1) }]);
    expect(idea().badge).toBe("Building · 2 of 3 landed");
    expect(reviewed()).toBe("Q1 isn't built yet: 2 of 3 landed");
    finish("T11");
    expect(idea().badge).toBe("Built: review it");
    expect(reviewed()).toBe("");
    expect(idea()).toMatchObject({ state: "done", reason: "built and reviewed" });
  });
  it("a Park: the build stays in Ideas till Reviewed, then the idea is parked, with its why", async () => {
    await second("T12");
    expect(verdict("park", "Not this month")).toBe("");
    // T12, never started, left Queued with it: the build is the two cards the PM started
    expect(idea()).toMatchObject({ state: "active", badge: "Building · 1 of 2 landed", build: { cards: ["T10", "T11"] } });
    expect(have("next.json", [])).toEqual([]);
    finish("T11");
    expect(idea()).toMatchObject({ state: "active", badge: "Built: review it" });
    expect(reviewed()).toBe("");
    expect(idea()).toMatchObject({ state: "parked", reason: "Not this month" });
    expect(idea().build).toBeUndefined();
    expect(unreview()).toBe("");
    expect(idea()).toMatchObject({ state: "active", badge: "Built: review it" });
  });
  it.each([["drop", "No use", { state: "done", dropped: true, reason: "No use" }], ["refine", "Quieter", { state: "done", reason: "its cards are done" }]])("a %s: the same, then the idea is where it put it; its Change goes back to the first Proceed", async (how, text, after) => {
    await second();
    const was = idea().build;
    expect(verdict(how, text)).toBe("");
    expect(idea()).toMatchObject({ state: "active", badge: "Building · 1 of 2 landed", build: was });
    expect(change()).toBe("");
    expect(idea()).toMatchObject({ badge: "Look needs you · 1 of 2 landed", prototype: { look: "L-T5b", verdict: { how: "proceed" } } });
    expect(verdict(how, text)).toBe("");
    finish("T11", "T5"); // the study's own card too: a dropped idea is Active while one of its cards is open (T867)
    expect(reviewed()).toBe("");
    expect(idea()).toMatchObject(after);
  });
  it("parked over its build, then picked up, or dropped by hand: picking up keeps the build, dropping takes it off", async () => {
    await second("T12");
    expect(verdict("park", "Not this month")).toBe("");
    expect(act({ kind: "idea-pickup", id: "Q1", cards: ["T12"] })).toBe("");
    expect(idea()).toMatchObject({ state: "active", badge: "Building · 1 of 3 landed", prototype: { verdict: { how: "proceed" } } });
    expect(act({ kind: "idea-park", id: "Q1", how: "no", reason: "No use" })).toBe("");
    expect(idea().build).toBeUndefined();
  });
  it("a Drop over the build: no card can be queued on the idea", async () => {
    await second();
    expect(verdict("drop", "No use")).toBe("");
    expect(idea().state).toBe("active");
    const add = spawnSync(process.execPath, [path.join(process.cwd(), "core/next.mjs"), "add", "More of it", "--category", "feature", "--idea", "Q1"], { encoding: "utf8", cwd: root, env: { ...process.env, RINGMASTER_PROJECT: root } });
    expect(add.stderr).toContain("the designer dropped Q1");
    expect(have("next.json", [])).toEqual([]);
  });
  it("a card still queued at the first Proceed, taken out by a Park, isn't lost by Pick up and then Change", async () => {
    start(); link("T12"); queue("T12"); expect(proceed()).toBe("");
    put(path.join(previews, "rail-2/index.html"), "<title>The rail again</title>");
    put(path.join(previews, ".studies.json"), { rail: { project: "proj", card: "T5", at: at(-35) }, "rail-2": { project: "proj", card: "T5", at: at(0) } });
    put(file("decisions.json"), { decide: [], run: [], look: [{ id: "L-T5b", title: "Rail again", what: "Open it", link: "http://localhost:4790/rail-2/", study: true, feature: "Rail", asked: at(0) }] });
    expect(verdict("park", "Not this month")).toBe("");
    expect(idea().state).toBe("parked");
    expect(act({ kind: "idea-pickup", id: "Q1" })).toBe("");
    expect(idea()).toMatchObject({ state: "active", badge: "Building · no cards yet" });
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
  it("one given after the first was Reviewed starts its own count", async () => {
    await second();
    finish("T11");
    put(file("decisions.json"), { ...have("decisions.json", {}), look: [] });
    const look = { id: "L-T5b", title: "Rail again (T5): the prototype", what: "Open it", link: "http://localhost:4790/rail-2/", study: true, feature: "Rail", asked: new Date().toISOString() };
    expect(reviewed()).toBe("");
    put(file("decisions.json"), { decide: [], run: [], look: [look] });
    put(file("taken.json"), have("taken.json", []).map((c: Card) => (c.finished ? { ...c, finished: { at: new Date().toISOString(), by: "merge" } } : c)));
    expect(verdict("park", "Not this month")).toBe("");
    expect(idea()).toMatchObject({ state: "parked", reason: "Not this month" });
  });
});

describe("an idea decided in its chat after Proceed", () => {
  const decided = () => { put(file("question-answers.json"), { Q1: { at: at(-89), text: "Here is how.\n\nOptions:\na. Decided: we build the rail\nb. Something else" } }); return act({ kind: "idea-option", id: "Q1", on: "Q1", option: "Decided: we build the rail" }); };
  it("with no card is out of Ideas", () => {
    start(); expect(proceed()).toBe("");
    put(file("taken.json"), [{ id: "T5", text: "A study of the rail", at: at(-80), finished: { at: at(-1), by: "merge" } }]);
    expect(idea().badge).toBe("Building · no cards yet");
    expect(decided()).toBe("");
    expect(idea()).toMatchObject({ state: "done" });
  });
  it("with a build stays till Reviewed", () => {
    built();
    expect(decided()).toBe("");
    expect(idea()).toMatchObject({ state: "active", badge: "Built: review it" });
    expect(reviewed()).toBe("");
    expect(idea().state).toBe("done");
  });
});

describe("a study's own idea, Proceeded on, with no card", () => {
  const lone = () => {
    start(); put(file("questions.json"), []); put(file("taken.json"), []);
    put(path.join(previews, ".studies.json"), { rail: { project: "proj", at: at(-35) } });
    expect(act({ kind: "idea-verdict", id: "study:rail", look: "L-T5", verdict: "proceed" })).toBe("");
  };
  const on = () => idea("study:rail");
  const press = () => act({ kind: "idea-reviewed", id: "study:rail", build: { at: on().prototype?.verdict?.at, cards: on().build?.cards }, key: "press-lone" });
  it("can be Reviewed, which takes it out of Ideas; Change brings it back", () => {
    lone();
    expect(on()).toMatchObject({ state: "active", badge: "Building · no cards yet" });
    expect(press()).toBe("");
    expect(on()).toMatchObject({ state: "done", reason: "reviewed", prototype: { verdict: { reviewed: { key: "press-lone", none: true } } } });
    expect(act({ kind: "idea-change", id: "study:rail", reviewed: "press-lone" })).toBe("");
    expect(on()).toMatchObject({ state: "active", badge: "Building · no cards yet" });
  });
});

it("a build's words", () => {
  expect([[2, 5], [5, 5], [0, 0]].map(([landed, total]) => extras.buildWords({ landed: landed!, total: total! }))).toEqual(["Building · 2 of 5 landed", "Built: review it", "Building · no cards yet"]);
});
