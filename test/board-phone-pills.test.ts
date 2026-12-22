// T109: the phone's pills are each column's icon and count, on levain's ColumnStrip; each pill's accessible name is
// the column's name and count ("Queued, 7"). Rendered as markup through the real ColumnStrip; the names in a real
// browser (and the blue current icon): board/e2e/t109-check.mjs, on the PC.
import { createElement } from "../board/node_modules/react";
import { renderToStaticMarkup } from "../board/node_modules/react-dom/server";
import { describe, expect, it } from "vitest";
import { ColumnStrip } from "../board/node_modules/@levain/ui-react";
import { pill, type ColumnSpec } from "../board/src/ly1/columns";

const marks = createElement("span", { className: "marks", role: "img", "aria-label": "1 waiting on you, 0 blocked" });
const specs = (extra: Partial<ColumnSpec> = {}): ColumnSpec[] => [
  { title: "Knowledge and Ideas", glyph: "todo", count: 2 },
  { title: "Queued", glyph: "queued", count: 7 },
  { title: "In progress", glyph: "idle", count: 3, pool: 8, ...extra },
];
const strip = (cs: ColumnSpec[]) => renderToStaticMarkup(createElement(ColumnStrip, {
  label: "Columns", current: "Queued",
  columns: cs.map(c => ({ key: c.title, ...pill(c), content: createElement("p", null, c.title + " cards") })),
}));
const pills = (h: string) => [...h.matchAll(/<button[^>]*data-pill="([^"]+)"[^>]*>(.*?)<\/button>/g)].map(m => ({ key: m[1]!, open: m[0].slice(0, m[0].indexOf(">") + 1), inner: m[2]! }));

/** A button's accessible name from its markup: aria-hidden subtrees out, an img's aria-label for its subtree, the text,
 *  spaces folded (enough for these pills: spans and svgs, no other roles). */
const nameOf = (inner: string) => {
  let out = "", skip = 0;
  const open: boolean[] = []; // per open element: whether it started a skipped subtree
  for (const t of inner.match(/<[^>]+>|[^<]+/g) ?? []) {
    if (t.startsWith("</")) { if (open.pop()) skip--; continue; }
    if (t.startsWith("<")) {
      if (t.endsWith("/>")) continue;
      const hidden = /aria-hidden="true"/.test(t), img = t.match(/role="img"[^>]*aria-label="([^"]*)"/);
      if (!skip && img) out += img[1];
      const starts = hidden || !!img;
      if (starts) skip++;
      open.push(starts);
      continue;
    }
    if (!skip) out += t;
  }
  return out.replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
};

describe("the phone's pills: icon and count, named in full (T109)", () => {
  it("each pill's accessible name is the column's name and its count", () => {
    const ps = pills(strip(specs()));
    expect(ps.map(p => p.key)).toEqual(["Knowledge and Ideas", "Queued", "In progress"]);
    expect(ps.map(p => nameOf(p.inner))).toEqual(["Knowledge and Ideas, 2", "Queued, 7", "In progress, 3 workers working, pool of 8"]);
  });
  it("shows no words: the icon (decorative) and the count; In progress keeps 3 / 8, no + PM (T137)", () => {
    const ps = pills(strip(specs()));
    for (const p of ps) {
      expect(p.inner).toMatch(/^<svg [^>]*class="[^"]*\bic st\b[^"]*"/);
      expect(p.inner).toMatch(/^<svg [^>]*data-status="[a-z]+"/);
      expect(p.inner).toMatch(/^<svg [^>]*aria-hidden="true"/);
      expect(p.inner).toContain('<span class="sr-only">' + p.key + ", </span>");
    }
    // levain's CountBadge (T88), in the pill's colour (text-inherit), the current one lit
    expect(ps[0]!.inner).toMatch(/<span data-count-badge="" class="[^"]*\bcount text-inherit\b[^"]*">2<\/span>/);
    expect(ps[2]!.inner).toMatch(/<span aria-hidden="true"><span data-count-badge="" [^>]*>3<\/span><span class="of"> \/ 8<\/span><\/span>/);
    expect(ps[2]!.inner).not.toContain("+ PM");
  });
  it("each pill carries its column's glyph, the heads' legend", () => {
    const ps = pills(strip(specs({ glyph: "active" })));
    expect(ps.map(p => p.inner.match(/data-status="([a-z]+)"/)![1])).toEqual(["todo", "queued", "active"]);
  });
  it("Queued's glyph is its own, lucide's list-ordered, not In progress's three-arc ring (D-T109icon: A)", () => {
    const ps = pills(strip(specs()));
    expect(ps[1]!.inner).toContain("lucide-list-ordered");
    expect(ps[1]!.inner).not.toContain("rm-ring");
    expect(ps[2]!.inner).toContain("rm-ring");
  });
  it("Knowledge and Ideas' pill draws lucide's lightbulb (same size and colour classes); the other pills are unchanged (T141)", () => {
    const ps = pills(strip(specs()));
    expect(ps[0]!.inner).toContain("lucide-lightbulb");
    expect(ps[0]!.inner).toMatch(/^<svg [^>]*class="[^"]*\bic st\b/);
    expect(ps[0]!.inner).not.toContain("<circle");
    expect(ps[0]!.inner).toContain('<span class="sr-only">Knowledge and Ideas, </span>');
    expect(nameOf(ps[0]!.inner)).toBe("Knowledge and Ideas, 2");
    for (const p of ps.slice(1)) expect(p.inner).not.toContain("lucide-lightbulb");
    expect(ps[1]!.inner).toContain("lucide-list-ordered");
    expect(ps[2]!.inner).toContain("<circle");
  });
  it("In progress's exceptions' marks are in its pill and its name", () => {
    const p = pills(strip(specs({ marks })))[2]!;
    expect(p.inner).toContain('class="marks"');
    expect(nameOf(p.inner)).toBe("In progress, 3 workers working, pool of 8 1 waiting on you, 0 blocked");
  });
  it("the current column's pill is marked current (its icon blue in board.css)", () => {
    const ps = pills(strip(specs()));
    expect(ps.map(p => p.open.includes('aria-current="true"'))).toEqual([false, true, false]);
  });
  it("the strip has no + of its own: the + is in the Features head", () => {
    const h = strip(specs());
    expect(pills(h).map(p => p.key)).toEqual(["Knowledge and Ideas", "Queued", "In progress"]);
    expect(h).not.toContain("Add idea");
  });
});
