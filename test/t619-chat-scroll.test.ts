// @vitest-environment jsdom
// T619: every board chat scrolls the way ChatGPT and Claude do (board/src/ly1/QuestionThread.tsx's useFollow, the one
// helper the question thread, the card chat and the idea chat share). A response sent goes to the top of the view, with
// room under the thread when it is short, and stays there while the answer streams in; opening lands on the end; the
// "↑ Top of reply" arrow shows only while the latest reply's start is above the view. The decisions as functions, then
// the hook itself in a DOM with the geometry faked (jsdom lays nothing out): a box whose rows have set heights.
import { act, createElement, useRef } from "../board/node_modules/react";
import { createRoot, type Root } from "../board/node_modules/react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { afterScroll, latestReply, onGrow, onMessages, pinPlace, replyAbove, sentKey, useFollow, Jumps, type Message, type Scroller } from "../board/src/ly1/QuestionThread";

const you = (key: string): Message => ({ key, from: "you", at: "", text: "x" });
const pm = (key: string, waiting = false): Message => ({ key, from: "pm", at: "", text: waiting ? "" : "y", ...(waiting ? { waiting } : {}) });
const event = (key: string): Message => ({ key, from: "event", at: "", text: "z" });

describe("the decisions (T619)", () => {
  it("a response just sent pins; one seen before doesn't", () => {
    expect(sentKey([pm("a"), you("b"), pm("c", true)])).toBe("b");
    expect(sentKey([you("b"), pm("c")])).toBeUndefined();
    expect(onMessages("end", true, [pm("a"), you("b"), pm("c", true)], "z")).toEqual({ mode: "pin", move: "pin" });
    expect(onMessages("free", false, [pm("a"), you("b")], undefined)).toEqual({ mode: "pin", move: "pin" });
    expect(onMessages("end", true, [pm("a"), you("b"), pm("c", true)], "b")).toEqual({ mode: "free" });
  });
  it("pinned, it stays pinned as the answer comes, streams and lands", () => {
    expect(onMessages("pin", false, [you("b"), pm("c", true)], "b")).toEqual({ mode: "pin" });
    expect(onMessages("pin", true, [you("b"), pm("c")], "b")).toEqual({ mode: "pin" });
  });
  it("an answer never moves the thread, and takes it off the end so its growth isn't followed", () => {
    expect(onMessages("end", true, [you("b"), pm("c")], "b")).toEqual({ mode: "free" });
    expect(onMessages("free", false, [you("b"), pm("c")], "b")).toEqual({ mode: "free" });
  });
  it("an event comes into view only from the end", () => {
    expect(onMessages("end", true, [pm("a"), event("e")])).toEqual({ mode: "end", move: "end" });
    expect(onMessages("free", false, [pm("a"), event("e")])).toEqual({ mode: "free" });
  });
  it("growth: the end follows only when nothing streams; pinned re-pins; free stays", () => {
    expect(onGrow("end", false)).toBe("end");
    expect(onGrow("end", true)).toBeUndefined();
    expect(onGrow("pin", true)).toBe("pin");
    expect(onGrow("free", false)).toBeUndefined();
  });
  it("a scroll still where the thread put itself is its own; anywhere else is the reader's", () => {
    expect(afterScroll("pin", 300, 300, false)).toBe("pin");
    expect(afterScroll("pin", 250, 300, false)).toBe("free");
    expect(afterScroll("pin", 400, 300, true)).toBe("end");
    expect(afterScroll("end", 520, 500, false)).toBe("end"); // the thread grew under its own scroll
    expect(afterScroll("end", 400, 500, false)).toBe("free");
    expect(afterScroll("free", 900, 0, true)).toBe("end");
  });
  it("pinning: the scroll that puts the row at the view's top, and the room that lets a short thread get there", () => {
    // the row 600 px down the box's content, the box scrolled to 0 and able to go to 200: 400 px of room needed
    expect(pinPlace({ top: 0, itemTop: 650, viewTop: 50, max: 200, pad: 0 })).toEqual({ to: 600, pad: 400 });
    // room already there: kept to what's needed, and gone once the answer below is longer than the view
    expect(pinPlace({ top: 600, itemTop: 50, viewTop: 50, max: 600, pad: 400 })).toEqual({ to: 600, pad: 400 });
    expect(pinPlace({ top: 600, itemTop: 50, viewTop: 50, max: 900, pad: 400 })).toEqual({ to: 600, pad: 100 });
    expect(pinPlace({ top: 600, itemTop: 50, viewTop: 50, max: 1200, pad: 400 })).toEqual({ to: 600, pad: 0 });
  });
  it("Top of reply: the latest PM turn, shown only while its start is above the view", () => {
    expect(latestReply([you("a"), pm("b"), you("c"), pm("d", true)])).toBe("d");
    expect(latestReply([you("a")])).toBeUndefined();
    expect(replyAbove(40, 50)).toBe(true);
    expect(replyAbove(48, 50)).toBe(false);
    expect(replyAbove(200, 50)).toBe(false);
  });
});

// ---- the hook in a DOM, the geometry faked ----
(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
const VIEW = 400, VIEW_TOP = 100;
let heights: Record<string, number> = {};
let pos = 0, host: HTMLDivElement, root: Root, list: HTMLElement | null = null;
const box = new EventTarget();
const rows = () => [...(list?.querySelectorAll<HTMLElement>("[role=listitem]") ?? [])];
const padOf = () => parseFloat(list?.style.paddingBottom || "0") || 0;
const content = () => rows().reduce((n, r) => n + heights[r.dataset.k!]!, 0) + padOf();
const max = () => Math.max(0, content() - VIEW);
const sets: { top: number; smooth: boolean }[] = [];
const scroller: Scroller = { on: box, pos: () => pos, max, viewTop: () => VIEW_TOP, set: (top, smooth) => { sets.push({ top, smooth }); if (smooth && cut) return; pos = top; box.dispatchEvent(new Event("scroll")); } };
let follow: ReturnType<typeof useFollow>;
let grow: (() => void) | null = null;
let reduce = false, cut = false;

function Thread({ messages, swap = "" }: { messages: Message[]; swap?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  follow = useFollow(ref, () => scroller, messages, swap);
  return createElement("div", null,
    createElement("div", { ref: (el: HTMLDivElement | null) => { ref.current = el; list = el; } },
      messages.map(m => createElement("div", { key: m.key, role: "listitem", "data-k": m.key }, createElement("div", { "data-message-id": m.key })))),
    createElement(Jumps, { ...follow }));
}
const draw = (messages: Message[], swap?: string) => act(async () => { root.render(createElement(Thread, { messages, swap })); });
const user = (top: number) => act(async () => { pos = top; box.dispatchEvent(new Event("scroll")); });
const grows = (key: string, h: number) => act(async () => { heights[key] = h; grow?.(); });

beforeEach(() => {
  heights = {}; pos = 0; sets.length = 0; reduce = false; cut = false;
  window.matchMedia = ((q: string) => ({ matches: reduce && q.includes("reduce"), media: q, addEventListener: () => {}, removeEventListener: () => {} })) as never;
  // a row's place on the screen: the rows above it, less the scroll, under the view's top
  Element.prototype.getBoundingClientRect = function (this: Element) {
    const all = rows(), i = all.indexOf((this as HTMLElement).closest("[role=listitem]") as HTMLElement);
    const top = VIEW_TOP - pos + all.slice(0, Math.max(0, i)).reduce((n, r) => n + heights[r.dataset.k!]!, 0);
    return { top, bottom: top, left: 0, right: 0, width: 0, height: 0, x: 0, y: top, toJSON: () => ({}) } as DOMRect;
  };
  (globalThis as Record<string, unknown>).ResizeObserver = class { constructor(cb: () => void) { grow = cb; } observe() {} disconnect() { grow = null; } };
  host = document.createElement("div"); document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => { await act(async () => { root.unmount(); }); host.remove(); });

const thread = [you("q"), pm("a")];
const arrows = () => [...host.querySelectorAll("[data-chat-jumps] button")].map(b => b.textContent!.trim());

describe("useFollow in a DOM (T619)", () => {
  it("opens on the end, and follows it while the thread settles (an image loading)", async () => {
    Object.assign(heights, { q: 300, a: 500 });
    await draw(thread);
    expect(pos).toBe(400);
    await grows("a", 700);
    expect(pos).toBe(600);
    expect(arrows()).toEqual(["Top of reply"]); // the answer is taller than the view: its start is above
  });
  it("a sent response goes to the top, a spacer under it when the thread is short, and stays there while the answer streams", async () => {
    Object.assign(heights, { q: 300, a: 500, r: 80, w: 60 });
    await draw(thread);
    await draw([...thread, you("r"), pm("w", true)]);
    // the response's row is 800 px down: pinned there, with room under the thread to get there
    expect(pos).toBe(800);
    expect(padOf()).toBe(800 + VIEW - 940);
    expect(sets.at(-1)).toEqual({ top: 800, smooth: true });
    // the answer streams: the view stays, the room shrinks
    await grows("w", 200);
    expect(pos).toBe(800);
    expect(padOf()).toBe(800 + VIEW - 1080);
    await grows("w", 900);
    expect(pos).toBe(800);
    expect(padOf()).toBe(0);
    expect(arrows()).toEqual(["Newest"]); // the answer runs on below; its start is in view
    // it lands: still pinned
    await draw([...thread, you("r"), pm("w")]);
    expect(pos).toBe(800);
  });
  it("read up mid-answer: never pulled back; Top of reply puts the answer's start at the top", async () => {
    Object.assign(heights, { q: 300, a: 500, r: 80, w: 60 });
    await draw(thread);
    await draw([...thread, you("r"), pm("w", true)]);
    await grows("w", 900);
    await user(1000); // the reader scrolls on into the answer, which keeps streaming
    await grows("w", 950);
    expect(pos).toBe(1000);
    await grows("w", 900);
    expect(arrows()).toEqual(["Top of reply", "Newest"]);
    await act(async () => { follow.toReply(); });
    expect(pos).toBe(880);
    expect(arrows()).toEqual(["Newest"]);
    await act(async () => { follow.toEnd(); });
    expect(pos).toBe(max());
    expect(arrows()).toEqual(["Top of reply"]);
  });
  it("reopened (another swap), it lands on the end again with no room left over", async () => {
    Object.assign(heights, { q: 300, a: 500, r: 80, w: 60 });
    await draw(thread);
    await draw([...thread, you("r"), pm("w", true)]);
    expect(padOf()).toBeGreaterThan(0);
    await draw([...thread, you("r"), pm("w")], "again");
    expect(padOf()).toBe(0);
    expect(pos).toBe(max());
  });
  it("an answer arriving while at the end doesn't chase it", async () => {
    Object.assign(heights, { q: 300, a: 500, w: 60 });
    await draw([...thread, pm("w", true)]);
    const at = pos;
    await grows("w", 800);
    expect(pos).toBe(at);
    await draw([...thread, pm("w")]);
    await grows("w", 900);
    expect(pos).toBe(at);
  });
  it("a pin's glide cut off where it began (the phone page's nudge) is finished at once; one the reader took isn't", async () => {
    Object.assign(heights, { q: 300, a: 500, r: 80, w: 60, s: 80, v: 60 });
    await draw(thread);
    cut = true;
    await draw([...thread, you("r"), pm("w", true)]);
    expect(pos).toBe(400); // the glide never moved
    await act(async () => { await new Promise(r => setTimeout(r, 1000)); });
    expect(pos).toBe(800);
    expect(sets.at(-1)).toEqual({ top: 800, smooth: false });
    // again, the reader scrolling off mid-glide: left where they went
    await draw([...thread, you("r"), pm("w")], "again");
    await draw([...thread, you("r"), pm("w"), you("s"), pm("v", true)]);
    const at = pos;
    await user(at - 300);
    await act(async () => { await new Promise(r => setTimeout(r, 1000)); });
    expect(pos).toBe(at - 300);
    // and the answer growing after the window doesn't pull them back to the pin
    await grows("v", 700);
    expect(pos).toBe(at - 300);
  });
  it("a reader who scrolls during the pin's glide keeps their place once the answer grows", async () => {
    Object.assign(heights, { q: 300, a: 500, r: 80, w: 60 });
    await draw(thread);
    await draw([...thread, you("r"), pm("w", true)]);
    expect(pos).toBe(800);
    await user(500); // inside the glide's window
    await act(async () => { await new Promise(r => setTimeout(r, 1000)); });
    await grows("w", 900);
    expect(pos).toBe(500);
    await grows("w", 950);
    expect(pos).toBe(500);
  });
  it("a wheel or a touch mid-glide hands the scroll to the reader at once", async () => {
    Object.assign(heights, { q: 300, a: 500, r: 80, w: 60 });
    await draw(thread);
    await draw([...thread, you("r"), pm("w", true)]);
    await act(async () => { box.dispatchEvent(new Event("wheel")); });
    await user(600);
    await grows("w", 900);
    expect(pos).toBe(600);
  });
  it("Reduce Motion: every scroll the thread makes is instant", async () => {
    reduce = true;
    Object.assign(heights, { q: 300, a: 500, r: 80, w: 60 });
    await draw(thread);
    await draw([...thread, you("r"), pm("w", true)]);
    expect(sets.at(-1)).toEqual({ top: 800, smooth: false });
    await grows("w", 900);
    await user(1000);
    await act(async () => { follow.toReply(); });
    expect(sets.at(-1)).toEqual({ top: 880, smooth: false });
  });
});
