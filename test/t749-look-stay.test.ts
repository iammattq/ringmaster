// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { act, createElement } from "../board/node_modules/react";
import { createRoot, type Root } from "../board/node_modules/react-dom/client";
import { afterEach, beforeAll, expect, it, vi } from "vitest";

// jsdom has no motion taps. Exercise the board's actual stack callback and observe its open key.
vi.mock("../board/src/stack/CardStack", () => ({
  CardStack: ({ onOpen, openKey }: { onOpen: (key: string) => void; openKey: string | null }) =>
    createElement("button", { id: "tap", "data-open": openKey, onClick: () => onOpen("L-T7") }),
}));

let root: Root;
let Board: typeof import("../board/src/ly1/Board").Ly1Board;
beforeAll(async () => {
  const noop = () => {};
  class Observer { observe = noop; unobserve = noop; disconnect = noop; }
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, ResizeObserver: Observer, IntersectionObserver: Observer,
    fetch: async () => new Response("{}", { status: 500 }) });
  Object.assign(window, { scrollTo: noop, matchMedia: () => ({ matches: false, addEventListener: noop,
    removeEventListener: noop, addListener: noop, removeListener: noop }) });
  Object.assign(Element.prototype, { scrollIntoView: noop, getAnimations: () => [] });
  Object.assign(SVGElement.prototype, { getTotalLength: () => 100, getPointAtLength: (x: number) => ({ x, y: 0 }), getScreenCTM: () => ({ a: 1, e: 0, f: 0 }) }); // jsdom has none; the Flow map (T848: the opening view) measures by them
  ({ Ly1Board: Board } = await import("../board/src/ly1/Board"));
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  history.replaceState(null, "", "/");
});

async function draw(tab: string, paired: boolean) {
  localStorage.clear();
  history.replaceState(null, "", "/?tab=" + tab + "&idea=Q1");
  const state = JSON.parse(readFileSync(import.meta.dirname + "/../board/e2e/fixture/state.json", "utf8"));
  state.questions = [];
  delete state.queue.look[0].link;
  state.ideas = ["Q1", "Q2"].map(id => ({ id, title: id, state: "active", from: "brainstorm",
    at: state.recordedAt, cards: [], messages: 0, track: {}, events: [] }));
  state.cardIdea = { T7: "Q2" };
  state.queue.look[0].id = "L-T7";
  state.queue.decide[1].id = "D-T7";
  if (paired) state.queue.look[0].for = "D12";
  const board = { switching: null, connected: true, view: vi.fn(), act: vi.fn() };
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root.render(createElement(Board, { state, board: board as never, live: null, dark: false, onTheme: () => {}, updated: false })));
}

const notify = (detail: string) => window.dispatchEvent(new CustomEvent("rm-open", { detail }));
const shape = () => document.querySelector<HTMLElement>("[data-shape]")!.dataset;
for (const tab of ["project", "idea"]) {
  for (const paired of [false, true]) {
    // Ideas has no For you to tap (T900): a look opens there from a notification alone
    for (const entry of [...(tab === "idea" ? [] : ["tap"]), "L-T7", ...(paired ? ["D12"] : [])]) {
      it(`${tab} keeps its place through ${paired ? "paired" : "single"} look via ${entry}`, async () => {
        await draw(tab, paired);
        const tap = document.getElementById("tap");
        expect(!!tap).toBe(tab !== "idea");
        const open = () => !!document.querySelector("[data-dialog-actions]");
        const stayed = () => {
          expect(shape().want).toBe(tab);
          expect(shape().view).toBe(tab);
          if (tab === "idea") expect(document.querySelector('[data-id="Q1"][aria-current=true]')).toBeTruthy();
        };
        stayed();
        expect(open()).toBe(false);
        await act(async () => { if (entry === "tap") tap!.click(); else notify(entry); });
        expect(open()).toBe(true);
        if (tap) expect(tap.dataset.open).toBe("L-T7");
        stayed();
        await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
        await vi.waitFor(() => expect(open()).toBe(false));
        if (tap) expect(tap.dataset.open).toBeUndefined();
        stayed();
      });
    }
  }
}
it("still follows a request for the feature itself", async () => {
  await draw("project", false);
  await act(async () => { notify("Q2"); });
  expect(shape().want).toBe("idea");
});
it("still selects the feature for a standalone decision", async () => {
  await draw("project", false);
  await act(async () => { notify("D-T7"); });
  expect(shape().want).toBe("idea");
});
it("keeps Metrics open underneath a look notification", async () => {
  await draw("metrics", false);
  await act(async () => { notify("L-T7"); });
  expect(document.querySelector("[data-dialog-actions]")).toBeTruthy();
  expect(shape().want).toBe("metrics");
});
