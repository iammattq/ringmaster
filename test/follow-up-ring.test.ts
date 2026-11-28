// T281 (D-T281): Respond sends the PM only the designer's words while it still holds the thread (the same session that
// wrote the last answer, not compacted since); the whole thread after a restart or a compaction, or when it can't tell.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { numberAll } from "../core/board/ids.mjs";
import { addFollowUp, addMake } from "../core/board/questions.mjs";
import { stampCompaction, unbrokenSince } from "../core/pm-compactions.mjs";

let dir: string, state: string;
let p: Record<string, string>;
let asked: object[];
const write = (f: string, v: unknown) => fs.writeFileSync(f, JSON.stringify(v));
const ANSWERED = "2026-11-27T12:00:00.000Z";
const SHORT = "Follow-up on Q1. The designer now responds: and then?";
const WHOLE = "Follow-up on Q1. The thread so far, oldest first:\n\nQ1, the designer asked: why?\nYour answer: Because.\n\nThe designer now responds: and then?";

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "t281-"));
  state = path.join(dir, "state");
  fs.mkdirSync(state);
  p = Object.fromEntries(["todo", "next", "ids", "board", "questions", "questionAnswers"].map(k => [k, path.join(dir, k + ".json")]));
  p.data = dir;
  asked = [{ id: "Q1", at: "2026-11-27T11:59:00Z", text: "why?" }];
  write(p.questionAnswers, { Q1: { at: ANSWERED, text: "Because.", session: "s1" } });
  write(`${state}/pm-compactions.json`, { session: "s1", count: 0 }); // SessionStart's record of the live PM
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

// each call starts from the questions as asked (a response leaves the thread waiting on the PM)
const respond = (pm: { session?: string; state?: string } | null = { session: "s1", state }) =>
  (write(p.questions, asked), write(p.ids, { last: { T: 0, Q: 9, F: 0 }, queued: {}, done: {} }), addFollowUp(p, numberAll(p).ids, "Q1", "and then?", "2026-11-27T12:05:00Z", pm).ring);

describe("Respond's ring (T281)", () => {
  it("is the response alone, naming the thread, when the same session answered and wasn't compacted since", () => {
    expect(respond()).toBe(SHORT);
  });
  it("is still short after a compaction that came before the answer", () => {
    write(`${state}/pm-compactions.json`, { session: "s1", count: 3 });
    stampCompaction(state, "s1", "2026-11-27T11:00:00Z");
    expect(respond()).toBe(SHORT);
  });
  it("is the whole thread after a compaction during the answering turn (after the question, before its answer)", () => {
    stampCompaction(state, "s1", "2026-11-27T11:59:30Z"); // asked 11:59:00, answered 12:00:00
    expect(respond()).toBe(WHOLE);
  });
  it("is the whole thread after a compaction since the answer", () => {
    stampCompaction(state, "s1", "2026-11-27T12:01:00Z");
    expect(respond()).toBe(WHOLE);
  });
  it("is the whole thread when the session counted a compaction but no stamp places it (an older hook)", () => {
    write(`${state}/pm-compactions.json`, { session: "s1", count: 1 });
    expect(respond()).toBe(WHOLE);
  });
  it("is the whole thread after a restart: a new session, by the live PM or by SessionStart's record (a /clear)", () => {
    expect(respond({ session: "s2", state })).toBe(WHOLE);
    write(`${state}/pm-compactions.json`, { session: "s2", count: 0 }); // /clear: the pid file may still say s1
    expect(respond()).toBe(WHOLE);
  });
  it("is the whole thread with no PM running, no PM given, or no SessionStart record", () => {
    expect(respond({ session: undefined, state })).toBe(WHOLE);
    expect(respond(null)).toBe(WHOLE);
    fs.rmSync(`${state}/pm-compactions.json`);
    expect(respond()).toBe(WHOLE);
  });
  it("is the whole thread when the stamp can't be read", () => {
    fs.writeFileSync(`${state}/pm-compacted.json`, "{not json");
    expect(respond()).toBe(WHOLE);
  });
  it("is the whole thread for an older answers file with no session ids", () => {
    write(p.questionAnswers, { Q1: { at: ANSWERED, text: "Because." } });
    expect(respond()).toBe(WHOLE);
  });
  it("goes by the thread's last answer: a later answer by another session makes it whole", () => {
    asked = [{ id: "Q1", at: "2026-11-27T11:00:00Z", text: "why?" }, { id: "Q2", at: "2026-11-27T11:59:00Z", text: "how?", followUp: "Q1" }];
    write(p.questionAnswers, { Q1: { at: ANSWERED, text: "Because.", session: "s1" }, Q2: { at: ANSWERED, text: "So.", session: "s0" } });
    expect(respond()).toContain("The thread so far");
    write(p.questionAnswers, { Q1: { at: ANSWERED, text: "Because.", session: "s0" }, Q2: { at: ANSWERED, text: "So.", session: "s1" } });
    expect(respond()).toBe(SHORT);
  });
  it("leaves Make turns with the whole thread", () => {
    write(p.questions, asked);
    expect(addMake(p, numberAll(p).ids, "Q1", "idea").ring).toContain("The thread, oldest first:\n\nQ1, the designer asked: why?\nYour answer: Because.");
  });
});

describe("unbrokenSince (T281)", () => {
  it("a stamp of another session is no compaction of this one", () => {
    stampCompaction(state, "s0", "2026-11-27T12:01:00Z");
    expect(unbrokenSince(state, "s1", ANSWERED)).toBe(true);
  });
  it("an unreadable time is the safe side", () => {
    expect(unbrokenSince(state, "s1", "never")).toBe(false);
  });
});
