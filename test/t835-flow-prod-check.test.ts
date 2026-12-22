// @vitest-environment jsdom
// T835: Prod's node on the Flow map is a check on a blue disc, whatever is recorded; its version is in its label. How it
// paints (the blue, its contrast, both themes) is board/e2e/t835.mjs's to check.
import { readFileSync } from 'node:fs';
import { act, createElement } from '../board/node_modules/react';
import { createRoot, type Root } from '../board/node_modules/react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Flow } from '../board/src/flow/Flow';
import { ShapeContext, type ShapeValue } from '../board/src/ly1/shape/context';
import type { BoardState } from '../core/types';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
const board = (deploy: object | null) => ({
  project: { name: 'sample' }, next: [], inReview: [], landing: null, progress: { started: [], members: {}, stages: {} },
  completed: { releases: [{ tag: 'v0.57.0', date: '2026-12-18', count: 1 }], lines: [{ id: 'F1', text: 'Faster (T31)', release: 'v0.57.0' }] },
  releases: deploy ? { deploy } : {},
}) as unknown as BoardState;
const ago = (hours: number) => new Date(Date.now() - hours * 3600000 - 1000).toISOString();
const states: [string, BoardState, string][] = [
  ['deployed', board({ next: null, versions: { 'v0.57.0': { deployedAt: ago(76) } } }), 'v0.57.0 · deployed 3d'],
  ['not deployed yet', board({ next: null, versions: {} }), 'Not deployed yet'],
  ['no deploy command', board(null), 'Not recorded'],
];
let host: HTMLDivElement, root: Root;
const draw = (state: BoardState, phone: boolean) => act(async () => root.render(createElement(ShapeContext.Provider, { value: { state, m: {}, open: () => {} } as unknown as ShapeValue },
  createElement(Flow, { state, phone, visible: true }))));
beforeEach(() => {
  window.matchMedia = (q => ({ matches: true, media: q, addEventListener() {}, removeEventListener() {} })) as never;
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.stubGlobal('fetch', async () => { throw Error('offline'); });
  (SVGElement.prototype as unknown as { getScreenCTM: () => object }).getScreenCTM = () => ({ a: 1, e: 0, f: 0 });
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

for (const phone of [true, false]) for (const [name, state, label] of states) it(`draws a check in Prod's node and "${label}" in its label: ${name}, ${phone ? 'phone' : 'desktop'}`, async () => {
  await draw(state, phone);
  const prod = host.querySelector('[data-station="8"]')!, ring = prod.querySelector('.ring')!;
  expect(prod.querySelectorAll('.check')).toHaveLength(1);
  expect([...prod.children].filter(e => e.tagName === 'text' && !e.classList.contains('compact'))).toEqual([]); // no words in the node
  expect(prod.querySelector('.caption')!.textContent).toBe(label);
  expect(prod.getAttribute('aria-label')).toBe('Prod, ' + label);
  // a circle, as big as the others' rings
  const size = (e: Element) => ['width', 'height', 'rx'].map(a => e.getAttribute(a));
  expect(size(ring)).toEqual(size(host.querySelector('[data-station="7"] .ring')!));
  expect(ring.getAttribute('width')).toBe(ring.getAttribute('height'));
  // Prod's alone
  expect(host.querySelectorAll('.check, [data-prod]')).toHaveLength(2);
  expect(host.querySelectorAll('.stop[data-station] .count')).toHaveLength(8);
});

it('takes the board\'s own blue, and the ground\'s colour for the check', () => {
  const css = readFileSync('board/src/flow/flow.css', 'utf8');
  expect(css).toContain('.ring[data-prod] { fill:var(--color-text-link); stroke:var(--color-text-link) }');
  expect(css).toMatch(/\.check \{ fill:none; stroke:var\(--ground\)/);
});
