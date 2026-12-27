// T406 step 3: Ask. A thread's third turn makes it a brainstorm (core/board/questions.mjs addFollowUp, mirrored in the
// board's simulator board/src/apply.mjs); an opened answer (`opened`, the question-read action) is no longer new (unread.mjs);
// a follow-up clears it. (T541: Ask's folded line and the open count line went with the Ideas column.)
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { addFollowUp, addQuestion, BRAINSTORM_TURN, questionRead } from "../core/board/questions.mjs";
import { answerNew, answerWaits } from "../core/board/unread.mjs";
import { apply, BRAINSTORM_TURN as PAGE_TURN } from "../board/src/apply.mjs";


/** A project's question files in a temp folder. */
function files() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "t406c-"));
  const p = { questions: path.join(dir, "questions.json"), questionAnswers: path.join(dir, "question-answers.json"), ids: path.join(dir, "ids.json") };
  const ids = { last: {} as Record<string, number> };
  const read = () => JSON.parse(fs.readFileSync(p.questions, "utf8")) as Record<string, unknown>[];
  const root = (id = "Q1") => read().find(q => q.id === id && !q.followUp)!;
  const answer = (id: string, text = "An answer.") => {
    let a: Record<string, unknown> = {};
    try { a = JSON.parse(fs.readFileSync(p.questionAnswers, "utf8")); } catch {}
    fs.writeFileSync(p.questionAnswers, JSON.stringify({ ...a, [id]: { at: "2026-12-01T10:00:00Z", text } }));
  };
  const last = () => JSON.parse(fs.readFileSync(p.questionAnswers, "utf8"))[String(read().at(-1)!.id)];
  /** Whether the thread's last answer is still new to the designer, and whether it is in For you. */
  const isNew = () => answerNew(root() as never, last()), waits = () => answerWaits(root() as never, last());
  return { p, ids, read, root, answer, isNew, waits };
}

describe("a thread's third turn makes it a brainstorm (the server, addFollowUp)", () => {
  it("the turn is the designer's third message: the question, then two responses", () => {
    expect(BRAINSTORM_TURN).toBe(3);
    expect(PAGE_TURN).toBe(BRAINSTORM_TURN);
    const { p, ids, root, answer } = files();
    addQuestion(p, ids, "which rim?");
    answer("Q1");
    // turn 2: still a question, in Ask
    const two = addFollowUp(p, ids, "Q1", "and on the phone?");
    expect(two.error).toBeUndefined();
    expect(root().brainstorm).toBeUndefined();
    expect(two.root.brainstorm).toBeUndefined();
    answer("Q2");
    // turn 3: a brainstorm, on the thread's first question (the field Brainstorms lists by; no new field)
    const three = addFollowUp(p, ids, "Q1", "what about thinner?");
    expect(three.root.brainstorm).toBe(true);
    expect(root().brainstorm).toBe(true);
    expect(Object.keys(root()).sort()).toEqual(["at", "brainstorm", "id", "text"]);
  });

  it("a brainstorm from the start stays one; a response's pick still lands (step 2 unchanged)", () => {
    const { p, ids, root, answer } = files();
    addQuestion(p, ids, "which rim?", undefined, [], "", { brainstorm: true });
    answer("Q1", "Two.\n\nOptions:\na. Frosted\nb. Clear");
    const r = addFollowUp(p, ids, "Q1", "b");
    expect(r.root.brainstorm).toBe(true);
    expect(root().conclusion).toMatchObject({ text: "Clear", from: "Q2" });
  });

  it("the third turn's own pick counts: the thread is a brainstorm as that response lands", () => {
    const { p, ids, root, answer } = files();
    addQuestion(p, ids, "which rim?");
    answer("Q1");
    addFollowUp(p, ids, "Q1", "say more");
    answer("Q2", "Two.\n\nOptions:\na. Frosted\nb. Clear");
    addFollowUp(p, ids, "Q1", "a");
    expect(root()).toMatchObject({ brainstorm: true, conclusion: { text: "Frosted", from: "Q3" } });
  });
});

describe("read: an Ask answer opened (the server, questionRead)", () => {
  it("sets `opened`: the answer is no longer new, and still waits (T1048); a follow-up clears it", () => {
    const { p, ids, root, answer, isNew, waits } = files();
    addQuestion(p, ids, "which rim?");
    expect(questionRead(p, "Q1", "2026-12-01T11:00:00Z")).toBe("Q1's thread is waiting on its answer");
    answer("Q1");
    expect([isNew(), waits()]).toEqual([true, true]);
    expect(questionRead(p, "Q1", "2026-12-01T11:00:00Z")).toBe("");
    expect(root().opened).toBe("2026-12-01T11:00:00Z");
    expect([isNew(), waits()]).toEqual([false, true]);
    // a second read keeps the first time
    questionRead(p, "Q1", "2026-12-01T12:00:00Z");
    expect(root().opened).toBe("2026-12-01T11:00:00Z");
    // a response: unread again, and its answer lands in Your work
    addFollowUp(p, ids, "Q1", "and on the phone?");
    expect(root().opened).toBeUndefined();
    expect(questionRead(p, "Q1")).toBe("Q1's thread is waiting on its answer");
    answer("Q2");
    expect([isNew(), waits()]).toEqual([true, true]);
  });

  it("a follow-up's id reads its thread: the mark lands on the first question (review 1)", () => {
    const { p, ids, root, read, answer, isNew, waits } = files();
    addQuestion(p, ids, "which rim?");
    answer("Q1");
    addFollowUp(p, ids, "Q1", "and on the phone?");
    answer("Q2");
    expect(questionRead(p, "Q2", "2026-12-01T11:00:00Z")).toBe("");
    expect(root().opened).toBe("2026-12-01T11:00:00Z");
    expect(read().find(q => q.id === "Q2")!.opened).toBeUndefined();
    expect([isNew(), waits()]).toEqual([false, true]);
  });

  it("reads a brainstorm too (T633: its idea's chat opened); its next response makes the answer to it unread", () => {
    const { p, ids, root, answer } = files();
    addQuestion(p, ids, "which rim?", undefined, [], "", { brainstorm: true });
    answer("Q1");
    expect(questionRead(p, "Q1", "2026-12-01T11:00:00Z")).toBe("");
    expect(root().opened).toBe("2026-12-01T11:00:00Z");
    addFollowUp(p, ids, "Q1", "and on the phone?");
    expect(root().opened).toBeUndefined();
    expect(questionRead(p, "Q1")).toBe("Q1's thread is waiting on its answer");
    answer("Q2");
    expect(root().opened).toBeUndefined();
    expect(questionRead(p, "Q2", "2026-12-01T12:00:00Z")).toBe("");
    expect(root().opened).toBe("2026-12-01T12:00:00Z");
  });
});

describe("the board's simulator mirrors it (apply.mjs)", () => {
  const base = () => ({ answers: {}, ids: { last: { Q: 1 } }, questions: [{ id: "Q1", at: "t", text: "which rim?", answer: { at: "t", text: "An answer." } }] });
  const now = "2026-12-01T11:00:00Z";
  const ok = (r: { state?: any; error?: string }) => { expect(r.error).toBeUndefined(); return r.state; };

  it("question-read sets opened; a follow-up clears it; the third turn is a brainstorm, which reads too", () => {
    let s = ok(apply(base(), { kind: "question-read", id: "Q1" }, now));
    expect(s.questions[0].opened).toBe(now);
    s = ok(apply(s, { kind: "question", text: "say more", followUp: "Q1" }, now));
    expect(s.questions[0].opened).toBeUndefined();
    expect(s.questions[0].brainstorm).toBeUndefined();
    expect(apply(s, { kind: "question-read", id: "Q1" }, now)).toEqual({ error: "Q1's thread is waiting on its answer" });
    s.questions[0].thread[0].answer = { at: "t", text: "More." };
    s = ok(apply(s, { kind: "question", text: "and thinner?", followUp: "Q1" }, now));
    expect(s.questions[0].brainstorm).toBe(true);
    s.questions[0].thread[1].answer = { at: "t", text: "Thinner." };
    // a brainstorm reads too (T633: its idea's chat opened)
    s = ok(apply(s, { kind: "question-read", id: "Q1" }, now));
    expect(s.questions[0].opened).toBe(now);
  });

  it("a follow-up's id reads its thread (review 1)", () => {
    let s = ok(apply(base(), { kind: "question", text: "say more", followUp: "Q1" }, now));
    const f = s.questions[0].thread[0];
    f.answer = { at: "t", text: "More." };
    s = ok(apply(s, { kind: "question-read", id: f.id }, now));
    expect(s.questions[0].opened).toBe(now);
    expect(s.questions[0].thread[0].read).toBeUndefined();
  });
});
