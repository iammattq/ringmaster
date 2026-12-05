// T238: lettered, styled options. A decide's options (and a look's, T239) show as an enumerated list in the dialog's
// body, each a bounded row with its letter and the PM's rec marked, never cut off; a row of small letter buttons picks
// the matching option, and the answer sent is still the option's full text. A PM answer on the Questions thread that
// ends with an `Options:` block (`a. <text>` lines, up to 4) shows the same list, and a letter sends "a. <text>" as a
// follow-up through Respond. The list and the buttons have no hooks: they are called as functions here and their
// elements walked, a press being a call to the button's onClick.
import { createElement, isValidElement, type ReactElement, type ReactNode } from "../board/node_modules/react";
import { renderToStaticMarkup } from "../board/node_modules/react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { recOption } from "../core/board/rec.mjs";
import { recOption as ledgerRecOption } from "../core/ledger.mjs";
import { ItemBody, type Item } from "../board/src/items";
import { BrainstormMakes, QuestionActions } from "../board/src/ly1/QuestionActions";
import { QuestionThread, ReplyBox, taskOptionOf } from "../board/src/ly1/QuestionThread";
import { AnswerLetters, AnswerOptions, LetterButtons, OptionList, asksToMakeTask, letterOf, optionReply, parseOptions } from "../board/src/options";

/** Every element under a node, components called (they hold no hooks; the reply box, which does, is left out), depth first. */
function walk(node: ReactNode, out: ReactElement[] = []): ReactElement[] {
  if (Array.isArray(node)) { node.forEach(n => walk(n, out)); return out; }
  if (!isValidElement(node)) return out;
  const el = node as ReactElement<{ children?: ReactNode }>;
  if (el.type === ReplyBox) return out;
  if (typeof el.type === "function") return walk((el.type as (p: unknown) => ReactNode)(el.props), out);
  out.push(el);
  walk(el.props.children, out);
  return out;
}
const text = (n: ReactNode): string => Array.isArray(n) ? n.map(text).join("") : isValidElement(n) ? text((n.props as { children?: ReactNode }).children) : n == null || typeof n === "boolean" ? "" : String(n);
const pressables = (node: ReactNode) => walk(node).filter(e => typeof (e.props as { onClick?: unknown }).onClick === "function") as ReactElement<{ onClick: () => void; children?: ReactNode; "data-letter"?: string }>[];

const LONG = [
  "Fix all nine in one card: answers to your questions always reach the board, sign-in steps go up only once someone has checked they work, a look can carry its options so you answer once, and the rest",
  "Only the first five: the ones that cost you time",
  "Not now",
];

describe("the Options block in a PM answer", () => {
  it("present: the text above it, then its lines as options", () => {
    expect(parseOptions("Two ways to go.\n\nOptions:\na. Keep the bar\nb. Drop it")).toEqual({ body: "Two ways to go.", options: ["Keep the bar", "Drop it"], after: "" });
    // a) and capitals and a bold head are read too; trailing blank lines are nothing
    expect(parseOptions("Pick one.\n**Options:**\nA) One\nb. Two\n\n")).toEqual({ body: "Pick one.", options: ["One", "Two"], after: "" });
  });
  it("absent: the whole answer as it is, no options", () => {
    const t = "Nothing to pick here.\n\n- a list\n- of things";
    expect(parseOptions(t)).toEqual({ body: t, options: [], after: "" });
    expect(parseOptions("a. looks like one\nb. but no head")).toEqual({ body: "a. looks like one\nb. but no head", options: [], after: "" });
  });
  it("malformed: lines out of order, past d, or not lettered stay as text after the list", () => {
    expect(parseOptions("x\nOptions:\na. One\nc. Skipped b\nmore words")).toEqual({ body: "x", options: ["One"], after: "c. Skipped b\nmore words" });
    expect(parseOptions("x\nOptions:\na. 1\nb. 2\nc. 3\nd. 4\ne. 5")).toEqual({ body: "x", options: ["1", "2", "3", "4"], after: "e. 5" });
    // a head with no lettered line under it is no block
    expect(parseOptions("x\nOptions:\nnot lettered")).toEqual({ body: "x\nOptions:\nnot lettered", options: [], after: "" });
    // the last head counts
    expect(parseOptions("Options: are good\nOptions:\na. Yes")).toEqual({ body: "Options: are good", options: ["Yes"], after: "" });
  });
  it("a letter's follow-up is the letter and the option's words", () => {
    expect(letterOf(0)).toBe("a");
    expect(letterOf(3)).toBe("d");
    expect(optionReply(["Keep", "Drop"], 1)).toBe("b. Drop");
  });
});

describe("the list and the letter buttons", () => {
  it("each option is a row with its letter; the rec's row says Recommended, the whole text kept", () => {
    const h = renderToStaticMarkup(createElement(OptionList, { options: LONG, rec: LONG[0] }));
    expect(h.match(/data-option-row/g)).toHaveLength(3);
    expect(h).toContain(LONG[0]);
    expect([...h.matchAll(/data-option-letter="([a-d])"/g)].map(m => m[1])).toEqual(["a", "b", "c"]);
    expect([...h.matchAll(/data-option-row="([a-d])"[^>]*data-rec/g)].map(m => m[1])).toEqual(["a"]);
    expect(h.match(/Recommended/g)).toHaveLength(1);
  });
  it("a letter button picks its option's full text; the rec's button is primary", () => {
    const onPick = vi.fn();
    const btns = pressables(createElement(LetterButtons, { options: LONG, rec: LONG[0], onPick, label: "The decision" }));
    expect(btns.map(b => text(b.props.children))).toEqual(["a", "b", "c"]);
    btns[1].props.onClick();
    expect(onPick).toHaveBeenLastCalledWith(LONG[1]);
    expect(renderToStaticMarkup(createElement(LetterButtons, { options: LONG, rec: LONG[0], onPick, label: "x" }))).toContain('aria-label="Option a: Fix all nine');
  });
  it("a tapped row picks its option too", () => {
    const onPick = vi.fn();
    const rows = pressables(createElement(OptionList, { options: LONG, onPick }));
    expect(rows).toHaveLength(3);
    rows[2].props.onClick();
    expect(onPick).toHaveBeenLastCalledWith("Not now");
    // read only (an older answer): rows that press nothing
    expect(pressables(createElement(OptionList, { options: LONG }))).toHaveLength(0);
  });
  it("on an answer, a letter sends the follow-up 'b. <text>' through Respond", () => {
    const respond = vi.fn(async () => true);
    const btns = pressables(createElement(AnswerLetters, { options: ["Keep the bar", "Drop it"], respond }));
    btns.find(b => text(b.props.children) === "b")!.props.onClick();
    expect(respond).toHaveBeenLastCalledWith("b. Drop it");
    pressables(createElement(AnswerOptions, { options: ["Keep the bar", "Drop it"], respond }))[0]!.props.onClick();
    expect(respond).toHaveBeenLastCalledWith("a. Keep the bar");
    expect(pressables(createElement(AnswerOptions, { options: ["Keep the bar", "Drop it"] }))).toHaveLength(0);
  });
});

describe("the decide dialog", () => {
  const decide = (d: object): Item => ({ kind: "decide", id: "D-rev016", title: "Fixes from the v0.16.0 review", d: { id: "D-rev016", q: "My review found nine things.", ...d } as never });
  const html = (it: Item) => renderToStaticMarkup(createElement(ItemBody, { item: it, answer: async () => true, project: "p" }));
  it("lists the options with the rec marked, and a row of letter buttons", () => {
    const h = html(decide({ options: LONG, rec: LONG[0] }));
    expect(h.match(/data-option-row/g)).toHaveLength(3);
    expect(h).toMatch(/data-option-row="a"[^>]*data-rec/);
    expect([...h.matchAll(/data-letter="([a-d])"/g)].map(m => m[1])).toEqual(["a", "b", "c"]);
    expect(h).toContain("Or answer in your own words");
    // the rec is the option word for word: no second "PM recommends" line
    expect(h).not.toContain("PM recommends");
  });
  it("a rec with its reason marks the option it names and keeps the reason", () => {
    const h = html(decide({ options: ["Merge", "Not yet"], rec: "Merge: three reviews passed" }));
    expect(h).toMatch(/data-option-row="a"[^>]*data-rec/);
    expect(h).toContain("PM recommends: Merge: three reviews passed");
  });
  it("a decide with no options keeps its Yes and No buttons", () => {
    const h = html(decide({}));
    expect(h).not.toContain("data-option-row");
    expect(h).toMatch(/>Yes</);
  });
  it("the board names the same rec option the ledger does", () => {
    expect(recOption).toBe(ledgerRecOption);
  });
});

describe("a Questions answer with an Options block", () => {
  const ANSWER = "Two ways to go.\n\nOptions:\na. Keep the bar\nb. Drop it";
  const q = (over: object = {}) => ({ id: "Q3", at: "2026-11-26T10:00:00Z", text: "bar?", answer: { at: "2026-11-26T10:01:00Z", text: ANSWER }, ...over }) as never;
  const noop = () => {};
  const thread = (qq: never, respond?: () => void) => renderToStaticMarkup(createElement(QuestionThread, { q: qq, respond }));
  const foot = (qq: never) => renderToStaticMarkup(createElement(QuestionActions, { q: qq, onOpenIdea: noop, archive: noop, unarchive: noop, dismiss: noop, makeIdea: noop, makeTask: noop, respond: async () => true }));
  it("the text above as Markdown, the block as the lettered list; rows press only on the last answer with respond", () => {
    const h = thread(q(), noop);
    expect(h).toContain("Two ways to go.");
    expect(h).not.toContain("Options:");
    expect(h.match(/data-option-row/g)).toHaveLength(2);
    expect(h).toContain('aria-label="Reply with option b: Drop it"');
    expect(thread(q())).not.toContain('aria-label="Reply with option b');
    // an earlier answer in a thread keeps its list, read only
    const two = thread(q({ thread: [{ id: "Q4", at: "2026-11-26T10:02:00Z", text: "b. Drop it", answer: { at: "2026-11-26T10:03:00Z", text: "Dropped in the plan." } }] }), noop);
    expect(two.match(/data-option-row/g)).toHaveLength(2);
    expect(two).not.toContain('aria-label="Reply with option b');
  });
  it("the foot has the letter buttons while the thread takes a response; none once it's an idea or waiting", () => {
    expect([...foot(q()).matchAll(/data-letter="([a-d])"/g)].map(m => m[1])).toEqual(["a", "b"]);
    expect(foot(q({ idea: "T9" }))).not.toContain("data-letter");
    expect(foot(q({ thread: [{ id: "Q4", at: "t", text: "b. Drop it" }] }))).not.toContain("data-letter");
  });
  it("an answer without the block renders as before", () => {
    const h = thread(q({ answer: { at: "t", text: "Just words." } }), noop);
    expect(h).toContain("Just words.");
    expect(h).not.toContain("data-option-row");
    expect(foot(q({ answer: { at: "t", text: "Just words." } }))).not.toContain("data-letter");
  });
});

// T429: an answer's options are replies, not the board's actions. another project's Q483: the designer pressed "a. Make the
// task for the study now" thinking it was Make a task; it went as a plain reply and no task was made.
describe("an answer's options read as replies, apart from Make a task (T429)", () => {
  const OPTS = ["Make the task for the study now, with the reference image to be added.", "Save the paper reference first, then make the task."];
  const ANSWER = "Study contents settled.\n\nOptions:\na. " + OPTS[0] + "\nb. " + OPTS[1];
  const noop = () => {};
  it("the live list sits under a Reply with label, its rows dashed with no surface; an older answer's stays solid, unlabelled", () => {
    const live = renderToStaticMarkup(createElement(AnswerOptions, { options: OPTS, respond: noop }));
    expect(live).toContain("data-reply-options");
    expect(live).toContain("Reply with one of these");
    expect(live).toContain('aria-label="Reply with option a: Make the task');
    expect(live).toContain("border-dashed");
    expect(live).not.toContain("bg-[var(--color-surface-elevated)]");
    const old = renderToStaticMarkup(createElement(AnswerOptions, { options: OPTS }));
    expect(old).not.toContain("data-reply-options");
    expect(old).not.toContain("border-dashed");
    expect(old).toContain("bg-[var(--color-surface-elevated)]");
  });
  it("a decide's list keeps its surface and its Option names", () => {
    const h = renderToStaticMarkup(createElement(OptionList, { options: OPTS, onPick: noop }));
    expect(h).toContain("bg-[var(--color-surface-elevated)]");
    expect(h).toContain('aria-label="Option a: Make the task');
    expect(h).not.toContain("border-dashed");
  });
  it("the foot's letters say Reply with, are plain round chips (no levain Button), and still send 'b. <text>'", () => {
    const respond = vi.fn(async () => true);
    const el = createElement(AnswerLetters, { options: OPTS, respond });
    const h = renderToStaticMarkup(el);
    expect(h).toContain("data-reply-label");
    expect(h).toMatch(/Reply with<\/span>/);
    expect(h).toContain('aria-label="Reply with option b: Save the paper');
    const chips = pressables(el);
    expect(chips.map(c => c.type)).toEqual(["button", "button"]);
    expect(chips.map(c => (c.props as { className?: string }).className).every(c => /rounded-full/.test(c ?? "") && /border-dashed/.test(c ?? ""))).toBe(true);
    chips[1].props.onClick();
    expect(respond).toHaveBeenLastCalledWith("b. " + OPTS[1]);
  });
  it("a Q483-shaped brainstorm: its last answer's options and, ruled off under them, Make a task", () => {
    const q = { id: "Q60", brainstorm: true, at: "2026-12-04T23:38:00Z", text: "the hunt?", answer: { at: "2026-12-04T23:39:00Z", text: ANSWER } } as never;
    const thread = renderToStaticMarkup(createElement(QuestionThread, { q, respond: noop }));
    expect(thread).toContain("Reply with one of these");
    const m = { key: "Q60-answer", from: "pm", at: "t", text: ANSWER, of: q } as never;
    const makes = renderToStaticMarkup(createElement(BrainstormMakes, { m, q, cardOf: () => undefined, onOpenIdea: noop, makeIdea: noop, makeTask: noop, makeStudy: noop }));
    expect(makes).toContain(">Make a task<");
    expect(makes).toMatch(/data-brainstorm-makes="Q60"/);
    expect(makes).toContain("border-t");
  });
  it("a plain question ending in Options keeps Make a task beside the Reply with letters", () => {
    const q = { id: "Q65", at: "t", text: "T51?", answer: { at: "t", text: ANSWER } } as never;
    const h = renderToStaticMarkup(createElement(QuestionActions, { q, onOpenIdea: noop, archive: noop, unarchive: noop, dismiss: noop, makeIdea: noop, makeTask: noop, makeStudy: noop, respond: async () => true }));
    expect(h).toContain("data-reply-letters");
    expect(h).toContain(">Make a task<");
  });
});

// T429 round 3 (D-T429opt): an option that still asks to make a task, on the live answer, is the thread's Make a task.
describe("an option asking to make a task presses Make a task (T429, D-T429opt)", () => {
  it("matches only an option that leads with making a task", () => {
    for (const t of ["Make the task for the study now, with the reference image to be added.", "make a task for it", "MAKE THE TASK", "Make it a task.", "Make it into a task", "Please make the task now", "  Make a task",
      "Make the task for the study now, with the reference image to be added.", "Make a task for the Bestiary page!", "Make the task now."])
      expect(asksToMakeTask(t), t).toBe(true);
    for (const t of [
      "Save the paper reference into the project first, then make the task.", // a step first: pressing must not skip it
      "Decide the reveal rule first, then make the task.", "Don't make a task yet", "Make an idea of it", "Save it for later",
      "Make a study first", "Make the tasks list shorter", "Remake the task", "Make taskbar icons bigger", "Task: make it",
      // round 4: an option that changes the task is a reply, not the action
      "Make the task smaller: drop step 3", "Make the task cover X", "Make the task cover the Bestiary page too",
      "Make a task, but drop step 3", "Make it a task without the shimmer", "Make the task bigger", "Make a task: split it in two",
    ]) expect(asksToMakeTask(t), t).toBe(false);
  });
  const OPTS = ["Make the task for the study now, with the reference image to be added.", "Save the paper reference into the project first, then make the task.", "Make a study instead."];
  it("on the live list, that row calls Make a task (no reply) and says so; the others still reply", () => {
    const respond = vi.fn(), make = vi.fn();
    const el = createElement(AnswerOptions, { options: OPTS, respond, task: { make } });
    const h = renderToStaticMarkup(el);
    expect(h).toMatch(/data-option-row="a"[^>]*data-makes-task/);
    expect(h).toContain('aria-label="Make a task (option a): Make the task');
    expect(h).toContain("data-option-makes-task");
    expect(h.match(/data-makes-task/g)).toHaveLength(1);
    const rows = pressables(el);
    rows[0].props.onClick();
    expect(make).toHaveBeenCalledTimes(1);
    expect(respond).not.toHaveBeenCalled();
    rows[1].props.onClick(); rows[2].props.onClick();
    expect(respond.mock.calls.map(c => c[0])).toEqual(["b. " + OPTS[1], "c. " + OPTS[2]]);
    expect(make).toHaveBeenCalledTimes(1);
  });
  it("the Reply with label covers only the reply rows; the action row sits above it, keeping its letter (round 4)", () => {
    const h = renderToStaticMarkup(createElement(AnswerOptions, { options: OPTS, respond: () => {}, task: { make: () => {} } }));
    const at = h.indexOf("data-reply-options");
    expect(h.indexOf('data-option-row="a"')).toBeLessThan(at);
    expect(h.slice(at)).not.toContain("data-makes-task");
    expect(h.slice(at)).toMatch(/data-option-row="b"[\s\S]*data-option-row="c"/);
    // no task option: everything under the label, as before
    const plain = renderToStaticMarkup(createElement(AnswerOptions, { options: OPTS.slice(1), respond: () => {}, task: { make: () => {} } }));
    expect(plain.indexOf("data-reply-options")).toBeLessThan(plain.indexOf('data-option-row="a"'));
  });
  it("while the task is being written the row is off and says Writing the task…", () => {
    const h = renderToStaticMarkup(createElement(AnswerOptions, { options: OPTS, respond: () => {}, task: { make: () => {}, writing: "task" } }));
    expect(h).toMatch(/aria-label="Make a task \(option a\)[^"]*" disabled=""/);
    expect(h).toContain("Writing the task…");
    // round 4: the word is what's being written, an idea or a study too
    for (const w of ["idea", "study"] as const) {
      const hw = renderToStaticMarkup(createElement(AnswerOptions, { options: OPTS, respond: () => {}, task: { make: () => {}, writing: w } }));
      expect(hw).toContain(`Writing the ${w}…`);
      expect(hw).not.toContain("Writing the task…");
    }
  });
  it("no handler, or an older answer: no task row", () => {
    expect(renderToStaticMarkup(createElement(AnswerOptions, { options: OPTS, respond: () => {} }))).not.toContain("data-makes-task");
    expect(renderToStaticMarkup(createElement(AnswerOptions, { options: OPTS, task: { make: () => {} } }))).not.toContain("data-makes-task");
  });
  it("the foot's letter for it presses Make a task, marked; the others reply", () => {
    const respond = vi.fn(), make = vi.fn();
    const el = createElement(AnswerLetters, { options: OPTS, respond, task: { make } });
    expect(renderToStaticMarkup(el)).toMatch(/data-letter="a" data-letter-makes-task/);
    const chips = pressables(el);
    chips[0].props.onClick();
    expect(make).toHaveBeenCalledTimes(1);
    chips[1].props.onClick();
    expect(respond).toHaveBeenLastCalledWith("b. " + OPTS[1]);
  });
  const ANSWER = "Study contents.\n\nOptions:\na. " + OPTS[0] + "\nb. " + OPTS[1];
  it("routing: a brainstorm makes from its last answer, a plain question from the thread, with the button's writing state", () => {
    const make = vi.fn();
    const bq = { id: "Q60", brainstorm: true, at: "t", text: "hunt?", answer: { at: "t", text: "x" }, thread: [{ id: "Q61", followUp: "Q60", at: "t", text: "y", answer: { at: "t", text: ANSWER } }] } as never;
    taskOptionOf(bq, make)!.make();
    expect(make).toHaveBeenLastCalledWith("Q61");
    expect(taskOptionOf(bq, make)!.writing).toBeUndefined();
    expect(taskOptionOf({ ...(bq as object), writingStudy: "t" } as never, make)!.writing).toBe("study");
    expect(taskOptionOf({ ...(bq as object), writing: "t" } as never, make)!.writing).toBe("idea");
    expect(taskOptionOf({ ...(bq as object), writingTask: "t" } as never, make)!.writing).toBe("task");
    const pq = { id: "Q65", at: "t", text: "T51?", answer: { at: "t", text: ANSWER } } as never;
    taskOptionOf(pq, make)!.make();
    expect(make).toHaveBeenLastCalledWith("Q65");
    expect(taskOptionOf(pq, make)!.writing).toBeUndefined();
    expect(taskOptionOf({ ...(pq as object), writingTask: "t" } as never, make)!.writing).toBe("task");
    expect(taskOptionOf(pq)).toBeUndefined();
  });
  it("in the thread and the foot: Q483's option a goes to the same Make a task the button uses", () => {
    const makeTask = vi.fn();
    const q = { id: "Q60", brainstorm: true, at: "t", text: "hunt?", answer: { at: "t", text: ANSWER } } as never;
    const thread = renderToStaticMarkup(createElement(QuestionThread, { q, respond: () => {}, makeTask }));
    expect(thread).toMatch(/data-option-row="a"[^>]*data-makes-task/);
    const noop = () => {};
    const el = createElement(QuestionActions, { q, onOpenIdea: noop, archive: noop, unarchive: noop, dismiss: noop, makeIdea: noop, makeTask, makeStudy: noop, respond: async () => true });
    expect(renderToStaticMarkup(el)).toContain("data-letter-makes-task");
    // the plain question's foot: its chip calls the same makeTask the Make a task button calls (no answer id)
    const pq = { id: "Q65", at: "t", text: "T51?", answer: { at: "t", text: ANSWER } } as never;
    const pel = createElement(QuestionActions, { q: pq, onOpenIdea: noop, archive: noop, unarchive: noop, dismiss: noop, makeIdea: noop, makeTask, makeStudy: noop, respond: async () => true });
    const presses = pressables(pel);
    presses.find(b => (b.props as Record<string, unknown>)["data-letter-makes-task"])!.props.onClick();
    expect(makeTask).toHaveBeenLastCalledWith();
    presses.find(b => text(b.props.children) === "Make a task")!.props.onClick();
    expect(makeTask).toHaveBeenLastCalledWith();
  });
});
