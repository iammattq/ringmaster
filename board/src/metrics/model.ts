// The Metrics screen's numbers (T182, the T177 plan's "The screen (M6)"), read only from the release snapshots the
// state carries (core/metrics.mjs writes them; core/board/state.mjs readMetrics). Nothing here guesses: a field the
// snapshot left null (it names it in `partial`) stays null, and the screen says "not recorded yet".
import type { EvalSum, LandedReply, LedgerSplit, MetricsSnapshot } from '../../../core/types';
import { minutes } from './landed-data';

/** A release with fewer merged cards than this isn't compared, and its sparkline point is hollow (as the CLI's deltas). */
export const SMALL = 3;

export type TileKey = 'askToMain' | 'followUps' | 'minutes' | 'breakages' | 'usd' | 'merged' | 'cardsPerDay' | 'pmTurns' | 'tokens' | 'suite' | 'doneToMain';
/** `say`: a sparkline point's value in its tooltip, where the snapshot's unit isn't the tile's (the suite's secs).
 *  `flat` (T608): the smallest change that means something, in the snapshot's own unit; a change under it is marked
 *  flat. Null: the figure has no good direction (merged cards, cards per day), its change is never marked. */
export type TileSpec = { key: TileKey; label: string; path: string; downIsGood: boolean; flat: number | null; format: (n: number) => string; say?: (n: number) => string };

const trim = (n: number, places: number) => String(Number(n.toFixed(places)));
/** Tokens as "1.2M" / "340k" / "900". */
export const kTok = (n: number) => (n >= 1e6 ? `${trim(n / 1e6, 1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(Math.round(n)));
const pct = (n: number) => `${Math.round(n * 100)}%`;
/** The tiles (T608): the key five the designer steers by first, in KEY's order (T607's ask to main and follow-up share,
 *  T525's done to main, your minutes per card, breakages per card), then the supporting ones in the plan's order: $ per
 *  card, merged cards; T461's cards per day, the PM's own turns per card and tokens per card (PM and members, every prompt
 *  token read and output); then the whole suite's average time on the PC (T340), kept in secs, shown in minutes to one
 *  place. A snapshot before v 3 has no T461 field, one before T607 no ask to main or follow-ups: those read "not recorded
 *  yet". Each `flat` is the report's (T608): about a tenth of a usual release's value, or one card's worth. */
export const TILES: TileSpec[] = [
  // T607: queued to main, its median, minutes; a usual release's is hours, so under 15 min is noise
  { key: 'askToMain', label: 'ask to main (median)', path: 'askToMain.medianMin', downIsGood: true, flat: 15, format: minutes, say: minutes },
  // T607: the share of cards queued from another card's review; fewer is better (reviews made less work); one card in 20 is 5 points
  { key: 'followUps', label: 'cards from reviews', path: 'followUps.share', downIsGood: true, flat: 0.05, format: pct, say: pct },
  // T525: not in the snapshot: joined in from GET /api/landed by withLanded; tens of minutes, so under 5 min is noise
  { key: 'doneToMain', label: 'done to main (median)', path: 'doneToMain.minutes', downIsGood: true, flat: 5, format: minutes, say: minutes },
  { key: 'minutes', label: 'your minutes per card', path: 'perCard.minutes', downIsGood: true, flat: 0.25, format: n => trim(n, 1) },
  // one breakage over 20 cards is 0.05: anything less isn't a breakage's worth
  { key: 'breakages', label: 'breakages per card', path: 'perCard.breakages', downIsGood: true, flat: 0.05, format: n => trim(n, 2) },
  { key: 'usd', label: '$ per card', path: 'perCard.usd', downIsGood: true, flat: 0.5, format: n => '$' + n.toFixed(2) },
  { key: 'merged', label: 'merged cards', path: 'cards.merged', downIsGood: false, flat: null, format: n => String(n) },
  { key: 'cardsPerDay', label: 'cards per day', path: 'cardsPerDay', downIsGood: false, flat: null, format: n => trim(n, 1) },
  { key: 'pmTurns', label: 'PM turns per card', path: 'perCard.pmTurns', downIsGood: true, flat: 2, format: n => trim(n, 1) },
  { key: 'tokens', label: 'tokens per card', path: 'perCard.tokens.total', downIsGood: true, flat: 1e6, format: kTok },
  { key: 'suite', label: 'average test run (min)', path: 'suite.avgSecs', downIsGood: true, flat: 10, format: n => (n / 60).toFixed(1), say: n => `${(n / 60).toFixed(1)} min` },
];
/** The key figures (D-keymetrics): the five the designer steers by, set apart at the top of the release. */
export const KEY: TileKey[] = ['askToMain', 'followUps', 'doneToMain', 'minutes', 'breakages'];

/** A snapshot with its release's done to main (T525), read live from the project's events, not written at the tag. */
export type WithLanded = MetricsSnapshot & { doneToMain?: { minutes: number | null } };
/** `list` with each release's done-to-main median from `releases` (GET /api/landed); a release before the first launch,
 *  or missing, has none: its tile reads "not recorded yet". */
export const withLanded = (list: MetricsSnapshot[], releases: LandedReply['releases'] | undefined): WithLanded[] =>
  list.map(s => {
    const r = releases?.find(x => x.version === s.version);
    return { ...s, doneToMain: { minutes: r?.recorded ? r.minutes : null } };
  });

/** A dotted path's value in a snapshot: a number, or null (missing, null, or not a number). */
export function valueAt(s: MetricsSnapshot, path: string): number | null {
  const v = path.split('.').reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined), s);
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/** Whether a snapshot left `path` unfilled: named in its partial list (the field or a parent of it), or null. */
export const isPartial = (s: MetricsSnapshot, path: string) =>
  s.partial.some(p => p === path || path.startsWith(p + '.')) || valueAt(s, path) === null;

/** A release under SMALL merged cards (its count known). */
export const small = (s: MetricsSnapshot) => s.cards.merged !== null && s.cards.merged < SMALL;

/** Why a tile has no change: no earlier release, a value (or a merged count) missing on either side, or a release
 *  known to be too small to compare. */
export type NoChange = 'first' | 'partial' | 'small';
export type Change = { by: number; better: boolean | null; against: string } | { none: NoChange; against?: string; mine?: boolean };

/** `now`'s change at `path` since `prev` (the release before it): `by` now minus then, `better` by the tile's
 *  direction (null for no change). None, partial, when either value or either release's merged count is null (`mine`:
 *  now's own value or count is); none, small, when either release has a known count under SMALL. */
export function changeOf(now: MetricsSnapshot, prev: MetricsSnapshot | undefined, spec: Pick<TileSpec, 'path' | 'downIsGood'>): Change {
  if (!prev) return { none: 'first' };
  const a = valueAt(now, spec.path), b = valueAt(prev, spec.path);
  if (a === null || b === null || now.cards.merged === null || prev.cards.merged === null) return { none: 'partial', against: prev.version, mine: a === null || now.cards.merged === null };
  if (small(now) || small(prev)) return { none: 'small', against: prev.version };
  const by = Number((a - b).toFixed(4));
  return { by, better: by === 0 ? null : spec.downIsGood ? by < 0 : by > 0, against: prev.version };
}

/** A change's mark (T608): better or worse by the figure's direction, flat under its threshold. */
export type Mark = 'better' | 'worse' | 'flat';

/** `change`'s mark: none when the figure has no good direction, the change has none (first, partial, small), or either
 *  release names the figure in its partial list (a median over some of the cards isn't steered by); flat when the
 *  change is under the figure's threshold, or too small to show at its places. */
export function markOf(change: Change, spec: Pick<TileSpec, 'path' | 'flat' | 'format'>, now: MetricsSnapshot | undefined, prev: MetricsSnapshot | undefined): Mark | null {
  if (spec.flat === null || 'none' in change || !now || !prev || isPartial(now, spec.path) || isPartial(prev, spec.path)) return null;
  if (Math.abs(change.by) < spec.flat || spec.format(Math.abs(change.by)) === spec.format(0)) return 'flat';
  return change.better ? 'better' : 'worse';
}

export type Tile = TileSpec & { value: number | null; change: Change; mark: Mark | null; points: Point[] };

/** A sparkline point per release, oldest first: its value (null: partial, the line bridges it dashed), hollow when the
 *  release had under SMALL merged cards. */
export type Point = { version: string; value: number | null; hollow: boolean };

export const pointsOf = (list: MetricsSnapshot[], path: string): Point[] =>
  list.map(s => ({ version: s.version, value: valueAt(s, path), hollow: small(s) }));

/** The latest release's tiles, each with its change since the release before, that change's mark and its sparkline. */
export function tilesOf(list: MetricsSnapshot[]): Tile[] {
  const now = list.at(-1), prev = list.at(-2);
  return TILES.map(spec => {
    const change: Change = now ? changeOf(now, prev, spec) : { none: 'first' };
    return { ...spec, value: now ? valueAt(now, spec.path) : null, change, mark: markOf(change, spec, now, prev), points: pointsOf(list, spec.path) };
  });
}

/** What a tile without a value says in its place. */
export const NOT_RECORDED = 'not recorded yet';

/** A change in words: "−1.32 since v0.10.0", or why there's none: "not recorded yet" (this release's data partial),
 *  "v0.10.0 not recorded yet" (the release before's), under SMALL cards, or no earlier release. */
export function changeWords(c: Change, format: (n: number) => string): string {
  if ('none' in c) return c.none === 'first' ? 'no earlier release' : c.none === 'small' ? `under ${SMALL} cards, not compared` : c.mine ? NOT_RECORDED : `${c.against} ${NOT_RECORDED}`;
  // a change too small to show at the tile's places (the suite's 0.7 s is 0.0 min) is no change, not "−0.0"
  const shown = format(Math.abs(c.by));
  if (c.by === 0 || shown === format(0)) return `no change since ${c.against}`;
  return `${c.by > 0 ? '+' : '−'}${shown} since ${c.against}`;
}

/* ---------------- the replay test (T461) ---------------- */

const signed = (by: number, f: (n: number) => string) => (f(Math.abs(by)) === f(0) ? '±0' : `${by > 0 ? '+' : '−'}${f(Math.abs(by))}`);
const usd = (n: number) => '$' + n.toFixed(2);
const one = (n: number) => trim(n, 1);

/**
 * The replay test's line: the newest eval's passes, $, PM turns and minutes (over the cards both evals ran), each with
 * its change against the baseline: "Replay test v0.35.0 against the baseline v0.34.0: 4/5 pass (+1), $12.40 (−$1.10),
 * 96 PM turns (−8), 70 min (+4)". The baseline alone: "Replay test v0.34.0 (the baseline): 4/5 pass, …". A sum either
 * eval lacks reads "<its label> not recorded" ("$ not recorded") with no change. Null with no eval.
 */
export function replayLine(evals: { latest: EvalSum; baseline: EvalSum } | null | undefined): string | null {
  if (!evals) return null;
  const { latest: a, baseline: b } = evals, alone = a.version === b.version;
  // a sum not recorded keeps its label: "$ not recorded", "PM turns not recorded"
  const part = (x: number | null, y: number | null, f: (n: number) => string, unit: string, label = unit.trim()) =>
    x === null ? `${label} not recorded` : `${f(x)}${unit}${alone || y === null ? '' : ` (${signed(Number((x - y).toFixed(4)), f)})`}`;
  const parts = [
    `${a.passed}/${a.cards.length} pass${alone ? '' : ` (${signed(a.passed - b.passed, String)})`}`,
    part(a.usd, b.usd, usd, '', '$'),
    part(a.pmTurns, b.pmTurns, one, ' PM turns'),
    part(a.minutes, b.minutes, one, ' min'),
  ];
  return `Replay test ${a.version}${alone ? ' (the baseline)' : ` against the baseline ${b.version}`}: ${parts.join(', ')}`;
}

/* ---------------- the sparkline's geometry ---------------- */

export type Segment = { x1: number; y1: number; x2: number; y2: number; dashed: boolean };
export type Dot = { x: number; y: number; hollow: boolean; version: string; value: number };

/**
 * The sparkline in a `w` x `h` box (`pad` inside each edge), a release per x step: a dot per known value, a solid
 * segment between two neighbouring known values, and every partial (null) release drawn dashed: across the releases
 * between two known values, a dashed segment from one to the other; before the first known value or after the last,
 * a dashed level line from the edge to it; with no known value at all, one dashed line across the middle. A flat
 * series sits in the middle.
 */
export function sparkline(points: Point[], w: number, h: number, pad = 3): { dots: Dot[]; segments: Segment[] } {
  if (!points.length) return { dots: [], segments: [] };
  const x = (i: number) => (points.length === 1 ? w / 2 : pad + (i * (w - 2 * pad)) / (points.length - 1));
  const known = points.map((p, i) => ({ ...p, i })).filter((p): p is Point & { i: number; value: number } => p.value !== null);
  if (!known.length) return { dots: [], segments: points.length > 1 ? [{ x1: x(0), y1: h / 2, x2: x(points.length - 1), y2: h / 2, dashed: true }] : [] };
  const lo = Math.min(...known.map(p => p.value)), hi = Math.max(...known.map(p => p.value));
  const y = (v: number) => (hi === lo ? h / 2 : h - pad - ((v - lo) * (h - 2 * pad)) / (hi - lo));
  const dots = known.map(p => ({ x: x(p.i), y: y(p.value), hollow: p.hollow, version: p.version, value: p.value }));
  const between = known.slice(1).map((p, k) => {
    const q = known[k]!;
    return { x1: x(q.i), y1: y(q.value), x2: x(p.i), y2: y(p.value), dashed: p.i - q.i > 1 };
  });
  const first = known[0]!, last = known.at(-1)!;
  const lead = first.i > 0 ? [{ x1: x(0), y1: y(first.value), x2: x(first.i), y2: y(first.value), dashed: true }] : [];
  const tail = last.i < points.length - 1 ? [{ x1: x(last.i), y1: y(last.value), x2: x(points.length - 1), y2: y(last.value), dashed: true }] : [];
  return { dots, segments: [...lead, ...between, ...tail] };
}

/* ---------------- breakages and the ledger ---------------- */

export type Breakage = { text: string; code: string | null };
export type Area = { area: string; repairs: number | null; incidents: number | null; items: Breakage[] };

/** A breakage line's card: its first code ("T162 fixes LY1" → T162, "HF3" → HF3), or null. */
export const codeOf = (text: string): string | null => text.match(/^\s*([A-Z]{1,3}\d+[a-z]?)\b/)?.[1] ?? null;

/** The latest release's breakages, by area (harness first, then board, then the project's own code, then any other, by
 *  name), each item with its card. The project's line (T652) shows only when it has a repair, an incident or an item. */
export function areasOf(s: MetricsSnapshot | undefined): Area[] {
  if (!s) return [];
  const rank = (a: string) => (a === 'harness' ? 0 : a === 'board' ? 1 : a === 'project' ? 2 : 3);
  return Object.entries(s.breakages ?? {})
    .filter(([area, b]) => area !== 'project' || !!(b.repairs || b.incidents || b.items?.length))
    .sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b))
    .map(([area, b]) => ({ area, repairs: b.repairs, incidents: b.incidents, items: (b.items ?? []).map(text => ({ text, code: codeOf(text) })) }));
}

export type LedgerBar = { label: string; split: LedgerSplit | null; total: number };
/** The latest release's ledger: merges and choices, each with / against / own (null when the snapshot left it partial). */
export function ledgerOf(s: MetricsSnapshot | undefined): LedgerBar[] {
  const bar = (label: string, split: LedgerSplit | null | undefined): LedgerBar => ({ label, split: split ?? null, total: split ? split.with + split.against + split.own : 0 });
  return [bar('Merges', s?.ledger.merge), bar('Choices', s?.ledger.choice)];
}

const NB = '\u00a0';
/** A median wait in words (T605): whole minutes (hours past one, as done to main), "<1 min" under a minute. */
const waitWords = (m: number | null | undefined) => (typeof m !== 'number' || !Number.isFinite(m) ? NOT_RECORDED : `${m < 1 ? `<1${NB}min` : minutes(m)} (median)`);
/** The release's two waits on you (T605), one line: your answer time (asked to your answer on the board) and from your
 *  go to main (your answer to its landing), each a median, "not recorded yet" when the snapshot has none. */
export const waitsLine = (s: MetricsSnapshot | undefined) =>
  `Your answer time: ${waitWords(s?.you?.answerMedianMin)} · from your go to main: ${waitWords(s?.you?.approvalToMainMin)}`;

const partWords = (m: number | null) => (typeof m !== 'number' || !Number.isFinite(m) ? '–' : m < 1 ? `<1${NB}min` : minutes(m));
/** Ask to main in words (T607), one line: the median from queued to main, then its three parts, each its own median
 *  (so they needn't add up); time waiting on your answer or a release is left out of each, said once. "not recorded
 *  yet" when the snapshot has none (before it was recorded, or a card missing a step). The last part is "done to
 *  merged", not "done to main": that's the tile's name for another figure (T605). */
export function askLine(s: MetricsSnapshot | undefined): string {
  const a = s?.askToMain;
  if (!a || a.medianMin === null) return `From ask to main: ${NOT_RECORDED}`;
  return `From ask to main: ${partWords(a.medianMin)} (median) · waiting in the queue ${partWords(a.queueMin)}, building ${partWords(a.buildingMin)}, done to merged ${partWords(a.landingMin)}, each part its own median; time waiting on you or a release left out`;
}
/** The follow-up share in words (T607): how many of the release's cards came from reviewing another card. */
export function followUpLine(s: MetricsSnapshot | undefined): string {
  const f = s?.followUps;
  if (!f || f.share === null) return `Cards from reviews: ${NOT_RECORDED}`;
  return `Cards from reviews: ${f.count} of ${f.of} (${Math.round(f.share * 100)}%), queued as a follow-up to another card`;
}

