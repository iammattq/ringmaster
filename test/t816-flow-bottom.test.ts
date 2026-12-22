// @vitest-environment jsdom
// T816: the Flow map runs down to the board's bottom: the landing line sits in the map, not in a row under it, a gesture
// works in the map above the For you bar, and the bar's coming and going (T813) moves only the full map.
import { readFileSync } from 'node:fs';
import { act, createElement } from '../board/node_modules/react';
import { createRoot, type Root } from '../board/node_modules/react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Flow } from '../board/src/flow/Flow';
import { ShapeContext, type ShapeValue } from '../board/src/ly1/shape/context';
import type { BoardState } from '../core/types';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
const landing = 'Landing paused: freeze until 2026-12-25';
const state = {
  project: { name: 'sample' }, next: [{ id: 'T1', text: 'Card T1', at: '2026-12-21T12:00:00Z' }], inReview: [], landing,
  progress: { started: [], members: {}, stages: {} },
} as unknown as BoardState;
let host: HTMLDivElement, root: Root, resized: () => void, observers: (() => void)[];
/** The map is 1560 by 800 px from 100 down. `cover` px at its bottom are the bar's; the fit is `unit` px a unit. */
let lens = { a: 1, e: 0, f: 100 };
beforeEach(async () => {
  observers = [];
  lens = { a: 1, e: 0, f: 100 };
  window.matchMedia = (q => ({ matches: true, media: q, addEventListener() {}, removeEventListener() {} })) as never; // Reduce Motion: at once
  vi.stubGlobal('ResizeObserver', class { constructor(read: () => void) { observers.push(resized = read); } observe() {} disconnect() {} });
  vi.stubGlobal('fetch', async () => { throw Error('offline'); });
  vi.stubGlobal('innerHeight', 900);
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    return this.classList.contains('flow-bar') ? new DOMRect(0, 52, 1560, 48) : this.classList.contains('chips') ? new DOMRect(700, 850, 60, 30) : new DOMRect(0, 100, 1560, 800);
  });
  (SVGElement.prototype as unknown as { getScreenCTM: () => object }).getScreenCTM = () => lens;
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
  await act(async () => root.render(createElement(ShapeContext.Provider, { value: { state, m: {}, open: () => {} } as unknown as ShapeValue },
    createElement(Flow, { state, phone: false, visible: true }))));
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
const svg = () => host.querySelector<SVGSVGElement>('.flow-map > svg')!;
const view = () => svg().querySelector('g')!.getAttribute('transform')!.match(/-?[\d.]+(?:e-?\d+)?/g)!.map(Number);
/** Where a point of the map is on the screen. */
const seen = ([px, py]: number[]) => { const [x, y, s] = view(); return [lens.e + (x + px * s) * lens.a, lens.f + (y + py * s) * lens.a]; };
const zoomIn = () => act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="Zoom in"]')!.click());
const fire = () => act(async () => resized());

describe('the Flow map\'s bottom', () => {
  it('has the landing line in the map and nothing under it', () => {
    expect(host.querySelector('.flow-map > .flow-landing')!.textContent).toBe(landing);
    expect(host.querySelector('.flow-map')!.nextElementSibling).toBeNull();
    expect(host.querySelector('.rm-flow')!.classList.contains('fab-room')).toBe(false);
  });

  it('shows the whole landing line and gives the map its height to start below', async () => {
    const height = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(54);
    const long = 'Landed T310 · T311 sent back: 2 tests failed (names) · T312 sent back: it conflicts with main';
    const draw = (landing: string) => act(async () => root.render(createElement(ShapeContext.Provider, { value: { state, m: {}, open: () => {} } as unknown as ShapeValue },
      createElement(Flow, { state: { ...state, landing }, phone: false, visible: true }))));
    const map = host.querySelector<HTMLElement>('.flow-map')!;
    await draw(long);
    expect(host.querySelector('.flow-landing')!.textContent).toBe(long);
    expect(map.style.getPropertyValue('--line')).toBe('54px');
    // behind the kanban the line measures nothing: the map keeps its room
    height.mockReturnValue(0);
    await act(async () => observers.forEach(read => read()));
    await draw(long + ' again');
    expect(map.style.getPropertyValue('--line')).toBe('54px');
    await draw('');
    expect(host.querySelector('.flow-landing')).toBeNull();
    expect(map.style.getPropertyValue('--line')).toBe('');
    const flow = readFileSync('board/src/flow/flow.css', 'utf8');
    expect(flow.match(/\.flow-landing [^}]*/g)!.join()).not.toMatch(/line-clamp|ellipsis|overflow:hidden/);
    expect(flow).toContain('padding-block:var(--head) var(--cover)');
  });

  it('zooms about the middle of the map above the bar, and of all of it once the bar is gone', async () => {
    svg().style.paddingBottom = '88px';
    await zoomIn();
    let [, y, s] = view();
    expect(s).toBe(1.7);
    expect(y).toBeCloseTo(356 * (1 - s)); // (800 - 88) / 2
    await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="Home"]')!.click());
    svg().style.paddingBottom = '0px';
    await zoomIn();
    [, y, s] = view();
    expect(y).toBeCloseTo(400 * (1 - s));
  });

  it('keeps a zoomed map where it is on the screen as the bar comes and goes, and lets the full map take its new fit', async () => {
    await fire();
    lens = { a: 1.1, e: -78, f: 60 };
    await fire();
    expect(view()).toEqual([0, 0, 1]);
    await zoomIn();
    const points = [[360, 488], [1464, 344]], before = points.map(seen);
    lens = { a: 1, e: 0, f: 100 };
    await fire();
    points.map(seen).forEach((p, i) => p.forEach((n, k) => expect(n).toBeCloseTo(before[i][k], 6)));
    expect(view()[2]).toBeCloseTo(1.87);
  });

  it('stays within the closest zoom when the bar\'s return makes the fit smaller', async () => {
    lens = { a: 1.1, e: -78, f: 60 };
    await fire();
    for (let i = 0; i < 4; i++) await zoomIn();
    expect(view()[2]).toBe(4);
    lens = { a: 1, e: 0, f: 100 };
    await fire();
    expect(view()[2]).toBe(4);
  });

  it('shows chips beside the bar: only the window\'s bottom hides them', async () => {
    svg().style.paddingBottom = '88px';
    const off = async () => { await act(async () => { window.dispatchEvent(new Event('scroll')); }); return host.querySelector('[data-station="0"]')!.hasAttribute('data-off'); };
    expect(await off()).toBe(false);
    vi.stubGlobal('innerHeight', 840);
    expect(await off()).toBe(true);
  });

  it('on the phone, fades a lane\'s chip under the For you bar, not beside it, and shows it once the bar is gone', async () => {
    await act(async () => root.unmount());
    observers = [];
    host.innerHTML = '<div data-shape><div id="map"></div><div class="fy-floating"><button class="fy-bar"></button></div></div>';
    root = createRoot(host.querySelector('#map')!);
    const busy = { ...state, inReview: [{ id: 'T2', text: 'Card T2' }], progress: { started: [], members: {}, stages: { T2: { stage: 'review', since: '2026-12-21T12:00:00Z' } } } } as unknown as BoardState;
    let left = 60, top = 830, wide = 136;
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      return this.matches('.lane-chip .ticket > rect') ? new DOMRect(left, top, 40, 24) : this.classList.contains('fy-bar') ? new DOMRect(16, 824, wide, 48)
        : this.classList.contains('flow-bar') ? new DOMRect(0, 52, 390, 48) : new DOMRect(0, 100, 390, 800);
    });
    await act(async () => root.render(createElement(ShapeContext.Provider, { value: { state: busy, m: {}, open: () => {} } as unknown as ShapeValue },
      createElement(Flow, { state: busy, phone: true, visible: true }))));
    const off = () => host.querySelector('.lane-chip')!.hasAttribute('data-off');
    const bar = host.querySelector('.fy-floating')!;
    expect(off()).toBe(true);
    await act(async () => { bar.setAttribute('data-gone', ''); });
    expect(off()).toBe(false);
    await act(async () => { bar.removeAttribute('data-gone'); });
    expect(off()).toBe(true);
    left = 200;
    await act(async () => { window.dispatchEvent(new Event('scroll')); });
    expect(off()).toBe(false);
    // the bar widens as it opens and narrows as it closes
    const sized = () => act(async () => observers.forEach(read => read()));
    wide = 358;
    await sized();
    expect(off()).toBe(true);
    wide = 136;
    await sized();
    expect(off()).toBe(false);
    // beside the bar, but partly past the window's bottom
    top = 885;
    await act(async () => { window.dispatchEvent(new Event('scroll')); });
    expect(off()).toBe(true);
  });

  it('keeps room for the bar only while it is there, and none of it is the kanban\'s', () => {
    const flow = readFileSync('board/src/flow/flow.css', 'utf8'), board = readFileSync('board/src/ly1/board.css', 'utf8');
    expect(flow).toContain('.rmb:has(.fy-floating:not([data-gone])) .rm-flow { --cover:var(--float) }');
    // the strip is the bar's own height and gap (board.css): 64 and 48 px high, 1.5rem up, 4 px more on the phone
    expect(board).toContain('--fy-bottom: calc(1.5rem + var(--safe-bottom, 0px)); --fy-barh: 64px;');
    expect(flow).toContain('--float:calc(64px + 1.5rem + var(--safe-bottom,0px))');
    expect(board).toContain('--fy-bottom: calc(1.5rem + 4px + var(--safe-bottom, 0px)); --fy-barh: 48px;');
    expect(flow).toContain('--float:calc(48px + 1.5rem + 4px + var(--safe-bottom,0px))');
    expect(board).toContain('.rmb .fab-room { padding-bottom: calc(56px + 1.5rem + var(--safe-bottom) + var(--spacing-sm)); }');
  });
});
