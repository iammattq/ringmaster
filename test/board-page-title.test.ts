// T301: the browser tab's title names the project and the open section, as the board's tab buttons name them.
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import { pageTitle, TAB_NAMES } from "../board/src/ly1/pageTitle";

describe("the page title", () => {
  it("reads '<project>: <section> | Ringmaster'", () => {
    expect(pageTitle("ringmaster", "work")).toBe("ringmaster: Work board | Ringmaster");
    expect(pageTitle("ringmaster", "done")).toBe("ringmaster: Releases | Ringmaster");
    expect(pageTitle("other", "metrics")).toBe("other: Metrics | Ringmaster");
  });
  it("uses the names the header tabs and the phone menu show", () => {
    const menu = fs.readFileSync(new URL("../board/src/ly1/PhoneMenu.tsx", import.meta.url), "utf8");
    for (const name of Object.values(TAB_NAMES)) expect(menu).toContain(`<span>${name}</span>`);
  });
  it("is set from the board's project and tab, so it changes with either", () => {
    const board = fs.readFileSync(new URL("../board/src/ly1/Board.tsx", import.meta.url), "utf8");
    expect(board).toContain("document.title = pageTitle(heading, tab)");
    expect(board).toContain("[heading, tab]");
  });
});
