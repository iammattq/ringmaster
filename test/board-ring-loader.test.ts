// T260: the loader is the board's launch loop (index.html's script, T204/T210), lifted: the same numbers and the same
// path at every moment, just the ring, in the startup's ink.
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import { FILL_MS, LOOP_MS, loopPath, STILL, TUNNEL } from "../board/src/ly1/RingLoader";

const html = fs.readFileSync(new URL("../board/index.html", import.meta.url), "utf8");
const css = fs.readFileSync(new URL("../board/src/ly1/board.css", import.meta.url), "utf8");
const script = html.match(/<script>\s*\(\(\) => \{\s*const page = document\.getElementById\('rm-startup'\)[\s\S]*?<\/script>/)![0];

/** index.html's own `line` and timing, run as they are (its DOM parts left out). */
function indexPath(t: number) {
  const body = script.slice(script.indexOf("const R = 6.5"), script.indexOf("const frame ="))
    .replace(/ring\.style\.[^\n]*\n/g, "");
  const tl = script.match(/ring\.setAttribute\('d', (line\([^\n]*\))\);/)![1];
  return new Function("t", `${body}; return ${tl};`)(t) as string;
}

describe("the loader is the launch loop (T260)", () => {
  it("the same path as index.html's at every moment of a loop", () => {
    for (let t = 0; t < LOOP_MS; t += 70) expect(loopPath(t)).toBe(indexPath(t));
    expect(script).toContain(`LOOP = ${LOOP_MS}`);
    expect(script).toContain(`span(t, 0, ${FILL_MS})`);
  });
  it("the still ring and the tunnels are index.html's", () => {
    expect(html).toContain(`d="${STILL}"`);
    for (const [o, a] of TUNNEL) expect(html).toMatch(new RegExp(`offset="${o}" stop-color="currentColor" stop-opacity="${a}"`));
    expect(script).toContain("strokeDashoffset = '11.667'");
    expect(css).toMatch(/\.rm-ring-loader \.loop \{ stroke-dasharray: 23\.333 10; stroke-dashoffset: 11\.667; \}/);
  });
  it("the startup's ink: the cream in dark, the ink in light; no word mark", () => {
    expect(css).toMatch(/color: #0a0a0b;/);
    expect(css).toMatch(/html\.dark \.rmb \.rm-ring-loader \{ color: #f5e9cf; \}/);
    const src = fs.readFileSync(new URL("../board/src/ly1/RingLoader.tsx", import.meta.url), "utf8");
    expect(src).not.toMatch(/Wordmark/);
  });
});
