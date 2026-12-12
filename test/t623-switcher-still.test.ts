// @vitest-environment jsdom
// T623: a view switch (Idea ↔ Project) with the page scrolled never moves the header's project switcher. The header is
// sticky, so on a render while the page's scroll changed, framer reads the switcher's box (and, on the phone, the
// divider's: PhoneBrand's layout="position" span) as moved down the page and flew it there. Their layout animations now
// run only for what they're for: the span for the logo's slide (layoutDependency={logo}), the switcher's surface and
// list for an open or a close. Geometry faked: every box sits at the top of the screen (a sticky bar), the scroll is
// what changes; the switcher's surface is the button's size at rest and the menu's when grown.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fs from "node:fs";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

let scroll = 0;
const realRect = Element.prototype.getBoundingClientRect;
beforeEach(() => {
  scroll = 600;
  Object.defineProperty(document.documentElement, "scrollTop", { get: () => scroll, configurable: true });
  window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener: () => {}, removeEventListener: () => {} })) as never;
  // a box's place on screen, its transforms left out (as framer resets them before it measures): all at the bar's top
  Element.prototype.getBoundingClientRect = function (this: Element) {
    const grown = this.matches("[data-switcher-menu][data-grown]");
    const [w, h] = grown ? [220, 120] : [100, 24];
    return { x: 60, y: 20, left: 60, top: 20, width: w, height: h, right: 60 + w, bottom: 20 + h, toJSON() {} } as DOMRect;
  };
});
afterEach(() => { Element.prototype.getBoundingClientRect = realRect; document.body.innerHTML = ""; });

const frames = (n = 12) => new Promise(r => setTimeout(r, n * 17));
/** A transform framer set, other than none: the box was moved (or scaled) off its laid-out place. */
const moved = (el: Element | null) => { const t = (el as HTMLElement | null)?.style.transform ?? ""; return t !== "" && t !== "none"; };

const projects = [{ name: "ringmaster", root: "/r" }, { name: "levain", root: "/l" }] as never[];

async function mount() {
  const { act, createElement: h, useLayoutEffect } = await import("../board/node_modules/react");
  const { createRoot } = await import("../board/node_modules/react-dom/client");
  const { motion } = await import("../board/node_modules/framer-motion");
  const { PhoneBrand, slide } = await import("../board/src/ly1/PhoneMenu");
  const { Switcher } = await import("../board/src/ly1/Switcher");
  slide.done = true; // the logo has slid away, as a moment after any load
  const host = document.createElement("header"); document.body.append(host);
  const root = createRoot(host);
  // what a view switch does to the bar: a new render of the same picker, and the page's scroll moved as it commits
  // (the view restores its own, or the shorter page clamps it): after framer's snapshot, before its measure. `plain` is
  // a control: a layout="position" span with no dependency, as PhoneBrand's was, to show the fake reproduces the flight
  const Scroll = ({ to }: { to: number }) => { useLayoutEffect(() => { scroll = to; }, [to]); return null; };
  const render = (view: string, to: number) => act(async () => {
    root.render(h("div", { "data-view": view }, h(Scroll, { to }),
      h(PhoneBrand, { picker: h(Switcher, { current: "ringmaster", projects }) }),
      h(motion.span, { layout: "position", "data-plain": "" }, "x")));
  });
  return { render, act, host, close: () => act(async () => root.unmount()) };
}

describe("a scrolled view switch (T623)", () => {
  it("moves neither the divider and the switcher (PhoneBrand's span) nor the switcher's surface; the control without a dependency does fly", async () => {
    const m = await mount();
    await m.render("idea", 600); await frames();
    await m.render("project", 0); await frames(4); // tap Project: its own scroll, the top
    expect(moved(m.host.querySelector("[data-plain]"))).toBe(true);
    expect(moved(m.host.querySelector("[data-phone-picker]"))).toBe(false);
    expect(moved(m.host.querySelector("[data-switcher-menu]"))).toBe(false);
    // and back: Idea's scroll again
    await frames(30);
    await m.render("idea", 600); await frames(4);
    expect(moved(m.host.querySelector("[data-phone-picker]"))).toBe(false);
    expect(moved(m.host.querySelector("[data-switcher-menu]"))).toBe(false);
    await m.close();
  });

  it("the switcher's open still runs the morph: the surface animates from the button's box to the menu's", async () => {
    const m = await mount();
    await m.render("idea", 600); await frames();
    const button = m.host.querySelector<HTMLButtonElement>(".switcher-button")!;
    await m.act(async () => { button.click(); }); await frames(3);
    expect(m.host.querySelector("[data-switcher-menu]")?.hasAttribute("data-grown")).toBe(true);
    expect(moved(m.host.querySelector("[data-switcher-menu]"))).toBe(true);
    await m.close();
  });
});

describe("the props (T623)", () => {
  const read = (f: string) => fs.readFileSync(`board/src/ly1/${f}`, "utf8");
  it("PhoneBrand's span animates its layout only on the logo's slide", () => {
    expect(read("PhoneMenu.tsx")).toMatch(/<motion\.span layout="position" layoutDependency=\{logo\} transition=\{t\} data-phone-picker/);
  });
  it("the switcher's surface and list animate their layout only on an open or a close; Reduce Motion keeps none", () => {
    const s = read("Switcher.tsx");
    expect(s).toMatch(/const morph = `\$\{open\}:\$\{grown\}`;/);
    expect(s.match(/layout=\{!reduce\} layoutDependency=\{morph\}/g)).toHaveLength(2);
    expect(s).toMatch(/layout: open \? recipe\.morph : recipe\.collapse/);
  });
});
