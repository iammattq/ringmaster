// @vitest-environment jsdom
// T1085, on the page's model (board/src/model.tsx): an answer that approves something goes to the board at once, as every
// other answer does, and nothing keeps it for a second press. That the browser is never asked for a key is checked in a browser, on the PC.
import { createElement as h, act } from "../board/node_modules/react";
import { createRoot } from "../board/node_modules/react-dom/client";
import { expect, it, vi } from "vitest";
import type { BoardState } from "../core/types";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) });
const state = {
  project: { name: "p" }, answers: {}, todo: [], next: [], ids: { queued: {} }, work: { people: [] }, questions: [], cardRevs: { "D-1": "r1", "P-1": "r2" },
  queue: { decide: [{ id: "D-1", title: "Merge it?", q: "Merge it?", options: ["Merge", "Not now"], branch: "feature/x", head: "abc1234" }], look: [],
    run: [{ id: "P-1", title: "eng1 asks: ls", what: "w", commands: ["ls"], options: ["Allow", "Deny"], auto: "permission" }] },
} as unknown as BoardState;

it.each([["a merge", "D-1", "Merge"], ["Allow", "P-1", "Allow"]])("%s goes in one press", async (_, id, text) => {
  const { useBoardModel } = await import("../board/src/model");
  const tell = vi.fn(async () => ({ ok: true }));
  let m: { answer: (id: string, text: string) => Promise<unknown> } | null = null;
  const Probe = () => { m = useBoardModel({ tell, fresh: async () => state } as never, state, null) as never; return null; };
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(h(Probe)));
  await act(async () => { await m!.answer(id, text); });
  expect(tell).toHaveBeenCalledTimes(1);
  const [action, ...rest] = tell.mock.calls[0] as unknown as [Record<string, unknown>, ...unknown[]];
  expect(action).toMatchObject({ kind: "answer", id, text });
  for (const k of ["signed", "unsigned", "tray"]) expect(action).not.toHaveProperty(k);
  expect(rest).toHaveLength(2); // how it looks meanwhile, and how to take that back
  await act(async () => root.unmount());
});
