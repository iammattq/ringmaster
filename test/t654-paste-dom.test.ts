// @vitest-environment jsdom
// T654: a long paste kept as a file, in the DOM. A paste over 1,500 characters or 30 lines into a box that takes images
// (TodoDialog.tsx ImageField, the one images part every such box uses) is sent as a .txt (api.ts uploadText) and shows
// as a chip beside the images, the text kept out of the box; a shorter paste goes into the box; a paste into another
// box on the page isn't this field's. The chip (TextChip.tsx) shows the first line and size, and opens the text; the
// sent item's chip (Thumbs) reads the text from the board.
import { act, createElement, useState } from "../board/node_modules/react";
import { createRoot, type Root } from "../board/node_modules/react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { isText, pastesAsFile, TEXT } from "../board/src/api";
import { firstLine, sizeOf } from "../board/src/TextChip";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement, view: Root;
let TodoFields: (p: object) => unknown, Thumbs: (p: object) => unknown, labelOf: (l: string[], i: number) => string;
let pictureLabel: (c: string, l: string[], i: number) => string;
const uploads: { type: string; body: string }[] = [];
const served = new Map<string, string>();
let images: string[] = [];

beforeAll(async () => {
  const noop = () => {};
  window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener: noop, removeEventListener: noop, addListener: noop, removeListener: noop, onchange: null, dispatchEvent: () => false })) as never;
  (Element.prototype as unknown as { getAnimations: () => [] }).getAnimations = () => [];
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    if (String(url).startsWith("/api/upload")) {
      // jsdom's Blob: read through its FileReader
      const body = await new Promise<string>(ok => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.readAsText(init!.body as Blob); });
      uploads.push({ type: String((init!.headers as Record<string, string>)["content-type"]), body });
      const image = `attachments/p${uploads.length}.txt`;
      served.set(image, body);
      return new Response(JSON.stringify({ ok: true, image }));
    }
    const p = decodeURIComponent(/path=([^&]+)/.exec(String(url))?.[1] ?? "");
    return served.has(p) ? new Response(served.get(p)) : new Response("{}", { status: 404 });
  }) as never;
  ({ TodoFields, Thumbs, labelOf } = await import("../board/src/ly1/TodoDialog") as never);
  ({ pictureLabel } = await import("../board/src/items") as never);
});
beforeEach(() => {
  uploads.length = 0; images = [];
  host = document.createElement("div"); document.body.append(host);
  view = createRoot(host);
});
afterEach(async () => { await act(async () => { view.unmount(); }); host.remove(); });

/** The fields as a box keeps them: its text and images in state. */
function Fields() {
  const [text, setText] = useState("");
  const [im, setIm] = useState<string[]>([]);
  images = im;
  return createElement("div", null,
    createElement(TodoFields, { id: "box", noun: "idea", text, onText: setText, images: im, onImages: setIm }),
    // another box on the page, not this field's
    createElement("div", null, createElement("textarea", { id: "other" })));
}
const paste = (into: Element, text: string) => {
  const e = new Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(e, "clipboardData", { value: { items: [{ kind: "string" }], getData: (t: string) => (t === "text/plain" ? text : "") } });
  into.dispatchEvent(e);
  return e.defaultPrevented;
};
const box = () => host.querySelector<HTMLTextAreaElement>("#box")!;
const REPORT = "Weekly report\n" + Array.from({ length: 60 }, (_, i) => `Line ${i + 1}: ${"é".repeat(70)}`).join("\n");

describe("the threshold (T654)", () => {
  it("a paste over 1,500 characters or over 30 lines goes as a file; one at or under both, into the box", () => {
    expect([pastesAsFile("x".repeat(1500)), pastesAsFile("x".repeat(1501))]).toEqual([false, true]);
    const lines = (n: number) => Array.from({ length: n }, () => "a").join("\n");
    expect([pastesAsFile(lines(30)), pastesAsFile(lines(31))]).toEqual([false, true]);
    expect(TEXT.bytes).toBe(1024 * 1024);
  });
  it("knows a pasted text by its path, its attachment URL, or the preview's blob", () => {
    expect(["attachments/a.txt", "attachments/a.md", "/api/attachment?path=attachments%2Fa.txt", "blob:x#text"].map(isText)).toEqual([true, true, true, true]);
    expect(["attachments/a.png", "a.txt.png", "blob:x", undefined].map(isText)).toEqual([false, false, false, false]);
  });
  it("names it among its own kind; the chip by its first line and size", () => {
    expect(labelOf(["a.png", "b.txt", "c.txt"], 2)).toBe("Pasted text 2");
    expect(labelOf(["a.png", "b.txt", "c.png"], 2)).toBe("Image 2");
    expect(["a.png", "r.txt"].map((_, i, l) => pictureLabel("T5", l, i))).toEqual(["T5 screenshot", "T5 pasted text"]);
    expect([firstLine("\n  \n  Report: week 3  \nmore"), firstLine("  \n "), firstLine("x".repeat(100)).length]).toEqual(["Report: week 3", "", 80]);
    expect([sizeOf("a".repeat(800)), sizeOf("a".repeat(5222)), sizeOf("é".repeat(600000))]).toEqual(["800 B", "5.1 KB", "1.1 MB"]);
  });
});

describe("a long paste in a box that takes images (T654)", () => {
  it("becomes a chip beside the images, the text kept whole in the file and out of the box", async () => {
    await act(async () => { view.render(createElement(Fields)); });
    box().focus();
    let taken = false;
    await act(async () => { taken = paste(box(), REPORT); });
    expect(taken).toBe(true);
    await vi.waitFor(() => expect([images, host.querySelector('[role="alert"]')?.textContent]).toEqual([["attachments/p1.txt"], undefined]));
    expect(uploads).toEqual([{ type: "text/plain; charset=utf-8", body: REPORT }]);
    expect(box().value).toBe("");
    await vi.waitFor(() => expect(host.querySelector("[data-text-chip-name]")?.textContent).toBe("Weekly report"));
    expect(host.querySelector("[data-text-chip-size]")?.textContent).toBe(sizeOf(REPORT));
    // its ×: the file leaves the item
    await act(async () => { host.querySelector<HTMLButtonElement>('[aria-label="Remove pasted text 1"]')!.click(); });
    expect(images).toEqual([]);
  });
  it("a short paste goes into the box as it always did", async () => {
    await act(async () => { view.render(createElement(Fields)); });
    expect(paste(box(), "a short note")).toBe(false);
    expect(uploads).toEqual([]);
  });
  it("a long paste into another box on the page isn't this field's", async () => {
    await act(async () => { view.render(createElement(Fields)); });
    expect(paste(host.querySelector("#other")!, REPORT)).toBe(false);
    expect(uploads).toEqual([]);
  });
  it("counts in the 4: a full field refuses it and says so", async () => {
    function Full() {
      const [im, setIm] = useState(["attachments/a.png", "attachments/b.png", "attachments/c.png", "attachments/d.png"]);
      return createElement(TodoFields, { id: "box", noun: "idea", text: "", onText: () => {}, images: im, onImages: setIm });
    }
    await act(async () => { view.render(createElement(Full)); });
    await act(async () => { paste(box(), REPORT); });
    expect(uploads).toEqual([]);
    expect(host.querySelector('[role="alert"]')?.textContent).toBe("A feature holds 4 attachments at most");
  });
});

describe("the chip on a sent item (T654)", () => {
  it("reads the text from the board and opens it read-only, every character", async () => {
    served.set("attachments/sent.txt", REPORT);
    await act(async () => { view.render(createElement(Thumbs, { images: ["attachments/a.png", "attachments/sent.txt"] })); });
    await vi.waitFor(() => expect(host.querySelector("[data-text-chip-name]")?.textContent).toBe("Weekly report"));
    expect(host.querySelector('[data-text-chip] button[aria-label^="Remove"]')).toBeNull();
    await act(async () => { host.querySelector<HTMLButtonElement>("[data-text-chip] button")!.click(); });
    await vi.waitFor(() => expect(document.querySelector("[data-text-reader] pre")?.textContent).toBe(REPORT));
  });
  it("says so when the board can't give it", async () => {
    await act(async () => { view.render(createElement(Thumbs, { images: ["attachments/gone.txt"] })); });
    await vi.waitFor(() => expect(host.querySelector("[data-text-chip-name]")?.textContent).toBe("Can't show it"));
  });
});
