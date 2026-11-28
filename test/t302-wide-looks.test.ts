// T302 (D-T302): on a large screen a look's window widens and its pictures grow with it; the phone is unchanged.
// The window's width is levain's StatusCardDialog `width` (the stack takes its front's): LOOK_WIDTH, a CSS variable
// board.css widens from Tailwind's xl (80rem) up. The pictures take xl: classes only, so below xl nothing changes.
// The widths themselves, in a real browser at 1440, 1920 and 402 px, are the PC captures in the T302 report.
import { createElement } from "../board/node_modules/react";
import { renderToStaticMarkup } from "../board/node_modules/react-dom/server";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

const stacks: { dialogs: { id: string; width?: string }[] }[] = [];
vi.mock("../board/node_modules/@levain/ui-react", async importOriginal => {
  const real = await importOriginal<Record<string, unknown>>();
  return { ...real, StatusCardDialogStack: (p: { dialogs: { id: string; width?: string }[] }) => { stacks.push(p); return null; } };
});
const { ItemBody, LOOK_WIDTH, PairDialog } = await import("../board/src/items");
type Item = Parameters<typeof ItemBody>[0]["item"];

const look = (l: object = {}): Item => ({ kind: "look", id: "L1", title: "t", l: { id: "L1", what: "w", screenshot: "shots/a.png", target: "shots/b.png", ...l } });
const decide: Item = { kind: "decide", id: "D1", title: "d", d: { id: "D1", q: "q?", options: ["A", "B"], links: [{ name: "Shot", url: "shots/a.png" }] } as never };
const html = (it: Item) => renderToStaticMarkup(createElement(ItemBody, { item: it, answer: async () => true, project: "p" }));
const imgTag = (h: string, alt: string) => h.match(new RegExp(`<img[^>]*alt="${alt}"[^>]*>`))![0];

describe("a look's window width", () => {
  it("is the board's variable, levain's 40rem when it isn't set", () => {
    expect(LOOK_WIDTH).toBe("var(--rm-look-width, 40rem)");
  });
  it("board.css sets it from xl (80rem) and 2xl (96rem) up only: below, levain's 40rem stays", () => {
    const css = fs.readFileSync(path.resolve(__dirname, "../board/src/ly1/board.css"), "utf8");
    const sets = [...css.matchAll(/([^\n]*)--rm-look-width:\s*([^;]+);/g)].map(m => [m[1].trim(), m[2].trim()]);
    expect(sets).toEqual([
      ["@media (min-width: 80rem) { .rmb {", "64rem"],
      ["@media (min-width: 96rem) { .rmb {", "var(--container-page, 80rem)"],
    ]);
  });
  it("a lone look's dialog takes it; a lone decide's keeps levain's default", () => {
    const src = fs.readFileSync(path.resolve(__dirname, "../board/src/model.tsx"), "utf8");
    expect(src).toContain("width={shown.kind === 'look' ? LOOK_WIDTH : undefined}");
  });
  it("both steps of a look and its decide take it, so the stack keeps one width at Next and Back", () => {
    stacks.length = 0;
    const pair = { kind: "pair", id: "L1", look: look(), decide } as never;
    renderToStaticMarkup(createElement(PairDialog, { pair, open: true, onClose: () => {}, send: async () => true, project: "p" }));
    const dialogs = stacks.at(-1)!.dialogs;
    expect(dialogs.length).toBeGreaterThan(0);
    for (const d of dialogs) expect(d.width).toBe(LOOK_WIDTH);
  });
});

describe("a look's pictures grow from xl up", () => {
  it("its screenshot: the fixed thumbnail below xl, the image whole at its aspect from xl", () => {
    const h = html(look());
    const img = imgTag(h, "After");
    // below xl: exactly as before
    expect(img).toContain("h-24 w-32");
    expect(img).toContain("object-cover object-top");
    // from xl: as wide as the window, its own aspect, no taller than the screen less 34rem (the rest of a lone look's
    // window), so its "Checked on" line, links and actions show without scrolling (the PC captures measure it)
    for (const c of ["xl:h-auto", "xl:w-auto", "xl:max-w-full", "xl:max-h-[max(6rem,calc(100dvh_-_34rem))]", "xl:object-contain"]) expect(img).toContain(c);
    expect(h).toMatch(/<button[^>]*class="[^"]*block w-32 shrink-0 space-y-3xs xl:w-auto xl:max-w-full/);
  });
  it("its recording: max-w-xl below xl, the cap lifted from xl", () => {
    const h = html(look({ recording: "shots/wipe.webm" }));
    expect(h).toMatch(/<figure class="max-w-xl space-y-3xs xl:max-w-none" data-recording/);
    const video = h.match(/<video[^>]*>/)![0];
    // the screen less 45rem (it fits at 1920 x 1080), never below main's 324 px height
    expect(video).toContain("xl:max-h-[max(20.25rem,calc(100dvh_-_45rem))]");
  });
  it("a look with a recording keeps its screenshot a thumbnail at every size: the recording is the big picture", () => {
    const h = html(look({ recording: "shots/wipe.webm" }));
    const img = imgTag(h, "After");
    expect(img).toContain("h-24 w-32");
    expect(img).not.toContain("xl:");
    expect(h).not.toContain("xl:w-auto");
  });
  it("a decide's pictures stay thumbnails at every size", () => {
    const h = html(decide);
    const img = imgTag(h, "Shot");
    expect(img).toContain("h-24 w-32");
    expect(img).not.toContain("xl:");
    expect(h).not.toContain("xl:w-auto");
  });
});
