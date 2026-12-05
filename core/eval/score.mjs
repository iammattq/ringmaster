// The eval's scores (T183, private/specs/T177-plan.md "The eval (M5)"): each run of a frozen card gives
//   { card, pass, backs, refusals, interventions, usd, minutes, pc, heavy }
// and a card's runs give its medians. `pc` is "on" when the run's team had the PC for its heavy jobs, "off" when they
// went to the laptop (T244; evals before T244 had no PC, so a run without `pc` counts as "off"); `heavy` counts the
// heavy jobs that ran on each machine. A card whose PC differs from the last eval's isn't like for like: the record
// says so in `unlike` and the summary names it, beside (never as) a regression. A whole eval goes in <data>/metrics/eval-<version>.json, compared with the last
// one before it: a regression is a hidden test that failed, interventions that went up, or a median $ more than 30%
// above the last eval's. With no earlier eval the run is the baseline and says so; `--baseline` makes one on purpose (T461).
// T461: a run also gives the PM's own work, `pm` { turns, wakes: { member, checkin, … }, in, out, usd }, and the members',
// `members` { in, out, usd } (measure.mjs pmMeasures, teamMeasures), and a card's medians carry them: pmTurns, pmUsd,
// memberUsd, pmIn, pmOut, memberIn, memberOut, and `wakes` per trigger. Runs before T461 have neither: their medians are null.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { WAKES } from "../metrics.mjs";

export const COST_RISE = 0.3;
const NUMBERS = ["backs", "refusals", "interventions", "usd", "minutes"];
/** The PM's and the members' numbers of a run (T461), by the median's name. */
const SPLIT = {
  pmTurns: r => r.pm?.turns, pmUsd: r => r.pm?.usd, memberUsd: r => r.members?.usd,
  pmIn: r => r.pm?.in, pmOut: r => r.pm?.out, memberIn: r => r.members?.in, memberOut: r => r.members?.out,
};

/** The median of the numbers given (nulls left out); null when none. Two runs give their mean. */
export function median(xs) {
  const v = xs.filter(x => typeof x === "number" && Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const m = v.length >> 1;
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}

const round = (n, d = 2) => (n === null ? null : Math.round(n * 10 ** d) / 10 ** d);

const pcOf = (r) => (r.pc === "on" ? "on" : "off");
/** "on", "off" or "mixed" over a card's runs. */
const pcOfRuns = (runs) => { const p = [...new Set(runs.map(pcOf))]; return p.length === 1 ? p[0] : p.length ? "mixed" : "off"; };

/** Where heavy jobs went, as the designer reads it: "PC on, heavy jobs 2 on the PC, 1 on the laptop". `r`: a run, or a
 *  card's summary ({ pc, heavy }). */
export function whereText(r) {
  const h = r.heavy ?? {}, n = (h.pc ?? 0) + (h.laptop ?? 0);
  const jobs = !r.heavy ? "heavy jobs not counted" : !n ? "no heavy jobs" : `heavy jobs ${[h.pc ? `${h.pc} on the PC` : "", h.laptop ? `${h.laptop} on the laptop` : ""].filter(Boolean).join(", ")}`;
  return `PC ${r.pc === "mixed" ? "on for some runs" : pcOf(r)}, ${jobs}`;
}

/** A card's runs as { runs, passes, pass, median, pc, heavy }: pass only when every run's hidden test passed; `pc` "on",
 *  "off" or "mixed" over its runs; `heavy` the jobs on each machine, summed. */
export function cardSummary(runs) {
  const med = {};
  for (const k of NUMBERS) med[k] = round(median(runs.map(r => r[k])), k === "usd" ? 2 : 1);
  for (const [k, f] of Object.entries(SPLIT)) med[k] = round(median(runs.map(f)), /Usd$/.test(k) ? 2 : 1);
  med.wakes = runs.some(r => r.pm?.wakes) ? Object.fromEntries(WAKES.map(w => [w, round(median(runs.map(r => r.pm?.wakes?.[w])), 1)])) : null;
  const passes = runs.filter(r => r.pass === true).length;
  const heavy = { pc: 0, laptop: 0 };
  for (const r of runs) { heavy.pc += r.heavy?.pc ?? 0; heavy.laptop += r.heavy?.laptop ?? 0; }
  return { runs, passes, pass: runs.length > 0 && passes === runs.length, median: med, pc: pcOfRuns(runs), heavy };
}

/** The cards whose PC differs from the last eval's: their numbers aren't like for like. */
export function unlike(cards, last) {
  const out = [];
  for (const [id, c] of Object.entries(cards)) {
    const was = last?.cards?.[id];
    if (!was) continue;
    const then = was.pc ?? pcOfRuns(was.runs ?? []);
    if (then !== c.pc) out.push({ card: id, detail: `${id}: the PC was ${then} for ${last.version}'s heavy jobs and is ${c.pc} now, so its numbers aren't like for like` });
  }
  return out;
}

/** The regressions of `cards` ({ id: cardSummary }) against `last` (the last eval's file, or null). */
export function regressions(cards, last) {
  const out = [];
  for (const [id, c] of Object.entries(cards)) {
    if (!c.pass) out.push({ card: id, what: "hidden test", detail: `${id}: the hidden test failed (${c.runs.length - c.passes} of ${c.runs.length} runs)` });
    const was = last?.cards?.[id]?.median;
    if (!was) continue;
    const now = c.median;
    if (now.interventions !== null && was.interventions !== null && now.interventions > was.interventions)
      out.push({ card: id, what: "interventions", detail: `${id}: interventions went up, ${was.interventions} → ${now.interventions}` });
    if (now.usd !== null && was.usd !== null && was.usd > 0 && now.usd > was.usd * (1 + COST_RISE))
      out.push({ card: id, what: "cost", detail: `${id}: median $ rose ${Math.round((now.usd / was.usd - 1) * 100)}%, $${was.usd} → $${now.usd}` });
  }
  return out;
}

/** Versions in order: "v0.9.0" < "v0.10.0". */
export function versionCompare(a, b) {
  const n = v => String(v).replace(/^v/, "").split(/[.-]/).map(x => (/^\d+$/.test(x) ? Number(x) : x));
  const x = n(a), y = n(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if (x[i] === y[i]) continue;
    if (x[i] === undefined) return -1;
    if (y[i] === undefined) return 1;
    return typeof x[i] === "number" && typeof y[i] === "number" ? x[i] - y[i] : String(x[i]) < String(y[i]) ? -1 : 1;
  }
  return 0;
}

export const evalFile = (metricsDir, version) => path.join(metricsDir, `eval-${version}.json`);

/** The newest eval file in `metricsDir` before `version` (by version), parsed; null when there is none. */
export function lastEval(metricsDir, version) {
  let names = [];
  try { names = fs.readdirSync(metricsDir); } catch { return null; }
  const versions = names.map(f => /^eval-(.+)\.json$/.exec(f)?.[1]).filter(v => v && versionCompare(v, version) < 0).sort(versionCompare);
  for (const v of versions.reverse()) {
    try { return JSON.parse(fs.readFileSync(evalFile(metricsDir, v), "utf8")); } catch {}
  }
  return null;
}

/**
 * The eval's record from every run ({ card, … } in any order): per card its summary, the regressions against `last`,
 * and whether this is the baseline (no earlier eval).
 */
export function evalRecord({ version, harness = null, at = new Date().toISOString(), runs, last = null, baseline = false }) {
  const cards = {};
  for (const r of runs) (cards[r.card] ??= []).push(r);
  for (const id of Object.keys(cards)) cards[id] = cardSummary(cards[id]);
  if (baseline) last = null;
  const base = !last;
  return {
    v: 1, version, at, harness,
    against: last?.version ?? null,
    baseline: base,
    note: baseline ? "the baseline later evals are compared with (made with --baseline)" : base ? "the first eval: the baseline later evals are compared with" : `compared with the eval of ${last.version}`,
    cards,
    regressions: regressions(cards, last),
    unlike: unlike(cards, last),
  };
}

/** Writes the record to <metricsDir>/eval-<version>.json; returns the path. */
export function writeEval(metricsDir, record) {
  fs.mkdirSync(metricsDir, { recursive: true });
  const f = evalFile(metricsDir, record.version);
  fs.writeFileSync(f + ".tmp", JSON.stringify(record, null, 2) + "\n");
  fs.renameSync(f + ".tmp", f);
  return f;
}

/** Tokens as "1.2M" / "340k" / "900". */
export const kTok = (n) => (n == null ? "?" : n >= 1e6 ? `${round(n / 1e6, 1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n));
/** A card's wake medians as "member 3, check-in 1, …" (the triggers that woke it). */
export const wakesText = (w) => (!w ? "?" : WAKES.filter(k => w[k]).map(k => `${k === "checkin" ? "check-in" : k} ${w[k]}`).join(", ") || "none");

/** The record as the designer reads it: one line per card, then the regressions or the baseline note. */
export function summaryText(record) {
  const lines = [`Eval ${record.version}${record.baseline ? " (baseline)" : ` against ${record.against}`}:`];
  for (const [id, c] of Object.entries(record.cards)) {
    const m = c.median;
    lines.push(`  ${id}: hidden test ${c.passes}/${c.runs.length}, send-backs ${m.backs}, refusals ${m.refusals}, interventions ${m.interventions}, $${m.usd ?? "?"}, ${m.minutes ?? "?"} min (medians); ${whereText(c)}`);
    if (m.pmTurns != null) lines.push(`    PM: ${m.pmTurns} turns, $${m.pmUsd ?? "?"}, ${kTok(m.pmIn)} in / ${kTok(m.pmOut)} out; members: $${m.memberUsd ?? "?"}, ${kTok(m.memberIn)} in / ${kTok(m.memberOut)} out; wakes ${wakesText(m.wakes)}`);
  }
  for (const u of record.unlike ?? []) lines.push(`  Not like for like: ${u.detail}`);
  if (record.baseline) lines.push(`  ${record.note}`);
  lines.push(record.regressions.length ? `  Regressions:\n${record.regressions.map(r => "    - " + r.detail).join("\n")}` : "  No regressions.");
  return lines.join("\n");
}

/**
 * The Cut item's line offering the eval (never run on its own): in a project with frozen cards (eval/cards/), when there
 * is no eval yet, or core/ or playbook/ changed since the harness the last one ran. Null otherwise.
 */
export function evalOffer(root, metricsDir) {
  if (!fs.existsSync(path.join(root, "eval/cards"))) return null;
  const last = lastEval(metricsDir, "v999999");
  const run = "`ringmaster eval --version <v>` runs each frozen card twice with scratch teams";
  if (!last) return `No eval yet: ${run}, and the first one is the baseline (so far one trial run of T154: $1.10, 2 min; T164 and T165 not run yet).`;
  const all = Object.values(last.cards ?? {}).flatMap(c => c.runs ?? []);
  const usd = Math.round(all.reduce((a, r) => a + (r.usd ?? 0), 0) * 100) / 100, min = Math.round(all.reduce((a, r) => a + (r.minutes ?? 0), 0));
  if (last.harness) {
    try {
      execFileSync("git", ["-C", root, "diff", "--quiet", last.harness, "HEAD", "--", "core", "playbook"], { stdio: "ignore" });
      return null;
    } catch {}
  }
  return `core/ or playbook/ changed since the last eval (${last.version}): ${run}, compared with it (the last one took $${usd} and ${min} min in all). Your call.`;
}
