// The board's levain theme (board/src/theme.ts): Cobalt Warm (T201; TH1's Cobalt Mono before it) unless machine config
// `boardTheme` or `?theme=` names another, by name or index; anything unknown is Cobalt Warm.
import { describe, expect, it } from "vitest";
import { DEFAULT_THEME, themeIndex, themeName } from "../board/src/theme";

const LIST = ["Sage", "Harbor", "Slate", "Cobalt Mono", "Cobalt Warm"];
describe("board theme", () => {
  it("finds a theme by its name, in any case, and by its index", () => {
    expect(themeIndex("Harbor", LIST)).toBe(1);
    expect(themeIndex("  cobalt mono ", LIST)).toBe(3);
    expect(themeIndex(2, LIST)).toBe(2);
    expect(themeIndex("1", LIST)).toBe(1);
  });
  it("falls back to Cobalt Warm for none, an unknown name, or an index out of range", () => {
    expect(DEFAULT_THEME).toBe("Cobalt Warm");
    for (const asked of [null, undefined, "", "Neon", 9, "-1", 1.5]) expect(themeIndex(asked as never, LIST)).toBe(4);
  });
  it("falls back to levain's first theme where Cobalt Warm isn't listed", () => {
    expect(themeIndex(null, ["Sage", "Harbor"])).toBe(0);
  });
  it("levain ships Cobalt Warm, and the default finds it", () => {
    expect(themeName(themeIndex(null))).toBe("Cobalt Warm");
  });
  it("Cobalt Mono stays selectable by name (boardTheme or ?theme=)", () => {
    expect(themeName(themeIndex("Cobalt Mono"))).toBe("Cobalt Mono");
  });
});
