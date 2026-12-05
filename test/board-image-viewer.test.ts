// T111: a dialog's image thumbnail (board/src/ImageViewer.tsx). In the Home Screen app and at phone widths it opens the
// board's viewer (levain's ImageViewer since T175), not a link; on a desktop browser it stays a link to a new tab. The
// viewer itself (open, zoom, close, focus back on the thumbnail with the dialog still open) runs in a real browser:
// board/e2e/t175-capture.mjs, on the PC.
import { createElement } from "../board/node_modules/react";
import { renderToStaticMarkup } from "../board/node_modules/react-dom/server";
import { describe, expect, it } from "vitest";
import { asLink, ImageThumb, opensInBoard, PHONE, STANDALONE, viewerStore } from "../board/src/ImageViewer";
import { Thumbs } from "../board/src/ly1/TodoDialog";
import { imageSrc } from "../board/src/api";
import { imagesOf, linksOf, lookPair, wholeImage, type Item } from "../board/src/items";

const media = (on: string[]) => (q: string) => on.includes(q);

describe("where a thumbnail opens (T111)", () => {
  it("the Home Screen app opens it in the board", () => {
    expect(opensInBoard(media([STANDALONE]))).toBe(true);
    expect(opensInBoard(media([]), true)).toBe(true); // iOS's navigator.standalone
  });
  it("a phone width opens it in the board", () => {
    expect(opensInBoard(media([PHONE]))).toBe(true);
    expect(PHONE).toBe("(max-width: 767px)");
  });
  it("a desktop browser keeps the link", () => {
    expect(opensInBoard(media([]))).toBe(false);
  });
});

const thumb = (inBoard?: boolean) => renderToStaticMarkup(createElement(ImageThumb, {
  src: "/a.png", label: "Image 1", title: "Open image 1 in a new tab", className: "block", inBoard,
}, createElement("img", { src: "/a.png", alt: "Image 1" })));

describe("the thumbnail (T111)", () => {
  it("in the board: a button that opens the viewer, no link", () => {
    const h = thumb(true);
    expect(h).toMatch(/<button type="button" data-thumb="true" aria-haspopup="dialog" aria-label="View Image 1"/);
    expect(h).not.toContain("<a ");
    expect(h).not.toContain("target=");
  });
  it("on a desktop: the link to a new tab, as before", () => {
    const h = thumb(false);
    expect(h).toMatch(/<a href="\/a.png" target="_blank" rel="noreferrer" data-thumb="true"/);
    expect(h).not.toContain("<button");
  });
  it("a to-do's thumbnails are a desktop's links off the page (no window to ask)", () => {
    const h = renderToStaticMarkup(createElement(Thumbs, { images: ["x.png"] }));
    expect(h).toContain('target="_blank"');
    expect(h).toContain("data-thumb");
  });
});

describe("a rule that flips while the viewer is open (T111)", () => {
  it("keeps the viewer and its button until it closes; the rule applies at the next tap", () => {
    expect(asLink(false, true)).toBe(false); // turned to landscape with the viewer open: still the viewer
    expect(asLink(false, false)).toBe(true); // closed: a desktop width's link
    expect(asLink(true, false)).toBe(false);
    expect(asLink(true, true)).toBe(false);
  });
});

describe("the open viewer outlives its thumbnail's remount (T111)", () => {
  // `later` runs by hand: what setTimeout would run at the next task
  const store = () => { const q: (() => void)[] = []; return { s: viewerStore(f => { q.push(f); }), tick: () => q.splice(0).forEach(f => f()) }; };
  it("the board swapping layouts (unmount, then mount again in the same commit) keeps it open", () => {
    const { s, tick } = store();
    const off = s.mount("/a.png"); s.open("/a.png");
    off(); s.mount("/a.png"); tick();
    expect(s.shown()).toBe("/a.png");
  });
  it("its thumbnail gone for good (the dialog closed, the item gone) closes it, so it can't spring open later", () => {
    const { s, tick } = store();
    const off = s.mount("/a.png"); s.open("/a.png");
    off(); tick();
    expect(s.shown()).toBe(null);
  });
  it("another image's thumbnail leaving doesn't touch it; closing tells the thumbnails", () => {
    const { s, tick } = store();
    s.mount("/a.png"); const offB = s.mount("/b.png"); s.open("/a.png");
    let told = 0; s.subscribe(() => told++);
    offB(); tick();
    expect(s.shown()).toBe("/a.png");
    s.close();
    expect(s.shown()).toBe(null);
    expect(told).toBe(1);
  });
});

describe("a look's Before and After open as a pair (T175, D-T175compare; T242: one After thumbnail)", () => {
  const look = (l: Record<string, unknown>) => ({ kind: "look" as const, id: "L1", title: "L1", l: { id: "L1", title: "L1", what: "", ...l } }) as unknown as Item;
  const id = (s: string) => s;
  it("both images: the pair, Before left, After right", () => {
    const p = lookPair(look({ screenshot: "shots/build.png", target: "shots/target.jpg" }), id);
    expect(p?.compare).toEqual([{ label: "Before", src: "shots/target.jpg" }, { label: "After", src: "shots/build.png" }]);
    expect(p?.srcs).toEqual(["shots/target.jpg", "shots/build.png"]);
  });
  it("a look that copies a design (\"reference\": true): Reference | After", () => {
    const p = lookPair(look({ screenshot: "a.png", target: "b.png", reference: true }), id);
    expect(p?.compare.map(i => i.label)).toEqual(["Reference", "After"]);
  });
  it("the sources go through the board's image route", () => {
    expect(lookPair(look({ screenshot: "a.png", target: "b.png" }))?.compare.map(i => i.src)).toEqual([imageSrc("b.png"), imageSrc("a.png")]);
  });
  it("a target that isn't an image (a brief, a URL), a noBefore look, or only one of the two: no pair", () => {
    expect(lookPair(look({ screenshot: "a.png", target: "docs/brief.md" }))).toBeNull();
    expect(lookPair(look({ screenshot: "a.png", target: "https://example.com/target" }))).toBeNull();
    expect(lookPair(look({ screenshot: "a.png", target: "b.png", noBefore: "a brand-new screen" }))).toBeNull();
    expect(lookPair(look({ screenshot: "a.png" }))).toBeNull();
    expect(lookPair(look({ target: "b.png" }))).toBeNull();
  });
  it("any other item: no pair", () => {
    expect(lookPair({ kind: "decide", id: "D1", title: "D1", d: { id: "D1", q: "?" } } as unknown as Item)).toBeNull();
  });
  it("a paired look shows one thumbnail, the After (its screenshot); its count is 1", () => {
    expect(imagesOf(look({ screenshot: "a.png", target: "b.png" }))).toEqual([{ label: "After", src: "a.png" }]);
    expect(imagesOf(look({ screenshot: "a.png", target: "b.png", reference: true }))).toEqual([{ label: "After", src: "a.png" }]);
  });
  it("a noBefore look, or one whose target isn't an image, keeps its one After thumbnail; the non-image target is a link", () => {
    expect(imagesOf(look({ screenshot: "a.png", target: "https://example.com/brief", noBefore: "new" }))).toEqual([{ label: "After", src: "a.png" }]);
    const brief = look({ screenshot: "a.png", target: "docs/brief.md" });
    expect(imagesOf(brief)).toEqual([{ label: "After", src: "a.png" }]);
    expect(linksOf(brief)).toContainEqual({ name: "Target", url: "docs/brief.md" });
  });
  it("a noBefore look with an image target shows it beside the After, as its target (it isn't a before)", () => {
    expect(imagesOf(look({ screenshot: "a.png", target: "b.png", noBefore: "new" }))).toEqual([{ label: "After", src: "a.png" }, { label: "Target", src: "b.png" }]);
  });
  it("an image card's look (T420) shows its phone capture and still after the After, the reference still paired with it", () => {
    const l = look({ screenshot: "a.png", target: "ref.png", reference: true, phone: "phone.png", still: "still.png" });
    expect(imagesOf(l)).toEqual([{ label: "After", src: "a.png" }, { label: "Phone", src: "phone.png" }, { label: "Still", src: "still.png" }]);
    expect(lookPair(l)?.srcs).toEqual(["ref.png", "a.png"]);
  });
  it("its phone capture and still are shown whole, never cropped or grown; the After and other images keep the thumbnail (T420 review 2)", () => {
    const l = look({ screenshot: "a.png", target: "ref.png", reference: true, phone: "phone.png", still: "still.png", links: [{ name: "Menu", url: "c.png" }] });
    expect(["a.png", "phone.png", "still.png", "c.png"].map(src => wholeImage(l, src))).toEqual([false, true, true, false]);
  });
  it("other images the look links are unchanged, after the After", () => {
    expect(imagesOf(look({ screenshot: "a.png", target: "b.png", links: [{ name: "Menu", url: "c.png" }] }))).toEqual([{ label: "After", src: "a.png" }, { label: "Menu", src: "c.png" }]);
  });
  it("a thumbnail with a pair is a button that opens the pair, on the desktop too (it is the only way to the Before)", () => {
    const pair = { compare: [{ label: "Before", src: "/b.png" }, { label: "After", src: "/a.png" }] as [{ label: string; src: string }, { label: string; src: string }] };
    const h = (inBoard: boolean) => renderToStaticMarkup(createElement(ImageThumb, {
      src: "/a.png", label: "After", title: "Open", inBoard, ...pair,
    }, createElement("img", { src: "/a.png", alt: "After" })));
    expect(h(true)).toMatch(/<button type="button" data-thumb="true" aria-haspopup="dialog" aria-label="View After"/);
    expect(h(false)).toMatch(/<button type="button" data-thumb="true" aria-haspopup="dialog" aria-label="View After"/);
  });
  it("a single image is still the desktop's link", () => {
    const h = renderToStaticMarkup(createElement(ImageThumb, { src: "/a.png", label: "After", title: "Open", inBoard: false }, createElement("img", { src: "/a.png", alt: "After" })));
    expect(h).toMatch(/<a href="\/a.png" target="_blank"/);
  });
});
