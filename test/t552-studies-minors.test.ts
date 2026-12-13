// T552: T549's review minors on studies and ideas. A study's To do note reads the same on the server and the board; a
// study decided as a drop is refused in one wording on both sides; a decided or archived study refuses Park and Drop on
// the server; the ideas fixture's v0.36.0 count matches its lines; a cleared item named only in its title keeps its event.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { apply as page } from "../board/src/apply.mjs";

let dir: string, root: string, data: string, previews: string;
let mod: typeof import("../core/board/actions.mjs");
let state: typeof import("../core/board/state.mjs");
let qmod: typeof import("../core/board/questions.mjs");
let prev: typeof import("../core/previews.mjs");
let paths: typeof import("../core/paths.mjs");
// imported once machine.json names the previews folder (core/paths.mjs reads it at import): ideas.mjs and progress.mjs import it
let ideasOf: typeof import("../core/board/ideas.mjs").ideasOf;
let finalCodes: typeof import("../core/board/progress.mjs").finalCodes;
const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v)); };
const read = (f: string) => JSON.parse(fs.readFileSync(f, "utf8"));
const file = (name: string) => path.join(data, name);
const have = (name: string, or: unknown) => (fs.existsSync(file(name)) ? read(file(name)) : or);
const bells = () => { try { return fs.readFileSync(path.join(dir, "states/proj/bell.jsonl"), "utf8").trim().split("\n").filter(Boolean); } catch { return []; } };
/** A study page published for this project (`card`: the card it names). */
const study = (name: string, card?: string) => {
  const folder = path.join(previews, name);
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, "index.html"), `<title>${name}</title>`);
  const m = fs.existsSync(path.join(previews, prev.STUDIES_FILE)) ? read(path.join(previews, prev.STUDIES_FILE)) : {};
  put(path.join(previews, prev.STUDIES_FILE), { ...m, [name]: { project: "proj", at: "2026-12-06T09:00:00.000Z", ...(card ? { card } : {}) } });
};
/** The board's state as the server builds it (state.mjs: the studies passed to ideasOf), with what the page's apply reads. */
const board = () => {
  const p = paths.projectPaths(root), studies = state.studiesOf(p), questions = qmod.questionsFor(p);
  const read = ideasOf({ questions, todo: have("todo.json", []), next: have("next.json", []), taken: have("taken.json", []), ...studies, marks: have("ideas.json", {}) });
  return { ...studies, questions, next: have("next.json", []), ideas: read.ideas, cardIdea: read.cardIdea };
};

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "t552-"));
  previews = path.join(dir, "previews");
  put(path.join(dir, "machine.json"), { projects: [], previewsDir: previews });
  vi.stubEnv("RINGMASTER_CONFIG", path.join(dir, "machine.json"));
  vi.stubEnv("RINGMASTER_STATE_ROOT", path.join(dir, "states"));
  vi.stubEnv("RINGMASTER_ASKER", "");
  mod = await import("../core/board/actions.mjs");
  state = await import("../core/board/state.mjs");
  qmod = await import("../core/board/questions.mjs");
  prev = await import("../core/previews.mjs");
  paths = await import("../core/paths.mjs");
  ({ ideasOf } = await import("../core/board/ideas.mjs"));
  ({ finalCodes } = await import("../core/board/progress.mjs"));
});
afterAll(() => { vi.unstubAllEnvs(); fs.rmSync(dir, { recursive: true, force: true }); });
beforeEach(() => {
  root = fs.mkdtempSync(path.join(dir, "proj-"));
  data = path.join(root, ".ringmaster");
  put(path.join(data, "config.json"), { name: "proj" });
  fs.rmSync(path.join(dir, "states"), { recursive: true, force: true });
  fs.rmSync(previews, { recursive: true, force: true });
});

describe("a To do note a study names as its card (T552 item 1)", () => {
  it("is the study's card on the board and on the server: neither parked, dropped nor picked up as an idea", () => {
    study("rim", "T7");
    put(file("todo.json"), [{ id: "T7", at: "2026-12-06T09:00:00.000Z", text: "The rim, built" }, { id: "T8", at: "2026-12-06T09:01:00.000Z", text: "A thought" }]);
    const s = board();
    expect(s.cardIdea).toMatchObject({ T7: "study:rim" });
    // T661: it has its own Parked row, marked as the study's card (Start and Drop there, not Park or Pick up)
    expect(s.ideas.find(i => i.id === "T7")).toMatchObject({ from: "todo", state: "parked", of: "study:rim" });
    expect(mod.apply(root, { kind: "idea-park", id: "T7", how: "no", reason: "no" })).toBe("no idea T7 on this board");
    expect(mod.apply(root, { kind: "idea-pickup", id: "T7" })).toBe("no idea T7 on this board");
    expect(have("ideas.json", {})).toEqual({});
    expect(read(file("todo.json"))).toHaveLength(2);
    expect(page(s, { kind: "idea-park", id: "T7", how: "no", reason: "no" })).toEqual({ error: "no idea T7 on this board" });
    // the note beside it, which no study or Brainstorm names, is an idea
    expect(mod.apply(root, { kind: "idea-park", id: "T8", how: "no", reason: "no" })).toBe("");
  });
});

describe("Park and Drop on a decided or archived study (T552 items 2 and 3)", () => {
  it("one decided as a drop: dropped already, in the same words on the server and the page", () => {
    study("sky");
    prev.archiveStudy(data, "sky", true);
    prev.studyDecided(data, "sky", "drop", "not needed");
    const s = board();
    expect(s.ideas.find(i => i.id === "study:sky")).toMatchObject({ state: "done", dropped: true });
    for (const how of ["later", "no"] as const) {
      expect(mod.apply(root, { kind: "idea-park", id: "study:sky", how, reason: "again" })).toBe("study:sky is dropped already");
      expect(page(s, { kind: "idea-park", id: "study:sky", how, reason: "again" })).toEqual({ error: "study:sky is dropped already" });
    }
    expect(have("ideas.json", {})).toEqual({});
    expect(bells()).toEqual([]);
  });
  it("one decided Go ahead, or archived: done already, neither parked nor dropped; no mark, no bell", () => {
    study("sea");
    prev.studyDecided(data, "sea", "go", "ship it");
    study("dune");
    prev.archiveStudy(data, "dune", true);
    const s = board();
    for (const how of ["later", "no"] as const) {
      expect(mod.apply(root, { kind: "idea-park", id: "study:sea", how, reason: "x" })).toBe("study:sea is done already: it's decided");
      expect(mod.apply(root, { kind: "idea-park", id: "study:dune", how, reason: "x" })).toBe("study:dune is done already: it's archived");
      expect(page(s, { kind: "idea-park", id: "study:sea", how, reason: "x" })).toEqual({ error: "study:sea is done already: it's decided" });
      expect(page(s, { kind: "idea-park", id: "study:dune", how, reason: "x" })).toEqual({ error: "study:dune is done already: it's archived" });
    }
    expect(have("ideas.json", {})).toEqual({});
    expect(bells()).toEqual([]);
    // an open study beside them is parked by what it is, and can be dropped
    study("reef");
    expect(mod.apply(root, { kind: "idea-park", id: "study:reef", how: "later", reason: "x" })).toBe("study:reef is parked already");
    expect(mod.apply(root, { kind: "idea-park", id: "study:reef", how: "no", reason: "not now" })).toBe("");
  });
});

describe("the ideas fixture's v0.36.0 (T552 item 4)", () => {
  it("its tag's count is its card lines' (the release line itself left out)", () => {
    const s = JSON.parse(fs.readFileSync(path.join(__dirname, "../board/e2e/fixture/ideas.json"), "utf8"));
    const cards = (tag: string) => s.completed.lines.filter((l: { release: string | null; text: string }) => l.release === tag && finalCodes(l.text).length).length;
    for (const r of s.completed.releases) expect({ tag: r.tag, count: r.count }).toEqual({ tag: r.tag, count: cards(r.tag) });
    expect(s.completed.releases.find((r: { tag: string }) => r.tag === "v0.36.0").count).toBe(7);
  });
});

describe("a cleared look or decide named only in its title (T552 item 5)", () => {
  const AT = "2026-12-06T10:00:00.000Z";
  const parts = (decisions: object[], queue = {}) => ({
    questions: [{ id: "Q1", at: AT, text: "A rail for ideas", brainstorm: true, tasks: ["T5"] }],
    next: [{ id: "T5", at: AT, text: "Build the rail" }],
    queue, completed: { lines: [], releases: [], decisions },
  });
  const events = (f: object) => ideasOf(f, Date.parse(AT)).ideas.find((i: { id: string }) => i.id === "Q1")!.events.map((e: { text: string }) => e.text);
  it("keeps its event, for the idea's Q and for its card", () => {
    const got = events(parts([
      { id: "D-rail", title: "Q1: which side?", answer: "left", at: AT },
      { id: "L-board", title: "T5 · Build the rail", answer: "Good", at: AT },
    ]));
    expect(got).toContain("Decide: Q1: which side? — left");
    expect(got).toContain("Look: T5 · Build the rail — Good");
  });
  it("an item still on the queue is said once, not again from decided.md", () => {
    const got = events(parts([{ id: "D-rail", title: "Q1: which side?", answer: "left", at: AT }], { decide: [{ id: "D-rail", title: "Q1: which side?", asked: AT }] }));
    expect(got.filter((t: string) => t.includes("which side?"))).toEqual(["Decide asked: Q1: which side?"]);
  });
  it("one naming neither, by id or title, isn't the idea's", () => {
    expect(events(parts([{ id: "D-other", title: "Q12: something else", answer: "no", at: AT }]))).toEqual(["T5 queued"]);
  });
});
