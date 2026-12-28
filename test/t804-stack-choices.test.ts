// T804, T806: a For you card's buttons are its full card's. A decide's lettered options (or Yes / No), a look's options
// or Good, then Needs work (which needs words, so it opens the full card), a run's Done or its own words; an Ask answer's
// card has the thread's actions with a Reply that opens the full card instead of the reply box. Outside For you (no
// StackPressContext) a face is as before: plain words and "Click to answer".
import { createElement } from "../board/node_modules/react";
import { renderToStaticMarkup } from "../board/node_modules/react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { choicesOf, type Item } from "../board/src/items";
import { AlarmCard, ItemFace } from "../board/src/ly1/faces";
import { QuestionActions } from "../board/src/ly1/QuestionActions";
import { StackPressContext, type StackPress } from "../board/src/ly1/stackPress";

const decide = (d: object): Item => ({ kind: "decide", id: "D12", title: "Which way?", d: { id: "D12", q: "Which way?", ...d } as never });
const look = (l: object): Item => ({ kind: "look", id: "L3", title: "The bar", l: { id: "L3", what: "The bar", ...l } as never });
const run = (r: object): Item => ({ kind: "run", id: "R4", title: "Sign in", r: { id: "R4", what: "Sign in", commands: ["gh auth login"], ...r } as never });

describe("T804 a card's answers", () => {
  it("a decide's lettered options, the rec marked, each sending its own words", () => {
    expect(choicesOf(decide({ options: ["Keep it", "Drop it"], rec: "Drop it" }))).toEqual([
      { label: "Keep it", letter: "a", answer: "Keep it", rec: false },
      { label: "Drop it", letter: "b", answer: "Drop it", rec: true },
    ]);
  });
  it("a decide without options: Yes and No", () => {
    expect(choicesOf(decide({})).map(c => c.answer)).toEqual(["Yes", "No"]);
  });
  it("a look: its options (the rec answers Good) or Good, then Needs work, which needs words", () => {
    const c = choicesOf(look({ options: ["As is", "Tighter"], rec: "As is" }));
    expect(c.map(x => x.answer)).toEqual(["Good", "Tighter", null]);
    expect(choicesOf(look({})).map(x => [x.label, x.answer])).toEqual([["Good", "Good"], ["Needs work", null]]);
  });
  it("a look whose own options name Needs work: it once, and it opens the full card", () => {
    const c = choicesOf(look({ options: ["As is", "Needs work"], rec: "As is" }));
    expect(c.map(x => [x.label, x.answer])).toEqual([["As is", "Good"], ["Needs work", null]]);
  });
  it("a run: Done, or its own words (a permission prompt's Allow / Deny)", () => {
    expect(choicesOf(run({})).map(x => x.answer)).toEqual(["Done"]);
    expect(choicesOf(run({ options: ["Allow", "Deny"] })).map(x => x.answer)).toEqual(["Allow", "Deny"]);
  });
  it("a report on Ringmaster (T1083): Make it a task needs the designer's sentence, so it opens the full card; Dismiss goes", () => {
    expect(choicesOf(run({ auto: "feedback", options: ["Make it a task", "Dismiss"] })).map(x => [x.label, x.answer])).toEqual([["Make it a task", null], ["Dismiss", "Dismiss"]]);
  });
});

describe("T804 the face in For you", () => {
  const press = (pending: StackPress["pending"] = null): StackPress => ({ pending, undo: vi.fn(), press: vi.fn(), answerActions: () => null, alarmActions: () => null });
  const face = (it: Item, p: StackPress | null) => renderToStaticMarkup(p ? createElement(StackPressContext.Provider, { value: p }, createElement(ItemFace, { it })) : createElement(ItemFace, { it }));

  it("a report is headed Report, with no number (T1083); any other run is as it was", () => {
    const top = (over: Any) => face(run({ options: ["Make it a task", "Dismiss"], ...over }), null).split("<h3")[0]!;
    expect(top({ auto: "feedback" })).toMatch(/Report/); expect(top({ auto: "feedback" })).not.toMatch(/Run| · /);
    expect(top({})).toMatch(/Run/);
  });
  it("outside For you: plain words and Click to answer, no buttons", () => {
    const html = face(decide({ options: ["Keep it", "Drop it"] }), null);
    expect(html).not.toContain("<button");
    expect(html).toContain("to answer");
  });
  it("in For you: each answer a button", () => {
    const html = face(decide({ options: ["Keep it", "Drop it"] }), press());
    expect(html.match(/<button type="button" class="fy-more-opt"/g)).toHaveLength(2);
    expect(html).toContain("the card for more");
    expect(face(look({}), press())).toContain('data-pick="Needs work"');
  });
  it("a press waiting: what was pressed, the seconds left and Undo, in the answers' place", () => {
    const html = face(decide({ options: ["Keep it", "Drop it"] }), press({ key: "D12", label: "b. Drop it", until: Date.now() + 5000 }));
    expect(html).toContain("b. Drop it");
    expect(html).toContain("Sending in 5 s");
    expect(html).toContain(">Undo</button>");
    expect(html).not.toContain("fy-more-opt");
  });
});

describe("T806 an alarm's actions on its card", () => {
  const r = { id: "W-main-red", what: "Main is red", commands: [] } as never;
  it("its full card's actions in For you; the held Dismiss with Undo in their place", () => {
    const acts = vi.fn(() => createElement("button", null, "Dismiss"));
    const p = { pending: null, undo: vi.fn(), press: vi.fn(), answerActions: () => null, alarmActions: acts } as StackPress;
    const card = (v: StackPress | null) => renderToStaticMarkup(v ? createElement(StackPressContext.Provider, { value: v }, createElement(AlarmCard, { r })) : createElement(AlarmCard, { r }));
    expect(card(p)).toContain("data-alarm-acts");
    expect(acts).toHaveBeenCalledWith(r);
    expect(card({ ...p, pending: { key: "alarm-W-main-red", label: "Dismiss", until: Date.now() + 5000 } })).toContain(">Undo</button>");
    expect(card(null)).not.toContain("data-alarm-acts");
  });
});

describe("T806 an Ask answer's actions on its card", () => {
  const q = { id: "Q9", text: "Why?", at: "2026-12-21T10:00:00Z", answer: { text: "Because.", at: "2026-12-21T10:01:00Z" } } as never;
  const acts = (reply?: () => void) => renderToStaticMarkup(createElement(QuestionActions, {
    q, onOpenIdea: () => {}, archive: () => {}, unarchive: () => {}, dismiss: () => {}, makeIdea: () => {}, makeTask: () => {}, makeStudy: () => {},
    respond: async () => true, reply,
  }));
  it("Dismiss and the Makes, and a Reply that opens the full card in the reply box's place", () => {
    const html = acts(() => {});
    expect(html).toContain("Dismiss");
    expect(html).toContain("Make a task");
    expect(html).toContain("data-reply-open");
    expect(html).not.toContain("<textarea");
  });
  it("in its full card, the reply box", () => {
    expect(acts()).toContain("<textarea");
  });
});
