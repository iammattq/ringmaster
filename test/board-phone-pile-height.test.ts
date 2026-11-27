// T162: on the phone, Your work's pile is as tall as its top card (it sits absolutely, so the pile sizes it from a
// ResizeObserver). When the one item was replaced by another (n and the top's index unchanged), the observer kept
// watching the removed card, which reports 0 as it leaves: the pile went to 0 px and the new card hung out of its
// container, under the pinned pills and over the next section. No DOM library here, so a tiny stand-in DOM, as in
// board-pile-empty-hooks.test.ts, with a ResizeObserver the test fires as the browser would.
import { createElement as h, act } from "../board/node_modules/react";
import { createRoot } from "../board/node_modules/react-dom/client";
import { expect, it } from "vitest";
import { CardStack } from "../board/src/stack/CardStack";

const CARD = 140, TALL = 180; // a card; a visual decision's pair (a look pinned over its decide), taller
class N {
  kids: N[] = []; parent: N | null = null; attrs: Record<string, string> = {}; data = ""; namespaceURI = "http://www.w3.org/1999/xhtml";
  style: Record<string, unknown> = { setProperty() {}, removeProperty() {} }; get ownerDocument() { return doc; }
  constructor(public nodeType: number, public tagName = "") {}
  // a card in the page is CARD tall ("tall": TALL); one taken out of it is 0, as a browser's is
  get offsetHeight() { return !this.parent ? 0 : this.textContent.includes("tall") ? TALL : CARD; }
  get localName() { return this.tagName.toLowerCase(); } get nodeName() { return this.tagName; }
  get firstChild() { return this.kids[0] ?? null; } get nextSibling() { return this.parent?.kids[this.parent.kids.indexOf(this) + 1] ?? null; }
  get textContent(): string { return this.nodeType === 3 ? this.data : this.kids.map(k => k.textContent).join(""); } set textContent(v: string) { this.kids = []; if (v) this.appendChild(doc.createTextNode(v)); }
  appendChild(c: N) { return this.insertBefore(c, null); }
  insertBefore(c: N, ref: N | null) { c.parent?.removeChild(c); c.parent = this; this.kids.splice(ref ? this.kids.indexOf(ref) : this.kids.length, 0, c); return c; }
  removeChild(c: N) { this.kids.splice(this.kids.indexOf(c), 1); c.parent = null; return c; }
  setAttribute(k: string, v: string) { this.attrs[k] = v; } removeAttribute(k: string) { delete this.attrs[k]; } addEventListener() {} removeEventListener() {}
  getBoundingClientRect() { return { x: 0, y: 0, top: 0, left: 0, width: 370, height: CARD, right: 370, bottom: CARD }; }
}
// the live observers and what each watches; fire() reports every watched element, as the browser does after a change
const observers = new Set<{ cb: () => void; els: Set<N> }>();
class RO {
  els = new Set<N>(); constructor(public cb: () => void) {}
  observe(el: N) { this.els.add(el); observers.add(this); } disconnect() { this.els.clear(); observers.delete(this); }
}
const fire = () => observers.forEach(o => o.els.forEach(() => o.cb()));
const win: Record<string, unknown> = { HTMLIFrameElement: class {}, addEventListener() {}, removeEventListener() {}, requestAnimationFrame: (f: () => void) => setTimeout(f, 0), cancelAnimationFrame: clearTimeout };
const doc = Object.assign(new N(9), { defaultView: win, activeElement: null, documentElement: { scrollLeft: 0, scrollTop: 0 }, body: { scrollLeft: 0, scrollTop: 0 }, createElement: (t: string) => new N(1, t.toUpperCase()), createElementNS: (_: string, t: string) => new N(1, t.toUpperCase()), createTextNode: (s: string) => Object.assign(new N(3), { data: s }) });
for (const [k, v] of Object.entries({ window: win, document: doc, HTMLElement: N, ResizeObserver: RO, IS_REACT_ACT_ENVIRONMENT: true })) Object.defineProperty(globalThis, k, { value: v, configurable: true });

const pile = (items: string[]) => h(CardStack<string>, { variant: "pile", label: "Your work", items, getKey: s => s, renderItem: s => h("i", null, s) });
const list = (n: N): N | undefined => n.attrs.role === "list" ? n : n.kids.map(list).find(Boolean);
const height = (el: N) => parseFloat(String(list(el)!.style.height));

it.each([
  [["a"], ["b"], CARD],               // another project's: its one item answered and the next one parked
  [["a", "b", "c"], ["d", "b", "c"], CARD + 20], // three, the top one replaced
])("the pile stays as tall as its top card when %j becomes %j (T162)", async (from, to, tall) => {
  const el = doc.createElement("div"), root = createRoot(el as never);
  await act(async () => root.render(pile(from)));
  await act(async () => fire());
  expect(height(el)).toBe(tall);
  await act(async () => root.render(pile(to)));
  await act(async () => fire());
  expect(height(el)).toBe(tall);
  await act(async () => root.unmount());
});

// T164: the observer watched the pile's top through a ref on its motion.div, and framer-motion sets such a ref only when
// the element mounts or unmounts. A card that became the top without mounting (the one behind an answered top, or a
// swipe's next) was never watched: the pile kept the old top's height, a pair's, and the short card on top sat high
// with the cards behind showing 40 px under it.
it("the pile takes the new top's height when a taller top is answered and the one behind it comes up (T164)", async () => {
  const el = doc.createElement("div"), root = createRoot(el as never);
  await act(async () => root.render(pile(["tall", "b", "c"])));
  await act(async () => fire());
  expect(height(el)).toBe(TALL + 20);
  await act(async () => root.render(pile(["b", "c"])));
  await act(async () => fire());
  expect(height(el)).toBe(CARD + 10);
  await act(async () => root.unmount());
});
