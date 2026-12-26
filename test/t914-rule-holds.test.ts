// @vitest-environment jsdom
// T914: a card held by a team rule (four harness cards at once, or the same files as a running card) says which rule, in
// the hold's blue, on its Queued card, in its dialog and on the Flow map. A hold on another card's work stays as it was,
// red on Flow (T847), and a blocked member stays red. As painted: board/e2e/t914.mjs, on the PC.
import fs from 'node:fs';
import path from 'node:path';
import { act, createElement } from '../board/node_modules/react';
import { createRoot, type Root } from '../board/node_modules/react-dom/client';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { ruleHold, statusLine } from '../core/board/status-line.mjs';
// @ts-expect-error: plain ES module
import { H_MAX, harnessBlock, harnessHold } from '../core/tiers.mjs';

const at = new Date(Date.now() - 12 * 60_000).toISOString();
const auto = (reason: string, why = 'H', after = 'T817') => ({ reason, at, auto: { after, why } });
const byHand = (reason: string, ...after: string[]) => ({ reason, at, ...(after.length && { after }) });
const LIMIT = 'after T817, four harness cards being built';

describe('the rule a hold names', () => {
  it('the limit on harness cards: a place, for no one card; from the harness\'s own words', () => {
    const taken = Array.from({ length: H_MAX }, (_, i) => ({ id: 'T990' + i, tier: 'H', at }));
    const hold = harnessHold(harnessBlock('T9999', { touches: ['core/a.mjs'], taken, board: { people: [] }, inbox: {} }));
    expect(ruleHold(hold)).toEqual({ what: 'Waits for a place', why: `${H_MAX} Ringmaster cards run at once`, text: `Waits for a place: ${H_MAX} Ringmaster cards run at once` });
    expect(ruleHold(auto(LIMIT))?.text).toBe('Waits for a place: 4 Ringmaster cards run at once');
  });
  it('the same files, as the harness writes it: which card and which file', () => {
    for (const why of ['H', 'touches']) expect(ruleHold(auto('after T907, same core/tool-guard.mjs', why, 'T907')))
      .toEqual({ what: 'Waits for T907 to be done', why: 'both change core/tool-guard.mjs', text: 'Waits for T907 to be done: both change core/tool-guard.mjs', on: ['T907'] });
    // in the harness's own words, from the harness
    const words = harnessBlock('T9999', { taken: [{ id: 'T9901', tier: 'H', at }], board: { people: [] }, inbox: {} });
    expect(ruleHold(harnessHold(words))?.text).toBe("Waits for T9901: this card doesn't say which files it changes");
    expect(ruleHold(auto("after T817, no Touches line to show it's separate"))?.text).toBe("Waits for T817: this card doesn't say which files it changes");
    expect(ruleHold(auto("after T817, T817 has no Touches line to show it's separate"))?.text).toBe("Waits for T817: T817 doesn't say which files it changes");
  });
  it('ready (T1038): it says it can start, never that it waits; two done on branches apart: one must land', () => {
    const on = (more: object) => ruleHold({ ...auto('after T907, same core/a.mjs', 'touches', 'T907'), auto: { after: 'T907', why: 'touches', cards: ['T907'], ...more } } as never);
    expect(on({ base: 'feature/t907-x' })).toEqual({ what: 'Can start', why: 'T907 is done, both change core/a.mjs', text: 'Can start: T907 is done, both change core/a.mjs' });
    expect(on({ base: 'feature/t908-x', cards: ['T907', 'T908'] })?.text).toBe('Can start: T907 and T908 are done');
    expect(on({ lands: true, cards: ['T907', 'T908'] })).toMatchObject({ text: 'Waits for T907 or T908 to land: it changes files of each', on: ['T907', 'T908'] });
    expect(on({ lands: true })).toMatchObject({ text: 'Waits for T907 to land: both change core/a.mjs', on: ['T907'] });
  });
  it('the same files, as the PM writes it (T910\'s own hold); only the two known endings may follow', () => {
    expect(ruleHold({ ...byHand('same core/tool-guard.mjs as T907', 'T907'), stacked: ['T907'] } as never)).toMatchObject({ text: 'Waits for T907: both change core/tool-guard.mjs', on: ['T907'] });
    expect(ruleHold(byHand('same core/security-review.mjs as T887; stack on its branch', 'T887'))?.text).toBe('Waits for T887: both change core/security-review.mjs; stack on its branch');
    expect(ruleHold(byHand('same core/board/server.mjs and board/src/api.ts as T885, in the landing queue', 'T885'))?.text).toBe('Waits for T885: both change core/board/server.mjs and board/src/api.ts, in the landing queue');
    expect(ruleHold(byHand('same core/board/actions.mjs as T858 and T819', 'T858', 'T819'))?.text).toBe('Waits for T858, T819: all change core/board/actions.mjs');
  });
  it('no other hold is a rule: another card\'s work, a card the words leave out, no free member, the designer', () => {
    for (const hold of [
      byHand('needs the intake from T831', 'T831'), byHand('same file as T662 (core/codex-member.mjs): builds on its change', 'T662'),
      byHand('same core/a.mjs as T662: builds on its change', 'T662'), byHand('same fix as T393', 'T393'),
      // the same file, and any words after it but the two known endings: they may say it needs that card's work
      byHand('same core/x.mjs as T7; after its API lands', 'T7'), byHand('same core/x.mjs as T7, and calls its new helper', 'T7'),
      byHand('same core/x.mjs as T7; stack on its branch, it needs the new route', 'T7'), byHand('same core/x.mjs as T7, in the landing queue; calls its new helper', 'T7'),
      byHand('same core/a.mjs as T907; needs its new intake API', 'T907'), byHand('same core/a.mjs as T907 (builds on its change)', 'T907'), byHand('same core/a.mjs as T907, and depends on its lock', 'T907'),
      byHand('same lines of core/suite.mjs (readHeld, fenceQueue) that T530 rewrites', 'T530'), byHand("same layout.ts and model.ts stations as T815's lanes", 'T815'),
      byHand('same core/a.mjs as T907', 'T907', 'T831'), byHand('same core/a.mjs as T907'), byHand('waits for the freeze to end'),
      auto('no free member', 'pool'), undefined,
    ]) expect(ruleHold(hold as never), hold?.reason).toBeNull();
  });
  it('the card\'s line says it with its age; a parked member\'s own words are no rule', () => {
    const state = (hold?: object) => ({ next: [{ id: 'T841', text: '', at, hold }], progress: { stages: {}, started: [], members: {} } }) as never;
    expect(statusLine({ code: 'T841' }, state(auto(LIMIT)))).toMatchObject({ kind: 'held', flag: 'Waits for a place', lead: 'Waits for a place: 4 Ringmaster cards run at once', age: '12\u00a0min' });
    expect(statusLine({ code: 'T841' }, state(byHand('needs the intake from T831', 'T831')))).not.toHaveProperty('flag');
    expect(statusLine({ code: 'T841', held: 'same core/a.mjs as T907' }, state())).toMatchObject({ text: 'Waiting: same core/a.mjs as T907' });
  });
});

const fixture = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '../board/e2e/fixture/ideas.json'), 'utf8'));
const card = (id: string, hold?: object) => ({ id, text: 'Sample ' + id, at, ...(hold && { hold }) });
const blocked = { kind: 'blocked', text: 'the PC is down', at };
/** T817 being built, T818 blocked, T831 in review; Queued has one card of each kind of hold. */
const state = { ...fixture, recordedAt: undefined, inReview: [{ id: 'T831', text: 'Sample T831' }],
  next: [card('T841', auto(LIMIT)), card('T842', auto('after T817, same core/tool-guard.mjs')), card('T843', byHand('same core/tool-guard.mjs as T817', 'T817')), card('T844', byHand('needs the intake from T831', 'T831'))],
  progress: { started: ['T817', 'T818', 'T831'].map(id => card(id)), members: { eng1: ['T817'], eng2: ['T818'], eng3: ['T831'] }, facts: {},
    stages: { T817: { stage: 'building', who: 'eng1' }, T818: { stage: 'building', who: 'eng2' }, T831: { stage: 'review', who: 'eng3' } } },
  holders: { T818: { kind: 'member', who: 'eng2', lead: 'eng2 blocked · the PC is down', at, red: true } }, waiting: { eng2: blocked }, inbox: { eng2: { kind: 'blocked', text: 'T818: the PC is down', at } },
  work: { ...fixture.work, people: [fixture.work.people[0], ...[['eng1', 'T817'], ['eng2', 'T818'], ['eng3', 'T831']].map(([who, id]) => ({ who, now: `${id}: Sample ${id}`, since: at, next: [] }))] } };

let root: Root | undefined, Board: (p: object) => never;
beforeAll(async () => {
  const noop = () => {};
  class Observer { observe = noop; unobserve = noop; disconnect = noop; takeRecords = () => []; }
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, ResizeObserver: Observer, IntersectionObserver: Observer, fetch: async () => new Response('{}', { status: 500 }) });
  Object.assign(window, { scrollTo: noop, matchMedia: (q: string) => ({ matches: /reduced-motion/.test(q), media: q, addEventListener: noop, removeEventListener: noop, addListener: noop, removeListener: noop }) });
  Object.assign(Element.prototype, { scrollIntoView: noop, getAnimations: () => [] });
  Object.assign(SVGElement.prototype, { getTotalLength: () => 100, getPointAtLength: (x: number) => ({ x, y: 0 }), getScreenCTM: () => ({ a: 1, e: 0, f: 0 }) });
  ({ Ly1Board: Board } = await import('../board/src/ly1/Board') as never);
});
afterEach(async () => { await act(async () => root?.unmount()); root = undefined; document.body.replaceChildren(); });
async function open(tab: 'Flow' | 'Kanban') {
  const api = new Proxy({ switching: null } as Record<string, unknown>, { get: (t, k) => (k in t ? t[k as string] : async () => ({})) });
  root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () => root!.render(createElement(Board, { board: api, state, live: null, dark: true, onTheme: () => {}, updated: false })));
  await act(async () => [...document.querySelectorAll<HTMLElement>('[data-flow-switch] [role="tab"]')].find(t => t.textContent === tab)!.click());
}
/** The words of `el` that carry a status colour, and all of them. */
const flags = (el: Element | null) => [...el?.querySelectorAll('.flag') ?? []].map(f => [f.className, f.textContent]);
const HOLDS = { T841: ['Waits for a place', '4 Ringmaster cards run at once'], T842: ['Waits for T817 to be done', 'both change core/tool-guard.mjs'], T843: ['Waits for T817', 'both change core/tool-guard.mjs'] };

describe('on the board', () => {
  it('a rule leads its Queued card and its dialog in blue; another card\'s work reads as before; blocked is red', async () => {
    await open('Kanban');
    const face = (id: string) => document.querySelector<HTMLElement>(`[data-open-on-tap][data-id="${id}"]`)!;
    const line = (id: string) => face(id).querySelector('[data-status-line="held"]');
    async function dialog(id: string) {
      await act(async () => face(id).click());
      const box = [...document.querySelectorAll('[role="dialog"]')].find(d => d.querySelector('[data-hold]'))!;
      const said = { hold: box.querySelector('[data-hold]')!.textContent, flags: flags(box.querySelector('[data-hold]')), waits: box.querySelector('[data-waits-for]')?.textContent };
      await act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
      await act(async () => { await new Promise(r => setTimeout(r, 0)); });
      return said;
    }
    for (const [id, [what, why]] of Object.entries(HOLDS)) {
      expect(line(id)!.textContent, id).toContain(`${what}: ${why}`);
      expect(flags(line(id)), id).toEqual([['flag waiting', what]]);
      // the limit's window says why in full (T1051)
      const [flag, words] = id === 'T841' ? ['Waits its turn', 'up to 4 cards that change Ringmaster itself are built at once'] : [what, why];
      expect(await dialog(id), id).toEqual({ hold: `${flag}: ${words}`, flags: [['flag waiting', flag]], waits: undefined });
    }
    expect(line('T844')!.textContent).toContain('Waiting: needs the intake from T831');
    expect(await dialog('T844')).toEqual({ hold: 'Waiting: needs the intake from T831', flags: [['flag waiting', 'Waiting']], waits: 'Waits for T831' });
    expect(flags(document.querySelector('[data-card="T818"], [data-id="T818"]')).map(f => f[0])).toContain('flag blocked');
  });
  it('on Flow a rule\'s chip and line are its own tone, and the card that needs another\'s work stays red', async () => {
    await open('Flow');
    const chip = (id: string) => document.querySelector<HTMLElement>(`.flow-map [data-station="0"] [data-chip="${id}"]`)!;
    expect(['T841', 'T842', 'T843', 'T844'].map(id => chip(id).dataset.tone)).toEqual(['rule', 'rule', 'rule', 'stop']);
    for (const [id, [what, why]] of Object.entries(HOLDS)) expect(chip(id).getAttribute('aria-label')).toBe(`${id}: Sample ${id}. ${what}: ${why}`);
    expect(chip('T844').getAttribute('aria-label')).toBe('T844: Sample T844. Waits for T831');
    // the limit waits for a place, not for one card: no line
    expect([...document.querySelectorAll<SVGPathElement>('.flow-waits [data-waits]')].map(p => [p.dataset.waits, p.dataset.tone]).sort())
      .toEqual([['T842 T817', 'rule'], ['T843 T817', 'rule'], ['T844 T831', undefined]]);
    // Queued's details (T1051): a card says neither its rule nor the hold's own words; its window does, as above
    await act(async () => document.querySelector('.flow-map [data-station="0"] .ring')!.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    const closed = (id: string) => document.querySelector(`.flow-panel [data-row="${id}"]`)!.textContent;
    for (const [id, [, why]] of Object.entries(HOLDS)) expect(closed(id), id).not.toContain(why);
    expect(closed('T844')).not.toContain('needs the intake');
  });
});
