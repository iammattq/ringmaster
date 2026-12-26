// @vitest-environment jsdom
// T933: rows drawn as buttons that did nothing. The options of a prototype's look had no handler in its dialog (they
// take their words to its card now, where its verdict is given), and an older answer's options in a chat had the
// box of ones you can press.
import { act, createElement, type ReactNode } from "../board/node_modules/react";
import { createRoot } from "../board/node_modules/react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ItemBody, type Item } from "../board/src/items";
import { ShapeContext, type ShapeValue } from "../board/src/ly1/shape/context";
import { carryIn, toPrototype } from "../board/src/ly1/shape/arriving";
import { PrototypeCard } from "../board/src/ly1/shape/PrototypeCard";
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

describe("a prototype's look with options of its own, in its dialog", () => {
  const answer = vi.fn(async (_: string) => true), giveVerdict = vi.fn(async (..._: unknown[]) => ({ ok: true })), pickIdea = vi.fn(), setOpen = vi.fn();
  const shape = { state: { ideas: [] }, m: { setOpen, giveVerdict }, pickIdea } as unknown as ShapeValue;
  /** The dialog, and beside it the card its options lead to. */
  const page = (card = true, gone?: ReactNode) => draw(createElement(ShapeContext.Provider, { value: shape },
    createElement(ItemBody, { item: look, project: "p", answer, gone }), card && createElement(PrototypeCard, { idea: { id: "Q3" } as Idea, prototype, project: "p" })));
  const box = () => host.querySelector<HTMLTextAreaElement>("[data-refine] textarea");
  const press = (e: Element | null | undefined) => act(async () => (e as HTMLElement).click());
  // (a way asked for is kept a moment after it's taken: the next test starts with another's)
  beforeEach(() => { localStorage.clear(); vi.clearAllMocks(); toPrototype("none"); });

  it("each option opens its card with that option's words in the box, and nothing is sent", async () => {
    await page();
    expect(rows().map(r => r.tagName)).toEqual(OPTIONS.map(() => "BUTTON"));
    for (const i of [0, 1, 2]) {
      await press(rows()[i]);
      expect(box()?.value).toBe(OPTIONS[i]);
    }
    expect(pickIdea).toHaveBeenLastCalledWith("Q3", true);
    expect(setOpen).toHaveBeenLastCalledWith(null);
    // a plain answer would close the look, and its card's verdict would go with it
    expect(answer).not.toHaveBeenCalled();
    expect(giveVerdict).not.toHaveBeenCalled();
  });
  it("the words go with the verdict given on the card", async () => {
    await page();
    await press(rows()[1]);
    await press(host.querySelector("[data-verdict=proceed]"));
    expect(giveVerdict.mock.calls).toEqual([["Q3", "L-T9", "proceed", "Use the long bridge", []]]);
  });
  it("a card that isn't on screen yet has them once it is", async () => {
    await page(false);
    await press(rows()[1]);
    await page();
    expect(box()?.value).toBe("Use the long bridge");
  });
  it("another idea was up: the pane leaving draws the card too, and the one that stays still has them", async () => {
    const card = (key: string) => createElement(PrototypeCard, { key, idea: { id: "Q3" } as Idea, prototype, project: "p" });
    await page(false);
    await press(rows()[1]);
    await draw(createElement(ShapeContext.Provider, { value: shape }, card("leaving")));
    await draw(createElement(ShapeContext.Provider, { value: shape }, card("arriving")));
    expect(box()?.value).toBe("Use the long bridge");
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
  it("Needs work puts the cursor in the box, one already open too", async () => {
    host.dataset.pane = "chat"; // the card only moves the focus inside its chat
    await page();
    await press(rows()[0]);
    await press(rows()[3]);
    await act(async () => { await new Promise(r => setTimeout(r, 400)); });
    expect(document.activeElement).toBe(box());
  });
  it("keeps the way to its card; an answered look's options are plain lines", async () => {
    await page(false);
    expect([...host.querySelectorAll("[data-dialog-actions] button")].map(b => b.textContent)).toEqual(["Go to its card"]);
    await page(false, createElement("p", null, "Answered"));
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
