// @vitest-environment jsdom
// T1064: every stop of the Flow map lists its cards as Queued does: number, time, a short title and one status, and a press
// opens the card's window. Every card here is made up.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { act, createElement } from '../board/node_modules/react';
import { createRoot, type Root } from '../board/node_modules/react-dom/client';
import { renderToStaticMarkup } from '../board/node_modules/react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { lineKey } from '../board/src/DoneLine';
import { Flow } from '../board/src/flow/Flow';
import { names, stations } from '../board/src/flow/model';
import { CardNow, landedIn, statusOf } from '../board/src/flow/StopList';
import { AgentsContext } from '../board/src/ly1/shape/CardFace';
import { ShapeContext, type ShapeValue } from '../board/src/ly1/shape/context';
import { TrackOpenContext } from '../board/src/ly1/shape/Track';
import { cardTitles } from '../core/board/card-titles.mjs';
import { landingWaitWords } from '../core/board/holder.mjs';
import { nowLine } from '../core/board/now-line.mjs';
import type { BoardState } from '../core/types';

type S = Record<string, any>;
(globalThis as S).IS_REACT_ACT_ENVIRONMENT = true;
const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
/** The designer's whole words, which no list shows. */
const ASKED = 'please look at this one again, it has been bothering me for days and I would like the lamp to dim slowly when it gets dark outside, not all at once';

describe('the titles the server sends', () => {
  let dir: string;
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 't1064-')); });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));
  const brief = (id: string, title: string) => fs.writeFileSync(path.join(dir, id + '-sample.md'), `# ${id}: ${title}\n\nTarget: x\n`);
  const lines = (...texts: string[]) => texts.map(text => ({ text }));

  it('are a landed card\'s brief\'s own, beside those of the cards at a stop, not every card the board follows', () => {
    brief('T1', 'A lamp that dims at dusk');
    fs.writeFileSync(path.join(dir, 'T3-none.md'), 'no heading here\n');
    expect(cardTitles(dir, { titles: { T9: 'At work', T8: 'Done long ago', T7: '' }, shown: ['T9', 'T7', 'T6'], lines: lines('The lamp dims (T1)', 'No brief (T2)', 'No title (T3)', 'No card at all') }))
      .toEqual({ now: { T9: 'At work' }, landed: { T1: 'A lamp that dims at dusk' } });
  });
  it('leave out a number with two landed lines, and one queued or at work again: its brief is not that line\'s', () => {
    for (const id of ['T1', 'T2', 'T3']) brief(id, 'Title of ' + id);
    expect(cardTitles(dir, { lines: lines('First go (T1)', 'Its later fix (T1)', 'An old card (T2)', 'Another (T3)'), busy: ['T2'] }).landed).toEqual({ T3: 'Title of T3' });
    // a finished card's follow-up has a stage alone, a landed one "merged"
    expect(cardTitles(dir, { lines: lines('An old card (T2)', 'Another (T3)'), stages: { T2: { stage: 'review' }, T3: { stage: 'merged' } } }).landed).toEqual({ T3: 'Title of T3' });
  });
  it('follow a brief that changes, and are none without a folder', () => {
    brief('T1', 'Before');
    const at = () => cardTitles(dir, { lines: lines('A line (T1)') }).landed.T1;
    expect(at()).toBe('Before');
    brief('T1', 'After');
    fs.utimesSync(path.join(dir, 'T1-sample.md'), new Date(), new Date(Date.now() + 5000));
    expect(at()).toBe('After');
    expect(cardTitles(path.join(dir, 'none'), { lines: lines('A line (T1)') })).toEqual({ now: {}, landed: {} });
  });
});

const take = (id: string) => ({ id, text: `${id}: ${ASKED}`, at: ago(300) });
/** A board with cards at every stop: `waits` as the server's nowLine has them. */
const sample = (more: S = {}): BoardState => ({
  project: { name: 'sample' }, next: [{ id: 'T10', text: ASKED, at: ago(200) }], queueCards: { T10: { title: 'Queued sample', wait: { on: 'you' } } },
  taken: [], answers: {}, queue: { decide: [], look: [] },
  progress: {
    started: ['T21', 'T22', 'T23', 'T24', 'T25', 'T31', 'T32', 'T33', 'T34', 'T41', 'T42', 'T43', 'T51', 'T52', 'T53', 'T54'].map(take),
    members: { eng1: ['T21'], eng2: ['T22'], eng3: ['T23'], eng4: ['T24'], eng5: ['T25'] },
    stages: {
      T21: { stage: 'building', who: 'eng1', step: 2, steps: 5 }, T22: { stage: 'building', who: 'eng2' }, T23: { stage: 'building', who: 'eng3', step: 1, steps: 3 },
      T24: { stage: 'building', who: 'eng4' }, T25: { stage: 'building', who: 'eng5' },
      T31: { stage: 'review', who: 'eng1' }, T32: { stage: 'you', who: 'eng1' }, T33: { stage: 'review', who: 'eng2' }, T34: { stage: 'review', who: 'a session', outside: true },
      T41: { stage: 'checks', checks: { state: 'running' } }, T42: { stage: 'checks', checks: { state: 'failed' } }, T43: { stage: 'checks', checks: { state: 'passed' } },
      T51: { stage: 'landing' }, T52: { stage: 'landing' }, T53: { stage: 'landing' }, T54: { stage: 'landing' },
    },
  },
  waiting: { eng4: { kind: 'blocked', text: 'the sample folder is gone and nothing can be read', at: ago(8) }, eng5: { kind: 'blocked', text: 'its run ended badly (exit 1: usage limit reached)', at: ago(9) } },
  holders: {
    T21: { kind: 'member', who: 'eng1', lead: 'eng1 building', at: ago(50) }, T51: { kind: 'landing', who: 'landing', lead: 'Landing · suite', at: ago(4) },
    T52: { kind: 'landing', who: 'landing', lead: 'In landing queue', at: ago(10) }, T53: { kind: 'landing', who: 'landing', lead: 'In landing queue', at: ago(20) },
    T54: { kind: 'pm', who: 'PM', lead: 'PM · landing failed', at: ago(30) },
  },
  landingProgress: { cards: ['T51'], at: ago(4), step: 'whole suite', stepAt: ago(3) },
  nowLine: { text: '', doing: [], waits: { T21: 'work', T22: 'work', T23: 'pc', T24: 'stop', T25: 'limit', T31: 'pm', T32: 'you', T33: 'pmLate', T34: 'work', T41: 'work', T42: 'stop', T43: 'pm', T51: 'work', T52: 'work', T53: 'work', T54: 'stop' }, turns: ['T51', 'T53', 'T52'] },
  cardTitles: { now: { T21: 'A lamp that dims at dusk' }, landed: { T61: 'The door knows who knocks', T91: 'The grid has its own colour' } },
  doneGroups: [
    { version: null, status: 'none', count: 2, cards: [{ id: 'T61', text: ASKED, at: ago(400) }, { text: 'A line with no number', at: ago(500) }] },
    { version: 'v2.4.0', status: 'planned', count: 5, cards: [{ id: 'T71', text: ASKED, at: ago(600) }, { id: 'T72', text: ASKED, at: ago(700) }] },
    { version: 'v2.5.0', status: 'planned', count: 1, cards: [{ id: 'T65', text: ASKED, at: ago(800) }] },
  ],
  completed: {
    releases: [{ tag: 'v2.3.0', date: ago(1500), count: 2 }, { tag: 'v2.2.0', date: ago(4500), count: 2 }, { tag: 'v2.1.0', date: ago(9000), count: 2 }],
    lines: [['v2.3.0', `${ASKED} (T81)`], ['v2.3.0', `${ASKED} (T82)`], ['v2.2.0', `${ASKED} (T91)`], ['v2.2.0', 'A lamp nobody numbered'], ['v2.1.0', `${ASKED} (T92)`], ['v2.1.0', 'A shade nobody numbered']]
      .map(([release, text], i) => ({ release, text, id: 'F' + i, by: 'position' })),
  },
  releases: { latest: 'v2.3.0', count: 3, next: 'v2.4.0', versions: [{ version: 'v2.4.0', status: 'ready', lines: [], total: 5 }, { version: 'v2.5.0', status: 'planned', lines: [], total: 1 }],
    deploy: { next: { version: 'v2.3.0', command: 'sample deploy' }, versions: { 'v2.2.0': { deployedAt: ago(4000) }, 'v2.1.0': { deployedAt: ago(8000) } } } },
  ...more,
}) as unknown as BoardState;

/** Each card's status at a stop, a tag with its colour. */
const said = (state: BoardState, station: number) => Object.fromEntries(stations(state)[station]!.cards.map(c => {
  const { words = '', tags, said } = statusOf(state, c, station);
  expect(said).toBe(words + tags.map(t => t.name).join(''));
  return [c.id, tags.length ? [tags[0]!.name, tags[0]!.variant] : words];
}));

describe('a card\'s one status', () => {
  it('in Building: its step when it has reported one, what it waits for, or that it stopped', () => {
    expect(said(sample(), 1)).toEqual({ T21: 'Step 2 of 5', T22: '', T23: ['Waits for the PC', 'muted'], T24: ['Blocked', 'error'], T25: ['Usage limit', 'error'] });
  });
  it('a question the PM has just got is no wait in Building, as its station has it', () => {
    const state = sample() as unknown as S;
    state.nowLine.waits.T21 = 'pm';
    expect(said(state as BoardState, 1).T21).toBe('Step 2 of 5');
  });
});

describe('past Building', () => {
  it('Review, PR checks and Landing CI say what is happening, what a card waits for, or that it failed', () => {
    expect(said(sample(), 2)).toEqual({ T31: 'Being reviewed', T32: ['Waits for you', 'caution'], T33: ['Waits for the PM', 'muted'], T34: 'Reviewed' });
    expect(said(sample(), 3)).toEqual({ T41: 'Checks running', T42: ['Checks failed', 'error'], T43: 'Being reviewed' });
    // of the two that wait for their turn, the first in the queue is next; the other's stop says it all
    expect(said(sample(), 4)).toEqual({ T51: 'Landing now', T52: '', T53: 'Next to land', T54: ['Landing failed', 'error'] });
  });
  /** Landing CI as the server has it: each card's entry in the queue, in the order they were approved. */
  const landing = (queue: Record<string, S>, runner: S, isBase?: (a: string, b: string) => boolean) => {
    const ids = Object.keys(queue), held = ids.map(id => ({ id, codes: [id], branch: 'feature/' + id.toLowerCase(), ...queue[id] })), round = runner.cards as string[] | undefined;
    const progress = { started: ids.map(take), members: {}, stages: Object.fromEntries(ids.map(id => [id, { stage: 'landing' }])), facts: Object.fromEntries(ids.map(id => [id, { waiting: queue[id]!.waiting }])) };
    const holders = Object.fromEntries(ids.map(id => [id, { kind: 'landing', who: 'landing', lead: 'Landing · ' + landingWaitWords(queue[id]!.waiting), at: queue[id]!.waiting?.since }]));
    return sample({ progress, holders, landingProgress: round && { cards: round, at: ago(4), step: 'whole suite', stepAt: ago(3) }, nowLine: nowLine({ project: 'sample', progress, holders, landing: runner, held, isBase }) });
  };
  it('a card held up because nothing can land says why in Landing CI and in its window; one that waits for something else keeps its own', () => {
    const at = (on: string, runner: S) => landing({ T53: { waiting: { on, since: ago(9) } }, T52: { waiting: { on: 'card', card: 'T53', since: ago(9) } }, T55: { waiting: { on: 'checks', since: ago(9) } }, T56: {} }, { state: 'idle', ...runner });
    const paused = at('paused', { paused: { why: 'a sample first' } }), failing = at('main', { mainRed: { files: ['a.test.ts'] } });
    expect(said(paused, 4)).toEqual({ T53: ['Landing paused', 'muted'], T52: ['On hold', 'muted'], T55: ['Waits for checks', 'muted'], T56: ['Landing paused', 'muted'] });
    expect(said(failing, 4)).toEqual({ T53: ['Waits for a fix', 'muted'], T52: ['On hold', 'muted'], T55: ['Waits for checks', 'muted'], T56: ['Waits for a fix', 'muted'] });
    const window = (state: BoardState) => renderToStaticMarkup(createElement(CardNow, { state, id: 'T53' })).replace(/<[^>]+>/g, ' ');
    expect(window(paused)).toMatch(/Landing CI · Landing paused .*waiting for landing to resume/);
    expect(window(failing)).toMatch(/Landing CI · Waits for a fix .*waiting for the project&#x27;s own tests to pass/);
  });
  it('the next to land is the first the runner takes: by approval, not by how long its wait has been, a base before what is built on it', () => {
    // T1 approved first, its checks passed after T2's; T3 is landing
    const queue = { T3: { at: ago(70), sha: 'c' }, T1: { at: ago(60), sha: 'a', waiting: { on: 'pc', since: ago(40) } }, T2: { at: ago(55), sha: 'b', waiting: { on: 'pc', since: ago(55) } } }, runner = { state: 'running', cards: ['T3'] };
    expect(said(landing(queue, runner), 4)).toEqual({ T3: 'Landing now', T1: 'Next to land', T2: '' });
    expect(said(landing(queue, runner, (a, b) => a === 'b' && b === 'a'), 4)).toEqual({ T3: 'Landing now', T1: '', T2: 'Next to land' });
  });
  it('an older server\'s state, with no waits, still says what stopped', () => {
    expect(said(sample({ nowLine: undefined }), 3)).toEqual({ T41: '', T42: ['Checks failed', 'error'], T43: '' });
  });
});

let host: HTMLDivElement, root: Root, opened: ReturnType<typeof vi.fn>;
beforeEach(() => {
  opened = vi.fn();
  window.matchMedia = (q => ({ matches: q.includes('reduce'), media: q, addEventListener() {}, removeEventListener() {} })) as never;
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.stubGlobal('fetch', async () => ({ ok: true, json: async () => ({ last: null, cards: Object.fromEntries(['T21', 'T31'].map(id => [id, { backs: [{ at: ago(90), why: 'a return', notice: null }], queue: [], rounds: [] }])) }) }));
  (SVGElement.prototype as unknown as S).getScreenCTM = () => ({ a: 1, e: 0, f: 0 });
  Object.assign(SVGElement.prototype, { getTotalLength: () => 100, getPointAtLength: (x: number) => ({ x, y: 0 }) });
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
async function show(state = sample(), phone = false) {
  const m = { deployGo: () => {}, cut: null, slots: [], answered: [] } as unknown as ShapeValue['m'];
  await act(async () => root.render(createElement(TrackOpenContext.Provider, { value: { opened: null, keyOf: () => undefined, opens: () => true } },
    createElement(ShapeContext.Provider, { value: { state, m, open: opened } as unknown as ShapeValue }, createElement(AgentsContext.Provider, { value: [] }, createElement(Flow, { state, phone }))))));
  await act(async () => { await new Promise(r => setTimeout(r, 20)); });
}
const station = (i: number) => act(async () => { host.querySelector(`[data-station="${i}"]`)!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); });
const key = (k: string) => act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })); });
const panel = () => host.querySelector('.flow-panel');
const rows = () => [...panel()!.querySelectorAll<HTMLElement>('[data-row]')];
const STOPS = names.map((_, i) => i);

describe.each(STOPS.map(i => [names[i]!, i] as const))('%s\'s list', (_, i) => {
  it('is Queued\'s own cards, with no whole request, worker\'s name or History, on a computer and a phone', async () => {
    for (const phone of [false, true]) {
      await show(sample(), phone);
      await station(i);
      expect(rows().length).toBeGreaterThan(0);
      for (const r of rows()) {
        expect([r.tagName, r.className, r.closest('section')!.className]).toEqual(['BUTTON', 'queue-card', 'queue-list']);
        const numbered = /^T\d/.test(r.dataset.row!), over = [...r.children].map(c => c.className);
        expect(over.at(-1)).toBe('queue-title');
        if (numbered) expect([over, r.querySelector('b')!.textContent]).toEqual([['queue-line', 'queue-title'], r.dataset.row]);
        else expect([r.querySelector('b'), r.textContent]).toEqual([null, expect.not.stringMatching(/Line \d|F\d/)]);
        expect(r.getAttribute('aria-label')).toMatch(numbered ? new RegExp(`^${r.dataset.row}, `) : /^A (line|lamp|shade)/);
        if (i > 4) expect(r.querySelector('.queue-words, .queue-tags')).toBeNull(); // the head says it
      }
      expect(panel()!.querySelector('.queue-list details, article')).toBeNull();
      expect(panel()!.textContent).not.toMatch(/eng\d|History|a return|not all at once/);
      await act(async () => { host.querySelector<HTMLElement>('.flow-close')!.click(); });
    }
  });
  it('takes the focus, opens a card on a press and gives the focus back to it; Escape closes the list', async () => {
    await show();
    await station(i);
    // Prod's are folded under its notes: nothing in them takes the focus unseen
    if (i < 8) expect(document.activeElement).toBe(rows()[0]);
    else expect(panel()!.contains(document.activeElement)).toBe(false);
    const last = rows().at(-1)!;
    await act(async () => last.click());
    expect(opened).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'card', id: last.dataset.row }), true);
    expect(document.activeElement).toBe(last);
    await key('Escape');
    expect(panel()).toBeNull();
    expect(document.activeElement!.getAttribute('data-station')).toBe(String(i));
  });
});

describe('a card in a list', () => {
  it('has its brief\'s title, or the start of its own words cut at a word, and says all of it in its name', async () => {
    await show();
    await station(1);
    const [one, two, pc] = rows();
    expect([one!.textContent, one!.getAttribute('aria-label')]).toEqual(['T2150mStep 2 of 5A lamp that dims at dusk', 'T21, A lamp that dims at dusk. Step 2 of 5']);
    expect(two!.querySelector('.queue-title')!.textContent).toMatch(/^please look at this one again, .*[a-z]…$/);
    expect(two!.getAttribute('aria-label')).not.toMatch(/\. $/);
    expect([pc!.querySelector('.queue-tags')!.textContent, pc!.getAttribute('aria-label')!.endsWith('. Waits for the PC')]).toEqual(['Waits for the PC', true]);
  });
});

describe('a list that empties', () => {
  it('leaves the focus on the close button, so Escape still closes the details', async () => {
    const one = sample(), none = structuredClone(one) as unknown as S;
    for (const s of [one as unknown as S, none]) s.progress.started = s.progress.started.filter((t: S) => !/^T4[23]/.test(t.id));
    none.progress.started = none.progress.started.filter((t: S) => t.id !== 'T41');
    await show(one);
    await station(3);
    expect((document.activeElement as HTMLElement).dataset.row).toBe('T41');
    await show(none as BoardState);
    expect([rows().length, document.activeElement!.className]).toEqual([0, 'flow-close']);
    await key('Escape');
    expect(panel()).toBeNull();
  });
});

describe('a card\'s window', () => {
  it('has no "Now" that only repeats its first line', () => {
    const at = (lead: string) => { const s = sample() as unknown as S; s.holders.T21.lead = lead; return renderToStaticMarkup(createElement(CardNow, { state: s as BoardState, id: 'T21' })); };
    expect(at('eng1 building')).not.toContain('<dt>Now</dt>');
    expect(at('eng1 stopped · reason unknown')).toContain('<dt>Now</dt>');
  });
});

describe('the last four stops', () => {
  const versions = () => [...panel()!.querySelectorAll<HTMLElement>('[data-version]')].map(v => [v.dataset.version, [...v.querySelectorAll<HTMLElement>('[data-row]')].map(r => r.dataset.row)]);
  it('list each version\'s own cards under its head, with its buttons, its count of the rest and its folds', async () => {
    await show();
    await station(5);
    expect(rows().map(r => r.dataset.row)).toEqual(['T61', expect.stringMatching(/^Line/), 'T65']);
    expect(versions()).toEqual([['v2.5.0', ['T65']]]);
    expect(rows()[0]!.textContent).toBe('T616hThe door knows who knocks');
    await station(6);
    expect(versions()).toEqual([['v2.4.0', ['T71', 'T72']]]);
    expect([!!panel()!.querySelector('[data-release-open]'), panel()!.querySelector('[data-more]')!.textContent]).toEqual([true, 'and 3 more']);
    await station(7);
    expect(versions()).toEqual([['v2.3.0', ['T81', 'T82']]]);
    expect(panel()!.querySelector('[data-deploy]')).not.toBeNull();
    await station(8);
    expect(versions().map(([v, r]) => [v, r!.length])).toEqual([['v2.2.0', 2], ['v2.1.0', 2]]);
    expect([...panel()!.querySelectorAll('summary')].map(s => s.textContent!.replace(/ · deployed.*/, ''))).toEqual(['2 cards', 'v2.1.0 · 2 cards']);
  });
  it('a line is in the version that has its words, though an earlier one has its number', () => {
    const state = sample({ doneGroups: [{ version: 'v2.4.0', status: 'planned', count: 1, cards: [{ id: 'T61', text: 'Its later fix (T61)' }] }, { version: null, status: 'none', count: 1, cards: [{ id: 'T61', text: 'First go (T61)' }] }] });
    expect(['First go (T61)', 'Its later fix (T61)', 'Words the plan has not (T61)', 'Nowhere (T99)'].map(t => landedIn(state, t))).toEqual(['Not in a release yet', 'Planned for v2.4.0', 'Planned for v2.4.0', undefined]);
  });
  it('the first version with a card has the focus, though one before it has none', async () => {
    await show(sample({ doneGroups: [{ version: 'v2.4.0', status: 'planned', count: 0, cards: [] }, { version: 'v2.5.0', status: 'planned', count: 0, cards: [] }, { version: 'v2.6.0', status: 'planned', count: 1, cards: [{ id: 'T65', text: ASKED, at: ago(800) }] }] }));
    await station(5);
    expect((document.activeElement as HTMLElement).dataset.row).toBe('T65');
  });
  it('a line is pressed with its version, since two can have the same words', async () => {
    await show();
    await station(8);
    const last = rows().at(-1)!;
    await act(async () => last.click());
    expect(opened).toHaveBeenLastCalledWith({ kind: 'card', id: last.dataset.row, line: 'A shade nobody numbered', version: 'v2.1.0' }, true);
    const line = (release: string) => ({ text: 'The same words', release, by: 'position' as const });
    expect(lineKey(line('v2.1.0'))).not.toBe(lineKey(line('v2.2.0')));
  });
  it('an old line has its words alone: no number and no time', async () => {
    await show();
    await station(8);
    expect(rows().at(-1)!.textContent).toBe('A shade nobody numbered');
    expect(rows().at(-1)!.querySelector('.queue-line')).toBeNull();
  });
  it('Escape closes the details from a head\'s button too', async () => {
    await show();
    await station(7);
    await act(async () => panel()!.querySelector<HTMLElement>('[data-deploy] button, .flow-close')!.focus());
    await key('Escape');
    expect(panel()).toBeNull();
  });
});
