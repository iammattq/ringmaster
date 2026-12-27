// T69: an answered question's actions (board/src/ly1/QuestionActions.tsx), as markup. The clicks themselves run in a
// real browser: board/e2e/t69-check.mjs, on the PC.
import { createElement } from "../board/node_modules/react";
import { renderToStaticMarkup } from "../board/node_modules/react-dom/server";
import { describe, expect, it, vi } from "vitest";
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

describe("a chat shows the card it made until the designer's next message (T1053)", () => {
  const chat = (q: object, more: object = {}) => renderToStaticMarkup(createElement(QuestionActions, {
    q: { id: "Q3", at: "t", text: "kites?", brainstorm: true, answer: { at: "t", text: "They could." }, ...q } as any,
    onOpenIdea: noop, archive: noop, unarchive: noop, dismiss: noop, makeIdea: noop, makeTask: noop, makeStudy: noop, respond: async () => true, ...more,
  }));
  const rest = ["Archive", "Dismiss"];
  it("made a task: its Make is gone and the link to it shows in its place; the other kinds and the reply box stay", () => {
    const openCard = vi.fn(() => noop), h = chat({ madeSince: { task: "T81" } }, { openCard });
    expect(buttons(h).slice(0, 5)).toEqual(["Save for later", "Make a study", ...rest, "task T81"]);
    expect(h).toContain('data-question-made="task"');
    expect(h).toContain("<textarea");
    expect(openCard).toHaveBeenCalledWith("T81");
    // off the board: named, not linked
    const off = chat({ madeSince: { task: "T81" } }, { openCard: () => undefined });
    expect(buttons(off)).not.toContain("task T81");
    expect(off).toContain("Made into task T81");
  });
  it("one of each kind: no Make left", () => {
    const h = chat({ madeSince: { idea: "T80", task: "T81", study: "T82" } }, { openCard: () => noop });
    expect(buttons(h).slice(0, 5)).toEqual([...rest, "feature T80", "task T81", "study T82"]);
  });
  it("after a new message, or once the card is gone (nothing made since): every Make is back", () => {
    expect(buttons(chat({})).slice(0, 5)).toEqual(["Save for later", "Make a task", "Make a study", ...rest]);
    expect(chat({})).not.toContain("data-question-made");
    // a plain question's card, from before it became a chat: its link stays, beside the Make for the next one
    const grown = chat({ task: "T7" });
    expect(buttons(grown)).toContain("Make a task");
    expect(grown).toContain("Made into task T7");
    const next = chat({ task: "T7", madeSince: { task: "T81" } });
    expect(buttons(next)).not.toContain("Make a task");
    expect(next).toContain("Made into task T81");
  });
  it("a study a discovery worker makes or made since (T1042): no Make a study, the rest stays", () => {
    expect(buttons(chat({ studySince: true })).slice(0, 4)).toEqual(["Save for later", "Make a task", ...rest]);
  });
  it("while it's being written: Writing…, off, and no link yet", () => {
    const h = chat({ writingTask: "t" });
    expect(tags(h).slice(0, 3).map(x => [x.label, x.attrs.includes(' disabled=""')])).toEqual([["Save for later", false], ["Writing…", true], ["Make a study", false]]);
    expect(h).not.toContain("data-question-made");
  });
  it("an option's letter is off once it made its card, and says which; the answer's others stay on", () => {
    const text = "Two ways.\n\nOptions:\na. Study: how fast the kites climb\nb. Study: which colours read at dusk";
    const letters = (picks: object[]) => tags(chat({ answer: { at: "t", text }, picks })).filter(x => x.attrs.includes("data-letter="));
    const pick = { on: "Q3", option: "Study: how fast the kites climb", make: "study", at: "t", card: "T82" };
    const [a, b] = letters([pick]);
    expect(a!.attrs).toContain('aria-label="Made into study T82 (option a): how fast the kites climb"');
    expect(a!.attrs).toContain(' disabled=""');
    expect(b!.attrs).toContain('aria-label="Make a study (option b): which colours read at dusk"');
    expect(b!.attrs).not.toContain(' disabled=""');
    // another answer's pick is not this one's
    expect(letters([{ ...pick, on: "Q2" }])[0]!.attrs).not.toContain(' disabled=""');
  });
});
