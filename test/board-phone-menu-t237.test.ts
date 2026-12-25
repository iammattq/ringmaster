// T237: the phone menu covers the header bar and holds everything the bar does: the project selector (a Projects row
// opening a sub menu of projects, with a way back), the usage ring and the bell, beside Metrics (T541: Work board and
// Releases went with the old tabs),
// Theme and Version. Its own X closes it where the menu button was. No light glow under it in dark; its ground is one
// token (--rm-menu-bg) so the designer's pick of the background options is a one-line change.
import { createElement } from "../board/node_modules/react";
import { renderToStaticMarkup } from "../board/node_modules/react-dom/server";
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import { buttonBox, MenuRows, menuMotion, MenuTop } from "../board/src/ly1/PhoneMenu";

const board = fs.readFileSync(new URL("../board/src/ly1/shape/Shape.tsx", import.meta.url), "utf8");
const menuSrc = fs.readFileSync(new URL("../board/src/ly1/PhoneMenu.tsx", import.meta.url), "utf8");
const css = fs.readFileSync(new URL("../board/src/ly1/board.css", import.meta.url), "utf8");
const phone = board.slice(board.indexOf("{narrow ? ("));
const header = phone.slice(phone.indexOf("<header"), phone.indexOf("</header>"));
const shape = menuSrc.slice(menuSrc.indexOf("export function PhoneMenu("), menuSrc.indexOf("export function followEdge("));

const projects = [
  { name: "ringmaster", working: true, waiting: 1, blocked: 0 },
  { name: "sample-game", working: false, waiting: 0, blocked: 2 },
] as any[];
const props = (over: Record<string, unknown> = {}) => ({
  release: "v0.8.0", themeButton: createElement("button", { "data-theme-button": "" }), onBoard: () => {}, onMetrics: () => {},
  projects, current: "ringmaster", onPick: () => {}, view: "main" as const, onView: () => {},
  usage: createElement("span", { "data-usage-slot": "" }), bell: createElement("span", { "data-bell-slot": "" }), ...over,
});
const html = (over = {}) => renderToStaticMarkup(createElement(MenuRows, props(over) as any));
const flat = (node: any): any[] => node == null || typeof node !== "object" ? [] : Array.isArray(node) ? node.flatMap(flat) : [node, ...flat(node.props?.children)];
const find = (tree: any, key: string, value?: string) => flat(tree).find(e => value === undefined ? e.props?.[key] !== undefined : e.props?.[key] === value);

describe("the menu covers the bar (T237)", () => {
  it("its overlay is the whole screen, from the top: no longer under the header", () => {
    expect(shape).toMatch(/data-menu-overlay className="fixed inset-0 z-40 overflow-hidden"/);
    expect(shape).not.toMatch(/style=\{\{ top \}\}/);
  });
  it("it drops from the screen's top, full width (T240): the panel's own height up, nothing of the menu button's box", () => {
    const m = menuMotion(false, 600);
    expect(m.drop.initial).toEqual({ y: "-100%", opacity: 0 });
    expect(m.drop.animate).toMatchObject({ y: "0%", opacity: 1 });
    expect(m.drop.exit).toMatchObject({ y: "-100%", opacity: 0 });
    for (const k of ["initial", "animate", "exit"] as const) for (const p of ["left", "top", "width"]) expect(m.drop[k]).not.toHaveProperty(p);
    expect(shape).toMatch(/data-menu-drop[\s\S]*?className="absolute inset-x-0 top-0/);
    expect(buttonBox(null)).toEqual({ left: 0, top: 0, width: 44, height: 44 });
  });
  it("its first row is the bar's place (52 px); the bar's row itself, the X then the logo with the word, is drawn above it (T620)", () => {
    expect(html()).toMatch(/^<div data-menu-row="top" aria-hidden="true" class="h-\[52px\] shrink-0"><\/div>/);
    const top = renderToStaticMarkup(createElement(MenuTop, { onClose: () => {} }));
    expect(top).toMatch(/data-menu-close[\s\S]*Ringmaster/);
    // the X is the header's menu button's: a 44 px target, the button's -xs on its right so the logo sits as in the header
    expect(top).toMatch(/data-menu-close[^>]*class="-mr-xs grid size-11 shrink-0/);
  });
  it("the rows start under the status bar's strip, as the header does", () => {
    expect(shape).toMatch(/pt-\[var\(--rm-top\)\]/);
  });
  it("the bar's ring and bell are moved into the menu while it's open: one of each, never a second copy", () => {
    expect(header).toMatch(/<Spot el=\{usageSpot\} on=\{!menu\} \/><Spot el=\{bellSpot\} on=\{!menu\} \/>/);
    expect(phone).toMatch(/createPortal\(<UsageButton \/>, usageSpot\)/);
    expect(phone).toMatch(/createPortal\(bell, bellSpot\)/);
    expect(phone).toMatch(/usage=\{<Spot el=\{usageSpot\} \/>\} bell=\{<Spot el=\{bellSpot\} \/>\}/);
    expect(header).not.toMatch(/<UsageButton \/>\{bell\}/);
  });
  it("Tab keeps to the X and the panel (the header's button is under them)", () => {
    expect(menuSrc).not.toMatch(/const ring = \[\.\.\.\(before/);
    expect(menuSrc).toMatch(/useMenuFocus\(open, panel, overlay, onClose\)/);
  });
});

describe("everything the bar holds is a row (T237)", () => {
  it("main: the bar's row, the divider, Projects, Product, Knowledge, Metrics, Usage, Notifications, Theme, Version", () => {
    expect([...html().matchAll(/data-menu-row="([a-z]+)"/g)].map(m => m[1])).toEqual(["top", "projects", "board", "knowledge", "metrics", "usage", "notify", "theme", "version"]);
    // Settings (T957) is there when the board can show it, not in the sample
    expect([...html({ onSettings: () => {} }).matchAll(/data-menu-row="([a-z]+)"/g)].map(m => m[1]).slice(-3)).toEqual(["theme", "settings", "version"]);
  });
  it("Usage and Notifications hold the bar's ring and bell, on the right as Theme holds its toggle", () => {
    expect(html()).toMatch(/data-menu-row="usage"[^>]*>[\s\S]*Usage[\s\S]*data-usage-slot/);
    expect(html()).toMatch(/data-menu-row="notify"[^>]*>[\s\S]*Notifications[\s\S]*data-bell-slot/);
  });
  it("a Usage row with no ring in it (no usage records) isn't shown", () => {
    expect(css).toMatch(/\[data-menu-row='usage'\]:not\(:has\(\.pool\)\) \{ display: none; \}/);
  });
  it("every row is at least 44 px tall", () => {
    for (const m of html().matchAll(/<[a-z]+ [^>]*data-menu-row="[a-z]+"[^>]*>/g)) expect(m[0]).toMatch(/min-h-11|h-\[52px\]/);
  });
});

describe("Projects is a sub menu (T237)", () => {
  it("the Projects row shows the current project and opens the projects list", () => {
    let to = "";
    const tree = MenuRows(props({ onView: (v: string) => { to = v; } }) as any);
    const row = find(tree, "data-menu-row", "projects");
    expect(row.type).toBe("button");
    row.props.onClick();
    expect(to).toBe("projects");
    expect(html()).toMatch(/data-menu-row="projects"[\s\S]*Projects[\s\S]*ringmaster/);
  });
  it("with one project the row just names it: nothing to switch to", () => {
    const one = html({ projects: [projects[0]] });
    expect(one).toMatch(/<div [^>]*data-menu-row="projects"/);
    expect(one).toMatch(/data-menu-row="projects"[\s\S]*ringmaster/);
  });
  it("open, it lists every project under the bar's row and a way back; the current one is marked", () => {
    const list = html({ view: "projects" });
    expect([...list.matchAll(/data-menu-row="([a-z]+)"/g)].map(m => m[1])).toEqual(["top", "back"]);
    expect([...list.matchAll(/data-menu-project="([a-z-]+)"/g)].map(m => m[1])).toEqual(["ringmaster", "sample-game"]);
    expect(list).toMatch(/aria-current="true"[^>]*data-menu-project="ringmaster"|data-menu-project="ringmaster"[^>]*aria-current="true"/);
    expect(list).not.toMatch(/data-menu-project="sample-game"[^>]*aria-current/);
    // each project's working ring and marks, as the bar's switcher shows them
    expect(list).toMatch(/data-menu-project="sample-game"[\s\S]*class="marks"/);
  });
  it("back returns to the menu; a project picks it", () => {
    let to = "", picked = "";
    const tree = MenuRows(props({ view: "projects", onView: (v: string) => { to = v; }, onPick: (n: string) => { picked = n; } }) as any);
    find(tree, "data-menu-row", "back").props.onClick();
    expect(to).toBe("main");
    find(tree, "data-menu-project", "sample-game").props.onClick();
    expect(picked).toBe("sample-game");
  });
  it("picking switches as the selector does (pickProject) and closes the menu; the current one only closes it", () => {
    expect(shape).toMatch(/onPick=\{name => \{ if \(name !== rows\.current\) pickProject\(name\); onClose\(\); \}\}/);
  });
  it("the sub menu starts closed each time the menu opens: reset on open, so a close from it keeps its rows as it leaves", () => {
    expect(shape).toMatch(/if \(!open\) \{ setGeo\(undefined\); return; \}\s*(\/\/[^\n]*\s*)?viewed\.current = 'main';[^\n]*\s*setView\('main'\);/);
  });
  it("its focus moves only while the menu is open: a close leaves focus where useMenuFocus returns it (the menu button)", () => {
    expect(shape).toMatch(/viewed\.current = view;\s*if \(!open\) return;/);
    expect(shape).toMatch(/\}, \[view, open\]\);/);
  });
  it("each project's marks keep their slots, so the rings line up whatever marks a project has", () => {
    expect(css).toMatch(/\[data-menu-project\] \.marks \.slot \{ display: inline-flex; flex: none; width: 14px;/);
  });
});

describe("its ground and its shadow (T237)", () => {
  it("no glow under it in dark (levain's dark --elevation-3 is a light glow)", () => {
    expect(shape).toMatch(/shadow-\[var\(--elevation-3\)\][^']*dark:shadow-none/);
  });
  it("its ground is one token: card, the designer's pick (D-T237bg)", () => {
    expect(shape).toContain("bg-[var(--rm-menu-bg)]");
    expect(css).toMatch(/\.rmb \{ --rm-menu-bg: var\(--color-surface-card\); \}/);
  });
});
