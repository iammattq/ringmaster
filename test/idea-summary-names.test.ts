// T864 steps 1 and 2: an answer's closing `Idea name: <name> | <where it stands>` line comes off before it is saved, is
// kept on the answer, and the last good pair is the idea's `name` and `stand`.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { answer, closingOf, pendingTasks, replyAsk, review } from "../core/asker.mjs";
import { ideasOf } from "../core/board/ideas.mjs";
import { questionsFor } from "../core/board/questions.mjs";
import { projectPaths } from "../core/paths.mjs";

const NAMED = "Idea name: Quieter dots | You chose grey; the size is open";
const PAIR = { name: "Quieter dots", stand: "You chose grey; the size is open" };

describe("closingOf", () => {
  it.each([
    ["name, then kind", `Grey.\n\n${NAMED}\nKind: other`],
    ["kind, then name", `Grey.\n\nKind: other\n${NAMED}`],
    ["bold, quoted and in code", "Grey.\n\n**Idea name:** \"Quieter dots\" | `You chose grey; the size is open`\n**Kind:** other\n"],
    ["with its line broken before the bar", "Grey.\n\nIdea name: " + PAIR.name + "\n| " + PAIR.stand + "\nKind: other"],
  ])("%s", (_n, text) => expect(closingOf(text)).toEqual({ text: "Grey.", kind: "other", named: PAIR }));
  it("none: the text is as it came", () => {
    expect(closingOf("Grey.\n\nName: dots | grey")).toEqual({ text: "Grey.\n\nName: dots | grey", kind: "", named: null });
    expect(closingOf(`${NAMED}\nThen more.`).text).toBe(`${NAMED}\nThen more.`);
    expect(closingOf(`Say your idea name: dots | grey`).named).toBeNull();
  });
  it.each(["Idea name: dots", "Idea name: | grey", "Idea name: dots |", `Idea name: ${"x".repeat(61)} | grey`, `Idea name: dots | ${"x".repeat(161)}`])("malformed (%s): the line goes, nothing is named", (line) => {
    expect(closingOf(`Grey.\n${line}`)).toEqual({ text: "Grey.", kind: "", named: null });
  });
  it("options above it stay whole; a reply that is only the line isn't emptied", () => {
    expect(closingOf(`Which?\n\nOptions:\na. Grey\nb. Blue\n${NAMED}`).text).toBe("Which?\n\nOptions:\na. Grey\nb. Blue");
    expect(closingOf(NAMED).text).toBe(NAMED);
  });
});

describe("an answer names its idea", () => {
  let dir: string, p: ReturnType<typeof projectPaths>;
  const read = (f: string) => JSON.parse(fs.readFileSync(f, "utf8"));
  const run = (id: string, ...replies: string[]) => {
    let n = 0;
    return answer(p, { id, thread: "Q1", text: "?" }, { call: async (a: any) => ({ ok: true, text: replies[n++], session: a.resume ?? a.session }), sleep: async () => {} });
  };
  const ask = (...qs: any[]) => fs.writeFileSync(p.questions, JSON.stringify(qs));
  const idea = () => ideasOf({ questions: questionsFor(p) } as any).ideas.find(i => i.id === "Q1") as any;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "t864-"));
    vi.stubEnv("RINGMASTER_STATE_ROOT", path.join(dir, "state"));
    p = projectPaths(dir);
    fs.mkdirSync(p.data, { recursive: true });
    ask({ id: "Q1", at: "2026-12-21T10:00:00.000Z", text: "the dots shout" }, { id: "Q2", at: "2026-12-21T10:10:00.000Z", text: "grey", followUp: "Q1" });
  });
  afterEach(() => { vi.unstubAllEnvs(); fs.rmSync(dir, { recursive: true, force: true }); });

  it("saved without the line, the pair on the answer and on the idea; the title stays", async () => {
    expect(await run("Q1", `Grey.\n\n${NAMED}\nKind: other`)).toBe("Grey.");
    expect(read(p.questionAnswers).Q1).toMatchObject({ text: "Grey.", kind: "other", ...PAIR });
    expect(idea()).toMatchObject({ title: "the dots shout", ...PAIR });
  });
  it("a later answer renames it; one with no line, or a bad one, keeps the last good pair", async () => {
    await run("Q1", `Grey.\n${NAMED}`);
    await run("Q2", "Small.\nIdea name: Small grey dots | Settled: grey, 6 px");
    expect(idea()).toMatchObject({ name: "Small grey dots", stand: "Settled: grey, 6 px" });
    for (const reply of ["Small.", "Small.\nIdea name: oops"]) {
      await run("Q2", reply);
      expect(read(p.questionAnswers).Q2.text).toBe("Small.");
      expect(idea()).toMatchObject(PAIR);
    }
  });
  it("an idea whose answers gave none reads as today", async () => {
    await run("Q1", "Grey.");
    expect(Object.keys(read(p.questionAnswers).Q1).sort()).toEqual(["at", "session", "text"]);
    expect(idea()).not.toHaveProperty("name");
    expect(idea()).not.toHaveProperty("stand");
  });
  it.each([
    ["after", `Done.\nMake a task: grey dots\n${NAMED}\nKind: other`],
    ["before", `Done.\n${NAMED}\nKind: other\nMake a task: grey dots`],
  ])("a task line still makes its task, the name line %s it", async (_n, reply) => {
    expect(await run("Q1", reply)).toBe("Done.\n\nAdded to your To do: grey dots");
    expect(pendingTasks(p)).toMatchObject([{ text: "grey dots" }]);
    expect(read(p.questionAnswers).Q1).toMatchObject({ kind: "other", ...PAIR });
  });
  it("an ask with the line on it is still an ask", async () => {
    let n = 0;
    const replies = [`Ask the PM: is it in?\n${NAMED}`, "Yes."];
    const text = await answer(p, { id: "Q1", thread: "Q1", text: "?" }, {
      call: async (a: any) => ({ ok: true, text: replies[n++], session: a.resume ?? a.session }),
      sleep: async () => { replyAsk(p, "it's in"); },
    });
    expect(text).toBe("Yes.");
    expect(read(p.questionAnswers).Q1).toMatchObject(PAIR);
  });
  it("a review that ends with the line is saved without it", async () => {
    const line = await review(p, { id: "Q1-R1", thread: "Q1", kind: "review" }, { call: async () => ({ ok: true, text: `Cut the hover.\n\n${NAMED}`, cost: 0.1 }) });
    expect(line.text).toBe("Cut the hover.");
    expect(read(p.questionAnswers)["Q1-R1"].text).toBe("Cut the hover.");
  });
  it.each([["a Make", { makeTask: "Q1" }], ["Summarize to doc", { makeConcept: "Q1" }], ["an assessment", { about: "T1" }]])("%s names nothing, and its text loses the line; a Kind line is left", async (_n, over) => {
    ask({ id: "Q1", at: "2026-12-21T10:00:00.000Z", text: "dots" }, { id: "Q3", at: "2026-12-21T10:20:00.000Z", text: "make", ...over });
    expect(await run("Q3", `Grey dots.\n${NAMED}`)).toBe("Grey dots.");
    expect(read(p.questionAnswers).Q3).not.toHaveProperty("name");
    expect(await run("Q3", "Grey dots.\nKind: other")).toBe("Grey dots.\nKind: other");
  });
});
