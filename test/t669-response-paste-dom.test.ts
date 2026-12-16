// @vitest-environment jsdom
// T669: a long paste in a chat's Respond box (QuestionThread ResponseInput: the idea chat's Composer and an Ask
// answer's ReplyBox). A paste over the cap is kept as a .txt chip under the box (TodoDialog ImageField; images too
// since T680, test/t680-*), never refused as too long; Send sends the typed words with it; a chip alone can be sent (Enter in the
// box, or the Send beside it); a lost send puts the words and the chip back (T173).
import { act, createElement, useState } from "../board/node_modules/react";
import { createRoot, type Root } from "../board/node_modules/react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement, view: Root;
let ResponseInput: (p: object) => unknown, sendResponse: (...a: unknown[]) => boolean;
let upload: Promise<Response>;
const uploads: string[] = [];
let sent: { text: string; images?: string[] }[] = [];
let went = true;

beforeAll(async () => {
  const noop = () => {};
  window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener: noop, removeEventListener: noop, addListener: noop, removeListener: noop, onchange: null, dispatchEvent: () => false })) as never;
  (Element.prototype as unknown as { getAnimations: () => [] }).getAnimations = () => [];
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    if (String(url).startsWith("/api/upload")) {
      upload = new Promise<string>((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(String(r.result));
        r.onerror = () => reject(r.error);
        r.readAsText(init!.body as Blob);
      }).then(body => {
        uploads.push(body);
        return new Response(JSON.stringify({ ok: true, image: `attachments/p${uploads.length}.txt` }));
      });
      return upload;
    }
    return new Response("{}", { status: 404 });
  }) as never;
  ({ ResponseInput, sendResponse } = await import("../board/src/ly1/QuestionThread") as never);
});
beforeEach(() => {
  uploads.length = 0; sent = []; went = true;
  host = document.createElement("div"); document.body.append(host);
  view = createRoot(host);
});
afterEach(async () => { await act(async () => { view.unmount(); }); host.remove(); });

/** The box as a chat keeps it: its words in state, off while a send is on its way. */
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
const paste = (into: Element, text: string) => {
  const e = new Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(e, "clipboardData", { value: { items: [{ kind: "string" }], getData: (t: string) => (t === "text/plain" ? text : "") } });
  into.dispatchEvent(e);
  return e.defaultPrevented;
};
const arrow = () => host.querySelector<HTMLButtonElement>('button[aria-label="Send"]')!;
const chips = () => [...host.querySelectorAll("[data-text-chip]")];
// the designer's screenshot: 3,477 characters
const LONG = "Build log\n" + "x".repeat(3467);

// The chip renders before ImageField's effect clears ResponseInput's busy flag.
// Finish the upload inside act so React flushes that effect before Send or Enter.
async function pasteLong() {
  await act(async () => { expect(paste(box(), LONG)).toBe(true); });
  await act(async () => { await upload; });
  expect(chips()).toHaveLength(1);
}

describe("a long paste in the Respond box (T669)", () => {
  it("becomes a chip, not the cap's error; Send sends the typed words with it, and both leave the box", async () => {
    await act(async () => { view.render(createElement(Box)); });
    await type("here is the log");
    await pasteLong();
    expect(uploads).toEqual([LONG]);
    expect(box().value).toBe("here is the log");
    expect(host.textContent).not.toContain("the most is 2,000");
    await act(async () => { arrow().click(); });
    expect(sent).toEqual([{ text: "here is the log", images: ["attachments/p1.txt"] }]);
    expect([box().value, chips().length]).toEqual(["", 0]);
  });

  it("a chip alone is sent: by the Send beside it, or Enter in the empty box", async () => {
    await act(async () => { view.render(createElement(Box)); });
    expect(host.querySelector("[data-send-chips]")).toBeNull();
    await pasteLong();
    // levain's arrow is off while the box is empty; the Send beside the chip takes its place
    expect(arrow().disabled).toBe(true);
    await act(async () => { host.querySelector<HTMLButtonElement>("[data-send-chips]")!.click(); });
    expect(sent).toEqual([{ text: "", images: ["attachments/p1.txt"] }]);

    await act(async () => { view.render(createElement("div")); });
    await act(async () => { view.render(createElement(Box)); });
    await pasteLong();
    await act(async () => { box().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
    expect(sent.at(-1)).toEqual({ text: "", images: ["attachments/p2.txt"] });
  });

  it("a lost send puts the words and the chip back (T173)", async () => {
    went = false;
    await act(async () => { view.render(createElement(Box)); });
    await type("read this");
    await pasteLong();
    await act(async () => { arrow().click(); });
    expect(sent).toEqual([{ text: "read this", images: ["attachments/p1.txt"] }]);
    await vi.waitFor(() => expect([box().value, chips().length, box().disabled]).toEqual(["read this", 1, false]));
  });

  it("a short paste goes into the box, and a typed response still sends alone", async () => {
    await act(async () => { view.render(createElement(Box)); });
    expect(paste(box(), "a short note")).toBe(false);
    await type("just words");
    await act(async () => { arrow().click(); });
    expect(sent).toEqual([{ text: "just words" }]);
    expect(uploads).toEqual([]);
  });
});

describe("sendResponse with chips (T669)", () => {
  const run = (text: string, images: string[], ok: boolean) => {
    let t = text, im = images;
    const respond = vi.fn(async () => ok);
    const r = sendResponse(text, respond, (f: (x: string) => string) => { t = f(t); }, () => {}, { images, setImages: (f: (x: string[]) => string[]) => { im = f(im); } });
    return { r, respond, get t() { return t; }, get im() { return im; } };
  };
  it("sends a chip with no words; nothing with neither", () => {
    const a = run("  ", ["attachments/a.txt"], true);
    expect([a.r, a.im]).toEqual([true, []]);
    expect(a.respond).toHaveBeenCalledWith("", ["attachments/a.txt"]);
    expect(run(" ", [], true).respond).not.toHaveBeenCalled();
  });
  it("a lost send brings the chip back", async () => {
    const a = run("x", ["attachments/a.txt"], false);
    await Promise.resolve(); await Promise.resolve();
    expect([a.t, a.im]).toEqual(["x", ["attachments/a.txt"]]);
  });
});
