// @vitest-environment jsdom
// T482 (D-plustabs; before it T259's menu): the board's + window (AddMenu.tsx, levain's FabMenu) in a DOM, driven by
// React itself (react-dom/client and act): it opens on one panel, Ask · Task · Idea tabs over one box, on the tab used
// last; each tab keeps its draft through a close and a reopen; switching to an empty tab carries what's typed; sending
// calls the board's action for the tab and closes it; Escape closes it; open, it keeps the closed fill (levain v0.14.0);
// closed, it doesn't hold off a new version's reload (update.ts); another project's board closes it.
import fs from "node:fs";
import path from "node:path";
import { act, createElement } from "../board/node_modules/react";
import { createRoot, type Root } from "../board/node_modules/react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AddMenu, type TaskPick } from "../board/src/ly1/AddMenu";
import { busy } from "../board/src/update";
import { draftKey } from "../core/board/reload.mjs";

// T312 (D-T312A): the open menu's softer focused edge, its selector as board.css has it
const css = fs.readFileSync(path.join(import.meta.dirname, "../board/src/ly1/board.css"), "utf8");
// T482: the box is levain's ChatInput: the edge is its wrapper's, the one holding the focused text area
const FOCUS_EDGE = /^(\.rmb \[data-fab-content\] div:has[^{]*) \{ border-color: var\(--rm-add-focus\)/m.exec(css)?.[1] ?? "";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement, root: Root;
const sent: { kind: string; text: string; images: string[]; agent?: "agy"; model?: string; effort?: string }[] = [];
const send = (kind: string) => async (text: string, images: string[], pick?: TaskPick) => {
  sent.push({ kind, text, images, ...(pick?.agent ? { agent: pick.agent } : {}), ...(pick?.model ? { model: pick.model } : {}), ...(pick?.effort ? { effort: pick.effort } : {}) });
  return true;
};
const draw = (project: string, preset?: { noun: "task" | "idea" | "brainstorm"; text: string; n: number }) =>
  root.render(createElement(AddMenu, { project, addTask: send("task"), addIdea: send("idea"), ask: send("question"), brainstorm: send("brainstorm"), preset }));

const menu = () => host.querySelector<HTMLElement>("[data-fab-menu]")!;
const trigger = () => host.querySelector<HTMLButtonElement>("[data-fab-trigger]")!;
const panel = () => host.querySelector<HTMLElement>("[data-add-panel]")!;
const tabButton = (label: string) => [...host.querySelectorAll<HTMLButtonElement>("[data-add-tabs] [role=radio]")].find(b => b.textContent === label)!;
const box = (id: string) => host.querySelector<HTMLTextAreaElement>(`#${id}-text`)!;
// a tab's send: ChatInput's arrow, named by the tab's verb
const button = (noun: string, verb: string) => host.querySelector<HTMLButtonElement>(`[data-add-form="${noun}"] button[aria-label="${verb}"]`)!;
const press = async (el: HTMLElement) => { await act(async () => { el.click(); }); };
const type = async (el: HTMLTextAreaElement, text: string) => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(el, text);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
};
// the panel's one row is pressed a frame after it opens, its box focused a frame after that
const frame = () => act(async () => { await new Promise(r => requestAnimationFrame(() => r(null))); await new Promise(r => requestAnimationFrame(() => r(null))); });
const open = async () => { await press(trigger()); await frame(); };
const tab = async (label: string) => { await press(tabButton(label)); };
const escape = async () => { await act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); }); };
const shown = () => [...host.querySelectorAll<HTMLElement>("[data-add-form]")].filter(f => !f.hidden).map(f => f.dataset.addForm);

beforeEach(async () => {
  localStorage.clear(); sent.length = 0;
  // jsdom has no matchMedia (framer-motion's reduced motion) and no Web Animations: nothing runs, so a close ends at once
  window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {} })) as never;
  (Element.prototype as unknown as { getAnimations: () => [] }).getAnimations = () => [];
  host = document.createElement("div"); document.body.append(host);
  root = createRoot(host);
  await act(async () => { draw("sample-app"); });
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
  delete (Element.prototype as unknown as { getAnimations?: unknown }).getAnimations;
  vi.useRealTimers();
});

describe("the board's + window in a DOM (T482)", () => {
  it("closed at first; opens on one panel, no list: Ask · Task · Idea over one box, on Ask the first time", async () => {
    expect(menu().dataset.open).toBe("false");
    await open();
    expect(menu().dataset.open).toBe("true");
    expect(menu().dataset.level).toBe("add");
    expect([...host.querySelectorAll("[data-fab-item]")].map(r => r.getAttribute("data-fab-item"))).toEqual(["add"]);
    expect([...host.querySelectorAll("[data-add-tabs] [role=radio]")].map(r => r.textContent)).toEqual(["Ask", "Task", "Idea"]);
    expect(tabButton("Ask").getAttribute("aria-checked")).toBe("true");
    expect(shown()).toEqual(["question"]);
    expect(document.activeElement).toBe(box("add-question"));
  });

  it("open, the panel keeps the closed fill and its text (levain v0.14.0's openFill), its contents in light mode's colours", async () => {
    const bg = () => menu().style.getPropertyValue("--fab-bg"), fg = () => menu().style.getPropertyValue("--fab-fg");
    const closed = [bg(), fg()];
    await press(trigger());
    expect([bg(), fg()]).toEqual(closed);
    expect(bg()).toBe("var(--fab-fill)");
    expect(menu().querySelector("[role=dialog]")!.getAttribute("data-levain-scheme")).toBe("light");
  });

  it("Escape closes it at once (no list to step back to)", async () => {
    await open();
    await escape();
    expect(menu().dataset.open).toBe("false");
  });

  it("each tab shows its own line on where it goes", async () => {
    await open();
    expect(panel().textContent).toContain("Answered in Your work");
    await tab("Task");
    expect(shown()).toEqual(["task"]);
    expect(panel().textContent).toContain("It goes straight to Queued, for the PM to brief.");
    await tab("Idea");
    expect(panel().textContent).toContain("It waits in Later, under the column.");
  });

  it("the tab last used opens next time, per project", async () => {
    await open();
    await tab("Idea");
    await press(trigger()); // closes
    await open();
    expect(tabButton("Idea").getAttribute("aria-checked")).toBe("true");
    expect(shown()).toEqual(["idea"]);
    expect(document.activeElement).toBe(box("add-todo"));
  });

  it("typed, then a tab picked: the words go to an empty tab, and the tab they left is empty", async () => {
    await open();
    await type(box("add-question"), "Split the settings page");
    await tab("Task");
    expect(box("add-task").value).toBe("Split the settings page");
    expect(box("add-question").value).toBe("");
  });

  // with the move, two drafts come from before (a preset, or an older form's draft): seeded here, on another project
  const seeded = async (id: string, text: string) => {
    localStorage.setItem(draftKey("p2", id), text);
    await act(async () => { draw("p2"); });
  };

  it("a tab with its own draft shows it; what's typed stays in its tab", async () => {
    await seeded("add-todo", "a weekly digest");
    await open();
    await type(box("add-question"), "why is search slow?");
    await tab("Idea");
    expect(box("add-todo").value).toBe("a weekly digest");
    expect(box("add-question").value).toBe("why is search slow?");
    await tab("Ask"); // back to a tab with words: nothing moves either way
    expect(box("add-question").value).toBe("why is search slow?");
    expect(box("add-todo").value).toBe("a weekly digest");
  });

  it("each tab's draft survives a close and a reopen, and a reload (kept per project)", async () => {
    await seeded("add-task", "Split the settings page into tabs");
    await open();
    await type(box("add-question"), "Why is the search slow?");
    await press(trigger());
    await open();
    expect(box("add-question").value).toBe("Why is the search slow?");
    await act(async () => { root.unmount(); });
    root = createRoot(host);
    await act(async () => { draw("p2"); });
    await open();
    expect(box("add-question").value).toBe("Why is the search slow?");
    await tab("Task");
    expect(box("add-task").value).toBe("Split the settings page into tabs");
  });

  it("send routes by tab: Ask to ask, Task to addTask, Idea to addIdea; it closes; the sent draft goes", async () => {
    for (const [label, noun, field, verb] of [["Task", "task", "add-task", "Queue"], ["Idea", "idea", "add-todo", "Save"], ["Ask", "question", "add-question", "Ask"]] as const) {
      await open();
      await tab(label);
      await type(box(field), `  a ${noun}  `);
      await press(button(noun, verb));
      expect(menu().dataset.open).toBe("false");
      expect(box(field).value).toBe("");
    }
    expect(sent).toEqual([{ kind: "task", text: "a task", images: [] }, { kind: "idea", text: "a idea", images: [] }, { kind: "question", text: "a question", images: [] }]);
  });

  it("Enter in the box sends (ChatInput)", async () => {
    await open();
    await tab("Idea");
    await type(box("add-todo"), "tune audio");
    await act(async () => { box("add-todo").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    expect(sent).toEqual([{ kind: "idea", text: "tune audio", images: [] }]);
  });

  it("a pasted image goes to the tab in view only, not the other two (they stay mounted, inert)", async () => {
    const fetchWas = globalThis.fetch;
    globalThis.fetch = (async () => ({ json: async () => ({ ok: true, image: "attachments/pasted.png" }) })) as unknown as typeof fetch;
    try {
      const paste = async () => {
        const e = new Event("paste", { bubbles: true, cancelable: true });
        const file = new File([new Uint8Array([137, 80, 78, 71])], "pasted.png", { type: "image/png" });
        Object.defineProperty(e, "clipboardData", { value: { items: [{ kind: "file", getAsFile: () => file }] } });
        await act(async () => { window.dispatchEvent(e); await new Promise(r => setTimeout(r, 0)); });
      };
      const images = (id: string) => Object.entries(localStorage).filter(([k]) => k.includes(`${id}-images`)).map(([, v]) => v).join("");
      await paste(); // closed: every tab is inert
      expect([images("add-task"), images("add-todo"), images("add-question")]).toEqual(["", "", ""]);
      await open();
      await tab("Idea");
      await paste();
      expect(images("add-todo")).toContain("attachments/pasted.png");
      expect([images("add-task"), images("add-question")]).toEqual(["", ""]);
      // carried with the words to an empty tab
      await type(box("add-todo"), "with a picture");
      await tab("Task");
      expect(images("add-task")).toContain("attachments/pasted.png");
      expect(images("add-todo")).toBe("");
    } finally { globalThis.fetch = fetchWas; }
  });

  it("round 1: an image on its way holds that tab only; its words don't move until it lands, and it lands there", async () => {
    const fetchWas = globalThis.fetch;
    let land!: () => void;
    globalThis.fetch = (() => new Promise(r => { land = () => r({ json: async () => ({ ok: true, image: "attachments/slow.png" }) }); })) as unknown as typeof fetch;
    try {
      const images = (id: string) => Object.entries(localStorage).filter(([k]) => k.includes(`${id}-images`)).map(([, v]) => v).join("");
      await open();
      await type(box("add-question"), "why is this slow?");
      const e = new Event("paste", { bubbles: true, cancelable: true });
      const file = new File([new Uint8Array([137, 80, 78, 71])], "slow.png", { type: "image/png" });
      Object.defineProperty(e, "clipboardData", { value: { items: [{ kind: "file", getAsFile: () => file }] } });
      await act(async () => { window.dispatchEvent(e); await new Promise(r => setTimeout(r, 0)); });
      await tab("Idea"); // uploading: the words stay in Ask
      expect(box("add-todo").value).toBe("");
      expect(box("add-question").value).toBe("why is this slow?");
      // another tab sends while Ask's image is on its way
      await type(box("add-todo"), "a digest");
      await press(button("idea", "Save"));
      expect(sent).toEqual([{ kind: "idea", text: "a digest", images: [] }]);
      await act(async () => { land(); await new Promise(r => setTimeout(r, 0)); });
      expect(images("add-question")).toContain("attachments/slow.png");
      expect(images("add-todo")).toBe("");
      await open(); await tab("Ask");
      await press(button("question", "Ask"));
      expect(sent.at(-1)).toEqual({ kind: "question", text: "why is this slow?", images: ["attachments/slow.png"] });
    } finally { globalThis.fetch = fetchWas; }
  });

  it("T498: sent with an image, the next task, idea and question each take one (picker, paste, drop) before the send's reply lands", async () => {
    const fetchWas = globalThis.fetch;
    let n = 0;
    globalThis.fetch = (async () => ({ json: async () => ({ ok: true, image: `attachments/p${++n}.png` }) })) as unknown as typeof fetch;
    // the board's action: held until the test lets it land, as a slow server's reply
    let land: (ok: boolean) => void = () => {};
    const held = (kind: string) => (text: string, images: string[]) => { sent.push({ kind, text, images }); return new Promise<boolean>(r => { land = r; }); };
    await act(async () => { root.render(createElement(AddMenu, { project: "sample-app", addTask: held("task"), addIdea: held("idea"), ask: held("question"), brainstorm: held("brainstorm") })); });
    const file = () => new File([new Uint8Array([137, 80, 78, 71])], "shot.png", { type: "image/png" });
    const field = (noun: string) => host.querySelector<HTMLElement>(`[data-add-form="${noun}"] [data-image-field]`)!;
    const settle = () => act(async () => { await new Promise(r => setTimeout(r, 0)); });
    const routes = {
      picker: async (noun: string) => {
        const input = field(noun).querySelector<HTMLInputElement>("input[type=file]")!;
        Object.defineProperty(input, "files", { configurable: true, value: [file()] });
        await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); });
      },
      paste: async () => {
        const e = new Event("paste", { bubbles: true, cancelable: true });
        Object.defineProperty(e, "clipboardData", { value: { items: [{ kind: "file", getAsFile: file }] } });
        await act(async () => { window.dispatchEvent(e); });
      },
      drop: async (noun: string) => {
        const e = new Event("drop", { bubbles: true, cancelable: true });
        Object.defineProperty(e, "dataTransfer", { value: { types: ["Files"], files: [file()] } });
        await act(async () => { field(noun).dispatchEvent(e); });
      },
    };
    const shown = (noun: string) => field(noun).querySelectorAll("img").length;
    try {
      for (const [label, noun, id, verb] of [["Task", "task", "add-task", "Queue"], ["Idea", "idea", "add-todo", "Save"], ["Ask", "question", "add-question", "Ask"]] as const) {
        for (const [route, attach] of Object.entries(routes)) {
          await open(); await tab(label);
          await type(box(id), `first ${noun}`);
          await routes.picker(noun); await settle();
          await press(button(noun, verb));
          expect(menu().dataset.open).toBe("false");
          // the + again at once: the sent words are gone, and the next draft takes its own image by the route
          await open();
          expect(box(id).value).toBe("");
          expect(shown(noun)).toBe(0);
          await type(box(id), `next ${noun} by ${route}`);
          await attach(noun); await settle();
          expect(shown(noun)).toBe(1);
          // the first send's reply lands: the next draft keeps its words and image
          await act(async () => { land(true); });
          expect(box(id).value).toBe(`next ${noun} by ${route}`);
          expect(shown(noun)).toBe(1);
          await press(button(noun, verb));
          await act(async () => { land(true); });
          expect(sent.slice(-2).map(s => s.images.length)).toEqual([1, 1]);
          expect(sent.at(-1)).toMatchObject({ kind: noun, text: `next ${noun} by ${route}` });
        }
      }
      // a lost send (T173) comes back to its empty tab
      await open(); await tab("Task");
      await type(box("add-task"), "lost one"); await routes.picker("task"); await settle();
      await press(button("task", "Queue"));
      await act(async () => { land(false); });
      await open();
      expect(box("add-task").value).toBe("lost one");
      expect(shown("task")).toBe(1);
      // round 2: lost into a draft begun meanwhile, both are kept: its words above, its image beside the new one's
      await press(button("task", "Queue"));
      await open();
      await type(box("add-task"), "begun meanwhile");
      await routes.paste(); await settle();
      await act(async () => { land(false); });
      expect(box("add-task").value).toBe("lost one\n\nbegun meanwhile");
      expect(shown("task")).toBe(2);
      // …within the cap: the new draft's images stay, the lost one's fill the room left
      await press(button("task", "Queue"));
      await open();
      for (let i = 0; i < 4; i++) { await routes.paste(); await settle(); }
      await type(box("add-task"), "four of its own");
      await act(async () => { land(false); });
      expect(box("add-task").value).toBe("lost one\n\nbegun meanwhile\n\nfour of its own");
      expect(shown("task")).toBe(4);
    } finally { globalThis.fetch = fetchWas; }
  });

  it("T498 round 2: a send lost at once (offline) brings back its words, Task's pick and the brainstorm mark", async () => {
    const lose = (kind: string) => async (text: string, images: string[], pick?: TaskPick) => { sent.push({ kind, text, images, ...(pick?.model ? { model: pick.model } : {}) }); return false; };
    localStorage.setItem(draftKey("p3", "add-task-pick"), JSON.stringify({ model: "opus", effort: "high" }));
    const render = (preset?: { noun: "brainstorm"; text: string; n: number }) => act(async () => { root.render(createElement(AddMenu, { project: "p3", addTask: lose("task"), addIdea: lose("idea"), ask: lose("question"), brainstorm: lose("brainstorm"), preset })); });
    await render();
    await open(); await tab("Task");
    await type(box("add-task"), "lost offline");
    await press(button("task", "Queue"));
    expect(sent.at(-1)).toMatchObject({ kind: "task", text: "lost offline", model: "opus" });
    await open();
    expect(box("add-task").value).toBe("lost offline");
    expect(host.querySelector("[data-task-pick-trigger]")!.textContent).toBe("Opus · High");
    expect(localStorage.getItem(draftKey("p3", "add-task-pick"))).toContain("opus");
    await escape();
    // a brainstorm (T400's mark): lost, it's still a brainstorm
    await render({ noun: "brainstorm", text: "From the study: ", n: 1 });
    await frame();
    await type(box("add-question"), "From the study: which first?");
    await press(button("question", "Ask"));
    expect(sent.at(-1)).toMatchObject({ kind: "brainstorm" });
    await open(); await tab("Ask");
    expect(box("add-question").value).toBe("From the study: which first?");
    expect(panel().textContent).toContain("Starts a brainstorm, in Brainstorms.");
    await press(button("question", "Ask"));
    expect(sent.at(-1)).toMatchObject({ kind: "brainstorm", text: "From the study: which first?" });
  });

  it("round 1: a two-line draft on a hidden tab gets its height when its tab shows (ChatInput sized it hidden)", async () => {
    const was = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollHeight");
    // jsdom lays nothing out: a hidden box reads 0, a shown one its two lines
    Object.defineProperty(HTMLTextAreaElement.prototype, "scrollHeight", { configurable: true, get() { return (this as HTMLElement).closest("[hidden]") ? 0 : 48; } });
    try {
      await seeded("add-todo", "A weekly digest of what shipped,\nby email");
      await open();
      await tab("Idea");
      expect(box("add-todo").style.height).toBe("48px");
    } finally {
      delete (HTMLTextAreaElement.prototype as unknown as Record<string, unknown>).scrollHeight;
      if (was) Object.defineProperty(HTMLElement.prototype, "scrollHeight", was);
    }
  });

  it("round 1: a brainstorm's mark goes with its words, Ask to Task and back; sent from Ask, it's a brainstorm", async () => {
    await act(async () => { draw("sample-app", { noun: "brainstorm", text: "From the study: ", n: 1 }); });
    await frame();
    await type(box("add-question"), "From the study: what next?");
    await tab("Task");
    expect(panel().textContent).not.toContain("Starts a brainstorm");
    await tab("Ask");
    expect(box("add-question").value).toBe("From the study: what next?");
    expect(panel().textContent).toContain("Starts a brainstorm, in Brainstorms.");
    await press(button("question", "Ask"));
    expect(sent.at(-1)).toMatchObject({ kind: "brainstorm", text: "From the study: what next?" });
  });

  it("round 1: typed fresh in Ask while the marked words sit in Task, Ask is a plain question", async () => {
    await act(async () => { draw("sample-app", { noun: "brainstorm", text: "From the study: ", n: 1 }); });
    await frame();
    await tab("Task"); // the marked words go to Task
    await type(box("add-task"), ""); // and are cleared there by hand
    await tab("Ask"); // nothing to move
    await type(box("add-question"), "plain?");
    await press(button("question", "Ask"));
    expect(sent.at(-1)).toMatchObject({ kind: "question", text: "plain?" });
  });

  it("round 2: the marked words emptied by hand in Task lose the mark; new words carried back to Ask are a plain question", async () => {
    await act(async () => { draw("sample-app", { noun: "brainstorm", text: "From the study: ", n: 1 }); });
    await frame();
    await tab("Task"); // the marked words go to Task
    await type(box("add-task"), ""); // emptied there by hand
    await type(box("add-task"), "new words");
    await tab("Ask"); // they carry back to the empty Ask
    expect(box("add-question").value).toBe("new words");
    expect(panel().textContent).not.toContain("Starts a brainstorm");
    await press(button("question", "Ask"));
    expect(sent.at(-1)).toMatchObject({ kind: "question", text: "new words" });
  });

  it("T492: emptying Ask by hand leaves the mark on the words carried to Task; carried back to Ask, they're a brainstorm", async () => {
    localStorage.setItem(draftKey("p2", "add-todo"), "an older draft"); // sits in Idea, then moves to the empty Ask
    await act(async () => { draw("p2", { noun: "brainstorm", text: "From the study: ", n: 1 }); });
    await frame();
    await tab("Task"); // the marked words go to Task
    await tab("Idea"); // Idea has its own draft: nothing carries
    await tab("Ask"); // Idea's draft carries to the empty Ask
    expect(box("add-question").value).toBe("an older draft");
    await type(box("add-question"), ""); // emptied by hand: Ask's own mark isn't there to clear, Task's is
    await tab("Task");
    await tab("Ask"); // the marked words carry back to the empty Ask
    expect(box("add-question").value).toBe("From the study: ");
    expect(panel().textContent).toContain("Starts a brainstorm, in Brainstorms.");
    await press(button("question", "Ask"));
    expect(sent.at(-1)).toMatchObject({ kind: "brainstorm" });
  });

  it("closed, with a draft, it doesn't hold off a new version's reload; open, it does (update.ts's busy)", async () => {
    expect(busy()).toMatchObject({ dialog: false, unsent: false });
    await open();
    expect(busy().dialog).toBe(true);
    await tab("Idea");
    await type(box("add-todo"), "half an idea");
    expect(busy()).toMatchObject({ dialog: true, unsent: true });
    await press(trigger()); // closes, the draft kept
    expect(box("add-todo").value).toBe("half an idea");
    expect(busy()).toMatchObject({ dialog: false, unsent: false });
  });

  it("T312: the softer focused edge (board.css) lands on a focused box's edge, not on one in error (its red stays)", async () => {
    expect(FOCUS_EDGE).toContain(":focus");
    document.body.classList.add("rmb");
    try {
      await open();
      await tab("Idea");
      const el = box("add-todo"), edge = el.parentElement!;
      await act(async () => { el.focus(); });
      expect(document.activeElement).toBe(el);
      expect(edge.matches(FOCUS_EDGE)).toBe(true);
      // past the cap the box is in error: aria-invalid, levain's red border and ring
      await type(el, "x".repeat(2001));
      expect(el.getAttribute("aria-invalid")).toBe("true");
      expect(edge.matches(FOCUS_EDGE)).toBe(false);
      expect(host.textContent).toContain("the most is 2,000");
      // and never a box outside the menu
      const out = document.createElement("div"); const t = document.createElement("textarea"); out.append(t); document.body.append(out); t.focus();
      expect(out.matches(FOCUS_EDGE)).toBe(false);
      out.remove();
    } finally { document.body.classList.remove("rmb"); }
  });

  it("an empty box can't send", async () => {
    await open();
    await tab("Task");
    expect(button("task", "Queue").disabled).toBe(true);
  });

  it("another project's board closes it; that project's drafts are its own", async () => {
    await open();
    await tab("Idea");
    await type(box("add-todo"), "for sample-app");
    await act(async () => { draw("sample-site"); });
    expect(menu().dataset.open).toBe("false");
    expect(box("add-todo").value).toBe("");
    await act(async () => { draw("sample-app"); });
    expect(box("add-todo").value).toBe("for sample-app");
  });
});

describe("a study's New task, New brainstorm and New idea (T400)", () => {
  const line = "From the study “Compared” (https://x.ts.net/preview/c/): ";

  // T406 step 3: New brainstorm is Ask's tab, its draft marked a brainstorm (t406c-menu-dom.test.ts sends it)
  for (const [noun, id, label] of [["task", "add-task", "Task"], ["brainstorm", "add-question", "Ask"], ["idea", "add-todo", "Idea"]] as const) {
    it(`opens on the ${label} tab, the study named and linked in its draft`, async () => {
      await act(async () => { draw("sample-app", { noun, text: line, n: 1 }); });
      await frame();
      expect(menu().dataset.open).toBe("true");
      expect(tabButton(label).getAttribute("aria-checked")).toBe("true");
      expect(box(id).value).toBe(line);
    });
  }

  it("after what's in the draft, once; sent, the next open of that tab starts empty", async () => {
    await open(); await tab("Task");
    await type(box("add-task"), "look at this");
    await escape();
    await act(async () => { draw("sample-app", { noun: "task", text: line, n: 1 }); });
    await frame();
    expect(box("add-task").value).toBe(`look at this\n\n${line}`);
    await press(button("task", "Queue"));
    expect(sent.at(-1)).toMatchObject({ kind: "task", text: `look at this\n\n${line.trim()}` });
    await open();
    expect(box("add-task").value).toBe("");
  });
});

describe("Task's model and effort popover (T408)", () => {
  const pickTrigger = () => host.querySelector<HTMLButtonElement>('[data-add-form="task"] [data-task-pick-trigger]')!;
  const popover = () => document.querySelector<HTMLElement>("[data-task-pick-popover]");
  const modelBtn = (id: string) => document.querySelector<HTMLButtonElement>(`[data-task-pick-popover] [data-pick-model="${id}"]`)!;
  const effortBtn = (id: string) => document.querySelector<HTMLButtonElement>(`[data-task-pick-popover] [data-pick-effort="${id}"]`);

  it("shows only on New task, picks Gemini 4 Neon (Medium by default), persists in draft, sends pick, and resets after submit", async () => {
    await open();
    expect(host.querySelector('[data-add-form="idea"] [data-task-pick]')).toBeNull();
    await tab("Task");

    expect(pickTrigger()).not.toBeNull();
    expect(pickTrigger().textContent).toBe("Claude · Default");
    expect(popover()).toBeNull();

    await press(pickTrigger());
    expect(popover()).not.toBeNull();
    expect([...document.querySelectorAll("[data-task-pick-popover] [data-pick-model]")].map(b => b.textContent)).toEqual([
      "Default", "Opus", "Sonnet", "Gemini 4 Neon", "Gemini 4 Carbon", "Gemini 4 Hydrogen",
    ]);
    expect([...document.querySelectorAll("[data-task-pick-popover] [data-pick-effort]")].map(b => b.textContent)).toEqual([
      "Low", "Medium", "High", "XHigh", "Max",
    ]);

    await press(modelBtn("gemini-4-neon"));
    expect(effortBtn("max")).toBeNull();
    expect(effortBtn("medium")!.getAttribute("aria-pressed")).toBe("true");
    expect(pickTrigger().textContent).toBe("Gemini · Medium");

    await escape();
    expect(pickTrigger().getAttribute("aria-expanded")).toBe("false");
    expect(menu().dataset.open).toBe("true");
    expect(document.activeElement).toBe(pickTrigger());

    await type(box("add-task"), "Run this on Gemini");
    // survives close & reopen
    await escape();
    await open();
    expect(pickTrigger().textContent).toBe("Gemini · Medium");
    await press(button("task", "Queue"));
    expect(sent.at(-1)).toEqual({
      kind: "task",
      text: "Run this on Gemini",
      images: [],
      agent: "agy",
      model: "gemini-4-neon",
      effort: "medium",
    });

    // resets back to Claude default for the next task
    await open();
    expect(pickTrigger().textContent).toBe("Claude · Default");
    await type(box("add-task"), "Default Claude task");
    await press(button("task", "Queue"));
    expect(sent.at(-1)).toEqual({ kind: "task", text: "Default Claude task", images: [] });
  });

  it("picks Claude Opus · High, drops Max when switching to Gemini, and disables XHigh on Gemini 4 Carbon", async () => {
    await open();
    await tab("Task");
    await press(pickTrigger());

    await press(modelBtn("opus"));
    await press(effortBtn("max")!);
    expect(pickTrigger().textContent).toBe("Opus · Max");

    // switching to Gemini drops Max and defaults to Medium
    await press(modelBtn("gemini-4-hydrogen"));
    expect(effortBtn("max")).toBeNull();
    expect(pickTrigger().textContent).toBe("Gemini 4 Hydrogen · Medium");

    // XHigh on Hydrogen clamps to High on Carbon (where XHigh is disabled)
    await press(effortBtn("xhigh")!);
    expect(pickTrigger().textContent).toBe("Gemini 4 Hydrogen · XHigh");
    await press(modelBtn("gemini-4-carbon"));
    expect(effortBtn("xhigh")!.disabled).toBe(true);
    expect(pickTrigger().textContent).toBe("Gemini 4 Carbon · High");

    // switch back to Claude Opus · High and submit
    await press(modelBtn("opus"));
    expect(pickTrigger().textContent).toBe("Opus · High");
    await escape();
    await type(box("add-task"), "Run on Opus High");
    await press(button("task", "Queue"));
    expect(sent.at(-1)).toEqual({
      kind: "task",
      text: "Run on Opus High",
      images: [],
      model: "opus",
      effort: "high",
    });
  });
});
