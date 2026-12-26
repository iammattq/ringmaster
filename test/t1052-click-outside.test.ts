// @vitest-environment jsdom
// T1052: a press outside a window closes one that only informs, never one that needs a response, and one with a box only
// while the box is empty (board/src/windows.ts). The first part reads the board's source: every window it opens names its
// kind. The rest drives the rule, then levain's own windows and the approvals list under it, in a DOM.
import fs from "node:fs";
import path from "node:path";
import { act, createElement as h, useState, type ReactNode } from "../board/node_modules/react";
import { createRoot, type Root } from "../board/node_modules/react-dom/client";
import { BottomSheet, Popover, StatusCardDialog } from "../board/node_modules/@levain/ui-react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AddMenu } from "../board/src/ly1/AddMenu";
import { closesWhole } from "../board/src/ly1/TodoDialog";
import { Tray } from "../board/src/ly1/Tray";
import { closes, holdsWords, WINDOWS, type WindowName } from "../board/src/windows";

const SRC = path.join(import.meta.dirname, "../board/src");
const files = fs.readdirSync(SRC, { recursive: true, encoding: "utf8" }).filter(f => /\.tsx?$/.test(f)).map(f => f.replaceAll("\\", "/"))
  // the Flow map's own details are T1051's
  .filter(f => !f.startsWith("flow/") && f !== "windows.ts");
const TAG = /<(StatusCardDialog|StatusCardDialogStack|Modal|ConfirmationModal|BottomSheet|Drawer|Popover|FabMenu|ImageViewer)(?=\s)/g;

/** The text from `at` to where its brackets close: a tag to its `>`, a call's first argument to its comma. */
const upTo = (s: string, at: number, end: string) => {
  let depth = 0;
  for (let i = at; i < s.length; i++) {
    if (!depth && s[i] === end && s[i - 1] !== "=") return s.slice(at, i);
    if ("({[".includes(s[i]!)) depth++; else if (")}]".includes(s[i]!)) depth--;
  }
  return s.slice(at);
};
/** The names a piece of source gives its window: closes('note', …), closes(gone ? 'gone-item' : 'pair', …). */
const KINDS_OF_ITEM = ["decide", "look", "run"]; // closes(… : shown.kind, …)
const namesIn = (s: string) => [...s.matchAll(/\b(?:closes|stays)\(/g)].flatMap(m => {
  const arg = upTo(s, m.index + m[0].length, ",");
  return [...[...arg.matchAll(/(?:^|[?:]\s*)'([^']+)'/g)].map(x => x[1]!), ...(/shown\.kind$/.test(arg) ? KINDS_OF_ITEM : [])];
});
/** Every window tag in a file that names no kind the table knows. */
const unnamed = (s: string) => [...s.matchAll(TAG)].map(m => upTo(s, m.index + 1, ">")).filter(tag => {
  const names = namesIn(tag);
  return !names.length || names.some(n => !(n in WINDOWS));
});

describe("every window says which it is", () => {
  const source = Object.fromEntries(files.map(f => [f, fs.readFileSync(path.join(SRC, f), "utf8")]));

  it("at each of levain's windows the board opens", () => {
    expect(files.flatMap(f => unnamed(source[f]!).map(tag => `${f}: <${tag.slice(0, 90)}`))).toEqual([]);
    expect(files.reduce((n, f) => n + [...source[f]!.matchAll(TAG)].length, 0)).toBeGreaterThan(25);
  });
  it("and a new one with no name, or one the table lacks, is caught", () => {
    expect(unnamed("<Modal isOpen={open} onClose={() => setOpen(false)} title=\"New\">")).toHaveLength(1);
    expect(unnamed("<Popover open={open} onOpenChange={closes('nobody', setOpen)}>")).toHaveLength(1);
    expect(unnamed("<Popover open={open} onOpenChange={closes('more', setOpen)}>")).toEqual([]);
  });
  it("at each window the board draws itself", () => {
    // its own watch for a press outside (or a click on its own backdrop), by the file it is in
    const own = { "ly1/HeadPopover.tsx": "head", "ly1/Switcher.tsx": "switcher", "ly1/PhoneMenu.tsx": "phone-menu", "ly1/Tray.tsx": "approvals", "stack/CardStack.tsx": "for-you" };
    for (const [f, name] of Object.entries(own)) expect(namesIn(source[f]!), f).toContain(name);
    // a file that listens for presses, or draws a dialog, and isn't above has to say here why it closes nothing
    const other = {
      "items.tsx": "keeps a press on a control from the card under it", "ly1/shape/Highlights.tsx": "reads the words being picked",
      "phone/Debug.tsx": "logs presses",
      "ly1/PmPanel.tsx": "a panel beside the map: a press outside never closed it",
      "settings/Settings.tsx": "the whole screen: no outside", "add-project/AddProject.tsx": "the whole screen: no outside",
    };
    const found = files.filter(f => /addEventListener\('(pointerdown|mousedown)'/.test(source[f]!) || /<[a-zA-Z.]+[^<>]*\srole="dialog"/.test(source[f]!));
    expect(found.filter(f => !(f in own) && !(f in other))).toEqual([]);
  });
  it("and no name is left over", () => {
    const used = new Set(files.flatMap(f => namesIn(source[f]!)));
    expect(Object.keys(WINDOWS).filter(n => !used.has(n))).toEqual([]);
  });
});

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement, root: Root, under: HTMLButtonElement;
const beneath = vi.fn();
let phone = false;

beforeEach(() => {
  phone = false; localStorage.clear(); beneath.mockClear();
  window.matchMedia = ((q: string) => ({ matches: phone && /max-width/.test(q), media: q, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false, onchange: null })) as never;
  (Element.prototype as unknown as { getAnimations: () => [] }).getAnimations = () => [];
  (globalThis as Record<string, unknown>).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
  host = document.createElement("div"); under = document.createElement("button");
  under.addEventListener("click", beneath); under.addEventListener("pointerdown", beneath);
  document.body.append(host, under);
  root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); under.remove(); document.body.innerHTML = ""; });

const draw = (node: ReactNode) => act(async () => { root.render(node); });
/** A whole press, as a browser sends it. */
const press = (el: Element) => act(async () => {
  for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]) el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true }));
});
const key = (k: string) => act(async () => { (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });
const wait = (ms: number) => act(async () => { await new Promise(r => setTimeout(r, ms)); });

const asked = vi.fn();
function Dialog({ name, children }: { name: WindowName; children?: ReactNode }) {
  const [open, setOpen] = useState(true);
  return h(StatusCardDialog, { id: "x", open, onClose: closes(name, () => { asked(); setOpen(false); }), title: "A window", kind: { label: "Decide" }, children } as never);
}
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
/** Where a press outside lands: the desktop's overlay round the panel, the phone's scrim beside it. */
const outside = () => (phone ? document.querySelector("[data-sheet-overlay]")!.firstElementChild! : dialog()!.parentElement!);

describe.each([["a dialog on the computer", false], ["a sheet on the phone", true]])("%s", (_, onPhone) => {
  beforeEach(() => { phone = onPhone; asked.mockClear(); });

  it("that needs a response stays, its words whole; its ✕ closes it", async () => {
    await draw(h(Dialog, { name: "decide" }, h("textarea", { defaultValue: "half a thought" })));
    await press(outside());
    expect(asked).not.toHaveBeenCalled();
    expect(document.querySelector("textarea")!.value).toBe("half a thought");
    await press(dialog()!.querySelector('button[aria-label="Close"]')!);
    expect(asked).toHaveBeenCalledTimes(1);
  });
  it("that needs a response closes on Escape, after a press outside too", async () => {
    await draw(h(Dialog, { name: "alarm" }));
    await press(outside());
    await key("Escape");
    expect(asked).toHaveBeenCalledTimes(1);
  });
  it("that only informs closes", async () => {
    await draw(h(Dialog, { name: "review" }));
    await press(outside());
    expect(asked).toHaveBeenCalledTimes(1);
  });
  it("with a box closes only while it is empty", async () => {
    await draw(h(Dialog, { name: "ticket" }, h("textarea")));
    const box = document.querySelector("textarea")!;
    box.value = "half a thought";
    await press(outside());
    expect(asked).not.toHaveBeenCalled();
    box.value = "  \n";
    await press(outside());
    expect(asked).toHaveBeenCalledTimes(1);
  });
});

describe("what counts as typed", () => {
  const holds = (html: string) => { const d = document.createElement("div"); d.innerHTML = html; return holdsWords(d); };
  it("words in a field, or an image attached to one", () => {
    expect(holds('<input type="text" value="a">')).toBe(true);
    expect(holds('<input value="a">')).toBe(true);
    expect(holds('<div data-image-field><ul aria-label="Images"><li></li></ul></div>')).toBe(true);
  });
  it("not a switch, a field put away, a picture only shown, or one that saves as it closes", () => {
    expect(holds('<input type="checkbox" value="on" checked><input type="radio" value="a">')).toBe(false);
    expect(holds('<div inert><textarea>a</textarea></div><div aria-hidden="true"><textarea>a</textarea></div>')).toBe(false);
    expect(holds('<ul aria-label="Images"><li></li></ul>')).toBe(false);
    expect(holds('<fieldset data-saves-itself="true"><textarea>a</textarea></fieldset>')).toBe(false);
  });
  it("a note's words, unless they are as they were or closing saves them", () => {
    const was = { text: "A line", images: ["a.png"] }, open = { gone: false, busy: false }, gone = { gone: true, busy: false };
    expect(closesWhole(was, was, open)).toBe(true);
    expect(closesWhole(was, { ...was, text: "Another" }, open)).toBe(true);
    // emptied with an image added, too long, or an image still on its way: closing wouldn't save it
    expect(closesWhole(was, { text: " ", images: ["a.png", "b.png"] }, open)).toBe(false);
    expect(closesWhole(was, { ...was, text: "x".repeat(20_000) }, open)).toBe(false);
    expect(closesWhole(was, was, { gone: false, busy: true })).toBe(false);
    // the note left To do while open: an edit has nowhere to go
    expect(closesWhole(was, { ...was, text: "Another" }, gone)).toBe(false);
    expect(closesWhole(was, was, gone)).toBe(true);
  });
});

describe("a window with nothing drawn behind it", () => {
  function Note({ name }: { name: WindowName }) {
    const [open, setOpen] = useState(true);
    return h(Popover, { label: "A note", open, onOpenChange: closes(name, setOpen), trigger: (p: object) => h("button", p, "Open"), children: h("textarea") } as never);
  }
  const pop = () => document.querySelector("[data-popover]");

  it("with words typed stays, and the press reaches nothing under it; the next one does its own work", async () => {
    await draw(h(Note, { name: "highlight" }));
    const box = document.querySelector("textarea")!;
    box.value = "why";
    await press(under);
    expect(pop()).not.toBeNull();
    expect(beneath).not.toHaveBeenCalled();
    box.value = "";
    await press(under);
    expect(beneath).toHaveBeenCalledTimes(2); // its pointerdown and its click
  });
  it("lets a key's click through after a press that ended with none", async () => {
    await draw(h(Note, { name: "highlight" }));
    document.querySelector("textarea")!.value = "why";
    await act(async () => { under.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, cancelable: true })); });
    await key("Enter");
    await act(async () => { under.click(); });
    expect(beneath).toHaveBeenCalledTimes(1);
  });
  it("the + window stays, and its own button still closes it", async () => {
    await draw(h(AddMenu, { project: "sample-app", addTask: async () => true, ask: async () => true } as never));
    const trigger = host.querySelector<HTMLButtonElement>("[data-fab-trigger]")!;
    await press(trigger); await wait(50);
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    await press(under);
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    expect(beneath).not.toHaveBeenCalled();
    await press(trigger);
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    await press(under);
    expect(beneath).toHaveBeenCalledTimes(2);
  });
  it("the approvals list stays; its ✕ closes it", async () => {
    const line = { id: "D1", title: "Merge the sample", words: "Merge", branch: "feature/sample", head: "abc1234" };
    const view = { entries: [{ key: "D1", ids: ["D1"], lines: [line], answers: [] }], notes: [], sending: false, stale: {}, pointed: false };
    await draw(h(Tray, { view, onTake: () => {}, onSend: async () => {}, onHush: () => {}, onPointed: () => {} } as never));
    const fab = host.querySelector<HTMLButtonElement>("button[aria-expanded]")!;
    await press(fab);
    await press(under);
    expect(fab.getAttribute("aria-expanded")).toBe("true");
    expect(beneath).not.toHaveBeenCalled();
    await press(host.querySelector(".tray-x")!);
    expect(fab.getAttribute("aria-expanded")).toBe("false");
  });
  it("one that only informs closes, and the press goes where it was meant", async () => {
    await draw(h(Note, { name: "more" }));
    await press(under);
    expect(beneath).toHaveBeenCalledTimes(2);
  });
});
