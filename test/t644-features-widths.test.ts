// @vitest-environment jsdom
// T644, Features view on the desktop: Chat takes the bulk, Where it is is the small fixed one on the right (320 px,
// giving way first, to 180, so Chat keeps 360 down to a 1024 window), and the Features list opens wider (300, from 220,
// still resizable down to 220; a width kept under the new default stays).
import { beforeEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { IDEAS_MIN, IDEAS_W, IDEAS_W_KEY, clampIdeas, ideasKey, storedIdeasW } from "../board/src/ly1/shape/ideaColumns";

const shape = fs.readFileSync(path.join(import.meta.dirname, "../board/src/ly1/shape/Shape.tsx"), "utf8");
const desk = shape.slice(shape.indexOf("<main ref={grid}"), shape.indexOf("</main>", shape.indexOf("<main ref={grid}")));

beforeEach(() => localStorage.clear());

describe("the Features view's grid", () => {
  it("Chat is the 1fr, Where it is the small clamp after it", () => {
    const inner = desk.slice(desk.indexOf('self-stretch'), desk.indexOf('data-pane="chat"'));
    expect(inner).toContain("gridTemplateColumns: 'minmax(0, 1fr) clamp(180px, calc(100% - 360px - var(--spacing-sm)), 320px)'");
    // Chat first, Where it is after it: the 1fr goes to Chat
    expect(desk.indexOf('data-pane="chat"')).toBeLessThan(desk.indexOf('data-pane="track"'));
    expect(desk).not.toContain("calc(100% - 440px)");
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
