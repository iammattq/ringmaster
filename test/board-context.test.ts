// T55: the PM's context ring and bar are levain's ProgressRing and ProgressBar (xs), with the right value and tone at
// the context's thresholds (T63: amber 250k, red 300k, full at 350k); the hand-drawn stand-ins are gone.
import fs from "node:fs";
import path from "node:path";
import { createElement } from "../board/node_modules/react";
import { renderToStaticMarkup } from "../board/node_modules/react-dom/server";
import { describe, expect, it } from "vitest";
import { contextMeter, PmContextBar, PmContextRing } from "../board/src/ly1/context";

const ring = (n: number, decorative?: boolean) => renderToStaticMarkup(createElement(PmContextRing, { n, decorative }));
const bar = (n: number) => renderToStaticMarkup(createElement(PmContextBar, { n }));
const attr = (html: string, name: string) => html.match(new RegExp(`${name}="([^"]*)"`))?.[1];

// tokens → the board's tone, levain's tone, the fill in %, what it reads as
const CASES: [number, string, string, number, string][] = [
  [137_000, "ok", "default", 39, "137k of 350k"],
  [249_999, "ok", "default", 71, "250k of 350k"],
  [250_000, "amber", "caution", 71, "250k of 350k"],
  [299_999, "amber", "caution", 86, "300k of 350k"],
  [300_000, "red", "danger", 86, "300k of 350k"],
  [320_000, "red", "danger", 91, "320k of 350k"],
  [350_000, "red", "danger", 100, "350k of 350k"],
  [540_000, "red", "danger", 100, "540k of 350k"],
];

describe("the PM's context on levain's ring and bar (T55)", () => {
  it.each(CASES)("%i tokens: %s (levain %s), %i%% full, \"%s\"", (n, board, levain, fill, text) => {
    const m = contextMeter(n);
    expect(m.tone).toBe(board);
    expect(m.props).toMatchObject({ size: "xs", value: n, max: 350_000, tone: levain, "aria-valuetext": text });

    const r = ring(n);
    expect(attr(r, "data-pm-tokens")).toBe(board);
    expect(attr(r, "data-fill")).toBe(String(fill));
    expect(attr(r, "title")).toBe(`PM context ${text}`);
    expect(attr(r, "data-size")).toBe("xs");
    expect(attr(r, "data-tone")).toBe(levain);
    expect(attr(r, "role")).toBe("meter");
    expect(attr(r, "aria-label")).toBe("PM context");
    expect(attr(r, "aria-valuemax")).toBe("350000");
    expect(attr(r, "aria-valuenow")).toBe(String(Math.min(n, 350_000)));
    expect(attr(r, "aria-valuetext")).toBe(text);
    expect(attr(r, "width")).toBe("14");
    expect(Math.round(parseFloat(attr(r, "stroke-dasharray")!))).toBe(fill);

    const b = bar(n);
    expect(attr(b, "data-ctx-bar")).toBe(board);
    expect(attr(b, "data-tone")).toBe(levain);
    expect(attr(b, "aria-valuenow")).toBe(String(Math.min(n, 350_000)));
    expect(attr(b, "aria-valuetext")).toBe(text);
    expect(Math.round(parseFloat(b.match(/width:([\d.]+)%/)![1]))).toBe(fill);
    // the visible number is levain's, hidden from assistive tech; an unseen copy says it (T55 review)
    expect(b).toMatch(new RegExp(`aria-hidden="true"[^>]*>${text}</span>`));
    expect(b).toMatch(new RegExp(`<span class="sr-only" data-ctx-text="true">${text}</span>`));
  });

  it("amber draws in the board's amber (--rm-amber), not levain's caution, on both; the others in levain's tone", () => {
    for (const html of [ring(272_000), bar(272_000)]) {
      expect(html).toContain("text-[var(--rm-amber)]");
      expect(html).not.toContain("text-[var(--color-caution-fg)]");
    }
    expect(ring(320_000)).toContain("text-[var(--color-error-fg)]");
    expect(ring(137_000)).toContain("text-[var(--color-text-muted)]");
    expect(ring(137_000)).not.toContain("rm-amber");
  });

  it("a decorative ring (the measured line) is hidden and untitled", () => {
    const r = ring(272_000, true);
    expect(r).toContain('aria-hidden="true"');
    expect(r).not.toContain("role=");
    expect(r).not.toContain("title=");
  });

  it("no arc at zero", () => expect(ring(0)).not.toContain('data-part="arc"'));

  it("the stand-ins are gone: nothing imports ContextRing or ContextBar, no ctx-ring/ctx-bar styles", () => {
    const src = path.join(__dirname, "../board/src");
    const files = fs.readdirSync(src, { recursive: true, encoding: "utf8" }).filter(f => /\.(tsx?|css)$/.test(f));
    const left = files.filter(f => /\bContext(Ring|Bar)\b|\.ctx-(ring|bar)\b/.test(fs.readFileSync(path.join(src, f), "utf8")));
    expect(left).toEqual([]);
  });
});
