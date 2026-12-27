// @vitest-environment jsdom
// T1029: the app and the web board put the same ideas in the same groups, with the same lines and the same moves. What they
// should say is ios/RingmasterTests/idea-places.json: this reads it off the web's own list, and IdeaStatesTests.swift reads
// it off the app's. The ideas are the app's sample ones and that file's, all made up.
import { readFileSync } from "node:fs";
import { act, createElement } from "../board/node_modules/react";
import { createRoot, type Root } from "../board/node_modules/react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";
import { ShapeContext, type ShapeValue } from "../board/src/ly1/shape/context";
import { IdeasList } from "../board/src/ly1/shape/IdeasList";
import { find, searchable } from "../core/board/find.mjs";
import { ideaNumber } from "../board/src/ly1/shape/PrototypeCard";
import { useBoardModel } from "../board/src/model";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const read = (path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
const sample = read("../ios/Ringmaster/Sample/sample-state.json"), expected = read("../ios/RingmasterTests/idea-places.json");
const state = { ...sample, ideas: [...sample.ideas, ...expected.ideas], studies: [...sample.studies, ...expected.studies] };

let host: HTMLDivElement, root: Root;
beforeEach(() => {
  Object.assign(globalThis, { ResizeObserver: class { observe() {} unobserve() {} disconnect() {} } });
  Element.prototype.scrollIntoView = () => {};
  host = document.createElement("div"); document.body.append(host); root = createRoot(host); localStorage.clear();
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

const press = (el: Element | null) => act(async () => (el as HTMLElement).click());
const words = (el: Element, sel: string) => el.querySelector(sel)?.textContent ?? null;

it("the web board's list is what the app is held to", async () => {
  const Page = () => {
    const m = useBoardModel({ act: async () => ({ ok: true }), tell: async () => ({ ok: true }) } as Any, state as Any, null);
    return createElement(ShapeContext.Provider, { value: { state, m, view: "ideas", pickIdea: () => {} } as unknown as ShapeValue }, createElement(IdeasList));
  };
  await act(async () => root.render(createElement(Page)));
  for (const fold of ["done", "line"]) await press(document.querySelector(`[data-fold=${fold}]`));
  const places: Any = {};
  for (const place of ["active", "parked", "done", "line"]) {
    places[place] = [];
    for (const row of document.querySelectorAll<HTMLElement>(`[data-ideas=${place}] [data-id]`)) {
      const more = row.querySelector("[data-row-more]"), menu: (string | null)[] = [];
      if (more) { await press(more); menu.push(...[...[...document.querySelectorAll("[role=menu]")].at(-1)!.querySelectorAll("[data-move]")].map(b => b.textContent)); await press(more); } // the last one: a closed one is still leaving
      places[place].push({
        id: row.dataset.id, number: ideaNumber(row.dataset.id!), name: words(row, ".rm-idea-title")?.replace(/^Unread answer/, ""), badge: words(row, "[data-badge]"),
        line: words(row, "[data-stand]") ?? words(row, ".rm-idea-quiet:not([data-still])") ?? "", still: words(row, "[data-still]"),
        row: [...row.querySelectorAll(".rm-idea-pick")].map(b => b.textContent), menu,
      });
    }
  }
  expect(places).toEqual(expected.places);
});

it("its search finds them by the same words, those of a study and of a message among them", () => {
  const studies = [...state.studies, ...state.studiesArchived];
  for (const { words: typed, ids } of expected.finds) expect(state.ideas.filter((i: Any) => find(searchable({ ideas: state.ideas, questions: state.questions, studies }), typed).has(i.id)).map((i: Any) => i.id), typed).toEqual(ids);
});
