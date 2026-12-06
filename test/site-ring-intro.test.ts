// T370 (D-T368logo): the hero ring's intro, its last frame the board's still logo. T380 round 2 (L-T380s) paced it: a
// blank 300 ms, then the ring drawn by 2.7 s. Review 3 (L-T380b): one move, the board's launch loop riding in
// (test/t380-opening.test.ts has the rest of the opening).
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import { FILL_MS, loopPath, STILL as BOARD_STILL, TUNNEL as BOARD_TUNNEL } from "../board/src/ly1/RingLoader";
import { BEATS, INTRO_MS, introFrame, OFFSET, RIDE_OFFSET, STILL, TUNNEL } from "../site/app/ring-intro";

const css = fs.readFileSync(new URL("../site/app/globals.css", import.meta.url), "utf8");
const boardCss = fs.readFileSync(new URL("../board/src/ly1/board.css", import.meta.url), "utf8");

describe("site ring intro", () => {
  it("is drawn by 2.7 s after a blank 300 ms, and ends on the board's still ring", () => {
    expect(BEATS).toEqual({ ride: 300, ring: 2700 });
    expect(INTRO_MS).toBe(2700);
    expect(STILL).toBe(BOARD_STILL);
    expect(introFrame(0)).toBeNull();
    expect(introFrame(BEATS.ride - 1)).toBeNull();
    expect(introFrame(INTRO_MS)).toEqual({ d: STILL, offset: OFFSET });
  });

  it("is the board's launch loop riding in (review 3, L-T380b): the loader's own path at every moment, its fill stretched to 2.4 s", () => {
    const span = BEATS.ring - BEATS.ride;
    for (let t = BEATS.ride; t < INTRO_MS; t += 37) expect(introFrame(t)!.d, String(t)).toBe(loopPath(((t - BEATS.ride) * FILL_MS) / span));
    // the line filling the loop is the still ring: the loader's last fill frame is where the intro hands over
    expect(loopPath(FILL_MS - 0.001)).toMatch(/^M 8\.000 14\.500/);
    expect(TUNNEL).toEqual(BOARD_TUNNEL);
    expect(boardCss).toContain(`.rm-ring-loader .loop { stroke-dasharray: 23.333 10; stroke-dashoffset: ${RIDE_OFFSET}; }`);
  });

  it("is black in light and the page's text colour in dark: levain's text token, no colour of its own", () => {
    expect(css).toMatch(/--mark: var\(--color-text-emphasis\);/);
  });

  it("plays once, only when the page marks it (.intro: motion allowed, a first visit)", () => {
    const tsx = fs.readFileSync(new URL("../site/app/RingIntro.tsx", import.meta.url), "utf8");
    expect(tsx).toMatch(/classList\.contains\('intro'\) \? 'playing' : 'done'/);
    expect(css).not.toMatch(/animation:[^;]*infinite/);
  });
});
