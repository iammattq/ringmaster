// D-T109cards (A): Queued's glyph is lucide's list-ordered everywhere Queued shows (its cards, its head, its pill, its
// dialog's head), with the status glyph's class and data-status; In progress keeps the three-arc ring.
import { createElement } from "../board/node_modules/react";
import { renderToStaticMarkup } from "../board/node_modules/react-dom/server";
import { describe, expect, it } from "vitest";
import { StatusIcon, StatusLabel } from "../board/src/ly1/status";
import { StartedFace, TheirFace, TicketFace } from "../board/src/ly1/faces";

const svg = (h: string) => h.match(/<svg[^>]*>/)![0];
const at = new Date().toISOString();

describe("Queued's glyph is the list icon (D-T109cards: A)", () => {
  it("a Queued card's is list-ordered, named, with the glyph's class and data-status", () => {
    const h = renderToStaticMarkup(createElement(TicketFace, { t: { id: "T6", text: "a task", at } as any }));
    const s = svg(h);
    expect(s).toContain("lucide-list-ordered");
    expect(s).toMatch(/class="[^"]*\bic st\b/);
    expect(s).toContain('data-status="queued"');
    expect(s).toContain('role="img"');
    expect(s).toContain('aria-label="Queued"');
    expect(s).not.toContain("rm-ring");
    expect(h).toContain("<title>Queued</title>");
  });
  it("a started card's and a member's own line's are the same", () => {
    const started = svg(renderToStaticMarkup(createElement(StartedFace, { t: { id: "T7", text: "x", at } })));
    expect(started).toContain("lucide-list-ordered");
    expect(started).toContain('aria-label="Started"');
    expect(svg(renderToStaticMarkup(createElement(TheirFace, { who: "eng1", text: "x" })))).toContain("lucide-list-ordered");
  });
  it("a card built outside the pool has the ring, still, and its builder's name (T852)", () => {
    const state = { next: [], progress: { stages: { T7: { stage: "building", who: "night session", outside: true } }, started: [], members: {}, facts: {} } };
    const s = svg(renderToStaticMarkup(createElement(StartedFace, { t: { id: "T7", text: "x", at }, state: state as never })));
    expect(s).toContain("rm-ring");
    expect(s).toContain('data-status="idle"');
    expect(s).toContain('aria-label="night session: Building"');
  });
  it("a Queued item's dialog head shows it, decorative, beside its word", () => {
    const h = renderToStaticMarkup(createElement(StatusLabel, { status: "queued" }));
    expect(svg(h)).toContain("lucide-list-ordered");
    expect(svg(h)).toContain('aria-hidden="true"');
    expect(h).toContain(">Queued</span>");
  });
  it("In progress's are still the three-arc ring", () => {
    for (const status of ["active", "idle"] as const) {
      const s = svg(renderToStaticMarkup(createElement(StatusIcon, { status })));
      expect(s).toContain("rm-ring");
      expect(s).not.toContain("lucide");
    }
  });
});
