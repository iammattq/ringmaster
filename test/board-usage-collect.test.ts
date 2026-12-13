// T188: the board server's own usage collector (core/board/usage-collect.mjs): Claude's limits from Anthropic's endpoint
// with Claude Code's login (a file on Linux and Windows, the Keychain on macOS), Codex's over `codex app-server`, and
// both agents' tokens by day from their transcripts. The platform, paths, Keychain call, fetch and spawn are injected.
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import {
  claudeCacheFile, claudeLimits, codexLimits, collector, dayScanner, findCodex, machine, parseClaudeLimits, planLabel, readClaudeCache, readClaudeLogin, recentDates, retryAfter, USAGE_ENDPOINT,
} from "../core/board/usage-collect.mjs";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "usage-collect-"));
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
const put = (f: string, v: string) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, v); };
const jsonl = (lines: unknown[]) => lines.map(l => JSON.stringify(l)).join("\n") + "\n";

const NOW = new Date(2026, 10, 25, 15).getTime(); // local 2026-11-25 15:00
const at = (d: number, h = 12) => new Date(2026, 10, d, h).toISOString(); // a local day's hour, as an ISO stamp
const login = (o: Record<string, unknown> = {}) => JSON.stringify({ claudeAiOauth: { accessToken: "tok-secret", expiresAt: NOW + 3_600_000, rateLimitTier: "default_claude_max_20x", subscriptionType: "max", ...o } });
const usagePayload = {
  five_hour: { utilization: 37.0, resets_at: "2026-11-25T18:00:00Z" },
  seven_day: { utilization: 70.0, resets_at: "2026-11-27T20:00:00.216+00:00" },
  limits: [
    { kind: "weekly_scoped", percent: 13, resets_at: "2026-11-27T20:00:00Z", scope: { model: { display_name: "Fable", id: "claude-fable-5-2" } } },
    { kind: "weekly_scoped", percent: 13, scope: { model: { display_name: "Fable" } } },
    { kind: "weekly", percent: 70 },
  ],
};
const answer = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  ({ ok: status < 300, status, headers: new Headers(headers), json: async () => body }) as unknown as Response;

describe("Claude's login, per platform", () => {
  it("Linux: <home>/.claude/.credentials.json, or CLAUDE_CONFIG_DIR's", async () => {
    const readFile = vi.fn(async () => login());
    expect(await readClaudeLogin(machine({ platform: "linux", env: {}, home: "/home/u" }), { readFile })).toEqual({ token: "tok-secret", expiresAt: NOW + 3_600_000, plan: "Max 20x" });
    expect(readFile).toHaveBeenCalledWith("/home/u/.claude/.credentials.json");
    await readClaudeLogin(machine({ platform: "linux", env: { CLAUDE_CONFIG_DIR: "/cfg" }, home: "/home/u" }), { readFile });
    expect(readFile).toHaveBeenLastCalledWith("/cfg/.credentials.json");
  });

  it("Windows: %USERPROFILE%\\.claude\\.credentials.json", async () => {
    const readFile = vi.fn(async () => login({ rateLimitTier: "", subscriptionType: "pro" }));
    const m = machine({ platform: "win32", env: { USERPROFILE: "C:\\Users\\dee" } });
    expect((await readClaudeLogin(m, { readFile }))?.plan).toBe("Pro");
    expect(readFile).toHaveBeenCalledWith("C:\\Users\\dee\\.claude\\.credentials.json");
  });

  it("macOS: the Keychain item through `security find-generic-password`, the file when the Keychain has none", async () => {
    const exec = vi.fn(async () => login() + "\n");
    const readFile = vi.fn(async () => { throw new Error("ENOENT"); });
    const m = machine({ platform: "darwin", env: {}, home: "/Users/dee" });
    expect((await readClaudeLogin(m, { exec, readFile }))?.token).toBe("tok-secret");
    expect(exec).toHaveBeenCalledWith("security", ["find-generic-password", "-s", "Claude Code-credentials", "-w"]);
    expect(readFile).not.toHaveBeenCalled();
    const noItem = vi.fn(async () => { throw new Error("security: SecKeychainSearchCopyNext: The specified item could not be found"); });
    const file = vi.fn(async () => login({ accessToken: "from-file" }));
    expect((await readClaudeLogin(m, { exec: noItem, readFile: file }))?.token).toBe("from-file");
    expect(file).toHaveBeenCalledWith("/Users/dee/.claude/.credentials.json");
  });

  it("is null with no login anywhere, or one that isn't Claude Code's", async () => {
    const m = machine({ platform: "linux", env: {}, home: "/h" });
    expect(await readClaudeLogin(m, { readFile: async () => { throw new Error("ENOENT"); } })).toBeNull();
    expect(await readClaudeLogin(m, { readFile: async () => "{ nope" })).toBeNull();
    expect(await readClaudeLogin(m, { readFile: async () => JSON.stringify({ other: 1 }) })).toBeNull();
  });

  it("names the plan", () => {
    expect([planLabel("default_claude_max_5x", "max"), planLabel("", "team"), planLabel("", "")]).toEqual(["Max 5x", "Team", ""]);
  });
});

describe("Claude's limits", () => {
  it("asks Anthropic's endpoint with the login and reads the windows as Omarchy does", async () => {
    const fetch = vi.fn(async () => answer(usagePayload));
    const r = await claudeLimits({ token: "tok-secret" }, { fetch });
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(USAGE_ENDPOINT);
    expect(init.headers).toEqual({ Authorization: "Bearer tok-secret", "anthropic-beta": "oauth-2025-04-20", Accept: "application/json" });
    expect(r).toEqual({ ok: true, limits: [
      { label: "Session (5-hour)", percent: 0.37, resetsAt: "2026-11-25T18:00:00.000Z" },
      { label: "Weekly (7-day)", percent: 0.7, resetsAt: "2026-11-27T20:00:00.216Z" },
      { label: "Fable Weekly", title: "Fable Weekly", percent: 0.13, resetsAt: "2026-11-27T20:00:00.000Z" },
    ] });
  });

  it("reads fractions when no value reaches 1, prefers the OAuth apps' week, caps at full", () => {
    expect(parseClaudeLimits({ five_hour: { utilization: 0.5 }, seven_day: { utilization: 0.1 }, seven_day_oauth_apps: { utilization: 0.2 } }))
      .toEqual([{ label: "Session (5-hour)", percent: 0.5, resetsAt: "" }, { label: "Weekly (7-day)", percent: 0.2, resetsAt: "" }]);
    expect(parseClaudeLimits({ five_hour: { utilization: 1.0 }, seven_day: { utilization: 130 } }).map(l => l.percent)).toEqual([0.01, 1]);
  });

  it("says why when the endpoint refuses, rate-limits, can't be reached or gives no limits", async () => {
    expect(await claudeLimits({ token: "t" }, { fetch: async () => answer({}, 401) })).toEqual({ ok: false, retryAfterMs: 0, help: "Anthropic's usage endpoint returned status 401." });
    expect(await claudeLimits({ token: "t" }, { fetch: async () => answer({}, 429, { "retry-after": "30" }) })).toMatchObject({ retryAfterMs: 30_000, help: expect.stringContaining("retry after 30s") });
    expect((await claudeLimits({ token: "t" }, { fetch: async () => { throw new TypeError("fetch failed"); } })).help).toContain("Couldn't reach");
    expect((await claudeLimits({ token: "t" }, { fetch: async () => answer({}) })).help).toContain("no limits");
  });

  it("gives up after its timeout", async () => {
    const hang = (_u: string, init: RequestInit) => new Promise<Response>((_, reject) => init.signal!.addEventListener("abort", () => reject(init.signal!.reason)));
    const r = await claudeLimits({ token: "t" }, { fetch: hang as never, timeoutMs: 20 });
    expect(r).toMatchObject({ ok: false });
  });
});

/** A stand-in `codex app-server`: answers each request line with `reply(msg)` (undefined: silence). */
function fakeCodex(reply: (msg: { id?: number; method: string }) => unknown) {
  const calls: { cmd: string; args: string[]; opts: Record<string, unknown> }[] = [];
  const children: (EventEmitter & { killed: boolean; pid: number })[] = [];
  const spawn = vi.fn((cmd: string, args: string[], opts: Record<string, unknown>) => {
    calls.push({ cmd, args, opts });
    const child = Object.assign(new EventEmitter(), { killed: false, pid: 4242, stdout: new EventEmitter(), stdin: new EventEmitter() as EventEmitter & { write: (s: string) => boolean }, kill: () => { child.killed = true; return true; } });
    if (cmd === "taskkill") return child;
    child.stdin.write = (s: string) => {
      for (const l of s.split("\n").filter(Boolean)) {
        const r = reply(JSON.parse(l));
        if (r !== undefined) setTimeout(() => child.stdout.emit("data", Buffer.from(JSON.stringify(r) + "\n")), 1);
      }
      return true;
    };
    children.push(child);
    return child;
  });
  return { spawn, calls, children };
}
const healthy = (msg: { id?: number; method: string }) => {
  if (msg.method === "initialize") return { id: msg.id, result: { userAgent: "x" } };
  if (msg.method === "account/read") return { id: msg.id, result: { account: { type: "chatgpt", planType: "plus" } } };
  if (msg.method === "account/rateLimits/read") return { id: msg.id, result: { rateLimits: { primary: { usedPercent: 21, windowDurationMins: 300, resetsAt: 1795648545 }, secondary: { usedPercent: 9, windowDurationMins: 10080, resetsAt: 1796222554 } } } };
  return undefined;
};

describe("Codex's limits", () => {
  it("finds codex on PATH, or where npm and mise put it; codex.cmd on Windows, with Path's semicolons", () => {
    const linux = machine({ platform: "linux", env: { PATH: "/usr/bin:/opt/x" }, home: "/home/u" });
    expect(findCodex(linux, (f: string) => f === "/opt/x/codex")).toBe("/opt/x/codex");
    expect(findCodex(linux, (f: string) => f === "/home/u/.local/share/mise/shims/codex")).toBe("/home/u/.local/share/mise/shims/codex");
    expect(findCodex(linux, () => false)).toBeNull();
    const win = machine({ platform: "win32", env: { Path: "C:\\Windows;C:\\Users\\dee\\AppData\\Roaming\\npm", USERPROFILE: "C:\\Users\\dee" } });
    expect(findCodex(win, (f: string) => f === "C:\\Users\\dee\\AppData\\Roaming\\npm\\codex.cmd")).toBe("C:\\Users\\dee\\AppData\\Roaming\\npm\\codex.cmd");
  });

  it("initializes, reads the account and the limits, then kills the child", async () => {
    const { spawn, calls, children } = fakeCodex(healthy);
    const m = machine({ platform: "linux", env: {}, home: "/h" });
    const r = await codexLimits(m, { spawn, find: () => "/bin/codex" });
    expect(r).toEqual({ ok: true, plan: "plus", limits: [
      { label: "5h window", percent: 0.21, resetsAt: new Date(1795648545000).toISOString() },
      { label: "Weekly (7-day)", percent: 0.09, resetsAt: new Date(1796222554000).toISOString() },
    ] });
    expect(calls[0]).toMatchObject({ cmd: "/bin/codex", args: ["-s", "read-only", "-a", "on-request", "app-server"], opts: { shell: false } });
    expect(children[0].killed).toBe(true);
  });

  it("on Windows runs codex.cmd through a shell and kills its process tree", async () => {
    const { spawn, calls } = fakeCodex(healthy);
    const m = machine({ platform: "win32", env: { USERPROFILE: "C:\\Users\\dee" } });
    expect((await codexLimits(m, { spawn, find: () => "C:\\Program Files\\npm\\codex.cmd" })).ok).toBe(true);
    expect(calls[0]).toMatchObject({ cmd: "\"C:\\Program Files\\npm\\codex.cmd\"", opts: { shell: true } });
    expect(calls[1]).toMatchObject({ cmd: "taskkill", args: ["/pid", "4242", "/T", "/F"] });
  });

  it("says Codex is unavailable when it isn't on PATH, without spawning", async () => {
    const { spawn } = fakeCodex(healthy);
    expect(await codexLimits(machine({ platform: "linux", env: {}, home: "/h" }), { spawn, find: () => null })).toEqual({ ok: false, note: "Codex unavailable", help: "codex not found in PATH" });
    expect(spawn).not.toHaveBeenCalled();
  });

  it("gives up after its timeout when codex never answers, and still kills it", async () => {
    const { spawn, children } = fakeCodex(() => undefined);
    const t = Date.now();
    const r = await codexLimits(machine({ platform: "linux", env: {}, home: "/h" }), { spawn, find: () => "/bin/codex", timeoutMs: 50 });
    expect(r).toEqual({ ok: false, note: "Codex limits unavailable", help: "codex app-server didn't answer in time" });
    expect(Date.now() - t).toBeLessThan(1000);
    expect(children[0].killed).toBe(true);
  });

  it("reports a spawn failure (ENOENT) and an early exit", async () => {
    const { spawn, children } = fakeCodex(() => undefined);
    const m = machine({ platform: "linux", env: {}, home: "/h" });
    const p = codexLimits(m, { spawn, find: () => "/bin/codex" });
    children[0].emit("error", Object.assign(new Error("spawn ENOENT"), { code: "ENOENT" }));
    expect(await p).toMatchObject({ ok: false, note: "Codex limits unavailable", help: "codex could not be started" });
    const q = codexLimits(m, { spawn, find: () => "/bin/codex" });
    children[1].emit("exit", 1);
    expect((await q).help).toBe("codex app-server ended early");
  });
});

describe("tokens by day", () => {
  it("Claude: each reply once (by its id, across files), the four token kinds, by local day, the last 7 days", async () => {
    const root = dir + "/claude/projects";
    const u = { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 100, cache_creation_input_tokens: 20 };
    const torn = JSON.stringify({ type: "assistant", timestamp: at(25), message: { id: "msg_4", role: "assistant", usage: u } }); // half written
    put(root + "/-p-a/s1.jsonl", jsonl([
      { type: "user", timestamp: at(24), message: { role: "user", content: "hi" } },
      { type: "assistant", timestamp: at(24), message: { id: "msg_1", role: "assistant", usage: u } },
      { type: "assistant", timestamp: at(24), message: { id: "msg_1", role: "assistant", usage: u } }, // the same reply's next block
      { type: "assistant", timestamp: at(25, 1), message: { id: "msg_2", role: "assistant", usage: { ...u, output_tokens: 1000 } } },
      { type: "assistant", timestamp: at(10), message: { id: "msg_old", role: "assistant", usage: u } }, // before the window
      { type: "assistant", timestamp: at(25), message: { id: "msg_0", role: "assistant", usage: { input_tokens: 0 } } },
    ]) + torn.slice(0, 30));
    put(root + "/-p-b/s2/subagents/agent-1.jsonl", jsonl([
      { type: "assistant", timestamp: at(24), message: { id: "msg_1", role: "assistant", usage: u } }, // copied into another file
      { type: "assistant", timestamp: at(19), message: { id: "msg_3", role: "assistant", usage: u } },
    ]));
    const s = dayScanner("claude", [root]);
    const days = await s.scan(NOW);
    expect(days.map(d => d.date)).toEqual(recentDates(NOW));
    expect(days.map(d => d.messageCount)).toEqual([135, 0, 0, 0, 0, 135, 1130]);

    // a file that grew is read on from where the scan stopped; the half-written line counts once it's whole
    fs.appendFileSync(root + "/-p-a/s1.jsonl", torn.slice(30) + "\n");
    expect((await s.scan(NOW)).at(-1)!.messageCount).toBe(1265);
  });

  it("Codex: each token_count's last turn, cached input split out of input, by local day", async () => {
    const home = dir + "/codex";
    put(home + "/sessions/2026/11/25/rollout-a.jsonl", jsonl([
      { timestamp: at(25), type: "turn_context", payload: { model: "gpt-5.5-codex" } },
      { timestamp: at(25), type: "event_msg", payload: { type: "token_count", info: { last_token_usage: { input_tokens: 1000, cached_input_tokens: 800, output_tokens: 50 }, total_token_usage: { input_tokens: 99999 } } } },
      { timestamp: at(25), type: "event_msg", payload: { type: "token_count", info: null } },
      { timestamp: at(24), type: "event_msg", payload: { type: "token_count", info: { last_token_usage: { input_tokens: 10, cached_input_tokens: 40, output_tokens: 5 } } } },
    ]));
    put(home + "/archived_sessions/rollout-b.jsonl", jsonl([
      { timestamp: at(23), type: "event_msg", payload: { type: "token_count", info: { last_token_usage: { input_tokens: 300, output_tokens: 7 } } } },
    ]));
    const days = await dayScanner("codex", [home + "/sessions", home + "/archived_sessions"]).scan(NOW);
    // 1000 in (800 cached) + 50 out = 1050; 10 in caps malformed cache reads at 10, plus 5 out; 307
    expect(days.slice(-3).map(d => d.messageCount)).toEqual([307, 15, 1050]);
  });

  it("is seven zero days when there are no transcripts", async () => {
    expect((await dayScanner("codex", [dir + "/nowhere"]).scan(NOW)).map(d => d.messageCount)).toEqual([0, 0, 0, 0, 0, 0, 0]);
  });
});

describe("the collector", () => {
  const empty = machine({ platform: "linux", env: {}, home: dir + "/empty-home" });
  const base = { m: empty, find: () => null, readFile: async () => { throw new Error("ENOENT"); }, now: () => NOW, log: () => {} };

  it("answers at once, null until anything has come in, then the records in Omarchy's shape", async () => {
    let release = () => {};
    const fetch = vi.fn(() => new Promise<Response>(r => { release = () => r(answer(usagePayload)); }));
    const c = collector({ ...base, readFile: async () => login(), fetch, find: () => "/bin/codex", spawn: fakeCodex(healthy).spawn as never });
    expect(c.records()).toEqual({ claude: null, codex: null, gemini: null });
    await vi.waitFor(() => expect(fetch).toHaveBeenCalled());
    release();
    await c.ready();
    c.stop();
    const { claude, codex } = c.records();
    expect(claude).toMatchObject({ id: "claude", name: "Claude Code", tierLabel: "Max 20x", usageStatusText: "", updatedAt: new Date(NOW).toISOString() });
    expect(claude!.limits.map((l: { label: string }) => l.label)).toEqual(["Session (5-hour)", "Weekly (7-day)", "Fable Weekly"]);
    expect(claude!.recentDays).toHaveLength(7);
    expect(codex).toMatchObject({ id: "codex", tierLabel: "plus", usageStatusText: "" });
    expect(codex!.limits).toHaveLength(2);
  });

  it("keeps worker consumption separate from account limits and ignores non-session logs", async () => {
    const state = dir + "/custom-state";
    const m = machine({ home: dir + "/worker", env: { RINGMASTER_STATE: state } });
    const event = { timestamp: at(25), type: "event_msg", payload: { type: "token_count", info: {
      last_token_usage: { input_tokens: 100_000, cached_input_tokens: 90_000, output_tokens: 50 },
    }, rate_limits: { primary: { used_percent: 99 } } } };
    put(state + "/codex/home/eng1/archived_sessions/a.jsonl", jsonl([event, event]));
    put(state + "/codex/calls.jsonl", jsonl([event]));
    const c = collector({ ...base, m });
    try {
      await c.ready();
      expect(c.records().codex!.recentDays.at(-1)?.messageCount).toBe(100_050);
      expect(c.records().codex!.limits).toEqual([]);
    } finally { c.stop(); }
  });

  it("a missing login, an expired one, or no codex: each agent shows its note, nothing throws", async () => {
    const fetch = vi.fn(async () => answer(usagePayload));
    const c = collector({ ...base, fetch });
    await c.ready(); c.stop();
    expect(c.records().claude).toMatchObject({ usageStatusText: "Not signed in", limits: [] });
    expect(c.records().codex).toMatchObject({ usageStatusText: "Codex unavailable", authHelpText: "codex not found in PATH", limits: [] });
    expect(fetch).not.toHaveBeenCalled();

    const d = collector({ ...base, fetch, readFile: async () => login({ expiresAt: NOW - 1 }) });
    await d.ready(); d.stop();
    expect(d.records().claude).toMatchObject({ usageStatusText: "Sign-in expired", tierLabel: "Max 20x" });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("an endpoint that fails with no earlier limits: Claude limits unavailable, with the reason", async () => {
    const c = collector({ ...base, readFile: async () => login(), fetch: async () => answer({}, 500) });
    await c.ready(); c.stop();
    expect(c.records().claude).toMatchObject({ usageStatusText: "Claude limits unavailable", authHelpText: "Anthropic's usage endpoint returned status 500.", limits: [] });
  });

  it("never logs the token", async () => {
    const log = vi.fn();
    const c = collector({ ...base, log, readFile: async () => login(), fetch: async () => { throw new Error("boom"); } });
    await c.ready(); c.stop();
    expect(JSON.stringify(log.mock.calls)).not.toContain("tok-secret");
    expect(JSON.stringify(c.records())).not.toContain("tok-secret");
  });
});

describe("Claude's limits across restarts and failed probes (T203)", () => {
  const empty = machine({ platform: "linux", env: {}, home: dir + "/empty-home" });
  const rate = "Anthropic's usage endpoint is rate limiting checks right now.";
  let t = NOW;
  const base = { m: empty, find: () => null, readFile: async () => login(), now: () => t, log: () => {}, limitsMs: 300_000, retryMs: 1000 };
  const cacheFile = () => fs.mkdtempSync(path.join(dir, "cache-")) + "/state/usage-claude.json";
  afterEach(() => { vi.useRealTimers(); t = NOW; });
  const fakeTimers = () => vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });

  it("reads Retry-After as seconds or a date", () => {
    expect(retryAfter("5")).toBe(5000);
    expect(retryAfter("0")).toBe(0);
    expect(retryAfter(null)).toBe(0);
    expect(retryAfter(new Date(NOW + 20_000).toUTCString(), NOW)).toBe(20_000);
    expect(retryAfter("soon")).toBe(0);
  });

  it("the cache lives in the machine's state folder", () => {
    expect(claudeCacheFile({ RINGMASTER_STATE_ROOT: "/s" })).toBe("/s/usage-claude.json");
  });

  it("keeps the last good limits in the cache file, with their time; a new board shows them at once and doesn't probe while they're fresh", async () => {
    const file = cacheFile();
    const fetch = vi.fn(async () => answer(usagePayload));
    const a = collector({ ...base, fetch, cacheFile: file });
    await a.ready(); a.stop();
    expect(readClaudeCache(file)).toMatchObject({ at: NOW, plan: "Max 20x" });
    expect(readClaudeCache(file)!.limits).toHaveLength(3);
    expect(fs.readFileSync(file, "utf8")).not.toContain("tok-secret");

    t = NOW + 60_000; // a hand-over a minute later
    fakeTimers();
    const b = collector({ ...base, fetch, cacheFile: file });
    expect(b.records().claude).toMatchObject({ tierLabel: "Max 20x", limitsUpdatedAt: new Date(NOW).toISOString(), probeError: "" });
    expect(b.records().claude!.limits).toHaveLength(3);
    await b.ready();
    expect(fetch).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(239_000);
    expect(fetch).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1000); // the rest of the cached limits' 5 minutes
    expect(fetch).toHaveBeenCalledTimes(2);
    b.stop();
  });

  it("an old cache probes at once; a failed probe keeps the cached limits, with the reason and their time", async () => {
    const file = cacheFile();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ at: new Date(NOW - 3_600_000).toISOString(), plan: "Max 20x", limits: [{ label: "Weekly (7-day)", percent: 0.5, resetsAt: "" }] }));
    const fetch = vi.fn(async () => answer({}, 429, { "retry-after": "0" }));
    const c = collector({ ...base, fetch, cacheFile: file });
    await c.ready(); c.stop();
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(c.records().claude).toMatchObject({ usageStatusText: "", probeError: rate, limitsUpdatedAt: new Date(NOW - 3_600_000).toISOString(), limits: [{ label: "Weekly (7-day)", percent: 0.5 }] });
  });

  it("a cache read in the future (clock skew, a hand-edited file) is no cache: the board probes at once", async () => {
    const file = cacheFile();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ at: new Date(NOW + 3_600_000).toISOString(), plan: "Max 20x", limits: [{ label: "Weekly (7-day)", percent: 0.5, resetsAt: "" }] }));
    expect(readClaudeCache(file, NOW)).toBeNull();
    expect(readClaudeCache(file, NOW + 3_600_000)).not.toBeNull();
    const fetch = vi.fn(async () => answer(usagePayload));
    const c = collector({ ...base, fetch, cacheFile: file });
    expect(c.records().claude).toBeNull();
    await c.ready(); c.stop();
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(c.records().claude).toMatchObject({ limitsUpdatedAt: new Date(NOW).toISOString() });
  });

  it("by default a failed probe retries after 60 s, 120 s, 240 s, then every 5 minutes", async () => {
    fakeTimers();
    const fetch = vi.fn(async () => answer({}, 429, { "retry-after": "0" }));
    const c = collector({ ...base, fetch, retryMs: undefined });
    await c.ready();
    const at: number[] = [];
    for (let s = 1; s <= 1020; s++) { const before = fetch.mock.calls.length; await vi.advanceTimersByTimeAsync(1000); if (fetch.mock.calls.length > before) at.push(s); }
    c.stop();
    expect(at).toEqual([60, 180, 420, 720, 1020]);
  });

  it("an unreadable cache is no cache", () => {
    const file = cacheFile();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, "{not json");
    expect(readClaudeCache(file)).toBeNull();
    expect(readClaudeCache(null)).toBeNull();
  });

  it("retries a failed probe sooner, doubling up to the 5 minutes, never before Retry-After; logs each new reason once", async () => {
    fakeTimers();
    const log = vi.fn();
    const replies = [answer({}, 429), answer({}, 429), answer({}, 429, { "retry-after": "10" }), answer({}, 500), answer(usagePayload)];
    const fetch = vi.fn(async () => replies.shift() ?? answer(usagePayload));
    const c = collector({ ...base, log, fetch });
    await c.ready();
    expect(c.records().claude).toMatchObject({ usageStatusText: "Claude limits unavailable", authHelpText: rate, probeError: rate });
    const calls = () => fetch.mock.calls.length;
    await vi.advanceTimersByTimeAsync(999); expect(calls()).toBe(1);
    await vi.advanceTimersByTimeAsync(1); expect(calls()).toBe(2); // 1 s after the first failure
    await vi.advanceTimersByTimeAsync(2000); expect(calls()).toBe(3); // then 2 s
    // the third failure says retry after 10 s, past the 4 s the back-off would wait
    await vi.advanceTimersByTimeAsync(9999); expect(calls()).toBe(3);
    await vi.advanceTimersByTimeAsync(1); expect(calls()).toBe(4);
    await vi.advanceTimersByTimeAsync(8000); expect(calls()).toBe(5);
    expect(c.records().claude).toMatchObject({ usageStatusText: "", probeError: "", limitsUpdatedAt: new Date(NOW).toISOString() });
    // a good probe waits the whole 5 minutes
    await vi.advanceTimersByTimeAsync(299_999); expect(calls()).toBe(5);
    await vi.advanceTimersByTimeAsync(1); expect(calls()).toBe(6);
    c.stop();
    const lines = log.mock.calls.map(([l]) => l);
    expect(lines).toEqual([
      `board: usage claude limits: ${rate}`,
      "board: usage claude limits: Anthropic's usage endpoint is rate limiting checks right now (retry after 10s).",
      "board: usage claude limits: Anthropic's usage endpoint returned status 500.",
      "board: usage claude limits back after 4 failed probes",
    ]);
  });

  it("the back-off stops at the 5 minutes", async () => {
    fakeTimers();
    const fetch = vi.fn(async () => answer({}, 503));
    const c = collector({ ...base, fetch, limitsMs: 4000 });
    await c.ready();
    await vi.advanceTimersByTimeAsync(1000 + 2000 + 4000); expect(fetch).toHaveBeenCalledTimes(4);
    await vi.advanceTimersByTimeAsync(3999); expect(fetch).toHaveBeenCalledTimes(4); // 8 s would be past the cap
    await vi.advanceTimersByTimeAsync(1); expect(fetch).toHaveBeenCalledTimes(5);
    c.stop();
  });
});
