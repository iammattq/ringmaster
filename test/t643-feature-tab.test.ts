// @vitest-environment jsdom
// T643: the + window's Feature tab (AddMenu.tsx). Its send starts a feature chat as New in the Features list does (the
// board's brainstorm action, with the words and images), then, once the board has the feature that send made
// (IdeaChat's madeBy), the board shows its chat (the Shape's pickIdea: Features view, it picked; the phone's Chat
// column). A lost send keeps the words and images in the box. Its draft, the last-used tab and the carry are the
// other tabs'. Drawn inside the Shape's context, as the board draws it (Board.tsx's overlays, inside Shape).
import { act, createElement } from "../board/node_modules/react";
import { createRoot, type Root } from "../board/node_modules/react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AddMenu, NOTE, TABS, tabOf } from "../board/src/ly1/AddMenu";
import { ShapeContext, type ShapeValue } from "../board/src/ly1/shape/context";
import { draftKey } from "../core/board/reload.mjs";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
let host: HTMLDivElement, root: Root;
let went = true;
const calls: { kind: string; text: string; images: string[]; pick?: Any }[] = [];
const picked: string[] = [];
const m = { brainstorm: async (text: string, images: string[] = [], pick?: Any) => { calls.push({ kind: "brainstorm", text, images, pick }); return went; } };
const nothing = async () => true;
const OLD = { id: "Q1", from: "brainstorm", state: "active", title: "old one" };
const base = { ideas: [OLD], questions: [{ id: "Q1", text: "old one", brainstorm: true }] };
// the board after the send landed: a new Brainstorm whose words are the ones sent (and one an Ask made at the same moment)
const withNew = (text: string) => ({
  ideas: [OLD, { id: "Q9", from: "ask", state: "active", title: "other" }, { id: "Q10", from: "brainstorm", state: "active", title: text }],
  questions: [...base.questions, { id: "Q9", text: "other words" }, { id: "Q10", text, brainstorm: true }],
});
const draw = (state: Any, project = "sample-app") => act(async () => {
  const value = { state, m, pickIdea: (id: string) => picked.push(id) } as unknown as ShapeValue;
  root.render(createElement(ShapeContext.Provider, { value }, createElement(AddMenu, { project, addTask: nothing, ask: nothing, pm: state.pm, pmConfig: state.pmConfig, workerHarness: state.workerHarness, harnesses: state.harnesses })));
});

const menu = () => host.querySelector<HTMLElement>("[data-fab-menu]")!;
const trigger = () => host.querySelector<HTMLButtonElement>("[data-fab-trigger]")!;
const tabButton = (label: string) => [...host.querySelectorAll<HTMLButtonElement>("[data-add-tabs] [role=radio]")].find(b => b.textContent === label)!;
const box = (id: string) => host.querySelector<HTMLTextAreaElement>(`#${id}-text`)!;
const sendButton = () => host.querySelector<HTMLButtonElement>('[data-add-form="feature"] button[aria-label="Send"]')!;
const form = () => host.querySelector<HTMLElement>('[data-add-form="feature"]')!;
const press = async (el: HTMLElement) => { await act(async () => { el.click(); }); };
const type = async (el: HTMLTextAreaElement, text: string) => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(el, text);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
};
const frame = () => act(async () => { await new Promise(r => requestAnimationFrame(() => r(null))); await new Promise(r => requestAnimationFrame(() => r(null))); });
const open = async () => { await press(trigger()); await frame(); };
const tab = (label: string) => press(tabButton(label));
const shown = () => [...host.querySelectorAll<HTMLElement>("[data-add-form]")].filter(f => !f.hidden).map(f => f.dataset.addForm);
const IMG = "/api/image/a.png";

beforeEach(async () => {
  localStorage.clear(); calls.length = 0; picked.length = 0; went = true;
  window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {} })) as never;
  (Element.prototype as unknown as { getAnimations: () => [] }).getAnimations = () => [];
  host = document.createElement("div"); document.body.append(host);
  root = createRoot(host);
  await draw(base);
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
  delete (Element.prototype as unknown as { getAnimations?: unknown }).getAnimations;
});

describe("the + window's Feature tab (T643)", () => {
  it("Feature · Task · Ask; Feature's box, its line on where it goes, PM model pick, images only", async () => {
    await open();
    expect([...host.querySelectorAll("[data-add-tabs] [role=radio]")].map(r => r.textContent)).toEqual(["Feature", "Task", "Ask"]);
    await tab("Feature");
    expect(shown()).toEqual(["feature"]);
    expect(form().textContent).toContain("It starts a chat with the PM about a possible feature, in Knowledge and Ideas.");
    expect(NOTE.feature).toBe("It starts a chat with the PM about a possible feature, in Knowledge and Ideas.");
    expect(form().querySelector("[data-feature-pick-trigger]")!.textContent).toBe("PM · Claude · Default");
    expect(form().textContent).toContain("Add image");
    expect(form().textContent).not.toContain("video");
  });

  it("follows a Codex PM independently of Task, keeps an override on failure and clears only Feature on success", async () => {
    const project = "choices";
    const task = draftKey(project, "add-task-pick"), feature = draftKey(project, "add-feature-pick");
    localStorage.setItem(task, JSON.stringify({ agent: "claude", model: "opus" }));
    await draw({ ...base, pmConfig: { harness: "codex", model: "gpt-6.3-astra", effort: "high" }, workerHarness: "claude" }, project);
    await open(); await tab("Feature");
    const picker = () => form().querySelector<HTMLButtonElement>("[data-feature-pick-trigger]")!;
    expect(picker().textContent).toBe("PM · Codex · Astra 6.3 · High");
    await press(picker());
    await press(document.querySelector<HTMLElement>('[data-pick-model="sonnet"]')!);
    await press(document.querySelector<HTMLElement>('[data-pick-effort="low"]')!);
    await press(picker());
    await tab("Task");
    expect(host.querySelector("[data-task-pick-trigger]")!.textContent).toBe("Opus");
    await tab("Ask");
    expect(host.querySelector('[data-add-form="question"] [data-task-pick]')).toBeNull();
    await tab("Feature");
    expect(picker().textContent).toBe("Sonnet · Low");
    await type(box("add-feature"), "keep this");
    went = false;
    await press(sendButton());
    await open();
    expect(picker().textContent).toBe("Sonnet · Low");
    expect(localStorage.getItem(feature)).toContain("sonnet");
    went = true;
    await press(sendButton());
    expect(calls.at(-1)?.pick).toEqual({ agent: "claude", model: "sonnet", effort: "low" });
    expect(localStorage.getItem(feature)).toBeNull();
    expect(localStorage.getItem(task)).toContain("opus");
    await open();
    expect(picker().textContent).toContain("PM · Codex");
  });

  it("shows the server's resolved CLI defaults without turning them into an override or changing Task", async () => {
    await draw({ ...base, pmConfig: { harness: "codex" }, workerHarness: "claude",
      featureDefault: { agent: "codex", model: "gpt-6.3-astra", effort: "xhigh" } });
    await open();
    expect(host.querySelector("[data-task-pick-trigger]")!.textContent).toBe("Claude · Default");
    await tab("Feature");
    expect(form().querySelector("[data-feature-pick-trigger]")!.textContent).toBe("PM · Codex · Astra 6.3 · XHigh");
    await type(box("add-feature"), "inherit");
    await press(sendButton());
    expect(calls.at(-1)?.pick).toEqual({});
  });

  it("a live Gemini PM does not inherit Claude settings or submit until a supported model is selected", async () => {
    await draw({ ...base, pm: { harness: "agy" }, pmConfig: { harness: "claude", model: "opus" } });
    await open(); await tab("Feature");
    expect(form().textContent).toContain("read-only access");
    await type(box("add-feature"), "try");
    await press(sendButton());
    expect(calls).toHaveLength(0);
    const picker = form().querySelector<HTMLButtonElement>("[data-feature-pick-trigger]")!;
    await press(picker);
    expect(document.querySelector<HTMLButtonElement>('[data-pick-model="gemini-4-neon"]')!.disabled).toBe(true);
    await press(document.querySelector<HTMLElement>('[data-pick-model="gpt-6.3-astra"]')!);
    await press(picker);
    await press(sendButton());
    expect(calls.at(-1)?.pick).toEqual({ agent: "codex", model: "gpt-6.3-astra", effort: "medium" });
  });

  it("send: one brainstorm with the words and images; it closes; the draft goes", async () => {
    localStorage.setItem(draftKey("p3", "add-feature-images"), JSON.stringify([IMG]));
    await draw(base, "p3");
    await open(); await tab("Feature");
    await type(box("add-feature"), "  dark mode for the metrics page  ");
    await press(sendButton());
    expect(calls).toEqual([{ kind: "brainstorm", text: "dark mode for the metrics page", images: [IMG], pick: {} }]);
    expect(menu().dataset.open).toBe("false");
    expect(localStorage.getItem(draftKey("p3", "add-feature"))).toBeNull();
    expect(localStorage.getItem(draftKey("p3", "add-feature-images"))).toBeNull();
  });

  it("once the board has the feature that send made, its chat is shown (pickIdea), once; not an Ask's made at the same moment", async () => {
    await open(); await tab("Feature");
    await type(box("add-feature"), "dark mode for the metrics page");
    await press(sendButton());
    expect(picked).toEqual([]); // the board doesn't have it yet
    await draw(withNew("dark mode for the metrics page"));
    expect(picked).toEqual(["Q10"]);
    await draw({ ...withNew("dark mode for the metrics page") }); // a later state: no second pick
    expect(picked).toEqual(["Q10"]);
  });

  it("a feature that was there before the send isn't the one it made", async () => {
    await draw(withNew("same words"));
    await open(); await tab("Feature");
    await type(box("add-feature"), "same words");
    await press(sendButton());
    await draw({ ...withNew("same words") });
    expect(picked).toEqual([]);
  });

  it("a lost send keeps the words and images in the box, and shows no chat", async () => {
    went = false;
    localStorage.setItem(draftKey("p3", "add-feature-images"), JSON.stringify([IMG]));
    await draw(base, "p3");
    await open(); await tab("Feature");
    await type(box("add-feature"), "lost offline");
    await press(sendButton());
    expect(calls.at(-1)).toMatchObject({ text: "lost offline" });
    await open();
    expect(tabButton("Feature").getAttribute("aria-checked")).toBe("true");
    expect(box("add-feature").value).toBe("lost offline");
    expect(JSON.parse(localStorage.getItem(draftKey("p3", "add-feature-images"))!)).toEqual([IMG]);
    // another send's feature with the same words arriving later isn't this one's to open
    await draw(withNew("lost offline"), "p3");
    expect(picked).toEqual([]);
  });

  it("its draft is kept per project through a close and a reload; it opens next time on Feature, the tab last used", async () => {
    await open(); await tab("Feature");
    await type(box("add-feature"), "a weekly digest");
    await press(trigger());
    await act(async () => { root.unmount(); });
    root = createRoot(host);
    await draw(base);
    await open();
    expect(tabButton("Feature").getAttribute("aria-checked")).toBe("true");
    expect(box("add-feature").value).toBe("a weekly digest");
    expect(localStorage.getItem(draftKey("sample-app", "add-feature"))).toBe("a weekly digest");
    expect(tabOf("feature")).toBe("feature");
    expect(TABS.map(t => t.draft)).toEqual(["add-feature", "add-task", "add-question"]);
  });

  it("the carry: typed on Task, then Feature (empty) takes it; a Feature with its own draft keeps it", async () => {
    await open();
    await type(box("add-task"), "why is search slow?");
    await tab("Feature");
    expect(box("add-feature").value).toBe("why is search slow?");
    expect(box("add-task").value).toBe("");
    await tab("Ask"); // and on from Feature to an empty Ask
    expect(box("add-question").value).toBe("why is search slow?");
    expect(box("add-feature").value).toBe("");
    localStorage.setItem(draftKey("p2", "add-feature"), "its own");
    await draw(base, "p2");
    await open();
    await type(box("add-task"), "typed here");
    await tab("Feature");
    expect(box("add-feature").value).toBe("its own");
    expect(box("add-task").value).toBe("typed here");
  });
});
