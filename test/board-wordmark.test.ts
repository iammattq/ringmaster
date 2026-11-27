// T201: the designer's first word mark replaces the plain "Ringmaster" beside the ring (the desktop header, the phone's
// header brand and menu row, the page's error bar): one inline SVG, the path as given (private/attachments/
// mwwxkvhf-64b1a3f1.svg), filled with currentColor and named "Ringmaster"; cream (#f5e9cf) in dark, the text in light,
// the ring centred 1.5 px below its cap band's middle. How it sits beside the ring is checked in captures on the PC (board/e2e/t201-*).
import { createElement } from "../board/node_modules/react";
import { renderToStaticMarkup } from "../board/node_modules/react-dom/server";
import { describe, expect, it } from "vitest";
import crypto from "node:crypto";
import fs from "node:fs";
import { Wordmark } from "../board/src/ly1/Wordmark";
import { MenuRows } from "../board/src/ly1/PhoneMenu";

const src = (p: string) => fs.readFileSync(new URL("../board/src/" + p, import.meta.url), "utf8");
const css = src("ly1/board.css");
const html = renderToStaticMarkup(createElement(Wordmark));

describe("the word mark (T201)", () => {
  it("is one inline SVG on the drawing's own box, an image named Ringmaster", () => {
    expect(html).toMatch(/^<svg class="wordmark" viewBox="0 0 644 184" role="img" aria-label="Ringmaster"><path [^>]*><\/path><\/svg>$/);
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
  it("1.75rem tall beside a 1.25rem ring, its box set to a ring-tall band around y 68.6, 1.5 px below the cap band's middle", () => {
    const rule = css.match(/\.rmb \.wordmark \{([^}]*)\}/)![1];
    expect(rule).toContain("--h: 1.75rem;");
    expect(rule).toContain("width: calc(var(--h) * 644 / 184)");
    expect(rule).toContain("margin-top: calc(var(--h) * -2.9 / 184)");
    expect(rule).toContain("margin-bottom: calc(var(--h) * -49.7 / 184)");
    expect(css).toMatch(/\.rmb \.logo \{ width: 1\.25rem; height: 1\.25rem;/);
  });
});
