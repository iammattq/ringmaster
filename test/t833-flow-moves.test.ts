// @vitest-environment jsdom
// T833: a card that changes station on the Flow map travels as its own chip, one hop at a time, and never shows twice.
// The same in a browser, every frame: board/e2e/t833.mjs, on the PC.
import { act, createElement } from '../board/node_modules/react';
import { createRoot, type Root } from '../board/node_modules/react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { branch, chipSpots, lane } from '../board/src/flow/layout';
import { stations } from '../board/src/flow/model';
import { beat, hopTime, moment, places, Transfers } from '../board/src/flow/Trains';
import type { BoardState } from '../core/types';

const at = '2026-12-22T12:00:00Z';
const board = (cards: Record<string, string>) => ({
  next: Object.keys(cards).filter(id => cards[id] === 'queued').map(id => ({ id, text: id, at })),
  progress: {
    started: Object.keys(cards).filter(id => cards[id] !== 'queued').map(id => ({ id, text: id, at })), members: {},
    stages: Object.fromEntries(Object.entries(cards).filter(([, stage]) => stage !== 'queued').map(([id, stage]) => [id, { stage, who: 'eng1' }])),
  },
}) as unknown as BoardState;

describe('the timing', () => {
  it('takes about 1.8 s a hop, and a long way in shorter ones, under 4 s with its fades', () => {
    expect(hopTime(1)).toBeGreaterThanOrEqual(1800);
    expect(hopTime(1)).toBeLessThan(1900);
    expect(hopTime(2)).toBeGreaterThanOrEqual(1800);
    for (let hops = 1; hops <= 8; hops++) {
      const end = hops * hopTime(hops) + 200;
      expect(end).toBeLessThan(4000);
      expect(moment(end, hops)).toEqual({ hop: hops - 1, along: 1, leaving: 0, moving: 0, here: 1 });
      expect(moment(end - 201, hops).here).toBe(0);
    }
  });

  it('ends each hop at its station, eased, before the next starts', () => {
    const each = hopTime(3);
    for (const k of [1, 2]) {
      expect(moment(k * each - 1, 3)).toMatchObject({ hop: k - 1 });
      expect(moment(k * each - 1, 3).along).toBeCloseTo(1, 4);
      expect(moment(k * each + 1, 3)).toMatchObject({ hop: k });
      expect(moment(k * each + 1, 3).along).toBeCloseTo(0, 4);
    }
    expect(moment(each / 2, 3).along).toBeCloseTo(.5);
  });

  it('shows one card in all at every moment, never two', () => {
    for (const hops of [1, 3, 8]) for (let t = -50; t < 4100; t += 10) {
      const m = moment(t, hops);
      expect(m.leaving + m.moving + m.here).toBeCloseTo(1, 6);
    }
  });

  it('under Reduce Motion fades out at the one, then in at the other, and never travels', () => {
    for (let t = -50; t < 500; t += 5) {
      const m = moment(t, 0);
      expect(m.moving).toBe(0);
      expect(m.leaving * m.here).toBe(0);
    }
    expect(moment(200, 0)).toMatchObject({ leaving: 0, here: 0 });
    expect(moment(400, 0).here).toBe(1);
  });

  it('sets several off a beat apart, the last within 2 s', () => {
    expect([1, 2, 5, 9].map(beat)).toEqual([250, 250, 250, 250]);
    expect(beat(41) * 40).toBe(2000);
  });
});

it('knows where each card\'s chip rests: on its lane by its time there (T834), here at the start, its spot by a station', () => {
  vi.useFakeTimers({ now: Date.parse(at), toFake: ['Date'] });
  for (const phone of [false, true]) {
    const all = places(stations(board({ T1: 'queued', T2: 'queued', T3: 'building', T4: 'building', T5: 'review', T6: 'landing' })), phone);
    const turn = phone ? 90 : 0;
    expect(all.get('T2')).toMatchObject({ station: 0, index: 1, spot: chipSpots(phone, 0, 2)[1], onLine: false, turn: 0 });
    const { offset, span } = branch(phone, 1, 2);
    expect(all.get('T4')).toMatchObject({ station: 1, index: 1, spot: phone ? [86 + offset, 319 - span] : [504 - span, 152 + offset], turn });
    expect(all.get('T5')).toMatchObject({ station: 2, spot: phone ? [86, 574 - 66] : [872 - 118, 152], onLine: true, turn });
    expect(all.get('T6')).toMatchObject({ station: 4, spot: phone ? [86, 1054 - 66] : [1198 + 116, 488] });
  }
  vi.useRealTimers();
});

describe('the moving cards', () => {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  let host: HTMLDivElement, root: Root, clock: number, frames: Map<number, (now: number) => void>, next: number;
  beforeEach(() => {
    clock = 1000; frames = new Map(); next = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => clock);
    vi.stubGlobal('requestAnimationFrame', (draw: (now: number) => void) => { frames.set(++next, draw); return next; });
    vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id));
    // jsdom draws no paths: each is 100 long, straight across
    Object.assign(SVGElement.prototype, { getTotalLength: () => 100, getPointAtLength: (d: number) => ({ x: d, y: 0 }) });
    host = document.createElement('div'); document.body.append(host); root = createRoot(host);
  });
  afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
  async function push(cards: Record<string, string>, { still = false, reduced = false } = {}) {
    const stops = stations(board(cards));
    await act(async () => root.render(createElement('svg', {}, createElement('g', {},
      ...Object.keys(cards).map(id => createElement('g', { key: id + cards[id], className: 'lane-chip' }, createElement('g', { 'data-chip': id }))),
      createElement(Transfers, { key: 'moves', stops, phone: false, still, reduced })))));
  }
  const pass = async (ms: number) => { for (let left = ms; left > 0; left -= 10) { clock += 10; await act(async () => { const due = [...frames.values()]; frames.clear(); due.forEach(draw => draw(clock)); }); } };
  const moving = () => [...host.querySelectorAll<SVGElement>('[data-moving]')].map(e => e.dataset.moving);
  const opacity = (id: string) => +host.querySelector<SVGElement>(`[data-moving="${id}"]`)!.style.opacity;
  const chip = (id: string) => host.querySelector(`[data-chip="${id}"]`)!.parentElement!;

  it('a move is the card\'s own chip, its arriving one hidden until it stops there', async () => {
    await push({ T1: 'review', T2: 'review' });
    expect(moving()).toEqual([]);
    await push({ T1: 'checks', T2: 'review' });
    expect(moving()).toEqual(['T1']);
    expect(host.querySelector('[data-moving] .ticket')!.textContent).toBe('T1eng1');
    expect(chip('T1').hasAttribute('data-arriving')).toBe(true);
    expect(chip('T1').style.getPropertyValue('--arrive')).toBe('0');
    await pass(1000);
    expect(opacity('T1')).toBe(1);
    await pass(1100);
    expect(moving()).toEqual([]);
    expect(chip('T1').hasAttribute('data-arriving')).toBe(false);
  });

  it('has its member\'s name where its chip will rest with it: over it, or beside it where the lanes are tight', async () => {
    const lanes = (n: number) => Object.fromEntries(Array.from({ length: n }, (_, k) => ['T' + (k + 10), 'checks']));
    const name = () => host.querySelector('[data-moving="T1"] .who')!.getAttribute('transform');
    await push({ T1: 'review' });
    await push({ T1: 'checks' });
    expect(name()).toBe('translate(0 -9)');
    await pass(2100);
    await push({ T1: 'review', ...lanes(12) });
    await push({ T1: 'checks', ...lanes(12) });
    expect(name()).toMatch(/^translate\([1-9][\d.]* 0\)$/);
  });

  it('several at once set off a beat apart', async () => {
    await push({ T1: 'review', T2: 'review', T3: 'review' });
    await push({ T1: 'checks', T2: 'checks', T3: 'checks' });
    await pass(240);
    expect(['T1', 'T2', 'T3'].map(opacity)).toEqual([1, 0, 0]);
    await pass(250);
    expect(['T1', 'T2', 'T3'].map(opacity)).toEqual([1, 1, 0]);
    await pass(250);
    expect(['T1', 'T2', 'T3'].map(opacity)).toEqual([1, 1, 1]);
  });

  it('a push while cards move ends no trip: another card sets off beside it, the same one goes on from where it is', async () => {
    await push({ T1: 'review', T2: 'review' });
    await push({ T1: 'checks', T2: 'review' });
    await pass(900);
    await push({ T1: 'checks', T2: 'checks' });
    expect(moving()).toEqual(['T1', 'T2']);
    const where = () => host.querySelector('[data-moving="T1"]')!.getAttribute('transform')!.match(/-?[\d.]+/g)!.map(Number);
    const was = where();
    await push({ T1: 'landing', T2: 'checks' });
    expect(moving().sort()).toEqual(['T1', 'T2']);
    where().forEach((n, i) => expect(n).toBeCloseTo(was[i], 3));
    expect(opacity('T1')).toBe(1);
    expect(host.querySelector('[data-leaving="T1"]')).toBeNull();
    // it was past PR checks' ring: one hop is left
    await pass(1800);
    expect(['T1', 'T2'].map(opacity)).toEqual([1, 1]);
    await pass(300);
    expect(moving()).toEqual([]);
  });

  it('a card sent back, gone, or seen for the first time doesn\'t travel, and one sent back on its way stops', async () => {
    await push({ T1: 'checks', T2: 'checks' });
    await push({ T1: 'building', T3: 'landing' });
    expect(moving()).toEqual([]);
    await push({ T1: 'review', T3: 'landing' });
    expect(moving()).toEqual(['T1']);
    await push({ T1: 'building', T3: 'landing' });
    expect(moving()).toEqual([]);
    expect(host.querySelector('[data-arriving]')).toBeNull();
  });

  it('under Reduce Motion nothing travels: the old chip fades, then the new one shows', async () => {
    await push({ T1: 'review' }, { reduced: true });
    await push({ T1: 'landing' }, { reduced: true });
    expect(moving()).toEqual([]);
    const leaving = () => +host.querySelector<SVGElement>('[data-leaving="T1"]')!.style.opacity;
    expect(leaving()).toBe(1);
    await pass(200);
    expect([leaving(), chip('T1').style.getPropertyValue('--arrive')]).toEqual([0, '0']);
    await pass(210);
    expect(host.querySelector('[data-leaving], [data-arriving]')).toBeNull();
  });

  it('a map that isn\'t shown moves nothing, then or when it shows again', async () => {
    await push({ T1: 'review' }, { still: true });
    await push({ T1: 'checks' }, { still: true });
    await push({ T1: 'checks' });
    expect(moving()).toEqual([]);
  });
});
