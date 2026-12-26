// @vitest-environment jsdom
// T1051: the Flow map's Queued shows each card's number, time, title and status as a fan of cards, a press opens the rest,
// and a press on the map's empty canvas closes any station's details. Every card here is made up.
import fs from 'node:fs';
import { act, createElement } from '../board/node_modules/react';
import { createRoot, type Root } from '../board/node_modules/react-dom/client';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// the machine's config and state are read at paths.mjs's import: a temp folder's, so nothing here reads the real projects
const MACHINE = vi.hoisted(() => {
  const d = require('node:fs').mkdtempSync(require('node:path').join(require('node:os').tmpdir(), 't1051-machine-'));
  Object.assign(process.env, { RINGMASTER_CONFIG: d + '/machine.json', RINGMASTER_STATE_ROOT: d + '/state', RINGMASTER_STATE: d + '/state/none', RINGMASTER_HARNESS: d + '/h', RINGMASTER_PROJECT: d + '/none' });
  return d;
});
import { Flow } from '../board/src/flow/Flow';
import { CardHistory, closedCard, startOf, statusOf, turnOf } from '../board/src/flow/Queued';
import { layout } from '../board/src/flow/layout';
import { stations } from '../board/src/flow/model';
import { KanbanPartsContext, type KanbanParts } from '../board/src/ly1/shape/Kanban';
import { ShapeContext, type ShapeValue } from '../board/src/ly1/shape/context';
import { TrackOpenContext } from '../board/src/ly1/shape/Track';
import { poolWhy, queueCards } from '../core/board/pool-why.mjs';
import { progression } from '../core/board/progress.mjs';
import { briefTitle } from '../core/pr.mjs';
import type { BoardState } from '../core/types';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
afterAll(() => fs.rmSync(MACHINE, { recursive: true, force: true }));
const at = '2026-12-21T12:00:00Z', WHY = 'the PM\'s own long sentence about it', LONG = 'x'.repeat(300);
const card = (id: string, hold?: Record<string, unknown>, text = `Words of ${id}\nand its second line`) => ({ id, text, at, ...(hold ? { hold: { reason: WHY, at, ...hold } } : {}) });
// the queue of every kind, in its own order: what is held first isn't what starts next
const next = [
  card('T1', { after: ['T41'] }), card('T2'), card('T3'), card('T4', { after: ['T41', 'T42'] }), card('T5', { reason: `${WHY}, once v0.79.0 is out` }),
  card('T6', { reason: `${WHY}: D-T6` }), card('T7', { auto: { after: 'T41', why: 'touches', cards: ['T41'], base: 'feature/t41' }, reason: 'after T41, same core/a.mjs' }),
  card('T8', undefined, LONG), card('T9', { reason: 'after T41, two harness cards being built', auto: { after: 'T41', why: 'H' } }), card('T10', {}),
];
const taken = ['T41', 'T42'].map(id => ({ id, text: id, at })), open = [{ id: 'D-T6' }];
const briefs: Record<string, string> = { T1: '# T1: Search finds parked ideas\n\nWhy: more words', T6: '# T6: Pick the grid\'s colour\n' };
const titles = () => progression({ next, taken, people: [], registry: [], inbox: {}, queue: {}, briefs, merges: [], titleOf: briefTitle } as never).titles!;

describe('what a card says', () => {
  it('reads the title from the brief when there is one, without its number, and gives none when there isn\'t', () => {
    expect(titles()).toEqual({ T1: 'Search finds parked ideas', T6: 'Pick the grid\'s colour' });
    expect(progression({ next, taken, people: [], registry: [], inbox: {}, queue: {}, briefs, merges: [] } as never)).not.toHaveProperty('titles');
  });
  it('takes the start of the queued words with no brief: one line, cut at a word, never blank', () => {
    expect(startOf('\n  T12: Dates in   the reader\'s own time\nmore')).toBe('Dates in the reader\'s own time');
    const cut = startOf('A header that keeps its height, '.repeat(9));
    expect(cut.length).toBeLessThanOrEqual(91);
    expect(cut).toMatch(/(A|header|that|keeps|its|height)…$/);
    expect(startOf(LONG)).toBe('x'.repeat(90) + '…');
    for (const none of ['', ' \n ', undefined]) expect(startOf(none)).toBe('No title yet');
  });
  it('says what each kind of card waits for, and the first that can start starts next', () => {
    const cards = queueCards(next as never, open as never, { taken } as never, titles());
    expect(Object.fromEntries(Object.entries(cards).map(([id, c]) => [id, statusOf(c.wait)]))).toEqual({
      T1: 'Waits for T41', T2: 'Starts next', T3: 'Ready', T4: 'Waits for 2 cards', T5: 'Waits for v0.79.0', T6: 'Waits for you',
      T7: 'Ready', T8: 'Ready', T9: 'Waits its turn', T10: 'On hold' });
    expect(JSON.stringify(cards)).not.toContain(WHY);
  });
  const built = { eng1: ['T41', 'T42'].map(id => ({ kind: 'done', text: id + ': built', at: '2026-12-22T12:00:00Z' })) };
  const waits = (hold: Record<string, unknown>, facts = {}, asks: { id: string }[] = []) => statusOf(queueCards([card('T1', hold)] as never, asks as never, { taken, ...facts } as never).T1.wait);
  it('waits for the designer when the question its hold cites was asked again under a number', () => {
    const hold = { reason: 'after L-T9 and the run R-T1try', after: ['T41'] }, now = [{ id: 'R-T1try2' }];
    expect(waits(hold, {}, now)).toBe('Waits for you');
    expect(waits({ reason: 'after L-T9 is answered' }, {}, [{ id: 'L-T90' }])).toBe('On hold'); // another card's
    expect(waits({ reason: 'the run R-T1try' }, {}, [{ id: 'R-T1trying' }])).toBe('On hold');
    expect(poolWhy([card('T1', hold)] as never, now as never, { taken } as never)).toBe('1 card held for another reason'); // as before
  });
  it('still names a card that is done and not landed: with its safety question open, or until the PM lifts the hold', () => {
    const shared = { reason: 'after T41, same core/a.mjs', auto: { after: 'T41', why: 'touches', cards: ['T41'] } };
    const byHand = { reason: 'needs its new page', after: ['T41', 'T42'] };
    for (const why of ['touches', 'H']) expect(waits({ ...shared, auto: { ...shared.auto, why } }, { inbox: built })).toBe('Waits for T41');
    expect(waits({ ...byHand, after: ['T41'] }, { inbox: built })).toBe('Waits for T41');
    expect(waits(byHand, { inbox: built })).toBe('Waits for 2 cards');
    expect(waits(byHand, { inbox: built, stages: { T41: { stage: 'merged' } } })).toBe('Waits for T42'); // only those still to land
    expect(waits(byHand, { inbox: built, taken: [{ ...taken[0], finished: { at } }, { ...taken[1], closed: { at } }] })).toBe('On hold');
    expect(waits(byHand, { inbox: built, taken: [] })).toBe('On hold');
  });
  it('waits its turn when cards ahead of it fill the limit too, and for the one card a line hold names', () => {
    const line = (words: string) => ({ reason: 'after T41, ' + words, auto: { after: 'T41', why: 'H' } }), full = line('four harness cards being built or ahead of it in the queue');
    expect(waits(full)).toBe('Waits its turn');
    expect(turnOf(full as never)!.why).toBe('up to 4 cards that change Ringmaster itself are built at once');
    for (const words of ['it is stacked on it', 'T40 is stacked on it']) expect([waits(line(words)), turnOf(line(words) as never)]).toEqual(['Waits for T41', null]);
  });
  it('says in its window why it waits its turn, and that of no other card', () => {
    expect(next.filter(t => turnOf((t as { hold?: never }).hold)).map(t => t.id)).toEqual(['T9']);
    expect(turnOf({ reason: 'four harness cards being built', auto: { why: 'H' } } as never)).toEqual({ what: 'Waits its turn', why: 'up to 4 cards that change Ringmaster itself are built at once' });
  });
  it('counts only the cards not done yet, and one that also names an answered item still waits for its card', () => {
    const wait = (hold: Record<string, unknown>, facts = {}) => statusOf(queueCards([card('T1', hold)] as never, [], { taken, ...facts } as never).T1.wait);
    expect(wait({ after: ['T41', 'T42'] }, { stages: { T42: { stage: 'merged' } } })).toBe('Waits for T41');
    expect(wait({ reason: 'as D-T1 said', after: ['T41'] }, { answers: { 'D-T1': 'yes' } })).toBe('Waits for T41');
    expect(wait({ pool: true })).toBe('Starts next'); // only a free member is missing
    // those it shares files with are done, one must land first (T1038)
    const lands = (...cards: string[]) => wait({ reason: 'after T41, same core/a.mjs', auto: { after: 'T41', why: 'touches', cards, lands: true } }, { inbox: { eng1: ['T41', 'T42'].map(id => ({ kind: 'done', text: id + ': built', at: '2026-12-22T12:00:00Z' })) } });
    expect([lands('T41'), lands('T41', 'T42')]).toEqual(['Waits for T41', 'Waits for T41']); // of two, only one must
    expect(poolWhy([card('T1', { reason: 'as D-T1 said', after: ['T41'] })] as never, [], { taken, answers: { 'D-T1': 'yes' } } as never)).toBe('1 card held for another reason'); // as before
  });
});

const board = () => ({
  project: { name: 'sample' }, next, queueCards: queueCards(next as never, open as never, { taken } as never, titles()), inReview: [card('T50')],
  progress: { started: [], members: {}, stages: { T50: { stage: 'review', who: 'eng1' } } },
}) as unknown as BoardState;
let host: HTMLDivElement, root: Root, opened: ReturnType<typeof vi.fn>;
beforeEach(() => {
  opened = vi.fn();
  window.matchMedia = (q => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} })) as never;
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.stubGlobal('fetch', async () => ({ ok: true, json: async () => ({ last: null, cards: Object.fromEntries(next.map(t => [t.id, { backs: [{ at, why: 'a return', notice: null }], queue: [{ at, state: 'blocked' }], rounds: [] }])) }) }));
  vi.stubGlobal('requestAnimationFrame', (draw: (now: number) => void) => setTimeout(() => draw(performance.now()), 8));
  vi.stubGlobal('cancelAnimationFrame', (id: number) => clearTimeout(id));
  vi.stubGlobal('PointerEvent', class extends MouseEvent {
    pointerId = 1; isPrimary = true; pointerType: string;
    constructor(type: string, init: PointerEventInit) { super(type, init); this.pointerType = init.pointerType!; }
  });
  HTMLElement.prototype.setPointerCapture = () => {};
  const { width, height } = layout(true);
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    return this.closest('[data-chip]') ? new DOMRect() : new DOMRect(0, 100, width, height); // a press on the canvas is near no card on it
  });
  (SVGElement.prototype as unknown as { getScreenCTM: () => object }).getScreenCTM = () => ({ a: 1, e: 0, f: 100 });
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
const wait = (ms: number) => act(async () => { await new Promise(r => setTimeout(r, ms)); });
async function show(phone: boolean, state = board()) {
  const m = { deployGo: () => {}, cut: null } as unknown as ShapeValue['m'];
  await act(async () => root.render(createElement(TrackOpenContext.Provider, { value: { opened: null, keyOf: () => undefined, opens: () => true } },
    createElement(ShapeContext.Provider, { value: { state, m, open: opened } as unknown as ShapeValue }, createElement(KanbanPartsContext.Provider, { value: { agents: [], target: () => undefined } as unknown as KanbanParts }, createElement(Flow, { state, phone, visible: true }))))));
  await wait(20);
}
const svg = () => host.querySelector<SVGSVGElement>('.flow-map > svg')!;
const click = (el: Element, x = 5, y = 105, detail = 1) => act(async () => { el.dispatchEvent(new MouseEvent('click', { clientX: x, clientY: y, detail, bubbles: true, cancelable: true })); });
const pointer = (el: Element, type: string, y: number, pointerType = 'touch') => act(async () => { el.dispatchEvent(new PointerEvent('pointer' + type, { clientX: 5, clientY: y, button: 0, pointerType, bubbles: true, cancelable: true })); });
const key = (k: string, el: Element = document.activeElement!) => act(async () => { el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })); });
const station = (i: number) => host.querySelector(`[data-station="${i}"] .ring`)!;
const title = () => host.querySelector('.flow-panel h2')?.textContent;
const cards = () => [...host.querySelectorAll<HTMLElement>('.flow-panel button[data-row]')];
const front = () => host.querySelector<HTMLElement>('.flow-panel [data-depth="0"]')!;

describe('Queued\'s details', () => {
  it.each([['the phone', true], ['the computer', false]])('are cards of four things each, on %s: no reason, no history', async (_, phone) => {
    await show(phone);
    await click(station(0));
    expect(host.querySelector('.flow-panel header')!.textContent).toContain('10 cards');
    const state = board(), all = stations(state)[0].cards.map(c => closedCard(state, c));
    expect(cards().map(b => b.dataset.row)).toEqual(next.map(t => t.id)); // the queue's own order
    cards().forEach((b, i) => {
      const { id, time, title, status } = all[i];
      expect([b.textContent, b.getAttribute('aria-label')]).toEqual([id + time + status + title, `${id}, ${title}, ${status}`]);
    });
    expect(all.find(c => c.id === 'T1')!.title).toBe('Search finds parked ideas');
    expect(all.find(c => c.id === 'T2')!.title).toBe('Words of T2');
    expect(host.querySelector('.flow-panel')!.textContent).not.toMatch(new RegExp(`${WHY}|History|second line|a return`));
    expect([...host.querySelectorAll('.low-status[data-you]')].map(e => e.textContent)).toEqual(['Waits for you']); // the amber
  });

  it('open on the card that starts next; arrows, a swipe, a wheel and a press behind move through them', async () => {
    await show(false);
    await click(station(0));
    expect([front().dataset.row, document.activeElement]).toEqual(['T2', front()]);
    await key('ArrowDown');
    expect([front().dataset.row, document.activeElement]).toEqual(['T3', front()]);
    await key('ArrowUp'); await key('ArrowUp');
    expect(front().dataset.row).toBe('T1');
    await pointer(front(), 'down', 300); await pointer(front(), 'move', 390); await pointer(front(), 'up', 390);
    await click(front()); // the click that ends it opens nothing
    expect(front().dataset.row).toBe('T2');
    await act(async () => { front().dispatchEvent(new WheelEvent('wheel', { deltaY: 100, bubbles: true, cancelable: true })); });
    expect(front().dataset.row).toBe('T3');
    const behind = cards().find(b => b.dataset.row === 'T5')!;
    await pointer(behind, 'down', 300); await pointer(behind, 'up', 300); await click(behind);
    expect(front().dataset.row).toBe('T5');
    expect(opened).not.toHaveBeenCalled();
  });

  it('leave the focus where the designer types when the first card is queued, and take it from the map', async () => {
    const none = { ...board(), next: [], queueCards: {} } as unknown as BoardState, typing = document.createElement('input');
    host.before(typing);
    await show(false, none);
    await click(station(0));
    typing.focus();
    await show(false);
    expect([front().dataset.row, document.activeElement]).toEqual(['T2', typing]);
    typing.remove();
    await show(false, none);
    host.querySelector<HTMLElement>('.flow-close')!.focus();
    await show(false);
    expect(document.activeElement).toBe(front());
  });
  it('open a card\'s own window on a press, and keep the place, also when the card in front leaves the queue', async () => {
    await show(true);
    await click(station(0));
    await key('ArrowDown'); await key('ArrowDown');
    await click(front());
    expect(opened).toHaveBeenLastCalledWith({ kind: 'card', id: 'T4' }, true);
    await show(true); // the board's next push, the window over it
    expect(front().dataset.row).toBe('T4');
    await click(cards().find(b => b.dataset.row === 'T6')!, 5, 105, 0); // a screen reader's press on one behind
    expect(opened).toHaveBeenLastCalledWith({ kind: 'card', id: 'T6' }, true);
    await show(true, { ...board(), next: next.filter(t => t.id !== 'T6') } as BoardState);
    expect([front().dataset.row, document.activeElement]).toEqual(['T7', front()]); // the keys go on from there
    await key('Escape');
    expect(title()).toBeUndefined();
    expect(document.activeElement!.getAttribute('data-station')).toBe('0');
  });

  it('say so when nothing is queued', async () => {
    await show(true, { ...board(), next: [] } as BoardState);
    await click(station(0));
    expect(host.querySelector('.flow-panel-body')!.textContent).toBe('No cards here.');
  });
});

describe('a press on the empty canvas', () => {
  it.each([['the phone', true], ['the computer', false]])('closes any station\'s details, on %s; another station opens its own', async (_, phone) => {
    await show(phone);
    for (const [i, name] of ['Queued', 'Building', 'Review', 'PR checks', 'Landing CI', 'Ready', 'Release', 'Deploy', 'Prod'].entries()) {
      await click(station(i));
      expect(title()).toBe(name);
      await click(svg());
      expect(title(), name).toBeUndefined();
    }
    await click(station(0)); await click(station(2));
    expect(title()).toBe('Review');
    await click(host.querySelector('.flow-panel-body')!); // nor is a press on the details themselves
    expect(title()).toBe('Review');
  });

  it.each([['the phone', true], ['the computer', false]])('isn\'t a drag, a pinch or a scroll of the map, on %s', async (_, phone) => {
    await show(phone);
    await click(station(0));
    const hand = phone ? 'touch' : 'mouse';
    await pointer(svg(), 'down', 300, hand); await pointer(svg(), 'move', 340, hand); await pointer(svg(), 'move', 380, hand); await pointer(svg(), 'up', 380, hand);
    await click(svg());
    expect(title()).toBe('Queued');
    await wait(400);
    const touch = (type: string, points: number[]) => act(async () => {
      const e = new Event(type, { bubbles: true, cancelable: true });
      svg().dispatchEvent(Object.assign(e, { touches: points.map(y => ({ clientX: 100, clientY: y, target: svg() })), changedTouches: [] }));
    });
    await touch('touchstart', [300, 340]); await touch('touchmove', [280, 360]); await touch('touchmove', [250, 390]); await touch('touchend', []);
    await click(svg());
    expect(title()).toBe('Queued');
    await wait(400);
    await act(async () => { svg().dispatchEvent(new WheelEvent('wheel', { deltaY: 120, bubbles: true, cancelable: true })); });
    await wait(300);
    expect(title()).toBe('Queued');
    await click(svg());
    expect(title()).toBeUndefined();
  });
});

describe('the queued card\'s window', () => {
  it('has the History the details had, and nothing for a card with none', async () => {
    await act(async () => root.render(createElement(CardHistory, { id: 'T1', project: 'sample' })));
    await wait(10);
    expect(host.querySelector('details[data-history] > summary')!.textContent).toBe('History · 1 return');
    expect(host.textContent).toContain('a return');
    await act(async () => root.render(createElement(CardHistory, { key: 2, id: 'T99', project: 'sample' })));
    await wait(10);
    expect(host.textContent).toBe('');
  });
});
