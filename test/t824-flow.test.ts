import { expect, it } from 'vitest';
import { stations, versionsOf } from '../board/src/flow/model';
import { chipSpots, layout, nodeWidth } from '../board/src/flow/layout';
import type { BoardState, DeployState } from '../core/types';

// T824: a version from planned to production. Ready: landed in no version, and the planned versions after the next one.
// Release: the next to cut. Deploy: tagged, not deployed. Prod: the one deployed last. A version's summary line is its
// heading, never a card (T800).
const now = Date.parse('2026-12-21T12:00:00Z');
const board = (deploys: Record<string, DeployState> | null, over: { groups?: object[]; at?: string } = {}) => ({
  next: [], progress: { stages: {}, members: {}, started: [] },
  doneGroups: over.groups ?? [
    { version: 'v4', status: 'planned', count: 1, cards: [{ id: 'T41', text: 'Next work (T41)', at: over.at }] },
    { version: 'v5', status: 'planned', count: 2, cards: [{ id: 'T51', text: 'Later work (T51)', at: '2026-12-01T00:00:00Z' }, { id: 'T52', text: 'More (T52)' }] },
    { version: 'v3', status: 'shipped', count: 3, cards: [] },
    { version: null, status: 'none', count: 3, cards: [{ id: 'T60', text: 'Landed (T60)', at: '2026-12-21T11:00:00Z' }, { text: 'Docs tidy' }, { text: 'v3 released: speed' }] },
  ],
  completed: {
    releases: [{ tag: 'v3', date: '2026-12-18', count: 3 }, { tag: 'v2', date: '2026-12-10', count: 2 }, { tag: 'v1', date: '2026-12-01', count: 2 }],
    lines: [
      { id: 'F7', text: 'v3 released: speed', release: 'v3' }, { id: 'F6', text: 'Faster (T31)', release: 'v3' }, { id: 'F5', text: 'Readme', release: 'v3' },
      { id: 'F4', text: 'v2 released: second', release: 'v2' }, { id: 'F3', text: 'Second (T21)', release: 'v2' },
      { id: 'F2', text: 'v1 released: first', release: 'v1' }, { id: 'F1', text: 'First (T11, D-T11a)', release: 'v1' },
    ],
  },
  releases: deploys ? { deploy: { next: { version: 'v3', command: 'deploy v3' }, versions: deploys } } : {},
}) as unknown as BoardState;
const deployed = (at: string): DeployState => ({ deployedAt: at });
const tags = (l: { tag: string }[]) => l.map(t => t.tag);
const ids = (state: BoardState) => stations(state, undefined, now).slice(5).map(s => s.cards.map(c => c.id));

it('follows a version from Ready to Prod: later, next, tagged, deployed', () => {
  const state = board({ v1: deployed('2026-12-02T10:00:00Z') });
  const v = versionsOf(state);
  expect([v.next?.version, v.later.map(g => g.version), tags(v.waiting), v.live?.tag, tags(v.past)]).toEqual(['v4', ['v5'], ['v3', 'v2'], 'v1', []]);
  expect(v.waiting[0]).toMatchObject({ heading: 'Speed' });
  expect(v.waiting[0].lines.map(l => l.id)).toEqual(['F6', 'F5']);
  const stops = stations(state, undefined, now);
  expect(stops.slice(5).map(s => s.name)).toEqual(['Ready', 'Release', 'Deploy', 'Prod']);
  expect(ids(state)).toEqual([['T60', 'Line 1', 'T51', 'T52'], ['T41'], ['T31', 'Line 2', 'T21'], ['T11']]);
  expect(stops.flatMap(s => s.cards).some(c => /released/.test(c.title))).toBe(false);
  // Deploy counts its versions, Prod names the one it holds
  expect(stops.slice(5).map(s => s.count)).toEqual(['4', '1', '2', 'v1']);
  expect(stops.slice(5).map(s => s.caption)).toEqual(['Landed · 1h 0m', 'v4 · next', 'v3 · to deploy', 'Deployed Dec 2']);
  // a later version's old cards wait for it: no bottleneck at Ready
  expect(stops[5].tone).toBe('good');
});

it('moves a tag to Prod once deployed, and one it was deployed over to the past versions', () => {
  const v = versionsOf(board({ v1: deployed('2026-12-02T10:00:00Z'), v3: deployed('2026-12-19T10:00:00Z') }));
  expect([v.live?.tag, tags(v.waiting), tags(v.past)]).toEqual(['v3', [], ['v2', 'v1']]); // v2 was never deployed itself
  const stops = stations(board({ v3: deployed('2026-12-19T10:00:00Z') }), undefined, now);
  expect(stops[7]).toMatchObject({ count: '0', caption: 'Idle', tone: 'idle', cards: [] });
  expect(stops[8]).toMatchObject({ count: 'v3', tone: 'good' });
  expect(stops[8].cards.map(c => c.id)).toEqual(['T31', 'Line 2']);
});

it('has in Prod the version deployed last, an older one put back too', () => {
  const v = versionsOf(board({ v2: deployed('2026-12-20T10:00:00Z'), v3: deployed('2026-12-19T10:00:00Z') }));
  expect([v.live?.tag, tags(v.waiting), tags(v.past)]).toEqual(['v2', [], ['v3', 'v1']]);
});

it('stops Deploy on a failed deploy, and keeps a deploying tag there', () => {
  const failed = stations(board({ v2: deployed('2026-12-11T10:00:00Z'), v3: { deployFailed: { at: '2026-12-19T10:00:00Z', why: 'exit 1' } } }), undefined, now)[7];
  expect(failed).toMatchObject({ count: '1', tone: 'stop', caption: 'v3 · failed' });
  // v2 failed and v3 was tagged since: v2 is the one that failed
  expect(stations(board({ v1: deployed('2026-12-02T10:00:00Z'), v2: { deployFailed: { at: '2026-12-11T10:00:00Z', why: 'exit 1' } } }), undefined, now)[7])
    .toMatchObject({ count: '2', tone: 'stop', caption: 'v2 · failed' });
  expect(tags(versionsOf(board({ v2: deployed('2026-12-11T10:00:00Z'), v3: { deploying: '2026-12-19T10:00:00Z' } })).waiting)).toEqual(['v3']);
});

it('has every tag waiting before the first deploy', () => {
  const state = board({});
  expect(tags(versionsOf(state).waiting)).toEqual(['v3', 'v2', 'v1']);
  expect(stations(state)[8]).toMatchObject({ count: '–', caption: 'Not deployed yet', tone: 'idle' });
});

it('keeps the newest tag at Deploy with no deploy command, and says Prod is not recorded', () => {
  const state = board(null), v = versionsOf(state), stops = stations(state, undefined, now);
  expect([tags(v.waiting), v.live, tags(v.past)]).toEqual([['v3'], undefined, ['v2', 'v1']]);
  expect(stops[7]).toMatchObject({ count: '1', caption: 'v3 · tagged' });
  expect(stops[8]).toMatchObject({ count: '?', caption: 'Not recorded', cards: [] });
});

it('shows a version with no cards of its own as there, and an empty Release as idle', () => {
  const empty = stations(board(null, { groups: [{ version: 'v4', status: 'planned', count: 0, cards: [] }] }));
  expect(empty[6]).toMatchObject({ caption: 'v4 · next', tone: 'good', count: '0' });
  const none = stations(board(null, { groups: [] }));
  expect(none[6]).toMatchObject({ caption: 'Idle', tone: 'idle' });
  expect(stations(board(null, { groups: [{ version: 'v4', status: 'planned', count: 0, cards: [] }, { version: 'v5', status: 'planned', count: 1, cards: [{ id: 'T51', text: 'Later (T51)' }] }] }))[5])
    .toMatchObject({ caption: 'v5 · planned', count: '1' });
});

it('lists a card in every version that names it, with one chip', () => {
  const state = board({ v1: deployed('2026-12-02T10:00:00Z') }, { groups: [{ version: 'v4', status: 'planned', count: 1, cards: [{ id: 'T31', text: 'Faster still (T31)' }] }] });
  const [, release, deploy, prod] = stations(state, undefined, now).slice(5);
  expect([release.cards.map(c => c.id), deploy.cards.map(c => c.id)]).toEqual([['T31'], ['Line 1', 'T21']]);
  expect(deploy.rows.map(c => [c.version, c.id, c.title, !!c.plain])).toEqual([['v3', 'T31', 'Faster', false], ['v3', 'Line 1', 'Readme', true], ['v2', 'T21', 'Second', false]]);
  expect(prod.rows.map(c => c.id)).toEqual(['T11']);
});

it('lists a member\'s card just merged in Ready, once, before and after its line lands', () => {
  const state = board(null), progress = { stages: { T70: { stage: 'merged', who: 'eng1' } }, members: { eng1: ['T70'] }, started: [{ id: 'T70', text: 'Fresh' }] };
  const ready = (groups: object[]) => stations({ ...state, progress, doneGroups: groups } as unknown as BoardState, undefined, now)[5].rows.map(c => c.id);
  expect(ready([])).toEqual(['T70']);
  expect(ready([{ version: null, status: 'none', count: 1, cards: [{ id: 'T70', text: 'Fresh (T70)' }] }])).toEqual(['T70']);
});

it('shows Ready holding a later version that has no cards yet', () => {
  const groups = ['v4', 'v5'].map(version => ({ version, status: 'planned', count: 0, cards: [] }));
  expect(stations(board(null, { groups }))[5]).toMatchObject({ caption: 'v5 · planned', tone: 'good', count: '0' });
});

it('fits Prod on both maps: last, its capsule clear of its label and its chips inside', () => {
  for (const phone of [false, true]) {
    const { stops, tracks, width, height } = layout(phone);
    expect([stops.length, tracks.length]).toEqual([9, 8]);
    expect(tracks[7]!.map(String)).toEqual([String(stops[7].slice(0, 2)), String(stops[8].slice(0, 2))]);
    const [x, y, lx, ly] = stops[8], half = nodeWidth(phone, 'v10.56.10') / 2;
    expect(x - half).toBeGreaterThan(0);
    if (phone) expect(lx - x - half).toBeGreaterThan(8);
    else expect(ly - y - 21).toBeGreaterThan(14);
    for (const [cx, cy] of chipSpots(phone, 8, 12)) expect(cx - 14 >= 0 && cx + 14 <= width && cy + 6 <= height).toBe(true);
    expect(nodeWidth(phone, '?')).toBe(phone ? 30 : 42); // a ring, as the others
  }
});
