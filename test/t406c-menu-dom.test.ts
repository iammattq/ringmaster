// @vitest-environment jsdom
// T406 step 3: the add menu (AddMenu.tsx) opens on Ask, its box focused; its back arrow shows Ask, New task, Save for
// later, in that order; Ask sends a question; Save for later sends an idea (todo.json, as New idea did); a study's New
// brainstorm (T400) opens Ask with its line and starts a brainstorm. Later's fold (columns.tsx useCollapsed) starts shut.
import { act, createElement } from "../board/node_modules/react";
import { createRoot, type Root } from "../board/node_modules/react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AddMenu } from "../board/src/ly1/AddMenu";
import { useCollapsed } from "../board/src/ly1/columns";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement, root: Root;
const sent: { kind: string; text: string }[] = [];
const send = (kind: string) => async (text: string) => { sent.push({ kind, text }); return true; };
const draw = (preset?: { noun: "task" | "idea" | "brainstorm"; text: string; n: number }) =>
  root.render(createElement(AddMenu, { project: "sample-app", addTask: send("task"), addIdea: send("idea"), ask: send("question"), brainstorm: send("brainstorm"), preset }));

const menu = () => host.querySelector<HTMLElement>("[data-fab-menu]")!;
const trigger = () => host.querySelector<HTMLButtonElement>("[data-fab-trigger]")!;
const row = (id: string) => host.querySelector<HTMLButtonElement>(`[data-fab-item="${id}"]`)!;
const box = (id: string) => host.querySelector<HTMLTextAreaElement>(`#${id}-text`)!;
const frame = () => act(async () => { await new Promise(r => requestAnimationFrame(() => r(null))); await new Promise(r => requestAnimationFrame(() => r(null))); });
const press = async (el: HTMLElement) => { await act(async () => { el.click(); }); };
const type = async (el: HTMLTextAreaElement, text: string) => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(el, text);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
};
const submit = async (words: string) => {
  // the form's own button: the level's back button reads "Ask" too
  const b = [...host.querySelectorAll<HTMLButtonElement>(`[data-fab-level="${menu().dataset.level}"] button`)].findLast(x => x.textContent === words)!;
  await press(b);
};
const back = () => host.querySelector<HTMLButtonElement>("[data-fab-back]") ?? [...host.querySelectorAll<HTMLButtonElement>("[data-fab-menu] button")].find(b => /back/i.test(b.getAttribute("aria-label") ?? ""))!;

beforeEach(async () => {
  localStorage.clear(); sent.length = 0;
  window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {} })) as never;
  (Element.prototype as unknown as { getAnimations: () => [] }).getAnimations = () => [];
  host = document.createElement("div"); document.body.append(host);
  root = createRoot(host);
  await act(async () => { draw(); });
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
  delete (Element.prototype as unknown as { getAnimations?: unknown }).getAnimations;
});

describe("the add menu opens on Ask (T406 step 3)", () => {
  it("open, it's Ask's form, its box focused", async () => {
    await press(trigger());
    await frame();
    expect(menu().dataset.open).toBe("true");
    expect(menu().dataset.level).toBe("question");
    expect(host.querySelector("[data-add-form=question]")).not.toBeNull();
    await frame();
    expect(document.activeElement).toBe(box("add-question"));
  });

  it("its back arrow shows the list: Ask, New task, Save for later, in that order", async () => {
    await press(trigger());
    await frame();
    await press(back());
    expect(menu().dataset.level).toBe("list");
    expect([...host.querySelectorAll("[data-fab-item]")].map(r => r.textContent)).toEqual(["Ask", "New task", "Save for later"]);
  });

  it("Ask sends a question", async () => {
    await press(trigger());
    await frame();
    await type(box("add-question"), "which rim?");
    await submit("Ask");
    expect(sent).toEqual([{ kind: "question", text: "which rim?" }]);
  });

  it("Save for later sends an idea (New idea's form and draft: todo.json)", async () => {
    await press(trigger());
    await frame();
    await press(back());
    await press(row("idea"));
    await type(box("add-todo"), "tune audio");
    await submit("Save");
    expect(sent).toEqual([{ kind: "idea", text: "tune audio" }]);
  });

  it("a study's New brainstorm opens Ask with its line and starts a brainstorm", async () => {
    await act(async () => { draw({ noun: "brainstorm", text: "From the study “Rims” (x): ", n: 1 }); });
    await frame();
    expect(menu().dataset.level).toBe("question");
    expect(box("add-question").value).toBe("From the study “Rims” (x): ");
    expect(host.textContent).toContain("Starts a brainstorm");
    await type(box("add-question"), "From the study “Rims” (x): which first?");
    await submit("Ask");
    expect(sent).toEqual([{ kind: "brainstorm", text: "From the study “Rims” (x): which first?" }]);
    // the next ask is a plain question again
    await press(trigger());
    await frame();
    await type(box("add-question"), "and the phone?");
    await submit("Ask");
    expect(sent.at(-1)).toEqual({ kind: "question", text: "and the phone?" });
  });

  it("the brainstorm mark goes with the study's line: emptied, Ask is a plain question again (review 1)", async () => {
    await act(async () => { draw({ noun: "brainstorm", text: "From the study “Rims” (x): ", n: 1 }); });
    await frame();
    expect(host.textContent).toContain("Starts a brainstorm");
    await type(box("add-question"), "");
    expect(host.textContent).not.toContain("Starts a brainstorm");
    expect(localStorage.getItem("ringmaster.draft.sample-app.add-question-kind")).toBeNull();
    await type(box("add-question"), "which first?");
    await submit("Ask");
    expect(sent).toEqual([{ kind: "question", text: "which first?" }]);
  });

  it("left empty as the menu closes, the next open is a plain question (review 1)", async () => {
    await act(async () => { draw({ noun: "brainstorm", text: "From the study “Rims” (x): ", n: 1 }); });
    await frame();
    await type(box("add-question"), "   ");
    await press(trigger()); // closes
    await act(async () => { draw(); });
    await press(trigger());
    await frame();
    expect(menu().dataset.level).toBe("question");
    expect(host.textContent).not.toContain("Starts a brainstorm");
    await type(box("add-question"), "and the phone?");
    await submit("Ask");
    expect(sent.at(-1)).toEqual({ kind: "question", text: "and the phone?" });
  });

  it("a study's New task still opens New task", async () => {
    await act(async () => { draw({ noun: "task", text: "From the study “Rims” (x): ", n: 1 }); });
    await frame();
    expect(menu().dataset.level).toBe("task");
    expect(box("add-task").value).toBe("From the study “Rims” (x): ");
  });
});

describe("Later's fold starts shut (useCollapsed with shut)", () => {
  function Probe() {
    const [shut, toggle] = useCollapsed("ideas", true);
    return createElement("button", { id: "probe", onClick: toggle }, shut ? "shut" : "open");
  }
  const probe = () => host.querySelector<HTMLButtonElement>("#probe")!;
  it("shut with nothing kept; open keeps \"0\"; shut again clears it; a kept \"1\" stays shut", async () => {
    await act(async () => { root.render(createElement(Probe)); });
    expect(probe().textContent).toBe("shut");
    await press(probe());
    expect(probe().textContent).toBe("open");
    expect(localStorage.getItem("ringmaster:collapsed:ideas")).toBe("0");
    await press(probe());
    expect(probe().textContent).toBe("shut");
    expect(localStorage.getItem("ringmaster:collapsed:ideas")).toBeNull();
    localStorage.setItem("ringmaster:collapsed:ideas", "0");
    await act(async () => { root.unmount(); });
    root = createRoot(host);
    await act(async () => { root.render(createElement(Probe)); });
    expect(probe().textContent).toBe("open");
  });
});
