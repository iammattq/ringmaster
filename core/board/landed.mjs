// T525: done to main, the testing redesign's headline number (private/specs/testing-landing-queue.md, "How we'll know"),
// for the project open on the board: the median minutes from a card's first done to its PR's merge (main), the median
// rounds, and how many cards landed, per local day (Metrics' Month chart) and per release (Metrics' Releases tile); from
// `ringmaster stats fast`'s per-card rows (core/stats.mjs fastLane), never derived again. A card landed whose
// done→main is unknown ("?" in stats fast: no done record, or a merge before its done) is out of both medians and
// counted as skipped. Only a card with a `launched` event has a row, so a day or release before the project's first
// one is not recorded, never zero. Served as GET /api/landed.
// T533 adds, beside it: the split at the designer's go (done to go, go to main: the go is the card's `queuedAt` on the
// landing queue's landed round line, T531's <state>/landing-rounds.jsonl; a card with none is out of the split and
// counted as `noGo`, one whose go falls outside its done to merge as `badGo`, T550), the slowest tenth (done to main's nearest-rank 90th percentile, none under TENTH_MIN measured
// cards), and waiting now (the live queue's cards whose wait is past the config's `landingStuckMins`).
import { projectPaths, stateFor } from "../paths.mjs";
import { readJson } from "../queue-lib.mjs";
import { cardsOf, inWindow, windows } from "../metrics.mjs";
import { fastLane, firstDones, readInbox } from "../stats.mjs";
import { readEvents } from "../stamps.mjs";
import { codesOf, readRounds, releaseMins, stuckMins } from "../suite.mjs";
import { completed, gitFor } from "./completed.mjs";
import { readBoard } from "./normalize.mjs";
import { DAYS, daysEnding, median, monthWindow, percentile } from "./month.mjs";
import { localDate } from "./usage-collect.mjs";

/** The day the redesign is measured against (the designer, 2026-12-06); a project's config `doneToMainBaseline` moves it. */
export const BASELINE = "2026-12-06";
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The baseline day for a project's config: its `doneToMainBaseline` when that is a YYYY-MM-DD date, else BASELINE. */
export const baselineOf = (config) => (typeof config?.doneToMainBaseline === "string" && DAY.test(config.doneToMainBaseline) ? config.doneToMainBaseline : BASELINE);

/** Fewer measured cards than this: no slowest tenth (a guess, not a tenth). */
export const TENTH_MIN = 5;
const mins = (xs) => { const m = median(xs); return m === null ? null : Math.round(m); };
/** Medians over a set of fastLane rows (each with its `go`, null when it has none): { landed, measured, minutes, rounds,
 *  skipped, tenth, split: { measured, noGo, badGo, doneToGo, goToMain } }. `split.measured`: the measured cards with a go
 *  between their done and their merge; of the rest, `noGo` have no go in the log and `badGo` a go before their done or
 *  after their merge (no usable go time, T550). */
function sumOf(all) {
  const ok = all.filter(r => r.doneToMergedMs !== null && r.rounds !== null);
  const times = ok.map(r => r.doneToMergedMs / 60_000);
  const tenth = times.length >= TENTH_MIN ? Math.round(percentile(times, 90)) : null;
  const go = ok.filter(r => r.go && r.done && Date.parse(r.go) >= Date.parse(r.done) && Date.parse(r.go) <= Date.parse(r.merged));
  const noGo = ok.filter(r => !r.go).length;
  return {
    landed: all.length, measured: ok.length, minutes: mins(times), rounds: median(ok.map(r => r.rounds)), skipped: all.length - ok.length, tenth,
    split: { measured: go.length, noGo, badGo: ok.length - go.length - noGo, doneToGo: mins(go.map(r => (Date.parse(r.go) - Date.parse(r.done)) / 60_000)), goToMain: mins(go.map(r => Math.max(0, (Date.parse(r.merged) - Date.parse(r.go)) / 60_000 - (r.release ?? 0)))) },
  };
}

const LANDED = new Set(["landed", "landed after a flake", "already passed"]);
/** Each card's go (the designer's go: when it joined the landing queue) from the log's `lines`: { code: iso }, the
 *  `queuedAt` on the newest landed round line naming it (a line's code can be several, "T525, T526"). */
export function goTimes(lines) {
  const out = {};
  for (const l of lines) {
    if (l?.kind !== "round" || !LANDED.has(l.outcome)) continue;
    for (const c of l.cards ?? []) if (c?.queuedAt) for (const code of String(c.code ?? "").split(/,\s*/).filter(Boolean)) out[code] = c.queuedAt;
  }
  return out;
}
/** Each card's minutes waiting for an earlier version's release (T659, suite.mjs releaseMins) between its go and the
 *  newest landed round line naming it: { code: min }. Go to main leaves them out. */
export function releaseTimes(lines) {
  const out = {};
  for (const l of lines) {
    if (l?.kind !== "round" || !LANDED.has(l.outcome)) continue;
    for (const c of l.cards ?? []) if (c?.queuedAt) for (const code of String(c.code ?? "").split(/,\s*/).filter(Boolean)) out[code] = releaseMins(lines, c.branch ?? code, c.queuedAt, l.at);
  }
  return out;
}
/** fastLane rows with each card's `go` (null when the log has none) and `release`, its minutes waiting for an earlier
 *  version's release after its go (0 when none). */
export const withGo = (rows, go, release = {}) => rows.map(r => ({ ...r, go: go[r.code] ?? null, release: release[r.code] ?? 0 }));

/** Waiting now (T533 step 3): the queued cards (held-merges.json's entries) whose wait began more than `limit` minutes
 *  before `now` (one held for an earlier version's release, T658, never), longest first: { limit, cards: [{ code, on, since, mins }] }. A card with no `waiting` (queued before
 *  T531) isn't counted. A card is named as the board's line names it (suite.mjs codesOf: its codes, else its branch's,
 *  never a decide's ID while its branch names the card, T550). */
export function waitingNow(queue, limit, now = Date.now()) {
  const cards = (Array.isArray(queue) ? queue : []).flatMap(h => {
    const since = h?.waiting?.since, t = Date.parse(since);
    // a card held for an earlier version's release (T658) isn't stuck: it waits by the plan, not on the queue
    if (!h?.waiting?.on || h.waiting.on === "release" || !Number.isFinite(t) || now - t <= limit * 60_000) return [];
    const code = codesOf(h).join(", ");
    return [{ code, on: h.waiting.on, since, mins: Math.round((now - t) / 60_000) }];
  });
  return { limit, cards: cards.sort((a, b) => b.mins - a.mins) };
}

/**
 * The cards landed on each of `days` (local), from fastLane rows: { day, recorded, landed, measured, minutes, rounds,
 * skipped }, `minutes` and `rounds` the medians over the measured cards (null when none). `since`: the first launch
 * (ISO); only a day wholly after it is recorded (its own day may hold cards launched before it). `dayOf`: an ISO time's
 * local day.
 */
export function landedDays(rows, days, since, dayOf = (iso) => localDate(Date.parse(iso))) {
  const from = since ? dayOf(since) : null;
  const by = new Map(days.map(d => [d, []]));
  for (const r of rows) if (r?.merged) by.get(dayOf(r.merged))?.push(r);
  return days.map(day => ({ day, recorded: !!from && day > from, ...sumOf(by.get(day)) }));
}

/** Snapshot membership (metrics.mjs snapshot), oldest tag first. Reserve listed codes before assigning
 * legacy windows so even a late legacy tag cannot take a later release's cards. An explicit [] is empty.
 * A listed card without a timing row contributes to skipped, never a zero-minute observation. */
export function landedReleases(rows, releases, since, lines = [], taken = []) {
  const listed = new Set((releases ?? []).filter(r => r?.status === "tagged" && Array.isArray(r.items)).map(r => r.version));
  const closed = new Set(taken.filter(t => t?.closed && t.id).map(t => t.id));
  const merged = new Map(rows.filter(r => r?.merged).map(r => [r.code, r]));
  const claimed = new Set();
  const groups = windows(releases).map(w => {
    const cards = [];
    for (const { item, code } of cardsOf(w, lines)) {
      if (closed.has(item) || closed.has(code) || claimed.has(code ?? item)) continue;
      claimed.add(code ?? item);
      cards.push(merged.get(code) ?? { doneToMergedMs: null, rounds: null });
    }
    return { w, cards };
  });
  return groups.map(({ w, cards }) => {
    const recorded = !!since && w.from !== null && Date.parse(w.from) >= Date.parse(since);
    const all = listed.has(w.version) ? cards : rows.filter(r => r?.merged && !claimed.has(r.code) && inWindow(w, r.merged));
    return { version: w.version, recorded, ...sumOf(all) };
  });
}

/**
 * The Landed reply (LandedReply) for the project at `root`: its name, its days (Month's window: the DAYS ending `end`, or the
 * calendar `month`), its releases, its baseline day, `since` (its first launch, null when none), and `waiting` (waiting
 * now: its live landing queue's cards past its `landingStuckMins`).
 */
export function readLanded({ root, end = localDate(Date.now()), month = null }) {
  const p = projectPaths(root);
  const w = month ? monthWindow(month) : { end, days: DAYS };
  const window = daysEnding(w.end, w.days);
  const events = readEvents(p.data);
  const launches = events.filter(e => e?.kind === "launched");
  const since = launches.map(e => e.at).filter(Boolean).sort()[0] ?? null;
  const codes = [...new Set(launches.flatMap(e => e.codes ?? []))];
  const state = stateFor(p.name);
  const lines = readRounds(state + "/landing-rounds.jsonl");
  const rows = withGo(fastLane(events, firstDones(p.data + "/stats", codes, readInbox(p.inbox))), goTimes(lines), releaseTimes(lines));
  const baseline = baselineOf(p.config);
  const releases = readJson(p.data + "/releases.json", []);
  // Completed's line identities only. Tag placement and per-task stats are unnecessary here.
  const ids = readJson(p.ids, {}).done ?? {};
  const { lines: done } = completed(readBoard(p.board).done, {
    tags: () => [], firstTag: () => null, isCommit: gitFor(p.project).isCommit,
  }, { ids });
  return {
    name: p.name, today: localDate(Date.now()), since, baseline: landedDays(rows, [baseline], since)[0],
    days: landedDays(rows, window, since), releases: landedReleases(rows, releases, since, done, readJson(p.taken, [])),
    waiting: waitingNow(readJson(state + "/held-merges.json", []), stuckMins(p.config)),
  };
}
