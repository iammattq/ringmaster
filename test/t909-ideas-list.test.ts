// @vitest-environment jsdom
// T909, the page: an idea being built stays in the Ideas list with its count; shipped, its row has Done, which takes it out
// of Active at once (T1027). The board's own model over apply.mjs, as on the page.
import { act, createElement, Fragment, useState } from "../board/node_modules/react";
import { createRoot, type Root } from "../board/node_modules/react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { apply } from "../board/src/apply.mjs";
import { ShapeContext, type ShapeValue } from "../board/src/ly1/shape/context";
import { IdeaChat } from "../board/src/ly1/shape/IdeaChat";
import { IdeasList } from "../board/src/ly1/shape/IdeasList";
import { useBoardModel } from "../board/src/model";
import chat from "../board/e2e/fixture/ideas-chat.json";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
let host: HTMLDivElement, root: Root;
beforeEach(() => { host = document.createElement("div"); document.body.append(host); root = createRoot(host); localStorage.clear(); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

const ID = "Q930", CARDS = ["T91", "T92", "T93", "T94", "T95"], BUILD = { at: "2026-12-07T14:00:00.000Z", cards: CARDS };
const given = (verdict: Any) => ({ study: "hum", title: "Hum: three pitches", url: "http://localhost:4790/hum/", verdict: { how: "proceed", at: "2026-12-07T14:00:00.000Z", ...verdict } });
const withIdea = (more: Any, rest: Any = {}) => ({ ...chat, ...rest, ideas: chat.ideas.map((i: Any) => (i.id === ID ? { ...i, ...more } : i)) }) as Any;
const building = withIdea({ badge: "Building 2 of 5", build: { landed: 2, total: 5, cards: CARDS }, prototype: given({ locked: "The PM has started" }) });
const built = withIdea({ badge: "Shipped, 5 tasks", build: { landed: 5, total: 5, cards: CARDS }, prototype: given({ locked: "The PM has started" }) });
const $ = (sel: string) => document.querySelector<HTMLElement>(sel);
const row = () => $(`[data-ideas=active] [data-id="${ID}"]`);

/** The list and the idea's chat over `state`, each action taken at once as the page shows it; `sent` the actions. */
const page = async (state: Any) => {
  const sent: Any[] = [];
  const Page = () => {
    const [s, set] = useState<Any>(state);
    const take = async (a: Any, now?: (s: Any) => Any) => { sent.push(a); if (now) set(now); return { ok: true }; };
    const m = useBoardModel({ act: take, tell: take } as Any, s, null);
    const value = { state: s, m, idea: s.ideas.find((i: Any) => i.id === ID), fresh: false, view: "idea", setView: () => {}, about: false, setAbout: () => {}, pickIdea: () => {}, newIdea: () => {}, newTask: () => {}, open: () => {} } as unknown as ShapeValue;
    return createElement(ShapeContext.Provider, { value }, createElement(Fragment, null, createElement(IdeasList), createElement(IdeaChat)));
  };
  await act(async () => root.render(createElement(Page)));
  return sent;
};
const press = (sel: string) => act(async () => $(sel)!.click());

describe("the Ideas list", () => {
  it("an idea being built: its count, and no Done on its row yet", async () => {
    await page(building);
    expect(row()!.querySelector("[data-badge]")!.textContent).toBe("Building 2 of 5");
    expect($("[data-idea-done]")).toBeNull();
  });
  it("shipped: Active still, with Done on its row, which puts it in Done in one press", async () => {
    const sent = await page(built);
    expect(row()!.textContent).toContain("Shipped, 5 tasks");
    expect(document.querySelectorAll("[data-idea-done]")).toHaveLength(1);
    await press("[data-idea-done]");
    expect(sent).toEqual([{ kind: "idea-done", id: ID }]);
    expect(row()).toBeNull();
  });
});

describe("the page's copy of the board (apply.mjs)", () => {
  const of = (s: Any) => s.ideas.find((i: Any) => i.id === ID);
  it("Proceed keeps the idea Active with its queued cards counted, and Change puts it back", () => {
    const was = withIdea({ cards: ["T90"], prototype: { study: "hum", title: "Hum", url: "u", look: "S31" } }, { queue: { ...chat.queue, look: [{ id: "S31", at: "", what: "Hum", link: "u", study: true }] }, next: [{ id: "T90", text: "Hum" }, { id: "T91", text: "Other" }] });
    const { state } = apply(was, { kind: "idea-verdict", id: ID, look: "S31", verdict: "proceed" } as Any) as Any;
    expect(of(state)).toMatchObject({ state: "active", badge: "Building 0 of 1", build: { landed: 0, total: 1, cards: ["T90"] } });
    expect(of((apply(state, { kind: "idea-change", id: ID } as Any) as Any).state)).toMatchObject({ state: "active", badge: "Talking" });
  });
  it("a verdict on a later look keeps the build", () => {
    const look = { queue: { ...chat.queue, look: [{ id: "S31", at: "", what: "Hum", link: "u", study: true }] }, next: [{ id: "T95", text: "Hum" }, { id: "T96", text: "Hum" }] };
    const more = { cards: [...CARDS, "T96"], build: { landed: 2, total: 5, cards: CARDS }, prototype: { ...given({}), look: "S31" } };
    const give = (verdict: string) => (apply(withIdea(more, look), { kind: "idea-verdict", id: ID, look: "S31", verdict, text: "Why" } as Any) as Any).state;
    expect(of(give("proceed"))).toMatchObject({ state: "active", badge: "Building 2 of 6", build: { cards: [...CARDS, "T96"] } });
    expect(of(give("refine"))).toMatchObject({ state: "active", badge: "Round 2 being made" });
    expect(of(give("park"))).toMatchObject({ state: "parked" });
  });
  it("Done takes an idea wherever it stands, and an old page's Reviewed is Done (T1027)", () => {
    for (const s of [building, built, chat as Any, withIdea({ state: "parked" })]) for (const a of [{ kind: "idea-done", id: ID }, { kind: "idea-reviewed", id: ID, build: BUILD, key: "press-1" }]) {
      const r = apply(s, a as Any) as Any;
      expect(r.error).toBeUndefined();
      expect(of(r.state)).toMatchObject({ state: "done" });
    }
    expect((apply(built, { kind: "idea-done", id: "Q1" } as Any) as Any).error).toBe("no idea Q1 on this board");
  });
});
