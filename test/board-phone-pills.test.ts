// T109: the phone's pills, on levain's ColumnStrip: Ideas' list and its chat, each its icon, name (T866) and count.
// Rendered as markup through the real ColumnStrip.
import { createElement } from "../board/node_modules/react";
import { renderToStaticMarkup } from "../board/node_modules/react-dom/server";
import { describe, expect, it } from "vitest";
import { ColumnStrip } from "../board/node_modules/@levain/ui-react";
import { pill, type ColumnSpec } from "../board/src/ly1/columns";

const specs = (): ColumnSpec[] => [
  { title: "Ideas", glyph: "todo", count: 2 },
  { title: "Chat", glyph: "idle", count: 7 },
];
const strip = (cs: ColumnSpec[]) => renderToStaticMarkup(createElement(ColumnStrip, {
  label: "Columns", current: "Chat",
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

describe("the phone's pills: icon, name and count (T109, T866)", () => {
  it("each pill's accessible name is the column's name and its count", () => {
    const ps = pills(strip(specs()));
    expect(ps.map(p => p.key)).toEqual(["Ideas", "Chat"]);
    expect(ps.map(p => nameOf(p.inner))).toEqual(["Ideas2", "Chat7"]);
  });
  it("the icon is decorative, and first", () => {
    const ps = pills(strip(specs()));
    for (const p of ps) {
      const icon = p.inner.match(/<svg [^>]*>/)![0];
      expect(icon).toMatch(/class="[^"]*\bic st\b[^"]*"/);
      expect(icon).toMatch(/data-status="[a-z]+"/);
      expect(icon).toContain('aria-hidden="true"');
      expect(p.inner.indexOf("<svg")).toBeLessThan(p.inner.indexOf(p.key));
    }
    // levain's CountBadge (T88), in the pill's colour (text-inherit), the current one lit
    expect(ps[0]!.inner).toMatch(/<span data-count-badge="" class="[^"]*\bcount text-inherit\b[^"]*">2<\/span>/);
  });
  it("each pill carries its column's glyph, the heads' legend", () => {
    const ps = pills(strip(specs().map((c, i) => (i === 1 ? { ...c, glyph: "active" } : c))));
    expect(ps.map(p => p.inner.match(/data-status="([a-z]+)"/)![1])).toEqual(["todo", "active"]);
  });
  it("Ideas' pill draws lucide's lightbulb, Chat's its status ring (T141)", () => {
    const ps = pills(strip(specs()));
    expect(ps[0]!.inner).toContain("lucide-lightbulb");
    expect(ps[0]!.inner).not.toContain("<circle");
    expect(ps[1]!.inner).not.toContain("lucide-lightbulb");
    expect(ps[1]!.inner).toContain("<circle");
  });
  it("the current column's pill is marked current (its icon blue in board.css)", () => {
    const ps = pills(strip(specs()));
    expect(ps.map(p => p.open.includes('aria-current="true"'))).toEqual([false, true]);
  });
});
