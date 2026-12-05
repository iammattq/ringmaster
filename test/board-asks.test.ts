// A member's question or blocker for the designer (HF4): the PM's for 15 minutes, then the designer's.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { askOf, FRESH_MIN, latestLine } from "../core/board/asks.mjs";
import { openAsks } from "../core/open-asks.mjs";

const now = Date.parse("2026-11-23T12:00:00Z");
const at = (m: number) => new Date(now - m * 60000).toISOString();

describe("askOf", () => {
  it("a question is the PM's under 15 minutes, the designer's from 15 on; blocked at once; an answer closes it", () => {
    expect(FRESH_MIN).toBe(15);
    expect(askOf({ kind: "question", at: at(0) }, now)).toBe("asked");
    expect(askOf({ kind: "question", at: at(14.9) }, now)).toBe("asked");
    expect(askOf({ kind: "question", at: at(15) }, now)).toBe("waiting");
    expect(askOf({ kind: "question", at: "garbled" }, now)).toBe("waiting");
    expect(askOf({ kind: "blocked", at: at(0) }, now)).toBe("blocked");
    for (const kind of ["answer", "progress", "done"]) expect(askOf({ kind, at: at(30) }, now)).toBe(null);
    expect(askOf(null, now)).toBe(null);
    expect(askOf(undefined)).toBe(null);
  });
});

// T452: a card-chat note or Wake is an `answer` line from the designer's board chat, not the PM's answer: it leaves the
// member's question or blocker open, on the board card, the bells and the PM's Stop guard alike.
describe("a card note after a question (T452)", () => {
  const q = { at: at(30), kind: "question", text: "which colour?" };
  const note = { at: at(5), kind: "answer", text: "thicker", cardNote: true, branch: "t1-a" };
  const wake = { at: at(2), kind: "answer", text: "notes", cardNote: true, wake: true, branch: "t1-a" };
  const blocked = { at: at(30), kind: "blocked", text: "no key" };

  it("latestLine skips it, so askOf still reads the question or blocker", () => {
    expect(latestLine([q, note, wake])).toEqual(q);
    expect(askOf(latestLine([q, note, wake]), now)).toBe("waiting");
    expect(askOf(latestLine([blocked, wake]), now)).toBe("blocked");
    expect(askOf(latestLine([q, note, { at: at(1), kind: "answer", text: "blue" }]), now)).toBe(null);
  });

  it("openAsks lists the member's question with a card note and a Wake after it", () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), "asks-"));
    const inbox = path.join(d, "inbox"), board = path.join(d, "team-status.json");
    fs.mkdirSync(inbox);
    fs.writeFileSync(board, JSON.stringify({ people: [{ who: "eng1", now: "T1" }] }));
    fs.writeFileSync(path.join(inbox, "eng1.jsonl"), [q, note, wake].map(l => JSON.stringify(l)).join("\n") + "\n");
    fs.writeFileSync(path.join(inbox, "eng2.jsonl"), [blocked, { at: at(1), kind: "answer", text: "here" }].map(l => JSON.stringify(l)).join("\n") + "\n");
    expect(openAsks({ inbox, board }, now)).toEqual([{ who: "eng1", kind: "question", text: "which colour?", age: 30 }]);
    fs.rmSync(d, { recursive: true, force: true });
  });
});
