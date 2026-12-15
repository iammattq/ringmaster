// T69: an answered question's actions (board/src/ly1/QuestionActions.tsx), as markup. The clicks themselves run in a
// real browser: board/e2e/t69-check.mjs, on the PC.
import { createElement } from "../board/node_modules/react";
import { renderToStaticMarkup } from "../board/node_modules/react-dom/server";
import { describe, expect, it } from "vitest";
import { QuestionActions } from "../board/src/ly1/QuestionActions";

const noop = () => {};
const html = (q: object, idea?: object, task?: object, study?: object) => renderToStaticMarkup(createElement(QuestionActions, {
  q: { id: "Q3", at: "t", text: "why?", answer: { at: "t", text: "because" }, ...q } as any, idea: idea as any, task: task as any, study: study as any,
  onOpenIdea: noop, archive: noop, unarchive: noop, dismiss: noop, makeIdea: noop, makeTask: noop, makeStudy: noop, respond: noop,
}));
const buttons = (h: string) => [...h.matchAll(/<button[^>]*>(.*?)<\/button>/g)].map(m => m[1]!.replace(/<[^>]+>/g, ""));
const tags = (h: string) => [...h.matchAll(/<button([^>]*)>(.*?)<\/button>/g)].map(m => ({ label: m[2]!.replace(/<[^>]+>/g, ""), attrs: m[1]! }));

describe("an answered question's actions (T69)", () => {
  it("answered: Make an idea, Make a task (T251), Archive, Dismiss, and the reply box's Send (T105, T230)", () => {
    // the reply box's Add image (T680), shown while the box is on
    expect(buttons(html({}))).toEqual(["Save for later", "Make a task", "Make a study", "Archive", "Dismiss", "", "Add image"]);
  });
  it("back from the archive after it was made into an idea: no Make an idea, the link to the idea instead; Make a task stays", () => {
    const h = html({ idea: "T80", unarchived: "t" }, { id: "T80", at: "t", text: "do it" });
    expect(buttons(h)).toEqual(["Make a task", "Make a study", "Archive", "Dismiss", "feature T80"]);
    expect(h).not.toContain("<textarea");
    expect(h).toContain("Made into");
  });
  it("archived: Unarchive and its idea, read only, with the other Make while only one was made (T251)", () => {
    expect(buttons(html({ archived: "t", idea: "T80" }, { id: "T80" }))).toEqual(["Make a task", "Make a study", "Unarchive", "feature T80"]);
    expect(buttons(html({ archived: "t", task: "T81" }, undefined, { id: "T81" }))).toEqual(["Save for later", "Make a study", "Unarchive", "task T81"]);
    expect(buttons(html({ archived: "t", idea: "T80", task: "T81" }, { id: "T80" }, { id: "T81" }))).toEqual(["Make a study", "Unarchive", "feature T80", "task T81"]);
    // archived by hand: Unarchive only
    expect(buttons(html({ archived: "t" }))).toEqual(["Unarchive"]);
  });
  it("made into a task (T251): the link to it, no Make a task, no reply box; a task off the board is named, not linked", () => {
    const h = html({ task: "T81", unarchived: "t" }, undefined, { id: "T81" });
    expect(buttons(h)).toEqual(["Save for later", "Make a study", "Archive", "Dismiss", "task T81"]);
    expect(h).toContain('data-question-made="task"');
    expect(h).not.toContain("<textarea");
    expect(buttons(html({ task: "T81", unarchived: "t" }))).toEqual(["Save for later", "Make a study", "Archive", "Dismiss"]);
    expect(html({ task: "T81", unarchived: "t" })).toContain("Made into task T81");
  });
});

describe("the reply box and the PM's Make an idea (T105, T230)", () => {
  it("while the PM writes the idea: Writing…, off, and the reply box's Send off; Archive and Dismiss stay", () => {
    const b = tags(html({ writing: "t" }));
    expect(b.map(x => x.label)).toEqual(["Writing…", "Make a task", "Make a study", "Archive", "Dismiss", ""]);
    expect(b.map(x => x.attrs.includes(" disabled=\"\""))).toEqual([true, false, false, false, false, true]);
    expect(b[0]!.attrs).toContain('data-make-idea="writing"');
    expect(html({ writing: "t" })).toContain('placeholder="Writing the feature…"');
  });
  it("while the PM writes the task (T251): its own Writing…, off; Make an idea stays; the box says the task", () => {
    const b = tags(html({ writingTask: "t" }));
    expect(b.map(x => x.label)).toEqual(["Save for later", "Writing…", "Make a study", "Archive", "Dismiss", ""]);
    expect(b.map(x => x.attrs.includes(" disabled=\"\""))).toEqual([false, true, false, false, false, true]);
    expect(b[1]!.attrs).toContain('data-make-task="writing"');
    expect(html({ writingTask: "t" })).toContain('placeholder="Writing the task…"');
  });
  it("the actions are on the thread's last answer: only Archive and Dismiss while a response waits on the PM, all four once it's answered", () => {
    const waiting = { thread: [{ id: "Q4", at: "t", text: "and?", followUp: "Q3" }] };
    expect(buttons(html(waiting))).toEqual(["Archive", "Dismiss", ""]);
    expect(html(waiting)).toContain('data-question-actions="waiting"');
    const answered = { thread: [{ id: "Q4", at: "t", text: "and?", followUp: "Q3", answer: { at: "t", text: "more" } }] };
    expect(buttons(html(answered))).toEqual(["Save for later", "Make a task", "Make a study", "Archive", "Dismiss", "", "Add image"]);
  });
});

describe("Make a study (T406)", () => {
  it("beside Make a task; while the PM writes it: its own Writing…, off; the box says the study", () => {
    const b = tags(html({ writingStudy: "t" }));
    expect(b.map(x => x.label)).toEqual(["Save for later", "Make a task", "Writing…", "Archive", "Dismiss", ""]);
    expect(b.map(x => x.attrs.includes(" disabled=\"\""))).toEqual([false, false, true, false, false, true]);
    expect(b[2]!.attrs).toContain('data-make-study="writing"');
    expect(html({ writingStudy: "t" })).toContain('placeholder="Writing the study…"');
  });
  it("made into a study: the link to it, no Make a study, no reply box; archived by it, the other Makes stay", () => {
    const h = html({ study: "T82", unarchived: "t" }, undefined, undefined, { id: "T82" });
    expect(buttons(h)).toEqual(["Save for later", "Make a task", "Archive", "Dismiss", "study T82"]);
    expect(h).toContain('data-question-made="study"');
    expect(h).not.toContain("<textarea");
    expect(buttons(html({ archived: "t", study: "T82" }))).toEqual(["Save for later", "Make a task", "Unarchive"]);
    expect(buttons(html({ archived: "t", idea: "T80", task: "T81", study: "T82" }))).toEqual(["Unarchive"]);
  });
});
