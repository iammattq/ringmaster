// @vitest-environment jsdom
// T933: rows drawn as buttons that did nothing. The options of a study's look had no handler in its dialog (they
// put their words in Refine's box there now, T1030), and an older answer's options in a chat had the box of ones you
// can press.
import { act, createElement, type ReactNode } from "../board/node_modules/react";
import { createRoot } from "../board/node_modules/react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ItemBody, type Item } from "../board/src/items";
import { ShapeContext, type ShapeValue } from "../board/src/ly1/shape/context";
import { carryIn, toPrototype } from "../board/src/ly1/shape/arriving";
import { AnswerList } from "../board/src/ly1/shape/StudyAnswers";
import type { Idea, Prototype } from "../core/types";
import { AnswerOptions, OptionList } from "../board/src/options";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLElement, root: ReturnType<typeof createRoot>;
beforeEach(() => { host = document.body.appendChild(document.createElement("div")); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });
const draw = (node: ReturnType<typeof createElement>) => act(async () => root.render(node));
const rows = () => [...host.querySelectorAll<HTMLElement>("[data-option-row] > *")];
/** Drawn as something to press: a border that shows, or a surface of its own. */
const boxed = (e: HTMLElement) => !/(^| )border-transparent( |$)/.test(e.className) || /surface-elevated/.test(e.className);

const OPTIONS = ["Use both new bridges", "Use the long bridge", "Use the short bridge", "Needs work"];
const l = { id: "L-T9", what: "Two bridges", link: "http://localhost:4790/bridges/", study: true, options: OPTIONS, rec: OPTIONS[0] };
const look = { kind: "look", id: "L-T9", title: "The new bridges", prototype: "Q3", l } as unknown as Item;
const prototype = { study: "bridges", title: "The new bridges", url: l.link, look: "L-T9" } as Prototype;

describe("a study's look with options of its own, in its dialog", () => {
  const answer = vi.fn(async (_: string) => true), giveVerdict = vi.fn(async (..._: unknown[]) => ({ ok: true })), pickIdea = vi.fn(), setOpen = vi.fn();
  const idea = { id: "Q3", prototype } as Idea;
  const shape = { state: { ideas: [idea], questions: [{ id: "Q3" }], project: { name: "p" } }, m: { setOpen, giveVerdict }, pickIdea } as unknown as ShapeValue;
  const within = (node: ReactNode) => draw(createElement(ShapeContext.Provider, { value: shape }, node));
  const page = (gone?: ReactNode) => within(createElement(ItemBody, { item: look, project: "p", answer, gone }));
  const box = () => host.querySelector<HTMLTextAreaElement>("[data-refine] textarea");
  const press = (e: Element | null | undefined) => act(async () => (e as HTMLElement).click());
  // (a way asked for is kept a moment after it's taken: the next test starts with another's)
  beforeEach(() => { localStorage.clear(); vi.clearAllMocks(); toPrototype("none"); });

  it("each option puts its words in Refine's box, right there, and nothing is sent", async () => {
    await page();
    expect(rows().map(r => r.tagName)).toEqual(OPTIONS.map(() => "BUTTON"));
    for (const i of [0, 1, 2]) {
      await press(rows()[i]);
      expect(box()?.value).toBe(OPTIONS[i]);
    }
    // a plain answer would close the look with no verdict
    for (const f of [answer, giveVerdict, pickIdea, setOpen]) expect(f).not.toHaveBeenCalled();
  });
  it("the words go with the answer given, and the dialog closes", async () => {
    await page();
    await press(rows()[1]);
    await press(host.querySelector("[data-verdict=approve]"));
    expect(giveVerdict.mock.calls).toEqual([["Q3", { look: "L-T9" }, "approve", "Use the long bridge", []]]);
    expect(setOpen.mock.calls).toEqual([[null]]);
  });
  it("Needs work opens the box with no words; the designer's own words are kept", async () => {
    await page();
    await press(rows()[3]);
    expect(box()?.value).toBe("");
    const of = OPTIONS;
    expect(carryIn("Thinner rails", { words: OPTIONS[0], of })).toBe(`Thinner rails\n\n${OPTIONS[0]}`);
    expect(carryIn("Thinner rails", { words: "", of })).toBe("Thinner rails");
    expect(carryIn(`Thinner rails\n\n${OPTIONS[0]}`, { words: OPTIONS[0], of })).toBe(`Thinner rails\n\n${OPTIONS[0]}`);
    expect(carryIn("Don't Use the long bridge yet", { words: OPTIONS[1], of })).toBe(`Don't Use the long bridge yet\n\n${OPTIONS[1]}`);
  });
  it("a second option takes the first one's place, beside the designer's words too; Needs work takes it out", async () => {
    const of = OPTIONS;
    expect(carryIn(`Thinner rails\n\n${OPTIONS[0]}`, { words: OPTIONS[1], of })).toBe(`Thinner rails\n\n${OPTIONS[1]}`);
    expect(carryIn(`${OPTIONS[0]}\n\nThinner rails`, { words: "", of })).toBe("Thinner rails");
    await page();
    await press(rows()[0]);
    await press(rows()[3]);
    expect(box()?.value).toBe("");
  });
  it("Needs work puts the cursor in the box, one already open too; an option leaves it alone", async () => {
    await page();
    await press(rows()[0]);
    expect(document.activeElement).not.toBe(box());
    await press(rows()[3]);
    expect(document.activeElement).toBe(box());
  });
  it("Go to its idea opens it at the study, on screen already or not, in a pane that is leaving too", async () => {
    const list = (key: string) => createElement(AnswerList, { key, idea, chat: true }), open = () => host.querySelector("[data-answer-list]")?.getAttribute("data-answer-list");
    await page();
    expect([...host.querySelectorAll("[data-dialog-actions] button")].map(b => b.textContent)).toEqual(["Approve", "Refine", "Discard", "Go to its idea"]);
    await press(host.querySelector("[data-to-idea]"));
    expect(pickIdea).toHaveBeenLastCalledWith("Q3", true);
    expect(setOpen).toHaveBeenLastCalledWith(null);
    await within(list("leaving"));
    expect(open()).toBe("open");
    await within(list("arriving"));
    expect(open()).toBe("open");
  });
  it("an answered look has no answers, and its options are plain lines", async () => {
    await page(createElement("p", null, "Answered"));
    expect(host.querySelectorAll("[data-dialog-actions] button")).toHaveLength(0);
    expect(rows().map(r => [r.tagName, boxed(r)])).toEqual(OPTIONS.map(() => ["DIV", false]));
  });
});

describe("options nobody can press aren't drawn as buttons", () => {
  it("an older answer's: no box; the newest answer's keep theirs", async () => {
    await draw(createElement(AnswerOptions, { options: ["One tile", "Two tiles"] }));
    expect(rows().map(r => [r.tagName, boxed(r)])).toEqual([["DIV", false], ["DIV", false]]);
    await draw(createElement(AnswerOptions, { options: ["One tile", "Two tiles"], respond: () => {} }));
    expect(rows().map(r => [r.tagName, boxed(r)])).toEqual([["BUTTON", true], ["BUTTON", true]]);
  });
  it("one already picked still shows as the choice made", async () => {
    await draw(createElement(OptionList, { options: ["One tile", "Two tiles"], picked: "Two tiles" }));
    expect(rows().map(boxed)).toEqual([false, true]);
  });
});
