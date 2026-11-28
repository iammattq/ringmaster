// T154: the pile returned its empty state before its hooks: React #300 when the last item cleared. No DOM library here, so a tiny stand-in DOM.
import { createElement as h, act } from "../board/node_modules/react";
import { createRoot } from "../board/node_modules/react-dom/client";
import { expect, it, vi } from "vitest";
import { CardStack } from "../board/src/stack/CardStack";

class N {
  kids: N[] = []; parent: N | null = null; attrs: Record<string, string> = {}; data = ""; offsetHeight = 96; namespaceURI = "http://www.w3.org/1999/xhtml";
  style = { setProperty() {}, removeProperty() {} }; get ownerDocument() { return doc; }
  constructor(public nodeType: number, public tagName = "") {}
  get localName() { return this.tagName.toLowerCase(); } get nodeName() { return this.tagName; }
  get firstChild() { return this.kids[0] ?? null; } get nextSibling() { return this.parent?.kids[this.parent.kids.indexOf(this) + 1] ?? null; }
  get textContent(): string { return this.nodeType === 3 ? this.data : this.kids.map(k => k.textContent).join(""); } set textContent(v: string) { this.kids = []; if (v) this.appendChild(doc.createTextNode(v)); }
  appendChild(c: N) { return this.insertBefore(c, null); }
  insertBefore(c: N, ref: N | null) { c.parent?.removeChild(c); c.parent = this; this.kids.splice(ref ? this.kids.indexOf(ref) : this.kids.length, 0, c); return c; }
  removeChild(c: N) { this.kids.splice(this.kids.indexOf(c), 1); c.parent = null; return c; }
  setAttribute(k: string, v: string) { this.attrs[k] = v; } removeAttribute(k: string) { delete this.attrs[k]; } addEventListener() {} removeEventListener() {}
  getBoundingClientRect() { return { x: 0, y: 0, top: 0, left: 0, width: 232, height: 96, right: 232, bottom: 96 }; }
}
const win: Record<string, unknown> = { HTMLIFrameElement: class {}, addEventListener() {}, removeEventListener() {}, requestAnimationFrame: (f: () => void) => setTimeout(f, 0), cancelAnimationFrame: clearTimeout };
const doc = Object.assign(new N(9), { defaultView: win, activeElement: null, documentElement: { scrollLeft: 0, scrollTop: 0 }, body: { scrollLeft: 0, scrollTop: 0 }, createElement: (t: string) => new N(1, t.toUpperCase()), createElementNS: (_: string, t: string) => new N(1, t.toUpperCase()), createTextNode: (s: string) => Object.assign(new N(3), { data: s }) });
for (const [k, v] of Object.entries({ window: win, document: doc, HTMLElement: N, ResizeObserver: class { observe() {} disconnect() {} }, IS_REACT_ACT_ENVIRONMENT: true })) Object.defineProperty(globalThis, k, { value: v, configurable: true });
vi.spyOn(console, "error").mockImplementation(() => {}); // React logs a render error, then throws it: the throw is what the tests catch

const pile = (items: string[]) => h(CardStack<string>, { variant: "pile", label: "Your work", items, getKey: s => s, renderItem: s => h("i", null, s), empty: h("p", null, "Nothing here") });
it.each([[["a"], [], "Nothing here"], [[], ["a"], "a"]])("a pile going from %j to %j keeps its hooks (T154)", async (from, to, shows) => {
  const el = doc.createElement("div"), root = createRoot(el as never);
  await act(async () => root.render(pile(from)));
  await act(async () => root.render(pile(to)));
  expect(el.textContent).toContain(shows);
});

// T252: the pile tells which card is face up (its top), and none once it leaves the page
it("a pile tells onShown its top card, and nothing as it goes (T252)", async () => {
  const told: string[][] = [];
  const el = doc.createElement("div"), root = createRoot(el as never);
  await act(async () => root.render(h(CardStack<string>, { variant: "pile", label: "Your work", items: ["a", "b", "c"], getKey: s => s, renderItem: s => h("i", null, s), onShown: k => told.push(k) })));
  expect(told.at(-1)).toEqual(["a"]);
  await act(async () => root.unmount());
  expect(told.at(-1)).toEqual([]);
});
