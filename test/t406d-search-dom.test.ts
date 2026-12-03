// @vitest-environment jsdom
// T406 step 4: the Releases page's search of past cards (Completed.tsx). Empty, the page reads as today; with words,
// the cards found (by code or by words), each with its outcome, when and why, saying so when no why was recorded. The
// cards are asked for once, at the first letter, not at each one (Completed's `load`; api.ts pastCards keeps the answer
// for the page load).
import fs from "node:fs";
import path from "node:path";
import { act, createElement } from "../board/node_modules/react";
import { createRoot, type Root } from "../board/node_modules/react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PastCard } from "../core/types";
import { Completed, pastReason, searchPast } from "../board/src/Completed";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const fixture = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "..", "board/e2e/fixture/state.json"), "utf8"));
const past: PastCard[] = [
  { code: "T412", title: "Fix the public test run", outcome: "merged", at: "2026-12-02T05:08:31.412Z", decision: { id: "D-T412m", title: "Merge: fix the public test run (T412)" }, release: "v0.31.0" },
  { code: "T411", title: "if t408 needs more work, have opus do it", outcome: "closed", at: "2026-12-02T03:42:49.494Z", why: "standing rule for T408: any further round runs on Opus" },
  { code: "T410", title: "make sure it's in the same popover as the usage", outcome: "unqueued", at: "2026-12-02T03:13:48.581Z", why: "a note on T409: added to T409's brief" },
  { code: "T402", title: "A private project name is gone from the studies tests", outcome: "merged", at: "2026-12-01T10:00:00.000Z" },
  { code: "T41", title: "the rim glows", outcome: "closed", at: "2026-11-20T10:00:00.000Z" },
];

let host: HTMLDivElement, root: Root, load: ReturnType<typeof vi.fn>;
const field = () => host.querySelector<HTMLInputElement>('input[aria-label="Search past cards"]')!;
const rows = () => [...host.querySelectorAll<HTMLElement>("[data-past]")];
const row = (code: string) => host.querySelector<HTMLElement>(`[data-past="${code}"]`)!;
const page = () => host.querySelector<HTMLElement>("[data-past-search]")!.nextElementSibling as HTMLElement;
const type = async (text: string) => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field(), text);
    field().dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => { await Promise.resolve(); });
};

beforeEach(async () => {
  window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {} })) as never;
  (Element.prototype as unknown as { getAnimations: () => [] }).getAnimations = () => [];
  host = document.createElement("div"); document.body.append(host);
  root = createRoot(host);
  load = vi.fn(async () => past);
  await act(async () => { root.render(createElement(Completed, { data: fixture.completed, loadPast: load })); });
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
  delete (Element.prototype as unknown as { getAnimations?: unknown }).getAnimations;
});

describe("the search of past cards (T406 step 4)", () => {
  it("empty: the box, and the page as today; nothing asked for", () => {
    expect(field()).not.toBeNull();
    expect(page().hidden).toBe(false);
    expect(host.textContent).toContain("releases so far");
    expect(host.querySelector('[aria-label="Past cards found"]')).toBeNull();
    expect(load).not.toHaveBeenCalled();
  });

  it("asks for the cards once, at the first letter, not at each one", async () => {
    await type("T");
    await type("T4");
    await type("T41");
    await type("T412");
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("by code: the card itself first, with its outcome, when, the decision that merged it and its release", async () => {
    await type("t41");
    expect(rows()[0]!.dataset.past).toBe("T41");
    await type("T412");
    expect(rows().map(r => r.dataset.past)).toEqual(["T412"]);
    expect(row("T412").textContent).toContain("Merged");
    expect(row("T412").textContent).toContain("in v0.31.0");
    expect(row("T412").textContent).toMatch(/2 Dec|Dec 2/);
    expect(row("T412").querySelector("[data-past-reason]")!.textContent).toBe("D-T412m: Merge: fix the public test run (T412)");
    expect(page().hidden).toBe(true);
  });

  it("by words: a closed card with its why, an unqueued one with its", async () => {
    await type("opus");
    expect(rows().map(r => r.dataset.past)).toEqual(["T411"]);
    expect(row("T411").dataset.outcome).toBe("closed");
    expect(row("T411").textContent).toContain("Closed");
    expect(row("T411").querySelector("[data-past-reason]")!.textContent).toBe("standing rule for T408: any further round runs on Opus");
    await type("same popover");
    expect(rows().map(r => r.dataset.past)).toEqual(["T410"]);
    expect(row("T410").textContent).toContain("Unqueued");
    expect(row("T410").querySelector("[data-past-reason]")!.textContent).toBe("a note on T409: added to T409's brief");
  });

  it("a card with no recorded reason says so", async () => {
    await type("rim glows");
    expect(row("T41").querySelector("[data-past-reason]")!.textContent).toBe("No reason recorded");
    await type("private project");
    expect(row("T402").querySelector("[data-past-reason]")!.textContent).toBe("No decision recorded");
    expect(row("T402").textContent).toContain("not released yet");
  });

  it("nothing found says so; Escape empties the box and the page is back", async () => {
    await type("zebra");
    expect(host.textContent).toContain("No past card matches “zebra”.");
    await act(async () => { field().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(field().value).toBe("");
    expect(page().hidden).toBe(false);
  });

  it("a failed load says so, and the next letter asks again", async () => {
    load.mockRejectedValueOnce(new Error("offline"));
    await type("T");
    expect(host.textContent).toContain("didn't load");
    await type("T4");
    expect(load).toHaveBeenCalledTimes(2);
    expect(rows().length).toBeGreaterThan(0);
  });
});

describe("searchPast and pastReason", () => {
  it("every word must match, in any case; an empty query finds nothing", () => {
    expect(searchPast(past, "")).toEqual([]);
    expect(searchPast(past, "PUBLIC run").map(c => c.code)).toEqual(["T412"]);
    expect(searchPast(past, "v0.31.0").map(c => c.code)).toEqual(["T412"]);
    expect(searchPast(past, "unqueued").map(c => c.code)).toEqual(["T410"]);
  });
  it("an unknown outcome says it can't be told", () => {
    expect(pastReason({ code: "T1", title: "x", outcome: "unknown", at: null })).toMatch(/^Outcome unknown/);
  });
});
