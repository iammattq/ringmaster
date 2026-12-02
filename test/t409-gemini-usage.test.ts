// T409: Gemini's usage beside Claude's and Codex's. The collector reads `agy -p /usage` (its Gemini Models lines, in
// both the piped and the terminal form) and agy's transcripts' PLANNER_RESPONSE tokens (core/board/usage-collect.mjs);
// the server serves it as `gemini` (core/board/usage.mjs); the button draws a third ring and each agent's Session and
// Weekly bars side by side (board/src/ly1/UsageButton.tsx).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createElement } from "../board/node_modules/react";
import { renderToStaticMarkup } from "../board/node_modules/react-dom/server";
import { afterAll, describe, expect, it } from "vitest";
import { agyLimits, collector, dayScanner, findAgy, geminiLine, machine, parseAgyUsage } from "../core/board/usage-collect.mjs";
import { AGENTS, readUsage, servedUsage } from "../core/board/usage.mjs";
import { Agent, UsageView } from "../board/src/ly1/UsageButton";
import { agentsOf, parseUsage, type Usage, type UsageRecord } from "../board/src/usage";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "t409-"));
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
const put = (f: string, v: string) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, v); };

// what agy printed on the laptop, 2026-12-01: piped (as the collector runs it) and in a terminal (the brief's lines)
const PIPED = [
  "Gemini Models\tWeekly Limit Remaining\t91%\t2026-12-09T01:36:17Z",
  "Gemini Models\tFive Hour Limit Remaining\t63%\t2026-12-02T06:36:17Z",
  "Claude and GPT models\tWeekly Limit Remaining\t100%\t1970-01-01T00:00:00Z",
  "Claude and GPT models\tFive Hour Limit Remaining\t100%\t1970-01-01T00:00:00Z",
].join("\n") + "\n";
const TERMINAL = [
  "Quota:",
  "Gemini Models          Weekly Limit Remaining     92%   2026-12-08 20:36 EST",
  "Gemini Models          Five Hour Limit Remaining  68%   2026-12-02 01:36 EST",
  "Claude and GPT models  Weekly Limit Remaining     100%  1969-12-31 19:00 EST",
  "Claude and GPT models  Five Hour Limit Remaining  100%  1969-12-31 19:00 EST",
].join("\r\n") + "\r\n";

describe("parseAgyUsage", () => {
  it("reads both Gemini lines as used fractions, Session first, the other models ignored (piped form)", () => {
    expect(parseAgyUsage(PIPED)).toEqual([
      { label: "Session (5-hour)", percent: 0.37, resetsAt: "2026-12-02T06:36:17.000Z" },
      { label: "Weekly (7-day)", percent: 0.09, resetsAt: "2026-12-09T01:36:17.000Z" },
    ]);
  });
  it("reads the terminal form, the reset's zone (EST, EDT) kept in the ISO time", () => {
    const l = parseAgyUsage(TERMINAL);
    expect(l.map(x => [x.label, x.percent])).toEqual([["Session (5-hour)", 0.32], ["Weekly (7-day)", 0.08]]);
    expect(l.map(x => x.resetsAt)).toEqual(["2026-12-02T06:36:00.000Z", "2026-12-09T01:36:00.000Z"]);
    expect(parseAgyUsage("Gemini Models  Weekly Limit Remaining  50%  2026-07-01 09:00 EDT")[0].resetsAt).toBe("2026-07-01T13:00:00.000Z");
  });
  it("a listing with no Gemini lines reads as no limits", () => {
    expect(parseAgyUsage("Claude and GPT models\tWeekly Limit Remaining\t100%\t1970-01-01T00:00:00Z\n")).toEqual([]);
    expect(parseAgyUsage("")).toEqual([]);
    expect(parseAgyUsage(undefined)).toEqual([]);
  });
  it("one Gemini line alone still reads", () => {
    expect(parseAgyUsage(PIPED.split("\n")[0])).toEqual([{ label: "Weekly (7-day)", percent: 0.09, resetsAt: "2026-12-09T01:36:17.000Z" }]);
  });
});

describe("agyLimits", () => {
  const m = machine({ platform: "linux", env: {}, home: dir + "/none" });
  it("null when agy isn't installed, without running anything", async () => {
    let ran = 0;
    expect(await agyLimits(m, { find: () => null, exec: async () => { ran++; return ""; } })).toBeNull();
    expect(ran).toBe(0);
  });
  it("runs `agy -p /usage` and reads its limits", async () => {
    const calls: unknown[] = [];
    const r = await agyLimits(m, { find: () => "/bin/agy", exec: async (cmd: string, args: string[]) => { calls.push([cmd, args]); return PIPED; } });
    expect(calls).toEqual([["/bin/agy", ["-p", "/usage"]]]);
    expect(r).toMatchObject({ ok: true, limits: [{ label: "Session (5-hour)" }, { label: "Weekly (7-day)" }] });
  });
  it("says why when agy fails or prints no Gemini lines", async () => {
    expect(await agyLimits(m, { find: () => "/bin/agy", exec: async () => { throw new Error("signed out"); } })).toEqual({ ok: false, help: "agy -p /usage failed: signed out" });
    expect(await agyLimits(m, { find: () => "/bin/agy", exec: async () => "nothing\n" })).toEqual({ ok: false, help: "agy -p /usage printed no Gemini Models lines." });
  });
  it("finds agy as AGY_BIN, else on PATH or mise's shims", () => {
    expect(findAgy(machine({ platform: "linux", env: { AGY_BIN: "/x/agy" }, home: "/h" }), () => false)).toBe("/x/agy");
    expect(findAgy(machine({ platform: "linux", env: {}, home: "/h" }), (f: string) => f === "/h/.local/share/mise/shims/agy")).toBe("/h/.local/share/mise/shims/agy");
    expect(findAgy(machine({ platform: "linux", env: {}, home: "/h" }), () => false)).toBeNull();
  });
});

const NOW = new Date(2026, 11, 1, 15).getTime(); // local 2026-12-01 15:00
const at = (d: number, h = 12) => new Date(2026, 11, d, h).toISOString();
const planner = (d: number, i: number, c: number, o: number) => JSON.stringify({ step_index: 1, source: "MODEL", type: "PLANNER_RESPONSE", status: "DONE", created_at: at(d), model: "gemini", input_tokens: i, cache_read_tokens: c, output_tokens: o });

describe("Gemini's tokens by day", () => {
  it("a PLANNER_RESPONSE line counts input, cache reads and output; other lines don't", () => {
    expect(geminiLine(planner(1, 100, 1000, 10), 0)).toEqual(["2026-12-01", 1110]);
    expect(geminiLine(JSON.stringify({ type: "USER_INPUT", input_tokens: 5 }), 0)).toBeNull();
    expect(geminiLine("{ not json PLANNER_RESPONSE", 0)).toBeNull();
  });
  it("reads transcript_full.jsonl alone (agy repeats its lines in transcript.jsonl and chunks/)", async () => {
    const brain = dir + "/brain", logs = brain + "/conv1/.system_generated/logs";
    const lines = [planner(1, 100, 1000, 10), planner(0, 50, 0, 5), JSON.stringify({ type: "USER_INPUT", created_at: at(1) }), planner(-10, 9, 9, 9)].join("\n") + "\n";
    put(logs + "/transcript_full.jsonl", lines);
    put(logs + "/transcript.jsonl", lines);
    put(logs + "/chunks/transcript_full/00000000.jsonl", lines);
    const days = await dayScanner("gemini", [brain]).scan(NOW);
    expect(days.map(d => d.date)).toEqual(["2026-11-25", "2026-11-26", "2026-11-27", "2026-11-28", "2026-11-29", "2026-11-30", "2026-12-01"]);
    expect(days.map(d => d.messageCount)).toEqual([0, 0, 0, 0, 0, 55, 1110]);
  });
});

describe("the collector's Gemini record", () => {
  const home = dir + "/home";
  const m = machine({ platform: "linux", env: {}, home });
  const base = { m, find: () => null, readFile: async () => { throw new Error("ENOENT"); }, now: () => NOW, log: () => {} };
  it("no agy: no gemini record, so no ring", async () => {
    const c = collector({ ...base, findGemini: () => null });
    await c.ready(); c.stop();
    expect(c.records().gemini).toBeNull();
    expect(servedUsage(c.records(), NOW).gemini).toBeNull();
  });
  it("agy: Gemini's limits and its week of tokens, trimmed to Session and Weekly", async () => {
    put(home + "/.gemini/antigravity-cli/brain/c/.system_generated/logs/transcript_full.jsonl", planner(1, 100, 1000, 10) + "\n");
    const c = collector({ ...base, findGemini: () => "/bin/agy", exec: async () => PIPED });
    await c.ready(); c.stop();
    expect(c.records().gemini).toMatchObject({ id: "gemini", name: "Gemini", usageStatusText: "" });
    expect(c.records().gemini!.recentDays.at(-1)).toEqual({ date: "2026-12-01", messageCount: 1110 });
    const g = servedUsage(c.records(), NOW).gemini!;
    expect(g.limits).toEqual([{ title: "Session", percent: 0.37, resetsAt: "2026-12-02T06:36:17.000Z" }, { title: "Weekly", percent: 0.09, resetsAt: "2026-12-09T01:36:17.000Z" }]);
  });
  it("agy that fails before any good read: a note and the reason", async () => {
    const c = collector({ ...base, findGemini: () => "/bin/agy", exec: async () => "" });
    await c.ready(); c.stop();
    expect(c.records().gemini).toMatchObject({ usageStatusText: "Gemini limits unavailable", authHelpText: "agy -p /usage printed no Gemini Models lines.", limits: [] });
  });
});

describe("the server's and the board's gemini", () => {
  it("gemini is the third agent, read from the fixture folder", () => {
    expect(AGENTS).toEqual(["claude", "codex", "gemini"]);
    const usage = dir + "/usage";
    put(usage + "/gemini.json", JSON.stringify({ id: "gemini", name: "Gemini", updatedAt: new Date(NOW).toISOString(), limits: [{ label: "Weekly (7-day)", percent: 0.1, resetsAt: "" }], recentDays: [] }));
    expect(readUsage(usage, NOW)).toMatchObject({ claude: null, codex: null, gemini: { name: "Gemini", limits: [{ title: "Weekly", percent: 0.1 }] } });
  });
  it("parseUsage keeps gemini; agentsOf puts it third", () => {
    const r = (name: string): UsageRecord => ({ name, tier: null, note: null, updatedAt: null, limits: [], days: [] });
    const u = parseUsage({ gemini: r("Gemini"), claude: r("Claude Code"), codex: r("Codex") });
    expect(agentsOf(u).map(a => a.key)).toEqual(["claude", "codex", "gemini"]);
    expect(parseUsage({ claude: r("Claude Code"), codex: null })!.gemini).toBeNull();
  });
});

describe("the popover (markup)", () => {
  const rec = (name: string, session: number, weekly: number, extra: UsageRecord["limits"] = []): UsageRecord => ({
    name, tier: null, note: null, updatedAt: new Date(NOW - 60_000).toISOString(), days: [],
    limits: [{ title: "Session", percent: session, resetsAt: null }, { title: "Weekly", percent: weekly, resetsAt: null }, ...extra],
  });
  const html = (u: Usage) => renderToStaticMarkup(createElement(UsageView, { usage: u, now: NOW }));
  const rings = (h: string) => [...(h.match(/<span data-usage-rings[^>]*>([\s\S]*?)<\/span>/)?.[1] ?? "").matchAll(/<svg[^>]*data-tone="([a-z]+)"/g)].map(m => m[1]);

  it("three agents: three rings, Gemini's last, and in the label", () => {
    const h = html({ claude: rec("Claude Code", 0.2, 0.5), codex: rec("Codex", 0.1, 0.3), gemini: rec("Gemini", 0.37, 0.95) });
    expect(rings(h)).toEqual(["default", "default", "danger"]);
    expect(h).toContain('aria-label="Usage: Claude Code 50% of weekly, Codex 30% of weekly, Gemini 95% of weekly"');
  });
  it("no Gemini record: two rings, as before", () => {
    expect(rings(html({ claude: rec("Claude Code", 0.2, 0.5), codex: rec("Codex", 0.1, 0.3), gemini: null }))).toHaveLength(2);
    expect(rings(html({ claude: rec("Claude Code", 0.2, 0.5), codex: rec("Codex", 0.1, 0.3) }))).toHaveLength(2);
  });
  it("each agent's limits sit in a two-column grid, Session then Weekly on its first row", () => {
    const section = (r: UsageRecord) => renderToStaticMarkup(createElement(Agent, { rec: r, now: NOW }));
    for (const [r, titles] of [[rec("Gemini", 0.37, 0.09), ["Session", "Weekly"]], [rec("Claude Code", 0.2, 0.5, [{ title: "Fable Weekly", percent: 0.1, resetsAt: null }]), ["Session", "Weekly", "Fable Weekly"]]] as const) {
      const h = section(r);
      expect(h.match(/<div data-usage-limits[^>]*class="([^"]*)"/)?.[1]).toContain("grid-cols-2");
      expect([...h.matchAll(/data-usage-limit="([^"]+)"/g)].map(m => m[1])).toEqual(titles);
    }
    expect(section({ ...rec("Gemini", 0, 0), limits: [] })).not.toContain("data-usage-limits");
  });
});
