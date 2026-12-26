// @vitest-environment jsdom
// T982: an idea whose badge says a look or decide needs the designer shows that item when it is opened: a study look with
// its page listed (its prototype's card), one whose page isn't, an ordinary look, and a decide; its chat folded or not.
import { act, createElement } from "../board/node_modules/react";
import { createRoot, type Root } from "../board/node_modules/react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ideasOf } from "../core/board/ideas.mjs";
import { prototypeThere } from "../board/src/ly1/shape/arriving";
import { ShapeContext, type ShapeValue } from "../board/src/ly1/shape/context";
import { IdeaChat } from "../board/src/ly1/shape/IdeaChat";
import { TrackOpenContext, type TrackOpen } from "../board/src/ly1/shape/Track";
import { useBoardModel } from "../board/src/model";
import chat from "../board/e2e/fixture/ideas-chat.json";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
let host: HTMLDivElement, root: Root;
beforeEach(() => { host = document.createElement("div"); document.body.append(host); root = createRoot(host); localStorage.clear(); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

const T0 = Date.parse("2026-12-24T12:00:00.000Z"), ago = (min: number) => new Date(T0 - min * 60_000).toISOString();
const link = "http://localhost:4790/add-computer/";
const LISTED = { studies: [{ name: "add-computer", title: "Add a computer", card: "T5", at: ago(30), path: "/p", url: link }] };
const study = { id: "L-T5", study: true, title: "Add a computer", what: "see it", link, asked: ago(20) };
const KINDS: Record<string, { kind: "look" | "decide"; id: string; title: string; parts: Any }> = {
  "a study look, its page listed": { kind: "look", id: "L-T5", title: "Add a computer", parts: { ...LISTED, queue: { look: [study], decide: [] } } },
  "a study look, its page not listed": { kind: "look", id: "L-T5", title: "Add a computer", parts: { queue: { look: [study], decide: [] } } },
  "an ordinary look": { kind: "look", id: "L-T5", title: "The Computers page", parts: { queue: { look: [{ id: "L-T5", title: "The Computers page", what: "as built", branch: "feature/t5-computers", verifiedAt: ago(20) }], decide: [] } } },
  "a decide": { kind: "decide", id: "D-T5", title: "Drop the network scan?", parts: { queue: { look: [], decide: [{ id: "D-T5", title: "Drop the network scan?", q: "Drop it?", options: ["Drop it", "Keep it"], asked: ago(20) }] } } },
};
const question = { id: "Q1", at: ago(90), text: "Add other computers?", brainstorm: true, tasks: ["T5"], read: ago(1), answer: { at: ago(10), text: "Yes, by its name." } };
const parts = (more: Any = {}) => ({ questions: [question], taken: [{ id: "T5", text: "Add computer", at: ago(80), question: "Q1" }], progress: { stages: { T5: { stage: "you", who: "eng2" } } }, ...more });
const read = (more: Any = {}) => ideasOf(parts(more) as Any, T0).ideas.find(i => i.id === "Q1")!;
const FOLDED = { summaries: { Q1: { at: ago(5), upTo: ago(10), summary: "Adding a computer.", decisions: [], topics: [] } } };

describe("the idea says which item its badge counts", () => {
  it.each(Object.entries(KINDS))("%s", (_, { kind, id, title, parts: p }) => {
    expect(read(p)).toMatchObject({ badge: kind === "look" ? "Needs you: a look" : "Needs you: a decide", you: true, needs: { kind, id, title } });
    expect(read({ ...p, answers: { [id]: "Good" } }).needs).toBeUndefined();
  });
  it("a study posted again before its first look is answered: the newest, whose card has the verdict; then the first", () => {
    const again = { ...LISTED, queue: { look: [study, { ...study, id: "L-T5-2", title: "Add a computer, round 2", asked: ago(5) }], decide: [] } };
    const idea = read(again);
    expect(idea.prototype!.look).toBe("L-T5-2");
    expect(idea.needs).toEqual({ kind: "look", id: "L-T5-2", title: "Add a computer, round 2" });
    expect(read({ ...again, answers: { "L-T5-2": "Good" } })).toMatchObject({ you: true, needs: { id: "L-T5" }, prototype: { look: "L-T5" } });
  });
  it("an ordinary look asked before a study's is the one its badge counts, not the card's", () => {
    const both = { ...LISTED, queue: { look: [KINDS["an ordinary look"].parts.queue.look[0], { ...study, id: "L-T5-2" }], decide: [] } };
    expect(read(both)).toMatchObject({ needs: { id: "L-T5" }, prototype: { look: "L-T5-2" } });
  });
  it("none with nothing waiting, and none on a Parked idea, which has no badge", () => {
    expect(read().needs).toBeUndefined();
    const parked = read({ ...KINDS["an ordinary look"].parts, marks: { Q1: { parked: { at: ago(1), reason: "later" } } } });
    expect(parked.state).toBe("parked");
    expect(parked.badge).toBeUndefined();
    expect(parked.needs).toBeUndefined();
  });
});

const page = async (more: Any, opens = true) => {
  const idea = read(more), open = vi.fn();
  const state = { ...chat, ...parts(more), ideas: [idea] } as Any;
  const Page = () => {
    const m = useBoardModel({ act: async () => ({ ok: true }), tell: async () => ({ ok: true }) } as Any, state, null);
    const value = { state, m, idea, fresh: false, view: "idea", setView: () => {}, about: false, setAbout: () => {}, pickIdea: () => {}, newIdea: () => {}, newTask: () => {}, open } as unknown as ShapeValue;
    const track = { opened: null, keyOf: () => undefined, opens: () => opens } as TrackOpen;
    return createElement(TrackOpenContext.Provider, { value: track }, createElement(ShapeContext.Provider, { value }, createElement(IdeaChat)));
  };
  await act(async () => root.render(createElement(Page)));
  return open;
};
const bar = () => document.querySelector<HTMLElement>("[data-chat-foot] [data-needs-you]");

describe("the opened idea", () => {
  for (const [name, { kind, id, title, parts: p }] of Object.entries(KINDS)) for (const folded of [false, true]) it(`${name}${folded ? ", its chat folded" : ""}: a bar over the reply box opens it`, async () => {
    const open = await page({ ...p, ...(folded ? FOLDED : {}) });
    expect(!!document.querySelector("[data-chat-fold]")).toBe(folded);
    expect(bar()!.textContent).toContain(kind === "look" ? "Look needs you" : "Decide needs you");
    expect(bar()!.textContent).toContain(title);
    const card = vi.fn(), undo = prototypeThere("Q1", card);
    await act(async () => bar()!.querySelector("button")!.click());
    undo();
    // a prototype's verdict is given on its card only; any other item is answered in its own dialog
    if (name === "a study look, its page listed") { expect(card).toHaveBeenCalledOnce(); expect(open).not.toHaveBeenCalled(); expect(document.querySelectorAll("[data-prototype-card] [data-verdict]")).toHaveLength(4); }
    else { expect(open).toHaveBeenCalledWith({ kind, id }, true); expect(card).not.toHaveBeenCalled(); }
  });
  it("no bar with nothing waiting, nor for an item just answered, which Your work no longer has", async () => {
    await page({});
    expect(bar()).toBeNull();
    await page(KINDS["a decide"].parts, false);
    expect(bar()).toBeNull();
  });
});
