// @vitest-environment jsdom
// T1091: a train in Building whose card is being worked on surges along its lane; the others stand. In a browser:
// board/e2e/t1091.mjs, on the PC.
import { act, createElement } from '../board/node_modules/react';
import { createRoot, type Root } from '../board/node_modules/react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { atWork, stations, type Card } from '../board/src/flow/model';
import { offbeat, SURGE, surge, Train } from '../board/src/flow/Trains';
import { CardsContext } from '../board/src/flow/Peek';
import { ShapeContext } from '../board/src/ly1/shape/context';
import type { BoardState } from '../core/types';

const at = '2026-12-24T12:00:00Z';
type Over = { stage?: object; wait?: object; worker?: object | null; holder?: string | object };
/** One card, T1, in Building with eng1 at work on it, but for what is said. */
const board = ({ stage, wait, worker = { state: 'active' }, holder }: Over = {}) => ({
  next: [], progress: { members: { eng1: ['T1'] }, started: [{ id: 'T1', text: 'T1 title', at }], stages: { T1: { stage: 'building', who: 'eng1', since: at, ...stage } } },
  waiting: wait ? { eng1: wait } : {},
  watch: { people: worker ? { eng1: { lastSeen: at, alive: true, ...worker } } : {} },
  holders: holder ? { T1: typeof holder === 'string' ? { kind: holder, who: holder, lead: 'Waiting', at } : holder } : {},
}) as unknown as BoardState;
const works = (over?: Over) => stations(board(over), undefined, Date.parse(at))[1].cards[0].working ?? false;

const pcJob = (state: string) => ({ kind: 'suite', label: 't1', state, since: at });

describe('who is being worked on', () => {
  it.each<[string, Over]>([
    ['its member is active', {}],
    ['its member has been quiet a few minutes', { worker: { state: 'quiet' } }],
    ['its member\'s Claude is compacting', { worker: { state: 'compacting' } }],
    ['the watch has no entry for its member, who has a name of their own', { worker: null }],
    ['a job runs on the PC', { wait: { kind: 'pc', working: true, text: 'Tests' }, worker: { state: 'silent', busy: true, job: 'working on the PC', pcJob: pcJob('running') } }],
    ['a job runs on the laptop', { wait: { kind: 'pc', to: 'the laptop', text: 'Tests' }, worker: { state: 'silent', busy: true, job: 'tests running on the laptop' } }],
    ['it is stacked on another card and its member is active', { wait: { kind: 'card', card: 'T2', text: 'Stacked' } }],
    ['it is stacked, its member idle but for a job', { wait: { kind: 'card', card: 'T2', text: 'Stacked' }, worker: { state: 'idle', busy: true, job: 'working on the PC' } }],
    ['it is stacked and the watch has no entry', { wait: { kind: 'card', card: 'T2', text: 'Stacked' }, worker: null }],
    ['its job lost the PC and its member is still at it', { wait: { kind: 'pc', to: 'the PC', text: 'Lost the PC after 4 min' }, worker: { state: 'active', job: 'lost the PC after 4 min', lost: true } }],
    ['an answer resumed its member, whom the watch still reads as stopped', { worker: { state: 'stopped', alive: false }, holder: { kind: 'member', who: 'eng1', lead: 'eng1 building', at } }],
    ['it just started, the watch still reading its member as idle', { worker: { state: 'idle' }, holder: { kind: 'member', who: 'eng1', lead: 'eng1 building', at } }],
    ['it was just sent back, the watch still reading its member as done', { worker: { state: 'done' }, holder: { kind: 'member', who: 'eng1', lead: 'eng1 building', at } }],
  ])('moves while %s', (_, over) => expect(works(over)).toBe(true));

  it.each<[string, Over]>([
    ['it is blocked', { wait: { kind: 'blocked', text: 'no PC', at } }],
    ['it is paused', { stage: { paused: { at, why: 'later' } } }],
    ['nobody is on it', { stage: { nobody: true } }],
    ['it waits on you', { holder: 'you' }],
    ['its member waits on an answer', { wait: { kind: 'question', to: 'the PM', text: 'Which?' } }],
    ['its member waits on you', { wait: { kind: 'you', text: 'Decide D1' } }],
    ['its member waits on another project', { wait: { kind: 'project', text: 'Waiting' } }],
    ['its member is parked', { wait: { kind: 'parked', text: 'Later' }, worker: { state: 'parked', parked: 'Later' } }],
    ['its member is parked, a job still running', { worker: { state: 'parked', parked: 'Later', busy: true, job: 'working on the PC' } }],
    ['its job waits for a free PC', { wait: { kind: 'pc', to: 'PC', text: 'Tests' }, worker: { state: 'active', busy: true, job: 'waiting for PC', pcJob: pcJob('waiting') } }],
    ['its job waits for a busy laptop', { wait: { kind: 'pc', to: 'the laptop', text: 'Tests' }, worker: { state: 'active', busy: true, job: 'waiting for the laptop' } }],
    ['its job lost the PC and its member is idle', { wait: { kind: 'pc', to: 'the PC', text: 'Lost the PC after 4 min' }, worker: { state: 'idle', job: 'lost the PC after 4 min', lost: true } }],
    ['its member\'s Claude has gone and its line says so', { worker: { state: 'stopped', alive: false }, holder: { kind: 'member', who: 'eng1', lead: 'eng1 stopped · reason unknown', red: true, at } }],
    ['its member has gone silent with no job', { worker: { state: 'silent' } }],
    ['its member is idle with no job', { worker: { state: 'idle' } }],
    ['its member\'s Claude has gone', { worker: { state: 'stopped' } }],
    ['its member is at a permission prompt', { worker: { state: 'at a prompt' } }],
    ['it is stacked and its member idle with no job', { wait: { kind: 'card', card: 'T2', text: 'Stacked' }, worker: { state: 'idle' } }],
    ['the watch reads its member as idle and its line is red', { worker: { state: 'idle' }, holder: { kind: 'member', who: 'eng1', lead: 'eng1 building', red: true, at } }],
    ['the watch reads its member as done and its line is red', { worker: { state: 'done' }, holder: { kind: 'member', who: 'eng1', lead: 'eng1 building', red: true, at } }],
  ])('stands while %s', (_, over) => expect(works(over)).toBe(false));

  it('stands for a card with no member, or a stopped one', () => {
    expect(atWork(board(), { id: 'T1' })).toBe(false);
    expect(atWork(board(), { id: 'T1', member: 'eng1', failed: true })).toBe(false);
  });
});

describe('the surge', () => {
  const places = (room: number) => Array.from({ length: 200 }, (_, k) => surge(k * 10, room));

  it('goes forward from its place and back, every two seconds', () => {
    expect([Math.min(...places(100)), Math.max(...places(100))]).toEqual([0, SURGE]);
    expect(surge(2300, 100)).toBeCloseTo(surge(300, 100));
  });

  it('never carries a train past the end of its run, and moves as far there', () => {
    for (const room of [3, 0]) expect([Math.min(...places(room)), Math.max(...places(room))]).toEqual([room - SURGE, room]);
  });

  it('starts each train somewhere else', () => {
    expect(new Set(['T1', 'T2', 'T3', 'T4'].map(offbeat)).size).toBe(4);
  });
});

describe('the train', () => {
  let host: HTMLDivElement, root: Root, still = false, pinned: string | undefined;
  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    Object.assign(SVGElement.prototype, { getTotalLength: () => 400, getPointAtLength: (x: number) => ({ x, y: 0 }) });
    vi.useFakeTimers({ now: Date.parse(at) + 60000, toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance', 'requestAnimationFrame', 'cancelAnimationFrame'] });
    host = document.createElement('div'); document.body.append(host); root = createRoot(host);
    still = false; pinned = undefined;
  });
  afterEach(async () => {
    await act(async () => root.unmount()); host.remove(); vi.useRealTimers(); vi.unstubAllGlobals();
    for (const k of ['getTotalLength', 'getPointAtLength']) delete (SVGElement.prototype as unknown as Record<string, unknown>)[k];
  });
  const show = (over?: Over) => {
    const state = board(over), card: Card = stations(state)[1].cards[0];
    return act(async () => root.render(createElement(ShapeContext.Provider, { value: { state, open: () => {} } as never },
      createElement(CardsContext.Provider, { value: { pinned, unpin: () => {}, show: () => false, chip: () => ({}) } },
        createElement('svg', {}, createElement(Train, { card, phone: false, index: 0, count: 1, instant: still, ready: true, peek: false, opens: false }))))));
  };
  const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  const off = () => Number(/translate\((\S+) 0\)/.exec(host.querySelector('.surge')!.getAttribute('transform') ?? 'translate(0 0)')![1]);
  async function seen(ms: number) {
    const all: number[] = [];
    for (let k = 0; k < ms / 50; k++) { await pass(50); all.push(off()); }
    return all;
  }
  const range = (all: number[]) => Math.max(...all) - Math.min(...all);
  const arrive = () => pass(20000);

  it('stands on its way in, then surges', async () => {
    await show();
    expect(range(await seen(1000))).toBe(0);
    await arrive();
    expect(range(await seen(2000))).toBeGreaterThan(SURGE * .9);
  });

  it('goes on through a board push, with no jump', async () => {
    await show(); await arrive();
    const before = await seen(500);
    await show({ stage: { step: 3, steps: 5 } });
    const all = [...before, ...await seen(1000)];
    for (let k = 1; k < all.length; k++) expect(Math.abs(all[k] - all[k - 1])).toBeLessThan(1.5);
    expect(range(all.slice(before.length))).toBeGreaterThan(2);
  });

  it('eases to its place when the work stops, and out of it when it starts again', async () => {
    await show(); await arrive(); await pass(500);
    for (const over of [{ worker: { state: 'idle' } }, undefined]) {
      const from = off();
      await show(over);
      const all = [from, ...await seen(1000)];
      for (let k = 1; k < all.length; k++) expect(Math.abs(all[k] - all[k - 1])).toBeLessThan(1.5);
      if (over) expect(all.at(-1)).toBe(0);
    }
  });

  it('stands where it is while held open, and goes on from there', async () => {
    await show(); await arrive();
    pinned = 'T1';
    await show();
    const held = await seen(2000);
    expect(range(held)).toBe(0);
    pinned = undefined;
    await show();
    await pass(50);
    expect(Math.abs(off() - held[0])).toBeLessThan(1.5);
    expect(range(await seen(2000))).toBeGreaterThan(SURGE * .9);
  });

  it('stands with Reduce Motion, also switched on while it moves', async () => {
    await show(); await arrive(); await pass(500);
    still = true;
    await show();
    expect(host.querySelector('.surge')!.hasAttribute('transform')).toBe(false);
    expect(range(await seen(2000))).toBe(0);
  });

  it('stands for a card no one is working on', async () => {
    await show({ worker: { state: 'idle' } }); await arrive();
    expect(range(await seen(2000))).toBe(0);
  });
});
