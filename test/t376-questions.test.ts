// T376 (D-T375b, T375's row 4): the asker tags each of the designer's questions `status` or `other`: the `Kind:` line
// comes off the answer, the kind is kept on the answer entry, and one {kind: "question", status} event is logged. A Make
// an idea, a Make a task and an Assess aren't tagged.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { answer, KIND_ASK, kindOf, replyAsk } from "../core/asker.mjs";

let dir: string, p: any;
const read = (f: string) => JSON.parse(fs.readFileSync(f, "utf8"));
const events = () => { try { return fs.readFileSync(path.join(p.data, "metrics", "events.jsonl"), "utf8").trim().split("\n").filter(Boolean).map(l => JSON.parse(l)); } catch { return []; } };
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "t376q-"));
  const data = path.join(dir, ".ringmaster");
  p = { project: dir, data, name: "t376q-test", config: {}, questions: path.join(data, "questions.json"), questionAnswers: path.join(data, "question-answers.json") };
  fs.mkdirSync(data, { recursive: true });
  vi.stubEnv("RINGMASTER_STATE_ROOT", path.join(dir, "state"));
});
afterEach(() => { vi.unstubAllEnvs(); fs.rmSync(dir, { recursive: true, force: true }); });

function stub(...replies: string[]) {
  const calls: any[] = [];
  let n = 0, ids = 0;
  const call = async (a: any) => { calls.push(a); return { ok: true, text: replies[Math.min(n++, replies.length - 1)], session: a.resume ?? a.session }; };
  return { calls, deps: { call, sleep: async () => {}, uuid: () => `s${++ids}`, now: () => "2026-11-30T10:00:00.000Z" } };
}

describe("kindOf", () => {
  it("takes a last `Kind:` line off, in any common dress", () => {
    expect(kindOf("It merged at 10:02.\n\nKind: status")).toEqual({ text: "It merged at 10:02.", kind: "status" });
    expect(kindOf("Yes.\n**Kind:** Other\n")).toEqual({ text: "Yes.", kind: "other" });
    expect(kindOf("Yes.\nKind: other.")).toEqual({ text: "Yes.", kind: "other" });
  });
  it("leaves a reply with no kind line, or one mid-answer, as it is", () => {
    expect(kindOf("Yes.")).toEqual({ text: "Yes.", kind: "" });
    expect(kindOf("Kind: status\nthen more")).toEqual({ text: "Kind: status\nthen more", kind: "" });
  });
});

describe("a designer's question gets a kind (T376)", () => {
  it("asks for the kind, saves the answer without the line, keeps the kind, logs a status question", async () => {
    const s = stub("It landed in 0.9.\n\nKind: status");
    expect(await answer(p, { id: "Q1", thread: "Q1", text: "did T12 land?" }, s.deps)).toBe("It landed in 0.9.");
    expect(s.calls[0].prompt).toBe("did T12 land?" + KIND_ASK);
    expect(read(p.questionAnswers).Q1).toMatchObject({ text: "It landed in 0.9.", kind: "status" });
    expect(events()).toEqual([expect.objectContaining({ kind: "question", id: "Q1", thread: "Q1", status: true })]);
  });
  it("an `other` question logs status: false", async () => {
    await answer(p, { id: "Q2", thread: "Q2", text: "why a ring?" }, stub("Because.\nKind: other").deps);
    expect(events()).toEqual([expect.objectContaining({ kind: "question", id: "Q2", status: false })]);
  });
  it("no kind line: the answer is saved as it came, no kind, no event", async () => {
    await answer(p, { id: "Q3", thread: "Q3", text: "why?" }, stub("Because.").deps);
    expect(read(p.questionAnswers).Q3).not.toHaveProperty("kind");
    expect(events()).toEqual([]);
  });
  it("a kind line after an ask doesn't hide the ask; the kind of the final answer is the one kept", async () => {
    const s = stub("Ask the PM: is eng2's branch merged?\nKind: status", "Not yet.\nKind: status");
    let replied = false;
    const sleep = async () => { if (!replied) { replied = true; expect(replyAsk(p, "No.")).toBe(""); } };
    // the asks are timed by the real clock (openAsks)
    expect(await answer(p, { id: "Q4", thread: "Q4", text: "is it in?" }, { ...s.deps, now: () => new Date().toISOString(), sleep })).toBe("Not yet.");
    expect(s.calls[1].prompt.endsWith(KIND_ASK)).toBe(true);
    expect(read(p.questionAnswers).Q4).toMatchObject({ text: "Not yet.", kind: "status" });
    expect(events().filter(e => e.kind === "question")).toHaveLength(1);
  });
  it("a Make an idea, a Make a task and an Assess aren't tagged: no instruction, nothing logged", async () => {
    fs.writeFileSync(p.questions, JSON.stringify([{ id: "Q5", makeIdea: "Q1" }, { id: "Q6", makeTask: "Q1" }, { id: "Q7", about: "I3" }]));
    for (const id of ["Q5", "Q6", "Q7"]) {
      const s = stub("Make the ring blue.\nKind: other");
      expect(await answer(p, { id, thread: "Q1", text: "make it" }, s.deps)).toBe("Make the ring blue.\nKind: other");
      expect(s.calls[0].prompt).toBe("make it");
      expect(read(p.questionAnswers)[id]).not.toHaveProperty("kind");
    }
    expect(events()).toEqual([]);
  });
});
