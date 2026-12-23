// T301, T537: the browser tab's title names the project and the open view, as the header names them.
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import { kindWord, viewOf, viewTitle, VIEW_NAMES } from "../board/src/ly1/pageTitle";

describe("the page title and views (T537, T541)", () => {
  it("reads Ideas, Build and Deploy, In-market (T820), Knowledge (T871), Metrics (T838), in that order, and titles the page by the view", () => {
    expect(Object.values(VIEW_NAMES)).toEqual(["Ideas", "Build and Deploy", "In-market", "Knowledge", "Metrics"]);
    expect(viewTitle("ringmaster", "idea")).toBe("ringmaster: Ideas | Ringmaster");
    expect(viewTitle("ringmaster", "project")).toBe("ringmaster: Build and Deploy | Ringmaster");
    expect(viewTitle("other", "metrics")).toBe("other: Metrics | Ringmaster");
  });
  it("?tab= picks the view; the old work and done open Project, as does none", () => {
    expect(viewOf("?tab=idea&idea=Q712")).toBe("idea");
    expect(viewOf("?tab=metrics")).toBe("metrics");
    expect(viewOf("?tab=market")).toBe("market");
    expect(viewOf("?tab=knowledge")).toBe("knowledge");
    expect(viewOf("?tab=project")).toBe("project");
    expect(viewOf("?tab=work")).toBe("project");
    expect(viewOf("?tab=done")).toBe("project");
    expect(viewOf("")).toBe("project");
  });
  it("Board leaves the title to the shape, and the shape sets it from the view asked for", () => {
    const src = (f: string) => fs.readFileSync(new URL(`../board/src/ly1/${f}`, import.meta.url), "utf8");
    expect(src("Board.tsx")).not.toContain("document.title");
    expect(src("shape/Shape.tsx")).toContain("document.title = viewTitle(heading, view)");
  });
});

describe("the board's word for a kind of card (T617)", () => {
  it("an idea shows as a feature; task and study keep their word", () => {
    expect(kindWord("idea")).toBe("feature");
    expect(kindWord("task")).toBe("task");
    expect(kindWord("study")).toBe("study");
  });
});
