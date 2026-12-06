// T406 step 3: Ask. A thread's third turn makes it a brainstorm (core/board/questions.mjs addFollowUp, mirrored in the
// board's simulator board/src/apply.mjs); a read answer (`read`, the question-read action) leaves Your work (answerOpen)
// and folds to one line (faces.tsx askFolded, AskLine); a follow-up clears it. The open count line (Board.tsx OpenCount).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createElement } from "../board/node_modules/react";
import { renderToStaticMarkup } from "../board/node_modules/react-dom/server";
import { describe, expect, it } from "vitest";
import { addFollowUp, addQuestion, answerOpen, BRAINSTORM_TURN, questionRead } from "../core/board/questions.mjs";
import { apply, BRAINSTORM_TURN as PAGE_TURN } from "../board/src/apply.mjs";
import { AskLine, askFolded } from "../board/src/ly1/faces";
import { OpenCount } from "../board/src/ly1/Board";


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
  return { p, ids, read, root, answer };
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
  it("sets `read`, so the answer leaves Your work (answerOpen); a follow-up clears it", () => {
    const { p, ids, root, answer } = files();
    addQuestion(p, ids, "which rim?");
    expect(questionRead(p, "Q1", "2026-12-01T11:00:00Z")).toBe("Q1's thread is waiting on its answer");
    answer("Q1");
    expect(answerOpen(root())).toBe(true);
    expect(questionRead(p, "Q1", "2026-12-01T11:00:00Z")).toBe("");
    expect(root().read).toBe("2026-12-01T11:00:00Z");
    expect(answerOpen(root())).toBe(false);
    // a second read keeps the first time
    questionRead(p, "Q1", "2026-12-01T12:00:00Z");
    expect(root().read).toBe("2026-12-01T11:00:00Z");
    // a response: unread again, and its answer lands in Your work
    addFollowUp(p, ids, "Q1", "and on the phone?");
    expect(root().read).toBeUndefined();
    expect(questionRead(p, "Q1")).toBe("Q1's thread is waiting on its answer");
    answer("Q2");
    expect(answerOpen(root())).toBe(true);
  });

  it("a follow-up's id reads its thread: `read` lands on the first question (review 1)", () => {
    const { p, ids, root, read, answer } = files();
    addQuestion(p, ids, "which rim?");
    answer("Q1");
    addFollowUp(p, ids, "Q1", "and on the phone?");
    answer("Q2");
    expect(questionRead(p, "Q2", "2026-12-01T11:00:00Z")).toBe("");
    expect(root().read).toBe("2026-12-01T11:00:00Z");
    expect(read().find(q => q.id === "Q2")!.read).toBeUndefined();
    expect(answerOpen(root())).toBe(false);
  });

  it("refuses a brainstorm (its answers never sit in Your work)", () => {
    const { p, ids, answer } = files();
    addQuestion(p, ids, "which rim?", undefined, [], "", { brainstorm: true });
    answer("Q1");
    expect(questionRead(p, "Q1")).toBe("Q1 is a brainstorm");
  });
});

describe("the board's simulator mirrors it (apply.mjs)", () => {
  const base = () => ({ answers: {}, ids: { last: { Q: 1 } }, questions: [{ id: "Q1", at: "t", text: "which rim?", answer: { at: "t", text: "An answer." } }] });
  const now = "2026-12-01T11:00:00Z";
  const ok = (r: { state?: any; error?: string }) => { expect(r.error).toBeUndefined(); return r.state; };

  it("question-read sets read; a follow-up clears it; the third turn is a brainstorm", () => {
    let s = ok(apply(base(), { kind: "question-read", id: "Q1" }, now));
    expect(s.questions[0].read).toBe(now);
    s = ok(apply(s, { kind: "question", text: "say more", followUp: "Q1" }, now));
    expect(s.questions[0].read).toBeUndefined();
    expect(s.questions[0].brainstorm).toBeUndefined();
    expect(apply(s, { kind: "question-read", id: "Q1" }, now)).toEqual({ error: "Q1's thread is waiting on its answer" });
    s.questions[0].thread[0].answer = { at: "t", text: "More." };
    s = ok(apply(s, { kind: "question", text: "and thinner?", followUp: "Q1" }, now));
    expect(s.questions[0].brainstorm).toBe(true);
    s.questions[0].thread[1].answer = { at: "t", text: "Thinner." };
    expect(apply(s, { kind: "question-read", id: "Q1" }, now)).toEqual({ error: "Q1 is a brainstorm" });
  });

  it("a follow-up's id reads its thread (review 1)", () => {
    let s = ok(apply(base(), { kind: "question", text: "say more", followUp: "Q1" }, now));
    const f = s.questions[0].thread[0];
    f.answer = { at: "t", text: "More." };
    s = ok(apply(s, { kind: "question-read", id: f.id }, now));
    expect(s.questions[0].read).toBe(now);
    expect(s.questions[0].thread[0].read).toBeUndefined();
  });
});

describe("Ask's folded line (faces.tsx)", () => {
  const q = (more: Record<string, unknown> = {}) => ({ id: "Q1", at: "2026-12-01T10:00:00Z", text: "which rim?\nmore words", ...more }) as never;
  const answered = { answer: { at: "2026-12-01T10:05:00Z", text: "Frosted." } };

  it("folds a read answer and a response waiting after one; not an unread answer, a new question or a brainstorm", () => {
    expect(askFolded(q({ ...answered, read: "t" }))).toBe(true);
    expect(askFolded(q({ ...answered, thread: [{ id: "Q2", at: "t", text: "more?", followUp: "Q1" }] }))).toBe(true);
    expect(askFolded(q(answered))).toBe(false);
    expect(askFolded(q())).toBe(false);
    expect(askFolded(q({ ...answered, read: "t", brainstorm: true }))).toBe(false);
  });

  it("the line: the question's first line and where it stands", () => {
    const read = renderToStaticMarkup(createElement(AskLine, { q: q({ ...answered, read: "t" }) }));
    expect(read).toContain("data-ask-line");
    expect(read).toContain("which rim?");
    expect(read).not.toContain("more words");
    expect(read).toContain(">Read<");
    const waiting = renderToStaticMarkup(createElement(AskLine, { q: q({ ...answered, thread: [{ id: "Q2", at: new Date().toISOString(), text: "more?", followUp: "Q1" }] }) }));
    expect(waiting).toContain("Waiting");
    // T444: an open ask of the PM: the glyph's label and the line say the same words
    const asking = renderToStaticMarkup(createElement(AskLine, { q: q({ ...answered, asking: true, thread: [{ id: "Q2", at: new Date().toISOString(), text: "more?", followUp: "Q1" }] }) }));
    expect(asking).toContain('aria-label="Asking the PM"');
    expect(asking).toContain("Asking the PM</span>");
    expect(asking).not.toContain("Waiting");
  });
});

describe("the open count line (Board.tsx OpenCount)", () => {
  const line = (brainstorms: number, studies: number) => renderToStaticMarkup(createElement(OpenCount, { brainstorms, studies }));
  it("Open: n brainstorms, n studies; none while both are 0", () => {
    expect(line(0, 0)).toBe("");
    expect(line(2, 3)).toContain("Open: 2 brainstorms, 3 studies");
    expect(line(1, 1)).toContain("Open: 1 brainstorm, 1 study");
    expect(line(0, 1)).toContain("Open: 0 brainstorms, 1 study");
  });
});
