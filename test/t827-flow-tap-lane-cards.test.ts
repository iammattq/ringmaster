// @vitest-environment jsdom
// T827, T828: a tap on any card on a Flow lane holds that card open at every zoom, before the station or the line under it.
import { act, createElement } from '../board/node_modules/react';
import { createRoot, type Root } from '../board/node_modules/react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Flow } from '../board/src/flow/Flow';
import { layout } from '../board/src/flow/layout';
import { cardAt } from '../board/src/flow/Trains';
import { KanbanPartsContext, type KanbanParts } from '../board/src/ly1/shape/Kanban';
import { ShapeContext, type ShapeValue } from '../board/src/ly1/shape/context';
import { TrackOpenContext } from '../board/src/ly1/shape/Track';
import type { BoardState } from '../core/types';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
const at = '2026-12-21T12:00:00Z', card = (id: string) => ({ id, text: 'Card ' + id, at });
const board = {
  project: { name: 'sample' }, next: [card('T1')], inReview: [card('T8'), card('T9')],
  progress: { started: [], members: {}, stages: { T8: { stage: 'review', who: 'eng1' }, T9: { stage: 'review', who: 'eng2' } } },
} as unknown as BoardState;
/** Where each card's box is, by hand: two lanes 22 px apart, as on the phone. */
let boxes: Record<string, [number, number, number, number]>;
let host: HTMLDivElement, root: Root, open: ReturnType<typeof vi.fn>, dialogs: string[];
beforeEach(() => {
  boxes = { T8: [175, 300, 14, 24], T9: [197, 300, 14, 24] };
  dialogs = ['T8'];
  open = vi.fn();
  window.matchMedia = (q => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} })) as never;
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.stubGlobal('fetch', async () => { throw Error('offline'); });
  vi.stubGlobal('requestAnimationFrame', (draw: (now: number) => void) => setTimeout(() => draw(performance.now()), 8));
  vi.stubGlobal('cancelAnimationFrame', (id: number) => clearTimeout(id));
  vi.stubGlobal('PointerEvent', class extends MouseEvent {
    pointerId = 1; isPrimary = true; pointerType: string;
    constructor(type: string, init: PointerEventInit) { super(type, init); this.pointerType = init.pointerType!; }
  });
  const { width, height } = layout(true);
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const id = this.closest('[data-chip]')?.getAttribute('data-chip');
    return id ? new DOMRect(...(boxes[id] ?? [0, 0, 0, 0])) : new DOMRect(0, 100, width, height);
  });
  (SVGElement.prototype as unknown as { getScreenCTM: () => object }).getScreenCTM = () => ({ a: 1, e: 0, f: 100 });
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
const wait = (ms: number) => act(async () => { await new Promise(r => setTimeout(r, ms)); });
async function show(phone = true, state = board) {
  const m = { deployGo: () => {}, cut: null } as unknown as ShapeValue['m'];
  await act(async () => root.render(createElement(TrackOpenContext.Provider, { value: { opened: null, keyOf: () => undefined, opens: t => dialogs.includes(t.id) } },
    createElement(ShapeContext.Provider, { value: { state, m, open } as unknown as ShapeValue }, createElement(KanbanPartsContext.Provider, { value: { agents: [], target: () => undefined } as unknown as KanbanParts }, createElement(Flow, { state, phone, visible: true }))))));
  await wait(20);
}
const svg = () => host.querySelector<SVGSVGElement>('.flow-map > svg')!;
const tap = (el: Element, x: number, y: number) => act(async () => { el.dispatchEvent(new MouseEvent('click', { clientX: x, clientY: y, bubbles: true, cancelable: true })); });
const pointer = (type: string, x: number, y: number) => act(async () => { svg().dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y, pointerType: 'touch', bubbles: true, cancelable: true })); });
const car = (i = 0) => host.querySelectorAll('.lane-chip .car')[i];
const pinned = () => document.querySelector('[data-flow-pinned]')?.getAttribute('data-flow-pinned');
const panel = () => host.querySelector('.flow-panel h2')?.textContent;

describe('the card at a point', () => {
  it('takes 32 px about a small car, and gives the nearest where two reach the same point', async () => {
    await show();
    expect(cardAt(svg(), 182, 312)).toBe('T8');
    expect(cardAt(svg(), 167, 312)).toBe('T8'); // 15 px off
    expect(cardAt(svg(), 165, 312)).toBeUndefined();
    expect(cardAt(svg(), 192, 312)).toBe('T8'); // 3 px from its box, 5 from T9's
    expect(cardAt(svg(), 194, 312)).toBe('T9');
    expect(cardAt(svg(), 204, 327)).toBe('T9');
    expect(cardAt(svg(), 204, 329)).toBeUndefined();
  });
  it('is none on its way from another station, nor the car it leaves behind (T833)', async () => {
    await show();
    const ghost = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    ghost.innerHTML = '<rect class="car" /><g class="ticket"><rect /></g>';
    svg().append(ghost);
    expect(cardAt(svg(), 182, 312)).toBe('T8');
    car().closest('.lane-chip')!.setAttribute('data-arriving', '');
    expect(cardAt(svg(), 182, 312)).toBeUndefined();
  });
  it('is none that has faded off the map or not set out yet', async () => {
    await show();
    car().closest('.stop')!.setAttribute('data-off', ''); // the station's own chips, not its lanes' (camera.ts cull)
    expect(cardAt(svg(), 182, 312)).toBe('T8');
    car().closest('.lane-chip')!.setAttribute('data-off', ''); // T834: the group about its gliding car
    expect(cardAt(svg(), 182, 312)).toBeUndefined();
    (car(1).parentElement as unknown as SVGElement).style.opacity = '0';
    expect(cardAt(svg(), 204, 312)).toBeUndefined();
  });
});

describe('a tap on a lane', () => {
  it('opens a car\'s card on the whole map, not its station', async () => {
    await show();
    expect(host.querySelector('.flow-map')!.getAttribute('data-level')).toBe('0');
    await tap(car(), 182, 312);
    expect([pinned(), panel()]).toEqual(['T8', undefined]);
    await tap(svg(), 167, 312); // beside it, on the bare map: its second tap
    expect(pinned()).toBeUndefined();
    await tap(svg(), 167, 312);
    expect(pinned()).toBe('T8');
    expect(open).not.toHaveBeenCalled(); // never the member's details (T828)
  });

  it('holds the card open until a second tap, a tap away or Escape', async () => {
    await show();
    const pin = async () => { await tap(car(1), 204, 312); expect(pinned()).toBe('T9'); };
    await pin();
    expect(open).not.toHaveBeenCalled();
    expect(document.querySelector('[data-flow-pinned]')!.textContent).toContain('Card T9');
    await tap(car(1), 204, 312);
    expect(pinned()).toBeUndefined();
    await pin();
    await tap(document.querySelector('[data-flow-pinned]')!, 204, 340); // on the face of a card the board has no details for
    expect(pinned()).toBeUndefined();
    await pin();
    await tap(document.body, 5, 5);
    expect(pinned()).toBeUndefined();
    await pin();
    const map = host.querySelector('.flow-map > svg > g')!.getAttribute('transform');
    await act(async () => { svg().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); });
    expect(pinned()).toBeUndefined();
    await wait(100);
    expect(host.querySelector('.flow-map > svg > g')!.getAttribute('transform')).toBe(map);
    // and a tap on another card swaps it for that one
    await pin();
    await tap(car(), 182, 312);
    expect(pinned()).toBe('T8');
    expect(open).not.toHaveBeenCalled();
  });

  it('says in the pinned preview why a card stopped, as a hover does (T836)', async () => {
    const why = (text: string) => ({ ...board, waiting: { eng2: { kind: 'blocked', text, at } },
      holders: { T9: { kind: 'member', who: 'eng2', lead: 'eng2 blocked · the PC is down', at, red: true } } }) as unknown as BoardState;
    await show(true, why('the PC is down; it needs a go to finish without the pictures'));
    await tap(car(1), 204, 312);
    // T902: once, in full, where the holder's line (hidden by flow.css) cuts it short
    const face = () => document.querySelector('[data-flow-pinned] .flow-peek-card')!;
    expect(face().querySelector('.flow-reason')?.textContent).toMatch(/^eng2 blocked · the PC is down; it needs a go to finish without the pictures · \d/);
    expect(face().getAttribute('data-reason')).toBe('whole');
    // the holder's line already says it all
    await show(true, why('the PC is down'));
    expect(face().querySelector('.flow-reason')).toBeNull();
    expect(face().getAttribute('data-reason')).toBe('also');
    expect(face().querySelector('.kb-holder')?.textContent).toContain('eng2 blocked · the PC is down');
  });

  it('puts the card away when it changes place, not on any other push, and when a key opens a station', async () => {
    await show();
    await tap(car(1), 204, 312);
    await show(true, { ...board, next: [card('T1'), card('T2')] } as BoardState);
    expect(pinned()).toBe('T9');
    await show(true, { ...board, inReview: [card('T9')], progress: { ...board.progress, stages: { T9: { stage: 'review', who: 'eng2' } } } } as unknown as BoardState); // T8 has left, T9 takes its lane
    expect(pinned()).toBeUndefined();
    await show();
    await tap(car(1), 204, 312);
    expect(pinned()).toBe('T9');
    await act(async () => { host.querySelector('[data-station="3"]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); });
    expect([pinned(), panel()]).toEqual([undefined, 'PR checks']);
  });

  it('opens a chip\'s card by a key too, zoomed in', async () => {
    await show();
    await act(async () => { svg().dispatchEvent(new KeyboardEvent('keydown', { key: '+', bubbles: true })); });
    await wait(450);
    const chip = host.querySelector('.lane-chip [data-chip="T9"]')!;
    const enter = () => act(async () => { chip.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); });
    await enter();
    expect(pinned()).toBe('T9');
    await enter();
    expect(pinned()).toBeUndefined();
    await tap(chip, 204, 312);
    expect(pinned()).toBe('T9');
    expect(open).not.toHaveBeenCalled();
  });

  it('opens the station of an empty line, of all four, cards on it or none', async () => {
    await show();
    for (const [i, name] of [[1, 'Building'], [2, 'Review'], [3, 'PR checks'], [4, 'Landing CI']] as const) {
      await tap(host.querySelector(`.line-reach[data-line="${i}"]`)!, 60, 500);
      expect(panel()).toBe(name);
    }
    expect(host.querySelectorAll('.line-reach[data-line="2"]').length).toBe(2);
    await tap(host.querySelector('[data-station="2"] .ring')!, 182, 312); // a station's own circle is its own, a car near it or not
    expect(panel()).toBe('Review');
    expect(open).not.toHaveBeenCalled();
  });

  it('is no tap at the end of a drag from a card: nothing opens, and what was pinned has gone', async () => {
    await show();
    await tap(car(1), 204, 312);
    expect(pinned()).toBe('T9');
    await pointer('pointerdown', 204, 312); await pointer('pointermove', 220, 350); await pointer('pointermove', 240, 390); await pointer('pointerup', 240, 390);
    await tap(car(1), 240, 390);
    expect([pinned(), panel()]).toEqual([undefined, undefined]);
    expect(open).not.toHaveBeenCalled();
  });
});
