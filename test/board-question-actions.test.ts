// T69: an answered question's actions (board/src/ly1/QuestionActions.tsx), as markup. The clicks themselves run in a
// real browser: board/e2e/t69-check.mjs, on the PC.
import { createElement } from "../board/node_modules/react";
import { renderToStaticMarkup } from "../board/node_modules/react-dom/server";
import { describe, expect, it } from "vitest";
import { QuestionActions } from "../board/src/ly1/QuestionActions";

const noop = () => {};
const html = (q: object, idea?: object) => renderToStaticMarkup(createElement(QuestionActions, {
  q: { id: "Q3", at: "t", text: "why?", answer: { at: "t", text: "because" }, ...q } as any, idea: idea as any,
  onOpenIdea: noop, archive: noop, unarchive: noop, dismiss: noop, makeIdea: noop, respond: noop,
}));
const buttons = (h: string) => [...h.matchAll(/<button[^>]*>(.*?)<\/button>/g)].map(m => m[1]!.replace(/<[^>]+>/g, ""));
const tags = (h: string) => [...h.matchAll(/<button([^>]*)>(.*?)<\/button>/g)].map(m => ({ label: m[2]!.replace(/<[^>]+>/g, ""), attrs: m[1]! }));

describe("an answered question's actions (T69)", () => {
  it("answered: Make an idea, Archive, Dismiss, and the reply box's Send (T105, T230)", () => {
    expect(buttons(html({}))).toEqual(["Make an idea", "Archive", "Dismiss", ""]);
  });
  it("back from the archive after it was made into an idea: no Make an idea, the link to the idea instead", () => {
    const h = html({ idea: "T80", unarchived: "t" }, { id: "T80", at: "t", text: "do it" });
    expect(buttons(h)).toEqual(["Archive", "Dismiss", "idea T80"]);
    expect(h).not.toContain("<textarea");
    expect(h).toContain("Made into");
  });
  it("archived: Unarchive and its idea, read only", () => {
    expect(buttons(html({ archived: "t", idea: "T80" }, { id: "T80" }))).toEqual(["Unarchive", "idea T80"]);
    expect(buttons(html({ archived: "t" }))).toEqual(["Unarchive"]);
  });
});

describe("the reply box and the PM's Make an idea (T105, T230)", () => {
  it("while the PM writes the idea: Writing…, off, and the reply box's Send off; Archive and Dismiss stay", () => {
    const b = tags(html({ writing: "t" }));
    expect(b.map(x => x.label)).toEqual(["Writing…", "Archive", "Dismiss", ""]);
    expect(b.map(x => x.attrs.includes(" disabled=\"\""))).toEqual([true, false, false, true]);
    expect(b[0]!.attrs).toContain('data-make-idea="writing"');
  });
  it("the actions are on the thread's last answer: only Archive and Dismiss while a response waits on the PM, all four once it's answered", () => {
    const waiting = { thread: [{ id: "Q4", at: "t", text: "and?", followUp: "Q3" }] };
    expect(buttons(html(waiting))).toEqual(["Archive", "Dismiss", ""]);
    expect(html(waiting)).toContain('data-question-actions="waiting"');
    const answered = { thread: [{ id: "Q4", at: "t", text: "and?", followUp: "Q3", answer: { at: "t", text: "more" } }] };
    expect(buttons(html(answered))).toEqual(["Make an idea", "Archive", "Dismiss", ""]);
  });
});
