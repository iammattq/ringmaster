// T214: a dismissed question stays dismissed. another project's Q105 kept coming back: its board-ids.json (tracked in git)
// was put back to an older commit while questions.json (untracked) kept yesterday's questions, so the Q counter handed
// out Q105 a second time. The server's Dismiss found the first Q105 (an old follow-up on Q103), marked that one, and
// refused every Dismiss after ("Q105 was dismissed"); the board's poll brought the new Q105 back each time.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { apply } from "../core/board/actions.mjs";
import { numberAll } from "../core/board/ids.mjs";
import { answerWaits } from "../core/board/unread.mjs";
import { addFollowUp, addQuestion, questionArchive, questionDismiss, questionsFor } from "../core/board/questions.mjs";

let dir: string;
let p: Record<string, string>;
const read = (f: string) => JSON.parse(fs.readFileSync(f, "utf8"));
const write = (f: string, v: unknown) => fs.writeFileSync(f, JSON.stringify(v));

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "t214-"));
  p = Object.fromEntries(["todo", "next", "ids", "board", "questions", "questionAnswers"].map(k => [k, path.join(dir, k + ".json")]));
  p.data = dir;
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("question ids never repeat (T214)", () => {
  it("a counter put back behind the questions on disk still gives a new question a new id", () => {
    write(p.questions, [{ id: "Q104", at: "t", text: "old" }, { id: "Q105", at: "t", text: "Yes", followUp: "Q104" }]);
    write(p.ids, { last: { T: 1, Q: 98, F: 0 }, queued: {}, done: {} }); // board-ids.json restored from git
    const q = addQuestion(p, numberAll(p).ids, "bring the sounds back");
    expect(q.id).toBe("Q106");
    expect(read(p.ids).last.Q).toBe(106);
  });
  it("a Queued line numbered after the rollback skips the questions' numbers too", () => {
    write(p.questions, [{ id: "Q105", at: "t", text: "old" }]);
    write(p.ids, { last: { T: 1, Q: 98, F: 0 }, queued: {}, done: {} });
    write(p.next, [{ id: "T1", text: "a queued line" }]);
    expect(numberAll(p).ids.queued["a queued line"]).toBe("Q106");
  });
});

describe("Dismiss on a question whose id another already has (another project's Q105)", () => {
  const dup = () => {
    write(p.questions, [
      { id: "Q103", at: "t1", text: "T24?" },
      { id: "Q105", at: "t2", text: "Yes", followUp: "Q103" },
      { id: "Q105", at: "t3", text: "Can you bring the sounds back please" },
    ]);
    write(p.questionAnswers, { Q103: { at: "t", text: "a" }, Q105: { at: "t", text: "Yes, I can" } });
  };
  /** The answers in For you (T1048: a dismissed one's thread stays on the board). */
  const shown = () => questionsFor(p).filter((q: any) => answerWaits(q, q.answer)).map((q: any) => q.id);

  it("Dismiss takes the question the board shows off For you, and it stays off on the next read", () => {
    dup();
    expect(shown()).toEqual(["Q103", "Q105"]);
    expect(questionDismiss(p, "Q105")).toBe("");
    expect(shown()).toEqual(["Q103"]);
    expect(read(p.questions)[1]).not.toHaveProperty("read"); // Q103's follow-up untouched
  });
  it("after the old follow-up was dismissed by mistake (the state another project was in), Dismiss still works", () => {
    dup();
    const qs = read(p.questions);
    qs[1].dismissed = "t4";
    write(p.questions, qs);
    expect(questionDismiss(p, "Q105")).toBe("");
    expect(shown()).toEqual(["Q103"]);
  });
  it("Archive and Respond act on the shown question too, not the other thread", () => {
    dup();
    expect(questionArchive(p, "Q105")).toBe("");
    expect(read(p.questions)[2].archived).toBeTruthy();
    expect(read(p.questions)[1]).not.toHaveProperty("archived");
    dup();
    write(p.ids, { last: { T: 1, Q: 105, F: 0 }, queued: {}, done: {} });
    const r = addFollowUp(p, numberAll(p).ids, "Q105", "and the link?") as any;
    expect(r.root.id).toBe("Q105");
    expect(r.q).toMatchObject({ id: "Q106", followUp: "Q105" });
  });
  it("Make an idea's idea carries the shown question's images, not the other's (question-idea)", () => {
    const root = fs.mkdtempSync(path.join(dir, "proj-"));
    const data = path.join(root, ".ringmaster");
    fs.mkdirSync(path.join(data, "attachments"), { recursive: true });
    write(path.join(root, ".ringmaster", "config.json"), { name: "proj" });
    fs.writeFileSync(path.join(data, "attachments", "a1.png"), "x");
    p = Object.fromEntries(["todo", "next", "ids", "board", "questions", "questionAnswers"].map(k => [k, path.join(data, { questionAnswers: "question-answers", board: "team-status", ids: "board-ids" }[k] ?? k) + ".json"]));
    dup();
    const qs = read(p.questions);
    qs[2].images = ["attachments/a1.png"];
    write(p.questions, qs);
    expect(apply(root, { kind: "question-idea", id: "Q105", text: "Bring the sounds back" })).toBe("");
    expect(read(p.todo).at(-1)).toMatchObject({ question: "Q105", images: ["attachments/a1.png"] });
    expect(read(p.questions)[2].archived).toBeTruthy();
  });
});

describe("Dismiss on a question that never got an answer (T455)", () => {
  const shown = () => questionsFor(p).map((q: any) => q.id);
  it("one asked long ago with no answer can be dismissed, and a late answer doesn't bring it back", () => {
    write(p.questions, [{ id: "Q614", at: "2026-12-02T10:00:00.000Z", text: "testing 123" }]);
    write(p.questionAnswers, {});
    expect(questionDismiss(p, "Q614", "2026-12-05T10:00:00.000Z")).toBe("");
    expect(shown()).toEqual([]);
    write(p.questionAnswers, { Q614: { at: "2026-12-05T11:00:00.000Z", text: "late" } });
    expect(shown()).toEqual([]);
  });
  it("one a job may still be answering can't be dismissed", () => {
    write(p.questions, [{ id: "Q615", at: "2026-12-05T10:00:00.000Z", text: "now" }]);
    write(p.questionAnswers, {});
    expect(questionDismiss(p, "Q615", "2026-12-05T10:05:00.000Z")).toBe("Q615 has no answer yet");
    expect(shown()).toEqual(["Q615"]);
  });
  it("archive and read still refuse an unanswered question", () => {
    write(p.questions, [{ id: "Q616", at: "2026-12-01T10:00:00.000Z", text: "old" }]);
    write(p.questionAnswers, {});
    expect(questionArchive(p, "Q616")).toBe("Q616 has no answer yet");
  });
});
