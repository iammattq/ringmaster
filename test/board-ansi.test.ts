// T289: Watch shows a hidden member's tmux screen (capture-pane -e): ANSI colours and styles become styled runs.
import { describe, expect, it } from "vitest";
import { applySgr, color256, cssOf, parseAnsi } from "../board/src/ansi";

const SCREEN = { fg: "#e5e5e5", bg: "#141414" };

describe("parseAnsi (Watch's screen)", () => {
  it("splits lines into styled runs, a style carrying across lines until a reset", () => {
    const lines = parseAnsi("\x1b[31mred\x1b[0m plain\n\x1b[1;32mbold green\nstill\x1b[m done");
    expect(lines[0]).toEqual([{ text: "red", style: { fg: "#cd3131" } }, { text: " plain", style: {} }]);
    expect(lines[1]).toEqual([{ text: "bold green", style: { bold: true, fg: "#0dbc79" } }]);
    expect(lines[2]).toEqual([{ text: "still", style: { bold: true, fg: "#0dbc79" } }, { text: " done", style: {} }]);
  });

  it("reads 256 colours and truecolor, fg and bg, with ; or :", () => {
    expect(parseAnsi("\x1b[38;5;196mx")[0]![0]!.style).toEqual({ fg: "#ff0000" });
    expect(parseAnsi("\x1b[48;2;10;20;30mx")[0]![0]!.style).toEqual({ bg: "#0a141e" });
    expect(parseAnsi("\x1b[38:2:255:128:0mx")[0]![0]!.style).toEqual({ fg: "#ff8000" });
    expect(parseAnsi("\x1b[97;104mx")[0]![0]!.style).toEqual({ fg: "#ffffff", bg: "#3b8eea" });
  });

  it("drops every other escape (cursor moves, titles, charset), and carriage returns", () => {
    expect(parseAnsi("a\x1b[2Kb\x1b]0;title\x07c\x1b(Bd\r")).toEqual([[{ text: "abcd", style: {} }]]);
  });

  it("keeps an empty line empty", () => {
    expect(parseAnsi("a\n\nb").map(l => l.length)).toEqual([1, 0, 1]);
  });
});

describe("styles", () => {
  it("xterm's 256: the 16, the cube, the greys; nothing out of range", () => {
    expect(color256(1)).toBe("#cd3131");
    expect(color256(16)).toBe("#000000");
    expect(color256(231)).toBe("#ffffff");
    expect(color256(232)).toBe("#080808");
    expect(color256(256)).toBeUndefined();
  });

  it("resets each attribute on its own", () => {
    const s = applySgr({}, [1, 2, 3, 4, 7, 31, 41]);
    expect(applySgr(s, [22, 23, 24, 27, 39, 49])).toEqual({});
  });

  it("inverse swaps colours, an unset one taking the screen's", () => {
    expect(cssOf({ inverse: true }, SCREEN)).toEqual({ color: "#141414", backgroundColor: "#e5e5e5" });
    expect(cssOf({ fg: "#cd3131", inverse: true, bold: true }, SCREEN)).toEqual({ color: "#141414", backgroundColor: "#cd3131", fontWeight: "700" });
    expect(cssOf({}, SCREEN)).toEqual({});
  });
});
