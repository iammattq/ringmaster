// T232: no gap at the top of the board on the phone. The safe area's top is applied once: the board's --rm-top is the
// inset alone (T83's extra 2.5rem in the Home Screen app was the empty band under the clock), and nothing else on the
// page adds it. The startup page, in the Home Screen app, is the screen's own size from the screen's top (index.html
// gives it, startup.css uses it), so it doesn't move when iOS's layout viewport grows at launch. The look in a browser
// is checked on the PC (board/e2e/t232-capture.mjs).
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import vm from "node:vm";

const read = (p: string) => fs.readFileSync(new URL("../board/" + p, import.meta.url), "utf8");
const board = read("src/ly1/board.css");
const styles = read("src/styles.css");
const startup = read("src/startup/startup.css");
const html = read("index.html");
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
const app = scripts.find(s => s.includes("data-rm-app"))!;

describe("the board's top (T232)", () => {
  it("--rm-top is the safe area alone, set once, in a tab and the Home Screen app alike", () => {
    expect(board.match(/--rm-top:/g)).toHaveLength(1);
    expect(board).toMatch(/\.rmb \{ --rm-top: env\(safe-area-inset-top, 0px\); \}/);
    expect(board).not.toMatch(/display-mode: standalone/);
  });
  it("nothing on the page around the header adds the inset again", () => {
    // the root, the body and #root take no padding or margin from the inset (the header's padding is --rm-top)
    for (const css of [board, styles, startup]) {
      expect(css).not.toMatch(/(^|[\s,}])(html|body|:root|#root|\.rmb)\s*\{[^}]*(padding|margin)[^}]*safe-area-inset-top/);
    }
  });
});

describe("the startup page in the Home Screen app (T232)", () => {
  const run = ({ standalone = false, mediaStandalone = false, landscape = false } = {}) => {
    const props = new Map<string, string>(), attrs = new Set<string>(), listeners: string[] = [];
    vm.runInNewContext(app, {
      navigator: { standalone },
      matchMedia: (q: string) => ({ matches: q.includes("standalone") ? mediaStandalone : q.includes("landscape") ? landscape : false }),
      screen: { width: 402, height: 874 },
      addEventListener: (t: string) => listeners.push(t),
      document: { documentElement: { style: { setProperty: (k: string, v: string) => props.set(k, v) }, setAttribute: (n: string) => attrs.add(n) } },
    });
    return { screen: props.get("--su-screen"), app: attrs.has("data-rm-app"), listeners };
  };
  it("is marked and given the screen's height (the long side in portrait, the short in landscape), iOS's Home Screen app only", () => {
    expect(run({ standalone: true })).toEqual({ screen: "874px", app: true, listeners: ["resize"] });
    // a desktop or Android install matches display-mode standalone, but its screen is the monitor: nothing there
    expect(run({ mediaStandalone: true })).toEqual({ screen: undefined, app: false, listeners: [] });
    expect(run({ standalone: true, landscape: true }).screen).toBe("402px");
    expect(run()).toEqual({ screen: undefined, app: false, listeners: [] });
  });
  it("runs in the head, before the page paints", () => {
    expect(html.indexOf(app)).toBeLessThan(html.indexOf("</head>"));
  });
  it("spans the screen from its top: the screen's height, no inset added at the top or the bottom", () => {
    const rule = startup.match(/html\[data-rm-app\] \.rm-startup \{([^}]*)\}/)![1];
    expect(rule).toMatch(/top: 0;/);
    expect(rule).toMatch(/bottom: auto;/);
    expect(rule).toMatch(/height: var\(--su-screen, 100lvh\);/);
    expect(rule).toMatch(/min-height: 0;/);
    expect(rule).toMatch(/padding-top: 0; padding-bottom: 0;/);
    // after the tab's rule, so it wins
    expect(startup.indexOf("html[data-rm-app] .rm-startup")).toBeGreaterThan(startup.indexOf(".rm-startup {"));
  });
});
