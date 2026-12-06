// T466: every good limits reading (Claude, Codex, Gemini) is appended once to usage-history.jsonl, next to the Claude
// cache; an unchanged reading, a failed probe or a write error adds nothing, and the board's records stay as they were.
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { appendHistory, collector, historyReading, lastHistory, machine, usageHistoryFile } from "../core/board/usage-collect.mjs";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "usage-history-"));
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
const fresh = () => fs.mkdtempSync(path.join(dir, "h-")) + "/state/usage-history.jsonl";
const lines = (f: string) => (fs.existsSync(f) ? fs.readFileSync(f, "utf8").trim().split("\n").filter(Boolean).map(l => JSON.parse(l)) : []);

const NOW = Date.parse("2026-12-05T12:00:00Z");
const week = (percent: number, resetsAt = "2026-12-09T00:00:00.000Z") => ({ label: "Weekly (7-day)", percent, resetsAt });
const session = (percent: number) => ({ label: "Session (5-hour)", percent, resetsAt: "2026-12-05T15:00:00.000Z" });

describe("appendHistory", () => {
  it("lives next to the Claude cache in the machine's state folder", () => {
    expect(usageHistoryFile({ RINGMASTER_STATE_ROOT: "/s" })).toBe("/s/usage-history.jsonl");
  });

  it("writes the first reading, with its time, agent, plan and windows", () => {
    const f = fresh();
    const r = appendHistory(f, "claude", historyReading([session(0.37), week(0.7)], "Max 20x"), null, { at: NOW });
    expect(lines(f)).toEqual([{ at: "2026-12-05T12:00:00.000Z", agent: "claude", plan: "Max 20x", limits: [
      { name: "Session (5-hour)", percent: 0.37, resetsAt: "2026-12-05T15:00:00.000Z" },
      { name: "Weekly (7-day)", percent: 0.7, resetsAt: "2026-12-09T00:00:00.000Z" },
    ] }]);
    expect(r).toEqual(lines(f)[0]);
  });

  it("skips a reading identical to the agent's newest line, even from a new board (no prev); another agent's doesn't count", () => {
    const f = fresh();
    const prev = appendHistory(f, "claude", historyReading([week(0.5)], "Pro"), null, { at: NOW });
    expect(appendHistory(f, "claude", historyReading([week(0.5)], "Pro"), prev, { at: NOW + 1 })).toEqual(prev);
    appendHistory(f, "codex", historyReading([week(0.2)], "plus"), null, { at: NOW + 2 });
    appendHistory(f, "claude", historyReading([week(0.5)], "Pro"), null, { at: NOW + 3 }); // a restarted board
    expect(lines(f).map(l => l.agent)).toEqual(["claude", "codex"]);
  });

  it("writes a changed percent, and a changed reset", () => {
    const f = fresh();
    appendHistory(f, "gemini", historyReading([week(0.5)]), null, { at: NOW });
    appendHistory(f, "gemini", historyReading([week(0.51)]), null, { at: NOW + 1 });
    appendHistory(f, "gemini", historyReading([week(0.51, "2026-12-16T00:00:00.000Z")]), null, { at: NOW + 2 });
    expect(lines(f).map(l => [l.limits[0].percent, l.limits[0].resetsAt])).toEqual([[0.5, "2026-12-09T00:00:00.000Z"], [0.51, "2026-12-09T00:00:00.000Z"], [0.51, "2026-12-16T00:00:00.000Z"]]);
    expect(lines(f)[0]).not.toHaveProperty("plan");
  });

  it("finds the agent's newest line in a long file's tail; nothing for an empty reading", () => {
    const f = fresh();
    appendHistory(f, "claude", historyReading([week(0.1)]), null, { at: NOW });
    fs.appendFileSync(f, "not json\n");
    for (let i = 0; i < 400; i++) fs.appendFileSync(f, JSON.stringify({ at: "x", agent: "codex", limits: [{ name: "Weekly (7-day)", percent: i / 1000, resetsAt: "" }] }) + "\n");
    expect(lastHistory(f, "codex")!.limits[0].percent).toBe(0.399);
    expect(lastHistory(f, "claude")!.limits[0].percent).toBe(0.1);
    expect(lastHistory(f + ".none", "claude")).toBeNull();
    expect(appendHistory(f, "claude", historyReading([]), null)).toBeNull();
    expect(appendHistory(null, "claude", historyReading([week(1)]), null)).toBeNull();
  });

  it("a write error is logged and swallowed", () => {
    const blocker = fs.mkdtempSync(path.join(dir, "b-")) + "/file";
    fs.writeFileSync(blocker, "");
    const log = vi.fn();
    expect(() => appendHistory(blocker + "/usage-history.jsonl", "claude", historyReading([week(0.1)]), null, { log })).not.toThrow();
    expect(log).toHaveBeenCalledTimes(1);
    expect(log.mock.calls[0][0]).toMatch(/couldn't record claude's limits/);
  });
});

/** A stand-in `codex app-server` answering with one weekly window at `used` percent. */
function fakeCodex(used: number) {
  return vi.fn(() => {
    const child = Object.assign(new EventEmitter(), { pid: 1, stdout: new EventEmitter(), stdin: new EventEmitter() as EventEmitter & { write: (s: string) => boolean }, kill: () => true });
    child.stdin.write = (s: string) => {
      for (const l of s.split("\n").filter(Boolean)) {
        const msg = JSON.parse(l);
        const result = msg.method === "initialize" ? {} : msg.method === "account/read" ? { account: { planType: "plus" } }
          : msg.method === "account/rateLimits/read" ? { rateLimits: { secondary: { usedPercent: used, windowDurationMins: 10080, resetsAt: 1796222554 } } } : undefined;
        if (result) setTimeout(() => child.stdout.emit("data", Buffer.from(JSON.stringify({ id: msg.id, result }) + "\n")), 1);
      }
      return true;
    };
    return child;
  });
}
const login = JSON.stringify({ claudeAiOauth: { accessToken: "tok-secret", expiresAt: NOW + 3_600_000, rateLimitTier: "default_claude_max_20x", subscriptionType: "max" } });
const answer = (body: unknown, status = 200) => ({ ok: status < 300, status, headers: new Headers(), json: async () => body }) as unknown as Response;
const usagePayload = { five_hour: { utilization: 37, resets_at: "2026-12-05T15:00:00Z" }, seven_day: { utilization: 70, resets_at: "2026-12-09T00:00:00Z" } };
const AGY = "Gemini Models\tWeekly Limit Remaining\t91%\t2026-12-09T01:36:17Z\nGemini Models\tFive Hour Limit Remaining\t63%\t2026-12-05T16:36:17Z\n";

describe("the collector's history", () => {
  const m = machine({ platform: "linux", env: {}, home: dir + "/empty-home" });
  const base = { m, now: () => NOW, log: () => {}, readFile: async () => login, find: () => "/bin/codex", findGemini: () => "/bin/agy" };

  it("each good probe appends one line per agent, next to the cache; a second board with the same readings adds nothing", async () => {
    const cacheFile = path.dirname(fresh()) + "/usage-claude.json";
    const file = path.join(path.dirname(cacheFile), "usage-history.jsonl");
    const go = async (t: number) => {
      const c = collector({ ...base, now: () => t, cacheFile, fetch: async () => answer(usagePayload), spawn: fakeCodex(21) as never, exec: async () => AGY });
      await c.ready(); c.stop();
      return c;
    };
    const a = await go(NOW);
    expect(lines(file).map(l => l.agent).sort()).toEqual(["claude", "codex", "gemini"]);
    const byAgent = Object.fromEntries(lines(file).map(l => [l.agent, l]));
    expect(byAgent.claude).toEqual({ at: new Date(NOW).toISOString(), agent: "claude", plan: "Max 20x", limits: [
      { name: "Session (5-hour)", percent: 0.37, resetsAt: "2026-12-05T15:00:00.000Z" }, { name: "Weekly (7-day)", percent: 0.7, resetsAt: "2026-12-09T00:00:00.000Z" }] });
    expect(byAgent.codex).toMatchObject({ plan: "plus", limits: [{ name: "Weekly (7-day)", percent: 0.21 }] });
    expect(byAgent.gemini).toMatchObject({ limits: [{ name: "Session (5-hour)", percent: 0.37 }, { name: "Weekly (7-day)", percent: 0.09 }] });
    expect(byAgent.gemini).not.toHaveProperty("plan");
    expect(fs.readFileSync(file, "utf8")).not.toContain("tok-secret");
    // the board's records are as they were
    expect(a.records().claude!.limits).toEqual([{ label: "Session (5-hour)", percent: 0.37, resetsAt: "2026-12-05T15:00:00.000Z" }, { label: "Weekly (7-day)", percent: 0.7, resetsAt: "2026-12-09T00:00:00.000Z" }]);
    await go(NOW + 600_000); // a board started after the cached limits went stale: it probes all three again
    expect(lines(file)).toHaveLength(3);
  });

  it("a failed probe writes nothing", async () => {
    const historyFile = fresh();
    const c = collector({ ...base, historyFile, fetch: async () => answer({}, 500), spawn: fakeCodex(NaN) as never, find: () => null, exec: async () => "" });
    await c.ready(); c.stop();
    expect(c.records().claude).toMatchObject({ usageStatusText: "Claude limits unavailable" });
    expect(fs.existsSync(historyFile)).toBe(false);
  });

  it("a write error is logged once per agent and the board goes on", async () => {
    const blocker = fs.mkdtempSync(path.join(dir, "b-")) + "/file";
    fs.writeFileSync(blocker, "");
    const log = vi.fn();
    const c = collector({ ...base, log, historyFile: blocker + "/usage-history.jsonl", fetch: async () => answer(usagePayload), spawn: fakeCodex(21) as never, exec: async () => AGY });
    await c.ready(); c.stop();
    expect(log.mock.calls.filter(([s]) => /usage couldn't record/.test(s)).map(([s]) => s.match(/record (\w+)'s/)[1]).sort()).toEqual(["claude", "codex", "gemini"]);
    expect(c.records().claude!.limits).toHaveLength(2);
    expect(c.records().gemini!.limits).toHaveLength(2);
  });
});
