// T864 step 6: a line of an idea's chat kept, read back and taken off again; an idea with nothing saved reads as before.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { KEPT_MOST, KEPT_NOTE_MAX, KEPT_TEXT_MAX, keepLine, keptOf, unkeepLine } from "../core/board/idea-extras.mjs";
import { ideasOf } from "../core/board/ideas.mjs";
let olderDrop: typeof import("./older-drop").olderDrop;

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const AT = "2026-12-21T10:00:00.000Z";
const turns = [{ id: "Q1", text: "the dots shout", answer: { text: "Try **grey** dots:\nsix pixels wide." } }, { id: "Q2", text: "grey, yes" }, { id: "Q3", text: "from -10 to 5", answer: { text: "- See [the page](https://x.y/z) for `core/a_b.mjs`\n- Then ship" } }];

describe("the kept lines of a mark", () => {
  it("keeps words of the message or of its answer, markdown marks aside, with a note or none", () => {
    const one = keepLine(undefined, turns, { on: "Q1", text: "Try grey dots: six pixels wide.", note: " the size " }, AT, "k-1").mark;
    expect(one).toEqual({ kept: [{ id: "k-1", at: AT, on: "Q1", by: "answer", text: "Try grey dots: six pixels wide.", note: "the size" }] });
    const two = keepLine({ parked: { at: AT, reason: "later" }, ...one }, turns, { on: "Q2", text: "grey, yes" }, AT, "k-2").mark!;
    expect(keptOf(two).map((k: Any) => [k.id, k.by, k.note])).toEqual([["k-1", "answer", "the size"], ["k-2", "you", undefined]]);
    expect(two.parked).toEqual({ at: AT, reason: "later" });
  });
  it.each([
    ["no words", { on: "Q1", text: " " }, "Pick the words"],
    ["words with a sign or a letter changed", { on: "Q3", text: "from 10 to 5" }, "aren't in Q3"],
    ["words of another turn", { on: "Q2", text: "six pixels" }, "aren't in Q2"],
    ["another chat's turn", { on: "Q9", text: "grey" }, "isn't in this idea's chat"],
    ["too long", { on: "Q1", text: "x".repeat(KEPT_TEXT_MAX + 1) }, "at most"],
    ["a note too long", { on: "Q1", text: "grey", note: "x".repeat(KEPT_NOTE_MAX + 1) }, "at most"],
  ])("refuses %s", (_n, a, why) => expect(keepLine({}, turns, a).error).toContain(why));
  it("what is kept is the message's own words: a list and a link as the page shows them, or as written", () => {
    const kept = (text: string) => (keepLine({}, turns, { on: "Q3", text }) as Any).mark?.kept[0].text;
    expect(kept("See the page for core/a_b.mjs\nThen ship")).toBe("See the page for core/a_b.mjs Then ship");
    expect(kept("for `core/a_b.mjs`")).toBe("for `core/a_b.mjs`");
    expect(kept("from  -10to 5")).toBe("from -10 to 5");
  });
  it("the cap holds for the message's words, not only for the copy sent", () => {
    const long = [{ id: "Q1", text: "a b ".repeat(300) }];
    expect(keepLine({}, long, { on: "Q1", text: "ab".repeat(300) }).error).toContain("at most");
  });
  it("refuses the same line twice, and one past the most", () => {
    const mark = keepLine({}, turns, { on: "Q1", text: "grey" }).mark;
    expect(keepLine(mark, turns, { on: "Q1", text: "grey" }).error).toBe("Kept already");
    const full = { kept: Array.from({ length: KEPT_MOST }, (_, i) => ({ id: `k${i}`, at: AT, on: "Q1", by: "you", text: `w${i}` })) };
    expect(keepLine(full, turns, { on: "Q1", text: "grey" }).error).toContain("remove one first");
  });
  it("words both said are kept as whose they were picked from", () => {
    const both = [{ id: "Q1", text: "go grey", answer: { text: "You said go grey." } }], keep = (mark: Any, by?: string) => keepLine(mark, both, { on: "Q1", text: "go grey", ...(by ? { by } : {}) }) as Any;
    const mine = keep({}, "you");
    expect(mine.mark.kept[0].by).toBe("you");
    expect(keep(mine.mark, "answer").mark.kept.map((k: Any) => k.by)).toEqual(["you", "answer"]);
    expect(keep(mine.mark, "you").error).toBe("Kept already");
    expect(keepLine({}, both, { on: "Q1", text: "You said", by: "you" }).error).toContain("aren't in Q1");
    expect(keepLine({}, both, { on: "Q1", text: "You said go", by: "answer" }).error).toBeUndefined();
  });
  it("takes one off; the last takes the field with it; one not kept is refused", () => {
    const mark = { pickedUp: AT, ...keepLine({}, turns, { on: "Q1", text: "grey" }, AT, "k-1").mark };
    expect(unkeepLine(mark, "k-1")).toEqual({ mark: { pickedUp: AT } });
    expect(unkeepLine(mark, "k-2").error).toBe("That line isn't kept");
    expect(unkeepLine(undefined, "k-1").error).toBe("That line isn't kept");
  });
});

describe("on the board", () => {
  let dir: string, root: string, data: string;
  let mod: typeof import("../core/board/actions.mjs"), qmod: typeof import("../core/board/questions.mjs"), paths: typeof import("../core/paths.mjs");
  const file = (n: string) => path.join(data, n);
  const put = (n: string, v: unknown) => fs.writeFileSync(file(n), JSON.stringify(v));
  const have = (n: string, or: Any): Any => (fs.existsSync(file(n)) ? JSON.parse(fs.readFileSync(file(n), "utf8")) : or);
  const idea = () => ideasOf({ questions: qmod.questionsFor(paths.projectPaths(root)), todo: have("todo.json", []), next: have("next.json", []), taken: [], marks: have("ideas.json", {}) } as Any).ideas.find(i => i.id === "Q1") as Any;
  const act = (a: Any) => mod.apply(root, a);
  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "t864x-"));
    fs.writeFileSync(path.join(dir, "machine.json"), JSON.stringify({ projects: [] }));
    vi.stubEnv("RINGMASTER_CONFIG", path.join(dir, "machine.json"));
    vi.stubEnv("RINGMASTER_STATE_ROOT", path.join(dir, "states"));
    mod = await import("../core/board/actions.mjs");
    ({ olderDrop } = await import("./older-drop")); qmod = await import("../core/board/questions.mjs"); paths = await import("../core/paths.mjs");
  });
  afterAll(() => { vi.unstubAllEnvs(); fs.rmSync(dir, { recursive: true, force: true }); });
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(dir, "proj-")); data = path.join(root, ".ringmaster");
    fs.mkdirSync(data); put("config.json", { name: "proj" });
    put("questions.json", [{ id: "Q1", at: "2026-12-20T10:00:00.000Z", text: "the dots shout", brainstorm: true }]);
    put("question-answers.json", { Q1: { at: "2026-12-20T10:01:00.000Z", text: "Try grey dots." } });
    mod.setAskerStarter(() => {});
  });
  afterEach(() => mod.setAskerStarter(null));

  it("saved, read back and removed; the idea then reads exactly as before", () => {
    const before = idea();
    expect(before).not.toHaveProperty("kept");
    expect(act({ kind: "idea-keep", id: "Q1", on: "Q1", text: "grey dots", note: "the look" })).toBe("");
    expect(act({ kind: "idea-keep", id: "Q1", on: "Q1", text: "dots", by: "you" })).toBe("");
    const [k, mine] = idea().kept;
    expect(mine).toMatchObject({ by: "you", text: "dots" });
    expect(act({ kind: "idea-unkeep", id: "Q1", line: mine.id })).toBe("");
    expect(k).toMatchObject({ on: "Q1", by: "answer", text: "grey dots", note: "the look" });
    expect(act({ kind: "idea-unkeep", id: "Q1", line: k.id })).toBe("");
    expect(idea()).toEqual(before);
    expect(have("ideas.json", null)).toEqual({});
  });
  it("stays with the idea parked, picked up and dropped", () => {
    act({ kind: "idea-keep", id: "Q1", on: "Q1", text: "grey dots" });
    for (const a of [{ kind: "idea-park", id: "Q1", how: "later", reason: "not yet" }, { kind: "idea-pickup", id: "Q1" }]) {
      expect(act(a)).toBe("");
      expect(idea().kept, a.kind).toHaveLength(1);
    }
    olderDrop(root, "Q1");
    expect(idea().kept).toHaveLength(1);
  });
  it("refused with the reason, nothing written: no such idea, words not said, a line not kept", () => {
    expect(act({ kind: "idea-keep", id: "Q7", on: "Q7", text: "x" })).toBe("no idea Q7 on this board");
    expect(act({ kind: "idea-keep", id: "Q1", on: "Q1", text: "blue dots" })).toBe("Those words aren't in Q1");
    expect(act({ kind: "idea-unkeep", id: "Q1", line: "k-0" })).toBe("That line isn't kept");
    expect(have("ideas.json", null)).toBeNull();
  });
});
