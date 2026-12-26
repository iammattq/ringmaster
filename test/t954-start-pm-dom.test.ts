// @vitest-environment jsdom
// Start the PM (T954) in a DOM: what a press said belongs to the project it was pressed on.
import fs from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";
import { act, createElement } from "../board/node_modules/react";
import { createRoot } from "../board/node_modules/react-dom/client";
import { PmStrip } from "../board/src/ly1/PmLog";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

it("a refused press on one project never shows on another", async () => {
  const host = document.createElement("div"), root = createRoot(host), why = "The machine config has no terminal";
  document.body.append(host);
  const show = (project: string) => act(async () => root.render(createElement(PmStrip, { project, log: [], pm: null, onOpen: () => {}, onStart: async () => why })));
  try {
    await show("one");
    await act(async () => host.querySelector<HTMLElement>(".pm-start-press")!.click());
    expect(host.textContent).toContain(why);
    await show("one");
    expect(host.textContent).toContain(why);
    await show("two");
    expect(host.textContent).not.toContain(why);
    expect(host.querySelector("[data-pm-start]")!.getAttribute("data-pm-start")).toBe("offer");
  } finally { await act(async () => root.unmount()); host.remove(); }
  // and the board says which project it is
  expect(fs.readFileSync(path.resolve(__dirname, "../board/src/ly1/Board.tsx"), "utf8")).toMatch(/<PmStrip [^/]*?project=\{state\.project\.name\}/);
});
