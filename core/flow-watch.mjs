// The check-in's flow watch (T767): a PC job, a card or a member's worktree well past its own history rings the PM once,
// before a member's silence alarm would. Pure: core/checkin.mjs reads the files and keeps `seen` in its snapshot.
//
// - A running PC job past JOB_TIMES the p90 of its class's past runs (jobClass; heavy-times.jsonl), both without the wait for a slot (T1103).
// - A card past CARD_TIMES its tier's p90 from its latest fresh launch to its first PR (metrics/events.jsonl), no PR yet.
// - A member's worktree with DIRTY_MIN uncommitted files and no PC run of its branch in RUN_GAP_MIN minutes. (A times
//   line's `tree` is the content's hash, not the folder, so its branch is what ties a run to a worktree.)
// Under MIN_PAST past runs or cards nothing rings. Each rings once, and again each time it has doubled since it last rang.
import { percentile } from "./board/month.mjs";
import { branchCodes } from "./board/origins.mjs";

export const JOB_TIMES = 2, CARD_TIMES = 1.5, MIN_PAST = 5, DIRTY_MIN = 20, RUN_GAP_MIN = 20;
/** Exits that say nothing of a job's usual length: stopped at its limit (124), or its link lost (76, 255). */
const CUT_SHORT = new Set([76, 124, 255]);

/** A job's class: its kind, and its label too unless that leads with a card code ("t774-c": each card's labels are its
 *  own, so they have no history). Codes later in a label are taken out: every "landing T822" is one class. */
export function jobClass({ kind, label } = {}) {
  const words = String(label ?? "").trim(), k = kind ?? "job";
  if (!words || /^[a-z]{1,4}\d/i.test(words)) return k;
  return `${k}: ${words.replace(/\S*\b[a-z]{1,4}\d+[a-z]?\b\S*/gi, "#").replace(/#(?: #)+/g, "#")}`;
}

/** How many of a label's past runs runEnd reads. */
export const END_RUNS = 5;
/** When a running PC job should end (T1066): its start plus the median of its last END_RUNS finished PC runs of exactly
 *  its label, as { at, runs } (`at` in ms). Null when there are none, or it's past that already: never a guess. */
export function runEnd(job, runs = [], now = Date.now()) {
  const secs = runs.filter(r => r?.machine === "pc" && r.kind === job.kind && r.label === job.label && r.code === 0 && Number.isFinite(r.secs)).slice(-END_RUNS).map(r => r.secs);
  const at = secs.length ? Date.parse(job.since) + percentile(secs, 50) * 1000 : NaN;
  return at > now ? { at, runs: secs.length } : null;
}

const mins = (ms) => Math.floor(ms / 60_000);
/** A p90 in words: whole minutes, rounded up. */
const within = (secs) => `${Math.max(1, Math.ceil(secs / 60))} min`;

/** Each launched card's latest fresh launch (a resume isn't one) before its first PR: { <code>: { at, tier, member, pr } }
 *  (`at` and `pr` in ms; no `pr` while it has none). */
export function launches(events = []) {
  const out = {};
  for (const e of [...events].sort((a, b) => Date.parse(a?.at) - Date.parse(b?.at))) {
    const at = Date.parse(e?.at);
    if (!Number.isFinite(at)) continue;
    for (const c of Array.isArray(e.codes) ? e.codes : []) {
      if (out[c]?.pr) continue;
      if (e.kind === "launched" && !e.resume) out[c] = { at, tier: e.tier ?? null, member: e.member ?? "" };
      else if (e.kind === "pr" && e.action === "opened" && out[c]) out[c].pr = at;
    }
  }
  return out;
}

/**
 * The rings at `now` (ms), and what has rung, for the next check-in's `previous`.
 * @param {object} f
 *   `jobs`: queue-watch.json's pcJobs, or null when the sample is stale or blind (no job or worktree rings, no job is forgotten)
 *   `jobsAt`: when that sample was taken; a job's age is its age then, so one that has ended since doesn't ring
 *   `runs`: heavy-times.jsonl's lines, `events`: metrics/events.jsonl's
 *   `cards`: { <code>: <quiet> } the running cards; a quiet one (parked, with the designer, queued to land, or no member on it) holds its ring
 *   `trees`: [{ who, tree, branch, head, dirty, merging, quiet }] the members' worktrees (quiet: parked, or no card)
 * @returns {{ lines: string[], seen: { jobs?: object, cards?: object, trees?: object } }}
 */
export function flowWatch({ now, jobs = [], jobsAt = now, runs = [], events = [], cards = {}, trees = [] }, previous = {}) {
  const lines = [], seen = {};
  const keep = (kind, key, value) => { (seen[kind] ??= {})[key] = value; };
  /** Rings `line` when `size` is new or has doubled since it last rang; else keeps what rang. */
  const ring = (kind, key, size, due, line) => {
    const was = previous[kind]?.[key];
    if (due && !(size < 2 * was)) { lines.push(`alarm: ${line}`); keep(kind, key, size); }
    else if (was !== undefined) keep(kind, key, was);
  };

  if (!jobs) { if (previous.jobs) seen.jobs = previous.jobs; }
  else {
    const past = new Map();
    for (const r of jobs.length ? runs : []) {
      if (r?.machine !== "pc" || !Number.isFinite(r.runSecs ?? r.secs) || CUT_SHORT.has(r.code)) continue;
      const c = jobClass(r);
      (past.get(c) ?? past.set(c, []).get(c)).push(r.runSecs ?? r.secs);
    }
    for (const j of jobs) {
      const c = jobClass(j), secs = past.get(c) ?? [], p90 = percentile(secs, 90);
      const age = Math.min(now, jobsAt) - Date.parse(j.startedAt);
      const due = j.own && j.state === "running" && secs.length >= MIN_PAST && age > JOB_TIMES * p90 * 1000;
      const whose = branchCodes(j.branch).join(", ") || j.member;
      ring("jobs", JSON.stringify([j.pid, j.label, j.branch]), age, due,
        `PC job ${j.label}${whose ? ` (${whose})` : ""} running ${mins(age)} min: 9 in 10 of ${secs.length} past runs like it (${c}) ended within ${within(p90)}`);
    }
  }

  // no events at all is a log that can't be read: nothing rings, nothing is forgotten
  if (!events.length) { if (previous.cards) seen.cards = previous.cards; }
  else {
    const all = launches(events), past = {};
    for (const l of Object.values(all)) if (l.pr && l.tier) (past[l.tier] ??= []).push((l.pr - l.at) / 1000);
    for (const [code, quiet] of Object.entries(cards)) {
      const l = all[code];
      if (!l || l.pr) continue;
      const secs = past[l.tier] ?? [], p90 = percentile(secs, 90), age = now - l.at;
      ring("cards", `${code} ${new Date(l.at).toISOString()}`, age, !quiet && secs.length >= MIN_PAST && age > CARD_TIMES * p90 * 1000,
        `${code}${l.member ? ` (${l.member})` : ""} ${mins(age)} min since its launch with no PR: 9 in 10 tier ${l.tier} cards open one within ${within(p90)} (${secs.length} cards)`);
    }
  }

  for (const t of trees) {
    const key = JSON.stringify([t.tree, t.branch]), was = previous.trees?.[key];
    // what rang shrinks with its pile: a commit, or half of it gone, leaves what's left to double again. A count
    // wavering round DIRTY_MIN is the same pile
    const shrunk = was && (t.head !== was.head || t.dirty < was.files / 2);
    const rang = shrunk ? Math.min(was.files, t.dirty) : was?.files;
    const ran = runs.some(r => (r?.machine === "pc" || r?.on) && (r.branch ?? "") === t.branch && now - Date.parse(r.at) < RUN_GAP_MIN * 60_000)
      || (jobs ?? []).some(j => (j.branch ?? "") === t.branch);
    // with no sample (jobs null) a run may be going: hold the ring
    if (jobs && t.dirty >= DIRTY_MIN && !t.merging && !t.quiet && !ran && !(t.dirty < 2 * rang)) {
      lines.push(`alarm: ${t.who} has ${t.dirty} uncommitted files and no PC run in ${RUN_GAP_MIN} min (${t.branch || "a detached head"}): ask it to test and commit`);
      keep("trees", key, { files: t.dirty, head: t.head });
    } else if (rang >= DIRTY_MIN) keep("trees", key, { files: rang, head: t.head });
  }
  return { lines, seen };
}
