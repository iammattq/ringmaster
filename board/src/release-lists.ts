// The release dialog's reading of the plan (T87): a version's lines as two short lists (features, fixes; breaking
// first when there are any), each line in plain words with its task codes kept quietly at the end; its kind (D278) from
// its number against the release before it. Pure, so the lists are tested without a browser (test/board-release.test.ts).
import type { ReleaseKind, Releases } from '../../core/types';
import { releaseLine as coreReleaseLine } from '../../core/release-notes.mjs';

/** One done line, said for the release dialog: its words, and the task codes it names (quiet, at the end). */
export type ReleaseLine = { text: string; codes: string[]; id?: string; plannedFor?: string | null };

/** A done line in plain words, its task codes kept for the end of the line: written once, in core (T536), where a
 *  release's notes file says it the same way. */
export const releaseLine: (raw: string) => Omit<ReleaseLine, 'id'> = coreReleaseLine;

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
  /** Planned groups first, then any other work in the tag, each by kind. */
  groups: { kind: ReleaseKind; label: string; lines: ReleaseLine[] }[];
  /** Planned work not landed, moving on to `to` when this is cut. */
  moved: string[];
  to: string | null;
  command: string;
  /** Its Mac run (T511 r2): Releasing says it waits on it, or that it failed. */
  mac?: Cut['mac'];
  /** The eval offer when one is due (T183; the Cut item's words until T636). */
  eval?: string;
};

const LABEL: Record<ReleaseKind, string> = { breaking: 'Breaking', feature: 'Features', fix: 'Fixes' };

/** The dialog's view of the cut (the plan's next version, cut at what has landed), or null when there's none. */
export function releaseView(r: Releases | undefined): ReleaseView | null {
  const c: Cut | null | undefined = r?.cut;
  if (!r || !c) return null;
  // the plan lists a version's lines newest first; a release reads oldest first
  const lines = [...c.lines].reverse();
  const groups = [true, false].flatMap(planned => {
    const section = lines.filter(l => (l.version === c.version) === planned);
    return (['breaking', 'feature', 'fix'] as const).map(kind => ({
      kind, label: planned ? LABEL[kind] : `Additional ${LABEL[kind].toLowerCase()}`,
      lines: section.filter(l => l.kind === kind).map(l => ({
        ...releaseLine(l.text), ...(l.id ? { id: l.id } : {}),
        ...(!planned ? { plannedFor: l.version } : {}),
      })),
    })).filter(g => g.lines.length);
  });
  return { version: c.version, planned: c.planned, raw: c.lines.map(l => l.text), since: r.latest, kind: kindOf(c.version, r.latest), count: c.lines.length, groups, moved: c.moved, to: c.to, command: c.command, ...(c.mac ? { mac: c.mac } : {}), ...(c.eval ? { eval: c.eval } : {}) };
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
 * Whether a release named by its version has the release dialog to open (T825): only the cut on offer, by its planned
 * number (Release… on Done and on the Flow map) or its cut one, "v0.37.0" and "0.37.0" being one. Not `releases.next`:
 * that is the number every unreleased line together would make, past a ready version once work lands after it.
 */
export const isCutVersion = (version: string, cut: Pick<ReleaseView, 'planned' | 'version'> | null): boolean =>
  !!cut && [cut.planned, cut.version].some(v => v.replace(/^v/, '') === version.replace(/^v/, ''));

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
