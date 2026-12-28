// T239 (finding 7 of the v0.16.0 PM review): 12 of 14 check-ins were answered "already handled", nearly all for a done.
// The member's done message comes into the PM's turn as a note (a cross-session message, isMeta), so the turn's stamped
// start was the prompt before it and the done counted as new. The guard now notes when each member's message came in,
// and a done from before the turn's end that the PM heard about after it was written is dropped.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { heardFrom, newSince } from "../core/checkin.mjs";
const ringsSince = (...a: Parameters<typeof newSince>) => newSince(...a).length > 0;
import { tail, tailSince } from "../core/transcript.mjs";
import { CORE, config, data, dir, env, guard, read, repo, state, write } from "./helpers/harness";

const ago = (m: number) => new Date(Date.now() - m * 60000).toISOString();
const inbox = (who: string, ...lines: object[]) => fs.appendFileSync(data(`inbox/${who}.jsonl`), lines.map(l => JSON.stringify(l) + "\n").join(""));
const ring = () => execFileSync("node", [CORE + "/checkin.mjs", "--ring"], { env: env(), encoding: "utf8", cwd: repo }).trim();
const message = (m: number, from: string, text: string) => ({ type: "user", isMeta: true, timestamp: ago(m), message: { role: "user", content: `Another Claude session sent a message:\n<cross-session-message from="uds:/run/user/1000/cc-socks/1.sock" from-name="${from}" from-mode="p">\n${text}\n</cross-session-message>` } });
/** A PM turn: its prompt `m` minutes ago, then `notes` (member messages), then the reply. */
function turn(m: number, notes: object[] = []) {
  const f = path.join(dir, "turn.jsonl");
  const lines = [
    { type: "user", timestamp: ago(m), message: { role: "user", content: "Queued by the designer: x" } },
    ...notes,
    { type: "assistant", timestamp: ago(0), message: { role: "assistant", content: [{ type: "text", text: "Closed T234." }] } },
  ];
  fs.writeFileSync(f, lines.map(l => JSON.stringify(l)).join("\n") + "\n");
  return f;
}

describe("a done the PM heard by its member's message doesn't ring the check-in (T239)", () => {
  it("heardFrom: each member's newest message time, the project's prefix taken off", () => {
    const at = (l: ReturnType<typeof message>, t: string) => ({ ...l, timestamp: t });
    const lines = [at(message(0, "proj-eng1", "a"), "2026-11-26T18:10:00.000Z"), at(message(0, "proj-eng1", "b"), "2026-11-26T18:18:45.000Z"),
      at(message(0, "eng2", "c"), "2026-11-26T18:12:00.000Z"), { type: "user", message: { role: "user", content: "no" } }].map(l => JSON.stringify(l));
    expect(heardFrom(lines, "proj")).toEqual({ eng1: "2026-11-26T18:18:45.000Z", eng2: "2026-11-26T18:12:00.000Z" });
  });

  it("ringsSince: a done before the turn's end rings unless its member's message came after it", () => {
    const start = Date.parse("2026-11-26T18:11:34Z"), end = Date.parse("2026-11-26T18:19:03Z");
    const stamps = new Map([["eng1 done: T234", Date.parse("2026-11-26T18:18:40Z")]]);
    expect(ringsSince(["eng1 done: T234"], stamps, end, start)).toBe(true);
    expect(ringsSince(["eng1 done: T234"], stamps, end, start, { eng1: "2026-11-26T18:18:45Z" })).toBe(false);
    // a message from before the done (an earlier question) doesn't cover it; nor another member's
    expect(ringsSince(["eng1 done: T234"], stamps, end, start, { eng1: "2026-11-26T18:10:00Z" })).toBe(true);
    expect(ringsSince(["eng1 done: T234"], stamps, end, start, { eng2: "2026-11-26T18:18:45Z" })).toBe(true);
    // a done after the turn's end rings, heard or not
    expect(ringsSince(["eng1 done: T234"], new Map([["eng1 done: T234", end + 1000]]), end, start, { eng1: new Date(end + 2000).toISOString() })).toBe(true);
  });

  it("ringsSince: a rebase its member messaged about before the turn's end is the PM's; one it didn't still rings (T362)", () => {
    const start = Date.parse("2026-11-26T18:11:34Z"), end = Date.parse("2026-11-26T18:19:03Z");
    const l = "eng4 rebased: T210 rebased onto main, checks green", stamps = new Map([[l, Date.parse("2026-11-26T18:15:00Z")]]);
    expect(ringsSince([l], stamps, end, start)).toBe(true);
    expect(ringsSince([l], stamps, end, start, { eng4: "2026-11-26T18:15:20Z" })).toBe(false);
    // a message from before the rebase doesn't cover it, nor another member's
    expect(ringsSince([l], stamps, end, start, { eng4: "2026-11-26T18:14:00Z" })).toBe(true);
    expect(ringsSince([l], stamps, end, start, { eng2: "2026-11-26T18:15:20Z" })).toBe(true);
    // after the turn's end it rings, heard or not; and with no time (an old line) it rings
    expect(ringsSince([l], new Map([[l, end + 1000]]), end, start, { eng4: new Date(end + 2000).toISOString() })).toBe(true);
    expect(ringsSince([l], new Map(), end, start, { eng4: "2026-11-26T18:15:20Z" })).toBe(true);
  });

  it("end to end: the guard notes the message, the check-in stays quiet; a done with no message still rings", () => {
    config();
    write(data("inbox/eng1.jsonl"), "");
    write(data("inbox/eng3.jsonl"), "");
    ring();
    inbox("eng1", { at: ago(3), kind: "done", text: "T234: agy can run a member" });
    expect(guard({ transcript_path: turn(10, [message(2, "proj-eng1", "abc1234 feature/t234: agy can run a member; report: x")]) })).toBe("");
    expect(read(state + "/pm-turn.json").heard.eng1).toBeTruthy();
    expect(ring()).toBe("");
    // a later stamp keeps what was heard
    guard({ transcript_path: turn(1) });
    expect(read(state + "/pm-turn.json").heard.eng1).toBeTruthy();
    inbox("eng3", { at: ago(0.5), kind: "done", text: "T2 landed" });
    write(state + "/pm-turn.json", { ...read(state + "/pm-turn.json"), end: new Date().toISOString() });
    expect(ring().split("\n")).toContain("eng3 done: T2 landed");
  });

  it("a message further back than 2 MB (a turn of captures after it) still counts, back to the last stamp's end (T362)", () => {
    write(state + "/pm-turn.json", { start: ago(30), end: ago(20) });
    const msg = message(5, "proj-eng1", "abc1234 feature/t1: landed; report: x");
    const big = { type: "user", timestamp: ago(1), message: { role: "user", content: [{ type: "tool_result", tool_use_id: "r", content: "x".repeat(3_000_000) }] } };
    const f = turn(10, [msg, big]);
    expect(heardFrom(tail(f), "proj").eng1).toBeUndefined();
    guard({ transcript_path: f });
    expect(read(state + "/pm-turn.json").heard.eng1).toBe(msg.timestamp);
  });

  it("tailSince: grows the tail until it reaches the time asked for, or the whole file", () => {
    const f = path.join(dir, "big.jsonl");
    fs.writeFileSync(f, [6, 5, 4, 3, 2, 1].map(m => JSON.stringify({ type: "user", timestamp: ago(m), message: { role: "user", content: `m${m} ` + "y".repeat(1_000_000) } }) + "\n").join(""));
    const has = (lines: string[], m: number) => lines.some(l => l.includes(`"m${m} `));
    expect(has(tail(f), 3)).toBe(false);
    const back = tailSince(f, Date.now() - 2.5 * 60000);
    expect(has(back, 3)).toBe(true);
    expect(has(back, 6)).toBe(false);
    expect(has(tailSince(f, 0), 6)).toBe(true);
  });
});
