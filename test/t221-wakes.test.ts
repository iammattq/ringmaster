// T221 (PM review v0.14.0, finding 4): about 14 of 93 PM turns did nothing. The check-in timer rang 11 times for a done or
// an ask that had reached the PM by the member's own message, each from before the PM's last turn ended (T202 counted
// from its start: only 2 would have been dropped). The guard raised eng2's ask at 03:39:33 and the bell rang it at
// 03:39:39: the doorbell had read it, and its prompt waited for the turn to end.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { lastTurn, newSince, turnBegan } from "../core/checkin.mjs";
const ringsSince = (...a: Parameters<typeof newSince>) => newSince(...a).length > 0;
import { CORE, data, dir, env, guard, read, repo, state, write } from "./helpers/harness";

const ago = (m: number) => new Date(Date.now() - m * 60000).toISOString();
const inbox = (who: string, ...lines: object[]) => fs.appendFileSync(data(`inbox/${who}.jsonl`), lines.map(l => JSON.stringify(l) + "\n").join(""));
const ring = () => execFileSync("node", [CORE + "/checkin.mjs", "--ring"], { env: env(), encoding: "utf8", cwd: repo }).trim();
function turn(m: number, prompt = "go") {
  const f = path.join(dir, "turn.jsonl");
  const lines = [
    { type: "user", timestamp: ago(m), message: { role: "user", content: prompt } },
    { type: "assistant", timestamp: ago(0), message: { role: "assistant", content: [{ type: "text", text: "Done." }] } },
  ];
  fs.writeFileSync(f, lines.map(l => JSON.stringify(l)).join("\n") + "\n");
  return f;
}

describe("the check-in counts from the PM's last turn's end", () => {
  it("lastTurn: the end, else the start, else 0", () => {
    expect(lastTurn({ start: "2026-11-26T04:41:05Z", end: "2026-11-26T04:44:28Z" })).toBe(Date.parse("2026-11-26T04:44:28Z"));
    expect(lastTurn({ start: "2026-11-26T04:41:05Z" })).toBe(Date.parse("2026-11-26T04:41:05Z"));
    expect(lastTurn({})).toBe(0);
    expect(lastTurn(null)).toBe(0);
  });

  it("turnBegan: the start, else 0", () => {
    expect(turnBegan({ start: "2026-11-26T04:41:05Z", end: "2026-11-26T04:44:28Z" })).toBe(Date.parse("2026-11-26T04:41:05Z"));
    expect(turnBegan({ end: "2026-11-26T04:44:28Z" })).toBe(0);
    expect(turnBegan(null)).toBe(0);
  });

  it("ringsSince: an ask from inside the last turn stays quiet (the bell rang it); a done counts from the turn's start (it has no bell line); a rebase always rings", () => {
    // the 04:44:28 check-in of v0.14.0: the turn ran 04:41:05 to 04:44:28
    const start = Date.parse("2026-11-26T04:41:05Z"), end = Date.parse("2026-11-26T04:44:28Z");
    const stamps = new Map([
      ["eng3 done: phone columns", Date.parse("2026-11-26T04:43:43Z")],
      ["eng2 done: T205", Date.parse("2026-11-26T04:40:00Z")],
      ["eng2 question: which port?", Date.parse("2026-11-26T04:43:00Z")],
      ["eng1 blocked: no PC", Date.parse("2026-11-26T04:43:00Z")],
      ["eng4 rebased: T210 rebased onto main", Date.parse("2026-11-26T04:41:02Z")],
    ]);
    expect(ringsSince(["eng2 question: which port?"], stamps, end, start)).toBe(false);
    expect(ringsSince(["eng1 blocked: no PC"], stamps, end, start)).toBe(false);
    expect(ringsSince(["eng3 done: phone columns"], stamps, end, start)).toBe(true);
    expect(ringsSince(["eng2 done: T205"], stamps, end, start)).toBe(false);
    expect(ringsSince(["eng4 rebased: T210 rebased onto main"], stamps, end, start)).toBe(true);
  });

  it("the guard stamps the end at each stop, the one after a send-back too; a question from mid-turn doesn't ring, a done does", () => {
    write(data("inbox/eng2.jsonl"), "");
    ring();
    inbox("eng2", { at: ago(2), kind: "question", text: "which port?" });
    guard({ transcript_path: turn(10) });
    const t = read(state + "/pm-turn.json");
    expect(Date.parse(t.end)).toBeGreaterThan(Date.parse(t.start));
    expect(ring()).toBe("");
    // a done written mid-turn with no message from the member: nothing else brings it, so it rings
    inbox("eng3", { at: ago(2), kind: "done", text: "T2 landed" });
    expect(ring().split("\n")).toEqual(['new: eng3 done T2', "eng2 question: which port?", "eng3 done: T2 landed"]);
    write(state + "/pm-turn.json", { start: ago(30), end: ago(20) });
    guard({ transcript_path: turn(10), stop_hook_active: true });
    expect(Date.now() - Date.parse(read(state + "/pm-turn.json").end)).toBeLessThan(60_000);
  });
});

describe("one wake per member ask: the guard leaves one the doorbell read this turn to it", () => {
  const bell = (...lines: object[]) => fs.appendFileSync(state + "/bell.jsonl", lines.map(l => JSON.stringify(l) + "\n").join(""));
  it("read since the turn began: the bell's prompt is waiting, so not raised; read before it: raised", () => {
    fs.mkdirSync(state, { recursive: true });
    write(state + "/doorbell.json", { version: "abc1234567", live: true });
    write(data("inbox/eng2.jsonl"), "");
    inbox("eng2", { at: ago(0), kind: "question", text: "which cream?" });
    bell({ v: 1, at: ago(0), kind: "member", who: "eng2", said: "question", text: "which cream?" });
    write(state + "/bell-offset.json", { offset: fs.statSync(state + "/bell.jsonl").size });
    expect(guard({ transcript_path: turn(5) })).not.toContain("eng2 asked");
    // the same ask, read before this turn began: the PM had it rung already and hasn't answered
    write(data("inbox/eng2.jsonl"), "");
    inbox("eng2", { at: ago(10), kind: "question", text: "which port?" });
    bell({ v: 1, at: ago(10), kind: "member", who: "eng2", said: "question", text: "which port?" });
    write(state + "/bell-offset.json", { offset: fs.statSync(state + "/bell.jsonl").size });
    expect(guard({ transcript_path: turn(5) })).toContain('eng2 asked 10m ago: "which port?"');
  });
});
