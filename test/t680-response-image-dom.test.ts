// @vitest-environment jsdom
// T680: images in a chat's Respond box (QuestionThread ResponseInput: the idea chat's Composer and an Ask answer's
// ReplyBox), as the new-chat box takes them (TodoDialog ImageField): an image pasted, dropped or picked with Add image
// becomes a chip; Send sends the typed words with the images (and a long paste's chip, T669); an image alone can be
// sent; a lost send puts the words and the chips back (T173). A pasted image is the box's only while focus is in it.
import { act, createElement, useState } from "../board/node_modules/react";
import { createRoot, type Root } from "../board/node_modules/react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement, view: Root;
let ResponseInput: (p: object) => unknown;
const uploads: string[] = [];
let sent: { text: string; images?: string[] }[] = [];
let went = true;

beforeAll(async () => {
  const noop = () => {};
  window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener: noop, removeEventListener: noop, addListener: noop, removeListener: noop, onchange: null, dispatchEvent: () => false })) as never;
  (Element.prototype as unknown as { getAnimations: () => [] }).getAnimations = () => [];
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    if (String(url).startsWith("/api/upload")) {
      const type = new Headers(init!.headers).get("content-type") ?? "";
      uploads.push(type);
      const ext = type.startsWith("text/") ? "txt" : "png";
      return new Response(JSON.stringify({ ok: true, image: `attachments/u${uploads.length}.${ext}` }));
    }
    return new Response("{}", { status: 404 });
  }) as never;
  ({ ResponseInput } = await import("../board/src/ly1/QuestionThread") as never);
});
beforeEach(() => {
  uploads.length = 0; sent = []; went = true;
  host = document.createElement("div"); document.body.append(host);
  view = createRoot(host);
});
afterEach(async () => { await act(async () => { view.unmount(); }); host.remove(); });

function Box() {
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  return createElement(ResponseInput, {
    id: "r", text, setText, off: sending, setSending, placeholder: "Respond…",
    respond: async (t: string, images?: string[]) => { sent.push(images ? { text: t, images } : { text: t }); return went; },
  });
}
const box = () => host.querySelector<HTMLTextAreaElement>("#r")!;
const type = async (v: string) => {
  const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
  await act(async () => { set.call(box(), v); box().dispatchEvent(new Event("input", { bubbles: true })); });
};
const png = (name = "shot.png") => new File([new Uint8Array([137, 80, 78, 71])], name, { type: "image/png" });
const pasteImage = (into: Element) => {
  const e = new Event("paste", { bubbles: true, cancelable: true });
  const f = png();
  Object.defineProperty(e, "clipboardData", { value: { items: [{ kind: "file", getAsFile: () => f }], getData: () => "" } });
  into.dispatchEvent(e);
  return e.defaultPrevented;
};
const pasteText = (into: Element, text: string) => {
  const e = new Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(e, "clipboardData", { value: { items: [{ kind: "string" }], getData: (t: string) => (t === "text/plain" ? text : "") } });
  into.dispatchEvent(e);
};
const arrow = () => host.querySelector<HTMLButtonElement>('button[aria-label="Send"]')!;
const imageChips = () => [...host.querySelectorAll('[data-image-field] img')];
const textChips = () => [...host.querySelectorAll("[data-text-chip]")];

describe("an image in the Respond box (T680)", () => {
  it("has the new-chat box's Add image; a pasted image becomes a chip, sent with the typed words, and both leave", async () => {
    await act(async () => { view.render(createElement(Box)); });
    expect(host.querySelector('button[aria-label="Add image"]')).toBeTruthy();
    await type("see this");
    box().focus();
    await act(async () => { expect(pasteImage(box())).toBe(true); });
    await vi.waitFor(() => expect(imageChips()).toHaveLength(1));
    expect(uploads).toEqual(["image/png"]);
    expect(imageChips()[0].getAttribute("alt")).toBe("Image 1");
    await act(async () => { arrow().click(); });
    expect(sent).toEqual([{ text: "see this", images: ["attachments/u1.png"] }]);
    expect([box().value, imageChips().length]).toEqual(["", 0]);
  });

  it("a pasted image is not the box's while focus is elsewhere on the page", async () => {
    await act(async () => { view.render(createElement(Box)); });
    const other = document.createElement("input"); document.body.append(other); other.focus();
    await act(async () => { expect(pasteImage(other)).toBe(false); });
    expect(uploads).toEqual([]);
    other.remove();
  });

  it("a dropped image and a picked one attach too", async () => {
    await act(async () => { view.render(createElement(Box)); });
    const field = host.querySelector("[data-image-field]")!;
    const drop = new Event("drop", { bubbles: true, cancelable: true });
    Object.defineProperty(drop, "dataTransfer", { value: { types: ["Files"], files: [png("a.png")] } });
    await act(async () => { field.dispatchEvent(drop); });
    await vi.waitFor(() => expect(imageChips()).toHaveLength(1));
    const picker = host.querySelector<HTMLInputElement>('input[type="file"]')!;
    expect(picker.getAttribute("aria-label")).toBe("Choose images");
    Object.defineProperty(picker, "files", { value: [png("b.png")], configurable: true });
    await act(async () => { picker.dispatchEvent(new Event("change", { bubbles: true })); });
    await vi.waitFor(() => expect(imageChips()).toHaveLength(2));
  });

  it("an image alone is sent by the Send beside it; with a long paste's chip, both go", async () => {
    await act(async () => { view.render(createElement(Box)); });
    box().focus();
    await act(async () => { pasteImage(box()); });
    await vi.waitFor(() => expect(imageChips()).toHaveLength(1));
    await act(async () => { pasteText(box(), "Build log\n" + "x".repeat(3000)); });
    await vi.waitFor(() => expect(textChips()).toHaveLength(1));
    expect(arrow().disabled).toBe(true);
    await act(async () => { host.querySelector<HTMLButtonElement>("[data-send-chips]")!.click(); });
    expect(sent).toEqual([{ text: "", images: ["attachments/u1.png", "attachments/u2.txt"] }]);
  });

  it("a lost send puts the words and the image back (T173)", async () => {
    went = false;
    await act(async () => { view.render(createElement(Box)); });
    await type("look");
    box().focus();
    await act(async () => { pasteImage(box()); });
    await vi.waitFor(() => expect(imageChips()).toHaveLength(1));
    await act(async () => { arrow().click(); });
    await vi.waitFor(() => expect([box().value, imageChips().length, box().disabled]).toEqual(["look", 1, false]));
  });
});
