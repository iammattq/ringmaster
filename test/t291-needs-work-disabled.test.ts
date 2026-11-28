// Needs work stays disabled until there are words (T291): the lone look's button, with its caption.
import { createElement } from "../board/node_modules/react";
import { renderToStaticMarkup } from "../board/node_modules/react-dom/server";
import { describe, expect, it } from "vitest";
import { ItemBody, type Item } from "../board/src/items";
import { WRITE_FIRST } from "../board/src/pairs";

const item: Item = { kind: "look", id: "L1", title: "t", l: { id: "L1", what: "w", screenshot: "shots/a.png" } };
const html = renderToStaticMarkup(createElement(ItemBody, { item, answer: async () => true, project: "p" }));
const button = (name: string) => html.match(new RegExp(`<button[^>]*>(?:<[^>]+>)*${name}<`))?.[0] ?? "";

describe("the lone look with an empty box (T291)", () => {
  it("disables Needs work and says why; Good stays on", () => {
    expect(WRITE_FIRST).toBe("Write what needs work first");
    expect(button("Needs work")).toMatch(/ disabled=""/);
    expect(html).toContain(WRITE_FIRST);
    expect(button("Good")).not.toMatch(/ disabled=""/);
  });
});
