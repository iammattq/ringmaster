// @vitest-environment jsdom
// T909, the page: an idea being built stays in the Ideas list with its count; built, its row has Reviewed, which takes it
// off the list at once; Change on its prototype's card brings it back. The board's own model over apply.mjs, as on the page.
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
const building = withIdea({ badge: "Building · 2 of 5 landed", build: { landed: 2, total: 5, cards: CARDS }, prototype: given({ locked: "The PM has started" }) });
const built = withIdea({ badge: "Built: review it", you: true, build: { landed: 5, total: 5, cards: CARDS }, prototype: given({ locked: "The PM has started" }) });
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
  it("an idea being built: its count, and no Reviewed yet", async () => {
    await page(building);
    expect(row()!.querySelector("[data-badge]")!.textContent).toBe("Building · 2 of 5 landed");
    expect($("[data-idea-reviewed]")).toBeNull();
  });
  it("built: first in the list, with Reviewed, which takes it off in one press; Change brings it back", async () => {
    const sent = await page(built);
    expect(document.querySelector("[data-ideas=active] [data-id]")!.getAttribute("data-id")).toBe(ID);
    expect(row()!.textContent).toContain("Built: review it");
    expect(document.querySelectorAll("[data-idea-reviewed]")).toHaveLength(1);
    await press("[data-idea-reviewed]");
    expect(sent).toEqual([{ kind: "idea-reviewed", id: ID, build: BUILD, key: expect.stringMatching(/^[\w-]{8,64}$/) }]);
    expect(row()).toBeNull();
    expect($("[data-verdict-reviewed]")!.textContent).toBe("Built and reviewed");
    await press("[data-verdict-change]");
    expect(sent.at(-1)).toEqual({ kind: "idea-change", id: ID, reviewed: sent[0].key });
    expect(row()!.textContent).toContain("Built: review it");
  });
});

describe("the page's copy of the board (apply.mjs)", () => {
  const of = (s: Any) => s.ideas.find((i: Any) => i.id === ID);
  it("Proceed keeps the idea Active with its queued cards counted, and Change puts it back", () => {
    const was = withIdea({ cards: ["T90"], prototype: { study: "hum", title: "Hum", url: "u", look: "S31" } }, { queue: { ...chat.queue, look: [{ id: "S31", at: "", what: "Hum", link: "u", study: true }] }, next: [{ id: "T90", text: "Hum" }, { id: "T91", text: "Other" }] });
    const { state } = apply(was, { kind: "idea-verdict", id: ID, look: "S31", verdict: "proceed" } as Any) as Any;
    expect(of(state)).toMatchObject({ state: "active", badge: "Building · 0 of 1 landed", build: { landed: 0, total: 1, cards: ["T90"] } });
    expect(of((apply(state, { kind: "idea-change", id: ID } as Any) as Any).state)).toMatchObject({ state: "active", badge: "Talking" });
  });
  it("a verdict on a later look keeps the build, and Reviewed then leaves the idea where that verdict put it", () => {
    const look = { queue: { ...chat.queue, look: [{ id: "S31", at: "", what: "Hum", link: "u", study: true }] }, next: [{ id: "T95", text: "Hum" }, { id: "T96", text: "Hum" }] };
    const more = (landed: number) => ({ cards: [...CARDS, "T96"], build: { landed, total: 5, cards: CARDS }, prototype: { ...given({}), look: "S31" } });
    const give = (verdict: string, landed = 2, text = "Why") => (apply(withIdea(more(landed), look), { kind: "idea-verdict", id: ID, look: "S31", verdict, text } as Any) as Any).state;
    expect(of(give("proceed"))).toMatchObject({ state: "active", badge: "Building · 2 of 6 landed", build: { cards: [...CARDS, "T96"] } });
    // T95 was still queued: a Park or a Drop takes it out of the count, a Refine doesn't
    for (const how of ["park", "drop"]) expect(of(give(how))).toMatchObject({ state: "active", badge: "Building · 2 of 4 landed" });
    expect(of(give("refine"))).toMatchObject({ state: "active", badge: "Building · 2 of 5 landed" });
    const after = (how: string) => { const s = give(how, 4), i = of(s); expect(i.badge).toBe("Built: review it"); return of((apply(s, { kind: "idea-reviewed", id: ID, build: { at: i.prototype.verdict.at, cards: i.build.cards }, key: "press-1" } as Any) as Any).state); };
    expect(after("park")).toMatchObject({ state: "parked", reason: "Why" });
    expect(after("drop")).toMatchObject({ state: "done", dropped: true, reason: "Why" });
  });
  it("a study's idea with no card can be Reviewed, a chat's can't", () => {
    const none = (from: string) => withIdea({ from, build: { landed: 0, total: 0, cards: [] }, prototype: given({}) });
    const go = (from: string) => apply(none(from), { kind: "idea-reviewed", id: ID, build: { ...BUILD, cards: [] }, key: "press-1" } as Any) as Any;
    expect(of(go("study").state)).toMatchObject({ state: "done", reason: "reviewed" });
    expect(go("brainstorm").error).toBe(`${ID} isn't built yet: it has no cards`);
  });
  it("Reviewed is refused as the server refuses it", () => {
    const say = (s: Any, id = ID, build = BUILD) => (apply(s, { kind: "idea-reviewed", id, build } as Any) as Any).error;
    expect(say(building)).toBe(`${ID} isn't built yet: 2 of 5 landed`);
    expect(say(chat)).toBe(`Nothing is being built for ${ID}`);
    expect(say(built, ID, { ...BUILD, cards: ["T90", ...CARDS.slice(1)] })).toBe(`${ID}'s build has changed since: 5 landed now, look again`);
    expect(say(built, "Q1")).toBe("no idea Q1 on this board");
    expect(say((apply(built, { kind: "idea-reviewed", id: ID, build: BUILD } as Any) as Any).state)).toBe(`${ID} is reviewed already`);
    expect((apply(built, { kind: "idea-change", id: ID, reviewed: "press-1" } as Any) as Any).error).toBe(`${ID} has changed since: look again`);
  });
});
