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
import { QuestionActions } from "../board/src/ly1/QuestionActions";
import { QuestionThread } from "../board/src/ly1/QuestionThread";
import { AnswerLetters, AnswerOptions, LetterButtons, OptionList, letterOf, optionReply, parseOptions } from "../board/src/options";

/** Every element under a node, components called (they hold no hooks), depth first. */
function walk(node: ReactNode, out: ReactElement[] = []): ReactElement[] {
  if (Array.isArray(node)) { node.forEach(n => walk(n, out)); return out; }
  if (!isValidElement(node)) return out;
  const el = node as ReactElement<{ children?: ReactNode }>;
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
    expect(h).toContain('aria-label="Option b: Drop it"');
    expect(thread(q())).not.toContain('aria-label="Option b');
    // an earlier answer in a thread keeps its list, read only
    const two = thread(q({ thread: [{ id: "Q4", at: "2026-11-26T10:02:00Z", text: "b. Drop it", answer: { at: "2026-11-26T10:03:00Z", text: "Dropped in the plan." } }] }), noop);
    expect(two.match(/data-option-row/g)).toHaveLength(2);
    expect(two).not.toContain('aria-label="Option b');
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
