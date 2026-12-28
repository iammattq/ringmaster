// T803: which answers let something through (letsThrough), and the record of presses. The board's half of taking them is
// t1085-one-press.test.ts.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PRESSES, addPress, letsThrough, questionHash } from "../core/board/press-touch.mjs";

const HEAD = "0123456789abcdef0123456789abcdef01234567";
const QUEUE = {
  decide: [
    { id: "D-T1m", title: "Merge T1?", q: "It passed.", rec: "Merge", options: ["Merge", "Hold"], branch: "feature/t1-x", head: HEAD },
    { id: "D-T2q", title: "Which colour?", q: "Two would do.", rec: "Blue", options: ["Blue", "Red"] },
    { id: "D-T9worker", title: "Who builds it?", q: "Either could.", options: ["Codex builds it [worker: codex]", "Wait"] },
    { id: "D-T3s", title: "A safety point", q: "Is it real?", options: ["Require a fix", "Dismiss the finding"] },
    { id: "D-T4rounds3", title: "Three rounds", q: "What next?", options: ["Merge with the gaps", "One more round", "Stop"] },
    { id: "D-T5r", title: "The review", q: "Gaps.", options: ["Send it back: the rim", "Merge as is, gaps listed", "Stop"] },
    { id: "D-floor", title: "Go past the floor?", q: "12% is left.", options: ["Yes, this once", "Not now"] },
    { id: "D-T8rev", title: "Who reviews T8?", q: "Codex is the usual one.", options: ["Codex reviews it", "Neither"] },
    { id: "D-rule", title: "Change the rule?", q: "New words.", options: ["Merge", "Hold"], rule: "R4" },
  ],
  look: [
    { id: "L-T6", title: "T6", branch: "feature/t6-x", verifiedAt: HEAD },
    { id: "L-T7", title: "T7", what: "Only to see" },
  ],
  run: [
    { id: "perm-eng1-5", title: "eng1 asks: rm x", options: ["Allow", "Deny"], auto: "permission" },
    { id: "R-1", title: "Plug it in" },
  ],
};

describe("which answers let something through", () => {
  const lets = (id: string, words: string) => letsThrough(os.tmpdir(), QUEUE, { id, words });
  it.each([["D-T1m", "Merge"], ["D-T1m", "Merge: nice"], ["D-T9worker", "Codex builds it [worker: codex]"], ["D-T3s", "Dismiss the finding"], ["D-T4rounds3", "One more round"], ["D-T4rounds3", "Merge with the gaps"],
    ["D-T5r", "Send it back: the rim"], ["D-T5r", "Merge as is, gaps listed"], ["D-floor", "Yes, this once"], ["D-floor", "Not  now"], ["D-floor", "Neither"], ["D-rule", "Merge"], ["D-T8rev", "Codex reviews it"], ["L-T6", "Good"], ["perm-eng1-5", "Allow"],
    ["D-T5r", "Merge  as\nis"], ["D-T4rounds3", "One  more round"], ["D-T5r", "Send\tit back"], ["perm-eng1-5", " Allow"]])("%s: %s does", (id, words) => {
    expect(lets(id, words)).toBe(true);
  });
  it.each([["D-T1m", "Hold"], ["D-T1m", "Is it tested?"], ["D-T2q", "Blue"], ["D-T9worker", "Wait"], ["D-T3s", "Require a fix"], ["D-T4rounds3", "Stop"], ["D-floor", "Not now"], ["D-rule", "Hold"],
    ["L-T6", "Needs work: the rim"], ["L-T7", "Good"], ["perm-eng1-5", "Deny"], ["R-1", "Done"], ["D-T8rev", "Neither"], ["D-T8rev", "Hold"], ["D-T8rev", "Which is quicker?"], ["D-gone", "Merge"], ["D-T1m", ""]])("%s: %s doesn't", (id, words) => {
    expect(lets(id, words)).toBe(false);
  });
  it("a run item's commands and member are part of its question", () => {
    expect(questionHash({ id: "P-1", commands: ["rm a"] })).not.toBe(questionHash({ id: "P-1", commands: ["rm b"] }));
    expect(questionHash({ id: "P-1", member: "eng1" })).not.toBe(questionHash({ id: "P-1", member: "eng2" }));
  });
});

describe("the record of presses", () => {
  let dir: string;
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), "t803-")); });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));
  it("is written only as a plain file of its own, after the rows it has", () => {
    const data = path.join(dir, "data"), at = path.join(data, PRESSES), other = path.join(dir, "elsewhere"), old = '{"press":"0","signed":{"payload":"{}"}}\n';
    fs.mkdirSync(data); fs.writeFileSync(at, old);
    addPress(data, { press: "1" });
    const both = old + '{"press":"1"}\n';
    expect(fs.readFileSync(at, "utf8")).toBe(both);
    fs.renameSync(at, other); fs.symlinkSync(other, at);
    expect(() => addPress(data, { press: "2" })).toThrow(/ELOOP/);
    fs.rmSync(at); fs.linkSync(other, at);
    expect(() => addPress(data, { press: "2" })).toThrow("has another name too");
    expect(fs.readFileSync(other, "utf8")).toBe(both);
    fs.rmSync(at); execFileSync("mkfifo", [at]);
    expect(() => addPress(data, { press: "2" })).toThrow(/ENXIO/);
  });
});
