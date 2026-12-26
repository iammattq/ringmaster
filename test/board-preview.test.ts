// T174: in the Home Screen app, a same-origin link (a preview on the Tailscale host) opens in a sheet over the board
// (board/src/preview.tsx), since iOS keeps such a link in the app with no way back. The sheet itself (open, ← Board,
// the board where it was) runs in a real browser: board/e2e/t174-capture.mjs, on the PC.
import { describe, expect, it } from "vitest";
import { afterLoad, isStandalone, safariHref, sheetLink, showsPage, staysInApp } from "../board/src/preview";
import { STANDALONE } from "../board/src/ImageViewer";
import { isIOS, needsInstall } from "../board/src/notifyRow";

const PAGE = "https://laptop.tail1234.ts.net/?project=demo";

describe("which links iOS keeps in the Home Screen app (T174)", () => {
  it("the board's own origin: a preview, an attachment, a relative link", () => {
    expect(staysInApp("https://laptop.tail1234.ts.net/preview/t170/", PAGE)).toBe(true);
    expect(staysInApp("https://laptop.tail1234.ts.net:443/preview/t170/", PAGE)).toBe(true);
    expect(staysInApp("/api/attachment?x=1", PAGE)).toBe(true);
    expect(staysInApp("preview/a/", PAGE)).toBe(true);
  });
  it("the same host on another port is another origin: iOS's Safari sheet, left alone", () => {
    expect(staysInApp("https://laptop.tail1234.ts.net:8443/", PAGE)).toBe(false);
    expect(staysInApp("http://laptop.tail1234.ts.net/preview/a/", PAGE)).toBe(false);
  });
  it("outside sites, localhost and file links are left alone", () => {
    expect(staysInApp("https://example.vercel.app/", PAGE)).toBe(false);
    expect(staysInApp("http://localhost:5173/", PAGE)).toBe(false);
    expect(staysInApp("file:///home/x/shot.png", PAGE)).toBe(false);
    expect(staysInApp("mailto:a@b.c", PAGE)).toBe(false);
  });
  it("outside the scope stays out", () => {
    expect(staysInApp("https://laptop.tail1234.ts.net/preview/a/", PAGE, "/board/")).toBe(false);
  });
});

describe("the Home Screen app (T174)", () => {
  it("the media query or iOS's navigator.standalone", () => {
    expect(isStandalone(q => q === STANDALONE)).toBe(true);
    expect(isStandalone(() => false, true)).toBe(true);
    expect(isStandalone(() => false)).toBe(false);
  });
  it("iOS: an iPhone, or an iPad that says Macintosh with touch; needsInstall unchanged", () => {
    expect(isIOS("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)", 5)).toBe(true);
    expect(isIOS("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", 5)).toBe(true);
    expect(isIOS("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", 0)).toBe(false);
    expect(needsInstall("Mozilla/5.0 (iPhone)", 5, false)).toBe(true);
    expect(needsInstall("Mozilla/5.0 (iPhone)", 5, true)).toBe(false);
  });
});

describe("Open in Safari (T174)", () => {
  it("on iOS, Safari's own scheme for an https page", () => {
    expect(safariHref("https://laptop.tail1234.ts.net/preview/a/", true)).toBe("x-safari-https://laptop.tail1234.ts.net/preview/a/");
  });
  it("elsewhere, or for http, the page itself", () => {
    expect(safariHref("https://h.ts.net/preview/a/", false)).toBe("https://h.ts.net/preview/a/");
    expect(safariHref("http://localhost:7777/preview/a/", true)).toBe("http://localhost:7777/preview/a/");
  });
});

describe("a frame that won't show the page (T174)", () => {
  it("shown: its address reads as the page", () => {
    expect(showsPage({ location: { href: "https://h.ts.net/api/attachment?x=1" } }, "/api/attachment?x=1")).toBe(true);
  });
  it("refused: blank, or another origin's error page (reading it throws), or no window", () => {
    expect(showsPage({ location: { href: "about:blank" } }, "/api/attachment?x=1")).toBe(false);
    expect(showsPage({ get location(): { href: string } { throw new Error("SecurityError"); } }, "/api/attachment?x=1")).toBe(false);
    expect(showsPage(null, "/api/attachment?x=1")).toBe(false);
  });
});

/** A stand-in for a click's target: closest() finds the link, as the DOM would. */
const link = (href: string, attrs: string[] = []) => {
  const a = { getAttribute: (n: string) => (n === "href" ? href : null), hasAttribute: (n: string) => attrs.includes(n) };
  return { closest: (s: string) => (s === "a[href]" ? a : null), a };
};
const click = (target: unknown, over: Partial<MouseEvent> = {}) =>
  ({ button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, target, ...over }) as MouseEvent;

describe("only the first load decides (T174 review)", () => {
  it("the first load: shown or refused", () => {
    expect(afterLoad("loading", true)).toBe("shown");
    expect(afterLoad("loading", false)).toBe("refused");
  });
  it("a second load (the preview navigating inside its frame, to another origin) changes nothing", () => {
    expect(afterLoad("shown", false)).toBe("shown");
    expect(afterLoad("refused", true)).toBe("refused");
  });
});

describe("which clicks open the sheet (T174)", () => {
  it("a plain click on a same-origin link, in standalone", () => {
    const t = link("/preview/a/");
    expect(sheetLink(click(t), PAGE, true)).toBe(t.a);
  });
  it("not outside standalone: links behave as before", () => {
    expect(sheetLink(click(link("/preview/a/")), PAGE, false)).toBeNull();
  });
  it("not another origin, a download, Open in Safari itself, a modified click, or no link", () => {
    expect(sheetLink(click(link("https://example.com/")), PAGE, true)).toBeNull();
    expect(sheetLink(click(link("/a.zip", ["download"])), PAGE, true)).toBeNull();
    expect(sheetLink(click(link("/preview/a/", ["data-no-sheet"])), PAGE, true)).toBeNull();
    expect(sheetLink(click(link("/preview/a/"), { metaKey: true }), PAGE, true)).toBeNull();
    expect(sheetLink(click(link("/preview/a/"), { button: 1 }), PAGE, true)).toBeNull();
    expect(sheetLink(click({ closest: () => null }), PAGE, true)).toBeNull();
  });
});
