// The release dialog's reading of the plan (T87): a version's lines as two short lists (features, fixes; breaking
// first when there are any), each line in plain words with its task codes kept quietly at the end; its kind (D278) from
// its number against the release before it. Pure, so the lists are tested without a browser (test/board-release.test.ts).
import type { ReleaseKind, Releases } from '../../core/types';

/** A task code ("T7", "HF2", "CO1a"); F…, D… and Q… are card numbers and decisions, not tasks (core/stats.mjs). */
const CODE = /\b([A-Z]{1,4}\d+[a-z]?)\b/g;
const notTask = (id: string) => /^(D|F|Q)\d+$/.test(id);

/** One done line, said for the release dialog: its words, and the task codes it names (quiet, at the end). */
export type ReleaseLine = { text: string; codes: string[]; id?: string };

/**
 * A done line in plain words. The kind prefix ("Fix:", "Breaking:"), a leading task code ("T7: …"), a merge note
 * ("PR #27 merged:", "PR #21 merged (T20):") and the pull-request and task references in brackets go; the task codes
 * are kept, in order, for the end of the line. What's left starts with a capital.
 */
export function releaseLine(raw: string): Omit<ReleaseLine, 'id'> {
  let t = raw.trim().replace(/^(Fix|Breaking):\s*/i, '');
  const tasks = [...new Set([...t.matchAll(CODE)].map(m => m[1]!).filter(c => !notTask(c)))];
  // no task code: the pull request's number keeps the line's reference ("PR #46")
  const pr = /\bPR\s*#(\d+)/i.exec(t);
  const codes = tasks.length ? tasks : pr ? [`PR #${pr[1]}`] : [];
  // "PR #27 merged:", "PR #21 merged (T20):", "T7:" at the start
  t = t.replace(/^PR\s*#\d+\s+merged\b\s*(\([^)]*\))?\s*:?\s*/i, '').replace(/^[A-Z]{1,4}\d+[a-z]?\s*:\s*/, '');
  // a trailing bracket of references only: "(PR #29)", "(T6)", "(PR #28, T22+T23)", "(B7)"
  t = t.replace(/\s*\(((PR\s*#\d+|[A-Z]{1,4}\d+[a-z]?|[0-9a-f]{7,40})[\s,+&]*(and\s+)?)+\)\s*$/i, '');
  t = t.trim().replace(/[;,.]\s*$/, '');
  return { text: t ? t[0]!.toUpperCase() + t.slice(1) : raw.trim(), codes };
}

type Cut = NonNullable<Releases['cut']>;
const parse = (v: string | null | undefined) => { const m = /^v?(\d+)\.(\d+)\.(\d+)/.exec(v ?? ''); return m ? [+m[1]!, +m[2]!, +m[3]!] : null; };

/** The kind of release `version` is after `base` (null: none yet, 0.0.0): from the numbers, as D278 made them. */
export function kindOf(version: string, base: string | null): 'major' | 'minor' | 'patch' {
  const v = parse(version) ?? [0, 0, 0], b = parse(base) ?? [0, 0, 0];
  return v[0] !== b[0] ? 'major' : v[1] !== b[1] ? 'minor' : 'patch';
}

/** What the release dialog shows: the next version as it would be cut now (core/release.mjs cutOf). */
export type ReleaseView = {
  version: string;
  /** Its number in the plan (the Cut item is named by it); the cut can renumber it. */
  planned: string;
  /** The done lines as the plan has them, the ones the dialog shows: Release sends them, and the server refuses the go
   *  if the cut has changed since (a merge landing in between). */
  raw: string[];
  /** The release before it: the newest tag (null before the first). */
  since: string | null;
  kind: 'major' | 'minor' | 'patch';
  count: number;
  /** In reading order: breaking (rare), features, fixes; a group with no lines is left out. */
  groups: { kind: ReleaseKind; label: string; lines: ReleaseLine[] }[];
  /** Planned work not landed, moving on to `to` when this is cut. */
  moved: string[];
  to: string | null;
  command: string;
  /** Its Mac run (T511 r2): Releasing says it waits on it, or that it failed. */
  mac?: Cut['mac'];
};

const LABEL: Record<ReleaseKind, string> = { breaking: 'Breaking', feature: 'Features', fix: 'Fixes' };

/** The dialog's view of the cut (the plan's next version, cut at what has landed), or null when there's none. */
export function releaseView(r: Releases | undefined): ReleaseView | null {
  const c: Cut | null | undefined = r?.cut;
  if (!r || !c) return null;
  // the plan lists a version's lines newest first; a release reads oldest first
  const lines = [...c.lines].reverse();
  const groups = (['breaking', 'feature', 'fix'] as const)
    .map(kind => ({ kind, label: LABEL[kind], lines: lines.filter(l => l.kind === kind).map(l => ({ ...releaseLine(l.text), ...(l.id ? { id: l.id } : {}) })) }))
    .filter(g => g.lines.length);
  return { version: c.version, planned: c.planned, raw: c.lines.map(l => l.text), since: r.latest, kind: kindOf(c.version, r.latest), count: c.lines.length, groups, moved: c.moved, to: c.to, command: c.command, ...(c.mac ? { mac: c.mac } : {}) };
}

/** Two cuts' lines are the same, in any order. */
export const sameLines = (a: string[], b: string[]) => a.length === b.length && [...a].sort().join('\n') === [...b].sort().join('\n');

/**
 * Whether opening item `id` opens the release dialog (T87): only the Cut item of the cut being offered, by its planned
 * number or its cut one. Any other "R-cut-…" (a stale item, an older version's) opens as the plain run it is.
 */
export const opensRelease = (id: string | null, cut: Pick<ReleaseView, 'planned' | 'version'> | null): boolean =>
  !!id && !!cut && (id === 'R-cut-' + cut.planned || id === 'R-cut-' + cut.version);

/**
 * The cut the release dialog shows (T87), given the one it shows now (`shown`), the live one (`live`) and whether it's
 * open. Closed, it follows the live cut. Open, it is frozen: what the designer reads is what Release sends, so a merge
 * landing meanwhile never slips a line into a release they didn't see; `newer` says the live cut has moved on (the
 * dialog offers to show it, which drops any confirm in progress).
 */
export function shownCut(shown: ReleaseView | null, live: ReleaseView | null, open: boolean): { view: ReleaseView | null; newer: boolean } {
  if (!open || !shown) return { view: live ?? shown, newer: false };
  // the same cut is the same planned version: a feature landing on a fixes-only cut renumbers it (v0.3.2 to v0.4.0), and
  // that is newer too; a tag (the next version on offer) has another planned number
  return { view: shown, newer: !!live && live.planned === shown.planned && (live.version !== shown.version || !sameLines(live.raw, shown.raw)) };
}
