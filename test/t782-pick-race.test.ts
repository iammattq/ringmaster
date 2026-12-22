// T782 round 5: `next pick` read next.json (or taken.json), then wrote the whole list back, so a board write to the same
// card in between (a hold, an unqueue, a take) was lost. It now changes the file through queue-lib's updateJson: the
// write happens only if the file is unchanged since its read, the change runs again on a fresh read when it isn't, and
// after a few tries it refuses with the file left as the board wrote it.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { updateJson } from "../core/queue-lib.mjs";

type Card = { id: string; text: string; hold?: { reason: string }; agent?: string };
let dir: string, file: string;
const put = (v: unknown) => fs.writeFileSync(file, JSON.stringify(v, null, 2) + "\n");
const get = () => JSON.parse(fs.readFileSync(file, "utf8")) as Card[];
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), "t782-race-")); file = path.join(dir, "next.json"); });
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("T782 round 5: a pick's write keeps a board write made between its read and its write", () => {
  it("the board holds the card mid-pick: the pick runs again on the fresh read and both land", () => {
    put([{ id: "T1", text: "a" }, { id: "T2", text: "b" }]);
    const seen: Card[][] = [];
    const r = updateJson(file, [], (cards: Card[]) => {
      seen.push(structuredClone(cards));
      // the board's write, between the pick's read and its write (first time only)
      if (seen.length === 1) put([{ id: "T1", text: "a", hold: { reason: "after T2" } }, { id: "T2", text: "b" }]);
      return cards.map(c => (c.id === "T1" ? { ...c, agent: "codex" } : c));
    });
    expect(r.error).toBeUndefined();
    expect(seen).toHaveLength(2);
    expect(seen[1]![0]!.hold).toEqual({ reason: "after T2" });
    expect(get()).toEqual([{ id: "T1", text: "a", hold: { reason: "after T2" }, agent: "codex" }, { id: "T2", text: "b" }]);
  });
  it("the board unqueues the card mid-pick: the fresh read lacks it, and the change can refuse with the file as the board left it", () => {
    put([{ id: "T1", text: "a" }]);
    let calls = 0;
    expect(() => updateJson(file, [], (cards: Card[]) => {
      if (++calls === 1) put([]);
      if (!cards.some(c => c.id === "T1")) throw new Error("T1 came off the queue while it was picked");
      return cards.map(c => ({ ...c, agent: "codex" }));
    })).toThrow(/came off the queue/);
    expect(get()).toEqual([]);
  });
  it("a file that keeps changing refuses after the tries, writing nothing over the board's last write", () => {
    put([{ id: "T1", text: "a" }]);
    let n = 0;
    const r = updateJson(file, [], (cards: Card[]) => { put([{ id: "T1", text: `board ${++n}` }]); return cards.map(c => ({ ...c, agent: "codex" })); }, 3);
    expect(r.error).toMatch(/next\.json changed while it was being written, 3 times over/);
    expect(get()).toEqual([{ id: "T1", text: "board 3" }]);
  });
  it("an unchanged file is written once; a missing one starts from the fallback", () => {
    put([{ id: "T1", text: "a" }]);
    expect(updateJson(file, [], (cards: Card[]) => cards.map(c => ({ ...c, agent: "claude" })))).toEqual({ value: [{ id: "T1", text: "a", agent: "claude" }] });
    expect(get()).toEqual([{ id: "T1", text: "a", agent: "claude" }]);
    const other = path.join(dir, "taken.json");
    expect(updateJson(other, [], (cards: Card[]) => [...cards, { id: "T9", text: "z" }]).value).toEqual([{ id: "T9", text: "z" }]);
  });
});
