// T239 (finding 7 of the v0.16.0 PM review): 12 of 14 check-ins were answered "already handled", nearly all for a done.
// The member's done message comes into the PM's turn as a note (a cross-session message, isMeta), so the turn's stamped
// start was the prompt before it and the done counted as new. The guard now notes when each member's message came in,
// and a done from before the turn's end that the PM heard about after it was written is dropped.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { heardFrom, ringsSince } from "../core/checkin.mjs";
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
});
