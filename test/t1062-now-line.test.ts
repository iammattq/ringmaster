// @vitest-environment jsdom
// T1062: the plain sentence over the Flow map, and what the map's stations say of the same facts. Every project, title and
// person here is made up. In a browser: board/e2e/t1062.mjs, on the PC.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, createElement } from '../board/node_modules/react';
import { createRoot, type Root } from '../board/node_modules/react-dom/client';
import { landingCaption, stations } from '../board/src/flow/model';
import { fromItsStart, pcJobs, runsSince } from '../core/board/state.mjs';
import { landingLine, landingProgress } from '../core/landing-line.mjs';
import { holderOf } from '../core/board/holder.mjs';
import type { BoardState } from '../core/types';
import { clock, endsAbout, inFlight, nowLine, nowWords, stationWait, usualSecs } from '../core/board/now-line.mjs';

const now = Date.parse('2026-03-10T12:00:00-05:00');
/** `mins` from now, as the board's computer writes its times */
const at = (mins: number) => new Date(now + mins * 60000 - 5 * 3600000).toISOString().slice(0, 19) + '-05:00';

type Facts = Record<string, any>;
/** A board of Harbor's with these cards in flight, `{ T1: 'building' }`: each built by a worker of its own, w1 for T1. */
function board(stages: Record<string, string>, more: Facts = {}, outside: string[] = []) {
  const who = (id: string) => 'w' + id.slice(1);
  return nowLine({
    project: 'harbor', now, watch: { at: at(-3), people: {} }, inReview: [], next: [],
    progress: {
      stages: Object.fromEntries(Object.entries(stages).map(([id, stage]) => [id, { stage, who: who(id), ...(outside.includes(id) ? { outside: true } : {}), ...(stage === 'checks' ? { checks: { state: 'running' } } : {}) }])),
      started: Object.keys(stages).map(id => ({ id })),
      members: Object.fromEntries(Object.keys(stages).map(id => [who(id), [id]])), facts: more.facts ?? {},
    }, ...more,
  });
}
const job = (more: Facts) => ({ tree: '/work', machine: 'pc', state: 'waiting', since: at(-10), project: 'harbor', kind: 'suite', label: 'some-tests', ...more });
/** Card `id`'s worker's job in the PC's line: connected or not, it hasn't started */
const inLine = (id: string, more: Facts = {}) => job({ member: 'w' + id.slice(1), branch: `feature/${id.toLowerCase()}-thing`, ...more });
const timing = (more: Facts = {}) => job({ project: 'lanternfish', kind: 'bench', label: 'speed', state: 'running', since: at(-31), startedAt: at(-30), usual: 85 * 60, ...more });
const say = (line: ReturnType<typeof board>, needs: Facts = { count: 0 }, when = now) => { const w = nowWords(line, needs as { count: number }, when); return `${w.happening} ${w.needs}`; };

describe('what leads', () => {
  it('waits for the PC: whose work has it, and until when', () => {
    const line = board({ T1: 'building', T2: 'landing' }, { jobs: [timing(), inLine('T1'), job({ main: true, label: 'landing T2' })], landing: { state: 'running', cards: ['T2'] } });
    expect(line.waits).toEqual({ T1: 'pc', T2: 'pc' });
    expect(say(line)).toBe("Waiting for your PC: Lanternfish's timing runs have it until about 1 pm. Nothing needs you.");
    expect(line.text).toBe("Waiting for your PC: Lanternfish's timing runs have it until about 1 pm."); // for a page that makes none
  });
  it('is moving: what is being done, never how many', () => {
    expect(say(board({ T1: 'building', T2: 'review', T3: 'checks', T4: 'building' }))).toBe('Work is moving: things are being built, reviewed and tested. Nothing needs you.');
    expect(say(board({ T1: 'building' }))).toBe('Work is moving: one thing is being built. Nothing needs you.');
  });
  it("names a night's timing runs while they have the PC, though no card waits for them", () => {
    const line = board({ T1: 'building' }, { jobs: [timing({ project: 'harbor', later: 'T8', member: 'w1' }), inLine('T1')] });
    expect(say(line)).toBe("Waiting for your PC: this project's timing runs have it until about 1 pm. Nothing needs you.");
    expect(board({ T1: 'building' }, { jobs: [inLine('T1', { later: 'T1' })] }).waits).toEqual({ T1: 'work' });
  });
  it("gives no reason when none of the board's own jobs has the PC and the wait is long", () => {
    expect(say(board({ T1: 'building' }, { jobs: [inLine('T1', { since: at(-5) })] }))).toBe('Waiting for your PC to start its next job. Nothing needs you.');
    expect(say(board({ T1: 'building' }, { jobs: [inLine('T1', { since: at(-15) })] }))).toBe('Waiting for your PC. Nothing needs you.');
    // its turn has just come: it's being got ready
    expect(say(board({ T1: 'building' }, { jobs: [inLine('T1', { since: at(-15), state: 'running' })] }))).toBe('Waiting for your PC to start its next job. Nothing needs you.');
  });
  it("says a card is with the PM, at its station too, while the designer hasn't been asked", () => {
    const line = board({ T1: 'you' }, { asks: false });
    expect([say(line), stationWait(['T1'], line)]).toEqual(['Work is moving: one thing is being reviewed. Nothing needs you.', 'pm']);
    const old = board({ T1: 'you' }, { asks: false, holders: { T1: { kind: 'you', at: at(-60) } } });
    expect(say(old)).toBe('Work is waiting for the PM to look at it. Nothing needs you.');
  });
  it("doesn't call a worker's question to the PM building", () => {
    expect(say(board({ T1: 'building', T2: 'building' }, { waiting: { w1: { kind: 'question', to: 'pm' }, w2: { kind: 'question', to: 'pm' } } }))).toBe('Work is moving: things are being worked on. Nothing needs you.');
  });
  it("waits for the PM once most cards have been with it past the board's own limit; before that it's being reviewed", () => {
    const pm = (mins: number) => ({ kind: 'pm', who: 'PM', at: at(-mins), late: 20 }), stages = { T1: 'review', T2: 'review' };
    expect(say(board(stages, { holders: { T1: pm(5), T2: pm(15) } }))).toBe('Work is moving: things are being reviewed. Nothing needs you.');
    const line = board(stages, { holders: { T1: pm(21), T2: pm(300) } });
    expect(say(line)).toBe('Work is waiting for the PM to look at it. Nothing needs you.');
    expect(stationWait(['T1', 'T2'], line)).toBe('pmLate');
    expect(say(board({ ...stages, T3: 'building' }, { holders: { T1: pm(21), T2: pm(300) } }))).toBe('Most work is waiting for the PM to look at it. Nothing needs you.');
    // a tie is moving
    expect(say(board({ T1: 'review', T3: 'building' }, { holders: { T1: pm(300) } }))).toBe('Work is moving: things are being built. Nothing needs you.');
  });
  it('waits for the PC when finished work waits for checks that are still in its line', () => {
    const held = [{ codes: ['T1'], waiting: { on: 'checks' } }], checks = job({ main: true, label: 'pr suite feature/t1-thing' });
    expect(board({ T1: 'landing' }, { held, jobs: [checks] }).waits).toEqual({ T1: 'pc' });
    expect(board({ T1: 'landing' }, { held, jobs: [{ ...checks, startedAt: at(-1) }] }).waits).toEqual({ T1: 'checks' });
  });
  it('waits for the designer', () => {
    expect(say(board({ T1: 'you', T2: 'you' }), { count: 2 })).toBe('Everything is waiting for you. 2 things need you.');
    expect(say(board({ T1: 'you', T2: 'you', T3: 'building' }), { count: 2 })).toBe('Most work is waiting for you. 2 things need you.');
  });
  it('never says it waits for the designer while For you is empty', () => {
    expect(say(board({ T1: 'you' }))).toBe('Work is moving: one thing is being worked on. Nothing needs you.');
  });
  it('is stopped at landing: paused, or its own tests failing, while finished work waits for it', () => {
    const held = [{ codes: ['T2'], waiting: { on: 'paused' } }], stages = { T1: 'building', T2: 'landing' };
    expect(say(board(stages, { held, landing: { state: 'idle', paused: { why: 'T9 first' } } }))).toBe('Finished work is waiting: landing is paused. Nothing needs you.');
    expect(say(board(stages, { held, landing: { state: 'idle', mainRed: { files: ['a.test.ts'] } } }))).toBe("Finished work can't go in: the project's own tests are failing. Nothing needs you.");
    expect(say(board({ T1: 'building' }, { landing: { state: 'idle', paused: { why: 'T9 first' } } }))).toMatch(/^Work is moving/); // nothing waits for it
  });
  it('is stopped by a usage limit, until it ends', () => {
    const waiting = { w1: { kind: 'blocked', text: 'Codex reports its weekly limit is used up (100%)' } };
    const watch = { at: at(-3), people: {}, codex: { limit: { resetsAt: at(168), card: 'T1' } } };
    expect(say(board({ T1: 'building' }, { waiting, watch }))).toBe('Work has stopped until about 3 pm: the workers reached their usage limit. Nothing needs you.');
    // another card's limit isn't known to be the one that stopped them
    expect(say(board({ T1: 'building' }, { waiting, watch: { ...watch, codex: { limit: { resetsAt: at(168), card: 'T9' } } } }))).toBe('Work has stopped: the workers reached their usage limit. Nothing needs you.');
    expect(say(board({ T1: 'building', T2: 'building' }, { waiting, watch: { at: at(-3) } }))).toBe('Some work has stopped: the workers reached their usage limit. Nothing needs you.');
    expect(say(board({ T1: 'building', T2: 'building', T3: 'building' }, { waiting, watch }))).toMatch(/^Work is moving/);
    expect(say(board({ T1: 'building' }, { waiting, watch: { ...watch, codex: { limit: { resetsAt: '2026-03-13T09:00:00-05:00', card: 'T1' } } } }))).toMatch(/until about 9 am on Friday:/);
  });
  it("can't tell with old facts, and says from when they are", () => {
    const line = board({ T1: 'building' }, { watch: { at: at(-20) } });
    expect(say(line)).toBe("Can't tell what's happening: the last update was at 11:40 am. Nothing needed you then.");
    expect(say(line, { count: 3 })).toMatch(/3 things need you\.$/);
    expect(say(board({ T1: 'building' }, { watch: { at: at(-1), blindSince: at(-60) } }))).toMatch(/the last update was at 11 am\./);
    expect(say(board({}, { watch: { at: '2026-03-06T18:00:00-05:00' } }))).toMatch(/the last update was on Friday\./);
    expect(say(board({ T1: 'building' }, { watch: null }))).toBe("Can't tell what's happening: no update has come in yet. Nothing needs you.");
    // a page left open: the same facts grow old on it
    const fresh = board({ T1: 'building' });
    expect([say(fresh), say(fresh, { count: 0 }, now + 13 * 60000)].map(s => s.slice(0, 10))).toEqual(['Work is mo', "Can't tell"]);
  });
  it("says the PC can't be reached, while there's work", () => {
    expect(say(board({ T1: 'building' }, { away: at(-40) }), { count: 1, title: 'PC set up but unreachable since 11:20', tell: true }))
      .toBe("Your PC hasn't answered since 11:20 am, so work that needs it can't go on. One thing needs you.");
    expect(say(board({}, { away: at(-40) }))).toBe('Nothing is running right now. Nothing needs you.');
  });
  it('has nothing running, or nothing yet', () => {
    expect(say(board({}, { next: [{ id: 'T5' }] }))).toBe('Nothing is running right now. Nothing needs you.');
    expect(say(board({}, { any: false, watch: null }))).toBe('Nothing has started yet. Nothing needs you.');
  });
  it('is on hold, stopped on a problem, or waiting for the last checks', () => {
    expect(say(board({ T1: 'building' }, { waiting: { w1: { kind: 'project', text: 'x' } } }))).toBe('Work is on hold until something else is done. Nothing needs you.');
    expect(say(board({ T1: 'building' }, { waiting: { w1: { kind: 'blocked', text: 'no key' } } }))).toBe('Work has stopped on a problem. Nothing needs you.');
    expect(say(board({ T1: 'landing' }, { held: [{ codes: ['T1'], waiting: { on: 'checks' } }] }))).toBe('Finished work is waiting for its last checks. Nothing needs you.');
  });
});

describe('ties', () => {
  const pc = [timing(), inLine('T1')];
  it('goes to work that moves, then the PC, then the designer', () => {
    expect(say(board({ T1: 'building', T2: 'building' }, { jobs: pc }))).toMatch(/^Work is moving/);
    expect(say(board({ T1: 'building', T2: 'you' }, { jobs: pc }), { count: 1, title: 'Tide table export' })).toMatch(/^Some work waits for your PC: /);
    expect(say(board({ T1: 'building', T2: 'you', T3: 'you' }, { jobs: pc }), { count: 2 })).toMatch(/^Most work is waiting for you\./);
  });
  it('old facts lead over the PC being away, that over landing, that over a limit, that over the rest', () => {
    const all = { away: at(-40), held: [{ codes: ['T2'], waiting: { on: 'paused' } }], landing: { state: 'idle', paused: { why: 'x' } }, jobs: pc,
      waiting: { w3: { kind: 'blocked', text: 'Codex reports its weekly limit is used up (100%)' } } };
    const cards = { T1: 'building', T2: 'landing', T3: 'building' };
    const lead = (more: Facts) => say(board(cards, { ...all, ...more })).slice(0, 14);
    expect(lead({ watch: { at: at(-20) } })).toBe("Can't tell wha");
    expect(lead({})).toBe("Your PC hasn't");
    expect(lead({ away: null })).toBe('Finished work ');
    expect(lead({ away: null, landing: null })).toBe('Some work has ');
    expect(lead({ away: null, landing: null, waiting: {}, held: [{ codes: ['T2'], waiting: { on: 'release' } }] })).toBe('Work is moving');
  });
});

describe('who has the PC', () => {
  const waits = (...jobs: Facts[]) => nowWords(board({ T1: 'building' }, { jobs: [...jobs, inLine('T1')] }), { count: 0 }, now).happening;
  it('gives no time with nothing to go by, and never one that has gone', () => {
    expect(waits(timing({ usual: null }))).toBe("Waiting for your PC: Lanternfish's timing runs have it.");
    expect(waits(timing({ usual: 20 * 60 }))).toBe("Waiting for your PC: Lanternfish's timing runs are taking longer than usual.");
    const line = board({ T1: 'building' }, { jobs: [timing(), inLine('T1')] });
    expect(say({ ...line, seen: at(60) }, { count: 0 }, now + 60 * 60000)).toMatch(/taking longer than usual/); // at 1 pm sharp
  });
  it('is this project, another, or nobody yet', () => {
    expect(waits(timing({ project: 'harbor', member: 'w8', kind: 'capture', usual: null }))).toBe("Waiting for your PC: this project's pictures have it.");
    expect(waits(timing({ project: null, usual: null }))).toBe("Waiting for your PC: another project's timing runs have it.");
    expect(waits()).toBe('Waiting for your PC to start its next job.');
    expect(waits(job({ project: 'lanternfish', state: 'running', startedAt: at(-1), usual: 90 }))).toBe("Waiting for your PC: it's working through short jobs.");
  });
  it('is a timing run before any other, and never one put off to the night', () => {
    const long = job({ project: 'harbor', member: 'w9', state: 'running', startedAt: at(-50), kind: 'build' });
    expect(waits(long, timing({ usual: null }))).toMatch(/Lanternfish's timing runs/);
    expect(waits(long, timing({ usual: null, startedAt: undefined, state: 'waiting', later: 'T7' }))).toMatch(/this project's builds/);
    expect(board({ T1: 'building' }, { jobs: [timing(), inLine('T1', { later: 'T1' })] }).waits.T1).toBe('work');
  });
  it('rounds up, by the clock the time was written with', () => {
    expect(endsAbout('2026-03-10T11:09:10-05:00', 55 * 60)).toBe('2026-03-10T12:15:00-05:00');
    expect(clock(endsAbout('2026-03-10T11:09:10-05:00', 12 * 60))).toBe('11:25 am');
    expect(['2026-03-10T00:00:00Z', '2026-03-10T12:30:00Z', '2026-03-10T13:00:00+02:00'].map(clock)).toEqual(['12 am', '12:30 pm', '1 pm']);
  });
  it('knows a usual time from its own past runs, or its kind\'s when they agree', () => {
    const run = (label: string, secs: number, code = 0) => ({ machine: 'pc', kind: 'bench', label, secs, code });
    expect(usualSecs([run('speed', 600), run('speed', 700), run('speed', 9, 1), run('other', 5)], { label: 'speed', kind: 'bench' })).toBe(700);
    expect(usualSecs([run('a', 600), run('b', 700), run('c', 800)], { label: 'speed', kind: 'bench' })).toBe(700);
    expect(usualSecs([run('a', 10), run('b', 700), run('c', 2800)], { label: 'speed', kind: 'bench' })).toBe(null);
    expect(usualSecs([run('a', 600), run('b', 700)], { label: 'speed', kind: 'bench' })).toBe(null);
  });
});

describe('what a card waits for', () => {
  it('has been in line for two minutes, with none of its own jobs started', () => {
    const waits = (...jobs: Facts[]) => board({ T1: 'building' }, { jobs }).waits.T1;
    expect(waits(inLine('T1', { since: at(-1) }))).toBe('work'); // every job waits a little: the sentence would never be still
    expect(waits(inLine('T1', { state: 'running' }))).toBe('pc'); // reached the PC and waits there: no startedAt
    expect(waits(inLine('T1'), inLine('T1', { startedAt: at(-1), state: 'running' }))).toBe('work');
    expect(waits(inLine('T1', { machine: 'mac' }))).toBe('work');
    expect(waits(inLine('T1', { member: 'w2', branch: 'feature/t2-other' }))).toBe('work');
  });
  it('is its PR\'s run in line, or the landing\'s for a card ready for the next', () => {
    const jobs = [timing(), job({ main: true, label: 'pr suite feature/t3-thing', branch: 'main' }), job({ main: true, label: 'landing T4', branch: 'main' })];
    const line = board({ T3: 'checks', T4: 'landing', T5: 'landing', T6: 'landing', T7: 'checks' }, { jobs,
      landing: { state: 'running', cards: ['T4'] }, held: [{ codes: ['T4'], waiting: { on: 'pc' } }, { codes: ['T5'], waiting: { on: 'pc' } }, { codes: ['T6'], waiting: { on: 'checks' } }] });
    expect(line.waits).toEqual({ T3: 'pc', T4: 'pc', T5: 'pc', T6: 'checks', T7: 'work' });
  });
  it('counts the cards the map has from Building to Landing CI, and no queued one', () => {
    expect(inFlight({ progress: { stages: { T1: { stage: 'building' }, T2: { stage: 'you' }, T3: { stage: 'merged' }, T4: { stage: 'building' }, T5: { stage: 'review' } }, started: [{ id: 'T1' }, { id: 'T3' }], members: { w4: ['T4', 'T5'] } },
      next: [{ id: 'T2' }], inReview: [{ id: 'T6' }], landing: { state: 'running', cards: ['T7'] } })).toEqual({ T1: 'building', T4: 'building', T6: 'review', T7: 'landing' });
  });
  it('is what most of a station\'s cards do, and nothing when the state doesn\'t say', () => {
    const line = { waits: { T1: 'pc', T2: 'pc', T3: 'work', T4: 'pm' } } as any;
    expect(stationWait(['T1', 'T2', 'T3'], line)).toBe('pc');
    expect(stationWait(['T1', 'T3'], line)).toBe('work');
    expect(stationWait(['T4'], line)).toBe('pm');
    expect([stationWait(['T8'], line), stationWait(['T1'], undefined)]).toEqual([undefined, undefined]);
  });
});

describe('what needs the designer', () => {
  const needs = (n: Facts) => nowWords(board({ T1: 'building' }), n as { count: number }, now).needs;
  it('is its short title when it is one thing, and the count when more', () => {
    expect(needs({ count: 1, title: 'Tide table export (T12)' })).toBe('Tide table export needs your answer.');
    expect(needs({ count: 1, title: 'Where should the map sit?' })).toBe('“Where should the map sit?” needs your answer.');
    expect(needs({ count: 1, title: 'A worker has gone quiet', tell: true })).toBe('A worker has gone quiet needs you.');
    expect(needs({ count: 4, title: 'x' })).toBe('4 things need you.');
  });
  it("leaves out a title with Ringmaster's own words in it", () => {
    for (const title of ['eng2 waiting for permission', 'The suite job has held a slot', 'One more round?', 'CI is red', 'Two rounds or three?', 'Both suites failed', 'Is t12 good to go?', "Heron's window has a prompt"])
      expect(needs({ count: 1, title, names: ['heron'] })).toBe('One thing needs you.');
    expect(needs({ count: 1, title: 'Tide table export (t12)', names: ['heron'] })).toBe('Tide table export needs your answer.');
    expect(needs({ count: 1, title: 'Herons on the pier', names: ['heron'] })).toBe('Herons on the pier needs your answer.');
  });
  it('leaves out a title with a card number in it, and cuts a long one', () => {
    expect(needs({ count: 1, title: 'T12 is ready, but T13 is not' })).toBe('One thing needs you.');
    expect(needs({ count: 1, title: 'The harbour lights stay on after the last boat has left the pier' })).toBe('The harbour lights stay on after the last boat… needs your answer.');
  });
  it('fits 110 characters, whatever leads', () => {
    const title = 'The harbour lights stay on after the last boat has left', long = [timing({ usual: 60 }), inLine('T1')];
    for (const line of [board({ T1: 'building' }, { jobs: long }), board({ T1: 'building', T2: 'you' }, { jobs: [timing(), inLine('T1')] }), board({ T1: 'building', T2: 'review', T3: 'checks' }), board({ T1: 'building' }, { away: at(-9) })])
      for (const n of [{ count: 0 }, { count: 1, title }, { count: 12 }]) expect(say(line, n).length).toBeLessThanOrEqual(110);
  });
});

describe('the map\'s stations', () => {
  const later = (id: string) => ({ id, text: id });
  /** The state a page gets, of the same facts as `board`'s */
  function map(stages: Record<string, string>, more: Facts = {}, outside: string[] = []) {
    const line = board(stages, more, outside), who = (id: string) => 'w' + id.slice(1);
    const state = {
      project: { name: 'harbor' }, next: [], nowLine: line, watch: { at: at(-3), people: {} }, waiting: more.waiting, holders: more.holders,
      progress: { facts: more.facts ?? {}, members: Object.fromEntries(Object.keys(stages).map(id => [who(id), [id]])), started: Object.keys(stages).map(id => ({ ...later(id), at: at(-100) })),
        stages: Object.fromEntries(Object.entries(stages).map(([id, stage]) => [id, { stage, who: who(id), since: at(-100), ...(outside.includes(id) ? { outside: true } : {}) }])) },
      landing: more.landing?.paused ? 'Landing paused: x' : '', landingProgress: more.landing?.state === 'running' ? { cards: more.landing.cards, at: at(-25), stepAt: at(-25), about: 540, stepAbout: 540, step: 'whole suite' } : undefined,
    } as unknown as BoardState;
    return { stops: stations(state, undefined, now), line };
  }
  const caption = (i: number, ...from: Parameters<typeof map>) => map(...from).stops[i].caption;
  /** The sentence's first part and station `i`'s words, of the same facts */
  const both = (i: number, ...from: Parameters<typeof map>) => { const { stops, line } = map(...from); return [nowWords(line, { count: 0 }, now).happening, stops[i].caption]; };
  const pm = (mins: number, lead = 'PM reviewing') => ({ kind: 'pm', who: 'PM', lead, at: at(-mins), late: 20 });
  const main = (label: string) => job({ main: true, label, branch: 'main' });

  it('Building waits for the PC, for you or for the PM when most of it does', () => {
    expect(caption(1, { T1: 'building', T2: 'building' }, { jobs: [timing(), inLine('T1'), inLine('T2')] })).toBe('Waiting for the PC');
    expect(caption(1, { T1: 'building', T2: 'building' }, { jobs: [timing(), inLine('T1')] })).toMatch(/^In progress · 1h 40m$/);
    expect(caption(1, { T1: 'building' }, { waiting: { w1: { kind: 'question', to: 'you', text: 'which?' } } })).toBe('Waiting for you');
    expect(caption(1, { T1: 'building' }, { waiting: { w1: { kind: 'question', to: 'the PM', text: 'which?' } }, holders: { T1: { ...pm(16), late: 15 } } })).toBe('Waiting for PM');
  });
  it('says a card with the PM is at work, till the sentence says it waits for the PM', () => {
    expect(both(2, { T1: 'review' }, { holders: { T1: pm(19) }, facts: { T1: { doneAt: at(-19) } } })).toEqual(['Work is moving: one thing is being reviewed.', 'Being reviewed · 19m']);
    expect(both(2, { T1: 'review' }, { holders: { T1: pm(21) }, facts: { T1: { doneAt: at(-21) } } })).toEqual(['Work is waiting for the PM to look at it.', 'Waiting for PM · 21m']);
    // a worker's question the PM has just got is no review
    const waiting = { w1: { kind: 'question', to: 'the PM', text: 'which?' } };
    expect(both(1, { T1: 'building' }, { waiting, holders: { T1: { ...pm(5), late: 15 } } })).toEqual(['Work is moving: one thing is being worked on.', 'In progress · 5m']);
    // most of the station's work is the PM's; what waits leads only when it is more than that
    expect(both(2, { T1: 'review', T2: 'you' }, { holders: { T1: pm(5) } })).toEqual(['Work is moving: things are being reviewed.', expect.stringMatching(/^Being reviewed/)]);
  });
  it('a card parked on an answer is on hold, as its own line says', () => {
    const waiting = { w1: { kind: 'parked', id: 'D-T1', text: 'D-T1 answered "wait": waiting on the PM' } }, holders = { T1: { kind: 'held', who: 'PM', lead: 'Held · x', at: at(-90) } };
    expect(both(1, { T1: 'building' }, { waiting, holders })).toEqual(['Work is on hold until something else is done.', 'Waiting']);
  });
  it('Review goes by most of its cards, also those reviewed and back with the session that built them', () => {
    const outside = (ids: string[], stages: Record<string, string>) => {
      const { line, stops } = map(stages, { holders: Object.fromEntries(ids.map(id => [id, { kind: 'member', who: 'night session', lead: 'With night session' }])) }, ids);
      return [nowWords(line, { count: 1 }, now).happening, stops[2].caption];
    };
    expect(outside(['T1', 'T2'], { T1: 'review', T2: 'review', T3: 'you' })).toEqual(['Work is moving: things are being worked on.', expect.stringMatching(/^Reviewed/)]);
    expect(outside(['T1'], { T1: 'review', T2: 'review' })).toEqual(['Work is moving: things are being reviewed.', expect.stringMatching(/^Being reviewed/)]);
  });
  it('a card the landing sent back is stopped, till its fix is in', () => {
    const held = [{ codes: ['T1'], at: at(-90), back: { at: at(-60), why: 'x' }, waiting: { on: 'reviewer' } }], holders = { T1: pm(60, 'PM · landing failed') };
    const more = (facts: Facts) => ({ held, holders, facts: { T1: facts } });
    expect(both(2, { T1: 'review' }, more({ doneAt: at(-70) }))).toEqual(['Work has stopped on a problem.', expect.stringMatching(/^Failed/)]);
    expect(both(2, { T1: 'review' }, more({ doneAt: at(-5) }))).toEqual(['Work is moving: one thing is being reviewed.', 'Being reviewed · 5m']);
    expect(both(2, { T1: 'review' }, more({ doneAt: at(-30) }))).toEqual(['Work is waiting for the PM to look at it.', 'Waiting for PM · 30m']);
    expect(both(3, { T1: 'checks' }, more({ doneAt: at(-70), at: at(-5) }))).toEqual(['Work is moving: one thing is being tested.', expect.stringMatching(/^Checking/)]);
  });
  it('a worker stopped after its work was handed in stops that card, in Review and in PR checks', () => {
    for (const [i, stage] of [[2, 'review'], [3, 'checks']] as const) for (const [text, says] of [['the key is missing', 'Work has stopped on a problem.'], ['Codex reports its weekly limit is used up', 'Work has stopped: the workers reached their usage limit.']]) {
      const wait = { kind: 'blocked', text, at: at(-3) };
      const h = holderOf('T1', { stage: { stage, who: 'w1' }, fact: { doneAt: at(-9) }, wait, fallback: true })!;
      expect(h).toMatchObject({ kind: 'member', red: true });
      const more = { waiting: { w1: wait }, holders: { T1: h }, facts: { T1: { doneAt: at(-9), at: at(-9) } } };
      expect(both(i, { T1: stage }, more)).toEqual([says, 'Blocked · 3m']);
      expect(map({ T1: stage }, more).stops[i].tone).toBe('stop');
    }
  });
  it('Review says no "Being reviewed" of a card the PM is late on, beside one back with its session', () => {
    const { stops } = map({ T1: 'review', T2: 'review' }, { holders: { T1: { kind: 'member', who: 'night session', lead: 'With night session' }, T2: pm(25) }, facts: { T2: { doneAt: at(-25) } } }, ['T1']);
    expect(stops[2].caption).toMatch(/^Reviewed/);
  });
  it('finished work waits for its last checks while no landing runs', () => {
    for (const held of [[{ codes: ['T1'], waiting: { on: 'pc' } }], [{ codes: ['T1'] }], []])
      expect(both(4, { T1: 'landing' }, { held, landing: { state: 'idle' } })).toEqual(['Finished work is waiting for its last checks.', 'Waiting for checks · 1 queued']);
    expect(both(4, { T1: 'landing', T2: 'landing' }, { held: [{ codes: ['T1'] }, { codes: ['T2'], waiting: { on: 'pc' } }], landing: { state: 'running', cards: ['T1'] }, jobs: [{ ...main('landing T1'), startedAt: at(-1), state: 'running' }] }))
      .toEqual(['Work is moving: things are being tested.', expect.stringMatching(/^Running/)]);
  });
  it("a job that lost the PC is no work: it waits for the PM, till another takes its place", () => {
    const watch = (more: Facts) => ({ at: at(-3), people: { w1: { job: 'lost the PC after 41 min', lost: true, ...more } } });
    expect(both(1, { T1: 'building' }, { watch: watch({}) })).toEqual(['Work is waiting for the PM to look at it.', 'Waiting for PM']);
    expect(both(1, { T1: 'building' }, { watch: watch({}), jobs: [inLine('T1', { startedAt: at(-1), state: 'running' })] })[0]).toBe('Work is moving: one thing is being built.');
    expect(both(1, { T1: 'building' }, { watch: watch({ limit: true }) })[0]).toBe('Work is moving: one thing is being built.'); // it ran, and its worker has the result
  });
  it('Review waits for you, or for the PC', () => {
    expect(caption(2, { T1: 'you' })).toMatch(/^Waiting for you/);
    expect(caption(2, { T1: 'you', T2: 'you', T3: 'review' })).toMatch(/^Waiting for you/);
    expect(caption(2, { T1: 'review' }, { jobs: [timing(), inLine('T1')] })).toBe('Waiting for the PC');
  });
  it('PR checks wait for the PC', () => {
    expect(caption(3, { T1: 'checks' }, { jobs: [timing(), main('pr suite feature/t1-thing')] })).toBe('Waiting for the PC');
    expect(caption(3, { T1: 'checks' })).toMatch(/^Checking/);
  });
  it('Landing CI waits for the PC with no clock, and for checks', () => {
    const landing = { state: 'running', cards: ['T1'] }, held = [{ codes: ['T1'], waiting: { on: 'pc' } }, { codes: ['T2'], waiting: { on: 'pc' } }];
    const { stops, line } = map({ T1: 'landing', T2: 'landing' }, { landing, held, jobs: [timing(), main('landing T1')] });
    expect(stops[4].caption).toBe('Waiting for the PC · 2 queued');
    expect(stops[4].cards.map(c => c.ride)).toEqual([undefined, undefined]); // it doesn't move, nor run late
    expect(nowWords(line, { count: 0 }, now).happening).toMatch(/^Waiting for your PC: /);
    expect(caption(4, { T1: 'landing', T2: 'landing' }, { landing, held, jobs: [{ ...main('landing T1'), startedAt: at(-1), state: 'running' }] })).toMatch(/^Running/);
    expect(caption(4, { T1: 'landing' }, { held: [{ codes: ['T1'], waiting: { on: 'checks' } }] })).toBe('Waiting for checks · 1 queued');
    expect(caption(4, { T1: 'landing' }, { landing: { state: 'idle', paused: { why: 'x' } }, held: [{ codes: ['T1'], waiting: { on: 'paused' } }] })).toBe('Paused · 1 queued');
  });
  it('has the words it had with a state that says nothing of waits', () => {
    const { stops } = map({ T1: 'building', T2: 'you' });
    expect(stops.slice(1, 3).map(s => s.caption)).toEqual(['In progress · 1h 40m', expect.stringMatching(/^Waiting for you/)]);
  });
  it('counts a landing round\'s time from when its tests started on the PC', () => {
    const round = { state: 'running', cards: ['T1'], at: at(-25), stepAt: at(-25), about: 540, stepAbout: 540, step: 'whole suite' };
    const started = fromItsStart(round, [{ ...main('landing T1'), startedAt: at(-2) }]);
    expect(landingLine(started, [], now)).toBe('Landing: T1 · 2 of about 9 min');
    // still in the line: no usual time, so nothing that shows its clock says it's over
    const waiting = fromItsStart(round, [main('landing T1')]);
    expect([landingLine(waiting, [], now), landingProgress(waiting)!.stepAbout]).toEqual(['Landing: T1 · 25 min', null]);
    expect(holderOf('T1', { stage: { stage: 'landing' }, landing: waiting })).toEqual({ kind: 'landing', who: 'landing', lead: 'Landing · suite', at: at(-25) });
    expect(fromItsStart(round, [])).toEqual(round);
    expect(landingCaption(round, 2, now)).toBe('Running · 16 min over · 2 queued'); // what it said that day
    expect(landingCaption(started, 2, now)).toBe('Running · about 7 min left · 2 queued');
  });
  it('keeps the first run\'s start through a landing\'s later steps', () => {
    const jobs = [{ ...main('landing rerun T1'), since: at(-1), startedAt: at(-1), state: 'running' }], held = [{ codes: ['T1'] }], utc = (mins: number) => new Date(now + mins * 60000).toISOString();
    const round = { state: 'running', cards: ['T1'], at: utc(-35), stepAt: utc(-2), about: 540, stepAbout: 120, step: 'rerun' };
    // the landing before it, its own first run (24 minutes in the PC's line, then 9 on it), a run beside it; the rerun going waited 1
    const runs = [{ label: 'landing T9', at: utc(-36), secs: 400, runSecs: 400 }, { label: 'some-tests', at: utc(-20), secs: 60, runSecs: 60 }, { label: 'landing T1', at: utc(-2), secs: 1980, waitSecs: 1440, runSecs: 540 }];
    const seen = fromItsStart(round, jobs, () => runsSince(runs, round.at));
    expect(seen).toMatchObject({ at: utc(-10), stepAt: at(-1), about: 540, stepAbout: 120 });
    expect(landingLine(seen, [], now)).toBe('Landing: T1 (rerun) · 10 of about 9 min'); // it said 35 of about 9
    const { late } = holderOf('T1', { stage: { stage: 'landing' }, landing: seen })!;
    expect((now - Date.parse(seen.at)) / 60000).toBeLessThan(late!); // so the card isn't red
    expect(landingCaption(landingProgress(seen), 1, now)).toBe('Running · about 1 min left · 1 queued');
    expect(both(4, { T1: 'landing' }, { landing: round, held, jobs })[0]).toBe('Work is moving: one thing is being tested.');
    // nor is a wait between its steps time over: 9 minutes on the PC, 25 in its line, and the rerun going for one. Its card
    // no longer says when it began to wait: heavy.mjs writes it again as the job gets the PC
    const between = [{ label: 'landing T1', at: utc(-26), secs: 540, waitSecs: 0, runSecs: 540 }], again = { ...round, stepAt: utc(-26) };
    expect(landingLine(fromItsStart(again, jobs, () => runsSince(between, round.at)), [], now)).toBe('Landing: T1 (rerun) · 10 of about 9 min');
    // and once that rerun is in the record too, with the next step's run just started
    const more = [...between, { label: 'landing rerun T1', at: utc(-1), secs: 1500, waitSecs: 1440, runSecs: 60 }];
    expect(landingLine(fromItsStart({ ...again, stepAt: utc(-1), step: 'main alone' }, jobs, () => runsSince(more, round.at)), [], now)).toBe('Landing: T1 (main alone) · 11 of about 9 min');
    // a second run of one step waited since the run before it ended, not since the step began
    const twice = [{ label: 'landing T1', at: utc(-20), secs: 540, waitSecs: 0, runSecs: 540 }, { label: 'landing rerun T1', at: utc(-15), secs: 300, waitSecs: 0, runSecs: 300 }];
    expect(landingLine(fromItsStart({ ...round, stepAt: utc(-20) }, jobs, () => runsSince(twice, round.at)), [], now)).toBe('Landing: T1 (rerun) · 15 of about 9 min');
    // with no record of that run nothing says the landing is over its time; nor does its wait for the PC again
    expect(landingLine(fromItsStart(round, jobs), [], now)).toBe('Landing: T1 (rerun) · 35 min');
    expect(fromItsStart(round, [main('landing rerun T1')], () => ({ start: utc(-10), end: utc(-3) }))).toMatchObject({ at: utc(-10), about: null, stepAbout: null });
  });
});

describe('the PC\'s jobs, from their cards', () => {
  let dir: string;
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));
  it('knows whose each is, and leaves the cards where they are', () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 't1062-'));
    const roots = ['harbor', 'lanternfish', 'mooring'].map((name) => {
      const root = path.join(dir, name);
      fs.mkdirSync(path.join(root, '.ringmaster'), { recursive: true });
      fs.writeFileSync(path.join(root, '.ringmaster/config.json'), JSON.stringify({ name, team: path.join(dir, name + '-team'), ...(name === 'mooring' ? { heavy: { pc: 'its-own' } } : {}) }));
      return { name, root };
    });
    const jobs = path.join(dir, 'jobs');
    fs.mkdirSync(jobs);
    const put = (pid: number, tree: string, more: Facts = {}) => fs.writeFileSync(path.join(jobs, pid + '.json'), JSON.stringify({ tree, machine: 'pc', state: 'waiting', since: at(-5), ...more }));
    const read = (tree: string, more?: Facts) => { put(process.pid, tree, more); return pcJobs({ config: {} } as never, roots, jobs)[0]; };
    put(2 ** 22 + 9, roots[0].root); // no program has this number
    expect(read(roots[0].root)).toMatchObject({ project: 'harbor', main: true });
    expect(read(path.join(dir, 'lanternfish-team/w3'))).toMatchObject({ project: 'lanternfish', member: 'w3', main: false });
    expect(read('/somewhere/else')).toMatchObject({ project: null, usual: null });
    expect(read(roots[2].root)).toBeUndefined(); // on a PC of its own
    expect(read(roots[0].root, { machine: 'mac' })).toBeUndefined();
    // a wait began with its card, whatever was noted on it since
    expect(Math.abs(Date.parse(read(roots[0].root, { since: new Date(Date.now() + 3600_000).toISOString() }).since!) - Date.now())).toBeLessThan(60_000);
    expect(fs.readdirSync(jobs)).toHaveLength(2);
  });
});

/* The whole board on its map, with For you's real bar (as in t1045-for-you-stays.test.ts). */
describe('the sentence on the page', () => {
  const fixture = JSON.parse(fs.readFileSync(import.meta.dirname + '/../board/e2e/fixture/state.json', 'utf8'));
  const board_ = { switching: null, connected: true, view: vi.fn(), act: vi.fn(async () => true), tell: vi.fn(async () => ({ ok: true })), fresh: vi.fn(async () => null), dismissLost: vi.fn() };
  let root: Root | undefined, Board: typeof import('../board/src/ly1/Board').Ly1Board;
  beforeAll(async () => {
    const noop = () => {};
    class Observer { observe = noop; unobserve = noop; disconnect = noop; takeRecords = () => []; }
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, ResizeObserver: Observer, IntersectionObserver: Observer, fetch: async () => new Response('{}', { status: 500 }) });
    Object.assign(window, { scrollTo: noop, matchMedia: () => ({ matches: false, addEventListener: noop, removeEventListener: noop, addListener: noop, removeListener: noop }) });
    Object.assign(Element.prototype, { scrollIntoView: noop, getAnimations: () => [] });
    Object.assign(SVGElement.prototype, { getTotalLength: () => 100, getPointAtLength: (x: number) => ({ x, y: 0 }), getScreenCTM: () => ({ a: 1, e: 0, f: 0 }) });
    ({ Ly1Board: Board } = await import('../board/src/ly1/Board'));
  });
  afterEach(async () => { await act(async () => root?.unmount()); root = undefined; vi.useRealTimers(); document.body.replaceChildren(); history.replaceState(null, '', '/'); });

  const AT = at(0), decide = (n: number) => ({ id: `D-T${n}`, at: AT, title: `Wire colour ${n}`, q: 'Which goes first?', options: ['Red', 'Blue'], rec: 'Red' });
  const look = (n: number, more: Facts = {}) => ({ id: `L-T${n}`, at: AT, title: `The wire ${n}`, what: 'On the bench', ...more });
  const page = (queue: Facts = {}, more: Facts = {}) => ({ ...structuredClone(fixture), at: AT, answers: {}, ideas: [], questions: [], next: [], watch: { at: AT, people: {}, runs: [] },
    queue: { updated: AT, run: [], decide: [], look: [], ...queue }, nowLine: board({ T1: 'building' }, { jobs: [timing(), inLine('T1')] }), ...more });
  const draw = async (state: Facts) => {
    if (!root) {
      vi.useFakeTimers({ now, toFake: ['Date', 'setInterval', 'clearInterval'] });
      localStorage.clear();
      history.replaceState(null, '', '/?tab=project');
      root = createRoot(document.body.appendChild(document.createElement('div')));
    }
    await act(async () => root!.render(createElement(Board, { state: state as never, board: board_ as never, live: null, dark: false, onTheme: () => {}, updated: false })));
  };
  const $ = (sel: string) => document.querySelector<HTMLElement>(sel)!;
  const WAIT = "Waiting for your PC: Lanternfish's timing runs have it until about 1 pm.";

  it.each<[string, Facts, Facts, number, string]>([
    ['nothing', {}, {}, 0, 'Nothing needs you.'],
    ['a decision', { decide: [decide(1)] }, {}, 1, 'Wire colour 1 needs your answer.'],
    ['a look and the decision it is for: one card', { decide: [decide(1)], look: [look(1, { for: 'D-T1' })] }, {}, 1, 'The wire 1 needs your answer.'],
    ['three things', { decide: [decide(1), decide(2)], look: [look(3)] }, {}, 3, '3 things need you.'],
    ['one answered already', { decide: [decide(1), decide(2)] }, { answers: { 'D-T1': 'Red' } }, 1, 'Wire colour 2 needs your answer.'],
    ['a thing to run', { run: [{ id: 'R-T1', at: AT, title: 'The lamp test', what: 'Run it', commands: ['true'] }] }, {}, 1, 'The lamp test needs you.'],
    ['an answer to read', {}, { ideas: [{ id: 'Q3', title: 'Wires', state: 'active', from: 'asked', at: AT, cards: [], messages: 0, track: {}, events: [] }], questions: [{ id: 'Q3', at: AT, text: 'Which wires hum?', answer: { at: AT, text: 'The long ones.' } }] }, 1, '“Which wires hum?” needs you.'],
    ['a warning', {}, { watch: { at: AT, people: {}, runs: [{ id: 'W-1', title: 'A worker has gone quiet', what: 'For an hour', commands: [] }] } }, 1, 'One thing needs you.'], // its title names workers and jobs
  ])('counts as For you does: %s', async (_, queue, more, count, needs) => {
    await draw(page(queue, more));
    expect($('.now-line').textContent).toBe(`${WAIT} ${needs}`);
    expect($('.fy-bar').getAttribute('aria-label')).toMatch(count ? new RegExp(`^For you, ${count} items?\\b`) : /^For you, nothing waiting/);
    expect(!!$('.now-needs')).toBe(count > 0);
  });
  it('opens For you, by a press or a key, and only its last part does', async () => {
    await draw(page({ decide: [decide(1), decide(2)] }));
    const open = () => $('.fy-floating').dataset.open;
    await act(async () => $('.now-line').click());
    expect(open()).toBe('false');
    await act(async () => $('.now-needs').click());
    expect(open()).toBe('true');
    await act(async () => $('.now-needs').click());
    expect(open()).toBe('true');
    await act(async () => $('.fy-bar').click());
    expect(open()).toBe('false');
    await act(async () => { $('.now-needs').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
    expect(open()).toBe('true');
  });
  it('is written again only when it changes, whole and politely', async () => {
    await draw(page());
    const line = $('.now-line');
    expect([line.getAttribute('role'), line.getAttribute('aria-atomic')]).toEqual(['status', 'true']); // a status is polite
    expect(document.querySelectorAll('.now-line')).toHaveLength(1);
    const changes: MutationRecord[] = [], seen = new MutationObserver(r => changes.push(...r));
    seen.observe(line, { subtree: true, childList: true, characterData: true, attributes: true });
    // pushes that change other things: another job of the same runs, a card more that waits
    await draw(page());
    await draw(page({}, { nowLine: board({ T1: 'building', T2: 'review' }, { jobs: [timing(), inLine('T1'), inLine('T2'), job({ project: 'mooring', startedAt: at(-1) })] }) }));
    changes.push(...seen.takeRecords());
    expect(changes).toEqual([]);
    await draw(page({ decide: [decide(1), decide(2)] }));
    expect($('.now-line')).toBe(line);
    expect(line.textContent).toBe(`${WAIT} 2 things need you.`);
    seen.disconnect();
  });
  it('sees time pass with no new state, till it is too old to tell', async () => {
    await draw(page({}, { nowLine: { ...board({ T1: 'building' }, { jobs: [timing({ usual: 35 * 60 }), inLine('T1')] }), seen: at(-3) } }));
    const later = async (mins: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(mins * 60_000); }); return $('.now-line').textContent; };
    expect($('.now-line').textContent).toBe("Waiting for your PC: Lanternfish's timing runs have it until about 12:15 pm. Nothing needs you.");
    expect(await later(8)).toBe("Waiting for your PC: Lanternfish's timing runs have it until about 12:15 pm. Nothing needs you.");
    expect(await later(8)).toMatch(/^Can't tell what's happening: the last update was at 11:57 am\. Nothing needed you then\.$/);
  });
  it('is not there with a state from an older server', async () => {
    await draw(page({}, { nowLine: undefined }));
    expect($('.rm-flow')).toBeTruthy();
    expect($('.now-line')).toBeNull();
  });
});
