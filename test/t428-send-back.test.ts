// T428 (D-donefix, D-T428scope): the parts of "stop members going quiet after a send-back" that are pure functions or one
// command: `ringmaster done` refuses a member (core/done.mjs memberRefusal) and the tool guard refuses it in a member's
// Bash (core/tool-guard.mjs memberDone); `done --drop` removes one line; no passed-PR alarm for work back with its member
// (core/pr.mjs stuckPrItems); the agent label comes from the member's current run (core/agy-member.mjs agyOf).
// The registry, the SessionStart hook, PROMPT and reply's liveness are in sessions.test.ts and slot-team.test.ts.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import { describe, expect, it } from "vitest";
// @ts-ignore
import { dropDone, memberRefusal } from "../core/done.mjs";
// @ts-ignore
import { backTimes, sentBackBranches, stuckPrItems } from "../core/pr.mjs";
// @ts-ignore
import { memberDone } from "../core/tool-guard.mjs";
import { CORE, PM, data, env, read, repo, state, write } from "./helpers/harness";

describe("ringmaster done is the PM's (T428 part 5)", () => {
  const done = (args: string[], extra: Record<string, string> = {}, cwd = repo) => spawnSync("node", [CORE + "/done.mjs", ...args], { env: env(extra), encoding: "utf8", cwd });
  const lines = () => read(data("team-status.json")).done;

  it("memberRefusal: a member's session or a team worktree refuses; the PM's session never does", () => {
    const team = "/p/proj-team";
    expect(memberRefusal({ RINGMASTER_SLOT: "eng1" }, "/p/proj", team)).toContain("report.sh done");
    expect(memberRefusal({ RINGMASTER_AGY_NAME: "eng2" }, "/p/proj", team)).toContain("eng2 is a member");
    expect(memberRefusal({}, "/p/proj-team/eng3/core", team)).toContain("eng3 is a member");
    expect(memberRefusal({}, "/p/proj", team)).toBe("");
    expect(memberRefusal({}, "/p/proj-team2/x", team)).toBe("");
    expect(memberRefusal({ RINGMASTER_PM: "1", RINGMASTER_SLOT: "eng1" }, "/p/proj-team/eng1", team)).toBe("");
  });

  it("the command refuses a member and writes nothing; the PM's runs", () => {
    const r = done(["--fix", "--area", "harness", "a member's line"], { RINGMASTER_SLOT: "eng1" });
    expect([r.status, r.stderr]).toEqual([1, expect.stringContaining("report.sh done")]);
    fs.mkdirSync(repo + "-team/eng1", { recursive: true });
    expect(done(["--fix", "--area", "harness", "from its worktree"], {}, repo + "-team/eng1").status).toBe(1);
    expect(lines()).toEqual([]);
    expect(done(["--help"], { RINGMASTER_SLOT: "eng1" }).status).toBe(0);
    // help mixed into a real command prints the usage and runs nothing, for a member or the PM
    for (const args of [["--fix", "x", "--help"], ["-h", "--fix", "y"]]) for (const who of [{ RINGMASTER_SLOT: "eng1" }, PM]) {
      const h = done(args, who);
      expect([h.status, h.stdout], args.join(" ")).toEqual([0, expect.stringContaining("usage: ringmaster done")]);
    }
    expect(lines()).toEqual([]);
    const pm = done(["--fix", "--area", "harness", "the PM's line"], PM);
    expect(pm.status, pm.stderr).toBe(0);
    expect(lines()).toHaveLength(1);
  });

  it("dropDone: by number (1 = newest), exact text, or a unique part; its card number goes with it", () => {
    const board = () => ({ done: ["Fix: newest", "T420: image cards keep your reference", "Fix: T421: round 1 fixes landed at b9a47a12", "Fix: T421 older"] });
    let b = board(); const ids: Record<string, string> = { "T420: image cards keep your reference": "F9" };
    expect(dropDone(b, "2", ids)).toBe("T420: image cards keep your reference");
    expect(ids).toEqual({});
    expect(b.done).toHaveLength(3);
    b = board();
    expect(dropDone(b, "round 1 fixes")).toBe("Fix: T421: round 1 fixes landed at b9a47a12");
    expect(() => dropDone(board(), "T421")).toThrow(/2 done lines contain "T421": 3\. .*4\. /);
    expect(() => dropDone(board(), "nothing like it")).toThrow(/no done line/);
    expect(() => dropDone(board(), "9")).toThrow(/no done line 9/);
    expect(() => dropDone(board(), " ")).toThrow(/name the line/);
  });

  it("done --drop lists the lines numbered, drops the one named, and refuses a member", () => {
    write(data("team-status.json"), { updated: "x", people: [], done: ["Fix: newest", "T420: image cards", "Fix: T421: round 1"] });
    write(data("board-ids.json"), { done: { "T420: image cards": "F9", "Fix: newest": "F10" } });
    expect(done(["--drop"], PM).stdout).toBe("1. Fix: newest\n2. T420: image cards\n3. Fix: T421: round 1\n");
    expect(done(["--drop", "2"], { RINGMASTER_SLOT: "eng1" }).status).toBe(1);
    // `--drop -h` is help, not a drop of a line containing "-h"
    expect(done(["--drop", "-h"], PM).stdout).toContain("usage: ringmaster done");
    expect(lines()).toHaveLength(3);
    const r = done(["--drop", "2"], PM);
    expect(r.stdout).toContain("Dropped: T420: image cards");
    expect(lines()).toEqual(["Fix: newest", "Fix: T421: round 1"]);
    expect(read(data("board-ids.json")).done).toEqual({ "Fix: newest": "F10" });
    expect(done(["--drop", "T421: round"], PM).status).toBe(0);
    expect(lines()).toEqual(["Fix: newest"]);
    const no = done(["--drop", "zzz"], PM);
    expect([no.status, no.stderr]).toEqual([1, expect.stringContaining("nothing removed")]);
  });
});

describe("the tool guard refuses ringmaster done in a member's Bash (T428 part 5)", () => {
  const hook = (command: string, extra: Record<string, string> = {}, cwd = repo + "-team/eng1") => {
    const out = execFileSync("node", [CORE + "/tool-guard.mjs"], { input: JSON.stringify({ hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command }, cwd }), env: env({ RINGMASTER_PC: "pc", ...extra }), encoding: "utf8" });
    return out ? (JSON.parse(out).hookSpecificOutput.permissionDecisionReason as string) : "";
  };

  it("memberDone: the command run, by name or by its script; not its help, not text that only names it", () => {
    for (const c of ["ringmaster done --fix 'x'", "ringmaster done --drop -h", "ringmaster done --fix 'x' --help", "ringmaster done --help; ringmaster done --fix y", "ringmaster done --fix y 2>&1 | tail", "cd /a && ringmaster done --feature 'y'", "~/.local/share/ringmaster/current/bin/ringmaster done 'z'", "node ~/.local/share/ringmaster/current/core/done.mjs --fix x", "(ringmaster done --drop 2)"]) expect(memberDone(c), c).toBe(true);
    for (const c of ["ringmaster done --help", "ringmaster done -h && ls", "ringmaster done --help 2>&1 | head -20", "ringmaster done --help > /tmp/u", "node core/done.mjs --help", "ringmaster doneness", "git commit -m 'never run ringmaster done'", "echo \"ringmaster done is the PM's\"", "grep -n 'ringmaster done' core/done.mjs", "report.sh done 'landed'", "ringmaster reply --back eng1 x"]) expect(memberDone(c), c).toBe(false);
  });

  it("denies it for a member (its worktree or its slot), lets the PM run it", () => {
    expect(hook("ringmaster done --fix 'x'")).toContain("report.sh done");
    expect(hook("ringmaster done --fix 'x'", { RINGMASTER_SLOT: "eng1" }, repo)).toContain("report.sh done");
    // no member marker at all (a PM session opened without RINGMASTER_PM): not refused on a guess
    expect(hook("ringmaster done --fix 'x'", {}, repo)).toBe("");
    expect(hook("ringmaster done --fix 'x'", PM)).toBe("");
    expect(hook("report.sh done 'x'")).toBe("");
  });
});

describe("no passed-PR alarm for work back with its member (T428 part 6)", () => {
  const T0 = Date.parse("2026-12-04T10:00:00Z"), min = (n: number) => T0 + n * 60_000, iso = (t: number) => new Date(t).toISOString();
  const BR = "t420-image-rules";
  const prs = { [BR]: { number: 7, url: "u", head: "abc123", codes: ["T420"], state: "open", checks: { state: "pass", failed: [], pending: [], at: iso(T0), head: "abc123", passedAt: iso(T0) } } };
  const q = { decide: [], look: [], run: [] };

  it("skips a branch whose card reads Building, or one sent back at or after its passed head was made", () => {
    expect(stuckPrItems(prs, q, min(40))).toHaveLength(1);
    expect(stuckPrItems(prs, q, min(40), { building: new Set([BR]) })).toEqual([]);
    const headAt = () => min(-5);
    expect(stuckPrItems(prs, q, min(40), { backAt: { [BR]: min(-1) }, headAt })).toEqual([]);
    // sent back before this head: the new head is finished work again
    expect(stuckPrItems(prs, q, min(40), { backAt: { [BR]: min(-10) }, headAt })).toHaveLength(1);
    // the head's time unknown: the send-back alone doesn't hold it
    expect(stuckPrItems(prs, q, min(40), { backAt: { [BR]: min(-1) } })).toHaveLength(1);
  });

  it("sentBackBranches: a send-back after the latest done, with no done or rebase since", () => {
    const done = (branch: string) => ({ kind: "done", branch }), back = { kind: "answer", back: true }, answer = { kind: "answer" };
    expect([...sentBackBranches({ eng1: [done("a"), back], eng2: [done("b"), back, done("b")], eng3: [done("c"), answer], eng4: [back], eng5: [done("e"), back, { kind: "rebased" }] })]).toEqual(["a"]);
  });

  it("backTimes: each branch's latest send-back from the metrics events", () => {
    expect(backTimes([{ kind: "back", branch: "a", at: iso(min(1)) }, { kind: "back", branch: "a", at: iso(min(3)) }, { kind: "back", branch: "a", at: iso(min(2)) }, { kind: "answer", branch: "b", at: iso(min(1)) }, { kind: "back", branch: null, at: iso(min(1)) }])).toEqual({ a: min(3) });
  });
});

describe("the agent label is the current run's (T428 part 7)", () => {
  const agyOf = () => JSON.parse(execFileSync("node", ["--input-type=module", "-e", `const m = await import(${JSON.stringify(CORE + "/agy-member.mjs")}); console.log(JSON.stringify(m.agyOf("eng1")))`], { env: env(), encoding: "utf8" }));
  const registry = (members: object[], history: object[], last: object) => write(state + "/sessions.json", { members, history: { eng1: history }, last: { eng1: last } });
  const run = (cmd: string[]) => write(state + "/slots/eng1.run.json", { cmd, branch: "feature/a", model: "gemini-x", cwd: "/x" });
  const agyOld = { session: "g-old", branch: "feature/old", task: "O", agent: "agy", model: "gemini-y" };
  const slotOn = (branch: string) => [{ name: "eng1", unit: "u", tree: repo + "-team/eng1", slot: true, branch, task: "T" }];

  it("a Claude run is never agy, whatever `last` holds; an agy run is, with its branch's conversation", () => {
    registry(slotOn("feature/a"), [agyOld, { session: "c-a", branch: "feature/a", task: "A" }], agyOld);
    run(["claude", "--resume", "c-a"]);
    expect(agyOf()).toBeNull();
    registry(slotOn("feature/a"), [agyOld, { session: "g-a", branch: "feature/a", task: "A", agent: "agy" }], agyOld);
    run(["node", "/h/current/core/agy-member.mjs", "run"]);
    expect(agyOf()).toMatchObject({ conversation: "g-a", model: "gemini-x" });
    expect(agyOf().transcript).toContain("g-a");
    // an agy run whose conversation isn't recorded yet still reads as agy
    registry(slotOn("feature/a"), [agyOld], agyOld);
    expect(agyOf()).toEqual({ conversation: "", transcript: "", model: "gemini-x" });
  });

  it("between runs, the slot entry's branch decides", () => {
    registry(slotOn("feature/a"), [agyOld, { session: "c-a", branch: "feature/a", task: "A" }], agyOld);
    expect(agyOf()).toBeNull();
    registry(slotOn("feature/old"), [agyOld], agyOld);
    expect(agyOf()).toMatchObject({ conversation: "g-old", model: "gemini-y" });
    registry([], [agyOld], agyOld);
    expect(agyOf()).toBeNull();
  });
});
