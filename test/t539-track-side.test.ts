// @vitest-environment jsdom
// T868: "This idea" (board/src/ly1/shape/IdeaSide.tsx), in Levain's side panel: closed until its button is pressed,
// beside the chat on a computer and over it on a phone; what the idea started from, its conclusion, concept, reviews,
// studies, cards and releases. Everything the old track opened still opens.
import { act, createElement } from "../board/node_modules/react";
import { createRoot, type Root } from "../board/node_modules/react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ShapeContext, type ShapeValue } from "../board/src/ly1/shape/context";
import { ThisIdea, conclusionOf } from "../board/src/ly1/shape/IdeaSide";
import sample from "../board/e2e/fixture/ideas.json";
import track from "../board/e2e/fixture/ideas-track.json";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
let host: HTMLDivElement, root: Root;
beforeEach(() => { host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
const opened: unknown[] = [];
const draw = (state: Any, id: string, about = true, setAbout: (on: boolean) => void = () => {}) => act(async () => root.render(createElement(ShapeContext.Provider,
  { value: { state, m: {}, idea: state.ideas.find((i: Any) => i.id === id), about, setAbout, open: (t: unknown) => opened.push(t), view: "idea", setView: () => {} } as unknown as ShapeValue }, createElement(ThisIdea))));
const panel = () => document.querySelector<HTMLElement>("[data-side-panel]");
const parts = () => [...document.querySelectorAll<HTMLElement>("[data-idea-part]")].map(e => e.dataset.ideaPart);
const part = (p: string) => document.querySelector<HTMLElement>(`[data-idea-part=${p}]`);

describe("T868: This idea", () => {
  it("closed: nothing on the page; open: beside the chat on a computer, a dialog over it on a phone", async () => {
    await draw(sample, "Q712", false);
    expect(panel()).toBeNull();
    await draw(sample, "Q712");
    expect(panel()!.dataset.sidePanel).toBe("aside");
    await act(async () => root.unmount());
    root = createRoot(host);
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: !/min-width/.test(q), media: q, addEventListener() {}, removeEventListener() {} }));
    await draw(sample, "Q712");
    expect(panel()!.dataset.sidePanel).toBe("dialog");
  });
  it("its parts in the plan's order, only those the idea has", async () => {
    const order = ["started", "conclusion", "concept", "reviews", "studies", "cards", "releases"];
    for (const [s, id] of [[sample, "Q712"], [sample, "Q705"], [sample, "Q650"], [sample, "Q662"], [track, "Q804"], [track, "Q803"]] as [Any, string][]) {
      await draw(s, id);
      expect(parts()[0], id).toBe("started");
      expect(parts(), id).toEqual(order.filter(p => parts().includes(p)));
      // a chat the state no longer holds starts from its idea's title
      const words = s.questions.find((q: Any) => q.id === id)?.text ?? s.ideas.find((i: Any) => i.id === id).title;
      expect(part("started")!.textContent, id).toContain(words.split("\n")[0].slice(0, 40));
    }
    await draw(sample, "Q712");
    expect(parts()).toEqual(expect.arrayContaining(["concept", "reviews", "cards"]));
  });
  it("every item the old track had is here, and opens what it named", async () => {
    for (const [s, id] of [[sample, "Q712"], [sample, "Q715"], [sample, "Q705"], [track, "Q804"], [track, "Q803"], [track, "Q802"]] as [Any, string][]) {
      await draw(s, id);
      const idea = s.ideas.find((i: Any) => i.id === id);
      for (const [stage, items] of Object.entries(idea.track) as [string, Any[]][]) if (stage !== "Talk") for (const it of items) {
        const row = [...document.querySelectorAll<HTMLElement>("[data-idea-item]")].find(e => e.textContent!.includes(it.text) && (!it.line || e.textContent!.includes(it.line)));
        expect(row, `${id} ${stage} ${it.text} ${it.line}`).toBeTruthy();
      }
    }
    await draw(sample, "Q712");
    opened.length = 0;
    await act(async () => { part("concept")!.querySelector("button")!.click(); });
    expect(opened[0]).toMatchObject({ kind: "concept" });
  });
  it("a done idea says its conclusion", async () => {
    await draw(sample, "Q650");
    const idea = (sample as Any).ideas.find((i: Any) => i.id === "Q650");
    if (idea.reason) expect(part("conclusion")!.textContent).toContain(idea.reason);
  });
  it("a chat's own conclusion, as it is written; a dropped idea's reason and the board's own words are not one", async () => {
    const s = structuredClone(sample) as Any;
    s.questions.find((q: Any) => q.id === "Q712").conclusion = { text: "Light fades by **10%** a tile.", at: "2026-12-01T10:00:00.000Z" };
    await draw(s, "Q712");
    expect(part("conclusion")!.querySelector("strong")!.textContent).toBe("10%");
    await draw(s, "Q662");
    expect(part("conclusion")).toBeNull();
    expect(panel()!.querySelector("[data-badge]")!.textContent).toBe("Dropped: too slow to read");
    expect(conclusionOf({ state: "done", reason: "archived" })).toBe("");
    expect(conclusionOf({ state: "done", reason: "Ship the small one" })).toBe("Ship the small one");
    expect(conclusionOf({ state: "parked", reason: "waits for netcode" })).toBe("");
  });
  it("a study card is under Studies with its page, not under Cards; a card that only says it was made isn't said twice", async () => {
    const s = structuredClone(sample) as Any, idea = s.ideas.find((i: Any) => i.id === "Q712"), card = { kind: "card", id: "T900" };
    s.questions.find((q: Any) => q.id === "Q712").studies = ["T900"];
    s.studies = [{ name: "fades", title: "Four fades", card: "T900", at: "2026-12-01T10:00:00.000Z", path: "/x", url: "/previews/fades/" }];
    idea.cards = [...idea.cards, "T900"];
    idea.track.Cards = [...idea.track.Cards, { text: "T900 · Try four fades", open: card }];
    idea.track.Build = [...idea.track.Build, { text: "T900 · Try four fades", line: "eng1 · 4 min ago", open: card }];
    await draw(s, "Q712");
    expect(parts()).toEqual(["started", "concept", "reviews", "studies", "cards"]);
    expect([...part("studies")!.querySelectorAll<HTMLElement>("[data-idea-item]")].map(e => e.title)).toEqual(["T900 · Try four fades · eng1 · 4 min ago", "Four fades"]);
    expect(part("studies")!.querySelector("a")!.getAttribute("href")).toBe("/previews/fades/");
    expect(part("cards")!.textContent).not.toContain("T900");
  });
  it("Close closes it", async () => {
    const set: boolean[] = [];
    await draw(sample, "Q712", true, on => set.push(on));
    await act(async () => { panel()!.querySelector<HTMLElement>("button[aria-label*=lose]")!.click(); });
    expect(set).toEqual([false]);
  });
});
