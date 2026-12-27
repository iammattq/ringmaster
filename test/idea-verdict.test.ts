// T867: one verdict on an idea's prototype (core/board/actions.mjs idea-verdict, idea-change): Proceed, Refine,
// Park or Drop clears the prototype's look and is recorded once; Change takes it back until the PM has started on it.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { answerWaits } from "../board/src/stack/waiting";
let olderDropVerdict: typeof import("./older-drop").olderDropVerdict;

let dir: string, root: string, data: string, previews: string;
let mod: typeof import("../core/board/actions.mjs");
let st: typeof import("../core/board/state.mjs");
let ledger: typeof import("../core/ledger.mjs");
const REPO = path.resolve(import.meta.dirname, "..");
const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === "string" ? v : JSON.stringify(v)); };
const read = (f: string) => JSON.parse(fs.readFileSync(f, "utf8"));
const file = (name: string) => path.join(data, name);
const have = (name: string, or: unknown) => (fs.existsSync(file(name)) ? read(file(name)) : or);
const lines = (f: string) => { try { return fs.readFileSync(f, "utf8").trim().split("\n").filter(Boolean).map(l => JSON.parse(l)); } catch { return []; } };
const bells = () => lines(path.join(dir, "states/proj/bell.jsonl"));
const answered = () => lines(file("metrics/events.jsonl")).concat(lines(file("events.jsonl"))).filter(e => e.kind === "answered");
const cleared = () => { try { return read(path.join(dir, "states/proj/bell-cleared.json")); } catch { return []; } };
const looks = () => have("decisions.json", { look: [] }).look.map((l: { id: string }) => l.id);
const decides = () => have("decisions.json", { decide: [] }).decide.map((l: { id: string }) => l.id);
const entries = () => ledger.readLedger(file("decided.md")).flatMap(s => s.entries.map(e => ({ ...e, feature: s.feature })));
const idea = (id: string) => st.readState(root, { readOnly: true }).ideas!.find(i => i.id === id)!;
const act = (a: Record<string, unknown>, by = { designer: true }) => mod.apply(root, a as never, by);
/** A press, or for "drop" what one from before T1028 left: nothing writes that any more. */
const verdict = (v: string, more: { text?: string } = {}, id = "Q1", look = "L-T5") => v === "drop" ? olderDropVerdict(root, id, more.text?.replace(/\s+/g, " ")) : act({ kind: "idea-verdict", id, look, verdict: v, ...more });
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
/** The PM's `ringmaster next add`, as a session runs it. */
const next = (...args: string[]) => spawnSync(process.execPath, [path.join(REPO, "core/next.mjs"), ...args], { encoding: "utf8", cwd: root, env: { ...process.env, RINGMASTER_PROJECT: root } });

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "t867-verdict-"));
  previews = path.join(dir, "previews");
  put(path.join(dir, "machine.json"), { projects: [], previewsDir: previews });
  vi.stubEnv("RINGMASTER_CONFIG", path.join(dir, "machine.json"));
  vi.stubEnv("RINGMASTER_STATE_ROOT", path.join(dir, "states"));
  mod = await import("../core/board/actions.mjs");
  ({ olderDropVerdict } = await import("./older-drop"));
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

describe("an asked question's answer, waiting in For you while its study's look is up (T1048)", () => {
  // Q1 made the study T5, then they wrote again and it was answered
  const waits = () => answerWaits((st.readState(root, { readOnly: true }) as any).questions.find((q: { id: string }) => q.id === "Q1"));
  const asked = () => {
    start();
    put(file("questions.json"), [{ id: "Q1", at: ago(90), text: "A rail for ideas", study: "T5" }, { id: "Q2", at: ago(20), text: "And its ends?", followUp: "Q1" }]);
    put(file("question-answers.json"), { Q1: { at: ago(89), text: "Here is how." }, Q2: { at: ago(19), text: "Rounded." } });
  };
  it.each([["park", false], ["approve", true]])("%s: as the idea's own Park takes it off, and an Approve is about the study alone", (how, still) => {
    asked();
    expect(waits()).toBe(true);
    expect(verdict(how)).toBe("");
    expect(waits()).toBe(still);
  });
});

describe("an idea's prototype", () => {
  it("is the study its open look links: a Brainstorm's by its card, a loose study its own", () => {
    start();
    expect(idea("Q1").prototype).toEqual({ study: "rail", title: LOOK.title, url: "http://localhost:4790/rail/", look: "L-T5" });
    expect(idea("study:alone").prototype).toMatchObject({ study: "alone", look: "L-alone" });
  });
  it("a look already answered in For you, one with a branch or one paired with a merge decide is no prototype to press", () => {
    start();
    put(file("decisions-answers.json"), { "L-T5": "Good" });
    expect(idea("Q1").prototype).toBeUndefined();
    expect(verdict("proceed")).toBe("L-T5 isn't Q1's open prototype: look again");
    start({ branch: "feature/t5-rail" });
    fs.rmSync(file("decisions-answers.json"));
    expect(idea("Q1").prototype).toBeUndefined();
    start({ for: "D-T5m" }, { decide: [{ id: "D-T5m", q: "Merge T5?", branch: "feature/t5-rail", kind: "feature" }] });
    expect(idea("Q1").prototype).toBeUndefined();
    expect(entries()).toEqual([]);
    expect(bells()).toEqual([]);
  });
});

describe("an idea and what came out of its study (T1026)", () => {
  const queued = () => have("next.json", []).map((t: { id: string }) => t.id);
  /** Q1 also made T7, which has nothing to do with the study. */
  const more = () => {
    start();
    put(file("questions.json"), have("questions.json", []).map((q: object) => ({ ...q, tasks: ["T7"] })));
    put(file("next.json"), [{ id: "T7", at: ago(60), text: "A door for ideas" }, ...have("next.json", [])]);
  };

  it.each([["later", "parked"]])("put aside (%s), its study's queued card goes with it and the idea stays put", (how, state) => {
    start();
    put(file("decisions.json"), { look: [], decide: [], run: [] });
    expect(act({ kind: "idea-park", id: "Q1", how, reason: "not now" })).toBe("");
    expect(queued()).toEqual([]);
    expect(idea("Q1")).toMatchObject({ state, shelved: [{ id: "T6" }] });
    expect(bells()[0]).toMatchObject({ cards: ["T6"] });
  });

  it("Drop on one study of a bigger idea takes that study alone; Change brings it back", () => {
    more();
    expect(verdict("drop")).toBe("");
    expect(queued()).toEqual(["T7"]);
    expect(looks()).toEqual(["L-alone"]);
    expect(have("studies-archived.json", {}).rail).toBeTruthy();
    expect(have("ideas.json", {}).Q1.dropped).toBeUndefined();
    expect(idea("Q1")).toMatchObject({ state: "active", badge: "Building 0 of 1", shelved: [{ id: "T6" }], prototype: { study: "rail", verdict: { how: "drop", alone: true } } });
    expect(idea("Q1").dropped).toBeUndefined();
    expect(act({ kind: "idea-change", id: "Q1" })).toBe("");
    expect(looks()).toContain("L-T5");
    expect(queued()).toEqual(["T7", "T6"]);
    expect(have("studies-archived.json", {}).rail).toBeUndefined();
    expect(have("ideas.json", {})).toEqual({});
    // dropped again, a card for the idea is still taken
    expect(verdict("drop")).toBe("");
    expect(next("add", "Paint the door", "--idea", "Q1").status).toBe(0);
  });

  it.each(["queued", "being built"])("Drop on a study with a second one %s from it, no page yet, takes the first alone", (how) => {
    start();
    const card = { id: "T7", text: "Study: the door", from: "T5", category: "research", at: ago(20) };
    if (how === "queued") put(file("next.json"), [...have("next.json", []), card]);
    else put(file("taken.json"), [...have("taken.json", []), card]);
    expect(verdict("drop", { text: "no" })).toBe("");
    expect(queued()).toEqual(how === "queued" ? ["T7"] : []);
    expect(have("ideas.json", {}).Q1.dropped).toBeUndefined();
    expect(idea("Q1")).toMatchObject({ state: "active", shelved: [{ id: "T6" }], prototype: { study: "rail", verdict: { how: "drop", alone: true } } });
    expect(idea("Q1").dropped).toBeUndefined();
    // the idea still takes a Park by hand
    expect(act({ kind: "idea-park", id: "Q1", how: "later", reason: "not now" })).toBe("");
    expect(idea("Q1").state).toBe("parked");
  });

  it("parked by hand with its look up, the idea stays Parked, its look in For you, and takes no card", () => {
    start();
    expect(act({ kind: "idea-park", id: "Q1", how: "later", reason: "not now" })).toBe("");
    expect(idea("Q1")).toMatchObject({ state: "parked", reason: "not now", prototype: { look: "L-T5" } });
    expect(looks()).toContain("L-T5");
    const no = next("add", "Build it", "--idea", "Q1");
    expect(no.status).toBe(2);
    expect(no.stderr).toContain("the designer parked Q1");
    // a verdict on that look taken back, once or twice, is a Park with its look up again
    for (const how of ["proceed", "refine"]) {
      expect(verdict(how, { text: "thinner" })).toBe("");
      expect(idea("Q1").state).toBe("active");
      expect(act({ kind: "idea-change", id: "Q1" })).toBe("");
      expect(looks()).toContain("L-T5");
      expect(idea("Q1")).toMatchObject({ state: "parked", reason: "not now", prototype: { look: "L-T5" } });
    }
    // its next look, asked since, brings it back
    put(file("decisions.json"), { decide: [], run: [], look: [{ ...LOOK, id: "L-T5b", link: "http://localhost:4790/rail/", asked: new Date(Date.now() + 1000).toISOString() }] });
    expect(idea("Q1")).toMatchObject({ state: "active", badge: "Needs you: a look" });
  });

  it("a study refined twice before it joined an idea being built: the next verdict there keeps the idea's build", () => {
    start();
    expect(verdict("proceed")).toBe("");
    const alone = (n: string) => put(file("decisions.json"), { decide: [], run: [], look: [{ ...LOOK, id: n, title: "Alone", link: "http://localhost:4790/alone/" }] });
    for (const n of ["L-a1", "L-a2"]) { alone(n); expect(verdict("refine", { text: "thinner" }, "study:alone", n)).toBe(""); }
    put(file("taken.json"), [...have("taken.json", []), { id: "T7", text: "Study: alone", question: "Q1", at: ago(60), finished: { at: ago(45), by: "done" } }]);
    put(path.join(previews, ".studies.json"), { ...read(path.join(previews, ".studies.json")), alone: { project: "proj", card: "T7", at: ago(35) } });
    const built = { state: "active", build: { total: 1, cards: ["T6"] } };
    expect(idea("Q1")).toMatchObject(built);
    alone("L-a3");
    expect(verdict("refine", { text: "wider" }, "Q1", "L-a3")).toBe("");
    expect(Object.keys(have("ideas.json", {}))).toEqual(["Q1"]);
    expect(idea("Q1")).toMatchObject(built);
    const hows = (v?: { how: string; before: { verdict?: never } }): string[] => (v ? [v.how, ...hows(v.before.verdict)] : []);
    expect(hows(have("ideas.json", {}).Q1.verdict)).toEqual(["refine", "refine", "refine", "proceed"]);
  });

  it("closing its chat ends a verdict that joined from a study", () => {
    start();
    put(file("next.json"), []);
    const chat = have("questions.json", []);
    put(file("questions.json"), chat.map(({ studies: _s, ...q }: { studies: string[] }) => q));
    expect(verdict("proceed", {}, "study:rail")).toBe("");
    put(file("questions.json"), chat);
    expect(idea("Q1")).toMatchObject({ state: "active", build: { total: 0 } });
    expect(act({ kind: "brainstorm-close", id: "Q1", text: "Done with it" })).toBe("");
    expect(idea("Q1")).toMatchObject({ state: "done" });
    expect(have("questions.json", [])[0].conclusion).toMatchObject({ text: "Done with it" });
    expect(have("ideas.json", {})["study:rail"]).toBeUndefined();
  });

  it("Park on one study of it parks the idea", () => {
    more();
    expect(verdict("park")).toBe("");
    expect(idea("Q1").state).toBe("parked");
    expect(queued()).toEqual([]);
  });

  it("Drop on a study of an idea being built leaves the build, and Done ends it", () => {
    more();
    expect(verdict("proceed")).toBe("");
    put(file("next.json"), []);
    put(file("taken.json"), [...have("taken.json", []), ...["T6", "T7"].map(id => ({ id, text: id, ...(id === "T6" ? { from: "T5" } : {}), at: new Date().toISOString(), finished: { at: new Date().toISOString(), by: "merge" } }))]);
    put(path.join(previews, "door/index.html"), "<title>The door</title>");
    put(path.join(previews, ".studies.json"), { ...read(path.join(previews, ".studies.json")), door: { project: "proj", card: "T7", at: ago(1) } });
    put(file("decisions.json"), { decide: [], run: [], look: [{ ...LOOK, id: "L-T7", title: "The door (T7)", link: "http://localhost:4790/door/" }] });
    const { build } = idea("Q1");
    expect(build).toMatchObject({ landed: 2, total: 2 });
    expect(verdict("drop", {}, "Q1", "L-T7")).toBe("");
    expect(idea("Q1")).toMatchObject({ state: "active", badge: "Shipped, 2 tasks", build });
    expect(act({ kind: "idea-done", id: "Q1" })).toBe("");
    expect(idea("Q1").state).toBe("done");
  });

  it("Drop on one study before the PM has queued anything for another's Proceed leaves that build waiting", () => {
    start();
    put(file("next.json"), []);
    put(file("questions.json"), have("questions.json", []).map((q: object) => ({ ...q, tasks: ["T7"] })));
    put(file("taken.json"), [...have("taken.json", []), { id: "T7", text: "Study: the door", at: ago(60), finished: { at: ago(45), by: "done" } }]);
    expect(verdict("proceed")).toBe("");
    const { build } = idea("Q1");
    expect(build).toMatchObject({ total: 0 });
    put(path.join(previews, "door/index.html"), "<title>The door</title>");
    put(path.join(previews, ".studies.json"), { ...read(path.join(previews, ".studies.json")), door: { project: "proj", card: "T7", at: ago(1) } });
    put(file("decisions.json"), { decide: [], run: [], look: [{ ...LOOK, id: "L-T7", title: "The door (T7)", link: "http://localhost:4790/door/" }] });
    expect(verdict("drop", { text: "no" }, "Q1", "L-T7")).toBe("");
    expect(idea("Q1")).toMatchObject({ state: "active", badge: "Tasks being written", build });
    // the Proceed still standing is said beside the Drop
    expect(idea("Q1").events.map((e: { text: string }) => e.text)).toEqual(expect.arrayContaining(["Proceed", expect.stringMatching(/^Dropped the study .*: no$/)]));
  });

  it("parked and picked up, an idea doesn't get a joined study's old Proceed back", () => {
    start();
    const chat = have("questions.json", []);
    put(file("questions.json"), chat.map(({ studies: _s, ...q }: { studies: string[] }) => q));
    expect(verdict("proceed", {}, "study:rail")).toBe("");
    put(file("questions.json"), chat);
    expect(idea("Q1").build).toMatchObject({ total: 1 });
    // ending that verdict is the designer's own press, as ending the idea's is
    const marks = have("ideas.json", {});
    expect(act({ kind: "idea-park", id: "Q1", how: "later", reason: "x" }, { designer: false })).toMatch(/^Only the designer/);
    expect(have("ideas.json", {})).toEqual(marks);
    expect(act({ kind: "idea-park", id: "Q1", how: "later", reason: "not now" })).toBe("");
    expect(idea("Q1")).toMatchObject({ state: "parked", reason: "not now" });
    expect(act({ kind: "idea-pickup", id: "Q1", cards: ["T6"] })).toBe("");
    expect(idea("Q1")).toMatchObject({ state: "active", badge: "Building 0 of 1" });
    expect(idea("Q1").prototype?.verdict?.how).not.toBe("proceed"); // T6 is counted as any task of it is
    expect(queued()).toEqual(["T6"]);
  });

  it("a study's idea parked by a verdict takes no card, after a Drop on a second study of it too", () => {
    start({}, {});
    put(file("questions.json"), []);
    expect(verdict("park", { text: "later" }, "study:rail")).toBe("");
    put(file("taken.json"), [...have("taken.json", []), { id: "T7", text: "Study: the door", from: "T5", at: ago(60), finished: { at: ago(45), by: "done" } }]);
    put(path.join(previews, "door/index.html"), "<title>The door</title>");
    put(path.join(previews, ".studies.json"), { ...read(path.join(previews, ".studies.json")), door: { project: "proj", card: "T7", at: ago(1) } });
    put(file("decisions.json"), { decide: [], run: [], look: [{ ...LOOK, id: "L-T7", title: "The door (T7)", link: "http://localhost:4790/door/" }] });
    expect(verdict("drop", { text: "no" }, "study:rail", "L-T7")).toBe("");
    expect(idea("study:rail")).toMatchObject({ state: "parked", reason: "later" });
    const no = next("add", "Build it", "--idea", "study:rail");
    expect(no.status).toBe(2);
    expect(no.stderr).toContain("the designer parked study:rail");
  });

  describe("two studies of one idea (T1028)", () => {
    /** T7, a second study of Q1's, published as `door`, with its own open look. */
    const two = () => {
      start();
      put(file("questions.json"), have("questions.json", []).map((q: object) => ({ ...q, studies: ["T5", "T7"] })));
      put(file("board-ids.json"), { last: { Q: 1, T: 9 } });
      put(file("taken.json"), [...have("taken.json", []), { id: "T7", text: "A study of the door", at: ago(60), finished: { at: ago(20), by: "done" } }]);
      put(path.join(previews, "door/index.html"), "<title>The door</title>");
      put(path.join(previews, ".studies.json"), { ...read(path.join(previews, ".studies.json")), door: { project: "proj", card: "T7", at: ago(15) } });
      const q = have("decisions.json", {});
      put(file("decisions.json"), { ...q, look: [...q.look, { ...LOOK, id: "L-T7", title: "The door", link: "http://localhost:4790/door/", asked: ago(14) }] });
    };
    const all = () => { const i = idea("Q1"); return [i.prototype!, ...(i.prototypes ?? [])].map(p => [p.study, p.look ?? p.verdict?.how]).sort(); };
    it("each has its own look; a verdict on the older one clears that look alone", () => {
      two();
      expect(all()).toEqual([["door", "L-T7"], ["rail", "L-T5"]]);
      expect(verdict("proceed", {}, "Q1", "L-T5")).toBe("");
      expect(looks()).toEqual(["L-alone", "L-T7"]);
      expect(all()).toEqual([["door", "L-T7"], ["rail", "proceed"]]);
      expect(verdict("refine", { text: "wider" }, "Q1", "L-T5")).toBe("L-T5 isn't Q1's open prototype: look again");
    });
    it("a Proceed on each: both builds show, each with its own study's cards", () => {
      two();
      expect(verdict("proceed", {}, "Q1", "L-T5")).toBe("");
      expect(verdict("proceed", {}, "Q1", "L-T7")).toBe("");
      put(file("next.json"), [...have("next.json", []), { id: "T8", at: ago(0), text: "Hang the door", from: "T7", category: "feature" }]);
      const i = idea("Q1"), of = (n: string) => [i.prototype!, ...(i.prototypes ?? [])].find(p => p.study === n)!;
      expect(of("rail")).toMatchObject({ verdict: { how: "proceed" }, build: { landed: 0, total: 1, cards: ["T6"] } });
      expect(of("door")).toMatchObject({ verdict: { how: "proceed" }, build: { landed: 0, total: 1, cards: ["T8"] } });
      expect(i.build).toMatchObject({ total: 2 });
    });
  });

  it("a study's Proceed goes with it onto the idea it joins, where Change and the next verdict find it", () => {
    start();
    const chat = have("questions.json", []);
    put(file("questions.json"), chat.map(({ studies: _s, ...q }: { studies: string[] }) => q));
    expect(verdict("proceed", {}, "study:rail")).toBe("");
    expect(idea("study:rail").build).toMatchObject({ total: 1 });
    put(file("questions.json"), chat);
    expect(idea("study:rail")).toBeUndefined();
    expect(idea("Q1")).toMatchObject({ state: "active", badge: "Building 0 of 1", build: { cards: ["T6"] }, prototype: { verdict: { how: "proceed" } } });
    expect(Object.keys(have("ideas.json", {}))).toEqual(["study:rail"]); // reading it moves nothing
    expect(act({ kind: "idea-change", id: "Q1" })).toBe("");
    expect(have("ideas.json", {})).toEqual({});
    expect(looks()).toContain("L-T5");
    expect(idea("Q1").prototype?.verdict).toBeUndefined();
  });

  it("a study parked by hand takes no card until it is picked up; one nobody answered does (T1027)", () => {
    start({}, {});
    put(file("questions.json"), []); put(file("next.json"), []);
    put(file("decisions.json"), { decide: [], run: [], look: have("decisions.json", { look: [] }).look.filter((l: { id: string }) => l.id === "L-alone") });
    expect(idea("study:rail")).toMatchObject({ state: "parked" });
    expect(idea("study:rail").held).toBeUndefined();
    expect(next("add", "Build it", "--category", "feature", "--idea", "study:rail").status).toBe(0);
    put(file("next.json"), []);
    expect(act({ kind: "idea-park", id: "study:alone", how: "later" })).toBe("");
    const no = next("add", "Build it", "--category", "feature", "--idea", "study:alone");
    expect(no.status).toBe(2);
    expect(no.stderr).toContain("the designer parked study:alone: no card goes on it until they pick it up");
    expect(act({ kind: "idea-pickup", id: "study:alone" })).toBe("");
    expect(next("add", "Build it", "--category", "feature", "--idea", "study:alone").status).toBe(0);
  });
  it("a study dropped from its own card takes none, its card still open (T1027)", () => {
    start({}, {});
    put(file("questions.json"), []);
    put(file("decisions.json"), { decide: [], run: [], look: [] });
    put(file("studies-outcomes.json"), { rail: { decided: { how: "drop", at: ago(1), words: "no use" } } });
    expect(idea("study:rail")).toMatchObject({ state: "active", dropped: true, reason: "no use" });
    const no = next("add", "Build it", "--category", "feature", "--idea", "study:rail");
    expect(no.status).toBe(2);
    expect(no.stderr).toContain("the designer dropped study:rail");
    // its own card alone open, which then ends after the Drop, its last look up or answered: in Done, dropped, with why
    put(file("next.json"), []);
    const cards = have("taken.json", []).map(({ finished: _f, ...c }: Record<string, unknown>) => c), gone = { state: "done", dropped: true, reason: "no use" };
    put(file("taken.json"), cards);
    expect(idea("study:rail")).toMatchObject({ state: "active", dropped: true });
    for (const by of ["done", "merge"]) {
      put(file("taken.json"), cards.map((c: { id: string }) => ({ ...c, finished: { at: ago(0), by } })));
      expect(idea("study:rail")).toMatchObject(gone);
      put(file("decisions.json"), { decide: [], run: [], look: [{ id: "L-T5", title: "Rail (T5): the prototype", what: "Open it", link: "http://localhost:4790/rail/", study: true, asked: ago(0) }] });
      expect(idea("study:rail")).toMatchObject(gone);
      put(file("decisions.json"), { decide: [], run: [], look: [] });
    }
    // Pick up goes on with it
    expect(act({ kind: "idea-pickup", id: "study:rail" })).toBe("");
    expect(idea("study:rail").state).toBe("active");
    expect(idea("study:rail").dropped).toBeUndefined();
  });

  it("a card for a study that is on an idea is refused with the idea's name", () => {
    start();
    const no = next("add", "Build it", "--idea", "study:rail");
    expect(no.status).toBe(2);
    expect(no.stderr).toMatch(/study:rail is on the idea Q1: use --idea Q1/);
  });
});

describe("idea-verdict", () => {
  it("Proceed: recorded once, the look leaves For you, the idea stays in Ideas being built (T909), and the PM is rung for a plan with no next question", () => {
    start();
    expect(verdict("proceed", { text: "Keep it\nnarrow" })).toBe("");
    expect(looks()).toEqual(["L-alone"]);
    expect(cleared()).toEqual(["L-T5"]);
    expect(entries()).toMatchObject([{ id: "L-T5", feature: "Rail", title: LOOK.title, answer: "Proceed: Keep it narrow" }]);
    expect(entries()[0]!.look).toBeUndefined();
    expect(answered()).toMatchObject([{ id: "L-T5", code: "T5", asked: LOOK.asked, merge: false, approved: true }]);
    expect(idea("Q1")).toMatchObject({ state: "active", badge: "Building 0 of 1", prototype: { study: "rail", verdict: { how: "proceed" } } });
    expect(idea("Q1").prototype!.look).toBeUndefined();
    expect(have("next.json", []).map((t: { id: string }) => t.id)).toEqual(["T6"]); // its queued card stays
    expect(have("studies-outcomes.json", {}).rail.decided).toMatchObject({ how: "go" });
    expect(bells()).toHaveLength(1);
    expect(bells()[0]).toMatchObject({ kind: "idea", id: "Q1", how: "proceed" });
    expect(bells()[0].text).toMatch(/Proceed.*Q1 \(A rail for ideas\).*Keep it\nnarrow.*plan.*--idea Q1/s);
    expect(bells()[0].text).toMatch(/don't ask what comes next/i);
    expect(verdict("proceed")).toBe("L-T5 isn't Q1's open prototype: look again");
    expect(entries()).toHaveLength(1);
  });
  it("Refine needs its words, goes back as the study's next round, and its line is the note the next look answers", () => {
    start();
    expect(verdict("refine", { text: " " })).toBe("Say what to change");
    expect(looks()).toContain("L-T5");
    expect(verdict("refine", { text: "Thinner lines" })).toBe("");
    expect(looks()).toEqual(["L-alone"]);
    expect(entries()).toMatchObject([{ id: "L-T5", answer: "Needs work: Thinner lines", look: true }]);
    expect(bells()).toMatchObject([{ kind: "study", name: "rail", text: "Thinner lines", round: 2, card: "T5" }]);
    expect(answered()).toMatchObject([{ id: "L-T5", approved: false }]);
    expect(idea("Q1").state).toBe("active");
    expect(idea("Q1").prototype!.verdict).toMatchObject({ how: "refine", words: "Thinner lines" });
  });
  it.each([["park", "later", "parked", "Park"]])("%s: asks for no reason (T1027), and one given with it stays", (v, how, state, word) => {
    start();
    expect(verdict(v)).toBe("");
    expect(looks()).toEqual(["L-alone"]);
    expect(entries()).toMatchObject([{ id: "L-T5", answer: word }]);
    expect(idea("Q1")).toMatchObject({ state, shelved: [{ id: "T6" }], prototype: { verdict: { how: v } } });
    expect(idea("Q1").reason).toBeUndefined();
    expect(JSON.stringify(idea("Q1"))).not.toMatch(/undefined/);
    expect(bells()).toMatchObject([{ kind: "idea", id: "Q1", how, cards: ["T6"] }, { kind: "cancel", id: "T6" }]);
    // the other look is pressed as ever
    expect(verdict("proceed", {}, "study:alone", "L-alone")).toBe("");
    // with words (a page from before T1027), they are its reason, on its line
    expect(act({ kind: "idea-change", id: "Q1" })).toBe("");
    expect(verdict(v, { text: "too slow\nto read" })).toBe("");
    expect(entries().filter(e => e.id === "L-T5")).toMatchObject([{ answer: `${word}: too slow to read` }]);
    expect(idea("Q1")).toMatchObject({ state, reason: "too slow to read" });
  });
  it("a verdict on no idea and an unknown verdict are refused", () => {
    start();
    expect(verdict("proceed", {}, "Q9")).toBe("no idea Q9 on this board");
    expect(verdict("maybe")).toBe("Approve, Refine, Proceed or Park");
    expect(act({ kind: "idea-change", id: "Q1" })).toBe("Q1 has no verdict to change");
    expect(have("ideas.json", {})).toEqual({});
  });
  it("a loose study: dropped, archived and Done; its paired question goes with the look and comes back with Change", () => {
    start({ for: "D-T5n" }, { decide: [{ id: "D-T5n", q: "What next?", title: "What next?" }] });
    expect(verdict("drop", {}, "study:alone", "L-alone")).toBe("");
    expect(idea("study:alone")).toMatchObject({ state: "done", dropped: true });
    expect(have("studies-archived.json", {})).toHaveProperty("alone");
    expect(act({ kind: "idea-change", id: "study:alone" })).toBe("");
    expect(have("studies-archived.json", {})).not.toHaveProperty("alone");
    expect(have("studies-outcomes.json", {}).alone?.decided).toBeUndefined();
    expect(idea("study:alone")).toMatchObject({ state: "active", badge: "Needs you: a look", prototype: { look: "L-alone" } }); // its look waits again (T1024)
    expect(verdict("proceed")).toBe("");
    expect(decides()).toEqual([]);
    expect(bells().at(-1).text).toContain("D-T5n");
    expect(act({ kind: "idea-change", id: "Q1" })).toBe("");
    expect(decides()).toEqual(["D-T5n"]);
    expect(cleared()).toEqual([]);
  });
});

describe("idea-change", () => {
  it.each(["proceed", "refine", "park", "drop"])("after %s: the look is back, its line gone, the idea as it was, and the PM told", (v) => {
    start();
    const before = { next: have("next.json", []), idea: idea("Q1"), queue: have("decisions.json", {}) };
    expect(verdict(v, { text: "words" })).toBe("");
    expect(act({ kind: "idea-change", id: "Q1" })).toBe("");
    expect(entries()).toEqual([]);
    expect(cleared()).toEqual([]);
    expect(have("next.json", [])).toEqual(before.next);
    expect(have("ideas.json", {})).toEqual({});
    expect(have("studies-outcomes.json", {}).rail ?? {}).toEqual({});
    expect(looks().sort()).toEqual(["L-T5", "L-alone"]);
    const { asked: _a, ...back } = have("decisions.json", {}).look.find((l: { id: string }) => l.id === "L-T5");
    const { asked: _b, ...was } = before.queue.look[0];
    expect(back).toEqual(was);
    expect(idea("Q1")).toMatchObject({ state: before.idea.state, prototype: before.idea.prototype });
    expect(bells().filter(b => b.kind === "idea").at(-1)).toMatchObject({ id: "Q1", how: "change" });
    // pressed again: recorded once, and its wait counts from when the look came back
    expect(verdict("proceed")).toBe("");
    expect(entries()).toMatchObject([{ id: "L-T5", answer: "Proceed" }]);
    expect(Date.parse(answered().at(-1)!.asked)).toBeGreaterThan(Date.parse(LOOK.asked));
  });
  it("puts its cards back where they were in Queued", () => {
    start();
    const card = (id: string, more = {}) => ({ id, at: ago(60), text: id, category: "feature", ...more });
    put(file("next.json"), [card("T10"), card("T6", { question: "Q1" }), card("T11"), card("T12", { question: "Q1" }), card("T13")]);
    expect(verdict("park")).toBe("");
    expect(have("next.json", []).map((t: { id: string }) => t.id)).toEqual(["T10", "T11", "T13"]);
    put(file("next.json"), [card("T14"), ...have("next.json", []).filter((t: { id: string }) => t.id !== "T11")]);
    expect(act({ kind: "idea-change", id: "Q1" })).toBe("");
    expect(have("next.json", []).map((t: { id: string }) => t.id)).toEqual(["T14", "T10", "T6", "T12", "T13"]);
  });
  it("goes back to the verdict before it, when there was one", () => {
    start();
    expect(verdict("park", { text: "Later" })).toBe("");
    const q = have("decisions.json", {});
    put(file("decisions.json"), { ...q, look: [...q.look, { ...LOOK, id: "L-T5b", link: "http://localhost:4790/rail/", asked: new Date(Date.now() + 1000).toISOString() }] });
    const parked = have("ideas.json", {}).Q1;
    // Refine lifts the park: the next round is wanted
    expect(verdict("refine", { text: "thinner" }, "Q1", "L-T5b")).toBe("");
    expect(idea("Q1").state).toBe("active");
    expect(act({ kind: "idea-change", id: "Q1" })).toBe("");
    expect(have("ideas.json", {}).Q1).toEqual(parked);
    // the look posted since the Park waits: Active while it does, Parked again without it (T1026)
    expect(idea("Q1")).toMatchObject({ state: "active", badge: "Needs you: a look", prototype: { look: "L-T5b", verdict: { how: "park" } } });
    put(file("decisions.json"), { ...q, look: q.look.filter((l: { id: string }) => l.id !== "L-T5b") });
    expect(idea("Q1")).toMatchObject({ state: "parked", reason: "Later" });
  });
  it("undoes what Proceed closed: an earlier round's note is open again", () => {
    start({ answering: ["L-T5a"] });
    ledger.record({ id: "L-T5a", date: "2026-12-20", title: "Rail", answer: "Needs work: thinner", look: true }, "Rail", undefined, file("decided.md"));
    expect(verdict("proceed")).toBe("");
    expect(entries()[0]).toMatchObject({ id: "L-T5a", supersededBy: "L-T5" });
    expect(act({ kind: "idea-change", id: "Q1" })).toBe("");
    expect(entries()).toHaveLength(1);
    expect(entries()[0]!.supersededBy).toBeUndefined();
  });
  it("is refused once a plan card is queued from the PM's own command, which links the card back to its idea", () => {
    start();
    expect(verdict("proceed")).toBe("");
    const r = next("add", "Build the rail for real", "--category", "feature", "--idea", "Q1");
    expect(r.stderr).toBe("");
    const card = have("next.json", []).at(-1).id;
    expect(idea("Q1")).toMatchObject({ state: "active", cards: expect.arrayContaining([card]) });
    const why = `The PM has started: ${card} is on it`;
    expect(idea("Q1").prototype!.verdict!.locked).toBe(why);
    expect(act({ kind: "idea-change", id: "Q1" })).toBe(why);
    expect(looks()).toEqual(["L-alone"]);
  });
  it("a loose study's plan card links back to it too, and one that isn't an idea is refused", () => {
    start();
    expect(verdict("proceed", {}, "study:alone", "L-alone")).toBe("");
    expect(next("add", "Build it", "--category", "feature", "--idea", "study:alone").status).toBe(0);
    const card = have("next.json", []).at(-1).id;
    expect(idea("study:alone")).toMatchObject({ state: "active", badge: "Building 0 of 1", cards: [card] });
    put(file(`tasks/${card}-x.md`), `# ${card}: x\n`);
    expect(next("take", card).status).toBe(0);
    expect(idea("study:alone").cards).toEqual([card]);
    const no = next("add", "Build it", "--idea", "Q9");
    expect(no.status).toBe(2);
    expect(no.stderr).toMatch(/Q9 isn't an idea on this board/);
  });
  it("is refused once the next round is published, or its look is up", () => {
    start();
    expect(verdict("refine", { text: "thinner" })).toBe("");
    const m = read(path.join(previews, ".studies.json"));
    put(path.join(previews, ".studies.json"), { ...m, rail: { ...m.rail, at: new Date(Date.now() + 1000).toISOString() } });
    expect(act({ kind: "idea-change", id: "Q1" })).toBe("The next round is published");
    put(path.join(previews, ".studies.json"), m);
    const q = have("decisions.json", {});
    put(file("decisions.json"), { ...q, look: [...q.look, { ...LOOK, id: "L-T5b", link: "http://localhost:4790/rail/", asked: new Date(Date.now() + 1000).toISOString() }] });
    expect(act({ kind: "idea-change", id: "Q1" })).toBe("The PM has started: L-T5b is its next look");
    expect(idea("Q1").prototype).toMatchObject({ look: "L-T5b" });
  });
  it("a picked-up idea has no verdict left to change; kept lines stay through both", () => {
    start();
    expect(act({ kind: "idea-keep", id: "Q1", on: "Q1", text: "Here is how." })).toBe("");
    expect(verdict("park")).toBe("");
    expect(act({ kind: "idea-change", id: "Q1" })).toBe("");
    expect(have("ideas.json", {}).Q1.kept).toHaveLength(1);
    expect(verdict("park")).toBe("");
    expect(act({ kind: "idea-pickup", id: "Q1" })).toBe("");
    expect(act({ kind: "idea-change", id: "Q1" })).toBe("Q1 has no verdict to change");
    expect(idea("Q1")).toMatchObject({ state: "active", kept: [{ text: "Here is how." }] });
  });
});

// the security review's findings (T867-security.md)
describe("what a verdict and its Change refuse", () => {
  const files = () => ["decisions.json", "ideas.json", "decided.md", "next.json", "studies-outcomes.json", "studies-archived.json"].map(n => { try { return fs.readFileSync(file(n), "utf8"); } catch { return ""; } });
  const refused = (press: () => string, why: string | RegExp) => {
    const was = files(), rung = bells().length;
    expect(press()).toMatch(why);
    expect(files()).toEqual(was);
    expect(bells()).toHaveLength(rung);
  };
  const addLook = (more: Record<string, unknown>) => { const q = have("decisions.json", {}); put(file("decisions.json"), { ...q, look: [...q.look, { ...LOOK, asked: new Date(Date.now() + 1000).toISOString(), ...more }] }); };

  it("a press without the board page's key", () => {
    start();
    refused(() => act({ kind: "idea-verdict", id: "Q1", look: "L-T5", verdict: "proceed" }, { designer: false }), /^Only the designer/);
    expect(verdict("park")).toBe("");
    refused(() => act({ kind: "idea-change", id: "Q1" }, { designer: false }), /^Only the designer/);
  });
  it.each([[["drop"]], [["proceed"]], [{ how: "proceed" }], [undefined]])("a verdict that isn't one of the words: %j", (v) => {
    start();
    refused(() => act({ kind: "idea-verdict", id: "Q1", look: "L-T5", verdict: v }), "Approve, Refine, Proceed or Park");
  });
  it.each(["https://example.com/preview/rail/", "http://localhost:9999/rail/", "http://localhost:4790/rail/other/"])("a look on another page: %s", (link) => {
    start({ link });
    expect(idea("Q1").prototype).toBeUndefined();
    refused(() => verdict("proceed"), /isn't Q1's open prototype/);
  });
  it("a study already decided or archived on its own card", () => {
    start();
    put(file("studies-outcomes.json"), { rail: { decided: { how: "drop", at: ago(5), words: "no" } } });
    refused(() => verdict("proceed"), /isn't Q1's open prototype/);
    put(file("studies-outcomes.json"), {});
    put(file("studies-archived.json"), { rail: ago(5) });
    refused(() => verdict("refine", { text: "thinner" }), /isn't Q1's open prototype/);
  });
  it("Change, when the next look is up behind another study's look, or after a Proceed", () => {
    start();
    put(file("taken.json"), [...have("taken.json", []), { id: "T4", text: "Another study", at: ago(80), finished: { at: ago(40), by: "done" } }]);
    put(file("questions.json"), have("questions.json", []).map((q: object) => ({ ...q, studies: ["T5", "T4"] })));
    put(path.join(previews, "other/index.html"), "<title>Other</title>");
    put(path.join(previews, ".studies.json"), { ...read(path.join(previews, ".studies.json")), other: { project: "proj", card: "T4", at: ago(35) } });
    expect(verdict("proceed")).toBe("");
    addLook({ id: "L-T5b", link: "http://localhost:4790/rail/" });
    addLook({ id: "L-T4", link: "http://localhost:4790/other/" });
    expect(idea("Q1").prototype).toMatchObject({ look: "L-T4", study: "other" });
    refused(() => act({ kind: "idea-change", id: "Q1" }), "The PM has started: L-T5b is its next look");
  });
  it("Change, once the study was decided or archived on its own card since", () => {
    start();
    expect(verdict("refine", { text: "thinner" })).toBe("");
    expect(act({ kind: "study-go", name: "rail", text: "" })).toBe("");
    refused(() => act({ kind: "idea-change", id: "Q1" }), /rail has changed since/);
    start();
    put(file("ideas.json"), {}); put(file("studies-outcomes.json"), {}); put(file("decided.md"), "");
    expect(verdict("park")).toBe("");
    put(file("studies-archived.json"), { rail: ago(0) });
    refused(() => act({ kind: "idea-change", id: "Q1" }), /rail has changed since/);
  });
  it("Change, when the next look is answered but not cleared yet", () => {
    start();
    expect(verdict("park")).toBe("");
    addLook({ id: "L-T5b", link: "http://localhost:4790/rail/" });
    put(file("decisions-answers.json"), { "L-T5b": "Good" });
    refused(() => act({ kind: "idea-change", id: "Q1" }), "The PM has started: L-T5b is its next look");
  });
  it("Change, when the verdict's own ledger line is gone; another line under the look's ID is never touched", () => {
    start();
    expect(verdict("park", { text: "Later" })).toBe("");
    ledger.record({ id: "L-T5", date: "2026-12-23", title: "Another", answer: "Good" }, "Else", undefined, file("decided.md"));
    expect(entries().map(e => e.answer)).toEqual(["Park: Later", "Good"]);
    expect(act({ kind: "idea-change", id: "Q1" })).toBe("");
    expect(entries().map(e => e.answer)).toEqual(["Good"]);
    expect(verdict("proceed", { text: "  Two  lines\nof words — and a dash · dot " })).toBe("");
    const f = file("decided.md"), was = fs.readFileSync(f, "utf8");
    put(f, was.replace("Proceed: Two", "Proceed: Three"));
    refused(() => act({ kind: "idea-change", id: "Q1" }), /^L-T5's line in the ledger isn't this verdict's/);
    put(f, was);
    expect(act({ kind: "idea-change", id: "Q1" })).toBe("");
  });
  it("Park, Drop or Pick up over a verdict without the board page's key", () => {
    start();
    expect(verdict("park")).toBe("");
    refused(() => act({ kind: "idea-pickup", id: "Q1" }, { designer: false }), /^Only the designer/);
    refused(() => act({ kind: "idea-park", id: "Q1", how: "later", reason: "x" }, { designer: false }), /^Only the designer/);
    expect(act({ kind: "idea-pickup", id: "Q1" })).toBe("");
  });
  it("closing a Brainstorm over a verdict without the key; closed by the designer, no verdict is left to change", () => {
    start();
    expect(verdict("park")).toBe("");
    refused(() => act({ kind: "brainstorm-close", id: "Q1", text: "Done with it" }, { designer: false }), /^Only the designer/);
    expect(act({ kind: "brainstorm-close", id: "Q1", text: "Done with it" })).toBe("");
    refused(() => act({ kind: "idea-change", id: "Q1" }), "Q1 has no verdict to change");
  });
  it("Change puts a look back on its own when its question didn't go with it, whatever has that ID now", () => {
    start({ for: "D-T5n" }, { decide: [{ id: "D-T5n", q: "What next?", title: "What next?" }] });
    put(file("decisions-answers.json"), { "D-T5n": "Leave it" });
    expect(verdict("proceed")).toBe("");
    const q = have("decisions.json", {});
    put(file("decisions-answers.json"), {});
    put(file("decisions.json"), { ...q, decide: [{ id: "D-T5n", q: "Merge it?", title: "Merge it?", branch: "feature/x", kind: "merge" }] });
    expect(act({ kind: "idea-change", id: "Q1" })).toBe("");
    expect(have("decisions.json", {}).look.find((l: { id: string }) => l.id === "L-T5")).not.toHaveProperty("for");
    expect(idea("Q1").prototype).toMatchObject({ look: "L-T5" });
  });
  it.each(["park", "drop"])("next add --idea after %s, until the idea is picked up", (v) => {
    start();
    expect(verdict(v, {}, "study:alone", "L-alone")).toBe("");
    expect(verdict(v)).toBe("");
    for (const id of ["Q1", "study:alone"]) refused(() => next("add", "More of it", "--category", "feature", "--idea", id).stderr, new RegExp(`the designer ${v === "park" ? "parked" : "dropped"} ${id}`));
    expect(act({ kind: "idea-pickup", id: "Q1" })).toBe("");
    // its study is open again too: a new round's look can be answered here
    expect(have("studies-archived.json", {})).not.toHaveProperty("rail");
    addLook({ id: "L-T5b", link: "http://localhost:4790/rail/" });
    expect(idea("Q1").prototype).toMatchObject({ look: "L-T5b" });
    expect(next("add", "More of it", "--category", "feature", "--idea", "Q1").status).toBe(0);
  });
  it("nothing in words that read as the ledger's own marks: Change still finds its line", () => {
    for (const words of ["too slow [look]", "no [rec: x · with]", "old (superseded by D-1)"]) {
      start();
      expect(verdict("park", { text: words })).toBe("");
      expect(idea("Q1").reason).toBe(words);
      expect(entries()).toHaveLength(1);
      expect(entries()[0]!.look ?? entries()[0]!.supersededBy ?? entries()[0]!.rec).toBeUndefined();
      expect(act({ kind: "idea-change", id: "Q1" })).toBe("");
      expect(entries()).toEqual([]);
    }
  });
  it("Change, when the look's or its question's ID is on the board again for something else", () => {
    start({ for: "D-T5n" }, { decide: [{ id: "D-T5n", q: "What next?", title: "What next?" }] });
    expect(verdict("proceed")).toBe("");
    const q = have("decisions.json", {});
    put(file("decisions.json"), { ...q, decide: [{ id: "D-T5n", q: "Merge it?", title: "Merge it?", branch: "feature/x", kind: "merge" }] });
    refused(() => act({ kind: "idea-change", id: "Q1" }), /^D-T5n is on the board again/);
    put(file("decisions.json"), { ...q, run: [{ id: "L-T5", what: "Run it" }] });
    refused(() => act({ kind: "idea-change", id: "Q1" }), /^L-T5 is on the board again/);
  });
});
