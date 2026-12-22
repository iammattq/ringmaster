// @vitest-environment jsdom
// T826: the phone map's zoomed-in station names stand beside the rail, with no halo to cut their letters (Safari paints
// each letter's stroke over the letter before it). What's painted is board/e2e/t826.mjs's to check, in WebKit too.
import { readFileSync } from 'node:fs';
import { act, createElement } from '../board/node_modules/react';
import { createRoot, type Root } from '../board/node_modules/react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Flow } from '../board/src/flow/Flow';
import { layout } from '../board/src/flow/layout';
import { ShapeContext, type ShapeValue } from '../board/src/ly1/shape/context';
import type { BoardState } from '../core/types';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
const state = {
  project: { name: 'sample' }, next: [{ id: 'T1', text: 'Card T1', at: '2026-12-21T12:00:00Z' }], inReview: [], landing: null,
  progress: { started: [], members: {}, stages: {} },
} as unknown as BoardState;
let host: HTMLDivElement, root: Root;
const draw = (phone: boolean) => act(async () => root.render(createElement(ShapeContext.Provider, { value: { state, m: {}, open: () => {} } as unknown as ShapeValue },
  createElement(Flow, { state, phone, visible: true }))));
beforeEach(() => {
  window.matchMedia = (q => ({ matches: true, media: q, addEventListener() {}, removeEventListener() {} })) as never;
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.stubGlobal('fetch', async () => { throw Error('offline'); });
  (SVGElement.prototype as unknown as { getScreenCTM: () => object }).getScreenCTM = () => ({ a: 1, e: 0, f: 0 });
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

it('starts each name right of its rail and under its ring', async () => {
  await draw(true);
  const names = [...host.querySelectorAll('.stop[data-station] .compact')];
  expect(names.map(t => t.textContent)).toEqual(['Queued', 'Building', 'Review', 'PR checks', 'Landing CI', 'Ready', 'Release', 'Deploy', 'Prod']);
  names.forEach((t, i) => {
    const [x, y] = layout(true).stops[i];
    expect(t.getAttribute('text-anchor')).toBeNull(); // from its start
    expect(+t.getAttribute('x')!).toBeGreaterThan(x + 3); // half the rail's width at its widest
    expect(+t.getAttribute('y')!).toBeGreaterThan(y + 23); // the ring and the ground around it
  });
});

it('has them on the phone\'s map only', async () => {
  await draw(false);
  expect(host.querySelectorAll('.compact')).toHaveLength(0);
});

it('gives no text on the map a stroke, and its names the map\'s own type scale', () => {
  const css = readFileSync('board/src/styles.css', 'utf8') + readFileSync('board/src/flow/flow.css', 'utf8');
  expect(css).not.toContain('paint-order');
  const rules = [...css.matchAll(/([^{}]*)\{([^{}]*)\}/g)].filter(([, on]) => /\.compact|\.station-label|\.stop text/.test(on));
  expect(rules.length).toBeGreaterThan(3);
  for (const [, on, what] of rules) expect(what, on).not.toMatch(/stroke|text-anchor/);
  expect(rules.find(([, on]) => /\.stop \.compact\s*$/.test(on))![2]).toContain('var(--type');
});

it('swaps the names the open panel would cover for the ones beside the rail, at any zoom', () => {
  const css = readFileSync('board/src/styles.css', 'utf8');
  expect(css).toMatch(/\.flow-map:has\(\.flow-panel\) \.stop \.station-label \{ opacity:0 \}/);
  expect(css).toMatch(/\.flow-map:has\(\.flow-panel\) \.stop \.compact \{ opacity:1 \}/);
});
