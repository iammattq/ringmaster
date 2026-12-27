// @vitest-environment jsdom
// T1059: the Flow map's Queued is a plain list, and what each card waits for is small coloured tags: two at most and a +,
// the colour by how far that thing has come, and the same in words. Every card here is made up.
import { act, createElement } from '../board/node_modules/react';
import { createRoot } from '../board/node_modules/react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { StopList, waitOf } from '../board/src/flow/StopList';
import type { Card } from '../board/src/flow/model';
import { ShapeContext, type ShapeValue } from '../board/src/ly1/shape/context';
import { TrackOpenContext } from '../board/src/ly1/shape/Track';
import { progression } from '../core/board/progress.mjs';
import type { BoardState, QueueCard } from '../core/types';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
const stages = {
  T1: { stage: 'queued' }, T2: { stage: 'briefed', nobody: true }, T3: { stage: 'building', who: 'eng1' }, T4: { stage: 'review' },
  T5: { stage: 'checks' }, T6: { stage: 'you' }, T7: { stage: 'landing' }, T8: { stage: 'briefed' },
};
const state = {
  project: { name: 'sample' }, next: [], progress: { stages, started: [], members: {} },
  releases: { versions: [{ version: 'v0.2.0', status: 'planned' }, { version: 'v0.3.0', status: 'ready' }, { version: 'v0.4.0', status: 'ready', mac: { state: 'failed' } }] },
  completed: { releases: [{ tag: 'v0.1.0' }] },
  queue: { decide: [], look: [{ id: 'L-T6', what: 'A sample' }] }, answers: {},
} as unknown as BoardState;
const cards = (...ids: string[]) => waitOf(state, { on: 'cards', cards: ids });
const names = (tags: { name: string }[]) => tags.map(t => t.name);

describe('what a card waits for', () => {
  it.each([
    ['T1', 'muted', 'not started'], ['T8', 'muted', 'not started'], ['T2', 'muted', 'not started, nobody on it'], ['T3', 'info', 'being built'],
    ['T4', 'success', 'in review'], ['T5', 'success', 'in its PR checks'], ['T6', 'success', 'waiting for you'], ['T7', 'success', 'landing'],
    ['T99', 'muted', 'not on the board'], // no known stage
  ])('%s is a %s tag: %s', (id, variant, said) => {
    expect(cards(id)).toEqual({ words: 'Waits for', tags: [{ name: id, variant, said: `${id}, ${said}` }], more: [], said: `Waits for ${id}, ${said}` });
  });
  it('says a card still in the queue is not started, whatever stage an open question or an earlier round gives it', () => {
    const queued = { ...state, next: [{ id: 'T6' }, { id: 'T4' }, { id: 'T98' }] } as unknown as BoardState;
    const { tags, more, said } = waitOf(queued, { on: 'cards', cards: ['T6', 'T3', 'T4', 'T98'] });
    expect([...tags, ...more].map(t => [t.name, t.variant])).toEqual([['T6', 'muted'], ['T4', 'muted'], ['T98', 'muted'], ['T3', 'info']]);
    expect(said).toBe('Waits for T6, not started; T4, not started; T98, not started; T3, being built');
  });
  // the server's own stages and facts: any open ask makes the stage "you", whatever has been done
  const time = (minute: number) => new Date(Date.UTC(2026, 0, 5, 10, minute)).toISOString();
  const [question, merge, look] = [{ id: 'D-T30plan', title: 'T30: which way?' }, { id: 'D-T30', title: 'Merge it?', branch: 'feature/t30-sample' }, { id: 'L-T30', title: 'See it' }].map(it => ({ ...it, asked: time(30) }));
  const working = { people: [{ who: 'eng1', now: 'T30: step 2' }] }, done = { people: [{ who: 'eng1' }], inbox: { eng1: [{ kind: 'done', text: 'T30: built', at: time(10) }] } };
  const pr = { prs: { 'feature/t30-sample': { head: 'h1', codes: ['T30'], state: 'open', opened: time(20) } }, heads: () => 'h1' };
  it.each([
    ['a look at finished work', { look: [look] }, done, 'success', 'waiting for you'],
    ['a merge', { decide: [merge] }, done, 'success', 'waiting for you'],
    ['a merge, its pull request open first', { decide: [merge] }, { ...done, ...pr }, 'success', 'waiting for you'],
    ['a question after its done', { decide: [question] }, done, 'success', 'waiting for you'],
    ['a question in the middle of its work', { decide: [question] }, working, 'info', 'being built'],
    ['a question, its look answered', { decide: [question], look: [look] }, { ...working, answers: { 'L-T30': 'Needs work' } }, 'info', 'being built'],
    ['a question about a card nobody has started', { decide: [question] }, {}, 'muted', 'not started'],
  ])('a card with an open ask is as far as its work: %s', (_, asks, facts, variant, said) => {
    const queue = { decide: [], look: [], ...asks }, f = { next: [], taken: [{ id: 'T30', text: 'A sample', at: time(0) }], people: [], registry: [], inbox: {}, briefs: {}, merges: [], answers: {}, now: Date.parse(time(40)), queue, ...facts };
    const progress = progression(f as never);
    expect(progress.stages.T30!.stage).toBe('you');
    const { tags } = waitOf({ ...state, progress, queue, answers: f.answers } as unknown as BoardState, { on: 'cards', cards: ['T30'] });
    expect(tags).toEqual([{ name: 'T30', variant, said: `T30, ${said}` }]);
  });
  it('puts a card asked about in the middle of its work before one in review', () => {
    const asked = { ...state, queue: { decide: [{ id: 'D-T6plan', title: 'T6: which way?', q: 'Which way?' }], look: [] }, progress: { ...state.progress, stages: { ...stages, T6: { stage: 'you', who: 'eng1' } } } } as unknown as BoardState;
    expect(names(waitOf(asked, { on: 'cards', cards: ['T4', 'T5', 'T6'] }).tags)).toEqual(['T6', 'T4']);
  });
  it('shows the two furthest from done, counts the rest, and says all of them', () => {
    const four = cards('T7', 'T4', 'T3', 'T1');
    expect([names(four.tags), names(four.more)]).toEqual([['T1', 'T3'], ['T4', 'T7']]);
    expect(four.said).toBe('Waits for T1, not started; T3, being built; T4, in review; T7, landing');
    expect([names(cards('T4', 'T3').tags), cards('T4', 'T3').more]).toEqual([['T3', 'T4'], []]);
    expect([names(cards('T6', 'T5', 'T99').tags), names(cards('T6', 'T5', 'T99').more)]).toEqual([['T99', 'T5'], ['T6']]);
    expect(names(cards('T8', 'T2', 'T1').tags)).toEqual(['T8', 'T2']); // as far as each other: the hold's own order
  });
  it.each([
    ['v0.2.0', 'muted', 'not ready to release'], ['v0.3.0', 'success', 'ready to release'], ['v0.4.0', 'muted', 'not ready to release'],
    ['v0.1.0', 'success', 'released'], ['v9.9.9', 'muted', 'not ready to release'],
    ['v0.3', 'success', 'ready to release'], ['v0.1', 'success', 'released'], // a hold may leave the last number out
  ])('the version %s is a %s tag: %s', (version, variant, said) => {
    expect(waitOf(state, { on: 'version', version }).tags).toEqual([{ name: version, variant, said: `${version}, ${said}` }]);
  });
  it('is amber only for the designer, and no tag at all when it waits for nothing', () => {
    const of = (on: QueueCard['wait']['on']) => { const { words, tags } = waitOf(state, { on }); return [words, ...tags.flatMap(t => [t.name, t.variant])]; };
    expect(of('you')).toEqual([undefined, 'Waits for you', 'caution']);
    expect(of('place')).toEqual([undefined, 'Waits its turn', 'muted']);
    expect(of('other')).toEqual([undefined, 'On hold', 'muted']);
    expect([of('next'), of('ready')]).toEqual([['Starts next'], ['Ready']]);
  });
});

describe('the list', () => {
  afterEach(() => { document.body.replaceChildren(); vi.unstubAllGlobals(); });
  it('has each card in the queue\'s order, its tags with their words for a mouse, and all of them in its name', async () => {
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
    const host = document.createElement('div'); document.body.append(host);
    const waits: Record<string, QueueCard['wait']> = { T20: { on: 'cards', cards: ['T7', 'T4', 'T3', 'T1'] }, T21: { on: 'next' }, T22: { on: 'you' } };
    const queued = { ...state, queueCards: Object.fromEntries(Object.entries(waits).map(([id, wait]) => [id, { title: 'Sample ' + id, wait }])) } as unknown as BoardState;
    const root = createRoot(host);
    await act(async () => root.render(createElement(TrackOpenContext.Provider, { value: { opened: null, keyOf: () => undefined, opens: () => true } },
      createElement(ShapeContext.Provider, { value: { state: queued, open() {} } as unknown as ShapeValue },
        createElement(StopList, { state: queued, station: 0, cards: Object.keys(waits).map(id => ({ id, title: id, age: 180 }) as unknown as Card) })))));
    const rows = [...host.querySelectorAll<HTMLElement>('button[data-row]')];
    expect(rows.map(r => r.getAttribute('aria-label'))).toEqual([
      'T20, Sample T20. Waits for T1, not started; T3, being built; T4, in review; T7, landing', 'T21, Sample T21. Starts next', 'T22, Sample T22. Waits for you']);
    expect([...rows[0]!.querySelectorAll('[title]')].map(e => [e.textContent, e.getAttribute('title')])).toEqual([
      ['T1', 'T1, not started'], ['T3', 'T3, being built'], ['+2', 'T4, in review; T7, landing']]);
    expect(rows.map(r => r.tabIndex)).toEqual([0, 0, 0]); // Tab goes through all of them
    await act(async () => root.unmount());
  });
});
