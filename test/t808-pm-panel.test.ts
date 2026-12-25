// @vitest-environment jsdom
// T808: the PM's strip in a panel of its own (PmPanel.tsx). Round 2 (the designer: "this PM circle was supposed to go on
// the flow canvas only.. and follow the same style as the subway stop graphics"): the panel opens from the PM's stop on
// the Flow map (flow/PmStop.tsx), drawn as a station; no PM button in the header; In progress keeps its PM block as on
// main. A computer: a left panel over the board, a × and Escape to close, focus in and back to the stop. The phone:
// levain's BottomSheet.
import fs from "node:fs";
import path from "node:path";
import { act, createElement, useRef, useState } from "../board/node_modules/react";
import { createRoot, type Root } from "../board/node_modules/react-dom/client";
import { renderToStaticMarkup } from "../board/node_modules/react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PM_PANEL_ID, PmPanel, pmWorking } from "../board/src/ly1/PmPanel";
import { PmStop, pmCaption } from "../board/src/flow/PmStop";
import { PmStrip } from "../board/src/ly1/PmLog";
import { layout } from "../board/src/flow/layout";

const ROOT = path.join(import.meta.dirname, "..");
const read = (f: string) => fs.readFileSync(path.join(ROOT, f), "utf8");
const strip = (f: string) => read(f).replace(/\/\*[\s\S]*?\*\//g, "");
const css = strip("board/src/ly1/board.css"), flowCss = strip("board/src/styles.css");

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement, root: Root;
beforeEach(() => {
  // jsdom has no matchMedia: Reduce Motion on, so framer's enter and exit end at once
  window.matchMedia = ((q: string) => ({ matches: q.includes("reduce"), media: q, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {} })) as never;
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

type Vitals = { state: "working" | "idle" | "waiting" | "down"; since: number; tokens: number | null; cost: number | null };
const vitals = (state: Vitals["state"] = "idle", mins = 3): Vitals => ({ state, since: Date.now() - mins * 60_000, tokens: 142_000, cost: 3.2 });

/** The Flow map's PM stop (in an svg, as Flow.tsx draws it) and the panel, as Board.tsx wires them; `data-inside` a
 *  control in the panel's content. */
function Harness({ narrow = false, pm = vitals() as Vitals | null, onMapKey }: { narrow?: boolean; pm?: Vitals | null; onMapKey?: () => void }) {
  const [open, setOpen] = useState(false);
  const stop = useRef<SVGGElement>(null);
  return createElement("div", null,
    createElement("svg", { className: "flow-map", onKeyDown: onMapKey },
      createElement(PmStop, { phone: narrow, radius: narrow ? 15 : 21, pm: { vitals: pm as never, open, onToggle: () => setOpen(o => !o), onClose: () => setOpen(false), stop } })),
    createElement(PmPanel, { open, onClose: () => setOpen(false), narrow, opener: stop },
      createElement("section", { "data-pm-log": "" }, createElement("button", { type: "button", "data-inside": "" }, "Restart PM"))));
}
const btn = () => document.querySelector<SVGGElement>("[data-pm-stop]")!;
const panel = () => document.querySelector<HTMLElement>("[data-pm-panel]");
const press = (el: Element) => act(async () => { el.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
const key = (k: string, at: Element = document.activeElement ?? document.body) => act(async () => { at.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });
async function gone() {
  for (let i = 0; i < 50 && panel(); i++) await act(async () => { await new Promise(r => setTimeout(r, 20)); });
  return !panel();
}

describe("the PM's stop on the Flow map (T808 round 2)", () => {
  it("is a station: the ground halo, the ring at the stations' radius, the label and caption in the stations' type", async () => {
    await act(async () => root.render(createElement(Harness)));
    const g = btn();
    expect(g.classList.contains("stop")).toBe(true);
    const [halo, ring] = [...g.querySelectorAll(":scope > circle")];
    expect(halo.getAttribute("fill")).toBe("var(--ground)");
    expect(ring.getAttribute("class")).toBe("ring");
    expect(Number(ring.getAttribute("r"))).toBe(21);
    expect(Number(halo.getAttribute("r"))).toBe(29);
    const label = g.querySelector(".station-label")!;
    expect(label.querySelector("text")!.textContent).toBe("PM");
    expect(label.querySelector(".caption")!.textContent).toBe("Idle · 3m");
    // Flow.tsx draws its stations so: the same halo (a rounded rect, a circle but for Prod's: T824), ring class and label group
    const flow = read("board/src/flow/Flow.tsx");
    expect(flow).toMatch(/<rect [^>]*height=\{radius\*2\+16\} rx=\{radius\+8\} fill="var\(--ground\)" \/>/);
    expect(flow).toMatch(/<g className="station-label"/);
  });

  it("is a button named for the PM's state, says whether its panel is open and which it opens", async () => {
    await act(async () => root.render(createElement(Harness, { pm: vitals("waiting", 12) })));
    expect(btn().getAttribute("role")).toBe("button");
    expect(btn().getAttribute("tabindex")).toBe("0");
    expect(btn().getAttribute("aria-label")).toBe("PM, Waiting on you · 12m");
    expect(btn().getAttribute("aria-expanded")).toBe("false");
    // the panel it opens is named only while it exists (closed, the side panel is unmounted)
    expect(btn().getAttribute("aria-controls")).toBeNull();
  });

  it("its tone is the PM's state as the stations' tones read; no vitals is idle, Not running", async () => {
    for (const [state, tone] of [["working", "good"], ["waiting", "late"], ["idle", "idle"], ["down", "idle"]] as const) {
      await act(async () => root.render(createElement(Harness, { pm: vitals(state) })));
      expect(btn().getAttribute("data-tone")).toBe(tone);
    }
    await act(async () => root.render(createElement(Harness, { pm: null })));
    expect(btn().getAttribute("data-tone")).toBe("idle");
    expect(pmCaption(null)).toBe("Not running");
  });

  it("pulses only while the PM works (PmVitals' state)", async () => {
    expect(pmWorking({ state: "working" } as never)).toBe(true);
    for (const state of ["idle", "waiting", "down"]) expect(pmWorking({ state } as never)).toBe(false);
    expect(pmWorking(null)).toBe(false);
    await act(async () => root.render(createElement(Harness, { pm: vitals("working") })));
    expect(btn().hasAttribute("data-working")).toBe(true);
    expect(btn().querySelector(".pm-pulse")).not.toBeNull();
    await act(async () => root.render(createElement(Harness, { pm: vitals("idle") })));
    expect(btn().hasAttribute("data-working")).toBe(false);
    expect(btn().querySelector(".pm-pulse")).toBeNull();
  });

  it("the pulse: once in 2 s, looping, from the ring outward; none under Reduce Motion", () => {
    expect(flowCss).toMatch(/\.flow-map \.pm-pulse \{[^}]*animation:flow-pm-pulse 2000ms [^}]*infinite/);
    expect(flowCss).toMatch(/@keyframes flow-pm-pulse \{ from \{ transform:scale\(1\); opacity:\.7 \} to \{ transform:scale\(1\.6\); opacity:0 \} \}/);
    expect(flowCss).toMatch(/@media \(prefers-reduced-motion: reduce\) \{ \.flow-map \.pm-pulse \{ animation:none; opacity:0 \} \}/);
  });

  it("sits off the line, clear of every rail and station, on a computer and the phone", () => {
    for (const phone of [false, true]) {
      const { pm: [x, y], tracks, stops } = layout(phone);
      const r = (phone ? 15 : 21) + 8, rail = phone ? 3 : 4;
      const seg = ([ax, ay]: number[], [bx, by]: number[]) => {
        const t = Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2 || 1)));
        return Math.hypot(x - (ax + t * (bx - ax)), y - (ay + t * (by - ay)));
      };
      for (const t of tracks) if (t) for (let i = 1; i < t.length; i++) expect(seg(t[i - 1], t[i])).toBeGreaterThan(r + rail + 8);
      for (const [sx, sy] of stops) expect(Math.hypot(sx - x, sy - y)).toBeGreaterThan(2 * r + 16);
    }
  });

  it("the stations didn't move for it (T794's map keeps its stops)", () => {
    expect(layout(false).stops[0]).toEqual([104, 312, 104, 365, "middle"]);
    expect(layout(true).stops[0]).toEqual([86, 52, 157, 48, "start"]);
  });
});

describe("the PM's panel on a computer (T808)", () => {
  it("shut at first; the stop opens it with focus inside, the PM's content in it", async () => {
    await act(async () => root.render(createElement(Harness)));
    expect(panel()).toBeNull();
    btn().focus();
    await press(btn());
    expect(btn().getAttribute("aria-expanded")).toBe("true");
    expect(btn().getAttribute("aria-controls")).toBe(PM_PANEL_ID);
    const p = panel()!;
    expect(p.dataset.pmPanel).toBe("side");
    expect(p.id).toBe(PM_PANEL_ID);
    expect(p.getAttribute("aria-label")).toBe("PM");
    expect(p.querySelector("[data-pm-log] [data-inside]")).not.toBeNull();
    expect(p.contains(document.activeElement)).toBe(true);
  });

  it("Escape closes it and focus goes back to the stop", async () => {
    await act(async () => root.render(createElement(Harness)));
    btn().focus();
    await press(btn());
    (panel()!.querySelector("[data-inside]") as HTMLElement).focus();
    await key("Escape");
    expect(await gone()).toBe(true);
    expect(btn().getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(btn());
  });

  it("from the keyboard: Enter on the stop opens it, Escape on the stop shuts it (not the map's camera home)", async () => {
    // the map's own key handler (Flow.tsx's svg onKeyDown: Escape homes the camera)
    const home = vi.fn();
    await act(async () => root.render(createElement(Harness, { onMapKey: home })));
    btn().focus();
    await key("Enter", btn());
    expect(panel()).not.toBeNull();
    btn().focus();
    await key("Escape", btn());
    expect(await gone()).toBe(true);
    expect(home).not.toHaveBeenCalled();
  });

  it("an Escape something over it or in it claimed leaves it open (a confirmation, a picker)", async () => {
    await act(async () => root.render(createElement(Harness)));
    await press(btn());
    const claim = (e: Event) => e.preventDefault();
    document.addEventListener("keydown", claim, true);
    try { await key("Escape"); } finally { document.removeEventListener("keydown", claim, true); }
    expect(panel()).not.toBeNull();
  });

  it("its × closes it, focus back to the stop; the stop shuts it too", async () => {
    await act(async () => root.render(createElement(Harness)));
    await press(btn());
    await press(panel()!.querySelector<HTMLElement>("[data-pm-panel-close]")!);
    expect(await gone()).toBe(true);
    expect(document.activeElement).toBe(btn());
    await press(btn());
    expect(panel()).not.toBeNull();
    await press(btn());
    expect(await gone()).toBe(true);
  });

  it("is a 380 px card at the left under the header, over the board (fixed), scrolling inside, ending above the For you bar", () => {
    const rule = /\.rmb \.pm-panel \{([^}]*)\}/.exec(css)![1]!;
    expect(rule).toMatch(/position: fixed/);
    expect(rule).toMatch(/width: min\(380px, calc\(100vw - 3rem\)\)/);
    const z = Number(/z-index: (\d+)/.exec(rule)![1]), bar = Number(/\.fy-bar \{ position: fixed; z-index: (\d+)/.exec(css)![1]);
    expect(z).toBeLessThan(bar); // the For you bar stays whole over it (and so its open stack and every dialog)
    const body = /\.rmb \.pm-panel\[data-pm-panel='side'\] \.pm-panel-body \{([^}]*)\}/.exec(css)![1]!;
    expect(body).toMatch(/overflow-y: auto/);
    expect(body).toMatch(/padding: 0 var\(--spacing-md\) var\(--spacing-md\)/); // the card ends above the bar: no room kept for it
  });
});

describe("the PM's sheet on the phone (T808)", () => {
  it("is levain's BottomSheet titled PM, with the same content and its ✕", async () => {
    await act(async () => root.render(createElement(Harness, { narrow: true })));
    await press(btn());
    const sheet = document.querySelector<HTMLElement>("[data-sheet-overlay] [role=dialog]")!;
    expect(sheet).not.toBeNull();
    expect(sheet.getAttribute("aria-label")).toBe("PM");
    expect(sheet.querySelector("[data-pm-panel='sheet'] [data-pm-log] [data-inside]")).not.toBeNull();
    await press(sheet.querySelector<HTMLElement>('button[aria-label="Close"]')!);
    for (let i = 0; i < 50 && document.querySelector("[data-sheet-overlay]"); i++) await act(async () => { await new Promise(r => setTimeout(r, 20)); });
    expect(document.querySelector("[data-sheet-overlay]")).toBeNull();
  });
});

describe("the board's wiring (T808 round 2)", () => {
  const board = read("board/src/ly1/Board.tsx"), shape = read("board/src/ly1/shape/Shape.tsx"), flow = read("board/src/flow/Flow.tsx");
  it("In progress draws the PM's strip as on main; the PM's panel draws the same strip, opened from the map's stop", () => {
    expect(board).toMatch(/const pmStripOf = \(all: boolean\) => \(\s*<PmStrip all=\{all\} log=\{state\.pmLog\} [^]*?onOpen=\{\(\) => setOpenAgent\('PM'\)\} onRestart=\{board\.restartPm\} onForce=\{board\.restartPmForce\} onStart=\{board\.startPm\} onSwitchHarness=\{board\.switchPmHarness\}/);
    expect(board).toMatch(/const pmStrip = pmStripOf\(false\);/);
    expect(board).toMatch(/\n\s*strip: pmStrip,\n/);
    expect(board).toMatch(/<PmPanel open=\{pmOpen\} onClose=\{\(\) => setPmOpen\(false\)\} narrow=\{narrow\} opener=\{pmStopRef\}>\{pmStripOf\(true\)\}<\/PmPanel>/);
    expect(shape).toMatch(/<Flow key=\{state\.project\.name\} state=\{state\} phone=\{narrow\} visible=\{mapping\} pm=\{pmStop\} \/>/);
    expect(flow).toMatch(/\{pm && <PmStop pm=\{pm\} phone=\{phone\} radius=\{radius\} \/>\}/);
  });

  it("T840: the panel's strip shows the log's newest 20, In progress's its newest 5, both newest first", () => {
    const thirty = Array.from({ length: 30 }, (_, i) => ({ at: "2026-11-24T12:00:00Z", text: `l${i}`, kind: "other" as const }));
    const texts = (all: boolean) => [...html(all).matchAll(/class="pm-text"[^>]*>([^<]*)</g)].map(m => m[1]);
    const html = (all: boolean) => renderToStaticMarkup(createElement(PmStrip, { all, log: thirty, pm: null, onOpen: () => {} }));
    expect(texts(false)).toEqual(thirty.slice(0, 5).map(l => l.text));
    expect(texts(true)).toEqual(thirty.slice(0, 20).map(l => l.text));
  });

  it("round 3: one card, no box in it: the panel is the board's card, inset; the strip's well is not drawn in the panel or the sheet", () => {
    const rule = (sel: string) => css.match(new RegExp(sel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + " \\{([^}]*)\\}"))?.[1] ?? "";
    const panel = rule(".rmb .pm-panel");
    expect(panel).toMatch(/background: var\(--rm-card\)/);
    expect(panel).toMatch(/border-radius: var\(--radius-lg/);
    // lower by the first-feature guide's bar while it's up (T960)
    expect(panel).toMatch(/top: calc\(var\(--rm-guide, 0px\) \+ var\(--rm-bar\) \+ 1\.5rem\)/);
    expect(panel).toMatch(/left: calc\(1\.5rem/);
    expect(panel).toMatch(/bottom: calc\(1\.5rem \+ var\(--safe-bottom, 0px\) \+ 64px \+ 12px\)/);
    expect(panel).not.toMatch(/border-right/);
    expect(rule(".rmb .pm-panel-body .pm-log")).toMatch(/padding: 0; border: 0; border-radius: 0; background: none;/);
    // all the lines scroll under the strip's head, which stays at the card's top
    expect(rule(".rmb .pm-panel-body .pm-head")).toMatch(/position: sticky; top: 0;/);
    expect(rule(".rmb .pm-panel-body .pm-head")).toMatch(/box-shadow: 0 1px 0 var\(--color-border-subtle\)/);
    // in the sheet it sticks over the scroller's top padding, so no line shows above it
    expect(rule(".rmb .pm-panel-body[data-pm-panel='sheet'] .pm-head")).toMatch(/top: calc\(-1 \* var\(--spacing-3xs\)\)/);
    // T840: the newest line is the first, so it opens where it stands, not scrolled to the bottom
    expect(read("board/src/ly1/PmPanel.tsx")).not.toMatch(/scrollTop/);
  });

  it("the PM button is nowhere else: not in the header, not in the board", () => {
    for (const f of [board, shape]) expect(f).not.toMatch(/PmButton|pmButton|data-pm-button/);
    expect(read("board/src/ly1/PmPanel.tsx")).not.toMatch(/PmButton|RING\b/);
    expect(css).not.toMatch(/\.pm-button/);
  });
});
