// @vitest-environment jsdom
// T541 (D-T541homes2): what the old board did that the new one now does in the idea's chat.
// (b) a study's line in its chat's foot. Its outcomes are the prototype card's verdicts, and New task and New brainstorm
//     its menu's (T872, test/t538-idea-chat-prototype.test.ts).
// (c) a Parked idea's bar: Pick up alone (T868).
// (a), Decided (Done) in Park's dialog, is asked for in the chat (T858); the dialog is gone (T872).
// The pictures of each are in the look (board/e2e/t541-homes-capture.mjs, on the PC).
import { act, createElement } from "../board/node_modules/react";
import { createRoot, type Root } from "../board/node_modules/react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { draftKey } from "../core/board/reload.mjs";
import { ShapeContext, type ShapeValue } from "../board/src/ly1/shape/context";
import { draftId, IdeaChat } from "../board/src/ly1/shape/IdeaChat";
import { studyLine, studyOf } from "../board/src/ly1/shape/PrototypeCard";
import { apply } from "../board/src/apply.mjs";
import { addToDraft } from "../board/src/update";
import chat from "../board/e2e/fixture/ideas-chat.json";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement, root: Root;
beforeEach(() => { host = document.createElement("div"); document.body.append(host); root = createRoot(host); localStorage.clear(); calls.length = 0; });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const ideaOf = (s: Any, id: string) => s.ideas.find((i: Any) => i.id === id);
const calls: unknown[][] = [];
const m = new Proxy({}, { get: (_, name) => (...a: unknown[]) => { calls.push([name, ...a]); return Promise.resolve(true); } });
const value = (state: Any, id: string, over: Partial<ShapeValue> = {}) => ({ state, m, idea: ideaOf(state, id), fresh: false, view: "idea", setView: () => {}, pickIdea: () => {},
  newIdea: (t?: string) => calls.push(["newIdea", t]), newTask: (t: string) => calls.push(["newTask", t]), open: () => {}, ...over }) as unknown as ShapeValue;
const draw = (v: ShapeValue) => act(async () => root.render(createElement(ShapeContext.Provider, { value: v }, createElement(IdeaChat))));
const $ = (sel: string) => document.querySelector<HTMLElement>(sel);
const $$ = (sel: string) => [...document.querySelectorAll<HTMLElement>(sel)];
describe("(b) a study's line", () => {
  it("an open study: its note and round, Pick up, and the box whose first message starts its chat (T1030)", async () => {
    await draw(value(chat, "study:wire-colours"));
    expect($("[data-study-line]")!.textContent).toBe("Study: B reads best at night · Round 2");
    expect($$("[data-chat-rest] button").map(b => b.textContent)).toEqual(["Pick up"]);
    const box = $("[data-chat-composer=note] textarea") as HTMLTextAreaElement;
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box, "in blue?"); box.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => { box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
    expect(calls.at(-1)!.slice(0, 3)).toEqual(["talkOnNote", "study:wire-colours", "in blue?"]);
  });
  it("an Active one, its card open: the same line (T1024); its build has it too; a fix on a dropped one has no chat and no box", async () => {
    const as = (over: Any) => ({ ...chat, ideas: chat.ideas.map((i: Any) => (i.id === "study:wire-colours" ? { ...i, state: "active", badge: "Building", ...over } : i)) });
    await draw(value(as({}), "study:wire-colours"));
    expect($("[data-chat-rest]")!.textContent).toBe("Study: B reads best at night · Round 2");
    expect($$("[data-chat-rest] button")).toEqual([]);
    await draw(value(as({ reason: undefined }), "study:wire-colours"));
    expect($("[data-chat-rest]")!.textContent).toBe("An open study · Round 2");
    await draw(value(as({ prototype: { verdict: { how: "proceed" } } }), "study:wire-colours"));
    expect($("[data-chat-rest]")!.textContent).toBe("Study: B reads best at night · Round 2");
    expect($("[data-chat-composer=note]")).not.toBeNull();
    await draw(value(as({ dropped: true, reason: "not needed" }), "study:wire-colours"));
    expect($("[data-chat-rest]")!.textContent).toBe("This feature has no chat to respond to.");
    expect($("[data-chat-composer]")).toBeNull();
  });
  it("a decided study: what was decided", async () => {
    await draw(value(chat, "study:pool-shapes"));
    expect($("[data-study-line]")!.textContent).toBe("Went ahead: round pools");
  });
  it("where the board lists it, and its line on a dropped one", () => {
    expect(studyOf(chat as Any, ideaOf(chat, "study:wire-colours"))).toMatchObject({ open: true, study: { name: "wire-colours" } });
    expect(studyOf(chat as Any, ideaOf(chat, "study:pool-shapes"))).toMatchObject({ open: false });
    expect(studyLine({ ...ideaOf(chat, "study:pool-shapes"), dropped: true, reason: "not needed" })).toBe("Dropped: not needed");
  });
  it("New brainstorm's line goes into New's draft once", () => {
    const key = draftKey("ideas-chat", draftId());
    addToDraft("ideas-chat", draftId(), "From the study “A”: ");
    addToDraft("ideas-chat", draftId(), "From the study “A”: ");
    expect(localStorage.getItem(key)).toBe("From the study “A”: ");
    localStorage.setItem(key, "my words");
    addToDraft("ideas-chat", draftId(), "From the study “A”: ");
    expect(localStorage.getItem(key)).toBe("my words\n\nFrom the study “A”: ");
  });
});

describe("(c) a Parked idea: Pick up alone (T868: dropping it is asked for)", () => {
  for (const id of ["Q910", "T640"]) it(`${id}: Pick up, no Drop, and its box`, async () => {
    await draw(value(chat, id));
    expect($$("[data-chat-rest] button").map(b => b.textContent)).toEqual(["Pick up"]);
    expect($("[data-chat-composer]")).not.toBeNull();
  });
  it("an old page's drop of a parked idea is refused (T1028)", () => {
    const put = (how: string, reason: string) => (apply as Any)(chat, { kind: "idea-park", id: "T640", how, reason }).error;
    expect(put("no", "not this game")).toMatch(/deletes for good, so it asks first/);
    expect(put("later", "again")).toBe("T640 is parked already");
  });
});
