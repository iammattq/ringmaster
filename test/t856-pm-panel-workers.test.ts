// @vitest-environment jsdom
// T856: the PM's panel has the worker settings: a "Workers 7 · Claude" row under the PM's head, on the whole board. The
// same count and harness as In progress's button, saved by the same `pool` and `worker-harness` actions.
import fs from "node:fs";
import path from "node:path";
import { act, createElement, useState } from "../board/node_modules/react";
import { createRoot } from "../board/node_modules/react-dom/client";
import { afterEach, describe, expect, it } from "vitest";

type State = Record<string, unknown>;
const noop = () => {};
const wait = (ms: number) => act(async () => { await new Promise(r => setTimeout(r, ms)); });
const click = (el: Element) => act(async () => { el.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
const $ = <T extends HTMLElement>(q: string, at: ParentNode = document) => at.querySelector<T>(q);
const row = () => $("[data-pm-panel] [data-pool-row]")!;
const fields = () => $("[data-pool-fields]");
const slide = (input: HTMLInputElement, n: number) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, String(n));
  input.dispatchEvent(new Event("input", { bubbles: true }));
});

let close = async () => {};
afterEach(() => close());

/** The ideas sample's board with the PM's panel open; its actions kept, and shown at once as the page's own do. */
async function board({ phone = false, ...change }: State & { phone?: boolean } = {}) {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  class Observer { observe = noop; unobserve = noop; disconnect = noop; takeRecords = () => []; }
  Object.assign(globalThis, { ResizeObserver: Observer, IntersectionObserver: Observer });
  // Reduce Motion, so the panel and the popover come and go at once
  window.matchMedia = ((q: string) => ({ matches: q.includes("reduce") || (phone && q.includes("max-width")), media: q, addEventListener: noop, removeEventListener: noop, addListener: noop, removeListener: noop, onchange: null, dispatchEvent: () => false })) as never;
  window.scrollTo = noop as never;
  globalThis.fetch = (async () => new Response("{}", { status: 500 })) as never;
  Element.prototype.scrollIntoView = noop;
  Object.assign(SVGElement.prototype, { getTotalLength: () => 100, getPointAtLength: (x: number) => ({ x, y: 0 }), getScreenCTM: () => ({ a: 1, e: 0, f: 0 }) });
  (Element.prototype as unknown as { getAnimations: () => [] }).getAnimations = () => [];
  localStorage.clear();
  const { Ly1Board } = await import("../board/src/ly1/Board") as unknown as { Ly1Board: (p: object) => never };
  const sample = { ...JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "../board/e2e/fixture/ideas.json"), "utf8")), pool: 7, ...change };
  const sent: State[] = [];
  function Page() {
    const [state, setState] = useState<State>(sample);
    const [api] = useState(() => new Proxy({
      switching: null,
      act: async (a: State, optimistic?: (s: State) => State) => { sent.push(a); if (optimistic) setState(optimistic); return true; },
    } as State, { get: (t, k) => (k in t ? t[k as string] : async () => ({})) }));
    return createElement(Ly1Board, { board: api, state, live: null, dark: false, onTheme: noop, updated: false });
  }
  const host = document.createElement("div"); document.body.append(host);
  const root = createRoot(host);
  close = async () => { await act(async () => root.unmount()); host.remove(); };
  await act(async () => root.render(createElement(Page)));
  await click($("[data-pm-stop]")!);
  return sent;
}

describe("the PM's panel has the worker settings (T856)", () => {
  it("a computer: the row reads the count and harness, under the PM's head and over its lines; not in In progress's strip", async () => {
    await board({ pmLog: [{ at: "2026-01-15T14:00:00Z", text: "Reviewing", kind: "reviewing" }] });
    expect(row().textContent).toBe("Workers 7 · Claude");
    // the sample has no PM running, so Start the PM (T954) comes first under the head
    const parts = [...$("[data-pm-panel] [data-pm-log]")!.children];
    expect(parts.map(e => (e.matches("[data-pm-head]") ? "head" : e.matches("[data-pm-start]") ? "start" : e.contains(row()) ? "workers" : e.matches(".pm-lines") ? "lines" : "?"))).toEqual(["head", "start", "workers", "lines"]);
    expect(document.querySelectorAll("[data-pool-row]").length).toBe(1);
  });

  it("the harness is the one new workers get: the PM's under Match PM (Claude under a Codex PM), else the one chosen", async () => {
    for (const [workerHarness, harness, reads] of [["pm", "agy", "Gemini"], ["pm", "codex", "Claude"], ["codex", "claude", "Codex"]] as const) {
      await board({ workerHarness, pmConfig: { harness }, pm: null });
      expect(row().textContent).toBe(`Workers 7 · ${reads}`);
      await close(); close = async () => {};
    }
  });

  it("a computer: its popover changes both, and In progress's settings show them", async () => {
    const sent = await board();
    await click(row());
    expect($("[data-pm-panel]")!.contains(fields())).toBe(false); // over the panel, which scrolls and clips
    await slide($<HTMLInputElement>("input[type=range]", fields()!)!, 9);
    expect(row().textContent).toBe("Workers 9 · Claude");
    expect(sent).toEqual([]); // saved once the slider rests
    await wait(450);
    expect(sent).toEqual([{ kind: "pool", size: 9 }]);
    await click($('[data-worker-harness="agy"]', fields()!)!);
    expect(sent[1]).toEqual({ kind: "worker-harness", harness: "agy" });
    expect(row().textContent).toBe("Workers 9 · Gemini");
    // Escape shuts the popover alone
    await act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    await wait(300);
    expect(fields()).toBeNull();
    expect($("[data-pm-panel]")).not.toBeNull();
    // In progress's button, its popover reading the same
    await click($('.pool-button[aria-label="Workers"]')!);
    const menu = $("[data-pool-menu]:has([data-worker-harness])")!;
    expect($<HTMLInputElement>("input[type=range]", menu)!.value).toBe("9");
    expect($('[data-worker-harness="agy"]', menu)!.getAttribute("aria-pressed")).toBe("true");
    // and the reverse
    await slide($<HTMLInputElement>("input[type=range]", menu)!, 3);
    await wait(450);
    expect(sent[2]).toEqual({ kind: "pool", size: 3 });
    expect(row().textContent).toBe("Workers 3 · Gemini");
  });

  it("the popover shut before the slider rests saves the count at once", async () => {
    const sent = await board();
    await click(row());
    await slide($<HTMLInputElement>("input[type=range]", fields()!)!, 2);
    await click(row());
    expect(sent).toEqual([{ kind: "pool", size: 2 }]);
  });

  it("the phone: the fields open in the sheet, under the row; the sheet shut on a pending count saves it", async () => {
    const sent = await board({ phone: true });
    expect($("[data-pm-panel]")!.dataset.pmPanel).toBe("sheet");
    expect(row().getAttribute("aria-expanded")).toBe("false");
    expect(fields()).toBeNull();
    await click(row());
    expect(row().getAttribute("aria-expanded")).toBe("true");
    expect($("[data-pm-panel]")!.contains(fields())).toBe(true);
    await slide($<HTMLInputElement>("input[type=range]", fields()!)!, 5);
    expect(row().textContent).toBe("Workers 5 · Claude");
    await click($('[data-sheet-overlay] button[aria-label="Close"]')!);
    for (let i = 0; i < 50 && $("[data-sheet-overlay]"); i++) await wait(20);
    expect(sent).toEqual([{ kind: "pool", size: 5 }]);
  });

  it("the row gone on a pending count saves it at once, not at the slider's timer", async () => {
    const sent = await board({ phone: true });
    await click(row());
    await slide($<HTMLInputElement>("input[type=range]", fields()!)!, 5);
    expect(sent).toEqual([]);
    await close(); close = async () => {};
    expect(sent).toEqual([{ kind: "pool", size: 5 }]);
  });
});
