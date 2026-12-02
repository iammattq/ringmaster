// T406 step 2: a brainstorm's conclusion line and Close with conclusion. The pick rule (core/board/options.mjs pickOf),
// the feature rule (core/ledger.mjs featureOf), the board's simulator (board/src/apply.mjs, the demo's and the e2e
// fixture's server) and the markup (faces.tsx ConclusionLine, QuestionActions.tsx). The server's own tests are in
// board.test.ts ("a brainstorm's conclusion (T406 step 2)").
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createElement } from "../board/node_modules/react";
import { renderToStaticMarkup } from "../board/node_modules/react-dom/server";
import { describe, expect, it } from "vitest";
import { parseOptions, pickOf } from "../core/board/options.mjs";
import { featureOf } from "../core/ledger.mjs";
import { apply } from "../board/src/apply.mjs";
import { QuestionFace } from "../board/src/ly1/faces";
import { PickMark, QuestionActions } from "../board/src/ly1/QuestionActions";

const OPTIONS = ["Frosted rim", "Clear rim, thinner", "Leave it"];

describe("pickOf: what a brainstorm response picks", () => {
  it("a letter marked as one picks its option; notes follow after a colon", () => {
    expect(pickOf(OPTIONS, "b. Clear rim, thinner")).toBe("Clear rim, thinner");
    expect(pickOf(OPTIONS, "b")).toBe("Clear rim, thinner");
    expect(pickOf(OPTIONS, "B)")).toBe("Clear rim, thinner");
    expect(pickOf(OPTIONS, "a: on both sizes")).toBe("Frosted rim: on both sizes");
    expect(pickOf(OPTIONS, "c,\n for now")).toBe("Leave it: for now");
    expect(pickOf(OPTIONS, "a. Frosted rim. And thinner")).toBe("Frosted rim: And thinner");
  });
  it("the option's whole words pick it, the longest that fits", () => {
    expect(pickOf(OPTIONS, "Leave it")).toBe("Leave it");
    expect(pickOf(["Go", "Go ahead"], "go ahead, now")).toBe("Go ahead: now");
    expect(pickOf(OPTIONS, "Frosted rim (the phone too)")).toBe("Frosted rim: (the phone too)");
  });
  it("ordinary words aren't a pick: a letter as a word, a letter past the options, no options", () => {
    expect(pickOf(OPTIONS, "A sounds right, but…")).toBeNull();
    expect(pickOf(OPTIONS, "a better way would be…")).toBeNull();
    expect(pickOf(OPTIONS, "d. something else")).toBeNull();
    expect(pickOf(OPTIONS, "Frosted rims are nice")).toBeNull();
    expect(pickOf([], "a")).toBeNull();
    expect(pickOf(OPTIONS, "  ")).toBeNull();
  });
  it("review 1: a one-word option picks only as the whole follow-up; a letter in a list of letters is no pick", () => {
    expect(pickOf(["No", "Yes, frosted"], "No, I meant the other card")).toBeNull();
    expect(pickOf(["No", "Yes, frosted"], "No")).toBe("No");
    expect(pickOf(["No", "Yes, frosted"], "no.")).toBe("No");
    expect(pickOf(OPTIONS, "a, b and c all feel heavy")).toBeNull();
    expect(pickOf(OPTIONS, "a or b?")).toBeNull();
    expect(pickOf(OPTIONS, "a/b")).toBeNull();
    expect(pickOf(OPTIONS, "a, but thinner")).toBe("Frosted rim: but thinner");
    expect(pickOf(OPTIONS, "b, and on the phone")).toBe("Clear rim, thinner: and on the phone");
  });
  it("parseOptions is the board's (moved to core, unchanged)", () => {
    expect(parseOptions("Two.\n\n**Options:**\na. X\nb) Y\nthen").options).toEqual(["X", "Y"]);
  });
});

describe("featureOf: the feature a brainstorm's or study's line goes under", () => {
  it("the newest line for any of its cards, else the fallback", () => {
    const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "t406b-")), "decided.md");
    fs.writeFileSync(f, "# Decided\n\n## Mixer\n- D-T4 · 2026-11-20 · a — b\n\n## Bench\n- L-T7b · 2026-11-21 · c — Needs work: d [look]\n- D-T4m · 2026-11-22 · e — Merge\n");
    expect(featureOf(["T4"], f, "Brainstorms")).toBe("Bench");
    expect(featureOf(["T9", "T7"], f, "Brainstorms")).toBe("Bench");
    expect(featureOf([], f, "Brainstorms")).toBe("Brainstorms");
    expect(featureOf(["T9"], f + ".none", "Studies")).toBe("Studies");
  });
});

describe("the board's simulator (apply.mjs) keeps a brainstorm's conclusion as the server does", () => {
  const now = "2026-12-01T10:00:00Z";
  const answer = { at: "t", text: "Two.\n\nOptions:\na. Frosted rim\nb. Clear rim, thinner" };
  const base = () => ({ ids: { last: { Q: 3, T: 3 } }, todo: [], next: [], questions: [{ id: "Q3", at: "t", text: "which rim?", brainstorm: true, answer }] }) as any;
  it("a letter response sets it, a later one replaces it, an ordinary one doesn't; the own-response pick", () => {
    let s = apply(base(), { kind: "question", text: "b. Clear rim, thinner", followUp: "Q3" }, now).state;
    expect(s.questions[0].conclusion).toEqual({ text: "Clear rim, thinner", at: now, from: "Q4" });
    s.questions[0].thread[0].answer = answer;
    s = apply(s, { kind: "question", text: "why not both?", followUp: "Q3" }, now).state;
    expect(s.questions[0].conclusion.from).toBe("Q4");
    s = apply(s, { kind: "brainstorm-pick", id: "Q3", from: "Q5" }, now).state;
    expect(s.questions[0].conclusion).toEqual({ text: "why not both?", at: now, from: "Q5" });
    expect(apply(s, { kind: "brainstorm-pick", id: "Q3", from: "Q3" }, now)).toEqual({ error: "Q3 isn't a response in Q3" });
  });
  it("Close: required, then closed and archived, out of the open list; closed stays closed", () => {
    expect(apply(base(), { kind: "brainstorm-close", id: "Q3", text: "  " }, now)).toEqual({ error: "Say the conclusion, in a line" });
    expect(apply(base(), { kind: "brainstorm-close", id: "Q9", text: "x" }, now)).toEqual({ error: "no brainstorm Q9 on this board" });
    const s = apply(base(), { kind: "brainstorm-close", id: "Q3", text: " Frosted\n rim " }, now).state;
    expect(s.questions[0]).toMatchObject({ closed: now, archived: now, conclusion: { text: "Frosted rim", at: now } });
    expect(apply(s, { kind: "brainstorm-close", id: "Q3", text: "x" }, now)).toEqual({ error: "Q3 is closed already" });
    expect(apply(s, { kind: "question-unarchive", id: "Q3" }, now)).toEqual({ error: "Q3 is closed: its conclusion is in decided.md" });
    const writing = base(); writing.questions[0].writingTask = now;
    expect(apply(writing, { kind: "brainstorm-close", id: "Q3", text: "x" }, now).error).toMatch(/being written/);
  });
});

describe("the markup", () => {
  const q = (o: object = {}) => ({ id: "Q3", at: new Date().toISOString(), text: "which rim?", brainstorm: true, answer: { at: "t", text: "Two.\n\nOptions:\na. Frosted rim\nb. Clear" }, ...o }) as any;
  const noop = () => {};
  const foot = (o: object = {}) => renderToStaticMarkup(createElement(QuestionActions, { q: q(o), onOpenIdea: noop, archive: noop, unarchive: noop, dismiss: noop, makeIdea: noop, makeTask: noop, makeStudy: noop, respond: async () => true, close: async () => true }));
  const buttons = (h: string) => [...h.matchAll(/<button[^>]*>(.*?)<\/button>/g)].map(m => m[1]!.replace(/<[^>]+>/g, ""));

  it("a brainstorm's card shows its conclusion line, or a quiet No conclusion yet; a closed one says Closed", () => {
    const with_ = renderToStaticMarkup(createElement(QuestionFace, { q: q({ conclusion: { text: "Frosted rim: both sizes", at: "t" } }) }));
    expect(with_).toContain('data-conclusion="set"');
    expect(with_.replace(/<[^>]+>/g, "")).toContain("Conclusion: Frosted rim: both sizes");
    const none = renderToStaticMarkup(createElement(QuestionFace, { q: q() }));
    expect(none).toContain('class="body conclusion-none" data-conclusion="none">No conclusion yet<');
    const closed = renderToStaticMarkup(createElement(QuestionFace, { q: q({ archived: "t", closed: "t", conclusion: { text: "Frosted", at: "t" } }) }));
    expect(closed).toContain('data-question-state="archived">Closed');
    // a plain question has no conclusion line
    expect(renderToStaticMarkup(createElement(QuestionFace, { q: q({ brainstorm: undefined }) }))).not.toContain("data-conclusion");
  });
  it("an open brainstorm's foot: its conclusion line, the letters, Close with conclusion beside Archive and Dismiss", () => {
    const h = foot({ conclusion: { text: "Frosted rim", at: "t", from: "Q4" } });
    expect(h.replace(/<[^>]+>/g, "")).toContain("Conclusion: Frosted rim");
    expect(buttons(h)).toEqual(["a", "b", "Close with conclusion", "Archive", "Dismiss", ""]);
    expect(h).toContain('aria-expanded="false" data-close-brainstorm');
    expect(foot()).toContain('data-conclusion="none">No conclusion yet');
  });
  it("a closed brainstorm: its conclusion, read only, no Unarchive; an archived one keeps Unarchive", () => {
    const h = foot({ archived: "t", closed: "t", conclusion: { text: "Frosted rim", at: "t" } });
    expect(h.replace(/<[^>]+>/g, "")).toContain("Closed with conclusion: Frosted rim");
    expect(buttons(h)).toEqual([]);
    expect(buttons(foot({ archived: "t" }))).toEqual(["Unarchive"]);
  });
  it("the pick mark: under the designer's responses in an open brainstorm, never its first question or a PM answer", () => {
    const mark = (key: string, from: "you" | "pm", o: object = {}) => renderToStaticMarkup(createElement(PickMark, { m: { key, from, at: "t", text: "x" }, q: q(o), pick: noop }));
    expect(mark("Q4", "you")).toContain(">Use as conclusion</button>");
    expect(mark("Q4", "you", { conclusion: { text: "x", at: "t", from: "Q4" } })).toContain('data-pick-mark="picked">The conclusion<');
    expect(mark("Q3", "you")).toBe("");
    expect(mark("Q4-answer", "pm")).toBe("");
    expect(mark("Q4", "you", { archived: "t" })).toBe("");
  });
});
