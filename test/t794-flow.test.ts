import { expect, it } from 'vitest';
import { building, codeOf, stations } from '../board/src/flow/model';
import { branch, chipSpots, layout } from '../board/src/flow/layout';
import type { BoardState } from '../core/types';

it('reads a line\'s card from its final bracket, never a decision or a done line id', () => {
  expect(codeOf('First (T11, D-T11a)')).toBe('T11');
  expect(codeOf('Fix (F12)')).toBeUndefined();
  expect(codeOf('Mentions T5 (eng1)')).toBeUndefined();
});

// T802: chips never meet, at any zoom (one viewBox for every zoom), on the desktop and the phone, each station full.
it('keeps every station\'s chips apart, the most each shows', () => {
  for (const phone of [false, true]) {
    const boxes = [0, 5, 6, 7, 8].flatMap(i => chipSpots(phone, i, 12).map(([x, y]) => ({ i, x, y })));
    expect(boxes).toHaveLength(phone ? 30 : 50); // two rows of five; three on the phone. Building to Landing CI: t815-flow
    for (const [k, a] of boxes.entries()) for (const b of boxes.slice(k + 1))
      expect(Math.abs(a.x - b.x) >= 28 || Math.abs(a.y - b.y) >= 12, `${phone ? 'phone' : 'desktop'} ${a.i}@${a.x},${a.y} meets ${b.i}@${b.x},${b.y}`).toBe(true);
    const { width, height } = layout(phone);
    for (const b of boxes) expect(b.x - 14 >= 0 && b.x + 14 <= width && b.y - 6 >= 0 && b.y + 6 <= height, `${b.i} inside`).toBe(true);
  }
});

// T809: a card enters Building at the line's start and moves right with its step reports, never by its age.
it('places a building card by its steps: the start before any, short of the end until done', () => {
  expect([building(), building(undefined, 4), building(1, 4), building(2, 4), building(4, 4)]).toEqual([0, 0, .25, .5, .9]);
  expect([building(1), building(3)]).toEqual([.5, .75]); // no `## Steps` list in the brief: each report a step right
  const state = { next: [], doneGroups: [], completed: { releases: [], lines: [] }, releases: {},
    progress: { members: { eng1: ['T50'] }, started: [{ id: 'T50', text: 'Old card', at: '2026-12-20T00:00:00Z' }],
      stages: { T50: { stage: 'building', who: 'eng1' } } } } as unknown as BoardState;
  expect(stations(state, undefined, Date.parse('2026-12-21T12:00:00Z'))[1].cards[0]).toMatchObject({ id: 'T50', ride: { step: 0 } });
});

it('starts each building train on its own line, its ticket clear of the rail that forks away beside it', () => {
  for (const phone of [false, true]) for (const n of [2, 3, 4, 5]) for (let i = 0; i < n; i++) {
    const { offset, span } = branch(phone, i, n), d = Math.abs(offset);
    const fork = (phone ? 216 : 376) + d, start = (phone ? 319 : 504) - span - 15; // the 30-unit ticket's near end
    expect(start, `${phone ? 'phone' : 'desktop'} ${i} of ${n} on its straight run`).toBeGreaterThanOrEqual(fork + (phone ? 6 : 9));
    // the next line out leaves at 45°: half a ticket and half a rail, seen across
    if (i > 0 && i < n - 1) expect(start - fork, `${i} of ${n} clear of its neighbour`).toBeGreaterThanOrEqual(5.5 + (phone ? 3 : 4) * Math.SQRT2);
  }
});
