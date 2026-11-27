// T62: the board's error boundary (board/src/boundary.tsx) and the page's error reports (board/src/report.ts). The
// catch itself (a throwing card leaves its column's message and the rest of the board) is checked in a real browser:
// board/e2e/t62-check.mjs, on the PC.
// react lives in the board's own node_modules (the harness root has none)
import { createElement } from "../board/node_modules/react";
import { renderToStaticMarkup } from "../board/node_modules/react-dom/server";
import { beforeEach, describe, expect, it } from "vitest";
import { Guard, GuardMessage, GUARD_TEXT } from "../board/src/boundary";
import { firstLine, PAGE_MOST, reportFor, resetReports } from "../board/src/report";

beforeEach(() => resetReports());

describe("the boundary's message", () => {
  it("says what happened, offers Reload and shows the error's first line", () => {
    const html = renderToStaticMarkup(createElement(GuardMessage, { where: "Ideas", error: new TypeError("Cannot read properties of undefined (reading 'decide')\n    at A9") }));
    expect(html).toContain(GUARD_TEXT);
    expect(html).toContain(">Reload</button>");
    expect(html).toContain("TypeError: Cannot read properties of undefined (reading &#x27;decide&#x27;)");
    expect(html).not.toContain("at A9");
    expect(html).toContain('role="alert"');
    expect(html).toContain('data-guard="Ideas"');
  });

  it("renders its children while nothing has thrown", () => {
    expect(renderToStaticMarkup(createElement(Guard, { where: "Ideas" }, createElement("p", null, "the cards")))).toBe("<p>the cards</p>");
  });

  it("holds an error until a fresh state comes", () => {
    const failed = { ...Guard.getDerivedStateFromError(new Error("x")), at: "state 1" };
    expect(failed.failed).toBe(true);
    // the same state: still failed
    expect(Guard.getDerivedStateFromProps({ where: "Ideas", reset: "state 1", children: null }, failed)).toBeNull();
    // a new one: tried again
    expect(Guard.getDerivedStateFromProps({ where: "Ideas", reset: "state 2", children: null }, failed)).toEqual({ error: null, failed: false, at: "state 2" });
  });
});

describe("the page's error reports", () => {
  it("lead with the error's first line", () => {
    expect(firstLine(new RangeError("too far\nmore"))).toBe("RangeError: too far");
    expect(firstLine("plain")).toBe("plain");
    expect(firstLine({ code: 1 })).toBe('{"code":1}');
    expect(firstLine(undefined)).toBe("Unknown error");
  });

  it("carry the kind, the part, the stack's first lines and the page", () => {
    const e = new Error("boom");
    const r = reportFor("render", e, "Queued", "    in Column")!;
    expect(r).toMatchObject({ kind: "render", message: "Error: boom", where: "Queued" });
    // the page's id, for the server's limit per page; the same for every report from a page
    expect(r.client).toMatch(/^[\w-]{1,64}$/);
    expect(reportFor("error", new Error("other"))!.client).toBe(r.client);
    expect(r.stack).toContain("in Column");
    expect(r.stack!.split("\n").length).toBeLessThanOrEqual(12);
  });

  it("send each error once, and at most PAGE_MOST from a page", () => {
    expect(reportFor("error", new Error("same"))).not.toBeNull();
    expect(reportFor("error", new Error("same"))).toBeNull();
    for (let i = 1; i < PAGE_MOST; i++) expect(reportFor("error", new Error("n" + i))).not.toBeNull();
    expect(reportFor("error", new Error("one too many"))).toBeNull();
  });
});
