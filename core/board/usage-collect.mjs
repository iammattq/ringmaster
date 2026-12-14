// T188: the usage ring's numbers, collected by the board server itself from Claude Code and the Codex CLI (and, T409,
// Gemini's from Antigravity's `agy -p /usage` and its transcripts), on Linux,
// macOS and Windows, with no Omarchy. Each agent's record keeps the shape Omarchy's collectors print (core/board/
// usage.mjs `trim` reads it): { id, name, updatedAt, tierLabel, usageStatusText, authHelpText, limits, recentDays }.
// Where each number comes from mirrors /usr/share/omarchy/bin/omarchy-agent-usage-{claude,codex} (the T188 report
// names the request, the RPC and the token rules):
// - Claude's limits: GET https://api.anthropic.com/api/oauth/usage with Claude Code's OAuth login, read from
//   <claude dir>/.credentials.json (Linux, Windows) or the macOS Keychain (`security find-generic-password`). The token
//   is read, held for the request and sent only to api.anthropic.com: never written, refreshed, copied or logged.
// - Codex's limits: `codex app-server` (codex.cmd on Windows), JSON-RPC initialize → account/read →
//   account/rateLimits/read, 4 s at most, the child always killed.
// - Tokens by day, the last 7 local days: Claude Code's transcripts (<claude dir>/projects/**/*.jsonl, each reply once)
//   and Codex's sessions (<codex home>/{sessions,archived_sessions}/**/*.jsonl, each token_count's last turn). Files
//   are read incrementally: a file that only grew is read from where the last scan stopped.
// collector() runs both on timers (limits every 5 minutes, days every 15) into an in-memory cache; records() answers
// from it at once, never waiting on the network or the spawn.
import { codexUsage } from "../transcript.mjs";
import { execFile, spawn as nodeSpawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const USAGE_ENDPOINT = "https://api.anthropic.com/api/oauth/usage";
export const KEYCHAIN_SERVICE = "Claude Code-credentials";
export const LIMITS_MS = 5 * 60_000;
export const DAYS_MS = 15 * 60_000;
const DAY_MS = 86_400_000;

/** The machine as the collector sees it; every part injectable for the tests. */
export function machine({ platform = process.platform, env = process.env, home } = {}) {
  const p = platform === "win32" ? path.win32 : path.posix;
  const h = home ?? (platform === "win32" ? env.USERPROFILE || os.homedir() : env.HOME || os.homedir());
  return { platform, env, home: h, path: p };
}
export const claudeDir = (m) => m.env.CLAUDE_CONFIG_DIR || m.path.join(m.home, ".claude");
export const codexHome = (m) => m.env.CODEX_HOME || m.path.join(m.home, ".codex");

// Discover slots at scan time: a board can outlive both projects and workers.
// Only descend into session trees, never other worker-home files.
export async function codexRoots(m, extraStates = []) {
  const join = m.path.join;
  const dirs = async root => {
    try {
      const entries = await fs.promises.readdir(root, { withFileTypes: true });
      return entries.filter(d => d.isDirectory()).map(d => join(root, d.name));
    } catch { return []; }
  };
  const root = m.env.RINGMASTER_STATE_ROOT || join(m.home, ".local/state/ringmaster");
  const states = new Set([...await dirs(root), ...extraStates]);
  if (m.env.RINGMASTER_STATE) states.add(m.env.RINGMASTER_STATE);
  const homes = new Set([codexHome(m)]);
  for (const state of states) {
    for (const home of await dirs(join(state, "codex", "home"))) homes.add(home);
  }
  return [...homes].flatMap(home => [join(home, "sessions"), join(home, "archived_sessions")]);
}

/** Where agy keeps its conversations (T409). */
export const agyBrain = (m) => m.path.join(m.home, ".gemini", "antigravity-cli", "brain");

// ---------------------------------------------------------------- Claude's limits

const run = (cmd, args, timeout = 5000) => new Promise((resolve, reject) =>
  execFile(cmd, args, { timeout, windowsHide: true }, (e, out) => (e ? reject(e) : resolve(String(out)))));
const readText = (file) => fs.promises.readFile(file, "utf8");

/** "Max 20x" from the tier, else the subscription capitalised ("Pro"), else "". */
export function planLabel(tier, subscription) {
  const m = /max_(\d+x)/i.exec(String(tier ?? ""));
  if (m) return "Max " + m[1];
  const s = String(subscription ?? "");
  return s ? s[0].toUpperCase() + s.slice(1) : "";
}

/** Claude Code's login: { token, expiresAt (ms, 0 unknown), plan }, or null when there is none to read. On macOS the
 *  Keychain item first, then the file (Claude Code writes the file when the Keychain can't be used). */
export async function readClaudeLogin(m = machine(), { readFile = readText, exec = run } = {}) {
  const texts = [];
  if (m.platform === "darwin") texts.push(() => exec("security", ["find-generic-password", "-s", KEYCHAIN_SERVICE, "-w"]));
  texts.push(() => readFile(m.path.join(claudeDir(m), ".credentials.json")));
  for (const get of texts) {
    let data;
    try { data = JSON.parse(await get()); } catch { continue; }
    const login = data?.claudeAiOauth;
    if (!login || typeof login !== "object") continue;
    return {
      token: typeof login.accessToken === "string" ? login.accessToken : "",
      expiresAt: Number(login.expiresAt) || 0,
      plan: planLabel(login.rateLimitTier, login.subscriptionType),
    };
  }
  return null;
}

const util = (v) => { const n = parseFloat(String(v ?? "").trim().replace("%", "")); return Number.isFinite(n) ? n : NaN; };
const scaled = (v, percent) => { const n = util(v); return !(n >= 0) ? -1 : Math.min(1, percent || n > 1 ? n / 100 : n); };
const resetIso = (v) => {
  if (v == null || String(v).trim() === "") return "";
  const raw = String(v).trim();
  if (/^\d+$/.test(raw)) { const n = Number(raw); return new Date(n < 1e12 ? n * 1000 : n).toISOString(); }
  const t = Date.parse(raw);
  return Number.isFinite(t) ? new Date(t).toISOString() : raw;
};
const scopedWindow = (kind) => {
  const t = kind.toLowerCase();
  return t.includes("month") ? "Monthly" : t.includes("week") || t.includes("day") ? "Weekly" : t.includes("hour") || t.includes("session") ? "Session" : "";
};

/** The limits in an /api/oauth/usage answer, as Omarchy reads them. */
export function parseClaudeLimits(payload) {
  const bucket = (k) => (payload?.[k] && typeof payload[k] === "object" ? payload[k] : null);
  const weekly = bucket("seven_day_oauth_apps") ?? bucket("seven_day"), session = bucket("five_hour");
  const entries = Array.isArray(payload?.limits) ? payload.limits.filter(e => e && typeof e === "object") : [];
  // one payload speaks one convention: any value ≥ 1 means percents
  const percent = [session?.utilization, weekly?.utilization, ...entries.map(e => e.percent)].some(v => util(v) >= 1);
  const limits = [];
  for (const [b, label] of [[session, "Session (5-hour)"], [weekly, "Weekly (7-day)"]]) {
    if (!b) continue;
    const p = scaled(b.utilization, percent);
    if (p >= 0) limits.push({ label, percent: p, resetsAt: resetIso(b.resets_at) });
  }
  const seen = new Set();
  for (const e of entries) {
    const model = e.scope?.model;
    if (!model || typeof model !== "object") continue;
    const name = String(model.display_name || model.id || "").trim(), kind = String(e.kind ?? "").trim();
    if (!name || seen.has(name + "\n" + kind)) continue;
    const p = scaled(e.percent, percent);
    if (p < 0) continue;
    seen.add(name + "\n" + kind);
    const w = scopedWindow(kind), title = w ? `${name} ${w}` : name;
    limits.push({ label: title, title, percent: p, resetsAt: resetIso(e.resets_at) });
  }
  return limits;
}

/** A Retry-After header (seconds, or an HTTP date) in ms from `now`; 0 when absent, unreadable or already past. */
export function retryAfter(v, now = Date.now()) {
  const raw = String(v ?? "").trim();
  if (!raw) return 0;
  if (/^\d+(\.\d+)?$/.test(raw)) return Math.round(Number(raw) * 1000);
  const t = Date.parse(raw);
  return Number.isFinite(t) ? Math.max(0, t - now) : 0;
}

/** One probe of Claude's limits: { ok, limits } or { ok: false, help, retryAfterMs? }. `login` from readClaudeLogin. */
export async function claudeLimits(login, { fetch = globalThis.fetch, timeoutMs = 10_000 } = {}) {
  let res;
  try {
    res = await fetch(USAGE_ENDPOINT, {
      headers: { Authorization: "Bearer " + login.token, "anthropic-beta": "oauth-2025-04-20", Accept: "application/json" },
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    return { ok: false, help: "Couldn't reach Anthropic's usage endpoint. Retrying shortly." };
  }
  if (!res.ok) {
    const retryAfterMs = retryAfter(res.headers?.get?.("retry-after"));
    return { ok: false, retryAfterMs, help: res.status === 429
      ? `Anthropic's usage endpoint is rate limiting checks right now${retryAfterMs ? ` (retry after ${Math.ceil(retryAfterMs / 1000)}s)` : ""}.`
      : `Anthropic's usage endpoint returned status ${res.status}.` };
  }
  let limits;
  try { limits = parseClaudeLimits(await res.json()); } catch { limits = []; }
  return limits.length ? { ok: true, limits } : { ok: false, help: "Anthropic's usage endpoint returned no limits." };
}

// ---------------------------------------------------------------- Codex's limits

/** A command on PATH (plus where npm and mise put it), or null: `<name>.cmd` or `<name>.exe` on Windows. */
export function findCommand(name, m = machine(), exists = (f) => { try { return fs.statSync(f).isFile(); } catch { return false; } }) {
  const win = m.platform === "win32";
  const dirs = String(m.env.PATH ?? m.env.Path ?? "").split(win ? ";" : ":").filter(Boolean);
  if (!win) dirs.push(...[".local/bin", ".npm-global/bin", ".local/share/mise/shims"].map(d => m.path.join(m.home, d)));
  for (const dir of dirs) for (const file of win ? [`${name}.cmd`, `${name}.exe`] : [name]) {
    const f = m.path.join(dir, file);
    if (exists(f)) return f;
  }
  return null;
}
/** The codex command (findCommand), or null. */
export const findCodex = (m = machine(), exists) => findCommand("codex", m, exists);

const windowLabel = (mins) => (mins === 10080 ? "Weekly (7-day)" : mins && mins % 60 === 0 ? `${mins / 60}h window` : mins ? `${mins}m window` : "Limit");
/** A rateLimits window as a limit, or null. */
export function codexWindow(w) {
  if (!w || typeof w !== "object" || w.usedPercent == null || !Number.isFinite(Number(w.usedPercent))) return null;
  const reset = Number(w.resetsAt) || 0;
  return { label: windowLabel(Math.trunc(Number(w.windowDurationMins) || 0)), percent: Number(w.usedPercent) / 100, resetsAt: reset ? new Date(reset * 1000).toISOString() : "" };
}

/** Codex's limits and plan over `codex app-server`: { ok, limits, plan } or { ok: false, note, help }. The whole
 *  exchange gets `timeoutMs`; the child is killed however it ends (the process tree, on Windows). */
export async function codexLimits(m = machine(), { spawn = nodeSpawn, find = findCodex, timeoutMs = 4000 } = {}) {
  const cmd = find(m);
  if (!cmd) return { ok: false, note: "Codex unavailable", help: "codex not found in PATH" };
  const win = m.platform === "win32";
  let child;
  try {
    // a .cmd needs a shell (Node refuses to spawn one without); the path is quoted for it
    child = spawn(win ? `"${cmd}"` : cmd, ["-s", "read-only", "-a", "on-request", "app-server"],
      { stdio: ["pipe", "pipe", "ignore"], windowsHide: true, shell: win, env: m.env });
  } catch {
    return { ok: false, note: "Codex unavailable", help: "codex could not be started" };
  }
  const waiting = new Map();
  let buf = "", fail = () => {};
  const failed = new Promise((_, reject) => { fail = reject; });
  failed.catch(() => {});
  child.on("error", () => fail(new Error("codex could not be started")));
  child.on("exit", () => fail(new Error("codex app-server ended early")));
  child.stdin?.on("error", () => {});
  child.stdout?.on("data", (d) => {
    buf += d;
    for (let i; (i = buf.indexOf("\n")) >= 0;) {
      const line = buf.slice(0, i); buf = buf.slice(i + 1);
      let msg; try { msg = JSON.parse(line); } catch { continue; }
      waiting.get(msg?.id)?.(msg);
    }
  });
  const send = (v) => child.stdin.write(JSON.stringify(v) + "\n");
  const ask = (id, method, params = {}) => { const got = new Promise(r => waiting.set(id, r)); send({ id, method, params }); return Promise.race([got, failed]); };
  const timer = setTimeout(() => fail(new Error("codex app-server didn't answer in time")), timeoutMs);
  try {
    await ask(1, "initialize", { clientInfo: { name: "ringmaster-board", version: "1" } });
    send({ method: "initialized", params: {} });
    const account = (await ask(2, "account/read"))?.result?.account ?? {};
    const rl = (await ask(3, "account/rateLimits/read"))?.result?.rateLimits ?? {};
    const plan = rl.planType || account.planType || account.type || "";
    return { ok: true, plan: String(plan), limits: [rl.primary, rl.secondary].map(codexWindow).filter(Boolean) };
  } catch (e) {
    return { ok: false, note: "Codex limits unavailable", help: e.message };
  } finally {
    clearTimeout(timer);
    try {
      if (win && child.pid) spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true }).on?.("error", () => {});
      else child.kill();
    } catch {}
  }
}

// ---------------------------------------------------------------- Gemini's limits (T409)

/** The agy command: AGY_BIN when set (as core/agy-member.mjs runs it), else findCommand's, else null. */
export const findAgy = (m = machine(), exists) => m.env.AGY_BIN || findCommand("agy", m, exists);

/** `agy -p /usage`'s Gemini Models lines as limits (Five Hour → Session, Weekly → Weekly; used = 100 - remaining), the
 *  other models' lines ignored. Piped, agy prints them tab-separated with an ISO reset ("…\t91%\t2026-12-09T01:36:17Z");
 *  in a terminal, space-aligned with a local time and its zone ("…  91%   2026-12-08 20:36 EST"): both read. */
export function parseAgyUsage(text) {
  const out = {};
  for (const m of String(text ?? "").matchAll(/^Gemini Models\s+(Weekly|Five Hour) Limit Remaining\s+(\d+(?:\.\d+)?)%\s+(.+?)\s*$/gm)) {
    const left = Number(m[2]);
    out[m[1]] = { label: m[1] === "Weekly" ? "Weekly (7-day)" : "Session (5-hour)", percent: Math.min(1, Math.max(0, (100 - left) / 100)), resetsAt: resetIso(m[3]) };
  }
  return [out["Five Hour"], out.Weekly].filter(Boolean);
}

/** Gemini's limits from `agy -p /usage` (a quota read, no model call): { ok, limits } or { ok: false, help }; null when
 *  agy isn't installed (no record, so no ring). */
export async function agyLimits(m = machine(), { exec = run, find = findAgy } = {}) {
  const cmd = find(m);
  if (!cmd) return null;
  let out;
  try { out = await exec(cmd, ["-p", "/usage"], 20_000); } catch (e) { return { ok: false, help: `agy -p /usage failed: ${e?.message ?? e}` }; }
  const limits = parseAgyUsage(out);
  return limits.length ? { ok: true, limits } : { ok: false, help: "agy -p /usage printed no Gemini Models lines." };
}

// ---------------------------------------------------------------- tokens by day

const pad = (n) => String(n).padStart(2, "0");
export const localDate = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
/** The last 7 local dates, oldest first, today last. */
export function recentDates(now = Date.now()) {
  const d = new Date(now), out = [];
  for (let i = 6; i >= 0; i--) out.push(localDate(new Date(d.getFullYear(), d.getMonth(), d.getDate() - i, 12).getTime()));
  return out;
}
export const timeOf = (ts, fallback) => {
  if (typeof ts === "number") return ts > 1e10 ? ts : ts * 1000;
  const t = Date.parse(String(ts ?? ""));
  return Number.isFinite(t) ? t : fallback;
};
const dayOf = (ts, fallback) => localDate(timeOf(ts, fallback));
const n = (v) => { const x = Math.round(Number(v) || 0); return Number.isFinite(x) ? x : 0; };

/** A Claude transcript line's reply: [key, day, tokens], or null. `where` names the line when the reply has no id. */
export function claudeLine(line, where, now) {
  if (!line.includes('"usage":')) return null;
  let e; try { e = JSON.parse(line); } catch { return null; }
  const msg = e?.message && typeof e.message === "object" ? e.message : {};
  if (e?.type !== "assistant" && msg.role !== "assistant") return null;
  const u = msg.usage ?? e.usage;
  if (!u || typeof u !== "object") return null;
  const total = n(u.input_tokens ?? u.inputTokens) + n(u.output_tokens ?? u.outputTokens)
    + n(u.cache_read_input_tokens ?? u.cacheReadInputTokens) + n(u.cache_creation_input_tokens ?? u.cacheCreationInputTokens);
  if (total <= 0) return null;
  const key = msg.id ? String(msg.id) : `${where}:${e.uuid || e.requestId || ""}`;
  return [key, dayOf(e.timestamp ?? msg.timestamp, now), total];
}

/** A Codex line: { meta: { session, cwd, model } } for session_meta, { model } for turn_context, { reply } for a
 *  token_count with a last turn, else null. */
export function codexEvent(line, fallbackMs) {
  const kind = line.includes('"session_meta"') ? "session_meta" : line.includes('"turn_context"') ? "turn_context" : line.includes('"token_count"') ? "token_count" : null;
  if (!kind) return null;
  let e; try { e = JSON.parse(line); } catch { return null; }
  if (kind === "session_meta" && e?.type === "session_meta") {
    const p = e.payload ?? {};
    return { meta: { session: p.id ? String(p.id) : null, cwd: typeof p.cwd === "string" ? p.cwd : null, model: p.model ? String(p.model) : null } };
  }
  if (kind === "turn_context" && e?.type === "turn_context") return e.payload?.model ? { model: String(e.payload.model) } : null;
  const usage = codexUsage(e);
  if (!usage || !usage.ctx && !usage.tokens.output) return null;
  const { ctx, tokens, total } = usage;
  // Replayed snapshots may have a new timestamp. Without cumulative counters,
  // distinguish equally sized calls by the original event time.
  const counters = [total?.input_tokens, total?.output_tokens, total?.total_tokens];
  const id = counters.some(Number.isFinite)
    ? JSON.stringify(counters)
    : JSON.stringify([e.timestamp, ctx, tokens.output, tokens.cacheRead, tokens.cacheWrite5m]);
  return { reply: { id, ms: timeOf(e.timestamp, fallbackMs), tokens, cost: null, ctx } };
}

/** A Codex session line's token_count: [day, tokens], or null. */
export function codexLine(line, mtime) {
  const r = codexEvent(line, mtime)?.reply;
  return r ? [localDate(r.ms), r.ctx + r.tokens.output] : null;
}

/** An agy transcript line's model reply (PLANNER_RESPONSE): [day, tokens], or null. Its input_tokens leave out the
 *  cache reads (cache_read_tokens is often the larger), so the three add up as Claude's do. */
export function geminiLine(line, mtime) {
  if (!line.includes('"PLANNER_RESPONSE"')) return null;
  let e; try { e = JSON.parse(line); } catch { return null; }
  if (e?.type !== "PLANNER_RESPONSE") return null;
  const total = n(e.input_tokens) + n(e.cache_read_tokens) + n(e.output_tokens);
  return total > 0 ? [dayOf(e.created_at, mtime), total] : null;
}

/** The .jsonl files under `root` (or only those named `only`), at any depth; none when it can't be read. */
export async function jsonlFiles(root, only) {
  let entries;
  try { entries = await fs.promises.readdir(root, { recursive: true, withFileTypes: true }); } catch { return []; }
  return entries.filter(d => d.isFile() && (only ? d.name === only : d.name.endsWith(".jsonl"))).map(d => path.join(d.parentPath ?? d.path, d.name));
}

/** Read `file` from byte `from` to its last newline, calling `each(line)`; resolves to the offset reached. */
export async function readLines(file, from, each) {
  const fh = await fs.promises.open(file, "r");
  try {
    const chunk = Buffer.alloc(1 << 20);
    let offset = from, rest = Buffer.alloc(0);
    for (;;) {
      const { bytesRead } = await fh.read(chunk, 0, chunk.length, offset + rest.length);
      if (!bytesRead) break;
      const data = Buffer.concat([rest, chunk.subarray(0, bytesRead)]);
      const last = data.lastIndexOf(10);
      if (last < 0) { rest = data; continue; }
      for (const l of data.subarray(0, last).toString("utf8").split("\n")) if (l) each(l);
      offset += last + 1;
      rest = data.subarray(last + 1);
    }
    return offset;
  } finally { await fh.close(); }
}

/**
 * Tokens by day for one agent's transcript folders, kept between scans. scan() reads what changed since the last one
 * (a file that only grew, from where it stopped; a shrunk or replaced one again) and skips files untouched since before
 * the 7-day window. `kind` "claude" counts each reply once across all files (Claude Code writes a line per content
 * block, all with the reply's usage); "codex" counts each session's usage event once; "gemini" every PLANNER_RESPONSE, in agy's
 * transcript_full.jsonl files alone (agy keeps the same lines again in transcript.jsonl and in chunks/).
 */
export function dayScanner(kind, roots) {
  const only = kind === "gemini" ? "transcript_full.jsonl" : null;

  const files = new Map(); // file → { size, mtime, offset, items: Map(key → [day, tokens]) | Map(day → tokens) }
  return {
    async scan(now = Date.now()) {
      const dates = recentDates(now);
      const [y, mo, d] = dates[0].split("-").map(Number);
      const cutoff = new Date(y, mo - 1, d).getTime();
      const live = new Set();
      const folders = typeof roots === "function" ? await roots() : roots;
      for (const root of folders) for (const file of await jsonlFiles(root, only)) {
        let st; try { st = await fs.promises.stat(file); } catch { continue; }
        if (st.mtimeMs < cutoff) continue;
        live.add(file);
        let f = files.get(file);
        if (f && f.size === st.size && f.mtime === st.mtimeMs) continue;
        if (!f || st.size < f.offset) { f = { offset: 0, session: path.basename(file, ".jsonl"), items: new Map() }; files.set(file, f); }
        try {
          f.offset = await readLines(file, f.offset, l => {
            if (kind === "claude") {
              const r = claudeLine(l, file, now);
              if (r && !f.items.has(r[0])) f.items.set(r[0], [r[1], r[2]]);
            } else if (kind === "codex") {
              const e = codexEvent(l, st.mtimeMs);
              if (e?.meta?.session) f.session = e.meta.session;
              const r = e?.reply;
              if (r && (!f.items.has(r.id) || r.ms < f.items.get(r.id)[2])) f.items.set(r.id, [localDate(r.ms), r.ctx + r.tokens.output, r.ms]);
            } else {
              const r = geminiLine(l, st.mtimeMs);
              if (r) f.items.set(r[0], (f.items.get(r[0]) ?? 0) + r[1]);
            }
          });
          f.size = st.size; f.mtime = st.mtimeMs;
        } catch { files.delete(file); live.delete(file); }
      }
      for (const file of files.keys()) if (!live.has(file)) files.delete(file);
      const by = new Map(dates.map(x => [x, 0]));
      if (kind === "claude" || kind === "codex") {
        const unique = new Map();
        for (const f of files.values()) for (const [id, item] of f.items) {
          const key = kind === "codex" ? `${f.session}\t${id}` : id;
          if (!unique.has(key) || (kind === "codex" && item[2] < unique.get(key)[2])) unique.set(key, item);
        }
        for (const [day, tokens] of unique.values()) if (by.has(day)) by.set(day, by.get(day) + tokens);
      } else {
        for (const f of files.values()) for (const [day, tokens] of f.items) if (by.has(day)) by.set(day, by.get(day) + tokens);
      }
      return dates.map(date => ({ date, messageCount: by.get(date) }));
    },
  };
}

// ---------------------------------------------------------------- the collector

const CLAUDE_HELP = "Run `claude auth login` to restore authoritative usage.";
const CODEX_HELP = "Run `codex login` to authenticate.";
const GEMINI_HELP = "Run `agy` and sign in to restore Gemini's limits.";
export const RETRY_MS = 60_000;

/** The machine-wide file that keeps Claude's last good limits across board restarts (T203). */
export const claudeCacheFile = (env = process.env) =>
  path.join(env.RINGMASTER_STATE_ROOT || path.join(os.homedir(), ".local/state/ringmaster"), "usage-claude.json");

/** The cache file's { limits, at (ms), plan }, or null when there is none worth showing: none, unreadable, or read
 *  "in the future" (clock skew, a hand-edited file), which would hold the first probe off and pass as fresh. */
export function readClaudeCache(file, now = Date.now()) {
  if (!file) return null;
  try {
    const v = JSON.parse(fs.readFileSync(file, "utf8"));
    const at = Date.parse(String(v?.at ?? ""));
    if (!Array.isArray(v?.limits) || !v.limits.length || !Number.isFinite(at) || at > now) return null;
    return { limits: v.limits, at, plan: typeof v.plan === "string" ? v.plan : "" };
  } catch { return null; }
}
function writeClaudeCache(file, c, log) {
  if (!file) return;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ at: new Date(c.at).toISOString(), plan: c.plan, limits: c.limits }) + "\n");
    fs.renameSync(tmp, file);
  } catch (e) { log(`board: usage couldn't save Claude's limits: ${e?.message ?? e}`); }
}

/** The machine-wide record of every good limits reading (T466), next to the Claude cache: one JSON line each. */
export const usageHistoryFile = (env = process.env) => path.join(path.dirname(claudeCacheFile(env)), "usage-history.jsonl");
const HISTORY_TAIL = 64 * 1024;
/** The machine-wide folder of daily rows (T468, core/board/usage-days.mjs), next to the history file. */
export const usageDaysDir = (env = process.env) => path.join(path.dirname(claudeCacheFile(env)), "usage-days");

/** A limits reading as a history line's fields: { plan?, limits: [{ name, percent, resetsAt }] }. Only the windows as
 *  read: never a token, a prompt or an account id. */
export function historyReading(limits, plan = "") {
  return { ...(plan ? { plan: String(plan) } : {}), limits: limits.map(l => ({ name: String(l.label ?? ""), percent: l.percent, resetsAt: l.resetsAt ?? "" })) };
}
const sameLimits = (a, b) => JSON.stringify(a?.limits ?? null) === JSON.stringify(b?.limits ?? null);

/** `agent`'s newest line in the history file's last 64 KB, or null (none, unreadable, or further back). */
export function lastHistory(file, agent) {
  let text;
  try {
    const fd = fs.openSync(file, "r");
    try {
      const size = fs.fstatSync(fd).size, len = Math.min(size, HISTORY_TAIL), buf = Buffer.alloc(len);
      fs.readSync(fd, buf, 0, len, size - len);
      text = buf.toString("utf8");
    } finally { fs.closeSync(fd); }
  } catch { return null; }
  const lines = text.split("\n");
  for (let i = lines.length - 1; i >= 0; i--) {
    let v; try { v = JSON.parse(lines[i]); } catch { continue; }
    if (v?.agent === agent) return v;
  }
  return null;
}

/** Append one good reading of `agent`'s limits to the history file, unless the agent's newest line there (or `prev`,
 *  the last this board wrote) holds the same windows: same names, percents and resets. Never throws: an error is passed
 *  to `log`. Returns the line written, `prev` when skipped, or `prev` again on an error. */
export function appendHistory(file, agent, reading, prev = null, { at = Date.now(), log = () => {} } = {}) {
  if (!file || !reading?.limits?.length) return prev;
  try {
    const newest = lastHistory(file, agent) ?? prev;
    if (newest && sameLimits(newest, reading)) return newest;
    const line = { at: new Date(at).toISOString(), agent, ...reading };
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, JSON.stringify(line) + "\n");
    return line;
  } catch (e) {
    log(`board: usage couldn't record ${agent}'s limits in the history: ${e?.message ?? e}`);
    return prev;
  }
}

/**
 * The agents' records, refreshed on timers: Codex's and Gemini's limits every `limitsMs`, tokens by day every `daysMs`, Claude's
 * limits every `limitsMs` after a good probe and sooner after a failed one (`retryMs`, 60 s, doubling to `limitsMs`, never
 * before the endpoint's Retry-After). records() is the cache: an agent is null until its first limits or days have
 * come in. Limits that fail keep the last good ones (an elapsed window reads 0% in `trim`), as Omarchy's do; with none,
 * the agent shows its note. Claude's last good limits are kept in `cacheFile` (T203): a new board shows them at once,
 * with the time they were read (`limitsUpdatedAt`), and waits out the rest of their `limitsMs` before probing again,
 * so a burst of hand-overs doesn't probe once per start. A failed probe's reason is the record's `probeError`, and
 * is logged once each time it changes. Every good reading of each agent's limits also goes, once per change, into
 * `historyFile` (T466; by default usage-history.jsonl next to `cacheFile`, none without one); its errors are logged
 * once per agent each time they change. `rows` (T468, core/board/usage-days.mjs rowsScanner) is scanned with the days,
 * after the ring's own day scans, its errors logged, never touching the records.
 */
export function collector({ m = machine(), fetch = globalThis.fetch, spawn = nodeSpawn, readFile = readText, exec = run, find = findCodex, findGemini = findAgy,
  limitsMs = LIMITS_MS, daysMs = DAYS_MS, retryMs = RETRY_MS, cacheFile = null, rows = null, historyFile = cacheFile ? path.join(path.dirname(cacheFile), "usage-history.jsonl") : null,
  now = () => Date.now(), log = (s) => console.error(s) } = {}) {
  const recs = { claude: null, codex: null, gemini: null };
  const base = { claude: { id: "claude", name: "Claude Code", authHelpText: CLAUDE_HELP }, codex: { id: "codex", name: "Codex", authHelpText: CODEX_HELP },
    gemini: { id: "gemini", name: "Gemini", authHelpText: GEMINI_HELP } };
  const put = (id, fields) => {
    recs[id] = { ...base[id], tierLabel: "", usageStatusText: "", limits: [], recentDays: [], ...recs[id], ...fields, updatedAt: new Date(now()).toISOString() };
  };
  const scanners = {
    claude: dayScanner("claude", [m.path.join(claudeDir(m), "projects")]),
    codex: dayScanner("codex", () => codexRoots(m)),
    gemini: dayScanner("gemini", [agyBrain(m)]),
  };
  const last = { claude: [], codex: [], gemini: [] };
  let geminiDays = [];
  let claudeAt = 0, fails = 0, logged = "";
  const wrote = { claude: null, codex: null, gemini: null };
  const historyLogged = { claude: "", codex: "", gemini: "" };
  const history = (id, limits, plan) => {
    wrote[id] = appendHistory(historyFile, id, historyReading(limits, plan), wrote[id],
      { at: now(), log: (s) => { if (s !== historyLogged[id]) { log(s); historyLogged[id] = s; } } });
  };

  const cached = readClaudeCache(cacheFile, now());
  if (cached) {
    last.claude = cached.limits; claudeAt = cached.at;
    put("claude", { limits: cached.limits, tierLabel: cached.plan, limitsUpdatedAt: new Date(cached.at).toISOString(), probeError: "" });
  }
  const limitsAt = () => (claudeAt ? { limitsUpdatedAt: new Date(claudeAt).toISOString() } : {});

  /** One go at Claude's limits; resolves to the ms until the next. */
  async function claudeNow() {
    const login = await readClaudeLogin(m, { readFile, exec });
    const failed = (help, fields, retryAfterMs = 0) => {
      if (help !== logged) { log(`board: usage claude limits: ${help}`); logged = help; }
      fails++;
      put("claude", { ...fields, ...limitsAt(), probeError: help });
      return Math.max(retryAfterMs, Math.min(limitsMs, retryMs * 2 ** (fails - 1)));
    };
    if (!login?.token) return failed("Not signed in", { limits: last.claude, usageStatusText: "Not signed in", authHelpText: CLAUDE_HELP, tierLabel: login?.plan ?? "" });
    if (login.expiresAt > 0 && login.expiresAt <= now()) {
      return failed("Sign-in expired", { limits: last.claude, usageStatusText: "Sign-in expired", tierLabel: login.plan,
        authHelpText: "Claude Code's saved sign-in expired. Start Claude Code, or run `claude auth login`, to refresh it." });
    }
    const r = await claudeLimits(login, { fetch });
    if (r.ok) {
      if (logged) log(`board: usage claude limits back after ${fails} failed ${fails === 1 ? "probe" : "probes"}`);
      logged = ""; fails = 0;
      last.claude = r.limits; claudeAt = now();
      writeClaudeCache(cacheFile, { at: claudeAt, plan: login.plan, limits: r.limits }, log);
      history("claude", r.limits, login.plan);
      put("claude", { limits: r.limits, usageStatusText: "", authHelpText: CLAUDE_HELP, tierLabel: login.plan, ...limitsAt(), probeError: "" });
      return limitsMs;
    }
    return failed(r.help, last.claude.length ? { limits: last.claude, usageStatusText: "", authHelpText: CLAUDE_HELP, tierLabel: login.plan }
      : { limits: [], usageStatusText: "Claude limits unavailable", authHelpText: r.help, tierLabel: login.plan }, r.retryAfterMs);
  }
  async function codexNow() {
    const r = await codexLimits(m, { spawn, find });
    if (r.ok) { last.codex = r.limits; history("codex", r.limits, r.plan); return put("codex", { limits: r.limits, tierLabel: r.plan, usageStatusText: "", authHelpText: CODEX_HELP }); }
    put("codex", last.codex.length && r.note !== "Codex unavailable" ? { limits: last.codex, usageStatusText: "" } : { limits: [], usageStatusText: r.note, authHelpText: r.help });
  }
  // Gemini (T409): no agy, no record (and no ring); its days wait for its first limits read
  async function geminiNow() {
    const r = await agyLimits(m, { exec, find: findGemini });
    if (!r) { recs.gemini = null; return; }
    const days = recs.gemini ? {} : { recentDays: geminiDays };
    if (r.ok) { last.gemini = r.limits; history("gemini", r.limits); return put("gemini", { ...days, limits: r.limits, usageStatusText: "", authHelpText: GEMINI_HELP, probeError: "" }); }
    put("gemini", last.gemini.length ? { ...days, limits: last.gemini, usageStatusText: "", probeError: r.help }
      : { ...days, limits: [], usageStatusText: "Gemini limits unavailable", authHelpText: r.help });
  }

  let codexBusy = null, geminiBusy = null, daysBusy = null, claudeTimer = null, stopped = false;
  const guard = (what, f) => f().catch(e => log(`board: usage ${what} failed: ${e?.message ?? e}`));
  const codex = () => (codexBusy ??= guard("codex limits", codexNow).finally(() => { codexBusy = null; }));
  const gemini = () => (geminiBusy ??= guard("gemini limits", geminiNow).finally(() => { geminiBusy = null; }));
  const days = () => (daysBusy ??= Promise.all([
    ...["claude", "codex"].map(id => guard(`${id} days`, async () => put(id, { recentDays: await scanners[id].scan(now()) }))),
    guard("gemini days", async () => { geminiDays = await scanners.gemini.scan(now()); if (recs.gemini) put("gemini", { recentDays: geminiDays }); }),
  ]).then(() => rows && guard("daily rows", () => rows.scan(now()))) // after the ring's scans: never both reading at once
    .finally(() => { daysBusy = null; }));
  // Claude's limits on their own chain of timers: each go sets when the next is
  const claude = async () => {
    let next = limitsMs;
    await guard("claude limits", async () => { next = await claudeNow(); });
    if (stopped) return;
    claudeTimer = setTimeout(claude, next);
    claudeTimer.unref?.();
  };

  const timers = [setInterval(codex, limitsMs), setInterval(gemini, limitsMs), setInterval(days, daysMs)];
  for (const t of timers) t.unref?.();
  const wait = claudeAt ? Math.min(limitsMs, claudeAt + limitsMs - now()) : 0;
  let first;
  if (wait > 0) {
    claudeTimer = setTimeout(claude, wait);
    claudeTimer.unref?.();
    first = Promise.all([codex(), gemini(), days()]);
  } else first = Promise.all([claude(), codex(), gemini(), days()]);
  return {
    /** The cached records, as they stand: never waits. */
    records: () => ({ claude: recs.claude, codex: recs.codex, gemini: recs.gemini }),
    /** Resolves when the first round (both limits and both days) is in: for the tests and the Target comparison. A
     *  Claude probe deferred by fresh cached limits isn't waited for. */
    ready: () => first,
    stop: () => { stopped = true; clearTimeout(claudeTimer); for (const t of timers) clearInterval(t); },
  };
}
