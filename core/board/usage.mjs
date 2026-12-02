// T184: the designer's Claude and Codex usage against their limits, for the icon beside the bell (board/src/ly1/
// UsageButton.tsx). The records come from the board server's own collector (T188, core/board/usage-collect.mjs), in
// the shape Omarchy's collectors print; GET /api/usage (core/board/server.mjs) answers each agent's record trimmed to
// what the popover draws, or null while it has none. RINGMASTER_USAGE_DIR, when set, reads records from that folder
// instead (<agent>.json: the captures' fixtures) and no collector runs. Omarchy's own files are never read.
import fs from "node:fs";
import path from "node:path";

export const AGENTS = ["claude", "codex", "gemini"];

/** The fixture folder, or "" when the collector serves. */
export const usageDir = () => process.env.RINGMASTER_USAGE_DIR || "";

// a limit's title, as Omarchy's panel names it (Panel.qml windowTitle): Weekly, Monthly, Session, else the label
const isLong = (t) => t.includes("week") || t.includes("7-day") || t.includes("seven") || t.includes("month") || t.includes("30-day");
export function windowTitle(label) {
  const text = String(label ?? "").toLowerCase();
  if (text.includes("month")) return "Monthly";
  if (isLong(text)) return "Weekly";
  if (text.includes("session") || /(\d+)\s*-?\s*h(?:our)?\b/.test(text) || /(\d+)\s*-?\s*m(?:in(?:ute)?s?)?\b/.test(text)) return "Session";
  const plain = String(label ?? "").replace(/\s*\(.*\)\s*/, "").trim();
  return plain || "Limit";
}

/** One record trimmed: { name, tier, note, help, updatedAt, limitsAt, limits: [{ title, percent, resetsAt }], days: [{ date,
 *  tokens }] }. `help` says why the limits are missing or old; `limitsAt` is when the limits were read, when the record
 *  says (the collector's, T203).
 *  A window whose reset has passed reads 0% with no reset, as Omarchy's does. `mtime` stands in for a missing updatedAt. */
export function trim(rec, { now = Date.now(), mtime } = {}) {
  if (!rec || typeof rec !== "object" || Array.isArray(rec)) return null;
  const limits = [];
  for (const l of Array.isArray(rec.limits) ? rec.limits : []) {
    // a limit with no number for its percent (missing, null, a string) is dropped, not read as 0%; over 1 reads full
    if (typeof l?.percent !== "number" || !Number.isFinite(l.percent) || l.percent < 0) continue;
    const percent = Math.min(1, l.percent);
    const reset = Date.parse(String(l.resetsAt ?? ""));
    const expired = Number.isFinite(reset) && reset <= now;
    limits.push({
      title: typeof l.title === "string" && l.title ? l.title : windowTitle(l.label),
      percent: expired ? 0 : percent,
      resetsAt: !expired && Number.isFinite(reset) ? new Date(reset).toISOString() : null,
    });
  }
  // recentDays' messageCount is the day's tokens (Omarchy's panel reads it so)
  const days = (Array.isArray(rec.recentDays) ? rec.recentDays : [])
    .filter(d => typeof d?.date === "string")
    .map(d => ({ date: d.date, tokens: Math.max(0, Number(d.messageCount) || 0) }));
  const at = Date.parse(String(rec.updatedAt ?? ""));
  const limitsAt = Date.parse(String(rec.limitsUpdatedAt ?? ""));
  const note = typeof rec.usageStatusText === "string" && rec.usageStatusText ? rec.usageStatusText : null;
  // why the limits are missing or old (T203): the help beside a note, else the last failed probe's reason
  const help = note ? rec.authHelpText : rec.probeError;
  return {
    name: typeof rec.name === "string" && rec.name ? rec.name : String(rec.id ?? ""),
    tier: typeof rec.tierLabel === "string" && rec.tierLabel ? rec.tierLabel : null,
    note,
    help: typeof help === "string" && help && help !== note ? help : null,
    updatedAt: Number.isFinite(at) ? new Date(at).toISOString() : mtime ? new Date(mtime).toISOString() : null,
    limitsAt: Number.isFinite(limitsAt) ? new Date(limitsAt).toISOString() : null,
    limits,
    days,
  };
}

/** Each agent's trimmed record from the collector's cache (`records`, { claude, codex, gemini }), null for one with none. */
export function servedUsage(records, now = Date.now()) {
  const out = {};
  for (const id of AGENTS) out[id] = trim(records?.[id] ?? null, { now });
  return out;
}

/** Each agent's trimmed record from `dir`, or null for one whose file is missing, unreadable or not a record. */
export function readUsage(dir = usageDir(), now = Date.now()) {
  const out = {};
  if (!dir) return Object.fromEntries(AGENTS.map(id => [id, null]));
  for (const id of AGENTS) {
    const file = path.join(dir, `${id}.json`);
    try {
      out[id] = trim(JSON.parse(fs.readFileSync(file, "utf8")), { now, mtime: fs.statSync(file).mtimeMs });
    } catch {
      out[id] = null;
    }
  }
  return out;
}
