// T841: an opened run says where its commands run and in what order: a line over them, and each one's step number.
import { createElement } from "../board/node_modules/react";
import { renderToStaticMarkup } from "../board/node_modules/react-dom/server";
import { describe, expect, it } from "vitest";
import { ItemBody, type RunItem } from "../board/src/items";

const TWO = ["cd ~/Projects/a-game", "tools/setup.sh install ~/Downloads/AuthKey_*.p8"];
const body = (r: Partial<RunItem>) => renderToStaticMarkup(createElement(ItemBody, {
  item: { kind: "run", id: "R1", title: "t", r: { id: "R1", title: "t", what: "Set it up.", commands: TWO, ...r } }, project: "p", answer: async () => true,
}));
const lead = (html: string) => html.match(/<p[^>]*data-run-lead[^>]*>([^<]*)<\/p>/)?.[1];
const steps = (html: string) => [...html.matchAll(/data-run-step[^>]*>([^<]*)</g)].map(m => m[1]);

describe("an opened run", () => {
  it("names the machine when it has one", () => {
    expect(lead(body({ where: "your Mac" }))).toBe("In a terminal on your Mac, run these in order:");
    expect(lead(body({}))).toBe("In a terminal, run these in order:");
    expect(lead(body({ where: "  " }))).toBe("In a terminal, run these in order:");
    expect(lead(body({ where: 3 as unknown as string }))).toBe("In a terminal, run these in order:");
  });
  it("one command is run this", () => {
    expect(lead(body({ where: "your Mac", commands: [TWO[0]!] }))).toBe("In a terminal on your Mac, run this:");
    expect(lead(body({ commands: [TWO[0]!] }))).toBe("In a terminal, run this:");
  });
  it("numbers each command, over the list, and keeps its copy button", () => {
    const html = body({});
    expect(steps(html)).toEqual(["1", "2"]);
    expect(html.indexOf("data-run-lead")).toBeLessThan(html.indexOf("data-run-step"));
    for (const n of [1, 2]) expect(html).toContain(`aria-label="Copy command ${n}"`);
    expect(html).toContain("Copy all");
  });
  it("no commands, or a member's permission prompt, has neither", () => {
    for (const r of [{ commands: [] }, { auto: "permission", options: ["Allow", "Deny"], commands: [TWO[0]!] }, { options: ["Allow", "Deny"] }]) {
      expect(lead(body(r))).toBeUndefined();
      expect(steps(body(r))).toEqual([]);
    }
  });
});
