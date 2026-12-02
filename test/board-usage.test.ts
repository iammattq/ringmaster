// T184: the usage records (Omarchy's shape, from the board's own collector since T188), trimmed for the icon beside
// the bell (core/board/usage.mjs), and GET /api/usage on the board server.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "usage-test-"));
process.env.RINGMASTER_STATE_ROOT = dir + "/state";
process.env.RINGMASTER_CONFIG = dir + "/machine.json";
process.env.RINGMASTER_HARNESS = dir + "/h";
process.env.RINGMASTER_PROJECT = dir + "/none";
process.env.RINGMASTER_USAGE_DIR = dir + "/usage";
const { readUsage, servedUsage, trim, windowTitle } = await import("../core/board/usage.mjs");

const NOW = Date.parse("2026-11-25T19:00:00Z");
const usage = dir + "/usage";
const put = (f: string, v: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof v === "string" ? v : JSON.stringify(v)); };

// the real shapes (claude.json, codex.json), numbers changed
const claude = {
  activeDays: 26, authHelpText: "Run `claude auth login`.", hasLocalStats: true, id: "claude", name: "Claude Code", ready: true, schemaVersion: 1,
  limits: [
    { label: "Weekly (7-day)", percent: 0.42, resetsAt: "2026-11-27T19:59:59.621009+00:00" },
    { label: "Fable Weekly", percent: 0.11, resetsAt: "2026-11-27T19:59:59.621215+00:00", title: "Fable Weekly" },
  ],
  modelUsage: { "claude-opus-5-5": { inputTokens: 1, outputTokens: 2, cacheReadInputTokens: 3, cacheCreationInputTokens: 4 } },
  recentDays: [{ date: "2026-11-24", messageCount: 1200 }, { date: "2026-11-25", messageCount: 340 }],
  tierLabel: "Max 20x", todayPrompts: 12, todaySessions: 3, todayTotalTokens: 340, totalPrompts: 99, totalSessions: 9,
  updatedAt: "2026-11-25T18:52:37.686116+00:00", usageStatusText: "",
};
const codex = {
  schemaVersion: 1, id: "codex", name: "Codex", updatedAt: "2026-11-25T18:53:04.892049+00:00", ready: true,
  recentDays: [{ date: "2026-11-25", messageCount: 900 }],
  limits: [{ label: "5h window", percent: 0.93, resetsAt: "2026-11-25T21:15:45+00:00" }, { label: "Weekly (7-day)", percent: 0.2, resetsAt: "2026-12-02T14:42:34+00:00" }],
  tierLabel: "plus", usageStatusText: "",
};

beforeEach(() => fs.rmSync(usage, { recursive: true, force: true }));
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("readUsage", () => {
  it("trims each record to what the popover draws", () => {
    put(usage + "/claude.json", claude);
    put(usage + "/codex.json", codex);
    expect(readUsage(usage, NOW)).toEqual({
      claude: {
        name: "Claude Code", tier: "Max 20x", note: null, help: null, updatedAt: "2026-11-25T18:52:37.686Z", limitsAt: null,
        limits: [{ title: "Weekly", percent: 0.42, resetsAt: "2026-11-27T19:59:59.621Z" }, { title: "Fable Weekly", percent: 0.11, resetsAt: "2026-11-27T19:59:59.621Z" }],
        days: [{ date: "2026-11-24", tokens: 1200 }, { date: "2026-11-25", tokens: 340 }],
      },
      codex: {
        name: "Codex", tier: "plus", note: null, help: null, updatedAt: "2026-11-25T18:53:04.892Z", limitsAt: null,
        limits: [{ title: "Session", percent: 0.93, resetsAt: "2026-11-25T21:15:45.000Z" }, { title: "Weekly", percent: 0.2, resetsAt: "2026-12-02T14:42:34.000Z" }],
        days: [{ date: "2026-11-25", tokens: 900 }],
      },
      gemini: null,
    });
  });

  it("gives null for a missing, unreadable or non-record file, never an error", () => {
    expect(readUsage(usage, NOW)).toEqual({ claude: null, codex: null, gemini: null });
    put(usage + "/claude.json", "{ not json");
    put(usage + "/codex.json", "[1, 2]");
    expect(readUsage(usage, NOW)).toEqual({ claude: null, codex: null, gemini: null });
    put(usage + "/codex.json", codex);
    expect(readUsage(usage, NOW).claude).toBeNull();
    expect(readUsage(usage, NOW).codex?.name).toBe("Codex");
  });

  it("reads an expired window as 0% with no reset, as Omarchy's panel does", () => {
    put(usage + "/codex.json", { ...codex, limits: [{ label: "5h window", percent: 0.93, resetsAt: "2026-11-25T18:59:00Z" }] });
    expect(readUsage(usage, NOW).codex?.limits).toEqual([{ title: "Session", percent: 0, resetsAt: null }]);
  });

  it("takes the file's time when the record has no updatedAt", () => {
    const { updatedAt, ...bare } = claude;
    put(usage + "/claude.json", bare);
    const at = new Date("2026-11-25T18:30:00Z");
    fs.utimesSync(usage + "/claude.json", at, at);
    expect(readUsage(usage, NOW).claude?.updatedAt).toBe(at.toISOString());
  });
});

describe("servedUsage", () => {
  it("trims the collector's records, null for an agent it has none for yet", () => {
    expect(servedUsage({ claude, codex: null }, NOW)).toEqual({ claude: readUsageOf(claude), codex: null, gemini: null });
    expect(servedUsage(undefined, NOW)).toEqual({ claude: null, codex: null, gemini: null });
  });
  it("never reads Omarchy's folder: no fixture folder set means no files read", () => {
    expect(readUsage("", NOW)).toEqual({ claude: null, codex: null, gemini: null });
  });
});
const readUsageOf = (rec: unknown) => trim(rec, { now: NOW });

describe("trim", () => {
  it("drops a limit with no percent, keeps a reset-less one, and passes the collector's status note", () => {
    expect(trim({ id: "x", limits: [{ label: "Weekly" }, { label: "Session", percent: null }, { label: "5h", percent: "0.4" }, { label: "Monthly", percent: 0.5 }], usageStatusText: "Signed out" }, { now: NOW })).toEqual({
      name: "x", tier: null, note: "Signed out", help: null, updatedAt: null, limitsAt: null, limits: [{ title: "Monthly", percent: 0.5, resetsAt: null }], days: [],
    });
  });
  it("says why the limits are missing or old (T203): the help beside a note, else the last failed probe's reason", () => {
    const rate = "Anthropic's usage endpoint is rate limiting checks right now.";
    expect(trim({ id: "claude", usageStatusText: "Claude limits unavailable", authHelpText: rate, probeError: rate }, { now: NOW })?.help).toBe(rate);
    const kept = trim({ id: "claude", usageStatusText: "", authHelpText: "Run `claude auth login`.", probeError: rate, limitsUpdatedAt: "2026-11-25T18:00:00Z",
      limits: [{ label: "Weekly (7-day)", percent: 0.4 }] }, { now: NOW });
    expect(kept).toMatchObject({ note: null, help: rate, limitsAt: "2026-11-25T18:00:00.000Z" });
    // a good probe: the standing login help isn't a reason
    expect(trim({ id: "claude", usageStatusText: "", authHelpText: "Run `claude auth login`.", probeError: "" }, { now: NOW })?.help).toBeNull();
  });
  it("caps a percent over 1 at full", () => {
    expect(trim({ id: "x", limits: [{ label: "Weekly", percent: 1.3 }] }, { now: NOW })?.limits).toEqual([{ title: "Weekly", percent: 1, resetsAt: null }]);
  });
  it("names windows as Omarchy does", () => {
    expect(["Weekly (7-day)", "5h window", "30-day", "Session", "Credits (beta)", ""].map(windowTitle)).toEqual(["Weekly", "Session", "Weekly", "Session", "Credits", "Limit"]);
  });
});

describe("GET /api/usage", () => {
  it("answers both agents from the usage folder, null for a missing one", async () => {
    put(dir + "/machine.json", { projects: [] });
    put(usage + "/claude.json", claude);
    const { start } = await import("../core/board/server.mjs");
    const s = await start({ port: 0, dist: dir + "/dist", senders: [] });
    try {
      const r = await fetch(`http://localhost:${s.port}/api/usage`);
      expect(r.status).toBe(200);
      const body = await r.json();
      expect(body.codex).toBeNull();
      expect(body.claude).toMatchObject({ name: "Claude Code", tier: "Max 20x" });
      // another site can't read it
      expect((await fetch(`http://localhost:${s.port}/api/usage`, { headers: { origin: "https://evil.example" } })).status).toBe(403);
    } finally { await s.close(); }
  });

  it("with no fixture folder, answers the collector's cache at once and stops it on close", async () => {
    put(dir + "/machine.json", { projects: [] });
    const { start } = await import("../core/board/server.mjs");
    let stopped = 0;
    const usageStub = { records: () => ({ claude: null, codex }), stop: () => { stopped++; } };
    delete process.env.RINGMASTER_USAGE_DIR;
    const s = await start({ port: 0, dist: dir + "/dist", senders: [], usage: usageStub });
    try {
      const body = await (await fetch(`http://localhost:${s.port}/api/usage`)).json();
      expect(body.claude).toBeNull();
      expect(body.codex).toMatchObject({ name: "Codex", tier: "plus" });
    } finally { await s.close(); process.env.RINGMASTER_USAGE_DIR = usage; }
    expect(stopped).toBe(1);
  });
});
