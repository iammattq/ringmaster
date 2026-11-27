import { describe, expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

import { shouldCompact } from '../hooks/compact'
import { reload } from './reload'

// At the end of a PM turn the doorbell compacts at a finishing point or does nothing; it never suggests a clear (D255).
const PROJECT = '/p/proj'
const DOCS = PROJECT + '/docs/'
const LIMITS = '/core/settings/context-limits.json'
const TAGS = PROJECT + '/.git/refs/tags'
const at = Date.parse('2026-11-22T12:00:00Z')

type Person = { who: string; now?: string; since?: string; next?: string[] }
const board = (people: Person[], done: string[] = []) => JSON.stringify({ updated: '2026-11-22T11:59:00Z', people, done })
const PM = (now?: string): Person => ({ who: 'PM', now, since: '2026-11-22T11:00:00Z', next: ['v0.13'] })
const ENG = (now?: string): Person => ({ who: 'eng1 (interface)', now, next: ['BN1 parts tray'] })

function world(on: On, opts: { people: Person[]; done?: string[]; tokens: number; handoffAt: number; box?: string; noTokens?: boolean; limits?: object }) {
  const files: Record<string, string> = {
    [PROJECT + '/.ringmaster/config.json']: JSON.stringify({ name: 'proj', dataDir: 'docs' }),
    [DOCS + 'team-status.json']: board(opts.people, opts.done ?? ['old thing']),
    [DOCS + 'decisions.json']: JSON.stringify({ decide: [{ id: 'D300', title: 'Tray colour', q: 'Which?' }], look: [{ id: 'L210', title: 'The tray', what: 'Open it' }], run: [] }),
  }
  const mtimes: Record<string, number> = { [DOCS + 'PM-HANDOFF.md']: opts.handoffAt, [TAGS]: at - 86400_000 }
  const out = { compacts: [] as string[], fills: [] as string[], box: opts.box ?? '', tokens: opts.tokens }
  on('fs.read', async (_$, e) => {
    // the limits beside the doorbell in the harness copy, wherever the test's plugin root is
    if (e.path.endsWith(LIMITS)) return { value: JSON.stringify(opts.limits ?? { caps: [250000, 300000], compactAt: 200000, compactBy: 400000 }) }
    if (!(e.path in files)) throw new Error('ENOENT ' + e.path)
    return { value: files[e.path]! }
  })
  on('fs.write', async (_$, e) => { files[e.path] = e.text; return { value: undefined } })
  on('fs.stat', async (_$, e) => { if (!(e.path in mtimes)) throw new Error('ENOENT ' + e.path); return { value: { kind: e.path === TAGS ? 'dir' : 'file', size: 1, mtimeMs: mtimes[e.path]!, isLink: false } } })
  on('session.usage', async () => ({ value: { startedAt: at - 3600_000, context: { tokens: opts.noTokens ? undefined : out.tokens, window: 1_000_000, percent: Math.round(out.tokens / 10_000) } } }) as never)
  on('session.compact', async (_$, e) => { out.compacts.push(e?.instructions ?? ''); return { skip: 'test' } as never })
  on('prompt.read', async () => ({ value: { text: out.box, cursor: out.box.length } }))
  on('prompt.fill', async (_$, e) => { out.fills.push(e.text); out.box = e.text; return { isFilled: true, text: e.text, cursor: e.text.length } })
  on('turn.start', async (_$, e) => ({ turnId: e.turnId }))
  on('turn.complete', async (_$, e) => ({ text: e.answer }))
  on('session.receive', async (_$, e) => ({ text: e.text }))
  on('session.end', async (_$, e) => ({ sessionId: e.sessionId }))
  on('prompt.submit', (async (_$: unknown, e: { text: string }) => ({ text: e.text })) as never)
  on('session.start', (async (_$: unknown, e: unknown) => e) as never)
  on('classic.SessionStart', (async () => ({})) as never)
  mock.env(on, { RINGMASTER_PM: '1', RINGMASTER_PROJECT: PROJECT, RINGMASTER_STATE: '/state', HOME: '/home/x' })
  const clock = mock.clock(on, { now: at })
  mock.store(on)
  return { files, mtimes, out, clock, started: false }
}

/** The PM's session starts: the doorbell finds its paths. */
const begin = async ($: any, w: ReturnType<typeof world>) => {
  await $.session.start({ source: 'startup', sessionId: 's1', cwd: PROJECT } as never)
  await w.clock.settle()
}
const turn = async ($: any, w: ReturnType<typeof world>, during?: () => void) => {
  if (!w.started) { w.started = true; await begin($, w) }
  await $.turn.start({ text: 'go', turnId: 't1' })
  await w.clock.settle()
  during?.()
  const r = await $.turn.complete({ answer: 'ok', durationMs: 1000, isAborted: false, turnId: 't1', reason: 'answer' })
  await w.clock.settle()
  return r
}
describe('auto-compact', () => {
  test('compacts at a finishing point, keeping what is in flight, the board asks and the timers', async ($, on) => {
    const w = world(on, { people: [PM('LO2 review'), ENG('L205 second pass')], tokens: 360_000, handoffAt: at - 7200_000 })
    const r = await turn($, w, () => { w.files[DOCS + 'team-status.json'] = board([PM(), ENG('L205 second pass')], ['LO2 merged', 'old thing']) })
    expect(r.text).toBe('ok')
    expect(w.out.compacts.length).toBe(1)
    const text = w.out.compacts[0]!
    expect(text).toContain('eng1 (interface): now L205 second pass; next: BN1 parts tray')
    expect(text).toContain('D300 (decide) Tray colour')
    expect(text).toContain('L210 (look) The tray')
    expect(text).toContain('check-in timer')
    expect(text).toContain('You are the PM of the proj team')
    expect(text).toContain('items in docs/decisions.json')
    expect(text).toContain('In flight per docs/team-status.json')
    expect(w.out.fills).toEqual([])
  })

  test('a release tag is a finishing point too; under 200k tokens nothing happens', async ($, on) => {
    const w = world(on, { people: [PM('v0.13'), ENG('L205')], tokens: 190_000, handoffAt: at - 7200_000 })
    await turn($, w, () => { w.mtimes[TAGS] = at })
    expect(w.out.compacts).toEqual([])
  })

  test('without a token count, percent of the window stands in for it', async ($, on) => {
    const w = world(on, { people: [PM('LO2 review'), ENG('L205')], tokens: 360_000, noTokens: true, handoffAt: at - 7200_000 })
    await turn($, w, () => { w.files[DOCS + 'team-status.json'] = board([PM(), ENG('L205')], ['LO2 merged', 'old thing']) })
    expect(w.out.compacts.length).toBe(1)
  })

  test('a member\'s message arriving during the turn holds the compaction', async ($, on) => {
    const w = world(on, { people: [PM('LO2 review'), ENG('L205')], tokens: 370_000, handoffAt: at - 7200_000 })
    await begin($, w)
    await $.turn.start({ text: 'go', turnId: 't1' })
    await w.clock.settle()
    w.files[DOCS + 'team-status.json'] = board([PM(), ENG('L205')], ['LO2 merged', 'old thing'])
    await $.session.receive({ origin: 'peer', text: 'eng1: done' } as never)
    await $.turn.complete({ answer: 'ok', durationMs: 1000, isAborted: false, turnId: 't1', reason: 'answer' })
    await w.clock.settle()
    expect(w.out.compacts).toEqual([])
  })

  test('a hot reload mid-turn (T146) keeps the turn\'s start: its finishing point still compacts', async ($, on) => {
    const w = world(on, { people: [PM('LO2 review'), ENG('L205')], tokens: 370_000, handoffAt: at - 7200_000 })
    await begin($, w)
    await $.turn.start({ text: 'go', turnId: 't1' })
    await w.clock.settle()
    await reload($)
    w.files[DOCS + 'team-status.json'] = board([PM(), ENG('L205')], ['LO2 merged', 'old thing'])
    await $.turn.complete({ answer: 'ok', durationMs: 1000, isAborted: false, turnId: 't1', reason: 'answer' })
    await w.clock.settle()
    expect(w.out.compacts.length).toBe(1)
  })

  test('a hot reload mid-turn (T146) keeps a member\'s message heard before it: no compaction', async ($, on) => {
    const w = world(on, { people: [PM('LO2 review'), ENG('L205')], tokens: 370_000, handoffAt: at - 7200_000 })
    await begin($, w)
    await $.turn.start({ text: 'go', turnId: 't1' })
    await w.clock.settle()
    await $.session.receive({ origin: 'peer', text: 'eng1: done' } as never)
    await reload($)
    w.files[DOCS + 'team-status.json'] = board([PM(), ENG('L205')], ['LO2 merged', 'old thing'])
    await $.turn.complete({ answer: 'ok', durationMs: 1000, isAborted: false, turnId: 't1', reason: 'answer' })
    await w.clock.settle()
    expect(w.out.compacts).toEqual([])
  })

  test('only the PM in progress with a fresh handoff: no /clear in the box, and under 200k no compaction', async ($, on) => {
    const w = world(on, { people: [PM('LO2 review'), ENG()], tokens: 20_000, handoffAt: at + 1000 })
    await turn($, w, () => { w.files[DOCS + 'team-status.json'] = board([PM(), ENG()], ['LO2 merged', 'old thing']) })
    expect(w.out.fills).toEqual([])
    expect(w.out.compacts).toEqual([])
  })

  test('only the PM in progress past 200k at a finishing point: it compacts, never suggests a clear', async ($, on) => {
    const w = world(on, { people: [PM('LO2 review'), ENG()], tokens: 210_000, handoffAt: at + 1000 })
    await turn($, w, () => { w.files[DOCS + 'team-status.json'] = board([PM(), ENG()], ['LO2 merged', 'old thing']) })
    expect(w.out.fills).toEqual([])
    expect(w.out.compacts.length).toBe(1)
  })

  test('mid-task, nothing happens', async ($, on) => {
    const w = world(on, { people: [PM('LO2 review'), ENG('L205')], tokens: 390_000, handoffAt: at + 1000 })
    const r = await turn($, w)
    expect(r.text).toBe('ok')
    expect(w.out.compacts).toEqual([])
    expect(w.out.fills).toEqual([])
  })

  test('an interrupted turn does nothing even at a finishing point', async ($, on) => {
    const w = world(on, { people: [PM('LO2 review'), ENG('L205')], tokens: 390_000, handoffAt: at - 7200_000 })
    await begin($, w)
    await $.turn.start({ text: 'go', turnId: 't1' })
    await w.clock.settle()
    w.files[DOCS + 'team-status.json'] = board([PM(), ENG('L205')], ['LO2 merged', 'old thing'])
    await $.turn.complete({ answer: '', durationMs: 1000, isAborted: true, turnId: 't1', reason: 'aborted' })
    await w.clock.settle()
    expect(w.out.compacts).toEqual([])
  })

  test('past 400k it compacts at a turn end with no finishing point', async ($, on) => {
    const w = world(on, { people: [PM('LO2 review'), ENG('L205')], tokens: 400_000, handoffAt: at + 1000 })
    const r = await turn($, w)
    expect(r.text).toBe('ok')
    expect(w.out.compacts.length).toBe(1)
    expect(w.out.compacts[0]).toContain('You are the PM of the proj team')
  })

  test('past 400k a member\'s message during the turn doesn\'t hold it; an interrupted turn still does', async ($, on) => {
    const w = world(on, { people: [PM('LO2 review'), ENG('L205')], tokens: 420_000, handoffAt: at + 1000 })
    await begin($, w)
    await $.turn.start({ text: 'go', turnId: 't1' })
    await w.clock.settle()
    await $.session.receive({ origin: 'peer', text: 'eng1: done' } as never)
    await $.turn.complete({ answer: '', durationMs: 1000, isAborted: true, turnId: 't1', reason: 'aborted' })
    await w.clock.settle()
    expect(w.out.compacts).toEqual([])
    await $.turn.start({ text: 'go', turnId: 't2' })
    await w.clock.settle()
    await $.session.receive({ origin: 'peer', text: 'eng1: more' } as never)
    await $.turn.complete({ answer: 'ok', durationMs: 1000, isAborted: false, turnId: 't2', reason: 'answer' })
    await w.clock.settle()
    expect(w.out.compacts.length).toBe(1)
  })
})

describe('shouldCompact', () => {
  test('200k at a finishing point, 400k anyway (D-T81context)', async () => {
    const l = { at: 200_000, by: 400_000 }
    expect(shouldCompact(199_999, l, true, false)).toBe(false)
    expect(shouldCompact(200_000, l, true, false)).toBe(true)
    expect(shouldCompact(399_999, l, false, false)).toBe(false)
    expect(shouldCompact(380_000, l, true, true)).toBe(false)
    expect(shouldCompact(400_000, l, false, true)).toBe(true)
    expect(shouldCompact(500_000, { at: NaN, by: NaN }, true, false)).toBe(false)
  })
})

// T142 (D-review080): the PM's first compaction comes at 120k at a finishing point; each later one at ~80k past where the
// last compaction left the context (its floor), and from 170k at the next turn's end even without a finishing point.
describe('compaction from the floor (T142)', () => {
  const LIVE = { caps: [250000, 300000], compactAt: 120000, compactAfter: 80000, compactForce: 170000, compactBy: 400000 }
  const finish = (w: ReturnType<typeof world>) => () => {
    w.files[DOCS + 'team-status.json'] = board([PM(), ENG('L205')], ['LO2 merged ' + w.out.compacts.length + Math.random(), 'old thing'])
  }
  const pmBusy = (w: ReturnType<typeof world>) => { w.files[DOCS + 'team-status.json'] = board([PM('LO2 review'), ENG('L205')]) }
  /** One turn, with the context at `startTok` when it starts and `endTok` when it ends. */
  async function turnAt($: any, w: ReturnType<typeof world>, startTok: number, endTok: number, opts: { finish?: boolean; heard?: boolean } = {}) {
    if (!w.started) { w.started = true; await begin($, w) }
    pmBusy(w)
    w.out.tokens = startTok
    await $.turn.start({ text: 'go', turnId: 't' })
    await w.clock.settle()
    w.out.tokens = endTok
    if (opts.finish) finish(w)()
    if (opts.heard) await $.session.receive({ origin: 'peer', text: 'eng1: done' } as never)
    await $.turn.complete({ answer: 'ok', durationMs: 1000, isAborted: false, turnId: 't', reason: 'answer' })
    await w.clock.settle()
  }
  const compacted = async ($: any, w: ReturnType<typeof world>) => { await $.classic.SessionStart({ source: 'compact' }); await w.clock.settle() }

  test('the session\'s first compaction keeps the 120k floor', async ($, on) => {
    const w = world(on, { people: [PM('LO2 review'), ENG('L205')], tokens: 0, handoffAt: at, limits: LIVE })
    await turnAt($, w, 100_000, 119_000, { finish: true })
    expect(w.out.compacts.length).toBe(0)
    await turnAt($, w, 119_000, 121_000, { finish: true })
    expect(w.out.compacts.length).toBe(1)
  })

  test('after a compaction it waits for the floor + 80k at a finishing point', async ($, on) => {
    const w = world(on, { people: [PM('LO2 review'), ENG('L205')], tokens: 0, handoffAt: at, limits: LIVE })
    await turnAt($, w, 110_000, 125_000, { finish: true })
    expect(w.out.compacts.length).toBe(1)
    await compacted($, w)
    // the first turn after it starts at 76k: the floor
    await turnAt($, w, 76_000, 90_000, { finish: true })
    await turnAt($, w, 130_000, 150_000, { finish: true })
    expect(w.out.compacts.length).toBe(1)
    await turnAt($, w, 150_000, 155_000)
    expect(w.out.compacts.length).toBe(1)
    await turnAt($, w, 155_000, 156_000, { finish: true })
    expect(w.out.compacts.length).toBe(2)
  })

  test('a stale reading at the first turn\'s start: the lower of its start and end is the floor', async ($, on) => {
    const w = world(on, { people: [PM('LO2 review'), ENG('L205')], tokens: 0, handoffAt: at, limits: LIVE })
    await begin($, w)
    w.started = true
    await compacted($, w)
    await turnAt($, w, 160_000, 60_000)
    await turnAt($, w, 135_000, 141_000, { finish: true })
    expect(w.out.compacts.length).toBe(1)
  })

  test('from 170k the next turn\'s end compacts without a finishing point, a member\'s message heard or not', async ($, on) => {
    const w = world(on, { people: [PM('LO2 review'), ENG('L205')], tokens: 0, handoffAt: at, limits: LIVE })
    await begin($, w)
    w.started = true
    await compacted($, w)
    await turnAt($, w, 60_000, 70_000)
    await turnAt($, w, 160_000, 169_000, { heard: true })
    expect(w.out.compacts.length).toBe(0)
    await turnAt($, w, 169_000, 172_000, { heard: true })
    expect(w.out.compacts.length).toBe(1)
    await turnAt($, w, 60_000, 65_000)
    await turnAt($, w, 165_000, 175_000)
    expect(w.out.compacts.length).toBe(2)
  })

  test('a low floor never brings the trigger under 120k', async ($, on) => {
    const w = world(on, { people: [PM('LO2 review'), ENG('L205')], tokens: 0, handoffAt: at, limits: LIVE })
    await begin($, w)
    w.started = true
    await compacted($, w)
    await turnAt($, w, 20_000, 25_000)
    await turnAt($, w, 100_000, 119_000, { finish: true })
    expect(w.out.compacts.length).toBe(0)
    await turnAt($, w, 119_000, 120_000, { finish: true })
    expect(w.out.compacts.length).toBe(1)
  })

  test('a /clear starts the session over at the 120k floor; a hot reload keeps the floor', async ($, on) => {
    const w = world(on, { people: [PM('LO2 review'), ENG('L205')], tokens: 0, handoffAt: at, limits: LIVE })
    await begin($, w)
    w.started = true
    await compacted($, w)
    await turnAt($, w, 76_000, 80_000)
    await reload($)
    await w.clock.settle()
    await turnAt($, w, 120_000, 125_000, { finish: true })
    expect(w.out.compacts.length).toBe(0)
    await $.classic.SessionStart({ source: 'clear' })
    await w.clock.settle()
    await turnAt($, w, 20_000, 121_000, { finish: true })
    expect(w.out.compacts.length).toBe(1)
  })
})

// T152 (D-review090): on 2026-11-24 the 18:58:40Z compaction was followed by a doorbell reload at 18:58:44Z, and the next
// compaction came at 139k (21:38Z) though the context after 18:58 was ~72k. The sequence below is that one, with the
// floor code loaded throughout: the floor survives the reload and 139k waits. What happened instead: T142 merged at
// 18:58:32Z, while the 18:58:13–18:58:40 compaction was already running under the pre-T142 copy; that copy kept no floor
// in $.state and ignored SessionStart's "compact", so the reload (the first load of the floor code) found none and the
// threshold stayed 120k: the second test.
describe('a reload seconds after a compaction (T152)', () => {
  const LIVE = { caps: [250000, 300000], compactAt: 120000, compactAfter: 80000, compactForce: 170000, compactBy: 400000 }
  async function turnAt($: any, w: ReturnType<typeof world>, startTok: number, endTok: number, finish = false) {
    w.files[DOCS + 'team-status.json'] = board([PM('LO2 review'), ENG('L205')])
    w.out.tokens = startTok
    await $.turn.start({ text: 'go', turnId: 't' })
    await w.clock.settle()
    w.out.tokens = endTok
    if (finish) w.files[DOCS + 'team-status.json'] = board([PM(), ENG('L205')], ['LO2 merged ' + Math.random(), 'old thing'])
    await $.turn.complete({ answer: 'ok', durationMs: 1000, isAborted: false, turnId: 't', reason: 'answer' })
    await w.clock.settle()
  }

  test('compaction, a reload 4 s later, the first turn after: the floor is kept and 139k waits for floor + 80k', async ($, on) => {
    const w = world(on, { people: [PM('LO2 review'), ENG('L205')], tokens: 0, handoffAt: at, limits: LIVE })
    await begin($, w)
    await turnAt($, w, 110_000, 123_000, true)
    expect(w.out.compacts.length).toBe(1)
    await $.classic.SessionStart({ source: 'compact' })
    await w.clock.settle()
    await w.clock.advance(4000)
    await reload($)
    await w.clock.settle()
    await turnAt($, w, 72_000, 74_000)
    await turnAt($, w, 130_000, 139_000, true)
    expect(w.out.compacts.length).toBe(1)
    await turnAt($, w, 139_000, 152_000, true)
    expect(w.out.compacts.length).toBe(2)
  })

  test('the 2026-11-24 reading: the reload is the floor code\'s first load, after a compaction the old copy ran: 139k compacts', async ($, on) => {
    const w = world(on, { people: [PM('LO2 review'), ENG('L205')], tokens: 0, handoffAt: at, limits: LIVE })
    await begin($, w)
    // the compaction at 123k was the pre-T142 copy's: it kept no floor and no measuring in $.state, and SessionStart's
    // "compact" reached only it. This copy, loaded by the reload, has heard neither.
    await reload($)
    await w.clock.settle()
    await turnAt($, w, 72_000, 74_000)
    await turnAt($, w, 130_000, 139_000, true)
    expect(w.out.compacts.length).toBe(1)
  })
})

describe('threshold (T142)', () => {
  test('120k before a floor is known, the larger of 120k and the floor + 80k after; 170k and 400k force, message or not', async () => {
    const l = { at: 120_000, after: 80_000, force: 170_000, by: 400_000 }
    expect(shouldCompact(119_999, l, true, false, null)).toBe(false)
    expect(shouldCompact(120_000, l, true, false, null)).toBe(true)
    expect(shouldCompact(155_999, l, true, false, 76_000)).toBe(false)
    expect(shouldCompact(156_000, l, true, false, 76_000)).toBe(true)
    expect(shouldCompact(169_999, l, false, false, 76_000)).toBe(false)
    expect(shouldCompact(170_000, l, false, false, 76_000)).toBe(true)
    expect(shouldCompact(170_000, l, false, true, 76_000)).toBe(true)
    expect(shouldCompact(169_999, l, true, true, 76_000)).toBe(false)
    expect(shouldCompact(400_000, l, false, true, 76_000)).toBe(true)
    expect(shouldCompact(119_999, l, true, false, 10_000)).toBe(false)
    expect(shouldCompact(120_000, l, true, false, 10_000)).toBe(true)
  })
})
