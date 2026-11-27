import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { conversationCost } from "../core/board/pm.mjs";

// The PM's cost is read incrementally (D303): the 3-second pulse reads each transcript only from where it stopped, keeps
// a half-written last line for the next read, and starts again when the file is rewritten shorter.
describe("conversationCost", () => {
  let dir: string, file: string;
  const reply = (id: string, out = 0) => JSON.stringify({ type: "assistant", message: { id, model: "claude-opus-5-5", usage: { input_tokens: 1_000_000, output_tokens: out } } }) + "\n";
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), "pm-cost-")); file = dir + "/s.jsonl"; });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it("reads only what was added since the last read", () => {
    fs.writeFileSync(file, reply("a"));
    expect(conversationCost([file])).toBe(4);
    // the bytes already read are changed in place (same length): a reread would see no reply there
    const first = fs.readFileSync(file, "utf8");
    fs.writeFileSync(file, " ".repeat(first.length - 1) + "\n" + reply("b"));
    expect(conversationCost([file])).toBe(8);
  });
  it("waits for a line still being written", () => {
    const line = reply("a");
    fs.writeFileSync(file, line.slice(0, 20));
    expect(conversationCost([file])).toBe(0);
    fs.appendFileSync(file, line.slice(20));
    expect(conversationCost([file])).toBe(4);
  });
  it("starts again when the file is rewritten shorter; null when the main transcript is missing", () => {
    fs.writeFileSync(file, reply("a") + reply("b"));
    expect(conversationCost([file])).toBe(8);
    fs.writeFileSync(file, reply("c"));
    expect(conversationCost([file])).toBe(4);
    expect(conversationCost([dir + "/missing.jsonl"])).toBeNull();
    expect(conversationCost([file, dir + "/missing-subagent.jsonl"])).toBe(4);
  });
});
