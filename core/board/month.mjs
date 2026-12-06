// T471: the Month screen's days (GET /api/month), worked out from the daily rows alone (T468, core/board/usage-days.mjs:
// <usage-days>/<YYYY-MM-DD>.json = { v, rows }). Nothing here reads a transcript, the ring's live usage, the limits
// history or a stats file. The whole machine's rows count (the weekly limit is the machine's), PM and members alike.
//
// Definitions (the spec's, https://claude.ai/artifact/Fw7fYvszcFzDBgEv2dTaJQ):
// - session-hours: a session's unique 10-minute slots across its model rows ÷ 6, summed over sessions;
// - peak: the most distinct sessions replying in one slot;
// - context: the median reply's bucket (CTX_EDGES) from the rows' `ctx` counts; on an even count the lower middle reply;
// - cost per session-hour: priced cost ÷ the session-hours of priced rows (an unpriced row, Codex's and Gemini's for now,
//   is out of both sides); a day under 5 priced session-hours has none, and is out of the median;
// - flagged: cost per session-hour above 1.5 × the window's median; a flagged day names its main model (the most cost)
//   and its top card (the card with the most cost in its rows).
// Models are grouped by family (Opus, Fable, Sonnet, Haiku, Codex, Gemini, Other), as the spec's charts are.
import fs from "node:fs";
import path from "node:path";
import { readJson } from "../queue-lib.mjs";
import { projectPaths } from "../paths.mjs";
import { CTX_EDGES } from "./usage-days.mjs";
import { localDate } from "./usage-collect.mjs";

export const DAYS = 30;
/** Fewer priced session-hours than this: no cost per session-hour, and out of the median. */
export const MIN_HOURS = 5;
export const FLAG_OVER = 1.5;
/** The model families in their charts' order (one colour each on the screen). */
export const FAMILIES = ["Opus", "Fable", "Sonnet", "Haiku", "Codex", "Gemini", "Other"];
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** A row's model family: Codex's and Gemini's by their agent, Claude's by the name. */
export function familyOf(row) {
  if (row.agent === "codex") return "Codex";
  if (row.agent === "gemini") return "Gemini";
  const m = String(row.model ?? "").toLowerCase();
  for (const f of ["Opus", "Fable", "Sonnet", "Haiku"]) if (m.includes(f.toLowerCase())) return f;
  return "Other";
}

const total = (t) => Object.values(t ?? {}).reduce((a, v) => a + (Number(v) || 0), 0);
const round = (x, d = 2) => Math.round(x * 10 ** d) / 10 ** d;
/** The median of numbers (the mean of the two middles on an even count), or null. */
export function median(xs) {
  const s = [...xs].sort((a, b) => a - b);
  if (!s.length) return null;
  const h = s.length >> 1;
  return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2;
}

/** Nearest-rank percentile `p` (0–100) of numbers: the ⌈p/100 × n⌉-th smallest; null when there are none. */
export function percentile(xs, p) {
  const s = [...xs].sort((a, b) => a - b);
  if (!s.length) return null;
  return s[Math.max(0, Math.ceil((p / 100) * s.length) - 1)];
}

/** Session-hours of rows: each session's unique slots, summed, ÷ 6. */
function hoursOf(rows) {
  const by = new Map();
  for (const r of rows) {
    const k = `${r.agent}\t${r.session}`;
    const s = by.get(k) ?? by.set(k, new Set()).get(k);
    for (const x of r.slots ?? []) s.add(x);
  }
  let n = 0;
  for (const s of by.values()) n += s.size;
  return n / 6;
}

/** One day's numbers from its rows (`rows` null: no file for it). */
export function dayOf(day, rows) {
  const recorded = Array.isArray(rows);
  rows = recorded ? rows : [];
  const tokens = {}, cost = {}, cards = new Map(), ctx = new Map(), slots = new Map();
  let pmCost = 0, memberCost = 0, unpriced = 0, pricedCost = 0;
  for (const r of rows) {
    const f = familyOf(r);
    tokens[f] = (tokens[f] ?? 0) + total(r.tokens);
    if (!(f in cost)) cost[f] = null;
    if (r.cost === null || r.cost === undefined) unpriced += r.replies ?? 0;
    else {
      cost[f] = (cost[f] ?? 0) + r.cost;
      pricedCost += r.cost;
      if (r.member === "pm") pmCost += r.cost; else if (r.member) memberCost += r.cost;
      if (r.card) cards.set(r.card, (cards.get(r.card) ?? 0) + r.cost);
    }
    for (const [b, k] of Object.entries(r.ctx ?? {})) ctx.set(Number(b), (ctx.get(Number(b)) ?? 0) + k);
    const key = `${r.agent}\t${r.session}`;
    for (const x of r.slots ?? []) (slots.get(x) ?? slots.set(x, new Set()).get(x)).add(key);
  }
  // no project, or a project but no member (a row the board can't put on a member): both under noProject
  const loose = rows.filter(r => !r.project || !r.member);
  const priced = rows.filter(r => r.cost !== null && r.cost !== undefined);
  const pricedHours = hoursOf(priced);
  // the median reply: on an even count the lower middle one
  let ctxMedian = null;
  const n = [...ctx.values()].reduce((a, k) => a + k, 0);
  if (n) {
    let seen = 0;
    for (const b of [...ctx.keys()].sort((a, c) => a - c)) {
      seen += ctx.get(b);
      if (seen >= Math.ceil(n / 2)) { const i = CTX_EDGES.indexOf(b); ctxMedian = [b, i >= 0 && i + 1 < CTX_EDGES.length ? CTX_EDGES[i + 1] : null]; break; }
    }
  }
  for (const f of Object.keys(cost)) if (cost[f] !== null) cost[f] = round(cost[f], 4);
  let top = null;
  for (const [id, c] of cards) if (!top || c > top.cost) top = { id, cost: round(c) };
  const main = Object.entries(cost).filter(([, c]) => c !== null).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  return {
    day, recorded,
    sessionHours: round(hoursOf(rows)),
    peak: Math.max(0, ...[...slots.values()].map(s => s.size)),
    tokens, cost, pmCost: round(pmCost, 4), memberCost: round(memberCost, 4),
    noProject: { sessionHours: round(hoursOf(loose)), tokens: loose.reduce((a, r) => a + total(r.tokens), 0) },
    unpriced, ctxMedian,
    pricedHours: round(pricedHours),
    costPerHour: pricedHours >= MIN_HOURS ? round(pricedCost / pricedHours, 4) : null,
    flagged: false,
    // kept until the window's median is known: only a flagged day says them
    mainModel: main, topCard: top,
  };
}

/** The local days ending on `end` (YYYY-MM-DD), oldest first. */
export function daysEnding(end, days = DAYS) {
  const [y, m, d] = end.split("-").map(Number);
  const out = [];
  for (let i = days - 1; i >= 0; i--) out.push(localDate(new Date(y, m - 1, d - i, 12).getTime()));
  return out;
}

/**
 * The window's days from each day's rows: `rowsOf(day)` gives the day's rows, or null when it has no file.
 * { days, median }: `median` the window's cost per session-hour median (null when no day has one). A day whose rows
 * can't be worked out (a bad row) goes to `bad(day, error)` and is counted as not recorded.
 */
export function daysOf(rowsOf, { end, days = DAYS, bad = (day, e) => { throw e; } }) {
  const list = daysEnding(end, days).map(day => {
    const rows = rowsOf(day);
    try { return dayOf(day, rows); } catch (e) { bad(day, e); return dayOf(day, null); }
  });
  const med = median(list.map(d => d.costPerHour).filter(v => v !== null));
  for (const d of list) {
    d.flagged = med !== null && d.costPerHour !== null && d.costPerHour > FLAG_OVER * med;
    if (!d.flagged) { delete d.mainModel; delete d.topCard; }
  }
  return { days: list, median: med === null ? null : round(med, 4) };
}

// T495: cards finished per day and member cost per card, from what each project already writes: taken.json's
// `finished.at` (UTC, read as a local day) and stats/<ID>.json's `cost` (members only, core/stats.mjs). A closed card
// doesn't count; a card with no stats file or a null cost still counts as finished, and is out of median and p90.
/** Fewer priced cards than this: no p90 ("needs 10 cards"). */
export const P90_MIN = 10;
const CARD = /^[A-Za-z0-9]{1,24}$/;

/**
 * The window's cards from each project's taken list and stats (pure): `projects` [{ name, taken, stats: { [id]: { cost } } }],
 * `days` the window's local days. { perDay: { [day]: { [project]: n } }, cards: [{ id, project, day, cost }] (by day),
 * cardCost: { median, p90, priced, unknown }, cardsSince: the earliest finish day in any project, or null }.
 */
export function cardsOf(projects, days) {
  const window = new Set(days), cards = [];
  let since = null;
  for (const p of projects) for (const t of Array.isArray(p.taken) ? p.taken : []) {
    const at = t?.finished?.at;
    if (!t?.id || t.closed || typeof at !== "string") continue;
    const ms = Date.parse(at);
    if (!Number.isFinite(ms)) continue;
    const day = localDate(ms);
    if (since === null || day < since) since = day;
    if (!window.has(day)) continue;
    const c = p.stats?.[t.id]?.cost;
    cards.push({ id: String(t.id), project: p.name, day, cost: typeof c === "number" && Number.isFinite(c) ? round(c, 4) : null });
  }
  cards.sort((a, b) => a.day.localeCompare(b.day) || a.project.localeCompare(b.project) || a.id.localeCompare(b.id, "en", { numeric: true }));
  const perDay = {};
  for (const c of cards) { const d = (perDay[c.day] ??= {}); d[c.project] = (d[c.project] ?? 0) + 1; }
  const costs = cards.map(c => c.cost).filter(v => v !== null);
  const med = median(costs), p90 = costs.length >= P90_MIN ? percentile(costs, 90) : null;
  return {
    perDay, cards, cardsSince: since,
    cardCost: { median: med === null ? null : round(med, 4), p90: p90 === null ? null : round(p90, 4), priced: costs.length, unknown: cards.length - costs.length },
  };
}

/**
 * Each project's taken list, and the stats of its cards finished on one of `days` (only those files are read):
 * `projects` [{ name, root }]. A taken.json or a stats file that can't be read is logged and skipped (its card keeps
 * no cost), never fatal; a missing one is simply empty.
 */
export function readCards(projects, days, log = (s) => console.error(s)) {
  const window = new Set(days);
  const read = (file) => {
    let text;
    try { text = fs.readFileSync(file, "utf8"); } catch { return undefined; }
    try { return JSON.parse(text); } catch { log(`board: month: ${file} can't be read; skipped`); return undefined; }
  };
  return projects.map(({ name, root }) => {
    const p = projectPaths(root);
    let taken = read(p.taken) ?? [];
    if (!Array.isArray(taken)) { log(`board: month: ${p.taken} isn't a list; skipped`); taken = []; }
    const stats = {};
    for (const t of taken) {
      const at = t?.finished?.at;
      if (!t || t.closed || typeof at !== "string" || !CARD.test(String(t.id ?? "")) || !window.has(localDate(Date.parse(at) || 0))) continue;
      const s = read(path.join(p.data, "stats", `${t.id}.json`));
      if (s && typeof s === "object") stats[t.id] = s;
    }
    return { name, taken, stats };
  });
}

/** A valid YYYY-MM-DD (a real date), else null. */
export function dayParam(v) {
  if (!DAY.test(v ?? "")) return null;
  const [y, m, d] = v.split("-").map(Number);
  return localDate(new Date(y, m - 1, d, 12).getTime()) === v ? v : null;
}

const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/;
/** A valid YYYY-MM, else null. */
export const monthParam = (v) => (MONTH.test(v ?? "") ? v : null);

/** A calendar month's window: its last day (today, in the month under way) and its day count. */
export function monthWindow(month, today = localDate(Date.now())) {
  const [y, m] = month.split("-").map(Number);
  const last = localDate(new Date(y, m, 0, 12).getTime());
  const end = today.slice(0, 7) === month ? today : last;
  return { end, days: Number(end.slice(8)) };
}

/**
 * The Month reply (MonthReply) from the day files in `dir`: the `days` ending on `end` (today when absent), or with
 * `month` (YYYY-MM) that calendar month (up to today in the month under way). A day without a file is
 * `recorded: false`; one that can't be read is logged and counted as not recorded, never fatal. `since`: the earliest
 * day file's date, or null. `projects` [{ name, root }]: whose finished cards each day counts (T495).
 */
export function readMonth({ dir, end = localDate(Date.now()), days = DAYS, month = null, projects = [], log = (s) => console.error(s) }) {
  if (month) ({ end, days } = monthWindow(month));
  let names = [];
  try { names = fs.readdirSync(dir).filter(f => DAY.test(f.slice(0, -5)) && f.endsWith(".json")).sort(); } catch {}
  const have = new Set(names);
  const rowsOf = (day) => {
    const f = `${day}.json`;
    if (!have.has(f)) return null;
    const file = path.join(dir, f);
    const v = readJson(file, null);
    if (!Array.isArray(v?.rows)) { log(`board: month: ${file} can't be read; its day is shown as not recorded`); return null; }
    return v.rows.filter(r => r && typeof r === "object");
  };
  const bad = (day, e) => log(`board: month: ${path.join(dir, `${day}.json`)} has a bad row (${e?.message ?? e}); its day is shown as not recorded`);
  const { days: list, median: med } = daysOf(rowsOf, { end, days, bad });
  const window = list.map(d => d.day);
  const { perDay, cards, cardCost, cardsSince } = cardsOf(readCards(projects, window, log), window);
  for (const d of list) d.cards = perDay[d.day] ?? {};
  return { end, ...(month ? { month } : {}), days: list, median: med, since: names.length ? names[0].slice(0, -5) : null, cards, cardCost, cardsSince };
}
