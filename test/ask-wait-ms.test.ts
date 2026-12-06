// T444: the doorbell keeps its own copy of the asker's ASK_WAIT_MS (a hooks module can't load core .mjs at run time),
// so this ties the two: an ask the asker still waits on is one the doorbell still rings, and no longer.
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ASK_WAIT_MS } from "../core/asker.mjs";

describe("ASK_WAIT_MS", () => {
  it("is the same in doorbell/hooks/bell.ts as in core/asker.mjs", () => {
    const src = fs.readFileSync(path.join(__dirname, "..", "doorbell", "hooks", "bell.ts"), "utf8");
    const m = src.match(/export const ASK_WAIT_MS = ([^\n]+)/);
    expect(m, "bell.ts declares ASK_WAIT_MS").toBeTruthy();
    expect(Function(`return (${m![1]})`)()).toBe(ASK_WAIT_MS);
  });
});
