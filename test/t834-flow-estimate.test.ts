// @vitest-environment jsdom
// T834: cards move along their lanes on the Flow map by how long each stage usually takes. In a browser:
// board/e2e/t834.mjs, on the PC.
import fs from 'node:fs';
import os from 'node:os';
import { act, createElement } from '../board/node_modules/react';
import { createRoot, type Root } from '../board/node_modules/react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { estimatesFor, estimatesOf, staysOf } from '../core/board/estimate.mjs';
import { USUAL } from '../core/board/usual.mjs';
import { progression } from '../core/board/progress.mjs';
import { carry, landingCaption, overdue, placeAt, stations } from '../board/src/flow/model';
import { ShapeContext } from '../board/src/ly1/shape/context';
import { LaneChip, places } from '../board/src/flow/Trains';
import type { BoardState } from '../core/types';

const start = Date.parse('2026-12-22T12:00:00Z');
const iso = (minutes: number) => new Date(start + minutes * 60000).toISOString();

describe('the estimate', () => {
  const stay = (stage: string, mins: number, end: number, tier?: string) => ({ code: 'T' + end, stage, mins, end, ...(tier ? { tier } : {}) });

  it('is the median of a stage\'s last 30 stays, and Building\'s by tier', () => {
    const old = Array.from({ length: 20 }, (_, i) => stay('building', 500, i, 'V'));
    const late = Array.from({ length: 30 }, (_, i) => stay('building', i < 15 ? 10 : 20, 100 + i, i < 15 ? 'H' : 'V'));
    const e = estimatesOf([...old, ...late]);
    expect(e.building).toBe(15);
    expect(e.tiers).toEqual({ V: 260, H: 10 }); // V's own last 30 are 15 of 500 and 15 of 20: the middle two's mean
  });

  it('is the fixed default with under five stays, and a tier with under five has none of its own', () => {
    expect(estimatesOf([])).toEqual({ ...USUAL, tiers: {} });
    const four = Array.from({ length: 4 }, (_, i) => stay('checks', 90, i));
    expect(estimatesOf(four).checks).toBe(USUAL.checks);
    expect(estimatesOf([...four, stay('checks', 90, 5)]).checks).toBe(90);
    const e = estimatesOf([...Array.from({ length: 5 }, (_, i) => stay('building', 8, i, 'S')), stay('building', 8, 9, 'L')]);
    expect(e).toMatchObject({ building: 8, tiers: { S: 8 } });
  });

  it('reads each stay from the records: taken to done, done to its pull request, asked to answered, approved to its round\'s end', () => {
    const stays = staysOf({
      taken: [{ id: 'T1', at: iso(0), tier: 'V' }],
      done: [{ text: 'T1: built', at: iso(12) }, { text: 'T1 round 2: fixed', at: iso(40) }, { text: 'T1: again', at: iso(41) }],
      events: [
        { kind: 'pr', action: 'opened', codes: ['T1'], at: iso(14) },
        { kind: 'answered', code: 'T1', asked: iso(20), answered: iso(25) },
        { kind: 'back', code: 'T1', at: iso(30) },
        { kind: 'back', code: 'T1', at: iso(31), notice: 'rebase' },
        { kind: 'answered', code: 'T1', asked: iso(50), answered: iso(50.5) },
      ],
      rounds: [
        { kind: 'round', at: iso(56), cards: [{ code: 'T1, T2', queuedAt: iso(51) }] },
        { kind: 'round', at: iso(60), cards: [{ code: 'T1', queuedAt: iso(51) }] }, // the one that landed it
        { kind: 'unrun', at: iso(61), cards: [{ code: 'T1', queuedAt: iso(51) }] },
      ],
    });
    // the second done, its pull request open, is no Review stay; the answer within a minute is none
    expect(stays.filter((s: { code: string }) => s.code === 'T1').map((s: { stage: string; mins: number; tier?: string }) => [s.stage, s.mins, s.tier])).toEqual([
      ['building', 12, 'V'], ['review', 2, undefined], ['checks', 6, undefined], ['review', 5, undefined], ['building', 10, 'V'], ['landing', 9, undefined],
    ]);
    expect(stays.filter((s: { code: string }) => s.code === 'T2')).toMatchObject([{ stage: 'landing', mins: 5 }]);
  });

  it('goes on through a question: asked while it\'s built it is still being built, and a look after its done is the same Review', () => {
    const stays = staysOf({
      taken: [{ id: 'T1', at: iso(0) }], done: [{ text: 'T1: built', at: iso(60) }],
      events: [{ kind: 'answered', code: 'T1', asked: iso(2), answered: iso(40) }, { kind: 'answered', code: 'T1', asked: iso(70), answered: iso(90) }, { kind: 'pr', action: 'opened', codes: ['T1'], at: iso(95) }],
    });
    expect(stays.map((s: { stage: string; mins: number }) => [s.stage, s.mins])).toEqual([['review', 38], ['building', 60], ['review', 35]]);
  });

  it('reads a project\'s own files, and a project with none gets the defaults', () => {
    const dir = fs.mkdtempSync(os.tmpdir() + '/t834-');
    try {
      const p = { data: dir + '/data', inbox: dir + '/data/inbox' };
      expect(estimatesFor(p, dir + '/state', [])).toEqual({ ...USUAL, tiers: {} });
      fs.mkdirSync(p.inbox, { recursive: true });
      const taken = Array.from({ length: 5 }, (_, i) => ({ id: 'T' + (i + 1), at: iso(i), tier: 'L' }));
      fs.writeFileSync(p.inbox + '/eng1.jsonl', taken.map((t, i) => JSON.stringify({ kind: 'done', text: t.id + ': built', at: iso(i + 7) })).join('\n') + '\n{');
      expect(estimatesFor(p, dir + '/state', taken)).toEqual({ ...USUAL, building: 7, tiers: { L: 7 } });
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
});

describe('the place on the lane', () => {
  const ride = { since: start, usual: 10 }, at = (minutes: number, more = {}) => placeAt({ ...ride, ...more }, start + minutes * 60000);

  it('starts at 0, is 85% at the usual time, slower on the way there, and never past 95% on time alone', () => {
    expect(at(0)).toBe(0);
    expect(at(-3)).toBe(0); // a phone's clock behind the server's
    expect(at(10)).toBeCloseTo(.85, 6);
    expect(at(5)).toBeGreaterThan(.85 / 2);
    let before = 0, step = 1;
    for (let m = 1; m <= 60; m++) {
      const now = at(m);
      expect(now).toBeGreaterThan(before);
      expect(now - before).toBeLessThanOrEqual(step + 1e-9);
      step = now - before; before = now;
    }
    expect(at(9360)).toBeCloseTo(.95, 6);
    expect(at(9360)).toBeLessThanOrEqual(.95);
    expect(at(10.01) - at(10)).toBeLessThan(.001); // the two parts meet
    expect(placeAt({ since: NaN, usual: 10 }, start)).toBe(0);
  });

  it('a reported step moves it on, never back', () => {
    expect(at(1, { step: .5 })).toBe(.5);
    expect(at(9, { step: .25 })).toBe(at(9));
    expect(at(1, { step: .5, floor: .6 })).toBe(.6);
  });

  it('is overdue past one and a half times the usual', () => {
    expect(overdue(ride, start + 15 * 60000)).toBe(false);
    expect(overdue(ride, start + 15.1 * 60000)).toBe(true);
  });
});

const board = (stages: Record<string, object>, more: object = {}) => ({
  next: [], estimates: { building: 20, review: 10, checks: 5, landing: 4, tiers: { S: 2 } },
  progress: { members: {}, facts: {}, stages, started: Object.keys(stages).map(id => ({ id, text: id + ' title', at: iso(0), ...(id === 'T5' && { tier: 'S' }) })) }, ...more,
}) as unknown as BoardState;
const facts = (state: BoardState, f: object) => ({ ...state, progress: { ...state.progress, facts: f } }) as BoardState;

describe('a card\'s clock', () => {
  it('is its stage\'s: taken, done, its checks\' start, and Building\'s estimate its tier\'s', () => {
    const state = facts(board({ T1: { stage: 'building', step: 1, steps: 4 }, T5: { stage: 'building' }, T2: { stage: 'review' }, T3: { stage: 'you' }, T4: { stage: 'checks' } }, {
      holders: { T2: { kind: 'pm', at: iso(9) }, T4: { kind: 'pm', at: iso(8) } },
    }), { T2: { doneAt: iso(3) }, T3: { item: { kind: 'look', at: iso(4) } }, T4: { at: iso(8), since: iso(5) } });
    const rides = Object.fromEntries(stations(state, undefined, start).flatMap(s => s.cards.map(c => [c.id, c.ride])));
    expect(rides).toEqual({
      T1: { since: start, usual: 20, step: .25 }, T5: { since: start, usual: 2, step: 0 },
      T2: { since: start + 180000, usual: 10 }, T3: { since: start + 240000, usual: 10 }, T4: { since: start + 300000, usual: 5 },
    });
  });

  it('with no time on record for Review (a card handed on) waits at the lane\'s start, not overdue since the day it was taken', () => {
    const [{ ride }] = stations(board({ T1: { stage: 'review' } }, { holders: { T1: { kind: 'pm', at: iso(0) } } }), undefined, start + 90 * 60000)[2].cards;
    expect(placeAt(ride!, start + 90 * 60000)).toBe(0);
    expect(overdue(ride!, start + 90 * 60000)).toBe(false);
  });

  it('in Landing CI is its round\'s, against the round\'s usual; one still queued waits at the start', () => {
    const round = { cards: ['T1'], at: iso(1), about: 300, step: 'whole suite', stepAt: iso(1), stepAbout: 300 };
    const [one, two] = stations(board({ T1: { stage: 'landing' }, T2: { stage: 'landing' } }, { landingProgress: round }), undefined, start + 3 * 60000)[4].cards;
    expect(one.ride).toEqual({ since: start + 60000, usual: 5 });
    expect(two.ride).toBeUndefined();
  });

  it('keeps the checks\' start once they ended (progress.mjs)', () => {
    const suite = { state: 'green', head: 'abc', at: iso(1), ended: iso(4) };
    const f = (checks: object) => progression({ next: [], taken: [{ id: 'T1', text: 'x', at: iso(0) }], people: [], registry: [], queue: {}, briefs: {}, merges: [], heads: () => 'abc',
      inbox: { eng1: [{ kind: 'done', text: 'T1: x', at: iso(1) }] }, prs: { t1: { state: 'open', head: 'abc', codes: ['T1'], opened: iso(1), suite, checks: { head: 'abc', ...checks } } } } as never).facts.T1;
    expect(f({ state: 'pass', passedAt: iso(6) })).toEqual({ suite: 'green', at: iso(6), since: iso(1) });
    expect(f({ state: 'pending' })).toEqual({ suite: 'green', at: iso(4), since: iso(1) }); // the PC's suite done, GitHub's to come
  });

  it('is its done for a card handed on, and through a look asked since; its asking once its pull request was open (progress.mjs)', () => {
    const f = (more: object) => progression({ next: [], taken: [{ id: 'T1', text: 'x', at: iso(0) }], people: [], registry: [], queue: {}, briefs: {}, merges: [], heads: () => 'abc',
      inbox: { eng1: [{ kind: 'done', text: 'T1: x', at: iso(1) }] }, ...more } as never).facts.T1;
    const look = { queue: { look: [{ id: 'L-T1', text: 'T1: look', asked: iso(5) }] } };
    const handed = f({ people: [{ name: 'eng2', now: 'T1: more' }] });
    expect(Date.parse(handed.since ?? handed.doneAt)).toBe(Date.parse(iso(1)));
    expect(f(look)).toEqual({ item: { kind: 'look', at: iso(5) }, since: iso(1) });
    expect(f({ ...look, prs: { t1: { state: 'open', head: 'abc', codes: ['T1'], opened: iso(2) } } })).toEqual({ item: { kind: 'look', at: iso(5) } });
  });
});

describe('a push', () => {
  const at = (state: BoardState, minutes: number) => stations(state, undefined, start + minutes * 60000);
  const place = (stops: ReturnType<typeof stations>, id: string, minutes: number) => placeAt(stops.flatMap(s => s.cards).find(c => c.id === id)!.ride!, start + minutes * 60000);

  it('never moves a card back on its lane, whatever it changed', () => {
    const done = facts(board({ T1: { stage: 'review' } }), { T1: { doneAt: iso(0) } });
    const asked = facts(board({ T1: { stage: 'you' } }), { T1: { item: { kind: 'look', at: iso(8) } } }); // its clock restarts
    const first = at(done, 8), then = carry(first, at(asked, 8), start + 8 * 60000);
    expect(place(at(asked, 8), 'T1', 8)).toBe(0);
    expect(place(then, 'T1', 8)).toBe(place(first, 'T1', 8));
    const slower = { ...done, estimates: { ...done.estimates!, review: 100 } };
    expect(place(carry(first, at(slower, 9), start + 9 * 60000), 'T1', 9)).toBe(place(first, 'T1', 9));
  });

  it('a send-back starts its lane over, and so does the next station', () => {
    const first = at(board({ T1: { stage: 'building' } }), 15);
    const back = board({ T1: { stage: 'building', since: iso(15) } });
    expect(place(carry(first, at(back, 15), start + 15 * 60000), 'T1', 15)).toBe(0);
    const review = facts(board({ T1: { stage: 'review' } }), { T1: { doneAt: iso(15) } });
    expect(place(carry(first, at(review, 15), start + 15 * 60000), 'T1', 15)).toBe(0);
  });
});

describe('Landing CI\'s line', () => {
  const round = (step: object) => ({ cards: ['T1'], at: iso(0), about: 300, step: 'whole suite', stepAt: iso(0), stepAbout: 300, ...step });
  const said = (minutes: number, step = {}) => landingCaption(round(step), 1, start + minutes * 60000);

  it('says the time left, then how far over', () => {
    expect(said(1)).toBe('Running · about 4 min left · 1 queued');
    expect(said(4.9)).toBe('Running · about 1 min left · 1 queued');
    expect(said(7)).toBe('Running · 2 min over · 1 queued');
  });
  it('goes by the step\'s own clock, and says neither with no usual time or no round', () => {
    expect(said(7, { step: 'rerun', stepAt: iso(6), stepAbout: 180 })).toBe('Running · about 2 min left · 1 queued');
    expect(said(7, { about: null, stepAbout: null })).toBe('Running · 1 queued');
    expect(landingCaption(undefined, 0, start)).toBe('Ready · 0 queued');
    // a stopped card or a paused landing has the line (T836)
    const running = { landingProgress: { cards: ['T1'], at: iso(0), about: 300, step: 'whole suite', stepAt: iso(0), stepAbout: 300 } }, line = (more: object) => stations(board({ T1: { stage: 'landing' } }, { ...running, ...more }), undefined, start + 60000)[4].caption;
    expect(line({})).toBe('Running · about 4 min left · 1 queued');
    expect(line({ holders: { T1: { kind: 'pm', lead: 'PM · landing failed', at: iso(0), red: true } } })).toBe('Failed · 1 queued');
    expect(line({ landing: 'Landing paused: freeze' })).toBe('Paused · 1 queued');
  });
});

describe('a chip on its lane', () => {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  let host: HTMLDivElement, root: Root;
  beforeEach(() => {
    vi.useFakeTimers({ now: start, toFake: ['Date', 'setInterval', 'clearInterval', 'performance', 'requestAnimationFrame', 'cancelAnimationFrame'] });
    host = document.createElement('div'); document.body.append(host); root = createRoot(host);
  });
  afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.useRealTimers(); });
  const card = { id: 'T1', title: 'A title', wait: '', age: 3, who: 'PM', ride: { since: start, usual: 5 } };
  const show = (more = {}) => act(async () => root.render(createElement(ShapeContext.Provider, { value: { state: board({}), open: () => {} } as never }, createElement('svg', {}, createElement(LaneChip,
    { card, tone: 'good', phone: false, station: 2, index: 0, count: 1, instant: false, peek: false, opens: false, ...more })))));
  const x = () => Number(/translate\((\S+) /.exec(host.querySelector('.lane-chip > g')!.getAttribute('transform')!)![1]);
  const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

  it('glides on between pushes in small steps, and a push doesn\'t reset it', async () => {
    await show();
    const seen = [x()];
    for (let k = 0; k < 60; k++) { await pass(1000); seen.push(x()); }
    for (let k = 1; k < seen.length; k++) { expect(seen[k]).toBeGreaterThan(seen[k - 1]); expect(seen[k] - seen[k - 1]).toBeLessThan(1.2); }
    await show({ card: { ...card } });
    expect(x()).toBeCloseTo(seen.at(-1)!, 0);
    await pass(1000);
    expect(x()).toBeGreaterThan(seen.at(-1)!);
  });

  it('under Reduce Motion stays where a push put it, until the next', async () => {
    await show({ instant: true });
    const first = x();
    await pass(60000);
    expect(x()).toBe(first);
    await show({ instant: true, card: { ...card } });
    expect(x()).toBeGreaterThan(first);
  });

  it('its time changes sides past the middle, and takes the waiting tone once overdue, a failed card\'s doesn\'t', async () => {
    await show();
    const late = () => host.querySelector('[data-overdue]')?.textContent, side = () => Number(/translate\((\S+) /.exec(host.querySelector('.member')!.getAttribute('transform')!)![1]);
    expect(side()).toBeGreaterThan(0);
    expect(late()).toBeUndefined();
    await pass(4 * 60000);
    expect(side()).toBeLessThan(0);
    expect(late()).toBeUndefined();
    await pass(3.6 * 60000);
    expect(late()).toBe('3m');
    expect(host.querySelector('.member text')!.textContent).toBe('3m'); // the time alone (T843)
    await show({ tone: 'stop', card: { ...card, failed: true, reason: 'PR checks failed' } });
    expect(late()).toBeUndefined(); // its lane and chip are red (T836)
    expect(host.querySelector('.lane-chip')!.getAttribute('data-tone')).toBe('stop');
  });

  it('travels the way its lane runs: leftward from Landing CI on a computer; two rows of chips stay put', () => {
    const at = (state: BoardState, id: string, phone: boolean, minutes: number) => { vi.setSystemTime(start + minutes * 60000); return places(stations(state), phone).get(id)!.spot!; };
    const round = { cards: ['T1'], at: iso(0), about: 300, step: 'whole suite', stepAt: iso(0), stepAbout: 300 };
    const landing = board({ T1: { stage: 'landing' } }, { landingProgress: round });
    expect(at(landing, 'T1', false, 4)[0]).toBeLessThan(at(landing, 'T1', false, 1)[0]);
    expect(at(landing, 'T1', true, 4)[1]).toBeGreaterThan(at(landing, 'T1', true, 1)[1]);
    const many = Object.fromEntries(Array.from({ length: 12 }, (_, i) => ['T' + (i + 1), { stage: 'review' }]));
    const crowd = facts(board(many), Object.fromEntries(Object.keys(many).map(id => [id, { doneAt: iso(0) }])));
    expect(at(crowd, 'T1', true, 8)).toEqual(at(crowd, 'T1', true, 1));
  });

  it('two lanes\' chips that can be told apart never meet, wherever each is on its lane', () => {
    for (const phone of [false, true]) for (const [stage, station] of [['review', 2], ['checks', 3]] as const) for (let n = 1; n <= 9; n++) {
      const ids = Object.fromEntries(Array.from({ length: n }, (_, i) => ['T' + (i + 1), { stage }]));
      vi.setSystemTime(start + 60000);
      const spots = [...places(stations(facts(board(ids), {})), phone).values()].map(p => (expect(p.station).toBe(station), p.spot![phone ? 0 : 1]));
      for (let k = 1; k < n; k++) expect(spots[k] - spots[k - 1]).toBeGreaterThan(11); // a chip is 11 across
    }
  });
});
