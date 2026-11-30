// T349: Claude's and Codex's usage rings side by side in one button beside the bell (board/src/ly1/UsageButton.tsx):
// a ring per agent with a record, Claude's first, each urgent on its own at 90%; none, no button.
import { createElement } from "../board/node_modules/react";
import { renderToStaticMarkup } from "../board/node_modules/react-dom/server";
import { describe, expect, it } from "vitest";
import { UsageView } from "../board/src/ly1/UsageButton";
import type { Usage, UsageRecord } from "../board/src/usage";

const NOW = new Date(2026, 10, 25, 14, 0, 0).getTime();
const rec = (name: string, percent: number, title = "Weekly"): UsageRecord =>
  ({ name, tier: null, note: null, updatedAt: new Date(NOW - 60_000).toISOString(), limits: [{ title, percent, resetsAt: null }], days: [] });
const html = (usage: Usage | null) => renderToStaticMarkup(createElement(UsageView, { usage, now: NOW }));
const rings = (h: string) => {
  const inner = h.match(/<span data-usage-rings[^>]*>([\s\S]*?)<\/span>/)?.[1] ?? "";
  return [...inner.matchAll(/<svg[^>]*data-tone="([a-z]+)"/g)].map(m => m[1]);
};
const button = (h: string) => h.match(/<button[^>]*>/)?.[0] ?? "";

describe("the usage button's rings (T349)", () => {
  it("both records: two rings, Claude's then Codex's, in one button", () => {
    const h = html({ claude: rec("Claude Code", 0.67), codex: rec("Codex", 0.12, "Session") });
    expect(rings(h)).toEqual(["default", "default"]);
    expect(h.match(/<button/g)).toHaveLength(1);
    expect(button(h)).toContain('aria-label="Usage: Claude Code 67% of weekly, Codex 12% of session"');
    expect(h).toContain('data-usage="ok"');
  });
  it("each ring turns urgent on its own at 90%", () => {
    expect(rings(html({ claude: rec("Claude Code", 0.4), codex: rec("Codex", 0.94, "Session") }))).toEqual(["default", "danger"]);
    expect(rings(html({ claude: rec("Claude Code", 0.9), codex: rec("Codex", 0.1) }))).toEqual(["danger", "default"]);
    expect(html({ claude: rec("Claude Code", 0.4), codex: rec("Codex", 0.94) })).toContain('data-usage="urgent"');
  });
  it("one record: one ring", () => {
    const h = html({ claude: null, codex: rec("Codex", 0.3) });
    expect(rings(h)).toEqual(["default"]);
    expect(button(h)).toContain('aria-label="Usage: Codex 30% of weekly"');
  });
  it("no records: no button", () => {
    expect(html({ claude: null, codex: null })).toBe("");
    expect(html(null)).toBe("");
  });
});
