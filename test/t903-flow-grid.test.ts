// @vitest-environment jsdom
// T903: the Flow map's grid goes with the map under a pan and a zoom, fills the canvas at every view, and its dots keep
// their size and never crowd.
import { act, createElement } from '../board/node_modules/react';
import { createRoot, type Root } from '../board/node_modules/react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { gridAt, least, type View } from '../board/src/flow/camera';
import { Flow } from '../board/src/flow/Flow';
import { layout, PITCH, snap } from '../board/src/flow/layout';
import { ShapeContext, type ShapeValue } from '../board/src/ly1/shape/context';
import type { BoardState } from '../core/types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** How far `at` is from the nearest of the dots, `gap` apart, one of them at `from`. */
const off = (at: number, from: number, gap: number) => { const n = (at - from) / gap; return Math.abs(n - Math.round(n)) * gap; };

describe('the grid\'s sums', () => {
  // pixels to a viewBox unit: the phone's, the computer's at 1440, a map of the whole field there
  const units = [1, 1440 / 1560, 1440 / 3000];

  it('thins to every second, fourth or eighth step of the snap grid, as little as keeps the dots 12 px apart', () => {
    const steps = (unit: number) => [.3, .48, .6, 1, 1.7, 4].map(scale => gridAt({ x: 0, y: 0, scale }, unit).gap / scale / PITCH);
    expect(steps(1).map(n => +n.toFixed(6))).toEqual([4, 2, 2, 1, 1, 1]);
    for (const unit of units) for (let scale = .3; scale <= 4; scale *= 1.01) {
      const { gap } = gridAt({ x: 0, y: 0, scale }, unit), px = gap * unit, n = gap / scale / PITCH;
      expect(px).toBeGreaterThanOrEqual(12);
      expect(Math.log2(n)).toBeCloseTo(Math.round(Math.log2(n)), 9);
      if (n > 1.5) expect(px, 'thinner than it needs to be').toBeLessThan(24);
    }
  });

  it('has a dot under every spot a station snaps to, wherever the map is', () => {
    const spots = [[104, 104], [499, 331], [1290, 777], [2904, 1608]].map(([x, y]) => snap([x, y], []));
    for (const unit of units) for (const v of [{ x: 0, y: 0, scale: 1 }, { x: -9000, y: 4321, scale: 4 }, { x: 612.5, y: -88.25, scale: 1.37 }]) {
      const { gap, x, y } = gridAt(v, unit);
      if (gap / v.scale > PITCH * 1.5) continue; // thinned
      for (const [sx, sy] of spots) {
        expect(off(sx * v.scale + v.x, x, gap)).toBeLessThan(1e-6);
        expect(off(sy * v.scale + v.y, y, gap)).toBeLessThan(1e-6);
      }
    }
  });
});

describe('the Flow map\'s grid', () => {
  const at = '2026-12-23T10:00:00.000Z';
  const state = { project: { name: 'x' }, next: [], recordedAt: at, progress: { started: [], stages: {}, members: {} }, holders: {}, pmLog: [], landing: null } as unknown as BoardState;
  let host: HTMLElement, root: Root, resized: (() => void)[], box: DOMRect, lens: { a: number; e: number; f: number };
  beforeEach(() => {
    resized = [];
    window.matchMedia = (q => ({ matches: true, media: q, addEventListener() {}, removeEventListener() {} })) as never; // Reduce Motion: at once
    vi.stubGlobal('ResizeObserver', class { constructor(read: () => void) { resized.push(read); } observe() {} disconnect() {} });
    vi.stubGlobal('fetch', async () => { throw Error('offline'); });
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(() => box);
    Object.assign(SVGElement.prototype, { getScreenCTM: () => lens, getTotalLength: () => 100, getPointAtLength: (x: number) => ({ x, y: 0 }) });
    host = document.createElement('div'); document.body.append(host); root = createRoot(host);
  });
  afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  async function open(phone: boolean) {
    // the computer's map is fitted in the middle of its canvas: there's canvas above and beside it
    box = phone ? new DOMRect(0, 60, 390, 784) : new DOMRect(0, 100, 1440, 800);
    lens = phone ? { a: 1, e: 0, f: 60 } : { a: .9, e: 18, f: 221 };
    await act(async () => root.render(createElement(ShapeContext.Provider, { value: { state, m: {}, open: () => {} } as unknown as ShapeValue }, createElement(Flow, { state, phone, visible: true }))));
  }
  const svg = () => host.querySelector('.flow-map > svg')!;
  const numbers = (text: string | null) => text!.match(/-?[\d.]+(?:e-?\d+)?/g)!.map(Number);
  const view = (): View => { const [x, y, scale] = numbers(svg().querySelector('g')!.getAttribute('transform')); return { x, y, scale }; };
  const key = (key: string) => act(async () => { svg().dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })); });
  /** As drawn, in the window's pixels. */
  function drawn() {
    const of = (part: string, name: string) => +svg().querySelector(part)!.getAttribute(name)!, { a, e, f } = lens;
    const [tx, ty] = numbers(svg().querySelector('#flow-grid')!.getAttribute('patternTransform')), c = '#flow-grid circle';
    return {
      gap: of('#flow-grid', 'width') * a, tall: of('#flow-grid', 'height') * a, r: of(c, 'r') * a, dot: [e + (tx + of(c, 'cx')) * a, f + (ty + of(c, 'cy')) * a],
      left: e + of('.flow-grid', 'x') * a, top: f + of('.flow-grid', 'y') * a, right: e + (of('.flow-grid', 'x') + of('.flow-grid', 'width')) * a, bottom: f + (of('.flow-grid', 'y') + of('.flow-grid', 'height')) * a,
    };
  }
  /** The grid fills the canvas, its dots under the map's spots, their size and their distance on the screen as they should be. */
  function right(what: string) {
    const g = drawn(), v = view();
    expect(g.left <= box.left && g.top <= box.top && g.right >= box.right && g.bottom >= box.bottom, `${what}: fills the canvas`).toBe(true);
    expect(g.r, what).toBeCloseTo(1);
    expect(g.gap).toBe(g.tall);
    expect(g.gap, what).toBeGreaterThanOrEqual(12);
    const spot = [lens.e + (v.x + 104 * v.scale) * lens.a, lens.f + (v.y + 104 * v.scale) * lens.a], fine = PITCH * v.scale * lens.a;
    spot.forEach((s, i) => expect(off(s, g.dot[i], fine), `${what}: under the map's spots`).toBeLessThan(1e-6));
    return g;
  }

  for (const phone of [true, false]) it(`fills the ${phone ? 'phone' : 'computer'}'s canvas and stays on the map at the least scale, 1 and the most, panned far each way`, async () => {
    await open(phone);
    right('at first');
    const min = least(phone, { left: 0, right: 0, top: 0, bottom: box.height / lens.a });
    for (const [presses, scale] of [['-', min], ['Home', 1], ['++++', 4]] as const) {
      if (presses === 'Home') await key(presses); else for (const k of presses) await key(k);
      expect(view().scale).toBeCloseTo(scale);
      right(`at ${scale}`);
      for (const arrow of ['ArrowLeft', 'ArrowUp', 'ArrowRight', 'ArrowDown']) {
        const from = view();
        for (let i = 0; i < 60; i++) await key(arrow);
        expect(view()).not.toEqual(from);
        right(`at ${scale}, far ${arrow}`);
      }
    }
  });

  it('goes with the map: a zoom out thins it, the dots as large', async () => {
    await open(true);
    expect(drawn().gap).toBeCloseTo(16);
    await key('-');
    expect(drawn().gap).toBeCloseTo(32 * view().scale);
    expect(view().scale).toBeLessThan(.6);
    for (const k of 'Home,+,+,+'.split(',')) await key(k);
    expect(drawn().gap).toBeCloseTo(64);
  });

  it('fills a canvas that grows under a view that stays', async () => {
    await open(false);
    box = new DOMRect(0, 100, 1440, 1100);
    lens = { ...lens, f: 371 };
    await act(async () => resized.forEach(read => read()));
    right('taller');
  });
});
