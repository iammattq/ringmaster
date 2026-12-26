// @vitest-environment jsdom
// T823: the Flow map pans and zooms like a whiteboard: it stays where it is let go, the point under the pointer stays
// under it, detail comes with the scale, and a station's panel opens on a click at any scale.
import { act, createElement } from '../board/node_modules/react';
import { createRoot, type Root } from '../board/node_modules/react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bound, detail, fitted, isWhole, least, levelOf, step, zoomAt, type Room, type View } from '../board/src/flow/camera';
import { Flow } from '../board/src/flow/Flow';
import { branch, lane, layout, maxLanes, nameWidth, timeWidth } from '../board/src/flow/layout';
import { ShapeContext, type ShapeValue } from '../board/src/ly1/shape/context';
import type { BoardState } from '../core/types';

const under = (v: View, [x, y]: readonly number[]) => [(x - v.x) / v.scale, (y - v.y) / v.scale];
const desk: Room = { left: 0, right: 1560, top: 0, bottom: 620 };
const hand: Room = { left: 0, right: 390, top: 20, bottom: 650 };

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
        expect(my >= 0 && my <= height, `${phone} ${scale}: ${my} down`).toBe(true);
      }
    const inside = { x: -300, y: -200, scale: 2 };
    expect(bound(inside, false, desk)).toEqual(inside);
  });

  it('goes as far as a larger map does, and shows as much of a card at the same size on the screen there (T901)', () => {
    const large = { width: 3000, height: 1740 }, base = layout(false), canvas = { width: 1440, height: 700 };
    const [mx, my] = under(bound({ x: -9e4, y: -9e4, scale: 2 }, false, desk, undefined, large), [780, 310]);
    expect([mx, my]).toEqual([3000 - 80, 1740 - 80]);
    expect(fitted(base, base, canvas)).toBe(1);
    expect(fitted(large, base, { width: 0, height: 0 }), 'not on screen').toBe(1);
    const by = fitted(large, base, canvas), fit = Math.min(1440 / 3000, 700 / 1740), was = Math.min(1440 / 1560, 700 / 620);
    expect(fit * by).toBeCloseTo(was);
    // the whole map, then a station as large as on the map that comes, then on as there
    const stops = [.6]; for (let s = step(.6, 1, .6, by); s !== stops.at(-1); s = step(s, 1, .6, by)) stops.push(s);
    expect(stops).toEqual([.6, 1, by, 1.7 * by, 2.8 * by, 4 * by]);
    expect(step(1, 1, .6, 1.1), 'no step as small as that').toBe(1.7 * 1.1);
  });

  it('has no place the map jumps to: every scale, 100% and below too, keeps the view it is given (T831)', () => {
    for (const [phone, room] of [[false, desk], [true, hand]] as const) for (let scale = .5; scale < 2; scale += .01) {
      const { width, height } = layout(phone), middle = [(room.left + room.right) / 2, (room.top + room.bottom) / 2];
      const v = { x: middle[0] - width * .3 * scale, y: middle[1] - height * .7 * scale, scale };
      expect(bound(v, phone, room)).toEqual(v);
    }
  });

  it('never pulls a view already past its ends back in under the hand, only stops it going further (T831)', () => {
    const now = { x: 600, y: 30, scale: 1 }; // the middle, at 195, is over nothing
    expect(bound({ ...now, x: 620 }, true, hand, now)).toEqual(now);
    expect(bound({ ...now, x: 580 }, true, hand, now)).toEqual({ ...now, x: 580 });
    expect(bound(now, true, hand).x).toBe(155);
  });

  const [line] = layout(true).stops[0], pm = layout(true).pm;
  /** The phone's line, or the top row's rings, inside its canvas. */
  const shows = (v: View) => line * v.scale + v.x >= hand.left + 15.99 || pm[1] * v.scale + v.y >= hand.top + 15.99;

  it('keeps the phone\'s line in view at every scale, or the top row, whichever way it goes (T831)', () => {
    const middle = (hand.top + hand.bottom) / 2;
    for (const scale of [.6, 1, 1.3, 2, 2.8, 4]) for (const down of [300, 800, 1500]) {
      const now = { x: 100 - line * scale, y: middle - down * scale, scale };
      if (pm[1] * scale + now.y >= hand.top) continue; // the top row still shows
      const v = bound({ ...now, x: -9e4 }, true, hand, now);
      expect(v.y, `it slides at ${scale}`).toBe(now.y);
      expect(line * scale + v.x, `the line at ${scale}, ${down} down`).toBeGreaterThan(15.99);
      if (scale > 1) expect(line * scale + v.x).toBeCloseTo(16);
      expect(bound({ ...v, y: v.y - 200 }, true, hand, v).x, 'nor on the way down').toBe(v.x);
    }
    // a pinch lower down about a point beside the line: held a little more on each step, never at once
    let v: View = { x: 0, y: -300, scale: 1 };
    for (let scale = 1.02; scale <= 4; scale *= 1.02) {
      const free = zoomAt(v, [300, 400], scale), next = bound(free, true, hand, v);
      expect(shows(next), `zoomed to ${scale}`).toBe(true);
      expect(Math.hypot(next.x - free.x, next.y - free.y)).toBeLessThan(8);
      v = next;
    }
  });

  it('reaches the PM\'s stop along the top row at every scale, and stops there going down (T831)', () => {
    let v: View = { x: 0, y: 0, scale: 1 };
    for (let scale = 1; scale <= 4; scale += .05) {
      const next = zoomAt({ x: 0, y: 0, scale: 1 }, [pm[0], pm[1]], scale);
      expect(bound(next, true, hand, v), `a pinch over it at ${scale}`).toEqual(next);
      v = next;
    }
    for (const scale of [2, 2.8, 4]) {
      let v: View = { x: 100 - line * scale, y: 100 - pm[1] * scale, scale };
      for (let i = 0; i < 200; i++) v = bound({ ...v, x: v.x - 10 }, true, hand, v);
      expect(pm[0] * scale + v.x, `at ${scale}`).toBeLessThan(370);
      const down = bound({ ...v, y: v.y - 900 }, true, hand, v);
      expect(down).toEqual({ ...v, y: hand.top + 16 - pm[1] * scale });
    }
  });

  it('never moves the phone\'s map further than the hand, wherever it wanders (T831)', () => {
    let seed = 7;
    const random = () => (seed = seed * 16807 % 2147483647) / 2147483647 - .5;
    for (const scale of [1.4, 2, 2.8, 4]) {
      let v: View = { x: 100 - line * scale, y: 100 - pm[1] * scale, scale };
      for (let i = 0; i < 4000; i++) {
        const [dx, dy] = [random() * 60 - 4 * Math.sin(i / 90), random() * 60 - 4 * Math.cos(i / 130)];
        const next = bound({ ...v, x: v.x + dx, y: v.y + dy }, true, hand, v);
        expect(Math.abs(next.x - v.x)).toBeLessThanOrEqual(Math.abs(dx) + 1e-9);
        expect(Math.abs(next.y - v.y)).toBeLessThanOrEqual(Math.abs(dy) + 1e-9);
        expect(shows(next)).toBe(true);
        v = next;
      }
    }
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

describe('a card\'s time on its lane', () => {
  it('is whole or not there: nothing where it doesn\'t fit, or for a card with no time (T843)', () => {
    expect([200, 27, 24, 22, 21].map(room => timeWidth('9h 49m', room))).toEqual([27, 27, 24, 22, 0]); // its space gives way first
    expect(timeWidth('1d 2h', 200)).toBe(21);
    expect(timeWidth('', 200)).toBe(0);
  });

  it('stays on its lane\'s straight run, clear of the next lane\'s', () => {
    for (const phone of [false, true]) for (const i of [2, 3, 4]) for (let n = 1; n <= maxLanes(phone); n++) {
      const lanes = Array.from({ length: n }, (_, j) => lane(phone, i, j, n));
      const across = lanes.map(l => l.at[phone ? 0 : 1]);
      lanes.forEach((l, j) => {
        const end = 16 + (l.inline ? nameWidth('eng10') : 0), width = timeWidth('12h 34m', l.room - end);
        if (!width) return;
        expect(end + width, `${phone} ${i}: ${j} of ${n}`).toBeLessThanOrEqual(l.room);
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
let host: HTMLDivElement, root: Root, observers: (() => void)[];
const at = '2026-12-21T12:00:00Z', card = (id: string) => ({ id, text: 'Card ' + id, at });
const state = {
  project: { name: 'sample' }, next: Array.from({ length: 3 }, (_, i) => card('T' + (i + 1))), inReview: [card('T9')],
  progress: { started: [], members: {}, stages: { T9: { stage: 'review', who: 'eng1' } } },
} as unknown as BoardState;
beforeEach(() => {
  window.matchMedia = (q => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} })) as never;
  observers = [];
  vi.stubGlobal('ResizeObserver', class { constructor(read: () => void) { observers.push(read); } observe() {} disconnect() {} });
  vi.stubGlobal('fetch', async () => { throw Error('offline'); });
  vi.stubGlobal('innerHeight', 900);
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
const key = (key: string) => act(async () => { svg().dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })); });
const button = (name: string) => host.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`)!;
const station = (i: number) => host.querySelector(`[data-station="${i}"]`)!;
const title = () => host.querySelector('.flow-panel h2')?.textContent;

describe('the Flow map', () => {
  it('follows a drag pixel for pixel and stays where it is let go, on the full map and zoomed in', async () => {
    await open();
    for (const zoomed of [false, true]) {
      if (zoomed) { await key('+'); await wait(400); }
      const from = view();
      await pointer('pointerdown', 600, 300);
      await pointer('pointermove', 540, 320);
      await pointer('pointermove', 477, 341);
      await wait(30);
      const held = view();
      // all but the 3 px a click may wobble, which the drag starts from: the map never catches up on them
      const wobble = 3 / Math.hypot(60, 20);
      expect(held.x).toBeCloseTo(from.x - 123 + 60 * wobble, 6);
      expect(held.y).toBeCloseTo(from.y + 41 - 20 * wobble, 6);
      expect(held.scale).toBe(from.scale);
      await pointer('pointerup', 477, 341);
      await wait(600);
      expect(view()).toEqual(held);
    }
  });

  it('zooms about the pointer on a smooth wheel\'s or a trackpad\'s small steps, also once they run fast, and never pans (T844)', async () => {
    await open();
    const at = [600, 200], map = under(view(), at);
    const same = () => under(view(), at).forEach((n, i) => expect(n).toBeCloseTo(map[i], 4));
    let turned = 0;
    // a hand's drift sideways pans nothing
    for (const [deltaX, deltaY] of [[0, -4], [2, -4], [-3, -9], [0, -40], [4, -30], [0, -130], [1, -13]]) {
      await wheel(600, 300, { deltaX, deltaY });
      turned += deltaY;
      await wait(20);
      same();
      expect(view().scale).toBeCloseTo(1.25 ** (-turned / 120), 4);
    }
    const left = view();
    await wait(400);
    expect(view()).toEqual(left);
    // back out, as far in small steps as in notches
    for (let i = 0; i < 30; i++) await wheel(600, 300, { deltaY: 4 });
    await wait(250);
    same();
    expect(view().scale).toBeCloseTo(left.scale / 1.25);
    await wheel(600, 300, { deltaY: 120 });
    await wait(400);
    same();
    expect(view().scale).toBeCloseTo(left.scale / 1.25 ** 2);
  });

  it('pans sideways only on a sideways scroll or shift and the wheel, whatever drift it has (T844)', async () => {
    await open();
    for (const [deltaX, deltaY] of [[12, 0], [40, 6], [5, 6], [130, -20]]) await wheel(600, 300, { deltaX, deltaY });
    await wait(300);
    expect(view()).toEqual({ x: -187, y: 0, scale: 1 });
    await wheel(600, 300, { deltaY: -120, shiftKey: true }); // a browser that leaves shift to the page
    await wait(300);
    expect(view()).toEqual({ x: -67, y: 0, scale: 1 });
    // a new gesture is its own: the last one's way doesn't hold it
    await wheel(600, 300, { deltaY: -6 });
    await wait(300);
    const { scale } = view();
    expect(scale).toBeGreaterThan(1);
    await wheel(600, 300, { deltaY: -20, ctrlKey: true, shiftKey: true }); // ctrl zooms, shift or not
    await wait(300);
    expect(view().scale).toBeCloseTo(scale * Math.exp(.2));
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
    for (let i = 0; i < 30; i++) await wheel(500, 310, { deltaY: -60, ctrlKey: true });
    await wait(250);
    expect(view().scale).toBe(4);
    await key('+'); await wait(400);
    expect(view().scale).toBe(4);
  });

  it('steps with the keys, and Home shows the whole map', async () => {
    await open();
    await key('+'); await key('+');
    await wait(450);
    expect(view().scale).toBe(2.8);
    expect(host.querySelector('.flow-map')!.getAttribute('data-level')).toBe('2');
    await key('-');
    await wait(450);
    expect(view().scale).toBe(1.7);
    await key('Home');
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
      expect(host.querySelectorAll('.flow-panel [data-row]').length).toBe(3);
      await click(button('Close details'));
      expect(host.querySelector('.flow-panel')).toBeNull();
      expect(document.activeElement).toBe(station(0));
      await wait(100);
      expect(view()).toEqual(before);
      if (scale < 4) { await key('+'); await wait(400); }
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

  it('leaves the map alone while a wheel is over the panel (T807)', async () => {
    await open();
    await click(station(0));
    const before = view(), body = host.querySelector('.flow-panel-body')!;
    Object.defineProperty(body, 'scrollHeight', { value: 900 }); Object.defineProperty(body, 'clientHeight', { value: 300 });
    expect((await wheel(1400, 300, { deltaY: 120 }, body)).defaultPrevented).toBe(false); // the list's own scroll
    body.scrollTop = 600;
    expect((await wheel(1400, 300, { deltaY: 120 }, body)).defaultPrevented).toBe(true); // at its end: nor what is around it
    await wait(300);
    expect(view()).toEqual(before);
  });

  it('on the phone: one finger pans at every scale, a pinch zooms about its middle, and both stay (T831)', async () => {
    await open(true);
    const drag = async () => {
      const from = view(), wobble = 6 / Math.hypot(20, 50);
      await pointer('pointerdown', 200, 400, 'touch');
      await pointer('pointermove', 198, 397, 'touch'); // a tap's wobble
      await wait(20);
      expect(view()).toEqual(from);
      await pointer('pointermove', 180, 350, 'touch'); await pointer('pointermove', 171, 322, 'touch');
      await pointer('pointerup', 171, 322, 'touch');
      await wait(300);
      expect(view().x).toBeCloseTo(from.x - 29 + 20 * wobble, 6);
      expect(view().y).toBeCloseTo(from.y - 78 + 50 * wobble, 6);
      expect(view().scale).toBe(from.scale);
    };
    await drag();
    const pinch = async (spans: number[]) => {
      const middle = [65, 300], map = under(view(), middle);
      await touch('touchstart', [[65 - spans[0], 400], [65 + spans[0], 400]]);
      for (const d of spans.slice(1)) {
        await touch('touchmove', [[65 - d, 400], [65 + d, 400]]);
        await wait(20);
        under(view(), middle).forEach((n, i) => expect(n).toBeCloseTo(map[i], 4));
      }
      const held = view();
      await touch('touchend', []);
      await wait(300);
      expect(view()).toEqual(held);
    };
    await pinch([30, 40, 50, 63]);
    expect(view().scale).toBeCloseTo(2.1);
    await drag();
    // back out over 100%, a little at a time: the map holds to the fingers all the way
    await pinch([105, 90, 75, 60, 54, 52, 50, 48, 45, 40, 35, 32]);
    expect(view().scale).toBeCloseTo(.64);
    await drag();
    expect((await wheel(200, 400, { deltaX: 5, deltaY: -40 })).defaultPrevented).toBe(true);
    await wait(300);
    expect(view().scale).toBeCloseTo(.64 * 1.25 ** (1 / 3)); // a narrow window with a mouse (T844)
  });

  for (const fingers of [1, 2]) it(`on the phone: ${fingers === 1 ? 'a drag' : 'two fingers'} round the end by the PM's stop move${fingers === 1 ? 's' : ''} the map no further than the hand did (T831)`, async () => {
    await open(true);
    const put = (type: 'down' | 'move' | 'up', x: number, y: number) => fingers === 1 ? pointer('pointer' + type, x, y, 'touch')
      : touch({ down: 'touchstart', move: 'touchmove', up: 'touchend' }[type], type === 'up' ? [] : [[x, y - 40], [x, y + 40]]);
    await touch('touchstart', [[346, 122], [346, 182]]);
    for (const d of [40, 55, 70, 84]) await touch('touchmove', [[346, 152 - d], [346, 152 + d]]);
    await touch('touchend', []);
    await wait(20);
    expect(view().scale).toBeCloseTo(2.8);
    // up, past where the top row stops it, then right until the line is back, where it can go down again
    let [x, y] = [100, 700], last = view();
    await put('down', x, y);
    const by = async (dx: number, dy: number) => {
      await put('move', x += dx, y += dy);
      await wait(12);
      const now = view(), step = [now.x - last.x, now.y - last.y];
      last = now;
      return step;
    };
    for (let i = 0; i < 15; i++) await by(0, -20);
    for (const n of await by(0, -20)) expect(n).toBeCloseTo(0, 6);
    for (let i = 0; i < 30; i++) {
      const [dx, dy] = await by(20, 0);
      expect(dx).toBeCloseTo(20);
      expect(dy).toBeCloseTo(0, 6);
    }
    expect((await by(0, -20))[1]).toBeCloseTo(-20);
    expect(view().scale).toBeCloseTo(2.8);
    await put('up', x, y);
  });

  it('on the phone: a new fit leaves a map a pinch out had left past its end where it is, and brings in one it puts past it (T831)', async () => {
    await open(true);
    const pinch = async (x: number, spans: number[]) => {
      await touch('touchstart', [[x, 152 - spans[0]], [x, 152 + spans[0]]]);
      for (const d of spans.slice(1)) await touch('touchmove', [[x, 152 - d], [x, 152 + d]]);
      await touch('touchend', []);
      await wait(20);
    };
    const refit = async (top: number, height: number) => {
      vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, 100, layout(true).width, height));
      (SVGElement.prototype as unknown as { getScreenCTM: () => object }).getScreenCTM = () => ({ a: 1, e: 0, f: top });
      await act(async () => observers.forEach(read => read()));
      await wait(20);
    };
    const { height } = layout(true);
    await refit(100, height);
    // to the PM's stop at 200%, and out again about the middle to 130%, whose own end is further in
    await pinch(346, [30, 45, 60]);
    await pinch(195, [60, 50, 39]);
    const left = view();
    expect(left.scale).toBeCloseTo(1.3);
    expect((195 - left.x) / left.scale).toBeGreaterThan(260);
    await refit(110, height);
    expect(view().x).toBeCloseTo(left.x, 6);
    expect(view().y).toBeCloseTo(left.y - 10, 6);
    // the whole map dragged down to its end, then half the canvas gone: its middle is back on the map
    await refit(100, height);
    await key('Home'); await wait(500);
    await pointer('pointerdown', 195, 100, 'touch');
    for (const y of [400, 800, 1200]) await pointer('pointermove', 195, y, 'touch');
    await pointer('pointerup', 195, 1200, 'touch');
    await wait(20);
    const shown = (top: number, tall: number) => (100 + tall / 2 - top - view().y) / view().scale;
    expect(shown(100, height)).toBeCloseTo(40);
    await refit(110, height / 2);
    expect(shown(110, height / 2)).toBeCloseTo(40);
  });

  it('shows all of the map on a step out past the full map, wherever it was (T831)', async () => {
    for (const phone of [true, false]) {
      await open(phone);
      const { width, height } = layout(phone);
      await pointer('pointerdown', 200, 400); await pointer('pointermove', 150, 300); await pointer('pointerup', 150, 300);
      await key('-'); await wait(400);
      const { x, y, scale } = view();
      expect(scale).toBe(.6);
      expect([x >= 0, y >= 0, x + width * scale <= width, y + height * scale <= height]).toEqual([true, true, true, true]);
      await act(async () => root.unmount()); root = createRoot(host);
    }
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
    const roll = async (deltaY: number, wheelDeltaY: number, ctrlKey = false, ms = 400) => {
      const e = new WheelEvent('wheel', { clientX: 500, clientY: 310, deltaY, ctrlKey, bubbles: true, cancelable: true });
      Object.defineProperty(e, 'wheelDeltaY', { value: wheelDeltaY });
      await act(async () => { svg().dispatchEvent(e); });
      await wait(ms);
    };
    await roll(-80, 120, false, 30);
    expect(view().scale).toBeLessThan(1.15); // on its way
    await wait(400);
    expect(view().scale).toBeCloseTo(1.25 ** (80 / 120));
    await key('Home'); await wait(500);
    await roll(-3, 120, true);
    expect(view().scale).toBeCloseTo(Math.exp(.03));
    // a trackpad's swipe straight down, whose steps make 120s too: nothing to ease, it is there at once (T844)
    await key('Home'); await wait(500);
    await roll(-40, 120, false, 30); await roll(-80, 240, false, 30);
    expect(view().scale).toBeCloseTo(1.25);
  });

  it('hides a station\'s chips only once they are off the map themselves, whatever their station does', async () => {
    await open();
    const { width, height } = layout(false);
    const place = (chips: DOMRect) => vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      return this.classList.contains('chips') ? chips : this.classList.contains('ring') ? new DOMRect(100, 20, 40, 40)
        : new DOMRect(0, 100, width, height);
    });
    const off = async () => { await act(async () => { window.dispatchEvent(new Event('resize')); }); return station(0).hasAttribute('data-off'); };
    place(new DOMRect(60, 80, 120, 60)); // its ring is off the canvas, its chips are half on it
    expect(await off()).toBe(false);
    place(new DOMRect(60, 30, 120, 60));
    expect(await off()).toBe(true);
  });

  it('leaves no lane chip half under the phone\'s bottom edge once still, and flickers none on the way', async () => {
    await open(true);
    await key('+'); await wait(400);
    const { width } = layout(true), start = view().y;
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      // 12 of its 24 px past the canvas's bottom, 900, where the map is now
      return this.matches('.lane-chip .ticket > rect') ? new DOMRect(60, 888 + view().y - start, 56, 24)
        : new DOMRect(0, 100, width, 800);
    });
    const off = () => host.querySelector('.lane-chip')!.hasAttribute('data-off');
    const move = async (dy: number) => { await pointer('pointermove', 200, 400 + dy, 'touch'); await wait(20); return off(); };
    await act(async () => { window.dispatchEvent(new Event('resize')); });
    expect(off()).toBe(true);
    await pointer('pointerdown', 200, 400, 'touch');
    expect(await move(-8)).toBe(true); // 2 px past a tap's wobble, still half under: not in yet
    expect(await move(-40)).toBe(false);
    expect(await move(-4)).toBe(false); // half under again, under the finger: not out yet
    expect(await move(40)).toBe(true);
    expect(await move(-40)).toBe(false);
    expect(await move(-4)).toBe(false);
    await pointer('pointerup', 200, 396, 'touch');
    expect(off()).toBe(true);
  });
});
