// T549: the idea code's review minors that have no test file of their own: the shape captures leave no copy of the
// designer's prototype behind, and the sample boards' ideas agree with what core/board/ideas.mjs reads from them.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { describe, expect, it } from "vitest";
import { forgetPrototype, prototypeFile } from "../board/e2e/shape-capture.mjs";
import { ideasOf } from "../core/board/ideas.mjs";

describe("the prototype on the PC (shape-capture.mjs)", () => {
  it("one unpacked from SHAPE_PROTOTYPE_B64 is removed with its temp folder", () => {
    const env = { SHAPE_PROTOTYPE_B64: zlib.gzipSync("<html>the prototype</html>").toString("base64") };
    const file = prototypeFile(env)!;
    expect(fs.readFileSync(file, "utf8")).toBe("<html>the prototype</html>");
    forgetPrototype(file, env);
    expect(fs.existsSync(path.dirname(file))).toBe(false);
  });
  it("one given by its path is the designer's own file: left where it is", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "t549-"));
    const own = path.join(dir, "prototype.html");
    fs.writeFileSync(own, "<html></html>");
    const env = { SHAPE_PROTOTYPE: own };
    expect(prototypeFile(env)).toBe(own);
    forgetPrototype(own, env);
    expect(fs.existsSync(own)).toBe(true);
    forgetPrototype(null, env);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

// The sample boards' ideas (board/e2e/fixture/ideas.mjs writes them by hand, in the prototype's words) against what
// ideasOf reads from the same board's raw parts: its questions, cards, queue, done lines, and the marks under ideaParts.
// Held to it: which ideas there are, each one's title, state, dropped, reason, cards and release, and the whole of
// cardIdea and itemIdea. Left out, as the prototype's own invented words that no raw part says: badge and you, at, doc,
// messages, track, events, and the board's inReview and doneGroups.
describe("the sample boards' ideas agree with ideasOf on their raw parts", () => {
  // the prototype's four chats open on the designer's own words, and its list names the idea in a summary of them: the
  // board's title is the first line of the question, so these four differ by design
  const SUMMARY_TITLES = new Set(["Q712", "Q715", "Q705", "Q718"]);
  type Sample = { at: string; ideas: Idea[]; cardIdea: Record<string, string>; itemIdea: Record<string, string>; ideaParts: { marks: Record<string, unknown> } };
  type Idea = { id: string; title: string; state: string; dropped?: boolean; reason?: string; cards: string[]; release?: string };
  const held = (i: Idea, title = true) => ({ id: i.id, ...(title ? { title: i.title } : {}), state: i.state, dropped: !!i.dropped, reason: i.reason ?? "", cards: i.cards, release: i.release ?? "" });
  for (const [name, count] of [["ideas", 9], ["ideas-empty", 0], ["ideas-many", 270]] as const) it(`${name}.json`, () => {
    const s = JSON.parse(fs.readFileSync(path.join(__dirname, `../board/e2e/fixture/${name}.json`), "utf8")) as Sample;
    const read = ideasOf({ ...s, marks: s.ideaParts.marks }, Date.parse(s.at));
    expect(s.ideas).toHaveLength(count);
    const byId = (l: Idea[]) => Object.fromEntries(l.map(i => [i.id, held(i, !(name === "ideas" && SUMMARY_TITLES.has(i.id)))]));
    expect(byId(read.ideas as Idea[])).toEqual(byId(s.ideas));
    expect(read.cardIdea).toEqual(s.cardIdea);
    expect(read.itemIdea).toEqual(s.itemIdea);
  });
});
