// T217 review: a look's thumbnail (ImageThumb with `compare`) picks its viewer at the tap and keeps it until it closes:
// a pair tapped before its sizes load opens side by side and stays there when they land, never flipping to the slider
// mid-view. Rendered with React into a tiny stand-in DOM (no DOM library here, as board-pile-empty-hooks), levain's
// viewers stubbed to markers: this is ImageThumb's choice only. The viewers themselves run in board/e2e/t217-capture.mjs.
import { createElement as h, act } from "../board/node_modules/react";
import { createRoot } from "../board/node_modules/react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("../board/node_modules/@levain/ui-react", async () => {
  const { createElement: e, useRef } = await import("../board/node_modules/react");
  return {
    ImageViewer: ({ open, compare, src }: { open: boolean; compare?: unknown; src?: string }) => {
      // every render with a viewer open (T227 review 2: a reopened pair never renders its alone viewer, not for one commit)
      if (open) ((globalThis as { viewed?: string[] }).viewed ??= []).push(compare ? "slider" : "alone");
      return open ? e("div", { "data-stub": compare ? "slider" : "alone", "data-src": src }) : null;
    },
    // exiting: (T227 review) a closed Modal keeps the last children it rendered open, frozen with their props, as
    // AnimatePresence does through the exit (levain's Modal.tsx: {isOpen && (...)} inside AnimatePresence)
    Modal: function Modal({ isOpen, onClose, children }: { isOpen: boolean; onClose: () => void; children: (close: () => void) => unknown }) {
      const last = useRef<unknown>(null);
      if (isOpen) { last.current = children(onClose); return e("div", { "data-stub": "apart" }, last.current as never); }
      return (globalThis as { exiting?: boolean }).exiting && last.current ? e("div", { "data-exiting": "" }, last.current as never) : null;
    },
    Button: (p: object) => e("button", p),
  };
});

class N {
  kids: N[] = []; parent: N | null = null; attrs: Record<string, string> = {}; data = ""; namespaceURI = "http://www.w3.org/1999/xhtml";
  style = { setProperty() {}, removeProperty() {} }; get ownerDocument() { return doc; }
  constructor(public nodeType: number, public tagName = "") {}
  get localName() { return this.tagName.toLowerCase(); } get nodeName() { return this.tagName; }
  get firstChild() { return this.kids[0] ?? null; } get nextSibling() { return this.parent?.kids[this.parent.kids.indexOf(this) + 1] ?? null; }
  get textContent(): string { return this.nodeType === 3 ? this.data : this.kids.map(k => k.textContent).join(""); } set textContent(v: string) { this.kids = []; if (v) this.appendChild(doc.createTextNode(v)); }
  appendChild(c: N) { return this.insertBefore(c, null); }
  insertBefore(c: N, ref: N | null) { c.parent?.removeChild(c); c.parent = this; this.kids.splice(ref ? this.kids.indexOf(ref) : this.kids.length, 0, c); return c; }
  removeChild(c: N) { this.kids.splice(this.kids.indexOf(c), 1); c.parent = null; return c; }
  getAttribute(k: string) { return this.attrs[k] ?? null; }
  setAttribute(k: string, v: string) { this.attrs[k] = v; } removeAttribute(k: string) { delete this.attrs[k]; } addEventListener() {} removeEventListener() {} focus() {}
  /** Element.closest for the selectors ImageViewer.tsx and PairZoom.tsx ask: a tag name or [attr], comma-separated,
   *  or one descendant pair ("[a] b"). */
  closest(sel: string): N | null {
    const one = (n: N, s: string) => s.startsWith("[") ? s.slice(1, -1) in n.attrs : n.localName === s;
    const hit = (n: N) => sel.split(",").map(s => s.trim()).some(s => {
      const [a, b] = s.split(" ");
      if (!b) return one(n, a);
      if (!one(n, b)) return false;
      for (let p = n.parent; p; p = p.parent) if (p.nodeType === 1 && one(p, a)) return true;
      return false;
    });
    for (let n: N | null = this; n; n = n.parent) if (n.nodeType === 1 && hit(n)) return n;
    return null;
  }
}
const media = { matches: () => false, addEventListener() {}, removeEventListener() {} };
const win: Record<string, unknown> = { HTMLIFrameElement: class {}, addEventListener() {}, removeEventListener() {}, matchMedia: () => media };
const doc = Object.assign(new N(9), { defaultView: win, activeElement: null, documentElement: { scrollLeft: 0, scrollTop: 0 }, body: { scrollLeft: 0, scrollTop: 0 }, createElement: (t: string) => new N(1, t.toUpperCase()), createElementNS: (_: string, t: string) => new N(1, t.toUpperCase()), createTextNode: (s: string) => Object.assign(new N(3), { data: s }) });
/** The images useSizes loads: each one's size lands when the test says so. */
const images: { url: string; onload?: () => void; naturalWidth: number; naturalHeight: number }[] = [];
class FakeImage { onload?: () => void; naturalWidth = 0; naturalHeight = 0; url = ""; set src(s: string) { this.url = s; images.push(this); } }
for (const [k, v] of Object.entries({ window: win, document: doc, HTMLElement: N, Image: FakeImage, IS_REACT_ACT_ENVIRONMENT: true })) Object.defineProperty(globalThis, k, { value: v, configurable: true });

const { ImageThumb } = await import("../board/src/ImageViewer");

const all = (n: N): N[] => [n, ...n.kids.flatMap(all)];
const find = (n: N, test: (n: N) => boolean) => all(n).find(test);
/** React's own props on a node: its onClick, called as a tap would. */
const props = (n: N) => (n as unknown as Record<string, { onClick: (e: object) => void }>)[Object.keys(n).find(k => k.startsWith("__reactProps$"))!];
const view = (el: N) => find(el, n => "data-stub" in n.attrs)?.attrs["data-stub"] ?? null;

const SAME = { w: 1200, h: 750 }, BOARD = { w: 1206, h: 2622 }, STRIP = { w: 2082, h: 918 };
let n = 0, el: N, pair: [{ label: string; src: string }, { label: string; src: string }];
beforeEach(() => { n++; pair = [{ label: "Before", src: `/t${n}.png` }, { label: "After", src: `/b${n}.png` }]; });
async function mount() {
  el = doc.createElement("div");
  const root = createRoot(el as never);
  await act(async () => root.render(h(ImageThumb, { src: pair[1].src, label: "Look", title: "Look", inBoard: true, compare: pair }, h("img", { src: pair[1].src }))));
}
/** The two images' sizes land (onload). */
const load = (a: { w: number; h: number }, b: { w: number; h: number }) => act(async () => {
  for (const [src, s] of [[pair[0].src, a], [pair[1].src, b]] as const)
    images.filter(i => i.url === src).forEach(i => { i.naturalWidth = s.w; i.naturalHeight = s.h; i.onload?.(); });
});
const tap = (n: N) => act(async () => props(n).onClick({ target: n }));
const thumb = () => find(el, n => n.attrs["aria-label"] === "View Look")!;

it("closed, a thumbnail shows no viewer", async () => {
  await mount();
  expect(view(el)).toBe(null);
});
it("a matching pair with its sizes known opens in the slider", async () => {
  await mount();
  await load(SAME, SAME);
  await tap(thumb());
  expect(view(el)).toBe("slider");
});
it("a mismatched pair with its sizes known opens side by side", async () => {
  await mount();
  await load(BOARD, STRIP);
  await tap(thumb());
  expect(view(el)).toBe("apart");
});
it("a matching pair tapped before its sizes load opens side by side, and stays there when they land", async () => {
  await mount();
  await tap(thumb());
  expect(view(el)).toBe("apart");
  await load(SAME, SAME);
  expect(view(el)).toBe("apart");
  // closed (✕) and tapped again, now that the sizes are known: the slider
  await tap(find(el, n => n.attrs["aria-label"] === "Close")!);
  expect(view(el)).toBe(null);
  await tap(thumb());
  expect(view(el)).toBe("slider");
});
it("side by side, a tap on a label or the gap between it and its image stays open (the figure counts as the image); a tap on the scrim closes", async () => {
  await mount();
  await load(BOARD, STRIP);
  await tap(thumb());
  const scrim = find(el, n => "data-pair-viewer" in n.attrs)!;
  const label = find(el, n => n.localName === "figcaption")!, figure = find(el, n => "data-pair-image" in n.attrs)!;
  await act(async () => props(scrim).onClick({ target: label.kids[0] }));
  await act(async () => props(scrim).onClick({ target: figure }));
  expect(view(el)).toBe("apart");
  await act(async () => props(scrim).onClick({ target: scrim }));
  expect(view(el)).toBe(null);
});

// T227 review: side by side sits in PairZoom, which takes the images' clicks (capture) and opens one alone a double
// tap's wait later; the pair closing within that wait calls it off, and the pair opens again as the pair.
/** A click as PairZoom's capture sees it: `detail` 1 a tap, 0 a key. */
const click = (n: N, detail = 1) => act(async () => {
  const zoom = find(el, x => "data-pair-zoom" in x.attrs)!;
  const e = { target: n, detail, stopped: false, stopPropagation() { this.stopped = true; }, preventDefault() {} };
  (props(zoom) as unknown as { onClickCapture: (e: object) => void }).onClickCapture(e);
  if (!e.stopped) props(find(el, x => "data-pair-viewer" in x.attrs)!).onClick(e);
});
const alone = () => !!find(el, n => n.attrs["data-stub"] === "alone");
const imageButton = (i: number) => all(el).filter(n => n.localName === "button" && "data-pair-index" in n.attrs)[i];
const later = (ms: number) => act(async () => { vi.advanceTimersByTime(ms); });
afterEach(() => { vi.useRealTimers(); (globalThis as { exiting?: boolean }).exiting = false; });

it("side by side, a tap on an image opens it alone 300 ms later; a key's click opens it at once", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  await mount(); await load(BOARD, STRIP); await tap(thumb());
  await click(imageButton(1));
  expect(alone()).toBe(false);
  await later(300);
  expect(alone()).toBe(true);
  expect(find(el, n => n.attrs["data-stub"] === "alone")!.attrs["data-src"]).toBe(pair[1].src);
  await tap(find(el, n => n.attrs["aria-label"] === "Close")!);
  await tap(thumb());
  await click(imageButton(0), 0);
  expect(find(el, n => n.attrs["data-stub"] === "alone")?.attrs["data-src"]).toBe(pair[0].src);
});
it("side by side, ✕ and a tap on the scrim close it", async () => {
  await mount(); await load(BOARD, STRIP); await tap(thumb());
  await tap(find(el, n => n.attrs["aria-label"] === "Close")!);
  expect(view(el)).toBe(null);
  await tap(thumb());
  const scrim = find(el, n => "data-pair-viewer" in n.attrs)!;
  await click(scrim);
  expect(view(el)).toBe(null);
});
it("a tap on an image, then the pair closed within 300 ms (still mounted through its exit): nothing opens, and the pair opens again as the pair", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  (globalThis as { exiting?: boolean }).exiting = true;
  await mount(); await load(BOARD, STRIP); await tap(thumb());
  await click(imageButton(1));
  await later(100);
  await tap(find(el, n => n.attrs["aria-label"] === "Close")!);
  expect(find(el, n => "data-exiting" in n.attrs)).toBeTruthy(); // the exit keeps PairZoom mounted
  await later(500);
  expect(alone()).toBe(false);
  (globalThis as { viewed?: string[] }).viewed = [];
  await tap(thumb());
  expect(view(el)).toBe("apart");
  expect(alone()).toBe(false);
  expect((globalThis as { viewed?: string[] }).viewed).toEqual([]);
});
