// @vitest-environment jsdom
// T823: the Flow map pans and zooms like a whiteboard: it stays where it is let go, the point under the pointer stays
// under it, detail comes with the scale, and a station's panel opens on a click at any scale.
import { act, createElement } from '../board/node_modules/react';
import { createRoot, type Root } from '../board/node_modules/react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bound, detail, isWhole, least, levelOf, step, zoomAt, type Room, type View } from '../board/src/flow/camera';
import { Flow } from '../board/src/flow/Flow';
import { branch, details, detailsWidth, lane, layout, maxLanes, nameWidth } from '../board/src/flow/layout';
import { ShapeContext, type ShapeValue } from '../board/src/ly1/shape/context';
import type { BoardState } from '../core/types';

const under = (v: View, [x, y]: readonly number[]) => [(x - v.x) / v.scale, (y - v.y) / v.scale];
const desk: Room = { left: 0, right: 1560, top: 0, bottom: 620, above: 0, below: 0 };
const hand: Room = { left: 0, right: 390, top: 20, bottom: 650, above: 100, below: 700 };

describe('the camera\'s sums', () => {
  it('zooms about a point: what is under it stays under it, in and out', () => {
    let v: View = { x: -120, y: 40, scale: 1.3 };
    const at = [700, 210] as const, map = under(v, at);
    for (const scale of [1.31, 2, 4, 2.2, .7]) {
      v = zoomAt(v, at, scale);
      under(v, at).forEach((n, i) => expect(n).toBeCloseTo(map[i], 6));
    }
  });

  it('keeps the middle of the screen over the map, however far it is dragged, at every scale', () => {
    for (const [phone, room] of [[false, desk], [true, hand]] as const) for (const scale of [.6, 1, 1.2, 2, 4])
      for (const [x, y] of [[9e4, 9e4], [-9e4, -9e4], [9e4, -9e4]]) {
        const [mx, my] = under(bound({ x, y, scale }, phone, room), [(room.left + room.right) / 2, (room.top + room.bottom) / 2]);
        const { width, height } = layout(phone);
        expect(mx >= 0 && mx <= width, `${phone} ${scale}: ${mx} across`).toBe(true);
        // the phone's full map may show less than the page can: its own page scrolls as far
        if (scale > 1) expect(my >= 0 && my <= height, `${phone} ${scale}: ${my} down`).toBe(true);
      }
    const inside = { x: -300, y: -200, scale: 2 };
    expect(bound(inside, false, desk)).toEqual(inside);
  });

  it('gives the phone\'s full map back exactly at 1: no way aside, and only as far up and down as the page scrolls', () => {
    expect(bound({ x: 200, y: 900, scale: 1 }, true, hand)).toEqual({ x: 0, y: 100, scale: 1 });
    expect(bound({ x: -200, y: -900, scale: 1 }, true, hand)).toEqual({ x: 0, y: -700, scale: 1 });
    // and nothing jumps on the way there
    const near = bound({ x: 200, y: 900, scale: 1.001 }, true, hand);
    expect(Math.abs(near.x)).toBeLessThan(2);
    expect(Math.abs(near.y - 100)).toBeLessThan(2);
  });

  it('steps the buttons through the full map, from the least to the most, and fits the phone\'s whole map at the least', () => {
    const walk = (from: number, way: number, min: number) => { const seen = [from]; for (let s = step(from, way, min); s !== seen.at(-1); s = step(s, way, min)) seen.push(s); return seen; };
    expect(walk(.6, 1, .6)).toEqual([.6, 1, 1.7, 2.8, 4]);
    expect(walk(4, -1, .6)).toEqual([4, 2.8, 1.7, 1, .6]);
    expect(step(2.13, 1, .6)).toBe(2.8);
    expect(step(2.13, -1, .6)).toBe(1.7);
    expect(least(false, desk)).toBe(.6);
    expect(least(true, hand) * layout(true).height).toBeCloseTo(630);
  });

  it('fades detail in by scale alone, smoothly: chips about 1.4, names from 1.5, card details about 2.4', () => {
    expect(detail(1)).toEqual({ items: 0, names: 0, detail: 0 });
    expect(detail(1.4).items).toBeCloseTo(.5);
    expect(detail(1.5).names).toBe(0);
    expect(detail(2)).toEqual({ items: 1, names: 1, detail: 0 });
    expect(detail(2.4).detail).toBeCloseTo(.5);
    expect(detail(4)).toEqual({ items: 1, names: 1, detail: 1 });
    for (let s = .6, last = detail(s); s < 4; s += .01) {
      const now = detail(s);
      for (const k of ['items', 'names', 'detail'] as const) {
        expect(now[k]).toBeGreaterThanOrEqual(last[k]);
        expect(now[k] - last[k], `${k} pops at ${s}`).toBeLessThan(.06); // a hundredth of the scale
      }
      last = now;
    }
    expect([.6, 1.39, 1.4, 2.39, 2.4, 4].map(levelOf)).toEqual([0, 0, 1, 1, 2, 2]);
  });
});

describe('a card\'s details on its lane', () => {
  it('cuts the title to the room, the time alone where a few letters don\'t fit, nothing where it doesn\'t either', () => {
    expect(details('12m', 'Compare board layouts', 200)).toBe('12m · Compare board layouts');
    expect(details('12m', 'Compare board layouts', 60)).toBe('12m · Compare boa…');
    expect(details('12m', 'Compare board layouts', 30)).toBe('12m');
    expect(details('12m', 'Compare board layouts', 8)).toBe('');
    expect(details('', 'Compare board layouts', 60)).toBe('Compare board lay…');
  });

  it('stays on its lane\'s straight run, clear of the next lane\'s', () => {
    const title = 'A long title that never fits its lane whole, whatever the lane';
    for (const phone of [false, true]) for (const i of [2, 3, 4]) for (let n = 1; n <= maxLanes(phone); n++) {
      const lanes = Array.from({ length: n }, (_, j) => lane(phone, i, j, n));
      const across = lanes.map(l => l.at[phone ? 0 : 1]);
      lanes.forEach((l, j) => {
        const end = 16 + (l.inline ? nameWidth('eng10') : 0), text = details('12h 34m', title, l.room - end);
        if (!text) return;
        expect(end + detailsWidth(text), `${phone} ${i}: ${j} of ${n}`).toBeLessThanOrEqual(l.room);
        if (j) expect(Math.abs(across[j] - across[j - 1])).toBeGreaterThanOrEqual(11);
      });
    }
  });

  it('ends before the next lane out bends in over it', () => {
    // along and across the lane, whichever way the map runs
    const points = (d: string, phone: boolean) => [...d.matchAll(/(-?[\d.]+)[ ,](-?[\d.]+)/g)].map(m => phone ? [+m[2], +m[1]] : [+m[1], +m[2]]);
    const gap = (d: string, phone: boolean, from: number, to: number, across: number) => {
      const line = points(d, phone);
      let least = Infinity;
      for (let i = 1; i < line.length; i++) for (let u = 0; u <= 1; u += .01) {
        const [a, o] = [0, 1].map(k => line[i - 1][k] + (line[i][k] - line[i - 1][k]) * u);
        least = Math.min(least, Math.hypot(Math.max(from - a, 0, a - to), Math.max(Math.abs(o - across) - 5, 0)));
      }
      return least;
    };
    for (const phone of [false, true]) for (let n = 2; n <= 6; n++) for (let j = 0; j < n; j++) for (const next of [j - 1, j + 1]) {
      if (next < 0 || next >= n) continue;
      for (const i of [2, 3, 4]) {
        const l = lane(phone, i, j, n), [along, across] = phone ? [l.at[1], l.at[0]] : l.at;
        if (l.room > 16) expect(gap(lane(phone, i, next, n).d, phone, along, along + l.room, across), `${phone} ${i}: ${j} of ${n}`).toBeGreaterThan(1.5);
      }
      const b = branch(phone, j, n), middle = phone ? 319 : 504, across = (phone ? 86 : 152) + b.offset;
      expect(gap(branch(phone, next, n).d, phone, middle - b.half, middle + b.half, across), `${phone} Building: ${j} of ${n}`).toBeGreaterThan(1.5);
    }
  });
});

// The whole view, laid out by hand: a unit of the map is a pixel, the map's top is at 100.
(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement, root: Root;
const at = '2026-12-21T12:00:00Z', card = (id: string) => ({ id, text: 'Card ' + id, at });
const state = {
  project: { name: 'sample' }, next: Array.from({ length: 3 }, (_, i) => card('T' + (i + 1))), inReview: [card('T9')],
  progress: { started: [], members: {}, stages: { T9: { stage: 'review', who: 'eng1' } } },
} as unknown as BoardState;
beforeEach(() => {
  window.matchMedia = (q => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} })) as never;
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.stubGlobal('fetch', async () => { throw Error('offline'); });
  vi.stubGlobal('innerHeight', 900);
  vi.stubGlobal('scrollTo', () => {});
  // jsdom's own frames count from another start than performance.now(), a browser's from the same; it has no PointerEvent
  vi.stubGlobal('requestAnimationFrame', (draw: (now: number) => void) => setTimeout(() => draw(performance.now()), 8));
  vi.stubGlobal('cancelAnimationFrame', (id: number) => clearTimeout(id));
  vi.stubGlobal('PointerEvent', class extends MouseEvent {
    pointerId: number; isPrimary: boolean; pointerType: string;
    constructor(type: string, init: PointerEventInit) {
      super(type, init);
      this.pointerId = init.pointerId!; this.isPrimary = init.isPrimary!; this.pointerType = init.pointerType!;
    }
  });
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
const wait = (ms: number) => act(async () => { await new Promise(r => setTimeout(r, ms)); });
async function open(phone = false) {
  const { width, height } = layout(phone);
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    if (this.classList.contains('flow-bar')) return new DOMRect(0, 52, width, 48);
    if (this.classList.contains('ring')) {
      const mid = (from: string, size: string) => +this.getAttribute(from)! + +this.getAttribute(size)! / 2;
      const v = view(), x = mid('x', 'width') * v.scale + v.x, y = mid('y', 'height') * v.scale + v.y + 100;
      return new DOMRect(x - 20, y - 20, 40, 40);
    }
    return new DOMRect(0, 100, width, height);
  });
  (SVGElement.prototype as unknown as { getScreenCTM: () => object }).getScreenCTM = () => ({ a: 1, e: 0, f: 100 });
  const m = { deployGo: () => {}, cut: null } as unknown as ShapeValue['m'];
  await act(async () => root.render(createElement(ShapeContext.Provider, { value: { state, m, open: () => {} } as unknown as ShapeValue },
    createElement(Flow, { state, phone, visible: true }))));
  await wait(20);
}
const svg = () => host.querySelector<SVGSVGElement>('.flow-map > svg')!;
const view = (): View => {
  const [x, y, scale] = (host.querySelector('.flow-map > svg > g')?.getAttribute('transform') ?? '0 0 1').match(/-?[\d.]+(?:e-?\d+)?/g)!.map(Number);
  return { x, y, scale };
};
const pointer = (type: string, x: number, y: number, pointerType = 'mouse') => act(async () => {
  svg().dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y, pointerId: 1, isPrimary: true, pointerType, bubbles: true, cancelable: true }));
});
const wheel = async (x: number, y: number, init: WheelEventInit, target: Element = svg()) => {
  const e = new WheelEvent('wheel', { clientX: x, clientY: y, bubbles: true, cancelable: true, ...init });
  await act(async () => { target.dispatchEvent(e); });
  return e;
};
const touch = (type: string, points: [number, number][]) => act(async () => {
  const e = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(e, 'touches', { value: points.map(([clientX, clientY]) => ({ clientX, clientY })) });
  svg().dispatchEvent(e);
});
const click = (el: Element) => act(async () => { el.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
const button = (name: string) => host.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`)!;
const station = (i: number) => host.querySelector(`[data-station="${i}"]`)!;
const title = () => host.querySelector('.flow-panel h2')?.textContent;

describe('the Flow map', () => {
  it('follows a drag pixel for pixel and stays where it is let go, on the full map and zoomed in', async () => {
    await open();
    for (const zoomed of [false, true]) {
      if (zoomed) { await click(button('Zoom in')); await wait(400); }
      const from = view();
      await pointer('pointerdown', 600, 300);
      await pointer('pointermove', 540, 320);
      await pointer('pointermove', 477, 341);
      await wait(30);
      const held = view();
      expect(held).toEqual({ x: from.x - 123, y: from.y + 41, scale: from.scale });
      await pointer('pointerup', 477, 341);
      await wait(600);
      expect(view()).toEqual(held);
    }
  });

  it('pans on a trackpad swipe, also once it runs fast, and stays', async () => {
    await open();
    for (const [deltaX, deltaY] of [[0, 12], [4, 40], [0, 130]]) await wheel(600, 300, { deltaX, deltaY });
    await wait(30);
    const left = view();
    expect(left).toEqual({ x: -4, y: -182, scale: 1 });
    await wait(600);
    expect(view()).toEqual(left);
  });

  it('zooms on a wheel and a trackpad pinch about the pointer, and keeps the scale it is left at', async () => {
    await open();
    const at = [500, 210], map = under(view(), at);
    const same = () => under(view(), at).forEach((n, i) => expect(n).toBeCloseTo(map[i], 4));
    await wheel(500, 310, { deltaY: -120 });
    await wait(60);
    same(); // on its way too
    await wait(400);
    expect(view().scale).toBeCloseTo(1.25);
    same();
    for (let i = 0; i < 9; i++) await wheel(500, 310, { deltaY: -5, ctrlKey: true });
    await wait(500);
    const left = view();
    expect(left.scale).toBeCloseTo(1.25 * Math.exp(.45));
    same();
    await wait(400);
    expect(view()).toEqual(left);
    expect(host.querySelector('.flow-camera')!.textContent).toContain('196%');
    for (let i = 0; i < 30; i++) await wheel(500, 310, { deltaY: -60, ctrlKey: true });
    await wait(250);
    expect(view().scale).toBe(4);
    expect(button('Zoom in').disabled).toBe(true);
  });

  it('steps with the buttons and the keys, and Home shows the whole map', async () => {
    await open();
    await click(button('Zoom in')); await click(button('Zoom in'));
    await wait(450);
    expect(view().scale).toBe(2.8);
    expect(host.querySelector('.flow-map')!.getAttribute('data-level')).toBe('2');
    await act(async () => { svg().dispatchEvent(new KeyboardEvent('keydown', { key: '-', bubbles: true })); });
    await wait(450);
    expect(view().scale).toBe(1.7);
    await click(button('Home'));
    await wait(500);
    expect(isWhole(view())).toBe(true);
  });

  it('opens a station\'s panel on a click at any scale and closes it, the camera still throughout', async () => {
    await open();
    for (const scale of [1, 1.7, 2.8, 4]) {
      expect(view().scale).toBe(scale);
      const before = view();
      await click(station(2));
      expect(title()).toBe('Review');
      await click(station(0));
      expect(title()).toBe('Queued');
      expect(host.querySelectorAll('.flow-panel article').length).toBe(3);
      await click(button('Close details'));
      expect(host.querySelector('.flow-panel')).toBeNull();
      expect(document.activeElement).toBe(station(0));
      await wait(100);
      expect(view()).toEqual(before);
      if (scale < 4) { await click(button('Zoom in')); await wait(400); }
    }
    // empty map: nothing
    await click(svg());
    expect(host.querySelector('.flow-panel')).toBeNull();
  });

  it('puts the panel on the side its station isn\'t, and takes no click that ends a drag', async () => {
    await open();
    await click(station(4));
    expect(host.querySelector('.flow-panel')!.hasAttribute('data-left')).toBe(true);
    await click(station(0));
    expect(host.querySelector('.flow-panel')!.hasAttribute('data-left')).toBe(false);
    await click(button('Close details'));
    await pointer('pointerdown', 104, 412); await pointer('pointermove', 160, 420); await pointer('pointerup', 160, 420);
    await click(station(0));
    expect(host.querySelector('.flow-panel')).toBeNull();
    await wait(300);
    await click(station(0));
    expect(title()).toBe('Queued');
  });

  it('leaves the map and the page alone while a wheel is over the panel (T807)', async () => {
    await open();
    await click(station(0));
    const before = view(), body = host.querySelector('.flow-panel-body')!;
    Object.defineProperty(body, 'scrollHeight', { value: 900 }); Object.defineProperty(body, 'clientHeight', { value: 300 });
    expect((await wheel(1400, 300, { deltaY: 120 }, body)).defaultPrevented).toBe(false); // the list's own scroll
    body.scrollTop = 600;
    expect((await wheel(1400, 300, { deltaY: 120 }, body)).defaultPrevented).toBe(true); // at its end: nor the page
    await wait(300);
    expect(view()).toEqual(before);
  });

  it('on the phone: the full map is the page\'s to scroll; a pinch zooms about its middle, one finger then pans, and stays', async () => {
    await open(true);
    await pointer('pointerdown', 200, 400, 'touch'); await pointer('pointermove', 200, 300, 'touch'); await pointer('pointerup', 200, 300, 'touch');
    expect((await wheel(200, 400, { deltaY: 40 })).defaultPrevented).toBe(false);
    await wait(30);
    expect(isWhole(view())).toBe(true);
    expect(host.querySelector('.flow-map')!.hasAttribute('data-free')).toBe(false);

    const middle = [200, 300], map = under(view(), middle);
    await touch('touchstart', [[170, 400], [230, 400]]);
    for (const d of [40, 50, 63]) {
      await touch('touchmove', [[200 - d, 400], [200 + d, 400]]);
      await wait(20);
      under(view(), middle).forEach((n, i) => expect(n).toBeCloseTo(map[i], 4));
    }
    await touch('touchend', []);
    await wait(400);
    expect(view().scale).toBeCloseTo(2.1);
    under(view(), middle).forEach((n, i) => expect(n).toBeCloseTo(map[i], 4));
    expect(host.querySelector('.flow-map')!.hasAttribute('data-free')).toBe(true);

    const from = view();
    await pointer('pointerdown', 200, 400, 'touch'); await pointer('pointermove', 180, 350, 'touch'); await pointer('pointermove', 171, 322, 'touch');
    await pointer('pointerup', 171, 322, 'touch');
    await wait(400);
    expect(view()).toEqual({ x: from.x - 29, y: from.y - 78, scale: from.scale });
  });

  it('on the phone: a pinch back to about the full map, or past it, gives the finger back to the page, and nothing jumps', async () => {
    vi.stubGlobal('scrollY', 300);
    vi.stubGlobal('scrollTo', ({ top }: ScrollToOptions) => vi.stubGlobal('scrollY', top));
    Object.defineProperty(document.documentElement, 'scrollHeight', { value: 2400, configurable: true });
    await open(true);
    const free = () => host.querySelector('.flow-map')!.hasAttribute('data-free');
    for (const to of [1.03, .8]) {
      await touch('touchstart', [[170, 400], [230, 400]]);
      await touch('touchmove', [[140, 400], [260, 400]]);
      await touch('touchend', []);
      await wait(30);
      expect(view().scale).toBeGreaterThan(1.9);
      expect(free()).toBe(true);
      const span = 30 * to / view().scale;
      await touch('touchstart', [[170, 400], [230, 400]]);
      // the fingers drag it down too: past the full map's place, as far as the page has room above
      await touch('touchmove', [[200 - span, 600], [200 + span, 600]]);
      await wait(30);
      const held = view().y - scrollY;
      await touch('touchend', []);
      await wait(30);
      expect(view().scale).toBeCloseTo(to);
      expect(free()).toBe(false);
      expect(view().y - scrollY).toBeCloseTo(held, 4);
      const left = view();
      await pointer('pointerdown', 200, 400, 'touch'); await pointer('pointermove', 200, 300, 'touch'); await pointer('pointerup', 200, 300, 'touch');
      expect((await wheel(200, 400, { deltaY: 40 })).defaultPrevented).toBe(false);
      await wait(30);
      expect(view()).toEqual(left);
    }
    delete (document.documentElement as { scrollHeight?: number }).scrollHeight;
  });

  it('forgets a press let go off the map, and leaves the browser its own keys', async () => {
    await open();
    await pointer('pointerdown', 600, 300);
    await act(async () => { window.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1, isPrimary: true, pointerType: 'mouse' })); });
    await pointer('pointermove', 500, 300);
    await wait(30);
    expect(isWhole(view())).toBe(true);
    for (const init of [{ key: 'ArrowLeft', altKey: true }, { key: 'ArrowLeft', metaKey: true }, { key: '-', ctrlKey: true }]) {
      const e = new KeyboardEvent('keydown', { ...init, bubbles: true, cancelable: true });
      await act(async () => { station(2).dispatchEvent(e); });
      expect(e.defaultPrevented).toBe(false);
    }
    await wait(300);
    expect(isWhole(view())).toBe(true);
  });

  it('takes Chrome\'s mouse notch for one whatever the page\'s zoom makes of its pixels, and a trackpad\'s pinch and swipe for theirs', async () => {
    await open();
    const roll = async (deltaY: number, wheelDeltaY: number, ctrlKey = false) => {
      const e = new WheelEvent('wheel', { clientX: 500, clientY: 310, deltaY, ctrlKey, bubbles: true, cancelable: true });
      Object.defineProperty(e, 'wheelDeltaY', { value: wheelDeltaY });
      await act(async () => { svg().dispatchEvent(e); });
      await wait(400);
    };
    await roll(-80, 120);
    expect(view().scale).toBeCloseTo(1.25 ** (80 / 120));
    await click(button('Home')); await wait(500);
    await roll(-3, 120, true);
    expect(view().scale).toBeCloseTo(Math.exp(.03));
    // a trackpad's swipe straight down, whose steps make 120s too: a pan
    await click(button('Home')); await wait(500);
    await roll(-40, 120); await roll(-80, 240);
    expect(view().scale).toBe(1);
    expect(view().y).toBeGreaterThan(0);
  });

  it('hides a station\'s chips only once they are off the map themselves, whatever their station does', async () => {
    await open();
    const { width, height } = layout(false);
    const place = (chips: DOMRect) => vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      return this.classList.contains('chips') ? chips : this.classList.contains('ring') ? new DOMRect(100, 20, 40, 40)
        : this.classList.contains('flow-bar') ? new DOMRect(0, 52, width, 48) : new DOMRect(0, 100, width, height);
    });
    const off = async () => { await act(async () => { window.dispatchEvent(new Event('scroll')); }); return station(0).hasAttribute('data-off'); };
    place(new DOMRect(60, 80, 120, 60)); // its ring is above the bar, its chips are half under it
    expect(await off()).toBe(false);
    place(new DOMRect(60, 30, 120, 60));
    expect(await off()).toBe(true);
  });

  it('leaves no lane chip half under the phone\'s bottom edge once still, and flickers none on the way', async () => {
    await open(true);
    await click(button('Zoom in')); await wait(400);
    const { width, height } = layout(true), start = view().y;
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      // 12 of its 24 px past the window's bottom, 900, where the map is now
      return this.matches('.lane-chip .ticket > rect') ? new DOMRect(60, 888 + view().y - start, 56, 24)
        : this.classList.contains('flow-bar') ? new DOMRect(0, 52, width, 48) : new DOMRect(0, 100, width, height);
    });
    const off = () => host.querySelector('.lane-chip')!.hasAttribute('data-off');
    const move = async (dy: number) => { await pointer('pointermove', 200, 400 + dy, 'touch'); await wait(20); return off(); };
    await act(async () => { window.dispatchEvent(new Event('scroll')); });
    expect(off()).toBe(true);
    await pointer('pointerdown', 200, 400, 'touch');
    expect(await move(-8)).toBe(true); // still half under: not in yet
    expect(await move(-40)).toBe(false);
    expect(await move(-4)).toBe(false); // half under again, under the finger: not out yet
    expect(await move(40)).toBe(true);
    expect(await move(-40)).toBe(false);
    expect(await move(-4)).toBe(false);
    await pointer('pointerup', 200, 396, 'touch');
    expect(off()).toBe(true);
  });
});
