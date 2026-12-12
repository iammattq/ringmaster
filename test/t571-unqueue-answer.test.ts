// T571 (c): `ringmaster next unqueue` of a card the designer queued (a bell.jsonl `next` line with its id) needs
// `--answer "<text>"`, and the answer reaches the board: next.mjs appends an `answer-card` line to asker-asks.jsonl, the
// board server's settle pass (questions.mjs settleCardAnswers, run by readState) makes it an answered Ask thread naming
// the card, shown unread like any answer. End to end: unqueue --answer, then the board's look, then the thread.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";

// an empty machine and a state root of its own, set before the modules load
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "t571c-"));
process.env.RINGMASTER_STATE_ROOT = dir + "/state";
process.env.RINGMASTER_CONFIG = dir + "/machine.json";
process.env.RINGMASTER_HARNESS = dir + "/h";
process.env.RINGMASTER_PROJECT = dir + "/none";
const { readState } = await import("../core/board/state.mjs");
const { settleCardAnswers } = await import("../core/board/questions.mjs");
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

const CORE = path.resolve(__dirname, "..", "core");
let n = 0;
const project = () => {
  const root = path.join(dir, `p${++n}`), data = path.join(root, ".ringmaster");
  fs.mkdirSync(data, { recursive: true });
  const put = (f: string, v: unknown) => fs.writeFileSync(path.join(data, f), typeof v === "string" ? v : JSON.stringify(v));
  const read = (f: string) => JSON.parse(fs.readFileSync(path.join(data, f), "utf8"));
  put("config.json", { name: path.basename(root), dataDir: ".ringmaster" });
  put("next.json", [{ id: "T567", text: "What’s going on with the ui tasks? Are we done?", at: "2026-12-07T03:49:18Z" }, { id: "T568", text: "the PM's own card", at: "2026-12-07T03:50:00Z" }]);
  put("bell.jsonl", JSON.stringify({ v: 1, at: "2026-12-07T03:49:18Z", kind: "next", text: "What’s going on with the ui tasks? Are we done?", id: "T567" }) + "\n");
  put("questions.json", [{ id: "Q760", at: "2026-12-07T02:00:00Z", text: "an older question" }]);
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("RINGMASTER_") && !k.startsWith("HEAVY_")) env[k] = v;
  Object.assign(env, { RINGMASTER_PROJECT: root, RINGMASTER_STATE: dir + `/st${n}`, RINGMASTER_HARNESS: dir + "/h", RINGMASTER_CONFIG: dir + "/machine.json", RINGMASTER_TMP: dir + "/tmp" });
  const next = (...a: string[]) => spawnSync("node", [`${CORE}/next.mjs`, ...a], { env, encoding: "utf8", cwd: root });
  return { root, data, put, read, next };
};

describe("unqueue a designer's card (T571 (c))", () => {
  it("refuses without --answer; the PM's own card needs none", () => {
    const p = project();
    const r = p.next("unqueue", "T567", "answered");
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("T567 is a card the designer queued");
    expect(r.stderr).toContain('--answer "<text>"');
    expect(p.read("next.json").map((x: { id: string }) => x.id)).toEqual(["T567", "T568"]);
    const own = p.next("unqueue", "T568", "folded into T567");
    expect(own.status, own.stderr).toBe(0);
    expect(fs.existsSync(path.join(p.data, "asker-asks.jsonl"))).toBe(false);
  });

  it("with --answer: off the queue, then the board's look shows it as an answered, unread thread naming the card, once", () => {
    const p = project();
    const r = p.next("unqueue", "T567", "answered on the board", "--answer", "Not yet: T537 to T540 are finished and wait on your merge decide.");
    expect(r.status, r.stderr).toBe(0);
    expect(p.read("next.json").map((x: { id: string }) => x.id)).toEqual(["T568"]);
    expect(p.read("unqueued.json")[0].unqueued).toMatchObject({ why: "answered on the board", answer: "Not yet: T537 to T540 are finished and wait on your merge decide." });
    const line = JSON.parse(fs.readFileSync(path.join(p.data, "asker-asks.jsonl"), "utf8").trim());
    expect(line).toMatchObject({ kind: "answer-card", id: "T567", text: "What’s going on with the ui tasks? Are we done?" });

    const shown = readState(p.root).questions.filter((q: { cardAnswer?: string }) => q.cardAnswer === "T567");
    expect(shown).toHaveLength(1);
    const [q] = shown;
    expect(q.id).toMatch(/^Q\d+$/); // the board's Q counter (shared with Queued's numbers)
    expect(q.text).toBe("Your card T567: What’s going on with the ui tasks? Are we done?");
    expect(q.answer.text).toBe("Not yet: T537 to T540 are finished and wait on your merge decide.");
    expect(q.read).toBeUndefined(); // unread: in Your work with its dot until opened
    // never `about`, the Assess marker: the board would label it "Assess on T567" and show it as T567's assessment
    // (model.tsx assessmentOf) if the card came back to To do, and the asker wouldn't count a follow-up the designer's
    expect(q).not.toHaveProperty("about");
    expect(readState(p.root).questions.some((x: { about?: string }) => x.about === "T567")).toBe(false);
    // the next look makes no second one
    expect(readState(p.root).questions.filter((x: { cardAnswer?: string }) => x.cardAnswer === "T567")).toHaveLength(1);
    expect(p.read("question-answers.json")[q.id].text).toContain("Not yet");
  });

  it("a held asker lock leaves the line for the next look", () => {
    const p = project();
    p.next("unqueue", "T567", "x", "--answer", "Done.");
    fs.mkdirSync(path.join(p.data, ".asker.lock"));
    expect(settleCardAnswers({ data: p.data, questions: path.join(p.data, "questions.json"), questionAnswers: path.join(p.data, "question-answers.json") })).toEqual([]);
    fs.rmdirSync(path.join(p.data, ".asker.lock"));
    expect(readState(p.root).questions.some((q: { cardAnswer?: string }) => q.cardAnswer === "T567")).toBe(true);
  });
});
