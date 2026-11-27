// T99: Assess on an idea, the page's half: the idea dialog's actions and the idea card's two states, as markup; the
// preview's in-memory Assess (board/src/apply.mjs). The server's half is in board.test.ts; the clicks run in a real
// browser on the PC (board/e2e/t99-check.mjs).
import { createElement } from "../board/node_modules/react";
import { renderToStaticMarkup } from "../board/node_modules/react-dom/server";
import { describe, expect, it } from "vitest";
import { IdeaActions } from "../board/src/ly1/TodoDialog";
import { NoteFace } from "../board/src/ly1/faces";
import { apply as typed } from "../board/src/apply.mjs";

const apply = typed as (s: unknown, a: unknown, now?: string) => any;
const noop = () => {};
const buttons = (h: string) => [...h.matchAll(/<button([^>]*)>(.*?)<\/button>/g)].map(m => ({ label: m[2]!.replace(/<[^>]+>/g, ""), attrs: m[1]! }));
const actions = (ok: boolean, assessing: boolean) => buttons(renderToStaticMarkup(createElement(IdeaActions, { ok, assessing, queue: noop, assess: noop, start: noop, drop: noop })));
const idea = { id: "T5", at: "2026-11-23T12:00:00Z", text: "fix the rim" };
const card = (assessment?: object) => renderToStaticMarkup(createElement(NoteFace, { t: idea as any, onQueue: noop, assessment: assessment as any, onAssessed: noop }));

describe("Assess in an idea's dialog (T99)", () => {
  it("sits between Queue and Start: Queue, Assess, Start, Drop; an outline Button in the info tone", () => {
    const b = actions(true, false);
    expect(b.map(x => x.label)).toEqual(["Queue", "Assess", "Start", "Drop"]);
    expect(b[1]!.attrs).toContain("assess-button");
    expect(b[1]!.attrs).toContain("pill-gradient-border"); // levain's outline variant, Start's shape
    expect(b[1]!.attrs).not.toContain(" disabled=\"\"");
  });
  it("is off while the idea's assessment waits; the others stay on", () => {
    const b = actions(true, true);
    expect(b[1]!.attrs).toContain(" disabled=\"\"");
    for (const i of [0, 2, 3]) expect(b[i]!.attrs).not.toContain(" disabled=\"\"");
  });
  it("is off with Queue and Start while the text is past its cap", () => {
    expect(actions(false, false).map(x => x.attrs.includes(" disabled=\"\""))).toEqual([true, true, true, false]);
  });
});

describe("an idea's card and its assessment (T99)", () => {
  it("says nothing when it hasn't been assessed", () => {
    expect(card()).not.toContain("data-assess");
  });
  it("Assessing… while the question waits", () => {
    const h = card({ id: "Q7", at: "t", text: "Assess T5: …", about: "T5" });
    expect(h).toContain('data-assess="assessing"');
    expect(h).toContain("Assessing…");
    expect(buttons(h).map(x => x.label)).toEqual(["Queue"]);
  });
  it("an Assessed link once it's answered", () => {
    const h = card({ id: "Q7", at: "t", text: "Assess T5: …", about: "T5", answer: { at: "t", text: "Easy." } });
    expect(h).toContain('data-assess="assessed"');
    expect(buttons(h).map(x => x.label)).toEqual(["Queue", "Assessed"]);
    expect(h).not.toContain("Assessing…");
  });
});

describe("Assess, in memory (the preview)", () => {
  const base = () => ({ todo: [{ ...idea, images: ["attachments/a.png"] }, { id: "T6", at: "t", text: "Tune audio?" }], next: [{ id: "T7", at: "t", text: "queued" }],
    ids: { last: { T: 7, Q: 2, F: 0 }, queued: {}, done: {} }, answers: {}, watch: null, questions: [] });
  it("asks about a To do idea, its text and images the idea's; one waiting at a time; a Queued or unknown id refused", () => {
    let s = apply(base(), { kind: "question", about: "T5" }, "2026-11-23T12:00:00Z").state;
    expect(s.questions).toEqual([{ id: "Q3", at: "2026-11-23T12:00:00Z", about: "T5", images: ["attachments/a.png"],
      text: "Assess T5: fix the rim. Delegate the research to a read-only sub-agent; answer with a first read on feasibility: how hard, what it touches, risks, the open forks." }]);
    expect(apply(s, { kind: "question", about: "T5" }).error).toBe("T5 is already being assessed");
    // a screen recording stays with the idea (T229), as the server's assess leaves it
    const withClip = base(); withClip.todo.find((t: { id: string }) => t.id === "T5")!.images = ["attachments/a.png", "attachments/r.mov", "blob:x#recording"];
    expect(apply(withClip, { kind: "question", about: "T5" }, "2026-11-23T12:00:00Z").state.questions!.at(-1)!.images).toEqual(["attachments/a.png"]);
    s.questions[0].answer = { at: "t", text: "Easy." };
    s = apply(s, { kind: "question", about: "T5" }).state;
    expect(s.questions.map((q: { id: string }) => q.id)).toEqual(["Q3", "Q4"]);
    expect(apply(s, { kind: "question", about: "T6" }).state.questions.at(-1).text).toMatch(/^Assess T6: Tune audio\? Delegate/);
    expect(apply(base(), { kind: "question", about: "T7" }).error).toBe("no idea T7 in To do");
    expect(apply(base(), { kind: "question", about: "T9" }).error).toBe("no idea T9 in To do");
  });
});
