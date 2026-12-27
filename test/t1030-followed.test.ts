// T1030: a card, a study or a decide names the decide it followed, and goes on that decide's idea. One on no idea starts an
// idea, once, only when the designer answered it in their own words and something follows from it (core/board/followed.mjs).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

let dir: string, root: string, data: string, previews: string, asked: number;
let mod: typeof import("../core/board/actions.mjs");
let st: typeof import("../core/board/state.mjs");
let said: typeof import("../core/board/said-elsewhere.mjs");
let paths: typeof import("../core/paths.mjs");
const REPO = path.resolve(import.meta.dirname, "..");
type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === "string" ? v : JSON.stringify(v)); };
const have = (name: string, or: Any = []) => { try { return JSON.parse(fs.readFileSync(path.join(data, name), "utf8")); } catch { return or; } };
const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
const state = () => st.readState(root, { readOnly: true }) as Any;
const idea = (id: string) => state().ideas.find((i: Any) => i.id === id);
const roots = () => have("questions.json").filter((q: Any) => q.fromDecide);
const DECIDE = { id: "D-rowheight", title: "How tall should a row be?", q: "Rows are 40 now.", rec: "A: 40", options: ["A: 40", "B: 56"], asked: ago(30) };

/** An idea Q1 with its card T5, and one open decide on no idea. */
const start = (more: Record<string, unknown> = {}) => {
  put(path.join(data, "questions.json"), [{ id: "Q1", at: ago(90), text: "A rail for ideas", brainstorm: true }]);
  put(path.join(data, "question-answers.json"), { Q1: { at: ago(89), text: "Here is how." } });
  put(path.join(data, "board-ids.json"), { last: { Q: 1, T: 5 } });
  put(path.join(data, "next.json"), [{ id: "T5", at: ago(70), text: "Build the rail", question: "Q1", category: "feature" }]);
  put(path.join(data, "categories.json"), [{ name: "feature", meaning: "new" }]);
  put(path.join(data, "decisions.json"), { look: [], run: [], decide: [{ ...DECIDE, ...more }] });
};
/** The designer's answer on the board's page: an option's press carries it as `option`. */
const answer = (text: string, option?: string, by: Any = { designer: true }, id = "D-rowheight") => mod.apply(root, { kind: "answer", id, text, ...(option ? { option } : {}) } as never, by);
const run = (script: string, ...args: string[]) => {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("HEAVY_")) env[k] = v;
  const r = spawnSync(process.execPath, [path.join(REPO, "core", script), ...args], { encoding: "utf8", cwd: root, env: { ...env, RINGMASTER_PROJECT: root, RINGMASTER_STATE: path.join(dir, "states/proj") } });
  return { code: r.status, out: r.stdout, err: r.stderr };
};
const add = (text: string, ...more: string[]) => run("next.mjs", "add", text, "--category", "feature", ...more);
const ask = (more: Any = {}) => run("ask.mjs", JSON.stringify({ id: "D-rowgap", title: "How wide is the gap between rows?", q: "Rows touch now.", rec: "A: 4", options: ["A: 4", "B: 8"], newBecause: "nothing says it", ...more }));
const publish = (name: string, ...more: string[]) => { put(path.join(root, "page/index.html"), `<title>${name}</title>`); return run("previews.mjs", "publish", name, path.join(root, "page"), "--study", ...more); };

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "t1030-followed-"));
  previews = path.join(dir, "previews");
  put(path.join(dir, "machine.json"), { projects: [], previewsDir: previews });
  vi.stubEnv("RINGMASTER_CONFIG", path.join(dir, "machine.json"));
  vi.stubEnv("RINGMASTER_STATE_ROOT", path.join(dir, "states"));
  mod = await import("../core/board/actions.mjs");
  st = await import("../core/board/state.mjs");
  said = await import("../core/board/said-elsewhere.mjs");
  paths = await import("../core/paths.mjs");
});
afterAll(() => { vi.unstubAllEnvs(); fs.rmSync(dir, { recursive: true, force: true }); });
beforeEach(() => {
  root = fs.mkdtempSync(path.join(dir, "proj-"));
  data = path.join(root, ".ringmaster");
  put(path.join(data, "config.json"), { name: "proj", dataDir: ".ringmaster" });
  spawnSync("git", ["-C", root, "init", "-q", "-b", "main"]);
  fs.rmSync(path.join(dir, "states"), { recursive: true, force: true });
  fs.rmSync(previews, { recursive: true, force: true });
  asked = 0;
  mod.setAskerStarter(() => { asked++; });
  vi.stubEnv("RINGMASTER_ASKER", "");
  start();
});
afterEach(() => mod.setAskerStarter(null));

describe("a card that follows a decide", () => {
  it("their own words start one idea, once, whose chat begins with what was asked and has their answer from where it is stored", () => {
    answer("Make them 48, and let me change it");
    expect(roots()).toEqual([]); // an answer alone starts nothing
    const r = add("Rows are 48 tall", "--decide", "D-rowheight");
    expect([r.code, r.err]).toEqual([0, ""]);
    const [q] = roots();
    expect(q).toMatchObject({ text: DECIDE.title, brainstorm: true, fromDecide: "D-rowheight" });
    expect(r.out).toContain(`(followed D-rowheight) (for the idea ${q.id}, started from their answer)`);
    expect(have("next.json").at(-1)).toMatchObject({ question: q.id, followed: "D-rowheight" });
    expect(add("A setting for the row height", "--decide", "d-rowheight").out).toContain(`(for the idea ${q.id})`);
    expect(roots()).toHaveLength(1);
    expect(idea(q.id)).toMatchObject({ title: DECIDE.title });
    expect(state().questions.find((x: Any) => x.id === q.id).answer).toMatchObject({ by: "board" });
    expect(asked).toBe(0);
    const rows = said.saidElsewhere(paths.projectPaths(root), q.id) as Any;
    expect((rows.rows ?? rows).filter((x: Any) => x.place === "decide")).toMatchObject([{ id: "D-rowheight", text: "Make them 48, and let me change it" }]);
    expect(JSON.stringify([have("questions.json"), have("question-answers.json", {}), have("idea-decides.json", {})])).not.toContain("Make them 48");
  });
  it.each([
    ["a pressed option", "B: 56", "B: 56"],
    ["a bare yes", "Yes", undefined],
    ["the recommendation typed whole", "A: 40", undefined],
  ])("%s starts none; the card still says what it followed", (_n, text, option) => {
    answer(text, option);
    const r = add("Rows are taller", "--decide", "D-rowheight");
    expect([r.code, r.err]).toEqual([0, ""]);
    expect(roots()).toEqual([]);
    expect(have("next.json").at(-1)).toMatchObject({ followed: "D-rowheight" });
    expect(have("next.json").at(-1).question).toBeUndefined();
  });
  it("its chat's number is taken under the queue's lock, as every new question's is: held by another, none is started", async () => {
    const { followed, ideaOf } = await import("../core/board/followed.mjs"), p = paths.projectPaths(root);
    answer("Make them 48, and let me change it");
    fs.mkdirSync(path.join(data, ".queue-lock"), { recursive: true });
    const held = spawn("flock", ["-F", path.join(data, ".queue-lock"), "sh", "-c", "echo held; exec sleep 30"], { stdio: ["ignore", "pipe", "ignore"] });
    try {
      await new Promise(done => held.stdout!.once("data", done));
      expect(() => ideaOf(p as never, followed(p as never, "D-rowheight"))).toThrow();
      expect(roots()).toEqual([]);
    } finally { held.kill(); await new Promise(done => held.once("exit", done)); }
    expect(ideaOf(p as never, followed(p as never, "D-rowheight"))).toMatch(/^Q\d+$/);
    expect(roots()).toHaveLength(1);
  });
  it("an answer that isn't the designer's own press starts none", () => {
    answer("Make them 48, and let me change it", undefined, {});
    add("Rows are 48 tall", "--decide", "D-rowheight");
    expect(roots()).toEqual([]);
  });
  it("a decide that names an idea, or a card of one, uses that idea", () => {
    for (const title of ["Row height on Q1?", "Row height in the rail (T5)?"]) {
      start({ title });
      answer("Make them 48, and let me change it");
      expect(add("Rows are 48 tall", "--decide", "D-rowheight").out).toContain("(for the idea Q1)");
      expect(have("next.json").at(-1)).toMatchObject({ question: "Q1", followed: "D-rowheight" });
    }
    expect(roots()).toEqual([]);
  });
  it("with --idea it goes there, and the decide with it", () => {
    answer("Make them 48, and let me change it");
    expect(add("Rows are 48 tall", "--decide", "D-rowheight", "--idea", "Q1").code).toBe(0);
    expect(have("idea-decides.json", {})).toEqual({ "D-rowheight": "Q1" });
    expect(add("A setting", "--decide", "D-rowheight").out).toContain("(for the idea Q1)");
  });
  it("is refused, with nothing queued or started, when the decide is unknown, unanswered or no decide", () => {
    for (const [id, why] of [["D-none", "isn't a decide on the board"], ["D-rowheight", "isn't answered"], ["L-T5", "isn't a decide's ID"]]) {
      const r = add("Rows are 48 tall", "--decide", id);
      expect(r.code).toBe(2);
      expect(r.err).toContain(why);
    }
    answer("Make them 48, and let me change it");
    expect(add("Rows are 48 tall", "--decide", "D-rowheight", "--idea", "Q77").code).not.toBe(0);
    expect([have("next.json").length, roots(), have("idea-decides.json", {})]).toEqual([1, [], {}]);
  });
  it("started, the card keeps what it followed", () => {
    answer("B: 56", "B: 56");
    add("Rows are taller", "--decide", "D-rowheight");
    const id = state().next.at(-1).id;
    put(path.join(data, `tasks/${id}-rows.md`), `# ${id}: rows\n\nTouches: core/rows.mjs\n`);
    expect(run("next.mjs", "take", id)).toMatchObject({ code: 0 });
    expect(have("taken.json").at(-1)).toMatchObject({ id, followed: "D-rowheight" });
  });
});

describe("a decide that follows a decide", () => {
  it("goes on its idea, started from their own words, and stays there once cleared", () => {
    answer("Make them 48, and let me change it");
    const r = ask({ followed: "D-rowheight" });
    expect([r.code, r.err]).toEqual([0, expect.not.stringContaining("not on the idea")]);
    const [q] = roots();
    expect(r.out).toContain(`D-rowgap is on the idea ${q.id}, started from their answer to D-rowheight`);
    expect(state().itemIdea["D-rowgap"]).toBe(q.id);
    expect(idea(q.id).events.map((e: Any) => e.text)).toContain("Decide asked: How wide is the gap between rows?");
    answer("Eight, but only on a phone", undefined, { designer: true }, "D-rowgap");
    for (const id of ["D-rowheight", "D-rowgap"]) expect(run("answer.mjs", id).code).toBe(0);
    expect(have("decisions.json").decide).toEqual([]);
    const rows = said.saidElsewhere(paths.projectPaths(root), q.id) as Any;
    expect((rows.rows ?? rows).filter((x: Any) => x.place === "decide").map((x: Any) => x.id)).toEqual(["D-rowheight", "D-rowgap"]);
  });
  it("is refused before it is posted when it follows nothing answered", () => {
    const r = ask({ followed: "D-rowheight" });
    expect([r.code === 0, r.err.includes("isn't answered")]).toEqual([false, true]);
    expect(have("decisions.json").decide).toHaveLength(1);
  });
});

it("a decide already on an idea stays there when one that follows it names another idea", () => {
  start({ title: "Row height in the rail (T5)?" });
  put(path.join(data, "questions.json"), [...have("questions.json"), { id: "Q2", at: ago(80), text: "A list of birds", brainstorm: true }]);
  put(path.join(data, "question-answers.json"), { ...have("question-answers.json", {}), Q2: { at: ago(79), text: "Here is how." } });
  put(path.join(data, "board-ids.json"), { last: { Q: 2, T: 6 } });
  put(path.join(data, "next.json"), [...have("next.json"), { id: "T6", at: ago(70), text: "Build the list", question: "Q2", category: "feature" }]);
  answer("Make them 48, and let me change it");
  expect(state().itemIdea["D-rowheight"]).toBe("Q1");
  const r = ask({ title: "How wide is the gap in the list (T6)?", followed: "D-rowheight" });
  expect([r.code, r.err]).toEqual([0, expect.not.stringContaining("not on the idea")]);
  expect(state().itemIdea).toMatchObject({ "D-rowheight": "Q1", "D-rowgap": "Q2" });
  expect(roots()).toEqual([]);
});

describe("a study that follows a decide", () => {
  it.each([["names a card of an idea", "Row height in the rail (T5)?"], ["names the idea", "Row height on Q1?"]])("whose decide %s is on that idea", (_n, title) => {
    start({ title });
    answer("Show me three heights side by side");
    const r = publish("row-heights", "--decide", "D-rowheight");
    expect([r.code, r.err]).toEqual([0, expect.not.stringContaining("not put on the idea")]);
    expect(state().studyIdeas["row-heights"]).toBe("Q1");
    expect(idea("Q1").studies.map((x: Any) => x.name)).toContain("row-heights");
    expect(have("idea-decides.json", {})).toEqual({ "D-rowheight": "Q1" });
    expect(run("answer.mjs", "D-rowheight").code).toBe(0); // cleared, it stays
    expect(state().studyIdeas["row-heights"]).toBe("Q1");
    expect(roots()).toEqual([]);
  });
  it("is on the idea their own words started; published again without --decide it stays", () => {
    answer("Show me three heights side by side");
    const r = publish("row-heights", "--decide", "D-rowheight");
    expect(r.code).toBe(0);
    const [q] = roots();
    expect(r.err).toContain(`Started the idea ${q.id}`);
    expect(state().studyIdeas["row-heights"]).toBe(q.id);
    expect(publish("row-heights").code).toBe(0);
    expect(state().studyIdeas["row-heights"]).toBe(q.id);
    expect(roots()).toHaveLength(1);
  });
  it("is refused, with no page up, when the decide isn't answered", () => {
    expect(publish("row-heights", "--decide", "D-rowheight").err).toContain("isn't answered");
    expect(fs.existsSync(path.join(previews, "row-heights"))).toBe(false);
  });
});

it("nothing more goes on an idea the designer dropped, and no second one starts", async () => {
  answer("Make them 48, and let me change it");
  add("Rows are 48 tall", "--decide", "D-rowheight");
  const [q] = roots();
  put(path.join(data, "next.json"), have("next.json").filter((c: Any) => !c.followed)); // a queued card on it refuses the Drop
  const press = (confirm?: string) => mod.apply(root, { kind: "idea-drop", id: q.id, ...(confirm ? { confirm } : {}) } as never, { designer: true } as never) as Any;
  try { press(); } catch { /* the first press of any kind numbers a new card */ }
  const { askDrop } = await import("../core/board/idea-drop.mjs") as Any;
  const r = press(askDrop(paths.projectPaths(root), state().ideas, { id: q.id, study: "" }).list.key);
  expect(r?.error).toBeUndefined();
  expect(add("Another", "--decide", "D-rowheight").err).toContain("dropped the idea");
  expect(roots()).toEqual([]);
});
