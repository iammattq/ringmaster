// @vitest-environment jsdom
// T380 review 3 (L-T380b: "the mock ui needs to be the actual stack of cards from 'for you'"): the hero's board is the
// real board's Your work stack. The open question is the front Decide card ("Blocks T#"), the rest of the designer's
// items behind it; a tap opens the question (the board's open-on-tap), answering takes the card off the stack and the
// member carries on. The geometry is CardStack's: a row with the rest piled at the right, a pile on the phone.
// Hero renders with the site's own React (site/node_modules: the build installs it; ringmaster heavy does on the PC).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { QUESTIONS } from "../site/app/heroScript";

// paths from the repo root: under jsdom, URL is jsdom's and fs won't take it
const read = (f: string) => fs.readFileSync(path.resolve(f), "utf8");
const css = read("site/app/globals.css");
const phone = css.slice(css.indexOf("@media (max-width: 640px)"));
const board = read("board/src/ly1/board.css");
const stack = read("board/src/stack/CardStack.tsx");

describe("the hero's board is the board's Your work stack", () => {
  it("draws the board's card: 24 in, radius 8, edged 1 px; meta 12, title 16 (two lines at most), one line of 14", () => {
    expect(board).toMatch(/\.rmb \.card \{[^}]*border-radius: var\(--radius-lg, 0\.5rem\);\s*padding: 1\.5rem;/);
    expect(css).toMatch(/\.win \.card \{ position: relative; padding: 24px; border-radius: 8px; background: var\(--panel\); box-shadow: inset 0 0 0 1px var\(--line\);/);
    expect(css).toMatch(/\.win \.card \.meta \{[^}]*font-size: 12px; line-height: 1\.5;/);
    expect(css).toMatch(/\.win \.card \.title \{[^}]*font-size: 16px; line-height: 1\.5; font-weight: 500;/);
    expect(css).toMatch(/\.card\.compact \.title \{ display: -webkit-box; -webkit-line-clamp: 2;/);
    expect(css).toMatch(/\.win \.card \.line \{[^}]*font-size: 14px;[^}]*white-space: nowrap;[^}]*text-overflow: ellipsis;/);
    // the compact card's height: 3rem of padding, the meta line, 0.25rem, two title lines (the clamp), 0.5rem, the line
    expect(board).toContain(".rmb .card.compact { height: calc(3rem + 1.5 * var(--rm-2xs) + 0.25rem + 3 * var(--rm-sm) + 0.5rem + 1.5 * var(--rm-xs));");
    expect(css).toContain(`--ch: ${48 + 18 + 4 + 48 + 8 + 21}px;`);
  });

  it("piles the row's trailing cards at the right, 9 px and 4% a card; the phone's pile 10 px and 5%, three behind", () => {
    expect(stack).toMatch(/const GAP = 12;/);
    expect(stack).toMatch(/const PEEK = 9, DEPTH = 3;/);
    expect(stack).toContain("scale = 1 - shown * 0.04");
    expect(stack).toContain("{ y: d * 10, scale: 1 - d * 0.05,");
    expect(css).toContain(".row .card { position: absolute; left: 0; top: 0; width: calc((100% - 24px) / 3); height: var(--ch); overflow: hidden; z-index: calc(10 - var(--d)); transform-origin: right center; transform: translateX(calc(var(--x) * (100% + 12px) + var(--d) * 9px)) scale(calc(1 - var(--d) * 0.04));");
    expect(css).toMatch(/\.row \{ --ch: 147px; position: relative; height: var\(--ch\); margin-right: 27px; \}/);
    expect(phone).toContain(".row .card { width: 100%; z-index: calc(10 - var(--i)); transform-origin: center; transform: translateY(calc(var(--i) * 10px)) scale(calc(1 - var(--i) * 0.05)); }");
    expect(phone).toContain(".row .card:nth-child(n + 5) { opacity: 0; }");
    // a card under a pile shows its edge, never its words
    expect(css).toContain(".row .card.under-row > * { visibility: hidden; }");
    expect(phone).toContain(".row .card.under-pile > * { visibility: hidden; }");
  });
});

const react = path.resolve("site/node_modules/react/index.js");
describe.skipIf(!fs.existsSync(react))("the hero's stack at work (site/node_modules)", () => {
  let root: { unmount(): void } | undefined, host: HTMLElement, done: ((f: () => void) => unknown) | undefined;
  beforeEach(() => {
    vi.useFakeTimers();
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    // Reduce Motion: the terminals fill once and stay still, the card leaves at once; answering works the same
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("reduced-motion"), addEventListener() {}, removeEventListener() {} }));
    host = document.body.appendChild(document.createElement("div"));
  });
  afterEach(async () => { if (root) await done!(() => root!.unmount()); root = undefined; host.remove(); vi.useRealTimers(); vi.unstubAllGlobals(); });

  async function mount() {
    const { createElement, act } = await import("../site/node_modules/react/index.js");
    const { createRoot } = await import("../site/node_modules/react-dom/client.js");
    const { Hero } = await import("../site/app/Hero");
    const r = createRoot(host);
    await act(async () => r.render(createElement(Hero)));
    root = r; done = act;
    const $ = (s: string) => host.querySelector<HTMLElement>(s);
    const $$ = (s: string) => [...host.querySelectorAll<HTMLElement>(s)];
    return { act, $, $$, cards: () => $$(".row .card").map(c => c.querySelector(".meta > span")!.textContent) };
  }

  it("puts the open question first, a Decide card that blocks its task, the designer's other items behind", async () => {
    const { $, cards } = await mount();
    const q = QUESTIONS[0];
    expect(cards()).toEqual([`Decide · ${q.id}`, "Look · L3", "Decide · D6", "Look · L2", "Decide · D5"]);
    expect($(".row .card.q .meta .right")!.textContent).toBe(`Blocks ${q.task}`);
    expect($(".row .card.q .title")!.textContent).toBe(q.q);
    expect($(".row .card.q .line")!.textContent).toBe(q.why);
    expect($(".wk [data-count]")!.textContent).toBe("5");
    expect($(".wk")!.getAttribute("data-blocks")).toBe("true");
    expect($(`.ip .card.waiting[data-m="${q.m}"] .strip .word`)!.textContent).toBe("For you");
    // the answers wait behind a tap, as on the board
    expect($("[role=dialog]")).toBeNull();
    expect($(".ans")).toBeNull();
  });

  it("opens the question on a tap, the first answer focused; Escape closes it and the focus goes back to the card", async () => {
    const { act, $ } = await mount();
    await act(async () => $(".row .card.q")!.click());
    expect($("[role=dialog] .title")!.textContent).toBe(QUESTIONS[0].q);
    expect(document.activeElement).toBe($(".ans.rec"));
    await act(async () => $("[role=dialog]")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect($("[role=dialog]")).toBeNull();
    expect(document.activeElement).toBe($(".row .card.q"));
    await act(async () => $(".row .card.q")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    expect($("[role=dialog]")).not.toBeNull();
  });

  it("keeps Tab and Shift+Tab inside the dialog, and Escape still closes it after a Tab", async () => {
    const { act, $, $$ } = await mount();
    await act(async () => $(".row .card.q")!.click());
    const tab = (shiftKey = false) => act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", shiftKey, bubbles: true, cancelable: true })); });
    const f = $$("[role=dialog] button");
    expect(f[0]).toBe($(".ans.rec"));
    expect(f[f.length - 1]).toBe($("[role=dialog] .x"));
    await tab(true);
    expect(document.activeElement).toBe($("[role=dialog] .x"));
    await tab();
    expect(document.activeElement).toBe($(".ans.rec"));
    f[f.length - 1].focus();
    await tab();
    expect(document.activeElement).toBe($(".ans.rec"));
    await act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect($("[role=dialog]")).toBeNull();
    expect(document.activeElement).toBe($(".row .card.q"));
  });

  it("takes the card off the stack once answered, the focus on Your work, and the member carries on", async () => {
    const { act, $, cards } = await mount();
    const q = QUESTIONS[0];
    expect($("[data-live]")!.textContent).toBe("2 working · 1 waiting");
    await act(async () => $(".row .card.q")!.click());
    await act(async () => $(".ans.rec")!.focus());
    await act(async () => $(".ans.rec")!.click());
    await act(async () => { vi.advanceTimersByTime(10); });
    expect($("[role=dialog]")).toBeNull();
    expect(cards()).toEqual(["Look · L3", "Decide · D6", "Look · L2", "Decide · D5"]);
    expect($(".wk [data-count]")!.textContent).toBe("4");
    expect($(".wk")!.hasAttribute("data-blocks")).toBe(false);
    // the answered card is gone, so the focus is on Your work, not lost to the page
    expect(document.activeElement).toBe($(".wk"));
    expect($("[data-live]")!.textContent).toBe("3 working");
    expect($(`.ip .card[data-m="${q.m}"]`)!.classList.contains("waiting")).toBe(false);
    expect($(`[data-out="${q.m}"]`)!.textContent).toContain("From you, via the PM: " + q.a[0]);
    // the next question comes to the front of the stack 6 s later
    await act(async () => { vi.advanceTimersByTime(6000); });
    expect(cards()[0]).toBe(`Decide · ${QUESTIONS[1].id}`);
    expect($(".wk [data-count]")!.textContent).toBe("5");
  });
});
