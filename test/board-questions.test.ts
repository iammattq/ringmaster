// Questions on the board (T49), the page's half: the preview's in-memory actions (board/src/apply.mjs) and the answer's
// markdown blocks and first line (board/src/mdBlocks.ts). The server's half is in board.test.ts, the doorbell's in
// doorbell/tests/question.test.tsx.
import { describe, expect, it } from "vitest";
import { apply as typed, pmAnswer as pmTyped } from "../board/src/apply.mjs";
import { AnswerFace, QuestionFace } from "../board/src/ly1/faces";
import { blocks, firstLine } from "../board/src/mdBlocks";
import { createElement } from "../board/node_modules/react";
import { renderToStaticMarkup } from "../board/node_modules/react-dom/server";
import { Markdown } from "../board/src/markdown";

const apply = typed as (s: unknown, a: unknown, now?: string) => any;
const pmAnswer = pmTyped as (s: unknown, id: string, text: string, now?: string) => any;
const base = () => ({ todo: [], next: [], ids: { last: { T: 1, Q: 2, F: 0 }, queued: {}, done: {} }, answers: {}, watch: null, questions: [{ id: "Q1", at: "t", text: "old?", answer: { at: "t", text: "yes" } }] });

describe("questions, in memory (the preview)", () => {
  it("a question is numbered on the Q counter and waits", () => {
    const s = apply(base(), { kind: "question", text: "  why?  " }, "2026-11-23T12:00:00Z").state;
    expect(s.questions.at(-1)).toEqual({ id: "Q3", at: "2026-11-23T12:00:00Z", text: "why?" });
    expect(s.ids.last.Q).toBe(3);
    expect(apply(base(), { kind: "question", text: " " }).error).toBe("an empty question");
    expect(apply(base(), { kind: "question", text: "x".repeat(2001) }).error).toMatch(/too long/);
  });
  it("a question keeps its images (T80); Make an idea copies them to the idea", () => {
    const im = ["attachments/a.png", "attachments/b.png"];
    let s = apply(base(), { kind: "question", text: "this?", images: [...im, im[0]] }).state;
    expect(s.questions.at(-1).images).toEqual(im);
    expect(apply(base(), { kind: "question", text: "plain?" }).state.questions.at(-1)).not.toHaveProperty("images");
    expect(apply(base(), { kind: "question", text: "five?", images: ["1", "2", "3", "4", "5"] }).error).toMatch(/4 images/);
    s.questions.at(-1).answer = { at: "t", text: "a rim" };
    s = apply(s, { kind: "question-idea", id: "Q3", text: "fix it" }).state;
    expect(s.todo.at(-1)).toMatchObject({ question: "Q3", images: im });
  });
  it("Done marks an answered question done; an unanswered or unknown one is refused", () => {
    const s = apply(base(), { kind: "question-done", id: "Q1" }, "2026-11-23T12:00:00Z").state;
    expect(s.questions[0].done).toBe("2026-11-23T12:00:00Z");
    const asked = apply(base(), { kind: "question", text: "new?" }).state;
    expect(apply(asked, { kind: "question-done", id: "Q3" }).error).toBe("no answer yet");
    expect(apply(base(), { kind: "question-done", id: "Q9" }).error).toBe("no such question");
  });
});

describe("answered questions, in memory (T69)", () => {
  it("Archive marks it archived; Unarchive clears it; Dismiss removes it", () => {
    const a = apply(base(), { kind: "question-archive", id: "Q1" }, "2026-11-23T12:00:00Z").state;
    expect(a.questions[0].archived).toBe("2026-11-23T12:00:00Z");
    const u = apply(a, { kind: "question-unarchive", id: "Q1" }, "2026-11-23T13:00:00Z").state.questions[0];
    expect(u.archived).toBeUndefined();
    expect(u.unarchived).toBe("2026-11-23T13:00:00Z"); // its answer stays out of Your work
    expect(apply(base(), { kind: "question-dismiss", id: "Q1" }).state.questions).toEqual([]);
  });
  it("Make an idea: a new idea from the text, linked to the question; the question archived, linked to the idea", () => {
    const s = apply(base(), { kind: "question-idea", id: "Q1", text: " Do it " }, "2026-11-23T12:00:00Z").state;
    expect(s.todo).toEqual([{ at: "2026-11-23T12:00:00Z", text: "Do it", id: "T2", question: "Q1" }]);
    expect(s.questions[0]).toMatchObject({ archived: "2026-11-23T12:00:00Z", idea: "T2" });
    expect(apply(s, { kind: "question-idea", id: "Q1", text: "again" }).error).toBe("already an idea");
    expect(apply(base(), { kind: "question-idea", id: "Q1", text: " " }).error).toBe("an empty idea");
  });
  it("an unanswered question takes none of them", () => {
    const asked = apply(base(), { kind: "question", text: "new?" }).state;
    for (const kind of ["question-archive", "question-dismiss", "question-idea"]) expect(apply(asked, { kind, id: "Q3", text: "x" }).error).toBe("no answer yet");
  });
});

describe("the answer's markdown", () => {
  it("splits paragraphs, lists, headings, code and quotes", () => {
    const b = blocks("# Why\n\neng2 was waiting.\nStill is.\n\n- one\n- two\n  wrapped\n\n1. first\n2. second\n\n```\nnpm test\n```\n\n> quoted\n\n---");
    expect(b.map(x => x.kind)).toEqual(["h", "p", "ul", "ol", "code", "quote", "hr"]);
    expect(b[1]).toEqual({ kind: "p", text: "eng2 was waiting.\nStill is." });
    expect(b[2]).toEqual({ kind: "ul", items: ["one", "two wrapped"] });
    expect(b[4]).toEqual({ kind: "code", text: "npm test" });
  });
  it("the card's line is the first line, its marks dropped", () => {
    expect(firstLine("eng2 was **waiting** on `perf_search`, see [the run](https://x.test).\n\nMore.")).toBe("eng2 was waiting on perf_search, see the run.");
    expect(firstLine("- first item\n- second")).toBe("first item");
    expect(firstLine("")).toBe("");
  });
});

describe("the answer's tables (T69)", () => {
  it("a pipe table with a delimiter row is a table: its head, alignment and rows", () => {
    const b = blocks("**In progress:**\n\n| Card | Where it is | What it's waiting on |\n|---|:---:|---:|\n| **T50** (PM restart), eng1 | Review fixes are in | Its PC run. |\n| T57 | Rebased |\n\nAfter.");
    expect(b.map(x => x.kind)).toEqual(["p", "table", "p"]);
    expect(b[1]).toEqual({ kind: "table", head: ["Card", "Where it is", "What it's waiting on"], align: [null, "center", "right"],
      rows: [["**T50** (PM restart), eng1", "Review fixes are in", "Its PC run."], ["T57", "Rebased", ""]] });
  });
  it("a table right under a paragraph line ends the paragraph; an escaped pipe stays in its cell", () => {
    const b = blocks("Cards:\na | b\n--|--\nx \\| y | z");
    expect(b).toEqual([{ kind: "p", text: "Cards:" }, { kind: "table", head: ["a", "b"], align: [null, null], rows: [["x | y", "z"]] }]);
  });
  it("pipes without a delimiter row stay a paragraph", () => {
    expect(blocks("a | b\nc | d").map(x => x.kind)).toEqual(["p"]);
    expect(blocks("| a | b |\n|---|").map(x => x.kind)).toEqual(["p"]);
  });
  it("renders as a table in its own sideways-scrolling box, its cells' marks as elements", () => {
    const html = renderToStaticMarkup(createElement(Markdown, { text: "| Card | Note |\n|---|--:|\n| **T50** | `x` |" }));
    expect(html).toContain('<div class="md-table" role="region" aria-label="Table" tabindex="0"><table><thead><tr><th>Card</th><th style="text-align:right">Note</th></tr></thead>');
    expect(html).toContain("<tbody><tr><td><strong>T50</strong></td><td style=\"text-align:right\"><code class=\"md-code\">x</code></td></tr></tbody>");
    expect(html).not.toContain("|");
  });
  it("a table first: the card's line is its head", () => {
    expect(firstLine("| A | B |\n|---|---|\n| 1 | 2 |")).toBe("A · B");
  });
});

describe("a question's images on the page (T80)", () => {
  it("its card says how many, as an idea's does; none says nothing", async () => {
    const { QuestionFace } = await import("../board/src/ly1/faces");
    const q = { id: "Q3", at: new Date().toISOString(), text: "this?" };
    expect(renderToStaticMarkup(createElement(QuestionFace, { q: { ...q, images: ["attachments/a.png", "attachments/b.png"] } }))).toContain(">2 images</p>");
    expect(renderToStaticMarkup(createElement(QuestionFace, { q }))).not.toContain("data-question-images");
  });
  it("the Ask dialog's fields are Add idea's, as a question: its label, Add image and the thumbnails", async () => {
    const { TodoFields } = await import("../board/src/ly1/TodoDialog");
    const html = renderToStaticMarkup(createElement(TodoFields, { noun: "question", id: "q", text: "", onText: () => {}, images: ["attachments/a.png"], onImages: () => {} }));
    expect(html).toMatch(/<label[^>]*>Question\s*<\/label>/);
    expect(html).toContain("Ask about the work. Paste a screenshot to attach it.");
    expect(html).toContain("Add image");
    expect(html).toContain('aria-label="Remove image 1"');
  });
});

describe("a thread, in memory (the preview, T105)", () => {
  const at = "2026-11-24T12:00:00Z";
  it("Respond adds a response under the question, waiting; one at a time; the stand-in PM answers it", () => {
    let s = apply({ ...base(), questions: [{ ...base().questions[0], done: "t" }] }, { kind: "question", text: " and? ", followUp: "Q1" }, at).state;
    expect(s.questions).toHaveLength(1);
    expect(s.questions[0].thread).toEqual([{ id: "Q3", at, text: "and?", followUp: "Q1" }]);
    expect(s.questions[0].done).toBeUndefined();
    expect(apply(s, { kind: "question", text: "more?", followUp: "Q1" }).error).toBe("Q1 is waiting on its answer");
    expect(apply(s, { kind: "question", makeIdea: "Q1" }).error).toBe("Q1 is waiting on its answer");
    s = pmAnswer(s, "Q1", "Yes, and more.", at);
    expect(s.questions[0].thread[0].answer).toEqual({ at, text: "Yes, and more." });
    expect(pmAnswer(s, "Q1", "again")).toBeNull();
    // a response to the response joins the same thread
    s = apply(s, { kind: "question", text: "ok", followUp: "Q3" }, at).state;
    expect(s.questions[0].thread.map((q: { id: string }) => q.id)).toEqual(["Q3", "Q4"]);
    expect(apply(base(), { kind: "question", text: " ", followUp: "Q1" }).error).toBe("an empty question");
  });
  it("Make an idea: Writing… until the stand-in PM's reply lands in To do, linked; the question archived, linked to it", () => {
    let s = apply(base(), { kind: "question", makeIdea: "Q1" }, at).state;
    expect(s.questions[0].writing).toBe(at);
    expect(s.todo).toEqual([]);
    expect(apply(s, { kind: "question", makeIdea: "Q1" }).error).toBe("Q1's idea is being written");
    expect(apply(s, { kind: "question", text: "and?", followUp: "Q1" }).error).toBe("Q1's idea is being written");
    s = pmAnswer(s, "Q1", "Cache the index.", at);
    expect(s.todo).toEqual([{ at, text: "Cache the index.", id: "T2", question: "Q1" }]);
    expect(s.questions[0]).toMatchObject({ idea: "T2", archived: at });
    expect(s.questions[0].writing).toBeUndefined();
    expect(apply(s, { kind: "question", makeIdea: "Q1" }).error).toBe("Q1 is already idea T2");
  });
});

describe("New task and Make a task, in memory (the preview, T251)", () => {
  const at = "2026-11-27T12:00:00Z";
  it("New task: to the end of Queued with the next number, never in To do", () => {
    const b = base();
    const s = apply(b, { kind: "task", text: " split it " }, at).state;
    expect(s.next.at(-1)).toEqual({ at, text: "split it", id: "T" + (b.ids.last.T + 1) });
    expect(s.todo).toEqual(b.todo);
    expect(apply(b, { kind: "task", text: " " }).error).toBe("an empty task");
  });
  it("Make a task: its own Writing… until the stand-in PM's reply is queued, linked; then Make an idea still goes", () => {
    let s = apply(base(), { kind: "question", makeTask: "Q1" }, at).state;
    expect(s.questions[0].writingTask).toBe(at);
    expect(s.questions[0].writing).toBeUndefined();
    expect(apply(s, { kind: "question", makeTask: "Q1" }).error).toBe("Q1's task is being written");
    expect(apply(s, { kind: "question", text: "and?", followUp: "Q1" }).error).toBe("Q1's task is being written");
    s = pmAnswer(s, "Q1", "Split the fixture.", at);
    expect(s.next.at(-1)).toEqual({ at, text: "Split the fixture.", id: "T2", question: "Q1" });
    expect(s.questions[0]).toMatchObject({ task: "T2", archived: at });
    expect(apply(s, { kind: "question", makeTask: "Q1" }).error).toBe("Q1 is already task T2");
    expect(apply(s, { kind: "question", text: "x", followUp: "Q1" }).error).toBe("Q1 is already task T2");
    s = apply(s, { kind: "question", makeIdea: "Q1" }, at).state;
    s = pmAnswer(s, "Q1", "Cache it.", at);
    expect(s.questions[0]).toMatchObject({ task: "T2", idea: "T3" });
  });
});

describe("the stand-in's Make a study and a study's outcome (T406)", () => {
  const at = "2026-12-01T12:00:00Z";
  it("Make a study: Writing… until the reply is queued as a research card that says it's a study", () => {
    let s = apply(base(), { kind: "question", makeStudy: "Q1" }, at).state;
    expect(s.questions[0].writingStudy).toBe(at);
    expect(apply(s, { kind: "question", makeStudy: "Q1" }).error).toBe("Q1's study is being written");
    s = pmAnswer(s, "Q1", "Compare three rims.", at);
    expect(s.next.at(-1)).toEqual({ at, text: "Study: Compare three rims.", id: "T2", question: "Q1", category: "research" });
    expect(s.questions[0]).toMatchObject({ study: "T2", archived: at });
    expect(apply(s, { kind: "question", makeStudy: "Q1" }).error).toBe("Q1 is already study T2");
  });
  const st = () => ({ ...base(), studies: [{ name: "rim", title: "Rim", at, path: "/p", url: "/u" }, { name: "sky", title: "Sky", at, path: "/p", url: "/u" }], studiesDecided: [] });
  it("Needs work counts the round and keeps it open; Go ahead and Drop move it to the decided, Drop with its reason", () => {
    expect(apply(st(), { kind: "study-needs-work", name: "rim", text: " " }).error).toBe("Say what needs work");
    let s = apply(st(), { kind: "study-needs-work", name: "rim", text: "darker" }, at).state;
    expect(s.studies[0]).toMatchObject({ name: "rim", round: 2 });
    s = apply(s, { kind: "study-needs-work", name: "rim", text: "again" }, at).state;
    expect(s.studies[0].round).toBe(3);
    s = apply(s, { kind: "study-go", name: "rim" }, at).state;
    expect(s.studies.map((x: { name: string }) => x.name)).toEqual(["sky"]);
    expect(s.studiesDecided[0]).toMatchObject({ name: "rim", round: 3, decided: { how: "go", at } });
    expect(apply(s, { kind: "study-drop", name: "sky", text: "" }).error).toBe("Say why it's dropped, in a line");
    expect(apply(s, { kind: "study-drop", name: "sky", text: "x".repeat(201) }).error).toMatch(/at most 200 characters/);
    s = apply(s, { kind: "study-drop", name: "sky", text: " not\n needed " }, at).state;
    expect(s.studies).toEqual([]);
    expect(s.studiesDecided.map((x: { name: string }) => x.name)).toEqual(["sky", "rim"]);
    expect(s.studiesDecided[0]).toMatchObject({ archived: at, decided: { how: "drop", words: "not needed" } });
    expect(apply(s, { kind: "study-go", name: "sky" }).error).toBe("sky is decided already");
    expect(apply(s, { kind: "study-go", name: "nope" }).error).toBe("no study nope on this board");
  });
});

describe("a thread's card and its answer in Your work (T105)", () => {
  const face = (q: object) => renderToStaticMarkup(createElement(QuestionFace, { q: { id: "Q3", at: new Date().toISOString(), text: "why?", answer: { at: "t", text: "because" }, ...q } as any }));
  it("reads as its last question: waiting on a response, answered once it is, with the responses counted", () => {
    const waiting = face({ thread: [{ id: "Q4", at: new Date().toISOString(), text: "and?" }] });
    expect(waiting).toContain('data-question-state="waiting"');
    expect(waiting).toContain("1 response");
    const answered = face({ thread: [{ id: "Q4", at: "t", text: "and?", answer: { at: "t", text: "more" } }, { id: "Q5", at: "t", text: "ok", answer: { at: "t", text: "fine" } }] });
    expect(answered).toContain('data-question-state="answered"');
    expect(answered).toContain("2 responses");
  });
  // T444: the asker waiting on the PM's reply to its ask
  it("Asking the PM while the asker's ask is open, Waiting without; amber past 15 minutes either way", () => {
    const q = { answer: undefined, text: "why?" };
    const asking = face({ ...q, asking: true });
    expect(asking).toContain('data-question-state="asking"');
    expect(asking).toContain("Asking the PM");
    expect(asking).not.toContain("Waiting");
    const plain = face(q);
    expect(plain).toContain('data-question-state="waiting"');
    expect(plain).toContain("Waiting");
    expect(plain).not.toContain("Asking the PM");
    const late = face({ ...q, asking: true, at: new Date(Date.now() - 20 * 60_000).toISOString() });
    expect(late).toMatch(/class="flag you"[^>]*>.*Asking the PM/);
    // answered: the ask is over
    expect(face({ asking: true })).toContain('data-question-state="answered"');
  });
  it("Writing an idea… while the PM writes it", () => {
    expect(face({ writing: "t" })).toContain('data-question-state="writing"');
    expect(face({ writing: "t" })).toContain("Saving for later…");
  });
  it("Your work's answer shows the thread's latest answer", () => {
    const h = renderToStaticMarkup(createElement(AnswerFace, { q: { id: "Q3", at: "t", text: "why?", answer: { at: "t", text: "because" }, thread: [{ id: "Q4", at: "t", text: "and?", answer: { at: "t", text: "The rest is cached." } }] } as any }));
    expect(h).toContain("The rest is cached.");
    expect(h).not.toContain("because");
  });
});

describe("a brainstorm's card glyph (T339 review 1)", () => {
  it("a brainstorm's card leads with the brainstorm glyph, named; a question's keeps the question ring", () => {
    const q = { id: "Q3", at: new Date().toISOString(), text: "this?" };
    const b = renderToStaticMarkup(createElement(QuestionFace, { q: { ...q, brainstorm: true } as any }));
    expect(b).toContain("data-brainstorm-icon");
    expect(b).toMatch(/aria-label="Brainstorm"/);
    expect(b).not.toContain('data-status="ask" viewBox');
    const plain = renderToStaticMarkup(createElement(QuestionFace, { q }));
    expect(plain).not.toContain("data-brainstorm-icon");
    expect(plain).toContain('aria-label="Question"');
  });
});
