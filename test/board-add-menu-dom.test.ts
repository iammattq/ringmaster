// @vitest-environment jsdom
// T259 (D-T259menu): the board's add menu (AddMenu.tsx, levain's FabMenu) in a DOM, driven by React itself
// (react-dom/client and act): it opens on Ask (T406 step 3; its back arrow and Escape show Ask, New task and Save for
// later); each slides to its form; a draft survives a close and a reopen, and going back to the list; sending one calls
// the board with its text and closes it; Escape steps back from a form, then closes; open, it keeps the closed fill (levain v0.14.0);
// closed, it doesn't hold off a new version's reload (update.ts); another project's board closes it.
import fs from "node:fs";
import path from "node:path";
import { act, createElement } from "../board/node_modules/react";
import { createRoot, type Root } from "../board/node_modules/react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AddMenu, type TaskPick } from "../board/src/ly1/AddMenu";
import { busy } from "../board/src/update";

// T312 (D-T312A): the open menu's softer focused edge, its selector as board.css has it
const css = fs.readFileSync(path.join(import.meta.dirname, "../board/src/ly1/board.css"), "utf8");
const FOCUS_EDGE = /^(\.rmb \[data-fab-content\] textarea[^{]*) \{ border-color: var\(--rm-add-focus\)/m.exec(css)?.[1] ?? "";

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
const row = (id: string) => host.querySelector<HTMLButtonElement>(`[data-fab-item="${id}"]`)!;
const box = (id: string) => host.querySelector<HTMLTextAreaElement>(`#${id}-text`)!;
// the last: a level's back button reads its row's label, and Ask's label is its verb too (T406 step 3)
const button = (level: string, words: string) => [...host.querySelectorAll<HTMLButtonElement>(`[data-fab-level="${level}"] button`)].findLast(b => b.textContent === words)!;
const press = async (el: HTMLElement) => { await act(async () => { el.click(); }); };
const type = async (el: HTMLTextAreaElement, text: string) => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(el, text);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
};
// T406 step 3: the menu opens on Ask (its row pressed a frame after it opens); `open` waits for it, `list` steps back
const frame = () => act(async () => { await new Promise(r => requestAnimationFrame(() => r(null))); await new Promise(r => requestAnimationFrame(() => r(null))); });
const open = async () => { await press(trigger()); await frame(); };
const list = async () => { await open(); await escape(); };
const escape = async () => { await act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); }); };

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

describe("the board's add menu in a DOM", () => {
  it("closed at first; opens on Ask (T406 step 3); its list: Ask, New task, Save for later", async () => {
    expect(menu().dataset.open).toBe("false");
    await open();
    expect(menu().dataset.open).toBe("true");
    expect(menu().dataset.level).toBe("question");
    await escape();
    expect(menu().dataset.level).toBe("list");
    expect([...host.querySelectorAll("[data-fab-item]")].map(r => r.textContent)).toEqual(["Ask", "New task", "Save for later"]);
  });

  it("open, the panel keeps the closed fill and its text (levain v0.14.0's openFill), its contents in light mode's colours", async () => {
    const bg = () => menu().style.getPropertyValue("--fab-bg"), fg = () => menu().style.getPropertyValue("--fab-fg");
    const closed = [bg(), fg()];
    await press(trigger());
    expect([bg(), fg()]).toEqual(closed);
    expect(bg()).toBe("var(--fab-fill)");
    expect(menu().querySelector("[role=dialog]")!.getAttribute("data-levain-scheme")).toBe("light");
  });

  it("a row slides to its form; Escape steps back to the list, then closes", async () => {
    await list();
    await press(row("idea"));
    expect(menu().dataset.level).toBe("idea");
    await escape();
    expect(menu().dataset.level).toBe("list");
    expect(menu().dataset.open).toBe("true");
    await escape();
    expect(menu().dataset.open).toBe("false");
  });

  it("a draft survives a close and a reopen, and a trip back to the list and into another form", async () => {
    await list();
    await press(row("question"));
    await type(box("add-question"), "Why is the search slow?");
    await press(trigger()); // closes
    expect(menu().dataset.open).toBe("false");
    await open();
    expect(menu().dataset.level).toBe("question"); // T406 step 3: it reopens on Ask
    expect(box("add-question").value).toBe("Why is the search slow?");
    await escape();
    await press(row("task"));
    await type(box("add-task"), "Split the settings page into tabs");
    await escape();
    await press(row("question"));
    expect(box("add-question").value).toBe("Why is the search slow?");
    expect(box("add-task").value).toBe("Split the settings page into tabs");
    // kept as the dialogs kept theirs: per project, through a reload
    expect([...Object.keys(localStorage)].some(k => k.includes("add-question"))).toBe(true);
  });

  it("each form sends to its own action and closes the menu; the sent draft goes", async () => {
    for (const [id, field, verb] of [["task", "add-task", "Queue"], ["idea", "add-todo", "Save"], ["question", "add-question", "Ask"]] as const) {
      await open();
      expect(menu().dataset.level).toBe("question"); // after a send too (T406 step 3)
      await escape();
      await press(row(id));
      await type(box(field), `  a ${id}  `);
      await press(button(id, verb));
      expect(menu().dataset.open).toBe("false");
      expect(box(field).value).toBe("");
    }
    expect(sent).toEqual([{ kind: "task", text: "a task", images: [] }, { kind: "idea", text: "a idea", images: [] }, { kind: "question", text: "a question", images: [] }]);
  });

  it("a pasted image goes to the form in view only, not the other two (they stay mounted, inert)", async () => {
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
      await paste(); // closed: every form is inert
      expect([images("add-task"), images("add-todo"), images("add-question")]).toEqual(["", "", ""]);
      await list();
      await press(row("idea"));
      await paste();
      expect(images("add-todo")).toContain("attachments/pasted.png");
      expect([images("add-task"), images("add-question")]).toEqual(["", ""]);
    } finally { globalThis.fetch = fetchWas; }
  });

  it("closed, with a draft in a form, it doesn't hold off a new version's reload; open, it does (update.ts's busy)", async () => {
    expect(busy()).toMatchObject({ dialog: false, unsent: false });
    await list();
    expect(busy().dialog).toBe(true);
    await press(row("idea"));
    await type(box("add-todo"), "half an idea");
    expect(busy()).toMatchObject({ dialog: true, unsent: true });
    await press(trigger()); // closes, the draft kept
    expect(box("add-todo").value).toBe("half an idea");
    expect(busy()).toMatchObject({ dialog: false, unsent: false });
  });

  it("T312: the softer focused edge (board.css) lands on a focused box, not on one in error (its red stays)", async () => {
    expect(FOCUS_EDGE).toContain(":focus");
    document.body.classList.add("rmb");
    try {
      await list();
      await press(row("idea"));
      const el = box("add-todo");
      await act(async () => { el.focus(); });
      expect(document.activeElement).toBe(el);
      expect(el.getAttribute("aria-invalid")).toBe("false");
      expect(el.matches(FOCUS_EDGE)).toBe(true);
      // past the cap the field is in error: aria-invalid, levain's red border and ring
      await type(el, "x".repeat(2001));
      expect(el.getAttribute("aria-invalid")).toBe("true");
      expect(document.activeElement).toBe(el);
      expect(el.matches(FOCUS_EDGE)).toBe(false);
      // and never a box outside the menu
      const out = document.createElement("textarea"); document.body.append(out); out.focus();
      expect(out.matches(FOCUS_EDGE)).toBe(false);
      out.remove();
    } finally { document.body.classList.remove("rmb"); }
  });

  it("an empty form can't send", async () => {
    await list();
    await press(row("task"));
    expect(button("task", "Queue").disabled).toBe(true);
  });

  it("another project's board closes it; that project's drafts are its own", async () => {
    await list();
    await press(row("idea"));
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
  const frame = () => act(async () => { await new Promise(r => requestAnimationFrame(() => r(null))); });

  // T406 step 3: New brainstorm is Ask's form, its draft marked a brainstorm (t406c-menu-dom.test.ts sends it)
  for (const [noun, id] of [["task", "add-task"], ["brainstorm", "add-question"], ["idea", "add-todo"]] as const) {
    it(`opens on the ${noun} form, the study named and linked in its draft`, async () => {
      await act(async () => { draw("sample-app", { noun, text: line, n: 1 }); });
      await frame();
      expect(menu().dataset.open).toBe("true");
      expect(box(id).value).toBe(line);
    });
  }

  it("after what's in the draft, once; sent, the next open of that form starts empty", async () => {
    await list(); await press(row("task"));
    await type(box("add-task"), "look at this");
    await escape(); await escape();
    await act(async () => { draw("sample-app", { noun: "task", text: line, n: 1 }); });
    await frame();
    expect(box("add-task").value).toBe(`look at this\n\n${line}`);
    await press(button("task", "Queue"));
    expect(sent.at(-1)).toMatchObject({ kind: "task", text: `look at this\n\n${line.trim()}` });
    await list(); await press(row("task"));
    expect(box("add-task").value).toBe("");
  });
});

describe("New task model and effort popover (T408)", () => {
  const pickTrigger = () => host.querySelector<HTMLButtonElement>('[data-add-form="task"] [data-task-pick-trigger]')!;
  const popover = () => document.querySelector<HTMLElement>("[data-task-pick-popover]");
  const modelBtn = (id: string) => document.querySelector<HTMLButtonElement>(`[data-task-pick-popover] [data-pick-model="${id}"]`)!;
  const effortBtn = (id: string) => document.querySelector<HTMLButtonElement>(`[data-task-pick-popover] [data-pick-effort="${id}"]`);

  it("shows only on New task, picks Gemini 4 Neon (Medium by default), persists in draft, sends pick, and resets after submit", async () => {
    await list();
    await press(row("idea"));
    expect(host.querySelector('[data-add-form="idea"] [data-task-pick]')).toBeNull();
    await escape();
    await press(row("task"));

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
    expect(menu().dataset.level).toBe("task");
    expect(document.activeElement).toBe(pickTrigger());

    await type(box("add-task"), "Run this on Gemini");
    // survives close & reopen
    await escape(); await escape();
    await list(); await press(row("task"));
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
    await list(); await press(row("task"));
    expect(pickTrigger().textContent).toBe("Claude · Default");
    await type(box("add-task"), "Default Claude task");
    await press(button("task", "Queue"));
    expect(sent.at(-1)).toEqual({ kind: "task", text: "Default Claude task", images: [] });
  });

  it("picks Claude Opus · High, drops Max when switching to Gemini, and disables XHigh on Gemini 4 Carbon", async () => {
    await list();
    await press(row("task"));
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
