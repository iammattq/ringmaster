// @vitest-environment jsdom
// T742: a chat's response box (QuestionThread ResponseInput) greys its send arrow while a pasted long text or image is
// uploading (levain ChatInput's submitDisabled, v0.17.0): a click or Enter then sends nothing and nothing is queued
// (D-sendbusy), typing goes on, and the arrow is ready again once the upload settles, landed or failed.
import { act, createElement, useState } from "../board/node_modules/react";
import { createRoot, type Root } from "../board/node_modules/react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement, view: Root;
let ResponseInput: (p: object) => unknown;
/** Each upload's answer, held until the test gives it. */
let uploads: ((answer: object | "lost") => void)[] = [];
let sent: { text: string; images?: string[] }[] = [];

beforeAll(async () => {
  const noop = () => {};
  window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener: noop, removeEventListener: noop, addListener: noop, removeListener: noop, onchange: null, dispatchEvent: () => false })) as never;
  (Element.prototype as unknown as { getAnimations: () => [] }).getAnimations = () => [];
  globalThis.fetch = ((url: string) => String(url).startsWith("/api/upload")
    ? new Promise<Response>((resolve, reject) => { uploads.push(a => (a === "lost" ? reject(new TypeError("network")) : resolve(new Response(JSON.stringify(a))))); })
    : Promise.resolve(new Response("{}", { status: 404 }))) as never;
  ({ ResponseInput } = await import("../board/src/ly1/QuestionThread") as never);
});
beforeEach(async () => {
  uploads = []; sent = [];
  host = document.createElement("div"); document.body.append(host);
  view = createRoot(host);
  await act(async () => { view.render(createElement(Box)); });
});
afterEach(async () => { await act(async () => { view.unmount(); }); host.remove(); });

/** The box as a chat keeps it: its words in state, off while a send is on its way. */
function Box() {
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  return createElement(ResponseInput, {
    id: "r", text, setText, off: sending, setSending, placeholder: "Respond…",
    respond: async (t: string, images?: string[]) => { sent.push(images ? { text: t, images } : { text: t }); return true; },
  });
}
const box = () => host.querySelector<HTMLTextAreaElement>("#r")!;
const arrow = () => host.querySelector<HTMLButtonElement>('button[aria-label="Send"]')!;
const type = async (v: string) => {
  const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
  await act(async () => { set.call(box(), v); box().dispatchEvent(new Event("input", { bubbles: true })); });
};
const click = () => act(async () => { arrow().click(); });
const enter = () => act(async () => { box().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
const LONG = "Build log\n" + "x".repeat(3467);
const paste = (what: "long text" | "image") => act(async () => {
  box().focus();
  const items = what === "image" ? [{ kind: "file", getAsFile: () => new File(["png"], "shot.png", { type: "image/png" }) }] : [{ kind: "string" }];
  const e = new Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(e, "clipboardData", { value: { items, getData: (t: string) => (what === "long text" && t === "text/plain" ? LONG : "") } });
  box().dispatchEvent(e);
});
/** The nth upload settles, and React's effects with it (ImageField's onBusy). */
const settle = (n: number, answer: object | "lost") => act(async () => { uploads[n](answer); await new Promise(r => setTimeout(r, 0)); });

describe("the send arrow while a paste uploads (T742)", () => {
  it.each([["long text", "attachments/p1.txt"], ["image", "attachments/p1.png"]] as const)("a pasted %s: greyed and inert, then ready, and one click sends the words with it once", async (what, image) => {
    await type("here it is");
    expect(arrow().disabled).toBe(false);
    await paste(what);
    expect(uploads).toHaveLength(1);
    expect(arrow().disabled).toBe(true);
    await click(); await enter();
    // the box itself stays on: typing goes on, and the words stay
    expect(box().disabled).toBe(false);
    await type("here it is, all of it");
    expect([arrow().disabled, box().value]).toEqual([true, "here it is, all of it"]);

    await settle(0, { ok: true, image });
    // nothing was queued by the click or Enter
    expect(sent).toEqual([]);
    expect([arrow().disabled, box().value]).toEqual([false, "here it is, all of it"]);
    await click();
    expect(sent).toEqual([{ text: "here it is, all of it", images: [image] }]);
    expect(box().value).toBe("");
  });

  it.each([["refused", { ok: false, error: "too big" }], ["lost", "lost"]] as const)("an upload that is %s leaves the arrow ready, and the words send alone", async (_, answer) => {
    await type("just this");
    await paste("long text");
    expect(arrow().disabled).toBe(true);
    await settle(0, answer);
    expect(arrow().disabled).toBe(false);
    expect(host.querySelector('[role="alert"]')).not.toBeNull();
    await enter();
    expect(sent).toEqual([{ text: "just this" }]);
  });

  it("two pastes: greyed until both have settled", async () => {
    await type("both");
    await paste("long text"); await paste("image");
    expect(uploads).toHaveLength(2);
    await settle(1, { ok: true, image: "attachments/b.png" });
    expect(arrow().disabled).toBe(true);
    await settle(0, { ok: true, image: "attachments/a.txt" });
    expect(arrow().disabled).toBe(false);
    await click();
    expect(sent).toEqual([{ text: "both", images: ["attachments/b.png", "attachments/a.txt"] }]);
  });
});
