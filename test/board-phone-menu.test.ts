// T112 (D-T112): the phone's header reads menu icon | project picker; the icon opens the menu, levain's Drawer (T149),
// holding the logo, Releases, Theme and Version, and the … (More) is gone (D-T112stopgap). On load the
// logo and "Ringmaster" show for about a second, then slide out to the left as the menu icon takes their place: once
// per page load, D228's large arrival without overshoot, instant under Reduce Motion. The desktop keeps its header. The motion is checked in a browser on the PC.
import { createElement } from "../board/node_modules/react";
import { renderToStaticMarkup } from "../board/node_modules/react-dom/server";
import { beforeEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import { duration, ease, instant, motion, recipe, springEase, stagger } from "../board/node_modules/@levain/tokens";
import { Menu } from "../board/node_modules/lucide-react";
import { buttonBox, closesMenu, followEdge, LOGO_HOLD, MenuIcon, MenuRows, menuMotion, PANEL_IN, PANEL_OUT, PhoneBrand, ROW, ROW_GAP, ROW_SLIDE, SLIDE, slide } from "../board/src/ly1/PhoneMenu";

const board = fs.readFileSync(new URL("../board/src/ly1/Board.tsx", import.meta.url), "utf8");
const menuSrc = fs.readFileSync(new URL("../board/src/ly1/PhoneMenu.tsx", import.meta.url), "utf8");
const css = fs.readFileSync(new URL("../board/src/ly1/board.css", import.meta.url), "utf8");
const phone = board.slice(board.indexOf("function Phone("));
const header = phone.slice(phone.indexOf("<header"), phone.indexOf("</header>"));
const desk = board.slice(board.indexOf("if (narrow) return ("), board.indexOf("function Count("));
const brand = (picker = "ringmaster") => renderToStaticMarkup(createElement(PhoneBrand, { picker: createElement("span", { "data-picker": "" }, picker) }));

describe("the phone's header (T112, T149)", () => {
  it("the … (More) and its popover are gone (T149: the drawer replaces them, D-T112stopgap)", () => {
    expect(phone).not.toContain('aria-label="More"');
    expect(phone).not.toContain("MoreHorizontal");
    expect(phone).not.toMatch(/\{menu && \(/);
  });
  it("it reads PhoneBrand (menu | picker), its icon opening the menu, then the ring and the bell, right; no PM icon (T139)", () => {
    expect(header).toMatch(/<PhoneBrand picker=\{picker\} menuOpen=\{menu\} onMenu=\{\(\) => setMenu\(m => !m\)\} \/>[\s\S]*<Spot el=\{bellSpot\}/);
    expect(header).not.toContain("<PmIcon");
    expect(header).not.toContain("{brand}");
  });
  it("the menu is the phone's drawer: open on the icon's state, closed by its own paths, Releases switches tab and closes", () => {
    expect(phone).toMatch(/<PhoneMenu open=\{menu\} onClose=\{\(\) => setMenu\(false\)\} under=\{header\}/);
    expect(phone).toMatch(/onReleases=\{\(\) => \{ setTab\('done'\); setMenu\(false\); \}\}/);
    // T153: Work board switches to the work board and closes, as Releases does
    expect(phone).toMatch(/onWork=\{\(\) => \{ setTab\('work'\); setMenu\(false\); \}\}/);
    expect(phone).toMatch(/release=\{state\.release\}/);
  });
  it("the desktop keeps its brand: logo, the word mark (T201), divider, picker", () => {
    expect(desk).toContain("{brand}");
    expect(desk.slice(0, desk.indexOf("function Phone("))).not.toContain("<PhoneMenu");
    expect(board).toMatch(/const brand = \([\s\S]*<Logo \/> <Wordmark \/>[\s\S]*\{picker\}/);
  });
});

describe("the phone's menu (T149, D-T112)", () => {
  const props = (over: Partial<Parameters<typeof MenuRows>[0]> = {}) => ({
    release: "v0.8.0", releasesName: "Releases, 3 unreleased", pill: createElement("span", { "data-pill": "" }, "3 minor"),
    themeButton: createElement("button", { "data-theme-button": "" }), onReleases: () => {}, onWork: () => {}, onMetrics: () => {},
    projects: [], current: "ringmaster", usage: null, bell: null, view: "main" as const, onView: () => {}, onPick: () => {}, ...over,
  });
  const rows = (over = {}) => renderToStaticMarkup(createElement(MenuRows, props(over)));
  /** The React elements MenuRows returns, flattened, to press a row's button without a DOM. */
  const elements = (node: any): any[] => node == null || typeof node !== "object" ? [] : Array.isArray(node) ? node.flatMap(elements) : [node, ...elements(node.props?.children)];

  it("holds its rows, top to bottom: the bar's (X, logo with the word, T237), Projects (T237), Work board (T153), Releases, Metrics (T182), Usage and Notifications (T237), Theme, Version", () => {
    const html = rows();
    expect([...html.matchAll(/data-menu-row="([a-z]+)"/g)].map(m => m[1])).toEqual(["top", "projects", "work", "releases", "metrics", "usage", "notify", "theme", "version"]);
    expect(html).toMatch(/data-menu-row="top"[\s\S]*class="[^"]*\blogo\b[\s\S]*Ringmaster/);
    expect(html).not.toMatch(/workers|harness|updated/i);
  });
  it("every row is at least 44 px tall", () => {
    const html = rows();
    for (const m of html.matchAll(/<[a-z]+ [^>]*data-menu-row="[a-z]+"[^>]*>/g)) expect(m[0]).toMatch(/min-h-11|h-\[52px\]/);
  });
  it("Releases is a button named as the … named it, with the next-release pill", () => {
    const html = rows();
    expect(html).toMatch(/<button[^>]*aria-label="Releases, 3 unreleased"[^>]*data-menu-row="releases"|<button[^>]*data-menu-row="releases"[^>]*aria-label="Releases, 3 unreleased"/);
    expect(html).toMatch(/data-menu-row="releases"[\s\S]*Releases[\s\S]*data-pill/);
  });
  it("pressing Releases calls onReleases (the phone switches to the Releases tab and closes the menu)", () => {
    let pressed = 0;
    const tree = MenuRows(props({ onReleases: () => { pressed++; } }));
    const button = elements(tree).find(e => e.props?.["data-menu-row"] === "releases");
    expect(button.type).toBe("button");
    button.props.onClick();
    expect(pressed).toBe(1);
  });
  it("Work board is a button like Releases (T153): body type, full width, left aligned, at least 44 px, named as desktop's tab", () => {
    const html = rows();
    const work = html.match(/<button [^>]*data-menu-row="work"[^>]*>([\s\S]*?)<\/button>/)!;
    const releases = html.match(/<button [^>]*data-menu-row="releases"[^>]*>/)![0];
    const cls = (tag: string) => tag.match(/class="([^"]*)"/)![1];
    expect(cls(work[0])).toBe(cls(releases));
    for (const c of ["type-body", "text-left", "min-h-11", "w-full"]) expect(cls(work[0]).split(" ")).toContain(c);
    expect(work[1]).toBe("<span>Work board</span>");
  });
  it("pressing Work board calls onWork (the phone shows the work board and closes the menu)", () => {
    let pressed = 0;
    const tree = MenuRows(props({ onWork: () => { pressed++; } }));
    const button = elements(tree).find(e => e.props?.["data-menu-row"] === "work");
    expect(button.type).toBe("button");
    button.props.onClick();
    expect(pressed).toBe(1);
  });
  it("pressing Metrics calls onMetrics (T182: the phone shows the Metrics view and closes the menu)", () => {
    let pressed = 0;
    const tree = MenuRows(props({ onMetrics: () => { pressed++; } }));
    const button = elements(tree).find(e => e.props?.["data-menu-row"] === "metrics");
    expect(button.type).toBe("button");
    button.props.onClick();
    expect(pressed).toBe(1);
  });
  it("a subtle divider sits between the bar's row and the rest (T151, T153, T237): 1 px of border-subtle across the content width", () => {
    const html = rows();
    const div = html.match(/<div [^>]*data-menu-divider[^>]*><\/div>/)?.[0] ?? "";
    expect(div).toMatch(/aria-hidden="true"/);
    expect(div).toMatch(/class="[^"]*\bh-px\b/);
    expect(div).toMatch(/class="[^"]*\bw-full\b/);
    expect(div).toContain("bg-[var(--color-border-subtle)]");
    const at = (s: string) => html.indexOf(s);
    expect(at('data-menu-row="top"')).toBeLessThan(at("data-menu-divider"));
    expect(at("data-menu-divider")).toBeLessThan(at('data-menu-row="projects"'));
    expect(at('data-menu-row="projects"')).toBeLessThan(at('data-menu-row="work"'));
    expect(at('data-menu-row="work"')).toBeLessThan(at('data-menu-row="releases"'));
    // the drawer's row gap above and below it: no margin of its own
    expect(div).not.toMatch(/\bm[ty]?-/);
  });
  it("Version's label and value are the small type, as card meta (T151); the value muted; the row still 44 px", () => {
    const ver = rows().match(/<div [^>]*data-menu-row="version"[^>]*>([\s\S]*?)<\/div>/)!;
    expect(ver[0]).toMatch(/min-h-11/);
    const spans = [...ver[1].matchAll(/<span class="([^"]*)">([^<]*)<\/span>/g)];
    expect(spans.map(m => m[2])).toEqual(["Version", "v0.8.0"]);
    for (const m of spans) { expect(m[1]).toMatch(/\btype-caption\b/); expect(m[1]).not.toMatch(/\btype-body\b/); }
    expect(spans[1][1]).toContain("text-[var(--color-text-muted)]");
  });
  it("the board's dialog layer leaves the Drawer alone (T151): no insets, no max-height on its layer or panel", () => {
    const rules = css.slice(css.indexOf("/* the layer:"), css.indexOf("/* a body that scrolls shows"));
    const layers = [...rules.matchAll(/\.rmb > \.fixed:not\(([^)]*)\):is\(/g)];
    expect(layers.length).toBe(2);
    for (const m of layers) { expect(m[1]).toContain("[data-drawer-overlay]"); expect(m[1]).toContain("[data-menu-overlay]"); }
    const panels = [...rules.matchAll(/\.rmb > \.fixed > \[role='dialog'\](:not\([^)]*\))?/g)];
    expect(panels.length).toBeGreaterThan(0);
    for (const m of panels) expect(m[1]).toBe(":not([data-sheet], [data-drawer], [data-menu-panel])");
  });
  it("Theme holds the board's toggle", () => {
    expect(rows()).toMatch(/data-menu-row="theme"[\s\S]*Theme[\s\S]*data-theme-button/);
  });
  it("Version is ringmaster's release from the state, not a hash; none yet reads so", () => {
    expect(rows()).toMatch(/data-menu-row="version"[\s\S]*Version[\s\S]*v0\.8\.0/);
    expect(rows({ release: null })).toMatch(/data-menu-row="version"[\s\S]*No release yet/);
  });
  it("is a panel over the header (T206, T237), named Menu, on its ground token, with the rows inside", () => {
    const shape = menuSrc.slice(menuSrc.indexOf("export function PhoneMenu("), menuSrc.indexOf("export function followEdge("));
    expect(shape).toMatch(/createPortal\([\s\S]*document\.body/);
    // the dialog is the overlay: it holds the X (above the panel, T240) and the panel
    expect(shape).toMatch(/<div key="menu" ref=\{overlay\} role="dialog" aria-label="Menu" data-menu-overlay className="fixed inset-0 z-40 overflow-hidden" onClick=\{onClose\}>/);
    expect(shape).toContain("bg-[var(--rm-menu-bg)]");
    expect(shape).toMatch(/<MenuRows \{\.\.\.rows\} variants=/);
  });
  it("the menu icon takes focus as it's tapped, so the drawer gives focus back to it on close (a tap on iOS focuses nothing)", () => {
    expect(menuSrc).toMatch(/onClick=\{e => \{ e\.currentTarget\.focus\(\); onMenu\?\.\(\); \}\}/);
  });
});

describe("the logo slides away for the menu icon (T112)", () => {
  beforeEach(() => { slide.done = false; });
  it("on load: the logo and 'Ringmaster', then the divider and the picker; no menu icon yet", () => {
    const html = brand();
    expect(html).toContain('data-phone-brand="logo"');
    expect(html).toContain("Ringmaster");
    expect(html).not.toContain('aria-label="Menu"');
    expect(html.indexOf("Ringmaster")).toBeLessThan(html.indexOf("w-px"));
    expect(html.indexOf("w-px")).toBeLessThan(html.indexOf("data-picker"));
  });
  it("once it has played, a remount starts on the menu icon: menu | divider | picker, no logo", () => {
    slide.done = true;
    const html = brand();
    expect(html).toContain('data-phone-brand="menu"');
    expect(html).toMatch(/<button[^>]*aria-label="Menu"/);
    expect(html).not.toContain("Ringmaster");
    expect(html.indexOf('aria-label="Menu"')).toBeLessThan(html.indexOf("w-px"));
    expect(html.indexOf("w-px")).toBeLessThan(html.indexOf("data-picker"));
  });
  it("the menu icon is a 44 px target", () => {
    slide.done = true;
    expect(brand()).toMatch(/aria-label="Menu"[^>]*class="[^"]*size-11/);
  });
  it("the logo holds about a second; only its timer marks the slide played", () => {
    expect(LOGO_HOLD).toBe(1000);
    expect(menuSrc).toMatch(/setTimeout\(\(\) => \{ slide\.done = true; setLogo\(false\); \}, LOGO_HOLD\)/);
    expect(menuSrc).toContain("useState(!slide.done)");
  });
  it("the menu icon fades in only once the logo's exit is done, so the two never overlap", () => {
    expect(menuSrc).toContain("onExitComplete={() => setCleared(true)}");
    expect(menuSrc).toContain("animate={{ opacity: cleared ? 1 : 0 }}");
    expect(menuSrc).toContain("useState(slide.done)");
  });
  it("the slide is the large arrival's length with no overshoot, and instant under Reduce Motion", () => {
    expect(SLIDE).toEqual({ duration: duration.arrival / 1000, ease: ease.springOut });
    expect(motion(SLIDE, true)).toEqual(instant);
    expect(menuSrc).toContain("motionFor(SLIDE, reduce)");
    expect(menuSrc).toMatch(/exit=\{\{ x: '-120%'/);
  });
});

/** each <line>'s x1, x2, y1, y2, in document order, and the svg's own attributes */
const lines = (html: string) => [...html.matchAll(/<line([^>]*)>/g)].map(m => {
  const a = (k: string) => m[1]!.match(new RegExp(`${k}="([^"]*)"`))?.[1];
  return { x1: a("x1"), x2: a("x2"), y1: a("y1"), y2: a("y2"), opacity: a("opacity") ?? "1", style: a("style") ?? "" };
});
const svg = (html: string, k: string) => html.match(new RegExp(`<svg[^>]* ${k}="([^"]*)"`))?.[1];

describe("the menu icon (T206)", () => {
  const ours = renderToStaticMarkup(createElement(MenuIcon, { open: false }));
  const lucide = renderToStaticMarkup(createElement(Menu, { size: 20 }));
  it("closed, its lines are lucide Menu's at 20 px: the same three, the same size, stroke and caps", () => {
    const key = (l: ReturnType<typeof lines>[number]) => `${l.x1},${l.x2},${l.y1},${l.y2}`;
    expect(lines(ours).map(key).sort()).toEqual(lines(lucide).map(key).sort());
    for (const k of ["width", "height", "viewBox", "fill", "stroke", "stroke-width", "stroke-linecap", "stroke-linejoin"]) expect(svg(ours, k)).toBe(svg(lucide, k));
  });
  it("closed, nothing moves or fades a line", () => {
    for (const l of lines(ours)) {
      expect(l.opacity).toBe("1");
      expect(l.style).not.toMatch(/transform:(?!none)/);
    }
  });
  it("open, the middle line is gone and the outer two meet in the middle, turned ±45°", () => {
    const [mid, top, bottom] = lines(renderToStaticMarkup(createElement(MenuIcon, { open: true })));
    expect(mid!.opacity).toBe("0");
    expect(top!.style).toMatch(/translateY\(6px\).*rotate\(45deg\)/);
    expect(bottom!.style).toMatch(/translateY\(-6px\).*rotate\(-45deg\)/);
  });
});

describe("a swipe up closes it (T206)", () => {
  it("past a quarter of the panel's height", () => {
    expect(closesMenu(-101, 0, 400)).toBe(true);
    expect(closesMenu(-99, 0, 400)).toBe(false);
  });
  it("or on an upward flick", () => {
    expect(closesMenu(-10, -600, 400)).toBe(true);
    expect(closesMenu(-10, -400, 400)).toBe(false);
  });
  it("never downward", () => expect(closesMenu(200, 900, 400)).toBe(false));
  it("opened again after a swipe closed it, it opens in place: the drag's y goes back to 0 on open (T226 review)", () => {
    expect(menuSrc).toMatch(/if \(!open\) \{ setGeo\(undefined\); return; \}[\s\S]{0,200}?setView\('main'\);\n\s*y\.jump\(0\);/);
  });
  it("a vertical touch pan on the rows is the swipe while they fit, a scroll once they overflow (T226 review)", () => {
    // touch-action stops at the nearest scroll container, the rows' box: without touch-pan-x there the browser takes the
    // pan and cancels the drag (pointercancel), so the box carries it unless its rows overflow the screen
    expect(menuSrc).toMatch(/data-menu-rows className=\{'flex flex-col gap-sm[^']*' \+ \(scrolls \? ' overflow-y-auto overscroll-contain' : ' touch-pan-x touch-pinch-zoom'\)\}/);
    expect(menuSrc).toMatch(/setScrolls\(rows\.scrollHeight > window\.innerHeight \+ 1\)/);
    expect(menuSrc).toMatch(/data-menu-panel[\s\S]*className="relative w-full touch-pan-x touch-pinch-zoom/);
  });
});

describe("its motion (T240: it drops down, the X above it; T226: its rows cascade in from the left)", () => {
  const m = menuMotion(false, 394), r = menuMotion(true, 394);
  const tr = (v: unknown) => (v as { transition: Record<string, any> }).transition;
  const shown = (i: number) => (ROW.shown as (i: number) => { opacity: number; x: number; transition: Record<string, number> })(i);
  /** when the row at step i starts on open, in ms */
  const start = (i: number) => Math.round(shown(i).transition.delay! * 1000);
  const props = { release: "v0.8.0", releasesName: "Releases", pill: null, themeButton: null, onReleases: () => {}, onWork: () => {}, onMetrics: () => {},
    projects: [], current: "ringmaster", usage: null, bell: null, view: "main" as const, onView: () => {}, onPick: () => {} };
  const flat = (node: any): any[] => node == null || typeof node !== "object" ? [] : Array.isArray(node) ? node.flatMap(flat) : [node, ...flat(node.props?.children)];

  it("it drops down from above the screen's top edge (T240): its own height up, unseen, and slides back up on close", () => {
    expect(m.drop.initial).toEqual({ y: "-100%", opacity: 0 });
    expect(m.drop.animate).toMatchObject({ y: "0%", opacity: 1 });
    expect(m.drop.exit).toMatchObject({ y: "-100%", opacity: 0 });
  });
  it("no scale and no corner (T240): only y and opacity move it, at the screen's full width", () => {
    for (const k of ["initial", "animate", "exit"] as const) {
      const keys = Object.keys(m.drop[k]).filter(p => p !== "transition");
      expect(keys.sort()).toEqual(["opacity", "y"]);
    }
    expect(menuSrc).not.toMatch(/\bscale[:XY]/);
    expect(menuSrc).toMatch(/data-menu-drop[\s\S]*?className="absolute inset-x-0 top-0 /);
    expect(menuSrc).toMatch(/data-menu-panel[\s\S]*className="relative w-full /);
    // the panel's own y is the swipe's: its motion only sets its height, once measured
    expect(m.panel).toEqual({ animate: { height: 394, transition: recipe.morph } });
    expect(menuMotion(false).panel).toEqual({});
    expect(menuSrc).toMatch(/className="fixed inset-0 z-40 overflow-hidden"/);
  });
  it("its ground runs on above it, so the spring's overshoot never opens a gap at the screen's top", () => {
    expect(menuSrc).toMatch(/data-menu-drop[\s\S]*?className="[^"]*before:absolute before:inset-x-0 before:bottom-full before:h-24 before:bg-\[var\(--rm-menu-bg\)\]/);
  });
  it("its timing is still the pop-over's: recipe.morph on levain's spring (overshooting), full strength on contentOut", () => {
    expect(PANEL_IN).toBe(recipe.morph);
    expect(tr(m.drop.animate)).toEqual({ default: recipe.morph, opacity: recipe.contentOut });
    expect(Math.max(...Array.from({ length: 101 }, (_, i) => springEase(i / 100)))).toBeGreaterThan(1.02);
  });
  it("the X is above the panel at the menu button's own spot (T240): it closes the menu and doesn't move with the drop or the swipe", () => {
    const shape = menuSrc.slice(menuSrc.indexOf("export function PhoneMenu("), menuSrc.indexOf("export function followEdge("));
    const x = shape.slice(shape.indexOf("data-menu-close"));
    expect(x).toMatch(/^data-menu-close aria-label="Close menu" onClick=\{e => \{ e\.stopPropagation\(\); onClose\(\); \}\} style=\{\{ left: x\.left, top: x\.top \}\}/);
    expect(x).toMatch(/className="absolute z-10 grid size-11 place-items-center[^"]*"><CloseIcon \/><\/button>/);
    // a sibling of the drop, not inside it: its place is the button's box, found in the header by data-menu-button
    expect(shape.indexOf("data-menu-close")).toBeGreaterThan(shape.lastIndexOf("</motion.div>"));
    expect(shape).toMatch(/const x = geo\?\.x \?\? buttonBox\(under\.current\)/);
    expect(menuSrc).toMatch(/querySelector\('\[data-menu-button\]'\)/);
    expect(menuSrc).toMatch(/<motion\.button key="menu" type="button" data-menu-button aria-label="Menu"/);
  });
  it("its close is the pop-over's: it slides back up at once on recipe.collapse, fading out quick once the rows are gone", () => {
    expect(PANEL_OUT).toBe(recipe.collapse);
    expect(tr(m.drop.exit)).toEqual({ default: recipe.collapse, opacity: { ...recipe.quick, delay: duration.contentOut / 1000 } });
    expect(tr(m.dim.exit)).toBe(recipe.collapse);
    expect(tr(m.dim.animate)).toBe(recipe.fadeIn);
  });
  it("the rows cascade in, top first, each starting ROW_GAP after the one above, once the panel has room (contentOut)", () => {
    expect([0, 1, 2, 3, 4, 5, 6, 7, 8].map(start)).toEqual([90, 157, 223, 290, 357, 423, 490, 557, 623]);
    expect(ROW_GAP).toBeCloseTo(2 * (1000 / 30));
  });
  it("the gap shows at 30 fps (Low Power Mode): two whole frames, so no two rows start within two frames of each other", () => {
    expect(ROW_GAP).toBeGreaterThan(stagger);
    // at 30 fps every row's first frame is at least two frames after the row above's
    const frame = (ms: number) => Math.ceil(ms / (1000 / 30));
    for (let i = 1; i < 9; i++) expect(frame(start(i)) - frame(start(i - 1))).toBeGreaterThanOrEqual(2);
  });
  it("each row fades in and slides into place from the left (16 px, the panel's padding) on contentIn", () => {
    expect(ROW_SLIDE).toBe(-16);
    expect(ROW.hidden).toEqual({ opacity: 0, x: -16 });
    expect(shown(3)).toMatchObject({ opacity: 1, x: 0, transition: { ...recipe.contentIn } });
    expect(m.row).toBe(ROW);
  });
  it("the rows' steps run top to bottom, the divider with the bar's row, and each row starts hidden and leaves on gone", () => {
    const rows = flat(MenuRows({ ...props, variants: ROW })).filter(e => e.props?.["data-menu-row"] || e.props?.["data-menu-divider"]);
    expect(rows.map(e => [e.props["data-menu-row"] ?? "divider", e.props.custom])).toEqual([["top", 0], ["divider", 0], ["projects", 1], ["work", 2], ["releases", 3], ["metrics", 4], ["usage", 5], ["notify", 6], ["theme", 7], ["version", 8]]);
    for (const e of rows) expect(e.props).toMatchObject({ initial: "hidden", animate: "shown", exit: "gone", variants: ROW });
  });
  it("closing, the rows leave together and quickly: contentOut, no delay, no stagger", () => {
    expect(ROW.gone).toEqual({ opacity: 0, transition: recipe.contentOut });
    expect(menuSrc).not.toMatch(/staggerChildren|staggerDirection/);
  });
  it("a close mid-open doesn't jump: nothing in the close waits or sets a starting value, so each part turns back from where it is", () => {
    expect(tr(m.drop.exit).default.delay ?? 0).toBe(0);
    expect(ROW.gone).not.toHaveProperty("x");
    for (const k of ["drop", "dim"] as const) expect(Object.keys(m[k].exit)).not.toContain("initial");
    // no hold on a full open (T219's lift is gone): the same close whatever had played
    expect(menuSrc).not.toMatch(/settled|swiped|custom=\{settled/);
  });
  it("Reduce Motion: a plain fade, the panel in place, still rows", () => {
    expect(r.drop).toEqual({ initial: { opacity: 0 }, animate: { opacity: 1, transition: recipe.fadeIn }, exit: { opacity: 0, transition: recipe.contentOut } });
    expect(r.panel).toEqual({ animate: { height: 394, transition: instant } });
    expect(r.row).toBeUndefined();
    expect(menuSrc).toMatch(/<MenuRows \{\.\.\.rows\} variants=\{mo\.row\} /);
    const still = flat(MenuRows(props)).filter(e => e.props?.["data-menu-row"]);
    for (const e of still) { expect(typeof e.type).toBe("string"); expect(e.props.initial).toBeUndefined(); }
  });
  it("the menu icon turns in the panel's time: the morph opening, the collapse closing", () => {
    expect(menuSrc).toMatch(/motionFor\(open \? PANEL_IN : PANEL_OUT, reduce\)/);
  });
});

describe("the panel measures again while open (T206)", () => {
  it("measures again when the header resizes (a notice appears in it) and on window resize; the cleanup stops both", () => {
    const observers: { cb: () => void; on: unknown[]; off: boolean }[] = [];
    const listeners = new Map<string, () => void>();
    const g = globalThis as any;
    const was = { RO: g.ResizeObserver, window: g.window };
    g.ResizeObserver = class { o: { cb: () => void; on: unknown[]; off: boolean }; constructor(cb: () => void) { this.o = { cb, on: [], off: false }; observers.push(this.o); } observe(el: unknown) { this.o.on.push(el); } disconnect() { this.o.off = true; } };
    g.window = { addEventListener: (k: string, f: () => void) => listeners.set(k, f), removeEventListener: (k: string, f: () => void) => { if (listeners.get(k) === f) listeners.delete(k); } };
    try {
      const header = {} as HTMLElement;
      let measured = 0;
      const stop = followEdge(header, () => { measured++; });
      expect(observers.length).toBe(1);
      expect(observers[0]!.on).toEqual([header]);
      observers[0]!.cb();
      listeners.get("resize")!();
      expect(measured).toBe(2);
      stop();
      expect(observers[0]!.off).toBe(true);
      expect(listeners.has("resize")).toBe(false);
    } finally { g.ResizeObserver = was.RO; g.window = was.window; }
  });
  it("PhoneMenu follows its header (the button it grows from) while open", () => {
    expect(menuSrc).toContain("const unfollow = followEdge(under.current, measure);");
  });
});
