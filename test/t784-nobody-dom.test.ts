// @vitest-environment jsdom
// T784: a taken card nobody is on for 30 min is drawn last in In progress, under "Taken, nobody on it", as Not started.
import fs from "node:fs";
import path from "node:path";
import { act, createElement, type ReactNode } from "../board/node_modules/react";
import { createRoot, type Root } from "../board/node_modules/react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";
import { ShapeContext, type ShapeValue } from "../board/src/ly1/shape/context";
import { KanbanCard, KanbanPartsContext, kanbanColumns, type KanbanParts, type TapCardProps } from "../board/src/ly1/shape/Kanban";
import { agentOf } from "../board/src/ly1/faces";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement, root: Root;
beforeEach(() => { host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

type S = Record<string, any>;
/** The sample board with T808 taken 32 minutes ago; `stage`: its stage entry. */
function board(stage: S): S {
  const s = JSON.parse(fs.readFileSync(path.resolve("board/e2e/fixture/ideas.json"), "utf8"));
  s.progress.started.unshift({ id: "T808", text: "Compare the delete marks", at: new Date(Date.now() - 32 * 60_000).toISOString() });
  s.progress.stages.T808 = stage;
  return s;
}
const opened: unknown[] = [];
const TapCard = ({ id, onOpen, label, children }: TapCardProps) => createElement("div", { "data-card": id, "aria-label": label, onClick: onOpen }, children);
async function draw(state: S, inside: ReactNode) {
  const parts = { queued: null, strip: null, agents: state.work.people.filter((p: S) => p.who !== "PM").map((p: S) => agentOf(p as never, state as never, null)), openAgent: null, setOpenAgent: () => {},
    watch: () => undefined, watchCard: () => {}, target: () => undefined, poolButton: null, marks: null, chat: {}, TapCard } as unknown as KanbanParts;
  const value = { state, m: { items: [], ready: [] }, idea: state.ideas[0], view: "project", setView: () => {}, pickIdea: () => {}, open: (t: unknown) => opened.push(t) } as unknown as ShapeValue;
  await act(async () => root.render(createElement(ShapeContext.Provider, { value }, createElement(KanbanPartsContext.Provider, { value: parts }, inside))));
}
const column = (s: S) => kanbanColumns(s as never).find(c => c.title === "In progress")!;
const cards = (el: Element) => [...el.querySelectorAll("[data-card]")].map(c => c.getAttribute("data-card"));

it("under its own heading after the cards being built, Not started, and not in the column's count", async () => {
  const s = board({ stage: "briefed", nobody: true });
  delete s.poolSlots;
  expect(column(s).count).toBe(2);
  await draw(s, column(s).body as ReactNode);
  const under = host.querySelector("[data-nobody]")!;
  expect(under.querySelector("h3")!.textContent).toBe("Taken, nobody on it");
  expect(cards(under)).toEqual(["T808"]);
  expect(cards(host).at(-1)).toBe("T808");
  expect(under.textContent).toMatch(/Not started · taken 32m ago/);
  expect(under.textContent).not.toContain("Started");
  await act(async () => (under.querySelector("[data-card]") as HTMLElement).click());
  expect(opened).toEqual([{ kind: "card", id: "T808" }]);
});
it("before 30 minutes, or with a member on it, it is a card in progress and there is no heading", async () => {
  for (const stage of [{ stage: "briefed" }, { stage: "building", who: "eng1" }]) {
    const s = board(stage);
    delete s.poolSlots;
    expect(column(s).count).toBe(3);
    await draw(s, column(s).body as ReactNode);
    expect(host.querySelector("[data-nobody]")).toBeNull();
    expect(cards(host)).toContain("T808");
  }
});
it("the Flow map's preview of it says Not started too", async () => {
  await draw(board({ stage: "briefed", nobody: true }), createElement(KanbanCard, { id: "T808" }));
  expect(host.textContent).toContain("Not started · taken");
});
