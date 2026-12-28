// T202 (finding 8 of the v0.13.0 PM review): about 10 of 61 PM turns did nothing. Five were check-ins whose items the PM
// had already handled (a member's done reached it by message first), two an eng ask woken twice (the Stop guard's
// "asked 0m ago", then the doorbell's "asks"). The check-in timer now rings only for an item newer than the PM's last
// turn (the guard stamps STATE/pm-turn.json), and the guard leaves an ask the doorbell hasn't rung yet to the doorbell.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { newLine, newSince } from "../core/checkin.mjs";
const ringsSince = (...a: Parameters<typeof newSince>) => newSince(...a).length > 0;
import { turnStart } from "../core/transcript.mjs";
import { CORE, data, dir, env, guard, read, repo, state, write } from "./helpers/harness";

const ago = (m: number) => new Date(Date.now() - m * 60000).toISOString();
const inbox = (who: string, ...lines: object[]) => fs.appendFileSync(data(`inbox/${who}.jsonl`), lines.map(l => JSON.stringify(l) + "\n").join(""));
const ring = () => execFileSync("node", [CORE + "/checkin.mjs", "--ring"], { env: env(), encoding: "utf8", cwd: repo }).trim();
/** A PM turn whose prompt came `m` minutes ago. */
function turn(m: number, prompt = "go") {
  const f = path.join(dir, "turn.jsonl");
  const lines = [
    { type: "user", timestamp: ago(m), message: { role: "user", content: prompt } },
    { type: "user", isMeta: true, timestamp: ago(0), message: { role: "user", content: "[Image: original 10x10]" } },
    { type: "assistant", timestamp: ago(0), message: { role: "assistant", content: [{ type: "text", text: "Done." }] } },
  ];
  fs.writeFileSync(f, lines.map(l => JSON.stringify(l)).join("\n") + "\n");
  return f;
}

const had = () => `also: you had eng2 done T1; a member's own lines: tail -n 5 ${data("inbox")}/<name>.jsonl`;

describe("the check-in rings only for what's newer than the PM's last turn (T202)", () => {
  it("ringsSince: a ringing line from before the turn began doesn't ring; a newer one, or one with no time, does", () => {
    const since = Date.parse("2026-11-25T10:00:00Z");
    const stamps = new Map([["eng2 done: T1", Date.parse("2026-11-25T09:59:00Z")], ["eng3 done: T2", Date.parse("2026-11-25T10:01:00Z")]]);
    expect(ringsSince(["eng2 done: T1", "eng2: 2 new commits: a | b"], stamps, since)).toBe(false);
    expect(ringsSince(["eng2 done: T1", "eng3 done: T2"], stamps, since)).toBe(true);
    expect(ringsSince(["alarm: eng4 silent 20 min"], stamps, since)).toBe(true);
    expect(ringsSince(["eng2 done: T1"], stamps, 0)).toBe(true);
  });

  it("the guard stamps the turn's start, and a done the PM had in that turn stays quiet until something new comes", () => {
    write(data("inbox/eng2.jsonl"), "");
    ring(); // the first snapshot
    inbox("eng2", { at: ago(12), kind: "done", text: "T1 landed" });
    expect(guard({ transcript_path: turn(10) })).toBe("");
    expect(Date.parse(read(state + "/pm-turn.json").start)).toBe(turnStart(path.join(dir, "turn.jsonl")));
    expect(ring()).toBe("");
    // a line newer than the turn's end (T221) rings, and brings the held one with it; the first line names only the new one
    write(state + "/pm-turn.json", { ...read(state + "/pm-turn.json"), end: ago(5) });
    inbox("eng3", { at: ago(1), kind: "question", text: "which port?" });
    expect(ring().split("\n")).toEqual(['new: eng3 question "which port?"', "eng3 question: which port?", had()]);
  });

  it("the --ring output's first line names only what's new (T362): a card code, else the words; other lines short", () => {
    expect(newLine(["eng3 done: T354: the bell rings once"])).toBe("new: eng3 done T354");
    expect(newLine(["eng2 question: which port?", "eng1 blocked: needs an answer on D7", "alarm: PC down", "pr feature/x: PR #4's checks passed (https://x/4): it merges on the designer's answer"]))
      .toBe('new: eng2 question "which port?"; eng1 blocked D7; alarm: PC down; pr feature/x: PR #4\'s checks passed: it merges on the designer\'s answer');
    // a done the PM already had is named in the last line, not in the first (T1103)
    write(data("inbox/eng2.jsonl"), "");
    write(data("inbox/eng3.jsonl"), "");
    write(state + "/pm-turn.json", { start: ago(30), end: ago(1), heard: { eng2: ago(4) } });
    ring();
    inbox("eng2", { at: ago(5), kind: "done", text: "T1 landed" });
    inbox("eng3", { at: ago(0.5), kind: "done", text: "T2 landed" });
    expect(ring().split("\n")).toEqual(["new: eng3 done T2", "eng3 done: T2 landed", had()]);
  });

  it("a request copy Claude Code keeps in the transcript (api-request-blob, no time) doesn't hide the turn's prompt (T362)", () => {
    const f = turn(10);
    fs.appendFileSync(f, JSON.stringify({ type: "api-request-blob", hash: "ab12", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: "ok" }, { type: "text", text: "Tool loaded." }] } }) + "\n");
    expect(turnStart(f)).toBeGreaterThan(Date.now() - 11 * 60000);
    expect(turnStart(f)).toBeLessThan(Date.now() - 9 * 60000);
    guard({ transcript_path: f });
    expect(Date.parse(read(state + "/pm-turn.json").start)).toBe(turnStart(f));
  });

  it("an /ask turn leaves the stamp as it was", () => {
    write(state + "/pm-turn.json", { start: "2026-11-25T10:00:00.000Z" });
    guard({ transcript_path: turn(1, "Question from the designer. Answer it; don't act. If an action would follow, end with a one-line offer.\n\nWhy?") });
    expect(read(state + "/pm-turn.json").start).toBe("2026-11-25T10:00:00.000Z");
  });
});

describe("one wake per member ask (T202)", () => {
  const bell = (...lines: object[]) => fs.appendFileSync(state + "/bell.jsonl", lines.map(l => JSON.stringify(l) + "\n").join(""));

  it("the guard leaves an ask the doorbell hasn't rung yet to it; one it rang, or one 30 minutes old, it raises", () => {
    fs.mkdirSync(state, { recursive: true });
    write(state + "/doorbell.json", { version: "abc1234567", live: true });
    bell({ v: 1, at: ago(40), kind: "answer", id: "D1" });
    write(state + "/bell-offset.json", { offset: fs.statSync(state + "/bell.jsonl").size });
    write(data("inbox/eng2.jsonl"), "");
    inbox("eng2", { at: ago(0), kind: "question", text: "which port?" });
    bell({ v: 1, at: ago(0), kind: "member", who: "eng2", said: "question", text: "which port?" });
    expect(guard({})).not.toContain("eng2 asked");
    // the doorbell read it (its offset at the end): the guard raises it
    write(state + "/bell-offset.json", { offset: fs.statSync(state + "/bell.jsonl").size });
    expect(guard({})).toContain('eng2 asked 0m ago: "which port?"');
  });

  it("raises an unread one when the doorbell isn't up: never loaded, or an old release's (it may be deaf)", () => {
    fs.mkdirSync(state, { recursive: true });
    write(data("inbox/eng2.jsonl"), "");
    inbox("eng2", { at: ago(0), kind: "blocked", text: "the PC is down" });
    write(state + "/bell-offset.json", { offset: 0 });
    bell({ v: 1, at: ago(0), kind: "member", who: "eng2", said: "blocked", text: "the PC is down" });
    // an offset file left behind, but no doorbell.json: not up
    expect(guard({})).toContain('eng2 is blocked (0m ago): "the PC is down"');
    // behind: loaded from an older release than current
    fs.mkdirSync(dir + "/h/releases/new1234567/doorbell", { recursive: true });
    fs.mkdirSync(dir + "/h/releases/old1234567/doorbell", { recursive: true });
    fs.writeFileSync(dir + "/h/releases/new1234567/doorbell/a.ts", "new");
    fs.writeFileSync(dir + "/h/releases/old1234567/doorbell/a.ts", "old");
    fs.symlinkSync("releases/new1234567", dir + "/h/current");
    write(state + "/doorbell.json", { version: "old1234567" });
    expect(guard({})).toContain('eng2 is blocked (0m ago): "the PC is down"');
    // up: the current release's
    write(state + "/doorbell.json", { version: "new1234567" });
    expect(guard({})).not.toContain("eng2 is blocked");
  });

  it("raises an unread one that's 30 minutes old (the doorbell isn't reading), or with no doorbell offset", () => {
    fs.mkdirSync(state, { recursive: true });
    write(state + "/doorbell.json", { version: "abc1234567", live: true });
    write(data("inbox/eng2.jsonl"), "");
    inbox("eng2", { at: ago(31), kind: "question", text: "which port?" });
    bell({ v: 1, at: ago(31), kind: "member", who: "eng2", said: "question", text: "which port?" });
    expect(guard({})).toContain('eng2 asked 31m ago: "which port?"');
    write(state + "/bell-offset.json", { offset: 0 });
    expect(guard({})).toContain('eng2 asked 31m ago: "which port?"');
  });
});
