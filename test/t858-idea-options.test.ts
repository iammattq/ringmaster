// @vitest-environment jsdom
// T858: an idea is parked, dropped or decided by asking in its chat. An answer's "Park: …", "Drop: …" or "Decided: …"
// option does it once, its words kept as the reason or the conclusion, on every kind of idea; and every Active or Parked
// idea that isn't a study keeps a reply box (a Parked one, a question made into a card, a To do note).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { act, createElement } from "../board/node_modules/react";
import { createRoot, type Root } from "../board/node_modules/react-dom/client";
import { renderToStaticMarkup } from "../board/node_modules/react-dom/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { actionOf } from "../core/board/options.mjs";
import { ideasOf } from "../core/board/ideas.mjs";
import { apply as applyTo } from "../board/src/apply.mjs";
import { AnswerOptions } from "../board/src/options";
import { actsOf, settleActs } from "../board/src/ly1/QuestionThread";
import { QuestionActions } from "../board/src/ly1/QuestionActions";
import { ShapeContext, type ShapeValue } from "../board/src/ly1/shape/context";
import { IdeaChat } from "../board/src/ly1/shape/IdeaChat";
import { isPicked, pickedIdea } from "../board/src/ly1/shape/Shape";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const PARK = "Park: waits for the new login", DROP = "Drop: nobody needs it", DECIDED = "Decided: one rail, on the left, for every size", PLAIN = "Keep talking";
const OFFER = `Which?\n\nOptions:\na. ${PARK}\nb. ${DROP}\nc. ${DECIDED}\nd. ${PLAIN}`;

describe("the options' kinds", () => {
  it("Park:, Drop: and Decided: in any case, their words after; a bare word is a reply", () => {
    expect(actionOf(PARK)).toEqual({ kind: "park", words: "waits for the new login" });
    expect(actionOf("**drop:** too slow")).toEqual({ kind: "drop", words: "too slow" });
    expect(actionOf("DECIDED: yes")).toEqual({ kind: "decided", words: "yes" });
    for (const o of ["Park", "Parked: x", "Drop:", "Decide: x"]) expect(actionOf(o).kind, o).toBeNull();
  });
});

describe("the server", () => {
  let dir: string, root: string, data: string, jobs: Any[];
  let mod: typeof import("../core/board/actions.mjs"), qmod: typeof import("../core/board/questions.mjs"), paths: typeof import("../core/paths.mjs");
  const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v)); };
  const file = (name: string) => path.join(data, name);
  const have = (name: string, or: Any): Any => (fs.existsSync(file(name)) ? JSON.parse(fs.readFileSync(file(name), "utf8")) : or);
  const now = () => new Date().toISOString();
  const answer = (id: string, text: string) => put(file("question-answers.json"), { ...have("question-answers.json", {}), [id]: { at: now(), text } });
  const ideas = () => ideasOf({ questions: qmod.questionsFor(paths.projectPaths(root)), todo: have("todo.json", []), next: have("next.json", []), taken: have("taken.json", []), marks: have("ideas.json", {}) } as Any).ideas as Any[];
  const idea = (id = "Q1") => ideas().find(i => i.id === id);
  const ledger = () => { const f = paths.projectPaths(root).ledger; return fs.existsSync(f) ? fs.readFileSync(f, "utf8") : ""; };
  const press = (option: string, on = "Q1", id = "Q1") => mod.apply(root, { kind: "idea-option", id, on, option } as Any);
  const say = (text: string, id = "Q1") => mod.apply(root, { kind: "question", text, followUp: id } as Any);
  /** Every data file's text: unchanged means nothing was written. */
  const files = () => fs.readdirSync(data).sort().map(f => [f, fs.statSync(file(f)).isFile() ? fs.readFileSync(file(f), "utf8") : ""]);

  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "t858-"));
    put(path.join(dir, "machine.json"), { projects: [] });
    vi.stubEnv("RINGMASTER_CONFIG", path.join(dir, "machine.json"));
    vi.stubEnv("RINGMASTER_STATE_ROOT", path.join(dir, "states"));
    vi.stubEnv("RINGMASTER_ASKER", "");
    mod = await import("../core/board/actions.mjs");
    qmod = await import("../core/board/questions.mjs");
    paths = await import("../core/paths.mjs");
  });
  afterAll(() => { vi.unstubAllEnvs(); fs.rmSync(dir, { recursive: true, force: true }); });
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(dir, "proj-"));
    data = path.join(root, ".ringmaster");
    put(path.join(data, "config.json"), { name: "proj" });
    fs.rmSync(path.join(dir, "states"), { recursive: true, force: true });
    jobs = [];
    mod.setAskerStarter((_p: unknown, job: Any) => { jobs.push(job); });
  });
  afterEach(() => mod.setAskerStarter(null));

  // the table's rows an option can be pressed on, each with the options offered in its last answer (`on`)
  const KINDS: Record<string, () => string> = {
    "an Active Brainstorm": () => { mod.apply(root, { kind: "question", text: "A rail", brainstorm: true } as Any); answer("Q1", OFFER); return "Q1"; },
    "a question": () => { mod.apply(root, { kind: "question", text: "A rail?" } as Any); answer("Q1", OFFER); return "Q1"; },
    "a question made into a card": () => {
      put(file("questions.json"), [{ id: "Q1", at: now(), text: "A rail?", archived: now(), task: "T1" }]);
      put(file("board-ids.json"), { last: { Q: 1, T: 1 } });
      answer("Q1", "Yes.");
      expect(say("park it")).toBe("");
      answer("Q2", OFFER);
      return "Q2";
    },
    "a picked-up To do note": () => {
      put(file("todo.json"), [{ id: "T7", at: now(), text: "A rail" }]);
      expect(mod.apply(root, { kind: "idea-pickup", id: "T7", text: "park it" } as Any)).toBe("");
      answer("Q1", OFFER);
      return "Q1";
    },
  };
  for (const [name, make] of Object.entries(KINDS)) {
    it(`${name}: Park, Drop and Decided each do it, with their words kept; a second press changes nothing`, () => {
      for (const [option, want] of [
        [PARK, { state: "parked", reason: "waits for the new login" }], [DROP, { state: "done", dropped: true, reason: "nobody needs it" }],
        [DECIDED, { state: "done", reason: "one rail, on the left, for every size" }]] as const) {
        root = fs.mkdtempSync(path.join(dir, "proj-"));
        data = path.join(root, ".ringmaster");
        put(path.join(data, "config.json"), { name: "proj" });
        const on = make(), was = files();
        // offered and not pressed: the idea is as it was
        expect(idea().state).toBe("active");
        expect(files()).toEqual(was);
        expect(press(option, on)).toBe("");
        expect(idea()).toMatchObject(want);
        expect(qmod.questionsFor(paths.projectPaths(root)).find((q: Any) => q.id === "Q1")!.picks).toEqual([{ on, option, make: actionOf(option).kind, at: expect.any(String) }]);
        const after = files();
        expect(press(option, on)).toBe(`Option ${"abc"["park drop decided".split(" ").indexOf(actionOf(option).kind!)]} of ${on} is used already`);
        expect(files()).toEqual(after);
        if (option === DECIDED) expect(ledger()).toContain("one rail, on the left, for every size");
      }
    });
  }
  it("a Parked idea: a message is kept and answered and it stays parked; then Drop or Decided from its chat", () => {
    for (const [option, want] of [[DROP, { state: "done", dropped: true, reason: "nobody needs it" }], [DECIDED, { state: "done", reason: "one rail, on the left, for every size" }]] as const) {
      root = fs.mkdtempSync(path.join(dir, "proj-"));
      data = path.join(root, ".ringmaster");
      put(path.join(data, "config.json"), { name: "proj" });
      mod.apply(root, { kind: "question", text: "A rail", brainstorm: true } as Any);
      answer("Q1", "ok");
      mod.apply(root, { kind: "idea-park", id: "Q1", how: "later", reason: "later" } as Any);
      jobs = [];
      expect(say("still worth it?")).toBe("");
      expect(jobs).toMatchObject([{ id: "Q2", thread: "Q1" }]);
      expect(idea()).toMatchObject({ state: "parked", reason: "later" });
      answer("Q2", OFFER);
      expect(idea()).toMatchObject({ state: "parked", reason: "later" });
      expect(press(PARK, "Q2")).toBe("Q1 is parked already");
      expect(press(option, "Q2")).toBe("");
      expect(idea()).toMatchObject(want);
      expect(have("ideas.json", {}).Q1.parked).toBeUndefined();
    }
  });
  it("parked, then decided by the older close (an old page): Done, so no message reopens its conclusion", () => {
    KINDS["an Active Brainstorm"]();
    expect(press(PARK)).toBe("");
    expect(mod.apply(root, { kind: "brainstorm-close", id: "Q1", text: "" } as Any)).not.toBe("");
    expect(idea()).toMatchObject({ state: "parked" });
    expect(mod.apply(root, { kind: "brainstorm-close", id: "Q1", text: "one rail" } as Any)).toBe("");
    expect(idea()).toMatchObject({ state: "done", reason: "one rail" });
    const was = files();
    expect(say("and on a tablet?")).not.toBe("");
    expect(files()).toEqual(was);
  });
  it("a question made into a card: the first message goes on in the same idea, and the asker has the question and answer", () => {
    put(file("questions.json"), [{ id: "Q1", at: now(), text: "Why a rail?", archived: now(), task: "T1" }]);
    put(file("board-ids.json"), { last: { Q: 1, T: 1 } });
    answer("Q1", "Because of the phone.");
    put(file("next.json"), [{ id: "T1", at: now(), text: "Build the rail" }]);
    expect(say("and on a tablet?")).toBe("");
    expect(ideas()).toHaveLength(1);
    expect(idea()).toMatchObject({ id: "Q1", state: "active", cards: ["T1"] });
    expect(have("questions.json", [])[0]).toMatchObject({ id: "Q1", brainstorm: true, task: "T1" });
    const job = JSON.stringify(jobs.at(-1));
    for (const words of ["Why a rail?", "Because of the phone.", "and on a tablet?"]) expect(job).toContain(words);
  });
  it("a To do note: its first message picks it up, off To do, with the note and the message in the new chat", () => {
    put(file("todo.json"), [{ id: "T7", at: now(), text: "A rail\nfor ideas" }, { id: "T8", at: now(), text: "other" }]);
    expect(mod.apply(root, { kind: "idea-pickup", id: "T7", text: "x".repeat(2001) } as Any)).toMatch(/2,001 characters/);
    expect(have("todo.json", [])).toHaveLength(2);
    expect(mod.apply(root, { kind: "idea-pickup", id: "T7", text: " is it worth it? " } as Any)).toBe("");
    expect(have("todo.json", []).map((t: Any) => t.id)).toEqual(["T8"]);
    expect(idea()).toMatchObject({ state: "active", note: "T7" });
    expect(have("questions.json", [])[0].text).toBe("A rail\nfor ideas\n\nis it worth it?");
    expect(JSON.stringify(jobs.at(-1))).toContain("is it worth it?");
  });
  it("a note and a message over a question's limits together: refused, the note kept; the note alone still picks up", () => {
    const image = (n: number) => { const f = `attachments/i${n}.png`; put(file(f), n); return f; };
    put(file("todo.json"), [{ id: "T7", at: now(), text: "n".repeat(1500), images: [1, 2, 3].map(image) }]);
    expect(mod.apply(root, { kind: "idea-pickup", id: "T7", text: "m".repeat(600) } as Any)).toBe("T7 and this message together are 2,102 characters; the most is 2,000. Pick it up first, then send the message");
    expect(mod.apply(root, { kind: "idea-pickup", id: "T7", text: "see these", images: [4, 5].map(image) } as Any)).toBe("T7 and this message hold 5 images together; the most is 4. Pick it up first, then send the message");
    expect(have("todo.json", [])).toHaveLength(1);
    expect(have("questions.json", [])).toEqual([]);
    expect(jobs).toEqual([]);
    expect(mod.apply(root, { kind: "idea-pickup", id: "T7", text: "see this", images: [image(4)] } as Any)).toBe("");
    expect(have("questions.json", [])[0].images).toHaveLength(4);
    put(file("todo.json"), [{ id: "T8", at: now(), text: "n".repeat(3000) }]);
    expect(mod.apply(root, { kind: "idea-pickup", id: "T8" } as Any)).toBe("");
  });
  it("picked up, then parked again: a message to it still starts from the pick-up, never the chat before it", () => {
    mod.apply(root, { kind: "question", text: "A rail", brainstorm: true } as Any);
    answer("Q1", "the old private chat");
    const park = () => mod.apply(root, { kind: "idea-park", id: "Q1", how: "later", reason: "later" } as Any);
    expect(park()).toBe("");
    expect(mod.apply(root, { kind: "idea-pickup", id: "Q1" } as Any)).toBe("");
    const seed = have("ideas.json", {}).Q1.seed;
    expect(park()).toBe("");
    expect(have("ideas.json", {}).Q1.seed).toEqual(seed);
    jobs = [];
    expect(say("still worth it?")).toBe("");
    expect(jobs[0]).toMatchObject({ since: seed.at });
    expect(jobs[0].full).toContain("still worth it?");
    expect(jobs[0].full).not.toContain("the old private chat");
    expect(idea().state).toBe("parked");
  });
  it("parked with a queued card, then Decided: the card stays on the idea and isn't queued again", () => {
    KINDS["an Active Brainstorm"]();
    put(file("next.json"), [{ id: "T1", at: now(), text: "Build it", question: "Q1" }]);
    put(file("board-ids.json"), { last: { Q: 1, T: 1 } });
    expect(press(PARK)).toBe("");
    expect(have("next.json", [])).toEqual([]);
    expect(press(DECIDED)).toBe("");
    expect(mod.apply(root, { kind: "idea-pickup", id: "Q1", cards: ["T1"] } as Any)).toBe("Q1 is done: it's closed, so it can't be picked up");
    expect(have("next.json", [])).toEqual([]);
    expect(have("ideas.json", {}).Q1.cards).toHaveLength(1);
  });
  it("a question made into a task, then Decided: no other card is made from it, asked for or answered late", () => {
    put(file("questions.json"), [{ id: "Q1", at: now(), text: "Why a rail?", archived: now(), task: "T1" }]);
    put(file("board-ids.json"), { last: { Q: 1, T: 1 } });
    put(file("next.json"), [{ id: "T1", at: now(), text: "Build the rail" }]);
    answer("Q1", OFFER);
    expect(mod.apply(root, { kind: "question", makeStudy: "Q1" } as Any)).toBe("");
    const turn = have("questions.json", []).at(-1).id;
    expect(press(DECIDED)).toMatch(/study is being written/);
    // its writer gave no answer for an hour: Decided goes through, and an answer that comes after makes nothing
    put(file("questions.json"), have("questions.json", []).map((q: Any) => (q.id === turn ? { ...q, at: new Date(Date.now() - 3600e3).toISOString() } : q)));
    expect(press(DECIDED)).toBe("");
    answer(turn, "A study of rails");
    qmod.settleIdeas(paths.projectPaths(root), undefined, () => {});
    expect(have("questions.json", [])[0].study).toBeUndefined();
    expect(have("next.json", [])).toHaveLength(1);
    for (const a of [{ kind: "question", makeIdea: "Q1" }, { kind: "question-idea", id: "Q1", text: "A rail idea" }])
      expect(mod.apply(root, a as Any)).toBe("Q1 is closed: its conclusion is in decided.md");
    expect(have("todo.json", [])).toEqual([]);
  });
  it("a Make that timed out before Decided makes nothing though a message reopened the thread since", () => {
    put(file("questions.json"), [{ id: "Q1", at: now(), text: "Why a rail?", archived: now(), task: "T1" }]);
    put(file("board-ids.json"), { last: { Q: 1, T: 1 } });
    put(file("next.json"), [{ id: "T1", at: now(), text: "Build the rail" }]);
    answer("Q1", OFFER);
    expect(mod.apply(root, { kind: "question", makeStudy: "Q1" } as Any)).toBe("");
    const turn = have("questions.json", []).at(-1).id;
    put(file("questions.json"), have("questions.json", []).map((q: Any) => (q.id === turn ? { ...q, at: new Date(Date.now() - 3600e3).toISOString() } : q)));
    expect(press(DECIDED)).toBe("");
    expect(say("one more thing")).toBe("");
    answer(turn, "A study of rails");
    qmod.settleIdeas(paths.projectPaths(root), undefined, () => {});
    expect(have("next.json", [])).toHaveLength(1);
  });
  it("decided again: the line it supersedes is the latest by number, wherever the ledger's features put it", () => {
    KINDS["an Active Brainstorm"]();
    const f = paths.projectPaths(root).ledger;
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, "## Rails\n- B-Q1-2 · 2026-12-20 · Brainstorm: A rail — second\n\n## Brainstorms\n- B-Q1 · 2026-12-19 · Brainstorm: A rail — first (superseded by B-Q1-2)\n");
    expect(press(DECIDED)).toBe("");
    expect(ledger()).toMatch(/B-Q1-3 ·.*one rail/);
    expect(ledger()).toMatch(/second \(superseded by B-Q1-3\)/);
    expect(ledger()).toMatch(/first \(superseded by B-Q1-2\)/);
  });
  it("Decided with its card merged but still in taken.json: Done as the board shows it, so no message reopens it", () => {
    KINDS["an Active Brainstorm"]();
    put(file("taken.json"), [{ id: "T1", at: now(), text: "Build it", taken: now() }]);
    put(file("questions.json"), have("questions.json", []).map((q: Any) => ({ ...q, tasks: ["T1"] })));
    expect(press(DECIDED)).toBe("");
    put(paths.projectPaths(root).board, { people: [], done: [{ id: "T1", text: "The rail is built (T1)" }] });
    expect(say("one more thing")).toBe("Q1 is archived: unarchive it first");
  });
  it("Decided again after a response opened it: a second ledger line that supersedes the first", () => {
    KINDS["an Active Brainstorm"]();
    put(file("next.json"), [{ id: "T1", at: now(), text: "Build it" }]);
    put(file("questions.json"), have("questions.json", []).map((q: Any) => ({ ...q, tasks: ["T1"] })));
    expect(press(DECIDED)).toBe("");
    // its card is still open: Active until that's done, as Decided does today, and it takes a response
    expect(idea().state).toBe("active");
    expect(say("one more thing")).toBe("");
    const on = have("questions.json", []).at(-1).id; // (the queued card's line took a Q number too)
    answer(on, "Options:\na. Decided: two rails\nb. Keep it");
    expect(press("Decided: two rails", on)).toBe("");
    expect(ledger()).toMatch(/B-Q1-2 ·.*two rails/);
    expect(ledger()).toMatch(/B-Q1 ·.*superseded by B-Q1-2/);
  });
  it("Dropped: no message to its thread from an old page, first question or response; Active again by an open card, or Done in Ask, it takes one", () => {
    KINDS["an Active Brainstorm"]();
    expect(say("and?")).toBe("");
    answer("Q2", OFFER);
    // a card being written when it's dropped: that turn names the thread too
    expect(mod.apply(root, { kind: "question", makeTask: "Q1" } as Any)).toBe("");
    const turn = have("questions.json", []).at(-1).id;
    expect(press(DROP, "Q2")).toBe("");
    jobs = [];
    const refused = () => { const was = files(); for (const id of ["Q1", "Q2", turn]) expect(say("still there?", id), id).toBe("Q1 is dropped: it takes no messages"); expect(files()).toEqual(was); };
    refused();
    // Done over a day ago, it has left the board: dropped all the same
    const kept = have("questions.json", []);
    put(file("questions.json"), kept.map((q: Any) => (q.id === "Q1" ? { ...q, done: new Date(Date.now() - 2 * 86400e3).toISOString() } : q)));
    expect(idea()).toBeUndefined();
    refused();
    put(file("questions.json"), kept.filter((q: Any) => q.id !== turn));
    expect(jobs).toEqual([]);
    // a card of it still in progress keeps it Active, so its chat has its box
    put(file("taken.json"), [{ id: "T1", at: now(), text: "Build it", taken: now(), question: "Q1" }]);
    put(file("questions.json"), have("questions.json", []).map((q: Any) => (q.id === "Q1" ? { ...q, tasks: ["T1"] } : q)));
    expect(idea().state).toBe("active");
    expect(say("still there?")).toBe("");
    // a question marked Done in Ask is Done and not dropped: a response still opens it again
    put(file("questions.json"), [{ id: "Q9", at: now(), text: "Why a rail?", done: now() }]);
    answer("Q9", "Yes.");
    expect(say("and on a tablet?", "Q9")).toBe("");
  });
  it("refused, with nothing written: an option not offered, a plain one, an answer of another thread, an idea that isn't there", () => {
    KINDS["an Active Brainstorm"]();
    const was = files();
    expect(press("Park: never offered")).toBe("That option isn't one of Q1's");
    expect(press(PLAIN)).toBe("Option d of Q1 doesn't park, drop or decide the idea");
    expect(press(PARK, "Q9")).toBe("Q9 isn't an answer in Q1");
    expect(press(PARK, "Q1", "Q9")).toBe("no idea Q9 on this board");
    expect(mod.apply(root, { kind: "question", makeTask: "Q1", option: PARK } as Any)).toMatch(/makes no card/);
    expect(files()).toEqual(was);
  });
  it("an answer's options are used while it's the thread's last: refused, nothing written, once a reply is due or a later answer came", () => {
    KINDS["an Active Brainstorm"]();
    expect(say("and on a tablet?")).toBe("");
    const refused = () => { const was = files(); for (const o of [PARK, DROP, DECIDED]) expect(press(o)).toBe("Q1 has gone on since Q1: use its last answer"); expect(files()).toEqual(was); };
    refused();
    answer("Q2", OFFER);
    refused();
    expect(press(DECIDED, "Q2")).toBe("");
    expect(idea()).toMatchObject({ state: "done" });
  });
  it("a dropped To do note: no message picks it up, from an old page; Pick up alone restores it", () => {
    put(file("todo.json"), [{ id: "T7", at: now(), text: "A rail" }]);
    expect(mod.apply(root, { kind: "idea-park", id: "T7", how: "no", reason: "nobody needs it" } as Any)).toBe("");
    const was = files();
    expect(mod.apply(root, { kind: "idea-pickup", id: "T7", text: "is it worth it?" } as Any)).toBe("T7 is dropped: it takes no messages");
    expect(files()).toEqual(was);
    expect(mod.apply(root, { kind: "idea-pickup", id: "T7" } as Any)).toBe("");
    expect(idea()).toMatchObject({ state: "active", note: "T7" });
  });
  it("typed as a letter, it's a reply: nothing is parked and no conclusion is taken", () => {
    KINDS["an Active Brainstorm"]();
    expect(say(`c. ${DECIDED}`)).toBe("");
    expect(idea().state).toBe("active");
    expect(have("questions.json", [])[0].conclusion).toBeUndefined();
  });
});

describe("in memory, as the server (board/src/apply.mjs)", () => {
  const at = "2026-12-20T10:00:00.000Z";
  const s0 = (idea: Any = {}, q: Any = {}): Any => ({ ids: { last: { Q: 1, T: 9 } }, project: { name: "p" }, next: [], todo: [], answers: {}, queue: { decide: [], look: [], run: [] },
    questions: [{ id: "Q1", at, text: "A rail", brainstorm: true, answer: { at, text: OFFER }, ...q }],
    ideas: [{ id: "Q1", from: "brainstorm", state: "active", title: "A rail", at, cards: [], messages: 2, track: {}, events: [], ...idea }] });
  const go = (s: Any, option: string) => applyTo(s, { kind: "idea-option", id: "Q1", on: "Q1", option } as Any, at) as Any;
  it("each option does it once", () => {
    for (const [option, want] of [[PARK, { state: "parked", reason: "waits for the new login" }], [DROP, { state: "done", dropped: true }], [DECIDED, { state: "done", reason: "one rail, on the left, for every size" }]] as const) {
      const r = go(s0(), option);
      expect(r.state.ideas[0]).toMatchObject(want);
      expect(r.state.questions[0].picks).toMatchObject([{ on: "Q1", option, make: actionOf(option).kind }]);
      expect(go(r.state, option).error).toMatch(/is used already/);
    }
  });
  it("a Parked idea stays parked after a message, then each of Drop and Decided settles it", () => {
    const said = applyTo(s0({ state: "parked", reason: "later" }), { kind: "question", text: "still worth it?", followUp: "Q1" } as Any, at) as Any;
    expect(said.state.questions[0].thread).toMatchObject([{ text: "still worth it?" }]);
    expect(said.state.ideas[0]).toMatchObject({ state: "parked", reason: "later" });
    for (const [option, want] of [[DROP, { state: "done", dropped: true, reason: "nobody needs it" }], [DECIDED, { state: "done", reason: "one rail, on the left, for every size" }]] as const)
      expect(go(s0({ state: "parked", reason: "later" }), option).state.ideas[0]).toMatchObject(want);
    expect(go(s0({ state: "parked", reason: "later" }), PARK).error).toBe("Q1 is parked already");
  });
  it("a Dropped idea takes no message", () => {
    const say = (idea: Any) => applyTo(s0(idea), { kind: "question", text: "still there?", followUp: "Q1" } as Any, at) as Any;
    expect(say({ state: "done", dropped: true }).error).toBe("Q1 is dropped: it takes no messages");
    expect(say({ state: "active", dropped: true }).error).toBeUndefined();
  });
  it("refuses an option once the thread has gone on, and a message to a dropped note", () => {
    for (const answer of [undefined, { at, text: OFFER }])
      expect(go(s0({}, { thread: [{ id: "Q2", at, text: "and?", followUp: "Q1", ...(answer ? { answer } : {}) }] }), DROP).error).toBe("Q1 has gone on since Q1: use its last answer");
    const note = { ...s0(), questions: [], todo: [{ id: "T7", at, text: "A note" }], ideas: [{ id: "T7", from: "todo", state: "done", dropped: true, title: "A note", at, cards: [], messages: 0, track: {}, events: [] }] };
    expect((applyTo(note, { kind: "idea-pickup", id: "T7", text: "go on" } as Any, at) as Any).error).toBe("T7 is dropped: it takes no messages");
    expect((applyTo(note, { kind: "idea-pickup", id: "T7" } as Any, at) as Any).state.ideas).toMatchObject([{ id: "Q2", state: "active" }]);
  });
  it("a question made into a card takes a message on the same idea, open again as a Brainstorm", () => {
    const r = applyTo(s0({ from: "question", cards: ["T1"] }, { brainstorm: undefined, task: "T1", archived: at }), { kind: "question", text: "and on a tablet?", followUp: "Q1" } as Any, at) as Any;
    expect(r.state.ideas).toHaveLength(1);
    expect(r.state.questions[0]).toMatchObject({ id: "Q1", brainstorm: true, task: "T1", thread: [{ text: "and on a tablet?" }] });
    expect(r.state.questions[0].archived).toBeUndefined();
  });
  it("a note's first message turns it into its Brainstorm, the same place in the list", () => {
    const s = { ...s0(), questions: [], todo: [{ id: "T7", at, text: "A note" }], ideas: [{ id: "T7", from: "todo", state: "parked", title: "A note", at, cards: [], messages: 0, track: {}, events: [] }] };
    const r = applyTo(s, { kind: "idea-pickup", id: "T7", text: "go on" } as Any, at) as Any;
    expect(r.state.todo).toEqual([]);
    expect(r.state.ideas).toMatchObject([{ id: "Q2", state: "active", note: "T7" }]);
    expect(r.state.questions[0].text).toBe("A note\n\ngo on");
  });
  it("refuses what the server does: a note and message too long together, a card from a closed question", () => {
    const s = { ...s0(), questions: [], todo: [{ id: "T7", at, text: "n".repeat(1500) }], ideas: [{ id: "T7", from: "todo", state: "parked", title: "A note", at, cards: [], messages: 0, track: {}, events: [] }] };
    expect((applyTo(s, { kind: "idea-pickup", id: "T7", text: "m".repeat(600) } as Any, at) as Any).error).toMatch(/^T7 and this message together are 2,102 characters/);
    const made = s0({}, { brainstorm: undefined, task: "T1", archived: at, closed: at });
    for (const a of [{ kind: "question", makeStudy: "Q1" }, { kind: "question-idea", id: "Q1", text: "An idea" }])
      expect((applyTo(made, a as Any, at) as Any).error).toBe("Q1 is closed: its conclusion is in decided.md");
  });
});

describe("the page", () => {
  let host: HTMLDivElement, root: Root;
  const at = "2026-12-20T10:00:00.000Z", calls: unknown[][] = [];
  const m = new Proxy({}, { get: (_, name) => (...a: unknown[]) => { calls.push([name, ...a]); return Promise.resolve(true); } });
  beforeEach(() => { (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true; window.scrollTo = () => {}; host = document.createElement("div"); document.body.append(host); root = createRoot(host); localStorage.clear(); calls.length = 0; });
  afterEach(async () => { await act(async () => root.unmount()); host.remove(); });
  const idea = (o: Any = {}) => ({ id: "Q1", from: "brainstorm", state: "active", title: "A rail", at, cards: [], messages: 2, track: {}, events: [], ...o });
  const thread = (o: Any = {}) => ({ id: "Q1", at, text: "A rail", brainstorm: true, answer: { at, text: OFFER }, ...o });
  const draw = (i: Any, q?: Any) => act(async () => root.render(createElement(ShapeContext.Provider, {
    value: { state: { ideas: [i], questions: q ? [q] : [], cardIdea: {}, next: [], progress: { stages: {} }, project: { name: "t858" } }, m, idea: i, fresh: false, newIdea: () => {}, view: "idea",
      setView: () => {}, pickIdea: () => {}, open: () => {}, chatSeen: true, picked: true } as unknown as ShapeValue }, createElement(IdeaChat))));
  const $ = (sel: string) => document.querySelector<HTMLElement>(sel);
  const box = () => $("[data-chat-composer] textarea") as HTMLTextAreaElement | null;
  const send = async (text: string) => {
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box(), text); box()!.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => { box()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
  };

  it("Active: each option's row presses it, named for what it does; Park at the top stays", async () => {
    await draw(idea(), thread());
    for (const [kind, option, verb] of [["park", PARK, "Park it"], ["drop", DROP, "Drop it"], ["decided", DECIDED, "Mark it decided"]]) {
      const row = $(`[data-makes="${kind}"]`)!;
      expect(row.textContent).toContain(verb);
      await act(async () => { row.querySelector("button")!.click(); });
      expect(calls.at(-1)).toEqual(["settleIdea", "Q1", "Q1", option]);
    }
    expect($("[data-park]")).not.toBeNull();
  });
  it("a used option says what it did and isn't a button", () => {
    const h = renderToStaticMarkup(createElement(AnswerOptions, { options: [PARK, DROP, DECIDED, PLAIN], respond: () => {}, acts: actsOf(thread() as Any, settleActs(() => {})),
      picks: [{ on: "Q1", option: PARK, make: "park", at }] as Any }));
    expect(h).toMatch(/data-option-row="a"[^>]*data-picked="true"[^>]*data-pick="park"/);
    expect(h).toContain("Parked");
    expect(h).not.toMatch(/aria-label="Park it/);
    expect(h).toMatch(/aria-label="Drop it \(option b\)/);
  });
  it("Parked: the box under its line, Drop and Pick up; a message goes to its thread; its options press; no tools", async () => {
    await draw(idea({ state: "parked", reason: "later" }), thread());
    expect($("[data-chat-rest]")!.textContent).toBe("Parked: laterDropPick up");
    expect($("[data-start-job]")).toBeNull();
    for (const kind of ["drop", "decided"]) expect($(`[data-makes="${kind}"]`), kind).not.toBeNull();
    // parked already: its Park is a plain reply, never a press the server refuses
    expect($('[data-makes="park"]')).toBeNull();
    expect($("[data-reply-options]")!.textContent).toContain(PARK);
    await send("still worth it?");
    expect(calls.find(c => c[0] === "respond")).toEqual(["respond", "Q1", "still worth it?"]);
    expect(calls.some(c => c[0] === "pickUpIdea")).toBe(false);
  });
  it("a question made into a card: the box, and no Make it would be refused", async () => {
    await draw(idea({ from: "question", cards: ["T5"] }), thread({ brainstorm: undefined, archived: at, task: "T5" }));
    expect($("[data-start-job]")).toBeNull();
    await send("and then?");
    expect(calls.find(c => c[0] === "respond")).toEqual(["respond", "Q1", "and then?"]);
  });
  it("a To do note: the box, whose first message picks it up; one an idea made has none", async () => {
    await draw(idea({ id: "T7", from: "todo", state: "parked", messages: 0 }));
    await send("is it worth it?");
    expect(calls.at(-1)!.slice(0, 3)).toEqual(["talkOnNote", "T7", "is it worth it?"]);
    await draw(idea({ id: "T8", from: "todo", state: "parked", messages: 0, of: "Q1" }));
    expect(box()).toBeNull();
  });
  it("the note's pick is the idea it became", () => {
    const became = idea({ id: "Q9", note: "T7" });
    expect(pickedIdea("T7", [idea(), became] as Any)).toBe(became);
    expect(isPicked("T7", became)).toBe(true);
    expect(isPicked("T7", idea())).toBe(false);
    expect(pickedIdea(null, [became] as Any)).toBeUndefined();
  });
  it("a decided study Active again has no Park button", async () => {
    await draw(idea({ id: "study:rim", from: "study" }));
    expect($("[data-park]")).toBeNull();
    expect(box()).toBeNull();
  });
  it("Ask's answer presses them too, on a thread that is an idea's", () => {
    const none = () => {}, base = { q: thread({ brainstorm: undefined }) as Any, onOpenIdea: none, archive: none, unarchive: none, dismiss: none, makeIdea: none, makeTask: none, makeStudy: none, respond: async () => true, reply: none };
    expect(renderToStaticMarkup(createElement(QuestionActions, { ...base, settle: none }))).toContain('data-letter-makes="park"');
    expect(renderToStaticMarkup(createElement(QuestionActions, base))).not.toContain('data-letter-makes="park"');
    // made into a card: no options, no box; a message reopened it since: both, and its card's link
    const shut = renderToStaticMarkup(createElement(QuestionActions, { ...base, settle: none, q: { ...base.q, task: "T1" } }));
    const again = renderToStaticMarkup(createElement(QuestionActions, { ...base, settle: none, q: { ...base.q, task: "T1", brainstorm: true } }));
    expect(shut).not.toContain('data-letter-makes="park"');
    expect(shut).not.toContain("data-reply-open");
    for (const has of ['data-letter-makes="park"', "data-reply-open", 'data-question-made="task"']) expect(again).toContain(has);
  });
});

// The whole board: an idea's question open on its For you card and in its Ask dialog, each with the answer's options
describe("the board's For you card and Ask dialog", () => {
  const at = "2026-11-24T12:00:00Z", fixture = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "../board/e2e/fixture/state.json"), "utf8"));
  const sent: Any[] = [];
  let Ly1Board: Any, host: HTMLDivElement, view: Root;
  beforeAll(async () => {
    const noop = () => {};
    class Observer { observe = noop; unobserve = noop; disconnect = noop; takeRecords = () => []; }
    vi.stubGlobal("ResizeObserver", Observer); vi.stubGlobal("IntersectionObserver", Observer);
    vi.stubGlobal("fetch", async () => new Response("{}", { status: 500 }));
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener: noop, removeEventListener: noop, addListener: noop, removeListener: noop })) as never;
    window.scrollTo = noop as never;
    Object.assign(Element.prototype, { scrollIntoView: noop, getAnimations: () => [] });
    Object.assign(SVGElement.prototype, { getTotalLength: () => 100, getPointAtLength: (x: number) => ({ x, y: 0 }), getScreenCTM: () => ({ a: 1, e: 0, f: 0 }) }); // jsdom has none; the Flow map measures by them
    ({ Ly1Board } = await import("../board/src/ly1/Board") as Any);
  });
  afterAll(() => vi.unstubAllGlobals());
  beforeEach(() => { localStorage.clear(); sent.length = 0; host = document.createElement("div"); document.body.append(host); view = createRoot(host); });
  afterEach(async () => { await act(async () => view.unmount()); host.remove(); });
  const open = async (state: string) => {
    const board = new Proxy({ switching: null, connected: true, act: (a: Any) => { sent.push(a); return Promise.resolve(true); } } as Any, { get: (t, k) => (k in t ? t[k] : async () => ({})) });
    const s = { ...fixture, questions: [{ id: "Q1", at, text: "Why a rail?", answer: { at, text: OFFER } }],
      ideas: [{ id: "Q1", from: "question", state, title: "Why a rail?", at, cards: [], messages: 2, track: {}, events: [] }] };
    await act(async () => { view.render(createElement(Ly1Board, { board, state: s, live: null, dark: false, onTheme: () => {}, updated: false })); });
    const card = document.querySelector<HTMLElement>('[data-stack-card="answer-Q1"] [data-answer-acts]')!;
    await act(async () => { card.querySelector<HTMLElement>("[data-reply-open]")!.click(); });
    await act(async () => { await new Promise(r => setTimeout(r, 0)); });
    return { card, dialog: document.querySelector<HTMLElement>("[data-answer]")!.closest<HTMLElement>('[role="dialog"]')! };
  };
  const makes = (el: HTMLElement, attr: string) => [...el.querySelectorAll(`[${attr}]`)].map(x => x.getAttribute(attr));
  it("Active: Park, Drop and Decided in both", async () => {
    const { card, dialog } = await open("active");
    expect(makes(card, "data-letter-makes")).toEqual(["park", "drop", "decided"]);
    expect(makes(dialog, "data-letter-makes")).toEqual(["park", "drop", "decided"]);
    expect(makes(dialog, "data-makes")).toEqual(["park", "drop", "decided"]);
  });
  it("Parked already: no Park in either, on its row or its letter; it's a plain reply. Drop and Decided stay", async () => {
    const { card, dialog } = await open("parked");
    expect(makes(card, "data-letter-makes")).toEqual(["drop", "decided"]);
    expect(makes(dialog, "data-letter-makes")).toEqual(["drop", "decided"]);
    expect(makes(dialog, "data-makes")).toEqual(["drop", "decided"]);
    for (const el of [card, dialog]) expect(el.querySelector('[data-letter="a"]')!.getAttribute("aria-label")).toBe(`Reply with option a: ${PARK}`);
    await act(async () => { dialog.querySelector<HTMLElement>('[data-reply-letters] [data-letter="a"]')!.click(); });
    expect(sent.some(a => a.kind === "idea-option")).toBe(false);
    expect(sent.find(a => a.kind === "question")).toMatchObject({ followUp: "Q1", text: `a. ${PARK}` });
  });
});
