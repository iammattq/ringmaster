import { expect, it } from 'vitest';
import { compareTen, stations } from '../board/src/flow/model';
import { bend, chipSpots, lane, layout, maxLanes, morePlace, nameWidth, nodeWidth, rounded } from '../board/src/flow/layout';
import type { BoardState } from '../core/types';

// T815: Review, PR checks and Landing CI hold their own cards, each with who works on it.
const at = '2026-12-21T12:00:00Z';
const card = (id: string) => ({ id, text: id, at });
const state = {
  next: [card('T1')],
  progress: {
    started: ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'T8', 'T9'].map(card), members: { eng1: ['T2'] },
    stages: {
      T1: { stage: 'briefed', who: 'eng9' }, T2: { stage: 'building', who: 'eng1' }, T3: { stage: 'review', who: 'eng2' },
      T4: { stage: 'review', who: 'eng6' }, T5: { stage: 'you', who: 'eng7' }, T6: { stage: 'you', who: 'eng3' },
      T7: { stage: 'checks', who: 'eng4', checks: { state: 'running' } }, T8: { stage: 'landing', who: 'eng5' }, T9: { stage: 'building', who: 'eng8' },
    },
  },
  holders: {
    T2: { kind: 'member', who: 'eng1', lead: 'eng1 building' }, T3: { kind: 'pm', who: 'PM', lead: 'PM reviewing' },
    T5: { kind: 'you', who: 'you', lead: 'Waiting on you · look' }, T7: { kind: 'checks', who: 'checks', lead: 'Checks running' },
    T8: { kind: 'landing', who: 'landing', lead: 'Landing' }, T9: { kind: 'you', who: 'you', lead: 'Waiting on you · question' },
  },
} as unknown as BoardState;

it('names who has each card from Building to Landing CI: PM for one the PM has, none for one that waits on the designer, else its member', () => {
  const stops = stations(state, undefined, Date.parse(at));
  expect(stops.slice(0, 5).map(s => s.cards.map(c => [c.id, c.who]))).toEqual([
    [['T1', undefined]], [['T2', 'eng1'], ['T9', undefined]], [['T3', 'PM'], ['T4', 'eng6'], ['T5', undefined], ['T6', undefined]], [['T7', 'eng4']], [['T8', 'eng5']],
  ]);
  expect(compareTen(stops)[3].cards.map(c => c.who)).toEqual(Array.from({ length: 10 }, (_, i) => 'eng' + (i + 1)));
});

// The T802 rule, for lanes: nothing on the map meets a lane's chip or its name, however many cards, at any zoom (one viewBox).
type Box = { what: string; x: number; y: number; w: number; h: number };
const apart = (a: Box, b: Box) => Math.abs(a.x - b.x) >= (a.w + b.w) / 2 || Math.abs(a.y - b.y) >= (a.h + b.h) / 2;
it('keeps every lane\'s chip and name apart, clear of the other stations, from one card to the most it shows', () => {
  for (const phone of [false, true]) {
    const { width, height, stops, pm } = layout(phone), name = nameWidth('eng10');
    // a chip rides sideways on the phone, its name with it
    const box = (what: string, [x, y]: readonly number[], along: number, over: number, w: number, h: number): Box =>
      phone ? { what, x: x - over, y: y + along, w: h, h: w } : { what, x: x + along, y: y + over, w, h };
    // the PM's own stop (T808) with the stations
    const still = [...stops, pm].flatMap(([x, y, lx, ly, anchor], i): Box[] => {
      const w = i === stops.length ? 80 : phone ? 120 : 150, left = anchor === 'start' ? lx : anchor === 'end' ? lx - w : lx - w / 2;
      const r = phone ? 15 : 21;
      return [{ what: `node ${i}`, x, y, w: i === 8 ? nodeWidth(phone, 'v10.56.10') : r * 2, h: r * 2 },
        { what: `label ${i}`, x: left + w / 2, y: ly + (phone ? 5 : 6), w, h: phone ? 32 : 42 },
        ...(i === stops.length || i >= 1 && i <= 4 ? [] : chipSpots(phone, i, 12).map(([cx, cy]): Box => ({ what: `chip of ${i}`, x: cx, y: cy, w: 28, h: 12 })))];
    });
    for (const n of Array.from({ length: maxLanes(phone) }, (_, k) => k + 1)) {
      const drawn = [2, 3, 4].map(i => Array.from({ length: n }, (_, j) => {
        const { at: spot, inline, straight } = lane(phone, i, j, n);
        const chip = box(`${i}: chip ${j}`, spot, 0, 0, 30, 11);
        const who = inline ? box(`${i}: name ${j}`, spot, 16 + name / 2, 0, name, 7) : box(`${i}: name ${j}`, spot, 0, -9, name, 7);
        expect(straight, `${phone ? 'phone' : 'desktop'} ${i}, ${j} of ${n} rests on its straight run`).toBeGreaterThanOrEqual(15);
        return [chip, who];
      }));
      const lanes = drawn.flat(2);
      const more = [2, 3, 4].map((i): Box => { const [x, y] = morePlace(phone, i); return { what: `${i}: more`, x: phone ? x + 24 : x, y, w: 48, h: 10 }; });
      const all = [...lanes, ...still, ...(n === maxLanes(phone) ? more : [])]; // counted only past the most it draws
      lanes.forEach((a, k) => {
        expect(a.x - a.w / 2 >= 0 && a.x + a.w / 2 <= width && a.y - a.h / 2 >= 0 && a.y + a.h / 2 <= height, `${a.what} of ${n} inside`).toBe(true);
        for (const b of all.slice(k + 1)) expect(apart(a, b), `${phone ? 'phone' : 'desktop'} ${n} cards: ${a.what} meets ${b.what}`).toBe(true);
      });
    }
  }
});

it('keeps the lanes themselves off the station names and the count of the rest', () => {
  for (const phone of [false, true]) {
    const { stops } = layout(phone);
    const names = stops.map(([, , lx, ly, anchor]) => {
      const w = phone ? 120 : 150;
      return { x: anchor === 'start' ? lx + w / 2 : anchor === 'end' ? lx - w / 2 : lx, y: ly + (phone ? 5 : 6), w, h: phone ? 32 : 42 };
    });
    const more = [2, 3, 4].map(i => { const [x, y] = morePlace(phone, i); return { x: phone ? x + 24 : x, y, w: 48, h: 10 }; });
    for (const i of [2, 3, 4]) for (let n = 1; n <= maxLanes(phone); n++) for (let j = 0; j < n; j++) {
      // the corners cut each bend short, so the line through the path's points holds the lane
      const points = [...lane(phone, i, j, n).d.matchAll(/(-?[\d.]+(?:e-?\d+)?),(-?[\d.]+(?:e-?\d+)?)/g)].map(m => [+m[1], +m[2]]);
      const hits: string[] = [], boxes = n === maxLanes(phone) ? [...names, ...more] : names;
      points.slice(1).forEach(([x, y], k) => {
        const [x0, y0] = points[k], steps = Math.ceil(Math.hypot(x - x0, y - y0));
        for (let s = 0; s <= steps; s++) {
          const u = steps && s / steps, px = x0 + (x - x0) * u, py = y0 + (y - y0) * u;
          for (const b of boxes) if (Math.abs(px - b.x) < b.w / 2 + 4 && Math.abs(py - b.y) < b.h / 2 + 4) hits.push(px + ',' + py);
        }
      });
      expect(hits, `${phone ? 'phone' : 'desktop'} ${i}: lane ${j} of ${n}`).toEqual([]);
    }
  }
});

it('draws one card on the line itself, and every lane from its station to the next', () => {
  for (const phone of [false, true]) for (const i of [2, 3, 4]) {
    const { stops, tracks } = layout(phone);
    expect(lane(phone, i, 0, 1).d).toBe(rounded(tracks[i]!, bend(phone)));
    const corners = (d: string) => d.replace(/[^MLQ]/g, '');
    for (const n of [2, 5, 10]) for (let j = 0; j < n; j++) {
      const { d } = lane(phone, i, j, n);
      expect(corners(d), 'a lane can ease to its next place').toBe(corners(lane(phone, i, 0, 2).d));
      expect(d.startsWith('M' + stops[i].slice(0, 2)) && d.endsWith('L' + stops[i + 1].slice(0, 2)), `${i}: ${j} of ${n}`).toBe(true);
    }
  }
});
