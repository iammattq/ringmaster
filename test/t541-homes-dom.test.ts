// @vitest-environment jsdom
// T541 (D-T541homes2): what the old board did that the new one now does in the idea's chat.
// (a) Park's third choice, Decided (Done): an open Brainstorm's Close with conclusion, prefilled from the response marked
//     Use as conclusion (under each of the designer's responses).
// (b) a study's bar: Go ahead, Needs work and Drop on an open study; New task and New brainstorm on any, the study named
//     and linked in the draft.
// (c) Drop beside Pick up on a Parked idea's bar, opening Park's No alone.
// The pictures of each are in the look (board/e2e/t541-homes-capture.mjs, on the PC).
import { act, createElement } from "../board/node_modules/react";
import { createRoot, type Root } from "../board/node_modules/react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { draftKey } from "../core/board/reload.mjs";
import { ShapeContext, type ShapeValue } from "../board/src/ly1/shape/context";
import { draftId, IdeaChat } from "../board/src/ly1/shape/IdeaChat";
import { canDecide, parkAction, parkButton, parkRefusal } from "../board/src/ly1/shape/ParkDialog";
import { studyLine, studyOf } from "../board/src/ly1/shape/StudyBar";
import { addToDraft } from "../board/src/update";
import chat from "../board/e2e/fixture/ideas-chat.json";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement, root: Root;
beforeEach(() => { host = document.createElement("div"); document.body.append(host); root = createRoot(host); localStorage.clear(); calls.length = 0; });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const ideaOf = (s: Any, id: string) => s.ideas.find((i: Any) => i.id === id);
const calls: unknown[][] = [];
const m = new Proxy({}, { get: (_, name) => (...a: unknown[]) => { calls.push([name, ...a]); return Promise.resolve(name === "parkIdea" ? { ok: true } : true); } });
const value = (state: Any, id: string, over: Partial<ShapeValue> = {}) => ({ state, m, idea: ideaOf(state, id), fresh: false, view: "idea", setView: () => {}, pickIdea: () => {},
  newIdea: (t?: string) => calls.push(["newIdea", t]), newTask: (t: string) => calls.push(["newTask", t]), open: () => {}, ...over }) as unknown as ShapeValue;
const draw = (v: ShapeValue) => act(async () => root.render(createElement(ShapeContext.Provider, { value: v }, createElement(IdeaChat))));
const $ = (sel: string) => document.querySelector<HTMLElement>(sel);
const $$ = (sel: string) => [...document.querySelectorAll<HTMLElement>(sel)];
const press = (el: HTMLElement | null) => act(async () => { el!.click(); });
const typeIn = (el: HTMLInputElement | HTMLTextAreaElement, text: string) => act(async () => {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value")!.set!.call(el, text);
  el.dispatchEvent(new Event("input", { bubbles: true }));
});
const segment = (label: string) => $$("[data-park-dialog] [role=radio], [data-park-dialog] button").find(b => b.textContent === label) ?? null;

describe("(a) Decided (Done) and Use as conclusion", () => {
  it("Use as conclusion under each of the designer's responses (not the first message); the marked one says so", async () => {
    await draw(value(chat, "Q925"));
    // Q925's one response, Q1200, is its conclusion in the sample
    expect($$("[data-pick-mark]").map(e => e.getAttribute("data-pick-mark"))).toEqual(["picked"]);
    expect($("[data-pick-mark=picked]")!.textContent).toBe("The conclusion");
    const q = chat.questions.find(x => x.id === "Q925")!;
    await draw(value({ ...chat, questions: chat.questions.map(x => (x.id === "Q925" ? { ...q, conclusion: undefined } : x)) }, "Q925"));
    await press($("[data-pick-mark=Q1200]"));
    expect(calls.at(-1)).toEqual(["pickConclusion", "Q925", "Q1200"]);
  });
  it("no marks on a Parked or Done idea's thread", async () => {
    await draw(value(chat, "Q910"));
    expect($("[data-pick-mark]")).toBeNull();
  });
  it("Decided (Done) is Park's third choice on an open Brainstorm only", () => {
    expect(canDecide(chat as Any, ideaOf(chat, "Q925"))).toBe(true);
    expect(canDecide(chat as Any, ideaOf(chat, "Q910"))).toBe(false);
    expect(canDecide(chat as Any, ideaOf(chat, "study:wire-colours"))).toBe(false);
    expect(canDecide(chat as Any, ideaOf(chat, "T640"))).toBe(false);
  });
  it("it sends Close with conclusion; its button is Close, off until there's a conclusion; the board's own refusals", () => {
    expect(parkAction("Q925", "decided", "Count a bridge as one tile")).toEqual({ kind: "brainstorm-close", id: "Q925", text: "Count a bridge as one tile" });
    expect(parkButton("decided", "")).toEqual({ label: "Close", off: true });
    expect(parkButton("decided", "one tile")).toEqual({ label: "Close", off: false });
    expect(parkRefusal(chat as Any, "Q925", "decided", "one tile")).toBeNull();
    expect(parkRefusal(chat as Any, "Q925", "decided", " ")).toBe("Say the conclusion, in a line");
    expect(parkRefusal(chat as Any, "Q925", "decided", "x".repeat(2001))).toMatch(/at most 2,000 characters/);
  });
  it("Park's dialog: three choices, Decided's box prefilled from the marked response, Close sends it", async () => {
    await draw(value(chat, "Q925"));
    await press($("[data-park]"));
    expect($("[data-park-dialog=park]")).not.toBeNull();
    expect($$("[data-park-dialog] [role=radio]").map(b => b.textContent)).toEqual(["Later (Parked)", "No (Done, dropped)", "Decided (Done)"]);
    await press(segment("Decided (Done)"));
    const box = $("[data-park-conclusion] textarea, textarea[data-park-conclusion]") as HTMLTextAreaElement;
    expect(box.value).toBe("Bridges, then?");
    expect($("[data-park-summarize]")).toBeNull();
    expect($("[data-park-words]")!.textContent).toMatch(/decided\.md/);
    await typeIn(box, "Count a bridge as one tile");
    await press($("[data-park-go=decided]"));
    expect(calls.at(-1)).toEqual(["closeBrainstorm", "Q925", "Count a bridge as one tile"]);
  });
  it("Park's dialog on an Active idea with no Brainstorm left: two choices", async () => {
    const q = chat.questions.find(x => x.id === "Q925")!;
    await draw(value({ ...chat, questions: chat.questions.map(x => (x.id === "Q925" ? { ...q, closed: "t" } : x)) }, "Q925"));
    await press($("[data-park]"));
    expect($$("[data-park-dialog] [role=radio]").map(b => b.textContent)).toEqual(["Later (Parked)", "No (Done, dropped)"]);
  });
});

describe("(b) a study's bar", () => {
  it("an open study: its note and round, then Go ahead, Needs work, Drop, New task, New brainstorm; no Pick up", async () => {
    await draw(value(chat, "study:wire-colours"));
    expect($("[data-study-line]")!.textContent).toBe("Study: B reads best at night · Round 2");
    expect($$("[data-study-actions] button").map(b => b.textContent)).toEqual(["Go ahead", "Needs work", "Drop", "New task", "New brainstorm"]);
    expect($("[data-pick-up]")).toBeNull();
    expect($("[data-chat-composer]")).toBeNull();
  });
  it("a decided study: what was decided, and only New task and New brainstorm", async () => {
    await draw(value(chat, "study:pool-shapes"));
    expect($("[data-study-line]")!.textContent).toBe("Went ahead: round pools");
    expect($$("[data-study-actions] button").map(b => b.textContent)).toEqual(["New task", "New brainstorm"]);
  });
  it("where the board lists it, and its line on a dropped one", () => {
    expect(studyOf(chat as Any, ideaOf(chat, "study:wire-colours"))).toMatchObject({ open: true, study: { name: "wire-colours" } });
    expect(studyOf(chat as Any, ideaOf(chat, "study:pool-shapes"))).toMatchObject({ open: false });
    expect(studyLine({ ...ideaOf(chat, "study:pool-shapes"), dropped: true, reason: "not needed" })).toBe("Dropped: not needed");
  });
  it("Go ahead: its words optional, it sends, then offers New task with the study linked", async () => {
    await draw(value(chat, "study:wire-colours"));
    await press($("[data-study-outcome=go]"));
    expect($("[data-study-box=go]")).not.toBeNull();
    await press($("[data-study-send=go]"));
    expect(calls.slice(-2)).toEqual([["studyGo", "wire-colours", ""], ["newTask", expect.stringMatching(/^From the study “Wire colours: three palettes” \(http.*wire-colours\): $/)]]);
    expect($("[data-study-box]")).toBeNull();
  });
  it("Needs work: off until it has words, then sends them", async () => {
    await draw(value(chat, "study:wire-colours"));
    await press($("[data-study-outcome=needs-work]"));
    expect(($("[data-study-send=needs-work]") as HTMLButtonElement).disabled).toBe(true);
    await typeIn($("[data-study-box] textarea") as HTMLTextAreaElement, "Palette C too");
    await press($("[data-study-send=needs-work]"));
    expect(calls.at(-1)).toEqual(["studyNeedsWork", "wire-colours", "Palette C too", []]);
  });
  it("Drop opens Park's No alone, and sends the study's own Drop", async () => {
    await draw(value(chat, "study:wire-colours"));
    await press($("[data-study-outcome=drop]"));
    expect($("[data-park-dialog=drop]")).not.toBeNull();
    expect($("[data-park-how]")).toBeNull();
    expect(parkAction("study:wire-colours", "no", "not needed")).toEqual({ kind: "study-drop", name: "wire-colours", text: "not needed" });
    await typeIn($("[data-park-why] input, input[data-park-why]") as HTMLInputElement, "not needed");
    await press($("[data-park-go=no]"));
    expect(calls.at(-1)).toEqual(["studyDrop", "wire-colours", "not needed"]);
  });
  it("New task and New brainstorm: the study named and linked", async () => {
    await draw(value(chat, "study:pool-shapes"));
    await press($("[data-study-make=task]"));
    expect(calls.at(-1)).toEqual(["newTask", expect.stringContaining("From the study “Pool shapes, round or square”")]);
    await press($("[data-study-make=brainstorm]"));
    expect(calls.at(-1)).toEqual(["newIdea", expect.stringContaining("From the study “Pool shapes, round or square”")]);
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

describe("(c) Drop on a Parked idea", () => {
  it("a parked Brainstorm: Drop beside Pick up; Drop opens Park's No alone and sends it", async () => {
    await draw(value(chat, "Q910"));
    expect($$("[data-chat-rest] button").map(b => b.textContent)).toEqual(["Drop", "Pick up"]);
    await press($("[data-drop]"));
    expect($("[data-park-dialog=drop]")).not.toBeNull();
    expect($("[data-park-how]")).toBeNull();
    expect($("[data-park-go=no]")!.textContent).toBe("Drop");
    await typeIn($("[data-park-why] input, input[data-park-why]") as HTMLInputElement, "netcode is years off");
    await press($("[data-park-go=no]"));
    expect(calls.at(-1)).toEqual(["parkIdea", "Q910", "no", "netcode is years off", false]);
  });
  it("a note saved for later: Drop too (the board takes it: a parked idea can be dropped)", async () => {
    await draw(value(chat, "T640"));
    expect($$("[data-chat-rest] button").map(b => b.textContent)).toEqual(["Drop", "Pick up"]);
    expect(parkRefusal(chat as Any, "T640", "no", "not this game")).toBeNull();
    expect(parkRefusal(chat as Any, "T640", "later", "again")).toBe("T640 is parked already");
  });
  it("a Done idea has no Drop", async () => {
    await draw(value(chat, "Q908"));
    expect($("[data-drop]")).toBeNull();
  });
});
