// T201: the designer's first word mark replaces the plain "Ringmaster" beside the ring (the desktop header, the phone's
// header brand and menu row, the page's error bar): one inline SVG, the path as given (private/attachments/
// mwwxkvhf-64b1a3f1.svg), filled with currentColor and named "Ringmaster"; cream (#f5e9cf) in dark, the text in light,
// T308: its box is its ink, its middle pinned at y 73.4 of the 184 box on the ring's. How it sits beside the ring is
// measured in captures on the PC (board/e2e/t308-*).
import { createElement } from "../board/node_modules/react";
import { renderToStaticMarkup } from "../board/node_modules/react-dom/server";
import { describe, expect, it } from "vitest";
import crypto from "node:crypto";
import fs from "node:fs";
import { Wordmark } from "../board/src/ly1/Wordmark";
import { MenuRows } from "../board/src/ly1/PhoneMenu";
import { Logo } from "../board/src/ly1/faces";

/** A path's ink bounds (M, C and Z only, as the word mark's), its curves sampled. */
function bounds(d: string) {
  const t = d.match(/[MCZ]|-?[\d.]+/g)!;
  let i = 0, cmd = "", x = 0, y = 0, sx = 0, sy = 0, x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const add = (X: number, Y: number) => { x0 = Math.min(x0, X); x1 = Math.max(x1, X); y0 = Math.min(y0, Y); y1 = Math.max(y1, Y); };
  const n = () => Number(t[i++]);
  while (i < t.length) {
    if (/[MCZ]/.test(t[i])) cmd = t[i++];
    if (cmd === "M") { x = sx = n(); y = sy = n(); add(x, y); cmd = "L"; }
    else if (cmd === "C") {
      const a = [x, y, n(), n(), n(), n(), n(), n()];
      for (let k = 0; k <= 100; k++) { const s = k / 100, u = 1 - s; add(u ** 3 * a[0] + 3 * u * u * s * a[2] + 3 * u * s * s * a[4] + s ** 3 * a[6], u ** 3 * a[1] + 3 * u * u * s * a[3] + 3 * u * s * s * a[5] + s ** 3 * a[7]); }
      x = a[6]; y = a[7];
    } else if (cmd === "Z") { x = sx; y = sy; }
    else throw new Error("unexpected " + cmd);
  }
  return { x0, y0, x1, y1 };
}

const src = (p: string) => fs.readFileSync(new URL("../board/src/" + p, import.meta.url), "utf8");
const css = src("ly1/board.css");
const html = renderToStaticMarkup(createElement(Wordmark));

describe("the word mark (T201)", () => {
  it("is one inline SVG, its box its ink (T308), an image named Ringmaster", () => {
    expect(html).toMatch(/^<svg class="wordmark" viewBox="4.4 4.3 634.6 174.7" role="img" aria-label="Ringmaster"><path [^>]*><\/path><\/svg>$/);
    expect((html.match(/<path /g) ?? []).length).toBe(1);
  });
  it("its path is the attachment's, unedited, filled with currentColor (evenodd, as given)", () => {
    const d = html.match(/ d="([^"]+)"/)![1];
    expect(d.length).toBe(20026);
    expect(crypto.createHash("sha256").update(d).digest("hex")).toBe("c1f8fb9c307531af8f5e3728c127a70818905b1a68fd7b59c5b36c710dc7dd5a");
    expect(html).toContain('fill="currentColor"');
    expect(html).toContain('fill-rule="evenodd"');
    expect(html).not.toMatch(/#f5e9cf/i);
  });
  it("replaces the plain word wherever the board showed it", () => {
    for (const f of ["ly1/Board.tsx", "ly1/PhoneMenu.tsx", "boundary.tsx"]) {
      expect(src(f)).not.toContain('<span className="font-medium">Ringmaster</span>');
      expect(src(f)).toContain("<Wordmark />");
    }
    expect(src("ly1/Board.tsx")).toContain("<Logo /> <Wordmark />");
    expect((src("ly1/PhoneMenu.tsx").match(/<Logo \/> <Wordmark \/>/g) ?? []).length).toBe(2);
  });
  it("the menu's bar row (T237): after its X's spot (the X is above the panel, T240), the ring, then the word mark", () => {
    const rows = renderToStaticMarkup(createElement(MenuRows, {
      release: null, releasesName: "Releases", pill: null, themeButton: null, onReleases: () => {}, onWork: () => {}, onMetrics: () => {},
      projects: [], current: "ringmaster", usage: null, bell: null, view: "main", onView: () => {}, onPick: () => {},
    }));
    expect(rows).toMatch(/data-menu-row="top"[\s\S]*?data-menu-x-spot[\s\S]*?<span class="inline-flex items-center gap-2xs"><svg class="ic rm-ring logo"[\s\S]*?<\/svg> <svg class="wordmark"[^>]*aria-label="Ringmaster"/);
  });
  it("cream in dark, the light text in light", () => {
    const rmb = css.slice(css.indexOf(".rmb {"), css.indexOf("}", css.indexOf(".rmb {")));
    const light = css.slice(css.indexOf("html:not(.dark) .rmb {"), css.indexOf("}", css.indexOf("html:not(.dark) .rmb {")));
    expect(rmb).toMatch(/--rm-wordmark: #f5e9cf;/);
    expect(light).toMatch(/--rm-wordmark: var\(--color-text-default\);/);
    expect(css).toMatch(/\.rmb \.wordmark \{[^}]*color: var\(--rm-wordmark\);/);
  });
  it("T308: the viewBox is the path's ink, rounded out by under 0.1 unit; the inline margins keep the 644-unit box's place", () => {
    const d = html.match(/ d="([^"]+)"/)![1];
    const [x, y, w, h] = html.match(/viewBox="([^"]+)"/)![1].split(" ").map(Number);
    const ink = bounds(d);
    for (const [box, at] of [[x, ink.x0], [y, ink.y0]]) { expect(box).toBeLessThanOrEqual(at); expect(at - box).toBeLessThan(0.1); }
    for (const [box, at] of [[x + w, ink.x1], [y + h, ink.y1]]) { expect(box).toBeGreaterThanOrEqual(at); expect(box - at).toBeLessThan(0.1); }
    const rule = css.match(/\.rmb \.wordmark \{([^}]*)\}/)![1];
    expect(rule).toContain("--k: calc(1.75rem / 184);");
    expect(rule).toContain(`width: calc(var(--k) * ${w}); height: calc(var(--k) * ${h});`);
    expect(rule).toContain(`calc(var(--k) * ${+(644 - x - w).toFixed(1)}) calc(var(--k) * (var(--pin) - ${+(y + h).toFixed(1)})) calc(var(--k) * ${x});`);
    expect(rule).toContain(`margin: calc(var(--k) * (${y} - var(--pin)))`);
  });
  it("T308: its middle is one point, y 73.4 (D-T308: y 80, then 1 px lower at 1.75rem); the block margins fold the box to it", () => {
    const rule = css.match(/\.rmb \.wordmark \{([^}]*)\}/)![1];
    expect(rule).toContain("--pin: 73.4;");
    expect(80 - 184 / 28).toBeCloseTo(73.4, 1);
    expect(rule).not.toMatch(/68\.6|translate|top:/);
  });
  it("T308: the ring's box is its drawing: r 6.5 and half the 1.5 px stroke at 1.25 px a unit, 7.1 units each way", () => {
    const logo = renderToStaticMarkup(createElement(Logo));
    expect(logo).toContain('viewBox="0.9 0.9 14.2 14.2"');
    expect(logo).toContain('<circle cx="8" cy="8" r="6.5"');
    expect(6.5 + 0.75 / (20 / 16)).toBeCloseTo(7.1, 5);
    expect(css).toMatch(/\.rmb \.logo \{ width: calc\(1\.25rem \* 14\.2 \/ 16\); height: calc\(1\.25rem \* 14\.2 \/ 16\); margin-inline: calc\(1\.25rem \* 0\.9 \/ 16\);/);
  });
  it("T308: the switcher's mark sits on the name's x-height middle: vertical-align middle in a line of the name's type", () => {
    expect(css).toMatch(/\.rmb \.others \{ display: inline-block;[^}]*font-size: 13px; line-height: 20px; font-weight: 600; \}/);
    expect(css).toContain(".rmb .others .ic { width: 0.875rem; height: 0.875rem; vertical-align: middle; }");
    expect(src("ly1/Switcher.tsx")).toContain("text-[13px]! leading-[20px]! font-semibold!");
  });
});
