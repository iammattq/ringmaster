// @vitest-environment jsdom
// T828: a tap on a card on the Flow map holds its face open, and a tap on the face opens its details; a gesture on
// the face is the map's. A card whose member has left has a small dialog of its own, from the map's face.
import fs from 'node:fs';
import path from 'node:path';
import { act, createElement } from '../board/node_modules/react';
import { createRoot } from '../board/node_modules/react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Flow } from '../board/src/flow/Flow';
import { AgentsContext } from '../board/src/ly1/shape/CardFace';
import { ShapeContext, type ShapeValue } from '../board/src/ly1/shape/context';
import { TrackOpenContext } from '../board/src/ly1/shape/Track';
import type { BoardState } from '../core/types';

const noop = () => {}, at = '2026-12-21T12:00:00Z', card = (id: string) => ({ id, text: 'Card ' + id, at });
let host: HTMLDivElement, close: () => Promise<void>;
beforeEach(() => {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  class Observer { observe = noop; unobserve = noop; disconnect = noop; takeRecords = () => []; }
  vi.stubGlobal('ResizeObserver', Observer);
  vi.stubGlobal('IntersectionObserver', Observer);
  vi.stubGlobal('PointerEvent', class extends MouseEvent {
    pointerId = 1; isPrimary = true; pointerType: string;
    constructor(type: string, init: PointerEventInit) { super(type, init); this.pointerType = init.pointerType!; }
  });
  window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener: noop, removeEventListener: noop, addListener: noop, removeListener: noop, onchange: null, dispatchEvent: () => false })) as never;
  window.scrollTo = noop as never;
  Element.prototype.scrollIntoView = noop;
  Object.assign(SVGElement.prototype, { getTotalLength: () => 100, getPointAtLength: (x: number) => ({ x, y: 0 }), getScreenCTM: () => ({ a: 1, e: 0, f: 0 }) }); // jsdom has none; the Flow map (T848: the opening view) measures by them
  (Element.prototype as unknown as { getAnimations: () => [] }).getAnimations = () => [];
  host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  render = node => act(async () => root.render(node));
  close = async () => { await act(async () => root.unmount()); host.remove(); };
});
afterEach(async () => { await close(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
let render: (node: never) => Promise<void>;
const wait = (ms: number) => act(async () => { await new Promise(r => setTimeout(r, ms)); });
const fire = (el: Element, event: Event) => act(async () => { el.dispatchEvent(event); });
const click = (el: Element, x = 182, y = 312) => fire(el, new MouseEvent('click', { clientX: x, clientY: y, bubbles: true, cancelable: true }));
const press = (el: Element, key: string, more = {}) => fire(el, new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...more }));

describe('the card held open on the map', () => {
  const board = {
    project: { name: 'sample' }, next: [], inReview: [card('T8'), card('T9')],
    progress: { started: [], members: {}, stages: { T8: { stage: 'review', who: 'eng1' }, T9: { stage: 'review', who: 'eng2' } } },
  } as unknown as BoardState;
  let open: ReturnType<typeof vi.fn>, size: number;
  beforeEach(async () => {
    open = vi.fn();
    vi.stubGlobal('fetch', async () => { throw Error('offline'); });
    vi.stubGlobal('requestAnimationFrame', (draw: (now: number) => void) => setTimeout(() => draw(performance.now()), 8));
    vi.stubGlobal('cancelAnimationFrame', (id: number) => clearTimeout(id));
    size = 14;
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const id = this.closest('[data-chip]')?.getAttribute('data-chip');
      return id === 'T8' ? new DOMRect(175, 300, size, 24) : id === 'T9' ? new DOMRect(197, 300, size, 24) : new DOMRect(0, 100, 390, 700);
    });
    (SVGElement.prototype as unknown as { getScreenCTM: () => object }).getScreenCTM = () => ({ a: 1, e: 0, f: 100 });
    const m = { deployGo: noop, cut: null } as unknown as ShapeValue['m'];
    await render(createElement(TrackOpenContext.Provider, { value: { opened: null, keyOf: () => undefined, opens: t => t.id === 'T8' } },
      createElement(ShapeContext.Provider, { value: { state: board, m, open } as unknown as ShapeValue }, createElement(AgentsContext.Provider, { value: [] },
        createElement(Flow, { state: board, phone: true })))) as never);
    await wait(20);
  });
  const face = () => document.querySelector<HTMLElement>('[data-flow-pinned]')!;
  const car = (i = 0) => host.querySelectorAll('.lane-chip .car')[i];
  const chip = () => host.querySelector<SVGGElement>('.lane-chip [data-chip="T8"]')!;
  const view = () => host.querySelector('.flow-map > svg > g')!.getAttribute('transform');

  it('a tap on it opens the card\'s details, once, and puts it away', async () => {
    await click(car());
    expect(face().textContent).toContain('Card T8');
    expect([face().getAttribute('role'), face().getAttribute('aria-label')]).toEqual(['button', 'T8: Card T8. Open its details']);
    expect(open).not.toHaveBeenCalled();
    await click(face(), 182, 360);
    expect(open.mock.calls).toEqual([[{ kind: 'card', id: 'T8' }, true]]);
    expect(face()).toBeNull();
  });

  it('is no button where the board has no details for the card', async () => {
    await click(car(1), 204);
    expect(face().dataset.flowPinned).toBe('T9');
    expect([face().getAttribute('role'), face().hasAttribute('tabindex')]).toEqual(['tooltip', false]);
  });

  it('by the keyboard: Enter on the chip goes to it, Escape back to the chip, Enter on it opens the details', async () => {
    await act(async () => { host.querySelector('.flow-map > svg')!.dispatchEvent(new KeyboardEvent('keydown', { key: '+', bubbles: true })); });
    await wait(450);
    const matches = Element.prototype.matches; // jsdom's :focus-visible is false once anything was clicked
    vi.spyOn(Element.prototype, 'matches').mockImplementation(function (this: Element, s: string) { return s === ':focus-visible' ? this === document.activeElement : matches.call(this, s); });
    await act(async () => chip().focus());
    await press(chip(), 'Enter');
    expect(document.activeElement).toBe(face());
    await press(face(), 'Enter', { repeat: true }); // the key still down from the chip
    expect([!!face(), open.mock.calls.length]).toEqual([true, 0]);
    await press(face(), 'Escape');
    expect(face()).toBeNull();
    expect(document.activeElement).toBe(chip());
    await press(chip(), 'Enter');
    await press(face(), 'Enter');
    expect(open.mock.calls).toEqual([[{ kind: 'card', id: 'T8' }, true]]);
  });

  it('a drag, a pinch and Ctrl and the wheel on it move the map, and open nothing', async () => {
    const pointer = (el: Element, type: string, x: number, y: number) => fire(el, new PointerEvent(type, { clientX: x, clientY: y, pointerType: 'touch', bubbles: true, cancelable: true }));
    const touch = async (el: Element, type: string, points: number[][]) => {
      const e = new Event(type, { bubbles: true, cancelable: true });
      Object.defineProperty(e, 'touches', { value: points.map(([clientX, clientY]) => ({ clientX, clientY })) });
      await fire(el, e);
      return e.defaultPrevented;
    };
    await act(async () => { host.querySelector('.flow-map > svg')!.dispatchEvent(new KeyboardEvent('keydown', { key: '+', bubbles: true })); });
    await wait(450);
    const held = async () => { await wait(300); await click(car()); return face(); };
    let el = await held(), was = view();
    // the finger's events go on to the face it was put down on, though the map's first move takes that off the page
    await pointer(el, 'pointerdown', 182, 360); await pointer(el, 'pointermove', 200, 380); await pointer(el, 'pointermove', 220, 400);
    await wait(30);
    const early = view();
    await pointer(el, 'pointermove', 240, 430); await pointer(document.body, 'pointerup', 240, 430);
    await wait(30);
    expect(face()).toBeNull();
    expect(early).not.toBe(was);
    expect(view()).not.toBe(early);
    el = await held(); was = view();
    await touch(el, 'touchstart', [[160, 360]]);
    await touch(el, 'touchstart', [[160, 360], [200, 360]]);
    expect(await touch(el, 'touchmove', [[140, 360], [220, 360]])).toBe(true);
    await wait(30);
    await touch(el, 'touchend', []);
    expect([view() === was, face()]).toEqual([false, null]);
    el = await held(); was = view();
    const wheel = new WheelEvent('wheel', { deltaY: -20, ctrlKey: true, clientX: 182, clientY: 360, bubbles: true, cancelable: true });
    await fire(el, wheel);
    await wait(30);
    expect([wheel.defaultPrevented, view() === was, face()]).toEqual([true, false, null]);
    expect(open).not.toHaveBeenCalled();
  });
});

describe('a card whose member has left, on the whole board', () => {
  let under: string | undefined; // the card where the tests tap
  /** The ideas sample; T522's member, eng1, is gone from it. */
  async function show(change: (state: any) => void = noop) {
    vi.stubGlobal('fetch', async () => new Response('{}', { status: 500 }));
    localStorage.clear();
    under = undefined;
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const id = this.closest('[data-chip]')?.getAttribute('data-chip');
      return !id ? new DOMRect(0, 100, 1440, 700) : id === under ? new DOMRect(175, 300, 14, 24) : new DOMRect(-900, -900, 14, 24);
    });
    const match = window.matchMedia; // Reduce Motion: every card is at its place at once
    window.matchMedia = q => ({ ...match(q), matches: q.includes('reduce') });
    Object.assign(SVGElement.prototype, { getTotalLength: () => 1000 }); // a lane long enough that a card on it is off its faded ends
    const { Ly1Board } = await import('../board/src/ly1/Board') as unknown as { Ly1Board: (p: object) => never };
    const state = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '../board/e2e/fixture/ideas.json'), 'utf8'));
    state.work.people = state.work.people.filter((p: { who: string }) => p.who !== 'eng1');
    change(state);
    const api = new Proxy({ switching: null } as Record<string, unknown>, { get: (t, k) => (k in t ? t[k as string] : async () => ({})) });
    const draw = () => render(createElement(Ly1Board, { board: api, state: { ...state }, live: null, dark: false, onTheme: noop, updated: false }) as never);
    await draw();
    await wait(20);
    return { state, draw };
  }
  /** Holds the card open on the map, and presses its face. */
  async function openCard(id: string) {
    under = id;
    await click(document.querySelector(`[data-chip="${id}"]`)!.closest('.lane-chip, .train')!.querySelector('.car')!);
    await click(document.querySelector('[data-flow-pinned]')!);
  }
  const dialog = () => document.querySelector('[role="dialog"][aria-modal="true"]');

  it('opens from the map, with why it stopped', async () => {
    await show(s => { s.waiting = { eng1: { kind: 'blocked', text: 'needs a key', at: '2026-12-07T14:48:00.000Z' } }; });
    expect(dialog()).toBeNull();
    await openCard('T522');
    expect(dialog()!.textContent).toContain('Show the dry input');
    expect(dialog()!.textContent).toContain('Stopped');
    expect(dialog()!.querySelector('[data-stopped] > p')!.textContent).toBe('eng1 blocked · needs a key');
    expect(dialog()!.querySelector('[data-stopped]')!.textContent).toContain('T522');
  });

  it('one that isn\'t stopped has no stopped box, and says when it has left the map', async () => {
    const { state, draw } = await show();
    await openCard('T522');
    expect(dialog()!.textContent).toContain('Started');
    expect(dialog()!.querySelector('[data-stopped]')).toBeNull();
    state.progress = { ...state.progress, started: state.progress.started.filter((c: { id: string }) => c.id !== 'T522') };
    await draw();
    expect(dialog()!.textContent).toContain('This card has left Build and Deploy.');
  });

  it('a card whose member is here still opens the member\'s dialog, on that card', async () => {
    await show(s => { s.waiting = {}; s.progress.stages.T516.checks = { state: 'failed' }; });
    await openCard('T516');
    expect(dialog()!.textContent).toContain('eng3');
    expect(dialog()!.querySelector('[data-stopped]')?.textContent).toContain('PR checks failed');
  });

  it.each([['being built', 'T516', 'Faster level load'], ['in review', 'T514', '']])('a stuck card whose member is now on another opens as itself: %s', async (_, id, title) => {
    await show(s => {
      const who = s.progress.stages[id].who;
      s.waiting = {}; s.progress.members[who] = ['T900']; s.progress.stages[id].checks = { state: 'failed' };
      s.work.people.find((p: { who: string }) => p.who === who).now = 'T900: Another card';
      under = id; // where it is as the map first draws: a chip off the canvas can't be tapped
    });
    await openCard(id);
    expect(dialog()!.textContent).toContain(id);
    expect(dialog()!.textContent).toContain(title);
    expect(dialog()!.textContent).not.toContain('Another card');
    expect(dialog()!.querySelector('[data-stopped]')?.textContent).toContain('PR checks failed');
  });
});
