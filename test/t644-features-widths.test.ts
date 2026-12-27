// @vitest-environment jsdom
// T644, Idea view on the desktop: Chat takes the bulk, and the list opens wider (300, from 220, still resizable down to
// 220; a width kept under the new default stays). T866: two panels; "This idea" opens beside the chat, inside its half,
// and the panes share one height (T648), each scrolling in itself.
import { beforeEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { IDEAS_MIN, IDEAS_W, IDEAS_W_KEY, clampIdeas, ideasKey, storedIdeasW } from "../board/src/ly1/shape/ideaColumns";

const shape = fs.readFileSync(path.join(import.meta.dirname, "../board/src/ly1/shape/Shape.tsx"), "utf8");
// the panes' own main: Knowledge's page (T871) is a main on the same ref, before it
const desk = shape.slice(shape.indexOf('<main ref={grid} className="rm-shell'), shape.indexOf("</main>", shape.indexOf('<main ref={grid} className="rm-shell')));

beforeEach(() => localStorage.clear());

describe("Idea view's grid", () => {
  it("two panels: the list, then the chat's row, which is the chat and This idea after it", () => {
    expect(desk).not.toContain('data-pane="track"');
    const row = desk.slice(desk.indexOf('className="rm-chat-row"'));
    expect(desk.indexOf('data-pane="ideas"')).toBeLessThan(desk.indexOf('className="rm-chat-row"'));
    expect(row.indexOf('data-pane="chat"')).toBeGreaterThan(0);
    expect(row.indexOf("<ThisIdea />")).toBeGreaterThan(row.indexOf('data-pane="chat"'));
  });
  it("the panes share one height; the list's cards scroll under its search box, on the desktop only (the phone's page scrolls)", () => {
    const css = fs.readFileSync(path.join(import.meta.dirname, "../board/src/ly1/shape/shell.css"), "utf8");
    expect(css).toMatch(/^\.rmb \.rm-shell \.rm-pane > \.column \{[^}]*height: var\(--rm-pane-h\)/m);
    expect(css).toMatch(/^\.rmb \.rm-chat-row \{[^}]*height: var\(--rm-pane-h\)/m);
    expect(css).toMatch(/^\.rmb \.rm-shell \.rm-ideas-groups \{[^}]*flex: 1 1 0; min-height: 0; overflow-y: auto/m);
    for (const m of css.matchAll(/^([^{\n]*rm-ideas-groups[^{]*)\{[^}]*overflow-y/gm)) expect(m[1]).toMatch(/\.rm-shell /);
  });
});

describe("the list's width", () => {
  it("opens at 300; 220 stays the least", () => {
    expect(IDEAS_W).toBe(300);
    expect(IDEAS_MIN).toBe(220);
    expect(storedIdeasW()).toBe(300);
    expect(clampIdeas(100, 1440)).toBe(220);
    expect(ideasKey("Home", 360, 1440)).toBe(220);
  });
  it("a kept width under the new default is kept", () => {
    for (const v of [220, 260]) { localStorage.setItem(IDEAS_W_KEY, String(v)); expect(storedIdeasW()).toBe(v); }
  });
});
