// @vitest-environment jsdom
// T647: Your work folds away when it is empty and opens again when an item arrives (Shape.tsx WorkReveal, useHeldOpen,
// revealTransition). Empty: no head, no box, out of the accessibility tree; an item opens it at once; the last one leaving
// folds it after WORK_HOLD, and one coming back inside the hold keeps it open; reduced motion fades, never moves.
import { act, createElement, useEffect } from "../board/node_modules/react";
import { createRoot, type Root } from "../board/node_modules/react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { REVEAL_IN, REVEAL_OUT, WORK_HOLD, WorkReveal, revealTransition, useHeldOpen } from "../board/src/ly1/shape/Shape";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement, root: Root;
beforeEach(() => { window.scrollTo = () => {}; host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.useRealTimers(); });

const src = (f: string) => fs.readFileSync(path.join(import.meta.dirname, "../board/src/ly1", f), "utf8");
const box = () => host.querySelector("[data-work-reveal]") as HTMLElement;
const reveal = (open: boolean) => act(async () => root.render(createElement(WorkReveal, { open },
  createElement("section", { "aria-label": "Your work" }, createElement("h2", null, "Your work 1"), createElement("button", null, "a card")))));
const rest = async (want: string) => { for (let i = 0; i < 60 && box().dataset.workReveal !== want; i++) await act(() => new Promise(r => setTimeout(r, 25))); };

describe("WorkReveal", () => {
  it("empty on load: folded with no motion, hidden, out of the accessibility tree and the tab order", async () => {
    await reveal(false);
    const b = box();
    expect(b.dataset.workReveal).toBe("closed");
    expect(b.style.height).toBe("0px");
    expect(b.style.opacity).toBe("0");
    expect(b.style.visibility).toBe("hidden");
    expect(b.getAttribute("aria-hidden")).toBe("true");
    expect(b.hasAttribute("inert")).toBe(true);
  });
  it("with something on load: open with no motion, unclipped (the cards' edges show)", async () => {
    await reveal(true);
    const b = box();
    expect(b.dataset.workReveal).toBe("open");
    expect(b.style.overflow).toBe("visible");
    expect(b.getAttribute("aria-hidden")).toBeNull();
    expect(b.hasAttribute("inert")).toBe(false);
  });
  it("an item arriving opens it: in the tree at once, clipped while it grows, resting open", async () => {
    await reveal(false);
    await reveal(true);
    const b = box();
    expect(b.dataset.workReveal).toBe("opening");
    expect(b.style.visibility).toBe("");
    expect(b.style.overflow).toBe("hidden");
    expect(b.getAttribute("aria-hidden")).toBeNull();
    expect(b.hasAttribute("inert")).toBe(false);
    await rest("open");
    expect(b.dataset.workReveal).toBe("open");
    expect(b.style.overflow).toBe("visible");
  });
  it("folding: out of the tree at once, clipped, hidden once it rests; reversed mid-way it opens from where it is", async () => {
    await reveal(true);
    await reveal(false);
    expect(box().dataset.workReveal).toBe("closing");
    expect(box().getAttribute("aria-hidden")).toBe("true");
    expect(box().style.overflow).toBe("hidden");
    await reveal(true);
    expect(box().dataset.workReveal).toBe("opening");
    await rest("open");
    await reveal(false);
    await rest("closed");
    expect(box().style.visibility).toBe("hidden");
  });
});

describe("the hold before folding (useHeldOpen)", () => {
  const seen: boolean[] = [];
  const Probe = ({ has }: { has: boolean }) => { const open = useHeldOpen(has); useEffect(() => { seen.push(open); }); return null; };
  const draw = (has: boolean) => act(async () => root.render(createElement(Probe, { has })));
  it("opens at once, folds WORK_HOLD after the last item leaves", async () => {
    vi.useFakeTimers();
    seen.length = 0;
    await draw(false);
    expect(seen.at(-1)).toBe(false);
    await draw(true);
    expect(seen.at(-1)).toBe(true);
    await draw(false);
    await act(async () => { vi.advanceTimersByTime(WORK_HOLD - 1); });
    expect(seen.at(-1)).toBe(true);
    await act(async () => { vi.advanceTimersByTime(1); });
    expect(seen.at(-1)).toBe(false);
  });
  it("a blip (gone and back inside the hold) never folds it", async () => {
    vi.useFakeTimers();
    seen.length = 0;
    await draw(true);
    await draw(false);
    await act(async () => { vi.advanceTimersByTime(WORK_HOLD - 100); });
    await draw(true);
    await act(async () => { vi.advanceTimersByTime(WORK_HOLD * 3); });
    expect(seen.every(Boolean)).toBe(true);
  });
  it("is about a second", () => expect(WORK_HOLD).toBe(1000));
});

describe("the motion", () => {
  it("opens over 280–360 ms on an ease-out with no overshoot, folds quicker", () => {
    const open = revealTransition(true, false), shut = revealTransition(false, false);
    expect(REVEAL_IN).toBeGreaterThanOrEqual(280); expect(REVEAL_IN).toBeLessThanOrEqual(360);
    expect(REVEAL_OUT).toBeLessThan(REVEAL_IN);
    expect(open.height).toMatchObject({ duration: REVEAL_IN / 1000 });
    expect(shut.height).toMatchObject({ duration: REVEAL_OUT / 1000 });
    for (const t of [open, shut]) {
      const e = (t.height as { ease: number[] }).ease;
      expect(e.every(v => v >= 0 && v <= 1)).toBe(true); // a cubic-bezier with no y past 1: no bounce
    }
  });
  it("reduced motion: no height change on screen, a quick fade; the fold waits for the fade", () => {
    const open = revealTransition(true, true), shut = revealTransition(false, true);
    expect(open.height).toEqual({ duration: 0 });
    expect(shut.height).toMatchObject({ duration: 0 });
    expect((shut.height as { delay: number }).delay).toBeCloseTo((shut.opacity as { duration: number }).duration);
    expect((open.opacity as { duration: number }).duration).toBeLessThanOrEqual(0.15);
  });
  it("the reveal reads the viewer's reduced motion", () => {
    expect(src("shape/Shape.tsx")).toMatch(/const reduce = !!useReducedMotion\(\);[\s\S]*transition=\{revealTransition\(open, reduce\)\}/);
  });
  it("the cards rise in only while it opens, never past its rest, and not under reduced motion", () => {
    const css = src("board.css");
    expect(css).toMatch(/\[data-work-reveal='opening'\] \[data-stack-card\] \{ animation: rm-rise 200ms [^;]* 80ms both, rm-fade 200ms [^;]* 80ms both; \}/);
    expect(css).toMatch(/:nth-child\(n \+ 3\) \[data-stack-card\] \{ animation-delay: 136ms; \}/); // 336 ms, before 360
    expect(css).toMatch(/prefers-reduced-motion: reduce\) \{[^}]*\}\s*\.rmb \*, \.rmb \*::before, \.rmb \*::after \{ animation: none !important; \}/);
  });
});

describe("the board", () => {
  it("Your work sits in the reveal, open while it holds something (the hidden line too), its panes' measure on the reveal", () => {
    const shape = src("shape/Shape.tsx"), board = src("Board.tsx");
    expect(shape).toContain("const workOpen = useHeldOpen(!workEmpty);");
    expect(shape).toMatch(/<WorkReveal open=\{workOpen\} boxRef=\{work\}><section aria-label="Your work"/);
    expect(shape).toMatch(/if \(work\.current\) seen\.observe\(work\.current\);/);
    expect(board).toContain("workEmpty={work.length === 0 && !hidden}");
  });
  it("the empty dashed box is gone", () => {
    expect(src("Board.tsx")).not.toMatch(/data-empty-stack|No tasks for you right now|stackEmpty/);
    expect(src("board.css")).not.toContain("stack-empty");
  });
});
