// T1030: an idea's chat as the place it is discussed and answered: Approve, Refine and Discard on a study, the guide the
// designer queues, and what was said elsewhere about the idea.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { apply as applyTo } from "../board/src/apply.mjs";
let dir: string, root: string, data: string, previews: string;
let mod: typeof import("../core/board/actions.mjs");
let st: typeof import("../core/board/state.mjs");
let ledger: typeof import("../core/ledger.mjs");
const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === "string" ? v : JSON.stringify(v)); };
const read = (f: string) => JSON.parse(fs.readFileSync(f, "utf8"));
const file = (name: string) => path.join(data, name);
const have = (name: string, or: unknown) => (fs.existsSync(file(name)) ? read(file(name)) : or);
const lines = (f: string) => { try { return fs.readFileSync(f, "utf8").trim().split("\n").filter(Boolean).map(l => JSON.parse(l)); } catch { return []; } };
const bells = () => lines(path.join(dir, "states/proj/bell.jsonl"));
const answered = () => lines(file("metrics/events.jsonl")).concat(lines(file("events.jsonl"))).filter(e => e.kind === "answered");
const cleared = () => { try { return read(path.join(dir, "states/proj/bell-cleared.json")); } catch { return []; } };
const looks = () => have("decisions.json", { look: [] }).look.map((l: { id: string }) => l.id);
const entries = () => ledger.readLedger(file("decided.md")).flatMap(s => s.entries.map(e => ({ ...e, feature: s.feature })));
const idea = (id: string) => st.readState(root, { readOnly: true }).ideas!.find(i => i.id === id)!;
const act = (a: Record<string, unknown>, by = { designer: true }) => mod.apply(root, a as never, by);
/** A verdict on a look; `more` may name a study in its place. */
const verdict = (v: string, more: Record<string, unknown> = {}, id = "Q1", look = "L-T5") => act({ kind: "idea-verdict", id, look, verdict: v, ...more });
const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
const LOOK = { id: "L-T5", title: "Rail (T5): the prototype", what: "Open it", link: "", study: true, feature: "Rail", asked: ago(30) };

/** Q1, a Brainstorm whose study card T5 published `rail`, its look open; T6 is a card that came out of the study, still queued. */
const start = (more: Record<string, unknown> = {}, queue: Record<string, unknown> = {}) => {
  put(file("questions.json"), [{ id: "Q1", at: ago(90), text: "A rail for ideas\nmore words", brainstorm: true, studies: ["T5"] }]);
  put(file("question-answers.json"), { Q1: { at: ago(89), text: "Here is how." } });
  put(file("board-ids.json"), { last: { Q: 1, T: 6 } });
  put(file("taken.json"), [{ id: "T5", text: "A study of the rail", at: ago(80), finished: { at: ago(40), by: "done" } }]);
  put(file("next.json"), [{ id: "T6", at: ago(70), text: "Build the rail", from: "T5", category: "feature", hold: { reason: "the look", at: ago(70) } }]);
  put(path.join(previews, "rail/index.html"), "<title>The rail</title>");
  put(path.join(previews, "alone/index.html"), "<title>Alone</title>");
  put(path.join(previews, ".studies.json"), { rail: { project: "proj", card: "T5", at: ago(35) }, alone: { project: "proj", at: ago(35) } });
  put(file("decisions.json"), { decide: [], run: [], ...queue, look: [{ ...LOOK, link: "http://localhost:4790/rail/", ...more }, { ...LOOK, id: "L-alone", title: "Alone", feature: undefined, link: "http://localhost:4790/alone/" }] });
};

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "t1030-discussion-"));
  previews = path.join(dir, "previews");
  put(path.join(dir, "machine.json"), { projects: [], previewsDir: previews });
  vi.stubEnv("RINGMASTER_CONFIG", path.join(dir, "machine.json"));
  vi.stubEnv("RINGMASTER_STATE_ROOT", path.join(dir, "states"));
  mod = await import("../core/board/actions.mjs");
  st = await import("../core/board/state.mjs");
  ledger = await import("../core/ledger.mjs");
});
afterAll(() => { vi.unstubAllEnvs(); fs.rmSync(dir, { recursive: true, force: true }); });
beforeEach(() => {
  root = fs.mkdtempSync(path.join(dir, "proj-"));
  data = path.join(root, ".ringmaster");
  put(path.join(data, "config.json"), { name: "proj" });
  fs.rmSync(path.join(dir, "states"), { recursive: true, force: true });
  fs.rmSync(previews, { recursive: true, force: true });
  mod.setAskerStarter(() => {});
  vi.stubEnv("RINGMASTER_ASKER", "");
});
afterEach(() => mod.setAskerStarter(null));

describe("Approve (step 1a)", () => {
  /** Q1's study with no look up. */
  const bare = () => { start(); put(file("decisions.json"), { look: [], decide: [], run: [] }); };

  it("settles the study and starts nothing: one ledger line, the look gone, and the PM told so", () => {
    start();
    const tasks = idea("Q1").build;
    expect(verdict("approve", { text: "The narrow one" })).toBe("");
    expect(looks()).toEqual(["L-alone"]);
    expect(cleared()).toEqual(["L-T5"]);
    expect(entries()).toMatchObject([{ id: "L-T5", feature: "Rail", answer: "Approve: The narrow one" }]);
    expect(answered()).toMatchObject([{ id: "L-T5", approved: true }]);
    expect(have("studies-outcomes.json", {}).rail.decided).toMatchObject({ how: "go" });
    expect(idea("Q1")).toMatchObject({ state: "active", prototype: { study: "rail", verdict: { how: "approve", words: "The narrow one" } } });
    expect(idea("Q1").build).toEqual(tasks);
    expect(idea("Q1").events.map(e => e.text)).toContain("Approve: The narrow one");
    expect(bells()).toMatchObject([{ kind: "idea", id: "Q1", how: "approve" }]);
    expect(bells()[0].text).toMatch(/Nothing starts from it: write no plan, queue no card/);
    expect(bells()[0].text).not.toMatch(/next add/);
    // a second tab's press finds nothing to settle
    expect(verdict("approve")).toBe("L-T5 isn't Q1's open prototype: look again");
    expect(entries()).toHaveLength(1);
  });
  it("is taken back by Change, as any verdict is", () => {
    start();
    expect(verdict("approve")).toBe("");
    expect(act({ kind: "idea-change", id: "Q1" })).toBe("");
    expect(looks().sort()).toEqual(["L-T5", "L-alone"]);
    expect(entries()).toEqual([]);
    expect(have("studies-outcomes.json", {}).rail?.decided).toBeUndefined();
    expect(have("ideas.json", {})).toEqual({});
  });
  it("an idea being built stays as it is being built", () => {
    start();
    expect(verdict("proceed")).toBe("");
    const build = idea("Q1").build;
    put(path.join(previews, ".studies.json"), { rail: { project: "proj", card: "T5", at: ago(35) }, door: { project: "proj", card: "T5", at: ago(1) } });
    put(path.join(previews, "door/index.html"), "<title>The door</title>");
    put(file("decisions.json"), { look: [{ ...LOOK, id: "L-door", title: "The door", link: "http://localhost:4790/door/", asked: ago(1) }], decide: [], run: [] });
    expect(verdict("approve", {}, "Q1", "L-door")).toBe("");
    expect(build).toMatchObject({ total: 1 });
    expect(idea("Q1").build).toEqual(build);
  });
  describe("on a Parked idea", () => {
    const parked = () => { start(); expect(act({ kind: "idea-park", id: "Q1", how: "later", reason: "not now" })).toBe(""); return { mark: have("ideas.json", {}).Q1, idea: idea("Q1"), looks: looks() }; };
    const queued = () => have("next.json", []).map((c: { id: string }) => c.id);
    it("starts nothing: it stays Parked with its cards out, until a Pick up", () => {
      const was = parked();
      expect(verdict("approve")).toBe("");
      expect(idea("Q1")).toMatchObject({ state: "parked", reason: "not now", shelved: was.idea.shelved });
      expect([queued(), looks()]).toEqual([[], ["L-alone"]]);
      expect(bells().filter(b => b.kind === "next")).toEqual([]);
      expect(bells().at(-1).text).toContain("Q1 stays Parked");
      expect(act({ kind: "idea-pickup", id: "Q1", cards: ["T6"] })).toBe("");
      expect([idea("Q1").state, queued()]).toEqual(["active", ["T6"]]);
    });
    it("Change puts everything back as it was", () => {
      const was = parked();
      expect(verdict("approve")).toBe("");
      expect(act({ kind: "idea-change", id: "Q1" })).toBe("");
      expect(have("ideas.json", {}).Q1).toEqual(was.mark);
      expect(idea("Q1")).toMatchObject({ state: "parked", reason: "not now", shelved: was.idea.shelved });
      expect([queued(), looks().sort(), entries().filter(e => e.id === "L-T5")]).toEqual([[], was.looks.sort(), []]);
    });
    it("Change after a Pick up takes only the Approve back", () => {
      parked();
      expect(verdict("approve")).toBe("");
      expect(act({ kind: "idea-pickup", id: "Q1", cards: ["T6"] })).toBe("");
      expect(act({ kind: "idea-change", id: "Q1" })).toBe("");
      expect([idea("Q1").state, queued(), looks().includes("L-T5")]).toEqual(["active", ["T6"], true]);
    });
    it("Refine goes on with it: Active, its cards back once", () => {
      parked();
      expect(verdict("refine", { text: "Thinner" })).toBe("");
      expect([idea("Q1").state, queued()]).toEqual(["active", ["T6"]]);
    });
  });
  it("a study that is an idea of its own is approved too, and stays in Ideas", () => {
    start();
    expect(verdict("approve", {}, "study:alone", "L-alone")).toBe("");
    expect(idea("study:alone")).toMatchObject({ state: "active", prototype: { study: "alone", verdict: { how: "approve" } } });
    expect(act({ kind: "idea-done", id: "study:alone" })).toBe("");
    expect(idea("study:alone").state).toBe("done");
  });

  describe("a study with no look up, by its name", () => {
    it("is approved, its line under its name, and Change opens it again", () => {
      bare();
      expect(verdict("approve", { study: "rail" }, "Q1", "")).toBe("");
      expect(entries()).toMatchObject([{ id: "S-rail", answer: "Approve" }]);
      expect(have("studies-outcomes.json", {}).rail.decided).toMatchObject({ how: "go" });
      expect(answered()).toEqual([]);
      expect(bells()).toMatchObject([{ kind: "idea", how: "approve" }]);
      expect(verdict("approve", { study: "rail" }, "Q1", "")).toBe("rail isn't an open study of Q1 with no look up: look again");
      expect(act({ kind: "idea-change", id: "Q1" })).toBe("");
      expect(entries()).toEqual([]);
      expect(have("studies-outcomes.json", {}).rail?.decided).toBeUndefined();
      expect(bells().at(-1).text).toContain("is open again");
      expect(looks()).toEqual([]);
    });
    it("is refined: its words go to the study as its next round", () => {
      bare();
      expect(verdict("refine", { study: "rail" }, "Q1", "")).toBe("Say what to change");
      expect(verdict("refine", { study: "rail", text: "Thinner lines" }, "Q1", "")).toBe("");
      expect(bells()).toMatchObject([{ kind: "study", name: "rail", text: "Thinner lines", round: 2, card: "T5" }]);
      expect(entries()).toMatchObject([{ id: "S-rail", answer: "Needs work: Thinner lines", look: true }]); // notes, not a decision
      expect(act({ kind: "idea-change", id: "Q1" })).toBe("");
      expect(entries()).toEqual([]);
    });
    it.each([["by its name", bare, { study: "rail" }, "", "S-rail"], ["by its look", start, {}, "L-T5", "L-T5"]] as const)("refined %s, then approved by its name: the note is closed, and Change opens it again", (_n, begin, how, look, note) => {
      begin();
      expect(verdict("refine", { ...how, text: "Thinner lines" }, "Q1", look)).toBe("");
      const open = () => entries().filter(e => e.look && !e.supersededBy).map(e => [e.id, e.answer]);
      expect(open()).toEqual([[note, "Needs work: Thinner lines"]]);
      expect(verdict("approve", { study: "rail" }, "Q1", "")).toBe("");
      expect(open()).toEqual([]);
      expect(entries().filter(e => e.answer === "Approve")).toMatchObject([{ id: "S-rail" }]);
      expect(entries().find(e => e.answer === "Approve")!.supersededBy).toBeUndefined();
      expect(act({ kind: "idea-change", id: "Q1" })).toBe("");
      expect(open()).toEqual([[note, "Needs work: Thinner lines"]]);
      expect(entries()).toHaveLength(1);
    });
    it("approved, and its idea Done, it takes another round: open again and the idea Active; Change puts both back", () => {
      bare();
      expect(verdict("approve", { study: "rail" }, "Q1", "")).toBe("");
      put(file("studies-archived.json"), { rail: new Date().toISOString() });
      const kept = have("studies-outcomes.json", {}).rail, away = have("studies-archived.json", {});
      put(file("next.json"), []);
      expect(act({ kind: "idea-done", id: "Q1" })).toBe("");
      expect(idea("Q1").state).toBe("done");
      expect(verdict("refine", { study: "rail" }, "Q1", "")).toBe("Say what to change");
      expect(verdict("refine", { study: "rail", text: "Wider now it is out" }, "Q1", "")).toBe("");
      expect(bells().at(-1)).toMatchObject({ kind: "study", name: "rail", text: "Wider now it is out", round: 2, card: "T5" });
      expect(idea("Q1").state).toBe("active");
      const s = st.readState(root, { readOnly: true }) as unknown as { studies: { name: string }[] };
      expect(s.studies.map(x => x.name)).toContain("rail");
      expect(entries().map(e => e.answer)).toEqual(["Approve", "Needs work: Wider now it is out"]);
      expect(act({ kind: "idea-change", id: "Q1" })).toBe("");
      expect(have("studies-outcomes.json", {}).rail).toEqual(kept);
      expect(have("studies-archived.json", {})).toEqual(away);
      expect(entries().map(e => e.answer)).toEqual(["Approve"]);
      expect(idea("Q1").state).toBe("done");
    });
    it("takes no Proceed or Park, and none of it when its look is up or it is another idea's", () => {
      bare();
      for (const v of ["proceed", "park"]) expect(verdict(v, { study: "rail" }, "Q1", "")).toMatch(/isn't an open study/);
      expect(verdict("approve", { study: "alone" }, "Q1", "")).toMatch(/isn't an open study/);
      start();
      expect(verdict("approve", { study: "rail" }, "Q1", "")).toMatch(/isn't an open study/);
      expect(entries()).toEqual([]);
    });
  });

  it("only the board page's own press gives it", () => {
    start();
    for (const by of [{ designer: false }, {}]) expect(act({ kind: "idea-verdict", id: "Q1", look: "L-T5", verdict: "approve" }, by as never)).toBe("Only the designer gives or changes a verdict, on the board");
    expect(entries()).toEqual([]);
    expect(bells()).toEqual([]);
  });
});

describe("a study with no chat (step 1d)", () => {
  /** A card that came out of `alone`, still queued. */
  const T8 = { id: "T8", at: ago(20), text: "Build the door", idea: "study:alone", category: "feature" };
  const queued = () => have("next.json", []).map((c: { id: string }) => c.id);
  const say = (text: string, more: Record<string, unknown> = {}) => act({ kind: "idea-pickup", id: "study:alone", text, ...more });
  /** The chat it started: the board counts more than questions with Q, so its number isn't always the next one. */
  const chat = () => have("questions.json", []).at(-1).id as string;
  let jobs: { id: string; thread: string; text: string }[];
  const alone = () => {
    start();
    put(file("next.json"), [...have("next.json", []), T8]);
    put(file("board-ids.json"), { last: { Q: 1, T: 8 } });
    jobs = [];
    mod.setAskerStarter(((_: unknown, job: never) => jobs.push(job)) as never);
  };

  it("its first message starts its chat, with the study, its card and its look on it", () => {
    alone();
    expect(say("Does it need a handle?")).toBe("");
    expect(have("questions.json", [])[1]).toMatchObject({ text: "Alone\n\nDoes it need a handle?", brainstorm: true, onStudy: "alone" });
    expect(jobs).toMatchObject([{ id: chat(), thread: chat() }]);
    const s = st.readState(root, { readOnly: true });
    expect(s.ideas!.map(i => i.id).sort()).toEqual(["Q1", chat()]);
    expect(s.studyIdeas).toEqual({ rail: "Q1", alone: chat() });
    expect(s.cardIdea).toMatchObject({ T8: chat(), T6: "Q1" });
    // `note`: the open page goes on as this idea's
    expect(idea(chat())).toMatchObject({ state: "active", from: "brainstorm", note: "study:alone", cards: ["T8"], prototype: { study: "alone", look: "L-alone" } });
    expect(bells()).toMatchObject([{ kind: "idea", id: chat(), how: "pickup" }]);
    // and it's answered there
    expect(verdict("approve", {}, chat(), "L-alone")).toBe("");
    expect(idea(chat()).prototype).toMatchObject({ study: "alone", verdict: { how: "approve" } });
  });
  it("a second tab's first message is refused, with where the chat is", () => {
    alone();
    expect(say("one")).toBe("");
    expect(say("two")).toBe(`This study is in ${chat()}’s chat now: send it there`);
    expect(have("questions.json", [])).toHaveLength(2);
    expect(act({ kind: "idea-pickup", id: "study:rail", text: "hello" })).toBe("This study is in Q1’s chat now: send it there");
    expect(act({ kind: "idea-pickup", id: "study:none", text: "hello" })).toBe("no idea study:none on this board");
  });
  it("a Proceed pressed before it keeps its meaning, and Change still takes it back", () => {
    alone();
    expect(verdict("proceed", {}, "study:alone", "L-alone")).toBe("");
    const build = idea("study:alone").build;
    expect(build).toMatchObject({ total: 1, cards: ["T8"] });
    expect(say("And in blue?")).toBe("");
    expect(idea(chat())).toMatchObject({ build, prototype: { verdict: { how: "proceed" } } });
    expect(have("ideas.json", {})["study:alone"]).toBeUndefined();
    expect(act({ kind: "idea-change", id: chat() })).toBe("");
    expect(looks()).toContain("L-alone");
    expect(idea(chat())).toMatchObject({ state: "active", prototype: { look: "L-alone" } });
  });
  it("a parked one is Active again, its card back in Queued", () => {
    alone();
    expect(act({ kind: "idea-park", id: "study:alone", how: "later", reason: "not now" })).toBe("");
    expect(queued()).toEqual(["T6"]);
    expect(say("Now, then")).toBe("");
    expect(queued()).toEqual(["T6", "T8"]);
    expect(idea(chat())).toMatchObject({ state: "active", cards: ["T8"] });
    expect(bells().at(-2)).toMatchObject({ kind: "idea", id: chat(), cards: ["T8"] });
  });
  it("a finished one goes on too; one too long is refused with nothing written", () => {
    alone();
    put(file("next.json"), []);
    expect(verdict("approve", {}, "study:alone", "L-alone")).toBe("");
    expect(act({ kind: "idea-done", id: "study:alone" })).toBe("");
    expect(say("x".repeat(2001))).toMatch(/2,001 characters/);
    expect(have("questions.json", [])).toHaveLength(1);
    expect(say("One more thing")).toBe("");
    expect(idea(chat()).state).toBe("active");
  });
  it("Pick up with no words leaves it a study", () => {
    alone();
    expect(act({ kind: "idea-park", id: "study:alone", how: "later", reason: "not now" })).toBe("");
    expect(act({ kind: "idea-pickup", id: "study:alone" })).toBe("");
    expect(idea("study:alone").state).toBe("active");
    expect(have("questions.json", [])).toHaveLength(1);
  });
  it("the page shows the same before the server has said so", () => {
    alone();
    expect(act({ kind: "idea-park", id: "study:alone", how: "later", reason: "not now" })).toBe("");
    const a = { kind: "idea-pickup", id: "study:alone", text: "Now, then" };
    const page = (applyTo(st.readState(root, { readOnly: true }) as never, a as never, new Date().toISOString()) as { state: import("../core/types").BoardState }).state;
    expect(act(a)).toBe("");
    const real = st.readState(root, { readOnly: true }), pick = (s: typeof page) => {
      const q = s.questions!.at(-1)!, i = s.ideas!.find(x => x.id === q.id)!, named = (m?: Record<string, string>) => Object.fromEntries(Object.entries(m ?? {}).map(([k, v]) => [k, v === q.id ? "the chat" : v]));
      return { i: [i.state, i.note, i.from, i.title, i.cards, i.prototype?.look], studyIdeas: named(s.studyIdeas), cardIdea: named(s.cardIdea), itemIdea: named(s.itemIdea), next: s.next.map(c => c.id), text: q.text };
    };
    expect(pick(page)).toEqual(pick(real));
    // the study that is on a chat already isn't an idea to write to
    expect((applyTo(real as never, { kind: "idea-pickup", id: "study:rail", text: "x" } as never, "") as { error?: string }).error).toBe("no idea study:rail on this board");
  });
});

describe("what was said about an idea elsewhere, for the agent in its chat (2a)", () => {
  let said: typeof import("../core/board/said-elsewhere.mjs"), asker: typeof import("../core/asker.mjs"), paths: typeof import("../core/paths.mjs");
  beforeAll(async () => {
    [said, asker, paths] = await Promise.all([import("../core/board/said-elsewhere.mjs"), import("../core/asker.mjs"), import("../core/paths.mjs")]);
  });
  const p = () => paths.projectPaths(root) as never;
  const jsonl = (v: unknown[]) => v.map(x => JSON.stringify(x)).join("\n") + "\n";
  const bell = (v: unknown[]) => put(path.join(dir, "states/proj/bell.jsonl"), jsonl(v));
  const chat = (card: string, v: unknown[]) => put(file(`card-chats/${card}.jsonl`), jsonl(v));
  /** Words on the idea's card, a look of it, a decide that names it and its study; and as many on another card. */
  const talked = () => {
    start();
    chat("T6", [{ at: ago(60), from: "you", text: "Can it fold?" }, { at: ago(59), from: "host", text: "It can." }, { at: ago(58), from: "note", text: "Fold it at 390", status: "sent" }, { at: ago(57), from: "pm", text: "It waits for the look." }, { at: ago(56), from: "host", failed: true, text: "I couldn't answer just now." }]);
    chat("T9", [{ at: ago(60), from: "you", text: "Not about the rail" }]);
    put(file("decided.md"), "# Decisions\n\n## Rail\n\n- D-rail · 2026-01-02 · How wide is the rail (Q1)? — Narrow\n- D-T9a · 2026-01-02 · Is T9 like T6? — No\n");
    bell([{ v: 1, at: ago(50), kind: "answer", id: "L-T6a", text: "The corner is off" }, { v: 1, at: ago(49), kind: "answer", id: "D-rail", text: "Narrow" }, { v: 1, at: ago(48), kind: "answer", id: "D-T9a", text: "No" },
      { v: 1, at: ago(47), kind: "study", name: "rail", text: "Bigger rows" }, { v: 1, at: ago(46), kind: "answer", id: "R-T6", text: "Done" }, { v: 1, at: ago(45), kind: "answer", id: "L-T60", text: "Another card's" }]);
  };

  it("is its cards' chats, its looks and decides and its studies, in time order, each with its place", () => {
    talked();
    expect(said.saidElsewhere(p(), "Q1").map(r => [r.place, r.id, r.who, r.text])).toEqual([
      ["card", "T6", "you", "Can it fold?"], ["card", "T6", "agent", "It can."], ["card", "T6", "you", "Fold it at 390"], ["card", "T6", "pm", "It waits for the look."],
      ["look", "L-T6a", "you", "The corner is off"], ["decide", "D-rail", "you", "Narrow"], ["study", "rail", "you", "Refine: Bigger rows"]]);
    expect(said.saidElsewhere(p(), "Q7")).toEqual([]);
  });
  it("says what each opens: a look's card, a decide's recommendation, a study's page and the look its words are noted under", () => {
    talked();
    put(file("decided.md"), "# Decisions\n\n## Rail\n\n- D-rail · 2026-01-02 · How wide is the rail (Q1)? — Narrow [rec: Wide · against]\n- L-T6b · 2026-01-02 · The rail — Needs work: Bigger rows [look]\n");
    const rows = said.saidElsewhere(p(), "Q1"), by = (id: string) => rows.find(r => r.id === id)!;
    expect([by("L-T6a").card, by("D-rail").card, by("D-rail").rec]).toEqual(["T6", undefined, "Wide"]);
    expect([by("rail").look, by("rail").url]).toEqual(["L-T6b", st.readState(root, { readOnly: true }).studies!.find(s => s.name === "rail")!.url]);
  });
  it("the chat's own event for the same words names its item, so the page says them once", () => {
    talked();
    const refined = verdict("refine", { text: "Bigger rows" });
    expect(refined).toBe("");
    const i = st.readState(root, { readOnly: true }).ideas!.find(x => x.id === "Q1")!;
    expect(i.events.filter(e => e.item).map(e => e.item)).toEqual(expect.arrayContaining(["D-rail", "study:rail"]));
  });
  it("comes with what is approved, only as what is new to a session that had it, and the oldest goes first when it is too long", () => {
    talked();
    const first = said.elsewhereText(p(), "Q1");
    expect(first.text).not.toContain("approved");
    expect(first.text).toContain("on the card T6 (Build the rail) · the card's agent: It can.");
    expect(first.text).toContain("answering D-rail (How wide is the rail (Q1)?) · the designer: Narrow");
    expect(said.elsewhereText(p(), "Q1", first.sent).text).toBe("");
    expect(verdict("approve", { text: "The narrow one" })).toBe("");
    chat("T6", [...lines(file("card-chats/T6.jsonl")), { at: ago(1), from: "you", text: "And in blue?" }]);
    const next = said.elsewhereText(p(), "Q1", first.sent).text;
    expect(next).toContain("- The rail (rail): The narrow one");
    expect(next).toContain("since your last turn");
    expect(next).toContain("And in blue?");
    expect(next).not.toContain("Can it fold?");
    expect(act({ kind: "idea-change", id: "Q1" })).toBe("");
    const now = said.elsewhereText(p(), "Q1", said.elsewhereText(p(), "Q1").sent);
    expect(now.text).toBe("");
    chat("T6", Array.from({ length: 30 }, (_, i) => ({ at: ago(60 - i), from: "you", text: `Line ${i}. ${"x".repeat(1000)}` })));
    const long = said.elsewhereText(p(), "Q1").text;
    expect(long.length).toBeLessThanOrEqual(20_000);
    expect(long).toMatch(/\[\d+ earlier left out\]/);
    expect(long).not.toContain("Line 0.");
    expect(long).toContain("Line 29.");
  });
  it("a session gets what came to the idea later with older words: a card put on it, once", () => {
    talked();
    const had = said.elsewhereText(p(), "Q1").sent;
    put(file("next.json"), have("next.json", []).map((c: { id: string }) => (c.id === "T9" ? { ...c, question: "Q1" } : c)).concat(have("next.json", []).some((c: { id: string }) => c.id === "T9") ? [] : [{ id: "T9", at: ago(70), text: "Another", question: "Q1", category: "feature" }]));
    const next = said.elsewhereText(p(), "Q1", had);
    expect(next.text).toMatch(/since your last turn[\s\S]*Not about the rail/);
    expect(next.text).not.toContain("Can it fold?");
    expect(said.elsewhereText(p(), "Q1", next.sent).text).toBe("");
  });
  it("reads the bell the board writes, never an older one in the data folder of a project that isn't registered", () => {
    talked();
    put(file("bell.jsonl"), jsonl([{ v: 1, at: ago(44), kind: "answer", id: "L-T6a", text: "From another copy" }]));
    const texts = said.saidElsewhere(p(), "Q1").map(r => r.text);
    expect(texts).toContain("The corner is off");
    expect(texts).not.toContain("From another copy");
  });
  it("leads the agent's prompt: whole in a fresh session, what is new in a resumed one; a side thread and a card get none", async () => {
    talked();
    const calls: { prompt: string; resume?: string }[] = [];
    const deps = { call: async (a: { prompt: string; resume?: string; session?: string }) => { calls.push(a); return { ok: true, text: "Yes.", session: a.resume ?? a.session }; }, sleep: async () => {} };
    const job = (id: string, more = {}) => asker.answer(p(), { id, thread: "Q1", text: "And then?", brainstorm: true, ...more } as never, deps as never);
    await job("Q1");
    expect(calls[0].prompt).toMatch(/^What was said about this idea outside this chat, oldest first[\s\S]*Can it fold\?[\s\S]*And then\?/);
    await job("Q1");
    expect(calls[1].resume).toBeTruthy();
    expect(calls[1].prompt).not.toContain("outside this chat");
    chat("T6", [...lines(file("card-chats/T6.jsonl")), { at: ago(1), from: "you", text: "And in blue?" }]);
    await job("Q1");
    expect(calls[2].prompt).toMatch(/since your last turn[\s\S]*And in blue\?/);
    put(file("ideas.json"), { Q1: { sides: [{ id: "S1", at: ago(1), on: "Q1", line: "Here is how.", turns: [{ id: "S1", at: ago(1), text: "Why?" }] }] } });
    await job("S1", { thread: "S1", side: "Q1" });
    expect(calls[3].prompt).not.toContain("outside this chat");
  });
});

describe("the build guide (2b, 2c)", () => {
  let guide: typeof import("../core/board/guide.mjs"), asker: typeof import("../core/asker.mjs"), paths: typeof import("../core/paths.mjs"), questions: typeof import("../core/board/questions.mjs");
  beforeAll(async () => {
    [guide, asker, paths, questions] = await Promise.all([import("../core/board/guide.mjs"), import("../core/asker.mjs"), import("../core/paths.mjs"), import("../core/board/questions.mjs")]);
  });
  const p = () => paths.projectPaths(root) as never;
  const WORDS = "**Goal**: a rail that folds.\n\n**Done**: it folds at 390.";
  const reply = `Here it is. The size is open.\n\nBuild guide: The folding rail\n\n${WORDS}`;
  /** The agent's replies to one message in Q1's chat, in turn; the prompts it was sent. */
  const says = async (...replies: string[]) => {
    const prompts: string[] = [];
    await asker.answer(p(), { id: "Q1", thread: "Q1", text: "Write it up", ...(have("questions.json", [])[0].brainstorm ? { brainstorm: true } : {}) } as never, { sleep: async () => {}, check: async () => ({ ok: true, text: "Good as it is" }), call: async (a: { prompt: string; session?: string }) => { prompts.push(a.prompt); return { ok: true, text: replies.shift(), session: a.session ?? "s1" }; } } as never);
    return prompts;
  };
  const answer = () => have("question-answers.json", {}).Q1;
  const shown = () => questions.questionsFor(p())[0]!.answer!;

  it("is the part of an answer under its line; the agent's words over it and the options under it aren't", () => {
    const g = guide.guideOf(`${reply}\n\nOptions:\na. Keep it\nb. Not now`);
    expect(guide.guideText(g)).toBe(`**The folding rail**\n\n${WORDS}`);
    expect(g.text).toBe(`Here it is. The size is open.\n\n**The folding rail**\n\n${WORDS}\n\nOptions:\na. Keep it\nb. Not now`);
    expect(guide.guideOf("**Build guide:** The rail\nFold it.")).toMatchObject({ guide: { title: "The rail", from: 0 } });
    for (const none of ["I can write its build guide: say so.", "Build guide: The rail", "Build guide:\n\nFold it", ""]) expect(guide.guideOf(none)).toEqual({ text: none, guide: null, over: 0 });
  });
  it("is kept as a flag on the answer, with the closing lines off it, and the board gets it with its digest", async () => {
    start();
    await says(`${reply}\n\nIdea name: Folding rail | The guide is written\nKind: other`);
    expect(answer()).toMatchObject({ guide: { title: "The folding rail" }, name: "Folding rail" });
    expect(guide.guideText(shown())).toBe(`**The folding rail**\n\n${WORDS}`);
    expect(shown().guide!.digest).toMatch(/^[0-9a-f]{16}$/);
  });
  it("an answer that only looks like one has no flag", async () => {
    start();
    await says(`**The folding rail**\n\n${WORDS}`);
    expect(answer().guide).toBeUndefined();
  });
  it("one in the answer to a plain question isn't a guide: there is no idea to queue it from", async () => {
    start();
    put(file("questions.json"), [{ id: "Q1", at: ago(90), text: "How do I write a build guide?" }]);
    expect(await says(reply)).toHaveLength(1);
    expect(answer().text).toContain("Build guide: The folding rail");
    expect(answer().guide).toBeUndefined();
  });
  it("one longer than a page is asked for again, once; still too long, it is an answer that says it can't be queued", async () => {
    start();
    const long = `Build guide: The rail\n\n${"x".repeat(4100)}`;
    expect((await says(long, reply))[1]).toMatch(/can be at most 4,000, one page/);
    expect(answer().guide).toMatchObject({ title: "The folding rail" });
    await says(long, long);
    expect(answer().guide).toBeUndefined();
    expect(answer().text).toMatch(/can't be queued/);
  });
  it("a Make a task line with a guide makes nothing and stays out of its words, in the shorter one too; with no guide the answer says what does", async () => {
    start();
    const task = "\n\nMake a task: Fold the rail.";
    await says(reply + task);
    expect(guide.guideText(shown())).toBe(`**The folding rail**\n\n${WORDS}`);
    expect(answer().text).not.toMatch(/Make a task|can't make a task/);
    const long = `Build guide: The rail\n\n${"x".repeat(4100)}`;
    await says(long, reply + task);
    expect(guide.guideText(shown())).toBe(`**The folding rail**\n\n${WORDS}`);
    expect(answer().text).not.toMatch(/Make a task|can't make a task/);
    await says(long, `Not yet.${task}`);
    expect(answer().text).toBe(`Not yet.\n\n${asker.NO_TASK}`);
    expect(asker.pendingTasks(p())).toEqual([]);
  });

  /** Queue or Discard on the guide the page shows, or as `more` says. */
  const press = (kind: string, more: Record<string, unknown> = {}, by = { designer: true }) => act({ kind, id: "Q1", on: "Q1", digest: shown().guide?.digest, ...more }, by);
  const guides = () => bells().filter(b => b.kind === "idea" && b.how === "guide");
  const mark = () => have("ideas.json", {}).Q1;
  /** The agent's answer to a second message, a new turn of Q1's chat, with the guide changed. */
  const changed = (words = "**Goal**: a rail that slides.") => {
    put(file("questions.json"), [...have("questions.json", []), { id: "Q9", at: ago(1), text: "Make it slide", followUp: "Q1" }]);
    const g = guide.guideOf(`Build guide: The sliding rail\n\n${words}`);
    put(file("question-answers.json"), { ...have("question-answers.json", {}), Q9: { at: ago(0), ...g, over: undefined } });
    return questions.questionsFor(p())[0]!.thread!.at(-1)!;
  };

  it("Queue hands the PM the whole guide once: a second press, or the phone's, makes nothing new", async () => {
    start();
    await says(reply);
    const digest = shown().guide!.digest;
    expect(press("guide-queue")).toBe("");
    expect(press("guide-queue", { digest })).toBe("");
    expect(guides()).toHaveLength(1);
    expect(guides()[0].text).toContain(`**The folding rail**\n\n${WORDS}`);
    expect(guides()[0].text).toMatch(/don't ask again.*no merge and no release.*--idea Q1/s);
    expect(shown().guide!.queued).toBeTruthy();
    expect(idea("Q1")).toMatchObject({ state: "active" });
  });
  it("its words are never in the marks or the ledger, which git keeps", async () => {
    start();
    await says(reply);
    press("guide-queue");
    expect(mark().guides).toMatchObject([{ on: "Q1", digest: shown().guide!.digest }]);
    for (const f of ["ideas.json", "decided.md"]) expect(fs.existsSync(file(f)) ? fs.readFileSync(file(f), "utf8") : "").not.toMatch(/folds|folding/i);
  });
  it("only the designer's own press queues or discards, on the words their page showed", async () => {
    start();
    await says(reply);
    for (const kind of ["guide-queue", "guide-discard"]) {
      expect(press(kind, {}, {} as never)).toMatch(/Only the designer/);
      expect(press(kind, { digest: undefined })).toMatch(/has changed since/);
      expect(press(kind, { digest: "0".repeat(16) })).toMatch(/has changed since/);
      expect(press(kind, { on: "Q7" })).toMatch(/no build guide at Q7/);
      expect(press(kind, { id: "Q7" })).toMatch(/no build guide/);
    }
    expect(guides()).toEqual([]);
    expect(mark()?.guides).toBeUndefined();
    expect(shown().guide!.discarded).toBeUndefined();
  });
  it("Discard takes its words out and leaves the rest of the answer; it can't be queued after", async () => {
    start();
    await says(`${reply}\n\nOptions:\na. Keep it\nb. Not now`);
    const digest = shown().guide!.digest;
    expect(press("guide-discard")).toBe("");
    expect(answer().text).toBe("Here it is. The size is open.\n\nThis build guide was discarded.\n\nOptions:\na. Keep it\nb. Not now");
    expect(answer().text.slice(answer().guide.from, answer().guide.to)).toBe("This build guide was discarded.");
    expect(shown().guide).toMatchObject({ discarded: expect.any(String) });
    expect(press("guide-queue", { digest })).toMatch(/was discarded/);
    expect(guides()).toEqual([]);
  });
  it("one queued can't be discarded; one changed since isn't queued, and goes as what changed", async () => {
    start();
    await says(reply);
    press("guide-queue");
    expect(press("guide-discard")).toMatch(/is queued/);
    const next = changed();
    expect(next.answer!.guide!.queued).toBeUndefined();
    expect(press("guide-queue", { on: "Q9", digest: next.answer!.guide!.digest })).toBe("");
    expect(guides()).toHaveLength(2);
    expect(guides()[1].text).toMatch(/do only what changed.*queued before:\n\*\*The folding rail.*The guide now:\n\*\*The sliding rail/s);
    expect(mark().guides).toHaveLength(2);
  });
  it("an older guide isn't queued once there is a newer one, unless that is discarded", async () => {
    start();
    await says(reply);
    const next = changed();
    expect(press("guide-queue")).toMatch(/a newer build guide/);
    expect(press("guide-discard", { on: "Q9", digest: next.answer!.guide!.digest })).toBe("");
    expect(press("guide-queue")).toBe("");
    expect(guides()).toHaveLength(1);
  });
  it("counts the cards made for it, and a verdict and its Change after leave it queued", async () => {
    start();
    await says(reply);
    put(file("next.json"), []);
    press("guide-queue");
    expect(idea("Q1")).toMatchObject({ guideBuild: { landed: 0, total: 0 } });
    put(file("next.json"), [{ id: "T7", at: new Date(Date.now() + 1000).toISOString(), text: "The fold", question: "Q1", category: "feature" }]);
    expect(idea("Q1").guideBuild).toMatchObject({ landed: 0, total: 1, cards: ["T7"] });
    expect(verdict("approve")).toBe("");
    expect(mark().guides).toHaveLength(1);
    expect(act({ kind: "idea-change", id: "Q1" })).toBe("");
    expect(mark().guides).toHaveLength(1);
  });
  it("queued on a parked idea, the idea is Active again", async () => {
    start();
    put(file("decisions.json"), { look: [], decide: [], run: [] });
    await says(reply);
    expect(act({ kind: "idea-park", id: "Q1", how: "later" })).toBe("");
    expect(idea("Q1").state).toBe("parked");
    expect(press("guide-queue")).toBe("");
    expect(idea("Q1").state).toBe("active");
    put(file("next.json"), []);
    expect(idea("Q1").badge).toBe("Tasks being written");
    expect(mark().guides).toHaveLength(1);
  });
  it("the agent is told it was queued or discarded, once, and a new session gets the newest guide's words", async () => {
    const said = await import("../core/board/said-elsewhere.mjs");
    start();
    await says(reply);
    const first = said.elsewhereText(p(), "Q1", null);
    expect(first.text).toMatch(/not queued/);
    expect(first.text).toContain(WORDS);
    press("guide-queue");
    const then = said.elsewhereText(p(), "Q1", first.sent);
    expect(then.text).toMatch(/The folding rail \(Q1\): the designer queued it at/);
    expect(then.text).not.toContain(WORDS);
    expect(said.elsewhereText(p(), "Q1", then.sent).text).not.toMatch(/build guides/);
  });
});
