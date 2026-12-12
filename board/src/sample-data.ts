// The preview sample's Metrics and Ideas (T576, the T541 review's minors).
// - Metrics: the release snapshots (e2e/fixture/metrics.json) and done to main (landed-t525.json) are ringmaster's own
//   v0.1.0–v0.11.0, while the sample project's tags (state.json completed.releases) end at v0.3.1, so Shipping and Latest
//   release named two different latest releases. The sample keeps the newest snapshots, one per sample tag, renamed to
//   those tags and dated by them: one latest release on the whole Metrics screen.
// - Ideas: the sample built none, so the Ideas pane was empty in every picture of it. These are the ideas fixture's shapes
//   (e2e/fixture/ideas.mjs: two Active Brainstorms with their chats and tracks, one Parked, one shipped, one dropped) in
//   the sample project's own words (settings, search, billing), on its own cards. An Active one carries the stage word
//   the server would give it (core/board/ideas.mjs badgeOf: a Build row reads Building); with none its row shows a lone
//   spinner. Times are the recording's
//   (state.json recordedAt, 2026-01-15T15:00Z): sampleState moves them to now with everything else.
import type { BoardQuestion, Idea, LandedReply, MetricsSnapshot, Release } from '../../core/types';

/** The sample's tags, newest first, a group's older tags after it ("v0.2.0 and earlier" holds v0.1.0). */
export const sampleTags = (releases: Pick<Release, 'tag' | 'date' | 'includes'>[]) =>
  releases.flatMap(r => [{ tag: r.tag, date: r.date }, ...(r.includes ?? []).map(tag => ({ tag, date: null as string | null }))]);

/** Each kept snapshot's version → the sample tag it becomes: the newest snapshot is the newest tag, and so on back. */
export function sampleVersions(snaps: Pick<MetricsSnapshot, 'version'>[], releases: Pick<Release, 'tag' | 'date' | 'includes'>[]): Map<string, string> {
  const tags = sampleTags(releases), newest = snaps.slice(-tags.length).reverse();
  return new Map(newest.map((s, i) => [s.version, tags[i]!.tag]));
}

/** The snapshots as the sample's releases: one per tag, oldest first, each named and dated by its tag (a tag with no
 *  date of its own, one a group holds, keeps its distance from the next newer snapshot). */
export function sampleMetrics(snaps: MetricsSnapshot[], releases: Pick<Release, 'tag' | 'date' | 'includes'>[]): MetricsSnapshot[] {
  const map = sampleVersions(snaps, releases), tags = sampleTags(releases);
  const kept = snaps.filter(s => map.has(s.version));
  const to: string[] = [];
  for (let i = kept.length - 1; i >= 0; i--) {
    const s = kept[i]!, date = tags.find(t => t.tag === map.get(s.version))?.date, newer = kept[i + 1];
    to[i] = date ? date + 'T12:00:00.000Z' : newer ? new Date(Date.parse(to[i + 1]!) - (Date.parse(newer.to) - Date.parse(s.to))).toISOString() : s.to;
  }
  return kept.map((s, i) => ({ ...s, version: map.get(s.version)!, to: to[i]!, ...(s.from ? { from: to[i - 1] ?? null } : {}) }));
}

/** Done to main's releases as the sample's: the kept snapshots' versions, renamed the same way, the rest left out. */
export const sampleLanded = (r: LandedReply, map: Map<string, string>): LandedReply =>
  ({ ...r, releases: r.releases.filter(x => map.has(x.version)).map(x => ({ ...x, version: map.get(x.version)! })) });

const at = (hhmm: string, day = '2026-01-15') => `${day}T${hhmm}:00.000Z`;

/** The sample's ideas, their Brainstorms (the chats), and which idea each card and item belongs to. */
export function sampleIdeas(): { ideas: Idea[]; questions: BoardQuestion[]; cardIdea: Record<string, string> } {
  const questions = [
    { id: 'Q20', at: at('09:10'), brainstorm: true, tasks: ['B3', 'B4'], text: 'People can’t find a setting once there are more than a dozen of them.',
      answer: { at: at('09:11'), text: 'Group the page by how often each section is used, and let a search box find a setting by any word in its label.' },
      thread: [{ id: 'Q21', at: at('09:20'), text: 'Should the groups remember whether they were open?', answer: { at: at('09:21'), text: 'Yes, per person: a section you closed stays closed next time.' } }] },
    { id: 'Q22', at: at('11:30'), brainstorm: true, tasks: ['B5'], text: 'Search feels slow on the big accounts.',
      answer: { at: at('11:31'), text: 'The index is rebuilt on every query for large accounts. Keep it warm and cap the first page at 100 ms.' } },
    { id: 'Q23', at: at('16:00', '2026-01-10'), brainstorm: true, text: 'A dark theme for the dashboard',
      answer: { at: at('16:01', '2026-01-10'), text: 'Two options, and the trade between them.' } },
    { id: 'Q24', at: at('10:00', '2026-01-09'), brainstorm: true, tasks: ['HF3'], text: 'Search drops a result at the end of a page',
      answer: { at: at('10:01', '2026-01-09'), text: 'An off-by-one at the page boundary: a one-line fix.' } },
    { id: 'Q25', at: at('14:00', '2026-01-06'), brainstorm: true, text: 'A weekly digest email',
      answer: { at: at('14:01', '2026-01-06'), text: 'Possible, but nothing says people would read it.' } },
  ] as BoardQuestion[];
  const ideas: Idea[] = [
    { id: 'Q20', from: 'brainstorm', state: 'active', badge: 'Building', title: 'Settings people can find', at: at('13:36'), cards: ['B3', 'B4'], messages: 4,
      track: { Talk: [{ text: 'This chat', line: '4 messages' }], Cards: [{ text: 'B3 · Settings, grouped and searchable', open: { kind: 'card', id: 'B3' } }, { text: 'B4 · Settings search', open: { kind: 'card', id: 'B4' } }], Build: [{ text: 'B3', line: 'eng1 · building', open: { kind: 'card', id: 'B3' } }, { text: 'B4', line: 'eng1 · building', open: { kind: 'card', id: 'B4' } }] },
      events: [{ at: at('13:35'), text: 'B3 started', open: { kind: 'card', id: 'B3' } }, { at: at('13:36'), text: 'B4 started', open: { kind: 'card', id: 'B4' } }] },
    { id: 'Q22', from: 'brainstorm', state: 'active', badge: 'Building', title: 'Search under 100 ms on big accounts', at: at('12:15'), cards: ['B5'], messages: 2,
      track: { Talk: [{ text: 'This chat', line: '2 messages' }], Cards: [{ text: 'B5 · Search results under 100 ms', open: { kind: 'card', id: 'B5' } }], Build: [{ text: 'B5', line: 'eng2 · building', open: { kind: 'card', id: 'B5' } }] },
      events: [{ at: at('12:15'), text: 'B5 started', open: { kind: 'card', id: 'B5' } }] },
    { id: 'Q23', from: 'brainstorm', state: 'parked', title: 'A dark theme for the dashboard', reason: 'after the settings rework', at: at('16:10', '2026-01-10'), cards: [], messages: 2, track: {}, events: [] },
    { id: 'Q24', from: 'brainstorm', state: 'done', title: 'Search keeps every result across pages', release: 'v0.3.1', at: at('10:24', '2026-01-12'), cards: ['HF3'], messages: 2, track: {}, events: [] },
    { id: 'Q25', from: 'brainstorm', state: 'done', title: 'A weekly digest email', dropped: true, reason: 'nothing says people would read it', at: at('14:10', '2026-01-06'), cards: [], messages: 2, track: {}, events: [] },
  ];
  const cardIdea = Object.fromEntries(ideas.flatMap(i => i.cards.map(c => [c, i.id])));
  return { ideas, questions, cardIdea };
}
