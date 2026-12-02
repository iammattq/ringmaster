// T184: the designer's Claude and Codex usage against their limits, for the icon beside the bell (ly1/UsageButton.tsx).
// GET /api/usage (core/board/usage.mjs) answers Omarchy's records, trimmed; this is their shape and the popover's words,
// written as Omarchy's agents panel writes them (Panel.qml: the percentage, "Resets in 2h 10m", tokens as "447.4M").
import { useEffect, useState } from 'react';

export type UsageLimit = { title: string; percent: number; resetsAt: string | null };
export type UsageRecord = {
  name: string
  tier: string | null
  /** the collector's status line (signed out, an endpoint failing), when it has one */
  note: string | null
  /** why the limits are missing or old (the endpoint rate limiting, a sign-in to redo), when the server says (T203) */
  help?: string | null
  updatedAt: string | null
  /** when the limits were read, when the server says: limits the collector kept from an earlier read can be old (T203) */
  limitsAt?: string | null
  limits: UsageLimit[]
  days: { date: string; tokens: number }[]
};
export type Usage = { claude: UsageRecord | null; codex: UsageRecord | null; gemini?: UsageRecord | null };
/** The agents, in the popover's and the rings' order (T409: Gemini third). */
export const AGENT_KEYS = ['claude', 'codex', 'gemini'] as const;

/** At or past this a limit (and the icon) turns the urgent colour, as Omarchy's does. */
export const URGENT = 0.9;
/** A record older than this says so instead of passing as live. */
export const STALE_MS = 3600_000;
const POLL_MS = 60_000;

const record = (v: unknown): v is UsageRecord => !!v && typeof v === 'object' && Array.isArray((v as UsageRecord).limits) && Array.isArray((v as UsageRecord).days);
/** The reply, or null when it isn't one. */
export function parseUsage(v: unknown): Usage | null {
  if (!v || typeof v !== 'object') return null;
  const { claude, codex, gemini } = v as Record<string, unknown>;
  return { claude: record(claude) ? claude : null, codex: record(codex) ? codex : null, gemini: record(gemini) ? gemini : null };
}

/** The records' agents, in order, with their key. */
export const agentsOf = (u: Usage | null) => (u ? AGENT_KEYS.flatMap(k => (u[k] ? [{ key: k, rec: u[k]! }] : [])) : []);

/** A record's limits as of `now`: a window whose reset has passed since the record was read reads 0%, no reset. */
export const limitsAt = (rec: UsageRecord, now: number): UsageLimit[] =>
  rec.limits.map(l => (l.resetsAt && Date.parse(l.resetsAt) <= now ? { ...l, percent: 0, resetsAt: null } : l));

/** Each agent's fullest limit as of `now`, in the popover's order (T349: a ring per agent); null for one with no limits. */
export const agentTops = (u: Usage | null, now: number) =>
  agentsOf(u).map(({ key, rec }) => ({ key, agent: rec.name, limit: limitsAt(rec, now).reduce<UsageLimit | null>((top, l) => (!top || l.percent > top.percent ? l : top), null) }));

/** The icon's accessible name: "Usage: Claude Code 67% of weekly, Codex 12% of session". */
export const usageLabel = (tops: ReturnType<typeof agentTops>) =>
  'Usage: ' + tops.map(t => (t.limit ? `${t.agent} ${percentText(t.limit.percent)} of ${t.limit.title.toLowerCase()}` : `${t.agent} no limits`)).join(', ');

/** "67%" */
export const percentText = (p: number) => Math.round(p * 100) + '%';

/** Omarchy's countdown: "2d 3h", "2h 10m", "5m" (never under 1m). */
export function duration(ms: number) {
  const minutes = Math.floor(ms / 60000), hours = Math.floor(minutes / 60), days = Math.floor(hours / 24);
  if (days > 0) return `${days}d ${hours % 24}h`;
  if (hours > 0) return `${hours}h ${minutes % 60}m`;
  return `${Math.max(1, minutes)}m`;
}

/** "Resets in 2h 10m", or '' with no reset ahead. */
export function resetText(resetsAt: string | null, now: number) {
  const ms = resetsAt ? Date.parse(resetsAt) - now : NaN;
  return ms > 0 ? `Resets in ${duration(ms)}` : '';
}

/** "Updated 4m ago" ("just now" under a minute); older than an hour it says it isn't current. */
export function updatedText(updatedAt: string | null, now: number): { text: string; stale: boolean } {
  const ms = updatedAt ? now - Date.parse(updatedAt) : NaN;
  if (!Number.isFinite(ms)) return { text: 'Not updated', stale: true };
  if (ms > STALE_MS) return { text: `Last updated ${duration(ms)} ago, not current`, stale: true };
  return { text: ms < 60_000 ? 'Updated just now' : `Updated ${duration(ms)} ago`, stale: false };
}

/** Limits read longer ago than this (three of the collector's 5-minute checks) say how old they are. */
export const LIMITS_STALE_MS = 15 * 60_000;
/** "Limits from 40m ago" when the record's limits are older than LIMITS_STALE_MS, else ''. */
export function limitsAgeText(rec: UsageRecord, now: number) {
  const ms = rec.limitsAt && rec.limits.length ? now - Date.parse(rec.limitsAt) : NaN;
  return ms > LIMITS_STALE_MS ? `Limits from ${duration(ms)} ago` : '';
}

/** Omarchy's token count: "447.4M", "3.2K", "1.2B", "12". */
export function tokens(n: number) {
  if (n >= 1e9) return (n / 1e9).toFixed(1) + 'B';
  if (n >= 1e6) return (n / 1e6).toFixed(1) + 'M';
  if (n >= 1e3) return (n / 1e3).toFixed(1) + 'K';
  return String(Math.round(n));
}

/** The local date as YYYY-MM-DD (the records' days are the laptop's local dates). */
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
/** A day row's label: "Today" for today, else the weekday ("Mon"). */
export function dayLabel(date: string, now: number) {
  if (date === ymd(new Date(now))) return 'Today';
  const d = new Date(date + 'T00:00:00');
  return Number.isNaN(d.getTime()) ? date : ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getDay()]!;
}

/** The records from the board's server, fetched now and each minute, with the time they're read against (the
 *  countdowns move with it). null until the first answer, and when the server has none (a demo build, an older server). */
export function useUsage() {
  const [usage, setUsage] = useState<Usage | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    let stop = false;
    const get = () => fetch('/api/usage', { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null)).then(v => { if (!stop) { setUsage(parseUsage(v)); setNow(Date.now()); } })
      .catch(() => { if (!stop) setNow(Date.now()); });
    void get();
    const t = setInterval(get, POLL_MS);
    return () => { stop = true; clearInterval(t); };
  }, []);
  return { usage, now };
}
