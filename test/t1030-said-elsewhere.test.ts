// @vitest-environment jsdom
// T1030: what was said about an idea on its cards, looks, decides and studies, as rows in its chat: in time order, a run in
// one place one row, each saying where and opening it, and nothing said twice. What is read is the server's
// (test/t1030-idea-discussion.test.ts).
import { act, createElement } from "../board/node_modules/react";
import { createRoot, type Root } from "../board/node_modules/react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ShapeContext } from "../board/src/ly1/shape/context";
import { IdeaChat, paneMessages, withSaid } from "../board/src/ly1/shape/IdeaChat";
import { TrackOpenContext } from "../board/src/ly1/shape/Track";
import chat from "../board/e2e/fixture/ideas-chat.json";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const ID = "Q925", at = (m: number) => `2026-12-08T09:${String(m).padStart(2, "0")}:00.000Z`;
const say = (m: number, place: string, id: string, text: string, more: Any = {}) => ({ at: at(m), place, id, title: `About ${id}`, who: "you", text, ...more });
let host: HTMLDivElement, root: Root, rows: Any[] = [];
const calls: unknown[][] = [];
beforeEach(() => {
  host = document.createElement("div"); document.body.append(host); root = createRoot(host); localStorage.clear(); calls.length = 0; rows = [];
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => ({ ok: true, id: ID, rows }) })));
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
const m = new Proxy({}, { get: () => () => Promise.resolve({ ok: true }) });
const $ = (sel: string) => document.querySelector<HTMLElement>(sel), $$ = (sel: string) => [...document.querySelectorAll<HTMLElement>(sel)];
const press = (el: HTMLElement | null) => act(async () => { el!.click(); });
/** The sample's idea with two turns, at 9:00 and 9:30, and `idea` on it. */
const board = (idea: Any = {}): Any => ({ ...chat,
  ideas: (chat as Any).ideas.map((i: Any) => (i.id === ID ? { ...i, events: [], summary: undefined, ...idea } : i)),
  questions: (chat as Any).questions.map((q: Any) => (q.id === ID ? { id: ID, at: at(0), text: "A rail that folds", brainstorm: true, read: true, answer: { at: at(1), text: "It can." }, thread: [{ id: "Q951", at: at(30), text: "And at 390?", followUp: ID, answer: { at: at(31), text: "There too." } }] } : q)) });
const draw = async (state: Any, opens = true) => {
  const shape: Any = { state, m, idea: state.ideas.find((i: Any) => i.id === ID), fresh: false, view: "idea", setView: () => {}, about: false, setAbout: () => {}, pickIdea: () => {}, open: (...a: unknown[]) => calls.push(["open", ...a]) };
  await act(async () => root.render(createElement(TrackOpenContext.Provider, { value: { opened: null, keyOf: () => undefined, opens: () => opens } as Any }, createElement(ShapeContext.Provider, { value: shape }, createElement(IdeaChat)))));
  await act(async () => {});
};
const order = () => $$(".chat-transcript [data-message-id], .chat-transcript [data-said], .chat-transcript [data-message=event]").map(e => e.dataset.messageId ?? (e.dataset.said ? `${e.dataset.said} ${e.dataset.saidId}` : e.textContent));

describe("what was said elsewhere, in the chat", () => {
  it("the four kinds stand in time order among the messages, each saying where", async () => {
    rows = [say(5, "card", "T6", "Can it fold?"), say(6, "card", "T6", "It can.", { who: "agent" }), say(10, "look", "L-T6a", "The corner is off"), say(40, "decide", "D-rail", "Narrow"), say(41, "study", "rail", "Refine: Bigger rows", { url: "/previews/rail/" })];
    await draw(board());
    expect(order()).toEqual([ID, `${ID}-answer`, "card T6", "look L-T6a", "Q951", "Q951-answer", "decide D-rail", "study rail"]);
    expect($$(".said-head p").map(e => e.textContent)).toEqual(["On the card T6 · About T6", "On the look L-T6a · About L-T6a", "Answering D-rail · About D-rail", "On the study About rail"]);
    expect($$("[data-said=card] strong").map(e => e.textContent)).toEqual(["You", "The card’s agent"]);
  });
  it("each opens its own place: the card's sheet, the look's and the decide's answer, the study's page", async () => {
    rows = [say(5, "card", "T6", "Can it fold?"), say(10, "look", "L-T6a", "The corner is off", { card: "T6" }), say(40, "decide", "D-rail", "Narrow", { rec: "Wide" }), say(41, "study", "rail", "Refine: Bigger rows", { url: "/previews/rail/" })];
    await draw(board());
    const go = (id: string) => $(`[data-said-id="${id}"] [data-said-open]`);
    await press(go("T6"));
    expect(calls).toEqual([["open", { kind: "card", id: "T6" }, true]]);
    await press(go("L-T6a"));
    expect($("[data-said-dialog=L-T6a]")!.textContent).toContain("The corner is off");
    await press($("[data-said-dialog=L-T6a] [data-said-card]"));
    expect(calls).toHaveLength(2);
    await press(go("D-rail"));
    expect($("[data-said-dialog=D-rail]")!.textContent).toMatch(/Narrow.*The PM recommendedWide/s);
    expect(go("rail")!.getAttribute("href")).toBe("/previews/rail/");
  });
  it("a card with nothing to open has no Open", async () => {
    rows = [say(5, "card", "T6", "Can it fold?")];
    await draw(board(), false);
    expect([$("[data-said=card]") && true, $("[data-said-open]")]).toEqual([true, null]);
  });
  it("a long run shows its newest two and the rest on a press; a long line its start, and all of it with More", async () => {
    rows = [1, 2, 3, 4].map(n => say(4 + n, "card", "T6", n === 4 ? "word ".repeat(100) + "end" : `Line ${n}`));
    await draw(board());
    expect($("[data-said-all]")!.textContent).toBe("Show 2 earlier");
    expect($$(".said-line")).toHaveLength(2);
    await press($("[data-said-all]"));
    expect($$(".said-line")).toHaveLength(4);
    expect($(".chat-said")!.textContent).not.toContain("end");
    await press($("[data-said-more]"));
    expect($(".chat-said")!.textContent).toContain("end");
  });
  it("the event that says the same words cut short gives way; with nothing read it stays", () => {
    const events = [{ at: "2026-12-08", text: "Decide: How wide — Nar…", item: "D-rail" }, { at: at(20), text: "Needs work: Bigger…", item: "study:rail" }, { at: "2026-12-08", text: "Look: The rail — Needs work: Bigger…", item: "L-T6b" }, { at: "2026-12-08", text: "Decide: Old one — Yes", item: "D-old" }];
    const s = board({ events }), list = paneMessages(s.ideas.find((i: Any) => i.id === ID), s.questions.find((q: Any) => q.id === ID));
    const said = withSaid(list, [say(20, "study", "rail", "Refine: Bigger rows", { look: "L-T6b" }), say(40, "decide", "D-rail", "Narrow")] as Any);
    expect(said.filter(x => x.event).map(x => x.text)).toEqual(["Decide: Old one — Yes"]);
    expect(withSaid(list, [])).toBe(list);
  });
  it("a turn still being answered stays last", () => {
    const s = board(), q = { ...s.questions.find((x: Any) => x.id === ID), thread: [{ id: "Q951", at: at(30), text: "And?", followUp: ID }] };
    const said = withSaid(paneMessages(s.ideas.find((i: Any) => i.id === ID), q), [say(40, "decide", "D-rail", "Narrow")] as Any);
    expect(said.at(-1)!.waiting).toBe(true);
    expect(said.at(-2)!.said).toHaveLength(1);
  });
});
