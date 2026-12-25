// T185: the startup page (D-T185study2, Cut). index.html draws it from the first frame (board/src/startup/startup.css),
// shows the connecting line after a second, and React hands off through board/src/startup/handoff.ts: an error is a
// quiet line under it, the first state fades it out. The motion and the hand-off in a browser are checked on the PC
// (board/e2e/t185-check.mjs, and T204's board/e2e/t204-capture.mjs); this guards the markup, the timers, the hand-off,
// the CSS's still state and (T204) the launch loop's geometry: the ring's one path between a line and the circle.
import { afterEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import vm from "node:vm";
import { clearStartup, FADE_MS, leaveIn, leaveStartup, LOOP_MS, noteStartup, WIPE_MS, type StartupPage } from "../board/src/startup/handoff";
import { Wordmark } from "../board/src/ly1/Wordmark";
import { createElement } from "../board/node_modules/react";
import { renderToStaticMarkup } from "../board/node_modules/react-dom/server";

const read = (p: string) => fs.readFileSync(new URL("../board/" + p, import.meta.url), "utf8");
const html = read("index.html");
const css = read("src/startup/startup.css");
const main = read("src/main.tsx");
const boundary = read("src/boundary.tsx");
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);

/** A stand-in for #rm-startup. */
function page() {
  const attrs = new Map<string, string>(), lineAttrs = new Set(["aria-hidden"]);
  const note = { textContent: "" as string | null, removeAttribute: () => {} };
  const line = { textContent: "Connecting to your agents…" as string | null, removeAttribute: (n: string) => void lineAttrs.delete(n) };
  let removed = 0;
  const p: StartupPage & { attrs: typeof attrs; lineAttrs: typeof lineAttrs; note: typeof note; removed: () => number } = {
    hasAttribute: n => attrs.has(n), getAttribute: n => attrs.get(n) ?? null, setAttribute: (n, v) => void attrs.set(n, v), remove: () => void removed++,
    querySelector: s => (s === ".note" ? note : s === ".line" ? line : null), attrs, lineAttrs, note, removed: () => removed,
  };
  return p;
}

afterEach(() => vi.unstubAllGlobals());

describe("the startup page in index.html (T185)", () => {
  it("draws the ring, the word mark and the connecting line before any script, its look linked in the head", () => {
    const head = html.slice(0, html.indexOf("</head>")), body = html.slice(html.indexOf("<body"));
    expect(head).toContain('<link rel="stylesheet" href="./src/startup/startup.css" />');
    const start = body.indexOf('<div id="rm-startup" class="rm-startup" role="status">');
    expect(start).toBeGreaterThan(-1);
    expect(start).toBeLessThan(body.indexOf('<div id="root">'));
    // T204: the ring (the Logo's circle, drawn as two half circles from the top) above T201's word mark, the same path
    expect(body).toContain('<path class="ring" d="M 8 1.5 A 6.5 6.5 0 0 0 8 14.5 A 6.5 6.5 0 0 0 8 1.5" pathLength="100" />');
    expect(body.indexOf('class="rm-su-ring"')).toBeLessThan(body.indexOf('class="rm-su-word"'));
    const d = renderToStaticMarkup(createElement(Wordmark)).match(/ d="([^"]+)"/)![1];
    expect(body).toContain(`<svg class="rm-su-word" viewBox="0 0 644 184" role="img" aria-label="Ringmaster"><path fill="currentColor" fill-rule="evenodd" d="${d}" /></svg>`);
    // not board.css's own classes, which would restyle it when the board's CSS loads under it
    expect(body.slice(start, body.indexOf('<div id="root">'))).not.toMatch(/class="[^"]*\b(wordmark|ic|logo|rm-ring)\b/);
    // the line hidden from screen readers too until it shows (the status region would announce it at once)
    expect(body).toContain('<p class="line" aria-hidden="true">Connecting to your agents…</p><p class="note"></p>');
  });
  it("the connecting line after a second, not before", () => {
    const late = scripts.find(s => s.includes("data-late"))!;
    const timers: { f: () => void; ms: number }[] = [], p = page();
    vm.runInNewContext(late, { setTimeout: (f: () => void, ms: number) => timers.push({ f, ms }), document: { getElementById: (id: string) => (id === "rm-startup" ? p : null) } });
    expect(timers.map(t => t.ms)).toEqual([1000]);
    expect(p.attrs.has("data-late")).toBe(false);
    timers[0].f();
    expect(p.attrs.has("data-late")).toBe(true);
    expect(p.lineAttrs.has("aria-hidden")).toBe(false);
    // hidden until then; shown after, as a transition (Reduce Motion's rule stops animations, not transitions)
    expect(css).toMatch(/\.rm-startup \.line, \.rm-startup \.note \{[^}]*opacity: 0; transition: opacity 600ms ease-out;/);
    expect(css).toContain(".rm-startup[data-late] .line { opacity: 0.55; }");
  });
  it("sets the mode before the first paint, as main.tsx does: ?mode=, else the one saved, else dark", () => {
    const mode = scripts.find(s => s.includes("classList.toggle('dark'"))!;
    const run = (search: string, saved: string | null, systemDark = false) => {
      let dark: boolean | undefined; const meta = { content: "" };
      vm.runInNewContext(mode, {
        location: { search }, URLSearchParams, localStorage: { getItem: () => saved }, matchMedia: () => ({ matches: systemDark }),
        document: { documentElement: { classList: { toggle: (_: string, on: boolean) => { dark = on; } } }, querySelector: () => meta },
      });
      return { dark, ground: meta.content };
    };
    expect(run("", null)).toEqual({ dark: true, ground: "#09090a" });
    expect(run("", "light")).toEqual({ dark: false, ground: "#ffffff" });
    expect(run("?mode=dark", "light").dark).toBe(true);
    expect(run("?mode=light", null).dark).toBe(false);
    expect(run("", "system", true).dark).toBe(true);
    expect(run("", "system", false).dark).toBe(false);
  });
});

describe("the startup page's CSS (T185)", () => {
  it("still, the ring as the Logo draws it: three arcs with even gaps, one gap at the top (T204: on the path from the top)", () => {
    // no CSS animation but the leave's wipe (T208): the motion is index.html's script, which Reduce Motion stops
    expect(css.match(/animation:/g)).toEqual(["animation:", "animation:"]);
    expect(css.match(/@keyframes [\w-]+/g)).toEqual(["@keyframes rm-su-wipe"]);
    expect(css).toContain(".rm-startup .ring { stroke-dasharray: 23.333 10; stroke-dashoffset: 28.333; }");
    expect(read("src/ly1/board.css")).toContain("stroke-dasharray: 23.333 10 23.333 10 23.333 10;\n  stroke-dashoffset: 20;");
  });
  it("T204: the header's lockup upright: the ring 5/7 of the word mark's height, the header's thin stroke", () => {
    expect(css).toMatch(/\.rm-startup \.rm-su-ring \{[^}]*width: calc\(var\(--su-h\) \* 5 \/ 7\); height: calc\(var\(--su-h\) \* 5 \/ 7\);[^}]*stroke-width: 1\.2; stroke-linecap: round;/);
    expect(css).toMatch(/\.rm-startup \.rm-su-word \{[^}]*width: calc\(var\(--su-h\) \* 644 \/ 184\); height: var\(--su-h\); color: var\(--su-word\);/);
    // the header's: 1.5 px on a 20 px ring of 16 units, and 1.25rem beside 1.75rem
    expect(1.5 / (20 / 16)).toBe(1.2);
    expect(read("src/ly1/board.css")).toMatch(/\.rmb \.logo \{ width: calc\(1\.25rem \* 14\.2 \/ 16\);/);
  });
  it("T241: the ring takes the word mark's colour token on the splash and in the header", () => {
    expect(css).toMatch(/\.rm-startup \.rm-su-ring \{[^}]*color: var\(--su-word\);/);
    expect(read("src/ly1/board.css")).toMatch(/\.rmb \.logo \{[^}]*color: var\(--rm-wordmark\);/);
    expect(read("src/ly1/board.css")).toMatch(/\.rmb \.wordmark \{[^}]*color: var\(--rm-wordmark\);/);
  });
  it("one ink on one ground, following the mode; the word mark in the header's colour (T201: cream in dark)", () => {
    expect(css).toContain("--su-ground: #ffffff; --su-ink: #0a0a0b;");
    expect(css).toContain("--su-word: var(--su-ink);");
    expect(css).toContain("html.dark .rm-startup { --su-ground: #09090a; --su-ink: #f5f5f6; --su-word: #f5e9cf; }");
    expect(read("src/ly1/board.css")).toContain("--rm-wordmark: #f5e9cf;");
  });
  it("T208: the leave is a soft-edged wipe from left to right, WIPE_MS long; Reduce Motion a short fade, FADE_MS", () => {
    expect(WIPE_MS).toBe(600);
    expect(FADE_MS).toBeLessThanOrEqual(250);
    const leaving = css.match(/\.rm-startup\[data-leaving\] \{([^}]*)\}/)![1];
    expect(leaving).toContain("pointer-events: none;");
    expect(leaving).toContain(`animation: rm-su-wipe ${WIPE_MS}ms`);
    expect(leaving).toContain("forwards;");
    // the mask: clear on the left, a soft edge (0.3 of the screen), solid on the right; 2.3 screens wide, so at 100% the
    // screen sees only the solid part and at 0 only the clear part
    for (const pre of ["-webkit-", ""]) {
      expect(leaving).toContain(`${pre}mask-image: linear-gradient(to right, transparent 43.5%, #000 56.5%);`);
      expect(leaving).toContain(`${pre}mask-size: 230% 100%;`);
      expect(leaving).toContain(`${pre}mask-repeat: no-repeat;`);
    }
    expect(css).toMatch(/@keyframes rm-su-wipe \{ from \{ -webkit-mask-position: 100% 0; mask-position: 100% 0; \} to \{ -webkit-mask-position: 0 0; mask-position: 0 0; \} \}/);
    // the mask's arithmetic: 2.3 W wide, clear to 1 W, solid from 1.3 W (the soft edge 0.3 W)
    expect(2.3 * 0.435).toBeGreaterThanOrEqual(1);
    expect(2.3 * 0.565).toBeLessThanOrEqual(1.3 + 1e-9);
    // Reduce Motion: no wipe, the page fades
    expect(css).toMatch(new RegExp(`@media \\(prefers-reduced-motion: reduce\\) \\{\\s*\\.rm-startup \\{ transition: opacity ${FADE_MS}ms[^}]*\\}\\s*\\.rm-startup\\[data-leaving\\] \\{ animation: none; -webkit-mask-image: none; mask-image: none; opacity: 0; \\}`));
    expect(css).not.toMatch(/\.rm-startup \{[^}]*--su-ground[^}]*transition:/);
  });
});

describe("the hand-off (T185)", () => {
  // T208: the page leaves at a loop's end (the line gone off the right edge), never before one whole loop from first paint
  it("T208: when to leave: one whole loop from the loop's start at the least, then at the end of the loop in progress", () => {
    // T210: the roller-coaster loop's length; index.html's LOOP and this are one number
    expect(LOOP_MS).toBe(4200);
    expect(scripts.find(s => s.includes("rmSuAt"))).toContain(`LOOP = ${LOOP_MS};`);
    // ready early: waits out the first loop
    expect(leaveIn(1000, 1000)).toBe(LOOP_MS);
    expect(leaveIn(1000, 2500)).toBe(LOOP_MS - 1500);
    // ready late: the end of the loop in progress
    expect(leaveIn(1000, 1000 + LOOP_MS + 100)).toBe(LOOP_MS - 100);
    expect(leaveIn(0, 3 * LOOP_MS + 1)).toBe(LOOP_MS - 1);
    // ready on a loop's end: at once
    expect(leaveIn(0, LOOP_MS)).toBe(0);
    expect(leaveIn(0, 2 * LOOP_MS)).toBe(0);
    // no loop (Reduce Motion, no script): at once
    expect(leaveIn(null, 5000)).toBe(0);
    // a clock that reads before the start (it shouldn't): still the first loop's end
    expect(leaveIn(1000, 900)).toBe(LOOP_MS + 100);
  });
  /** A clock and a timer queue to drive leaveStartup. */
  const drive = () => {
    let clock = 0;
    const timers: { f: () => void; at: number; ms: number }[] = [];
    const later = (f: () => void, ms: number) => void timers.push({ f, at: clock, ms });
    const run = () => { const t = timers.shift()!; clock = t.at + t.ms; t.f(); return t.ms; };
    return { timers, later, run, now: () => clock, set: (t: number) => { clock = t; } };
  };
  it("T208 ready early: the page stays (no data-leaving) until the first loop's end, then wipes and is removed after WIPE_MS", () => {
    const p = page(), d = drive();
    p.setAttribute("data-loop-start", "200");
    d.set(1200);
    leaveStartup(p, { later: d.later, now: d.now, reduced: false });
    expect(p.attrs.has("data-leaving")).toBe(false);
    expect(d.run()).toBe(LOOP_MS - 1000);
    expect(d.now()).toBe(LOOP_MS + 200);
    expect(p.attrs.has("data-leaving")).toBe(true);
    expect(p.removed()).toBe(0);
    expect(d.run()).toBe(WIPE_MS);
    expect(p.removed()).toBe(1);
    expect(d.timers.length).toBe(0);
  });
  it("T208 ready late: the loop in progress finishes, then the wipe", () => {
    const p = page(), d = drive();
    p.setAttribute("data-loop-start", "0");
    d.set(LOOP_MS + 3000);
    leaveStartup(p, { later: d.later, now: d.now, reduced: false });
    expect(p.attrs.has("data-leaving")).toBe(false);
    expect(d.run()).toBe(LOOP_MS - 3000);
    expect(p.attrs.has("data-leaving")).toBe(true);
    expect(d.run()).toBe(WIPE_MS);
    expect(p.removed()).toBe(1);
  });
  it("T208 Reduce Motion: leaves at once with the fade, removed after FADE_MS (no loop start on the page either)", () => {
    for (const start of ["0", null]) {
      const p = page(), d = drive();
      if (start) p.setAttribute("data-loop-start", start);
      d.set(1000);
      leaveStartup(p, { later: d.later, now: d.now, reduced: true });
      expect(p.attrs.has("data-leaving")).toBe(true);
      expect(d.timers.map(t => t.ms)).toEqual([FADE_MS]);
      d.run();
      expect(p.removed()).toBe(1);
    }
  });
  it("T208 no loop start on the page (no loop drew): leaves at once, the wipe's length", () => {
    const p = page(), d = drive();
    leaveStartup(p, { later: d.later, now: d.now, reduced: false });
    expect(p.attrs.has("data-leaving")).toBe(true);
    expect(d.timers.map(t => t.ms)).toEqual([WIPE_MS]);
  });
  it("again while waiting or leaving is a no-op; none is fine", () => {
    const p = page(), d = drive();
    p.setAttribute("data-loop-start", "0");
    leaveStartup(p, { later: d.later, now: d.now, reduced: false });
    leaveStartup(p, { later: d.later, now: d.now, reduced: false });
    expect(d.timers.length).toBe(1);
    d.run();
    leaveStartup(p, { later: d.later, now: d.now, reduced: false });
    expect(d.timers.length).toBe(1);
    d.run();
    expect(p.removed()).toBe(1);
    expect(() => leaveStartup(null, { later: d.later, now: d.now, reduced: false })).not.toThrow();
  });
  it("an error before the first state: a quiet line under the connecting one, shown at once; cleared when it clears", () => {
    const p = page();
    noteStartup(p, "The board server isn’t answering: TypeError: Failed to fetch");
    expect(p.note.textContent).toBe("The board server isn’t answering: TypeError: Failed to fetch");
    expect(p.attrs.has("data-late")).toBe(true);
    expect(p.lineAttrs.has("aria-hidden")).toBe(false);
    noteStartup(p, null);
    expect(p.note.textContent).toBe("");
    expect(() => noteStartup(null, "x")).not.toThrow();
  });
  it("a crash before the first state: the page Guard's fallback clears the startup page, so its Reload shows", () => {
    const p = page();
    vi.stubGlobal("document", { getElementById: (id: string) => (id === "rm-startup" ? p : null) });
    vi.useFakeTimers();
    try {
      p.setAttribute("data-loop-start", String(performance.now()));
      clearStartup();
      // at once, mid-loop or not (T208 keeps a crash's leave as it was)
      expect(p.attrs.has("data-leaving")).toBe(true);
      vi.advanceTimersByTime(WIPE_MS);
      expect(p.removed()).toBe(1);
    } finally { vi.useRealTimers(); }
    // PageFallback (main.tsx's page Guard fallback) runs it once it's drawn
    expect(boundary).toContain("export function PageFallback({ error }: { error: unknown }) {\n  useEffect(clearStartup, []);");
    expect(main).toContain('<Guard where="page" fallback={e => <PageFallback error={e} />}>');
    vi.stubGlobal("document", { getElementById: () => null });
    expect(() => clearStartup()).not.toThrow();
  });
  it("the line and note have their own first-frame face (Inter 400), as the word mark has (600)", () => {
    expect(css).toMatch(/font-family: 'RM Startup'; font-style: normal; font-weight: 400; font-display: block;\s*src: url\('\.\.\/\.\.\/node_modules\/@fontsource\/inter\/files\/inter-latin-400-normal\.woff2'\)/);
    expect(css).toContain(".rm-startup .line, .rm-startup .note { margin: 0; font-family: 'RM Startup', 'Inter',");
  });
  it("main.tsx: no state draws nothing of its own (the startup page shows), the error goes to it", () => {
    expect(main).not.toContain("Loading the board…");
    // with no projects (T955) the welcome stands in for the board; its own checks are in test/t955-welcome-page.test.ts
    expect(main).toContain("const ready = !!state || !!hello;\n  useStartup(ready, !ready && error ? 'The board server isn’t answering: ' + error : null);\n  // the add screen is one element at one place, so it stays up when the welcome gives way to a board (T959)\n  if (!state) return hello ? <><Welcome hello={hello} lost={!!error} unopened={unopened} /><AddProject key=\"add\" /></> : null;");
    // the PC check's crash on the first state (?throw=page), above the column Guards
    expect(main).toContain("  maybeThrow('page');\n  // T174");
  });
});

// T204, T210 (D-T218read): the launch loop (index.html's script), run against stand-ins: the ring's box (16 units at 2.5
// px each, its left edge at 600 on a 1440 screen), a frame clock pinned with rmSuAt. The line rides a roller-coaster
// track: the run in along the ring's bottom, one loop (the ring), the run out.
describe("the launch loop (T204, T210)", () => {
  const loop = scripts.find(s => s.includes("rmSuAt"))!;
  const R = 6.5, L = 2 * Math.PI * R, LOOP = 4200;
  function run({ reduce = false, left = 600, width = 40, screen = 1440, start = 0 } = {}) {
    const frames: ((now: number) => void)[] = [];
    const attrs = new Map<string, string>();
    const page = { querySelector: () => svg, setAttribute: (n: string, v: string) => void attrs.set(n, v), hasAttribute: (n: string) => attrs.has(n) };
    const ring = { d: "", isConnected: true, style: {} as Record<string, string>, setAttribute: (_: string, v: string) => { ring.d = v; } };
    const svg = { getBoundingClientRect: () => ({ left, width }), querySelector: () => ring };
    const win: Record<string, unknown> = {};
    vm.runInNewContext(loop, {
      window: win, innerWidth: screen, performance: { now: () => start }, requestAnimationFrame: (f: (n: number) => void) => frames.push(f),
      matchMedia: (q: string) => ({ matches: reduce && q === "(prefers-reduced-motion: reduce)" }),
      document: { getElementById: (id: string) => (id === "rm-startup" ? page : null) },
    });
    const at = (ms: number) => { win.rmSuAt = ms; frames.at(-1)!(0); return ring.d; };
    return { ring, frames, at, attrs, win };
  }
  type Seg = { kind: "M" | "L" | "A"; x: number; y: number; r?: number; large?: number; sweep?: number };
  /** The path's commands, its points, and its length (an arc's from its ends' angles round the ring's centre, the way the
   *  track goes: at most a half turn each). */
  const parse = (d: string) => {
    const segs: Seg[] = [...d.matchAll(/([MLA]) ([^MLA]+)/g)].map(m => {
      const n = m[2].trim().split(/\s+/).map(Number);
      return m[1] === "A" ? { kind: "A", r: n[0], large: n[3], sweep: n[4], x: n[5], y: n[6] } : { kind: m[1] as "M" | "L", x: n[0], y: n[1] };
    });
    let len = 0;
    for (let i = 1; i < segs.length; i++) {
      const c = Math.hypot(segs[i].x - segs[i - 1].x, segs[i].y - segs[i - 1].y);
      const turn = (x: number, y: number) => Math.atan2(x - 8, y - 8);
      let da = (turn(segs[i].x, segs[i].y) - turn(segs[i - 1].x, segs[i - 1].y) + 4 * Math.PI) % (2 * Math.PI);
      if (da > 2 * Math.PI - 1e-3) da = 0;
      len += segs[i].kind === "L" ? c : segs[i].r! * da;
    }
    return { segs, xs: segs.map(s => s.x), ys: segs.map(s => s.y), len, straight: segs.every(s => s.kind !== "A") };
  };
  /** The line in the loop (the pause): from the loop's foot round to it again, in two half turns. */
  const full = "M 8.000 14.500 A 6.500 6.500 0 0 0 8.000 1.500 A 6.500 6.500 0 0 0 8.000 14.500";

  it("Reduce Motion: no loop, the ring left as index.html draws it", () => {
    const { ring, frames } = run({ reduce: true });
    expect(frames.length).toBe(0);
    expect(ring.d).toBe("");
    // T210: nor the tunnels' gradient or the ride's dash offset: the still ring's own
    expect(ring.style).toEqual({});
  });
  it("starts in the first frame (before any paint), a straight line of the ring's length on the run in, inside the left tunnel", () => {
    const { ring, frames } = run();
    expect(frames.length).toBe(1);
    const p = parse(ring.d);
    expect(p.straight).toBe(true);
    // the track's run in: along the ring's bottom (the loop's foot)
    expect(p.ys).toEqual([14.5, 14.5]);
    expect(p.len).toBeCloseTo(L, 2);
    // just inside the left tunnel's mouth (40 units left of the ring's centre, about the word mark's left edge), its cap
    // (0.6) clear of it; not off the screen's edge
    expect(p.xs[1]).toBeCloseTo(8 - 40 - 1, 3);
    expect(p.xs[0]).toBeGreaterThan(-240);
  });
  it("D-T218read: rides up the loop like a roller coaster: up the right side, over the top, down the left, slowing", () => {
    const { at } = run();
    // the head's place: on the run in, then round the loop counter-clockwise on screen (sweep 0) from its foot
    const heads = [200, 500, 700, 850, 1000, 1200].map(t => { const p = parse(at(t)); return { t, head: p.segs.at(-1)!, p }; });
    expect(heads[0].p.straight).toBe(true);
    const arcs = heads.filter(h => h.head.kind === "A");
    expect(arcs.length).toBeGreaterThanOrEqual(3);
    for (const h of arcs) { expect(h.head.sweep).toBe(0); expect(Math.hypot(h.head.x - 8, h.head.y - 8)).toBeCloseTo(R, 2); }
    // the head's angle round the loop from its foot grows: up the right side (x > 8) first, then over the top
    const angle = (x: number, y: number) => { const a = Math.atan2(x - 8, y - 8); return a < 0 ? a + 2 * Math.PI : a; };
    const angles = arcs.map(h => angle(h.head.x, h.head.y));
    for (let i = 1; i < angles.length; i++) expect(angles[i]).toBeGreaterThan(angles[i - 1]);
    expect(arcs[0].head.x).toBeGreaterThan(8);
    expect(angles.some(a => a > Math.PI)).toBe(true);
    // slowing: the head covers less of the track in each later 100 ms
    const track = (t: number) => { const p = parse(at(t)); const h = p.segs.at(-1)!; return h.kind === "A" ? angle(h.x, h.y) * R : h.x - 8; };
    const steps = [0, 300, 600, 900, 1200, 1400].map((t, i, a) => (i ? track(t) - track(a[i - 1]) : 0)).slice(1);
    for (let i = 1; i < steps.length; i++) expect(steps[i]).toBeLessThan(steps[i - 1] + 1e-9);
  });
  it("fills the loop exactly and pauses there as the still ring (its dashes where the logo has them) for a second", () => {
    const { at, ring } = run();
    for (const t of [1500, 1800, 2100, 2499]) expect(at(t)).toBe(full);
    // the dashes from the tail (at the loop's foot): the middle of a dash there, so gaps at the top and a third round
    // each way, as the still ring has them (its path from the top, a gap's middle there: offset 28.333)
    expect(ring.style.strokeDashoffset).toBe("11.667");
    expect(28.333 - 11.667).toBeCloseTo(100 / 6, 2);
    expect(html).toContain('pathLength="100"');
  });
  it("rides the loop on round and down, speeding, out along the run out into the right tunnel; a beat unseen; then again", () => {
    const { at } = run();
    const tails = [2700, 3000, 3200].map(t => parse(at(t)));
    // the tail leaves the loop's foot and goes round (the line's first command on the loop), the head on the run out
    for (const p of tails) { expect(p.segs.at(-1)!.kind).toBe("L"); expect(p.ys.at(-1)).toBe(14.5); }
    const heads = [2600, 2900, 3200, 3500].map(t => parse(at(t)).xs.at(-1)!);
    const steps = heads.slice(1).map((x, i) => x - heads[i]);
    for (let i = 1; i < steps.length; i++) expect(steps[i]).toBeGreaterThan(steps[i - 1]);
    const gone = parse(at(4000));
    expect(gone.straight).toBe(true);
    // just inside the right tunnel's mouth (40 units right of the ring's centre), well short of the screen's edge
    expect(gone.xs[0]).toBeCloseTo(8 + 40 + 1, 3);
    expect(at(LOOP - 1)).toBe(at(4000));
    expect(at(LOOP)).toBe(at(0));
    expect(at(LOOP + 300)).toBe(at(300));
  });
  it("keeps its length all the way round (its dashes and gaps the ring's), on the track: never below the ring's bottom, so never into the word", () => {
    const { at } = run();
    for (let t = 0; t < LOOP; t += 25) {
      const p = parse(at(t));
      expect(p.len).toBeCloseTo(L, 1);
      for (const s of p.segs) {
        if (s.kind === "A") { expect(s.r).toBe(R); expect(s.large).toBe(0); expect(s.sweep).toBe(0); expect(Math.hypot(s.x - 8, s.y - 8)).toBeCloseTo(R, 2); }
        expect(s.y).toBeLessThanOrEqual(14.5 + 1e-9);
        expect(s.y).toBeGreaterThanOrEqual(1.5 - 1e-9);
        // off the loop, on a run: along the ring's bottom
        if (Math.abs(s.x - 8) > R + 1e-3) expect(s.y).toBe(14.5);
      }
    }
  });
  it("T210: travels only between the tunnels near the word mark: the same path on a phone and a wide screen", () => {
    const wide = run(), phone = run({ left: 184, width: 34, screen: 402 });
    for (let t = 0; t < LOOP; t += 50) {
      const d = wide.at(t);
      expect(phone.at(t)).toBe(d);
      const p = parse(d);
      expect(Math.min(...p.xs)).toBeGreaterThanOrEqual(8 - 40 - L - 1 - 1e-3);
      expect(Math.max(...p.xs)).toBeLessThanOrEqual(8 + 40 + L + 1 + 1e-3);
    }
  });
  it("T210: the tunnels are soft masks: the line stroked with a gradient clear at each mouth, eased to opaque over the ring", () => {
    const { ring, at } = run();
    expect(ring.style.stroke).toBe("url(#rm-su-tunnel)");
    const g = html.match(/<linearGradient id="rm-su-tunnel" gradientUnits="userSpaceOnUse" x1="(-?[\d.]+)" y1="8" x2="(-?[\d.]+)" y2="8">(.*?)<\/linearGradient>/)!;
    expect(g).not.toBeNull();
    const [x1, x2] = [Number(g[1]), Number(g[2])];
    // the mouths: 40 units either side of the ring's centre (the word mark is 78.4 of the ring's units wide)
    expect([x1, x2]).toEqual([8 - 40, 8 + 40]);
    const stops = [...g[3].matchAll(/<stop offset="([\d.]+)" stop-color="currentColor" stop-opacity="([\d.]+)" \/>/g)].map(m => ({ x: x1 + (x2 - x1) * Number(m[1]), a: Number(m[2]) }));
    expect(stops.length).toBeGreaterThanOrEqual(6);
    // clear at each mouth, rising through steps (no hard edge) to opaque, symmetric
    expect(stops[0]).toEqual({ x: x1, a: 0 });
    expect(stops.at(-1)).toEqual({ x: x2, a: 0 });
    const half = stops.slice(0, stops.findIndex(s => s.a === 1) + 1);
    expect(half.length).toBeGreaterThanOrEqual(4);
    for (let i = 1; i < half.length; i++) { expect(half[i].a).toBeGreaterThan(half[i - 1].a); expect(half[i].a - half[i - 1].a).toBeLessThanOrEqual(0.4); }
    const fade = half.at(-1)!.x - x1;
    expect(fade).toBeGreaterThanOrEqual(12);
    stops.forEach((s, i) => expect(s.a).toBeCloseTo(stops[stops.length - 1 - i].a, 6));
    // the loop (and the pause) lies in the opaque middle: it looks as the still mark does
    expect(1.5 - 0.6).toBeGreaterThanOrEqual(x1 + fade);
    expect(14.5 + 0.6).toBeLessThanOrEqual(x2 - fade);
    // the loop's start and end: the whole line, its caps too, in the clear beyond a mouth (it's unseen there)
    expect(Math.max(...parse(at(0)).xs) + 0.6).toBeLessThanOrEqual(x1);
    expect(Math.min(...parse(at(LOOP - 1)).xs) - 0.6).toBeGreaterThanOrEqual(x2);
  });
  it("stops once the page is gone (the hand-off removes it)", () => {
    const { ring, frames, at } = run();
    at(100);
    const n = frames.length;
    ring.isConnected = false;
    frames.at(-1)!(0);
    expect(frames.length).toBe(n);
  });
  it("T208: puts its start on the page (data-loop-start, the clock handoff.ts reads), none under Reduce Motion", () => {
    expect(run({ start: 1234.5 }).attrs.get("data-loop-start")).toBe("1234.5");
    expect(run({ reduce: true }).attrs.has("data-loop-start")).toBe(false);
  });
  it("T208: once the page is leaving, draws the loop's end (the line in the right tunnel) and stops", () => {
    const { ring, frames, attrs, win, at } = run();
    at(LOOP - 1);
    const end = ring.d;
    // a late timer: the loop has just begun again, the line about to come out of the left tunnel
    at(30);
    attrs.set("data-leaving", "");
    const n = frames.length;
    win.rmSuAt = 30;
    frames.at(-1)!(0);
    expect(ring.d).toBe(end);
    expect(frames.length).toBe(n);
    expect(parse(end).xs[0]).toBeCloseTo(8 + 40 + 1, 3);
  });
});
