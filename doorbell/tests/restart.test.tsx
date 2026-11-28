import { describe, expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

import { reload } from './reload'
// a second copy of the module: the kit's plugin loads its own, so this one stands for the copy a hot reload brings in
import { restartResume } from '../hooks/restart'
import type { Paths } from '../hooks/paths'

// Restart PM from the board (T50): the doorbell picks up the board's press, waits for the PM between turns, has it
// update the handoff, checks the handoff moved, and clears the session; or stops, saying why.
const PROJECT = '/p/proj'
const DATA = PROJECT + '/.ringmaster/'
const HANDOFF = DATA + 'PM-HANDOFF.md'
const BELL = DATA + 'bell.jsonl'
const RESTART = '/state/pm-restart.json'
const at = Date.parse('2026-11-23T12:00:00Z')
const iso = (ms: number) => new Date(ms).toISOString()
const PROMPT = 'Update .ringmaster/PM-HANDOFF.md now for a restart; reply done. (Restart PM on the board: once this turn ends, this conversation is cleared and the fresh one starts from the handoff.)'

function world(on: On, opts: { refuseClear?: boolean; noFresh?: boolean } = {}) {
  const files: Record<string, string> = { [PROJECT + '/.ringmaster/config.json']: JSON.stringify({ name: 'proj' }), [BELL]: '', '/state/bell-offset.json': JSON.stringify({ offset: 0 }) }
  const mtimes: Record<string, number> = { [HANDOFF]: at - 3600_000 }
  const out = { prompts: [] as string[], commands: [] as string[], compacts: 0, fresh: false }
  const hold: { write: Deferred | null; now: { skip: number; gate: Deferred } | null } = { write: null, now: null }

  on('fs.read', async (_$, e) => {
    if (e.path.endsWith('/core/settings/context-limits.json')) return { value: JSON.stringify({ caps: [250000, 300000], compactAt: 200000, compactBy: 400000 }) }
    if (!(e.path in files)) throw new Error('ENOENT ' + e.path)
    return { value: files[e.path]! }
  })
  // a held write (hold.write, one-shot on the record): it lands only when released, with the text it went out with
  on('fs.write', async (_$, e) => {
    const gate = e.path === RESTART ? hold.write : null
    if (gate) { hold.write = null; await gate.promise }
    files[e.path] = e.text
    return { value: undefined }
  })
  on('fs.stat', async (_$, e) => {
    if (e.path in mtimes) return { value: { kind: 'file', size: 1, mtimeMs: mtimes[e.path]!, isLink: false } }
    if (!(e.path in files)) throw new Error('ENOENT ' + e.path)
    return { value: { kind: 'file', size: new TextEncoder().encode(files[e.path]!).length, mtimeMs: at, isLink: false } }
  })
  on('session.cwd', async () => ({ value: PROJECT }) as never)
  // the doorbell's check-in (T85) runs ringmaster checkin --ring every 10 minutes: quiet here
  on('process.run', (async () => ({ value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })) as never)
  on('session.start', (async (_$: unknown, e: unknown) => e) as never)
  on('session.usage', async () => ({ value: { startedAt: at, context: { tokens: 450_000, window: 1_000_000, percent: 45 } } }) as never)
  on('session.compact', async () => { out.compacts++; return { skip: 'test' } as never })
  on('prompt.submit', (async (_$: unknown, e: { text: string }) => { out.prompts.push(e.text); return { text: e.text } }) as never)
  on('command.run', (async (_$: unknown, e: { command: string }) => {
    out.commands.push(e.command)
    // the fresh session starts as the /clear runs: the test raises the settings hooks' SessionStart, source "clear"
    if (e.command === 'clear' && !opts.refuseClear && !opts.noFresh) out.fresh = true
    // a refusal: the call on $ rejects (nothing beneath answers it)
    if (opts.refuseClear) throw new Error('past a host limit')
    return { value: { text: '' } }
  }) as never)
  on('command.register', (async (_$: unknown, e: { name: string }) => ({ value: { command: e.name } })) as never)
  on('turn.start', async (_$, e) => ({ turnId: e.turnId }))
  on('turn.complete', async (_$, e) => ({ text: e.answer }))
  on('classic.SessionStart', (async () => ({})) as never)
  mock.env(on, { RINGMASTER_PM: '1', RINGMASTER_PROJECT: PROJECT, RINGMASTER_STATE: '/state', HOME: '/home/x' })
  // a held clock read (hold.now: let `skip` reads through, then hold the next until released), in front of the mock
  // clock's own clock.now
  const onClock = ((ev: string, ...rest: any[]) => ev !== 'clock.now' ? (on as any)(ev, ...rest) : (on as any)('clock.now', async ($: unknown, e: unknown, next: unknown) => {
    const h = hold.now
    if (h) { if (h.skip > 0) h.skip--; else { hold.now = null; await h.gate.promise } }
    return rest[0]($, e, next)
  })) as unknown as On
  const clock = mock.clock(onClock, { now: at })
  mock.store(on)
  const tick = async (n = 1) => { for (let i = 0; i < n; i++) { await clock.advance(1000); await clock.settle() } }
  const rec = () => (files[RESTART] ? JSON.parse(files[RESTART]) : null)
  const press = (ms = at) => { files[RESTART] = JSON.stringify({ at: iso(ms), updated: iso(ms), step: 'asked' }) }
  return { files, mtimes, out, clock, tick, rec, press, hold }
}
type Deferred = { promise: Promise<void>; release: () => void }
const deferred = (): Deferred => { let release = () => {}; const promise = new Promise<void>(r => { release = r }); return { promise, release } }
const start = async ($: any) => { await $.session.start({ source: 'startup', sessionId: 's1', cwd: PROJECT } as never) }
const turnStart = async ($: any, w: ReturnType<typeof world>, text: string, id = 't1') => { await $.turn.start({ text, turnId: id }); await w.clock.settle() }
const turnEnd = async ($: any, w: ReturnType<typeof world>, id = 't1', reason = 'answer') => {
  await $.turn.complete({ answer: 'done', durationMs: 1000, isAborted: reason !== 'answer', turnId: id, reason })
  await w.clock.settle()
  if (w.out.fresh) { w.out.fresh = false; await $.classic.SessionStart({ source: 'clear' }); await w.clock.settle() }
}

describe('restart', () => {
  test('waits for the PM between turns, has it update the handoff, then clears the session', async ($, on) => {
    const w = world(on)
    await start($)
    await w.tick()
    await turnStart($, w, 'some work')
    w.press(at + 1000)
    await w.tick(3)
    expect(w.rec().step).toBe('waiting')
    expect(w.out.prompts).toEqual([])
    // the bell holds off while the restart runs
    w.files[BELL] = JSON.stringify({ at: 't', kind: 'next', text: 'later', id: 'T9' }) + '\n'
    await w.tick(2)
    expect(w.out.prompts).toEqual([])
    await turnEnd($, w)
    await w.tick()
    expect(w.rec().step).toBe('handoff')
    expect(w.out.prompts).toEqual([PROMPT])
    await turnStart($, w, PROMPT, 't2')
    w.mtimes[HANDOFF] = at + 5000
    await turnEnd($, w, 't2')
    expect(w.out.commands).toEqual(['clear'])
    expect(w.rec()).toMatchObject({ at: iso(at + 1000), step: 'done' })
    expect(w.out.compacts).toBe(0)
    // and the bell rings again, into the fresh conversation
    await w.tick(2)
    expect(w.out.prompts).toEqual([PROMPT, 'Queued by the designer: later'])
  })

  test('a hot reload mid-restart (T146) carries on: the handoff turn running at the reload still ends in the /clear', async ($, on) => {
    const w = world(on)
    await start($)
    await w.tick()
    await turnStart($, w, 'some work')
    w.press(at + 1000)
    await w.tick(2)
    expect(w.rec().step).toBe('waiting')
    // a sync reloads the doorbell while the PM is in a turn: the restart still waits for it
    await reload($)
    await w.tick(3)
    expect(w.rec().step).toBe('waiting')
    expect(w.out.prompts).toEqual([])
    await turnEnd($, w)
    await w.tick()
    expect(w.rec().step).toBe('handoff')
    await turnStart($, w, PROMPT, 't2')
    // and again during the handoff turn
    await reload($)
    w.mtimes[HANDOFF] = at + 5000
    await turnEnd($, w, 't2')
    expect(w.out.commands).toEqual(['clear'])
    expect(w.rec()).toMatchObject({ at: iso(at + 1000), step: 'done' })
    expect(w.out.prompts).toEqual([PROMPT])
  })

  test('a hot reload between the handoff turn\'s end and its check (T146) still checks it and clears', async ($, on) => {
    const w = world(on)
    await start($)
    w.press(at)
    await w.tick(2)
    await turnStart($, w, PROMPT, 't2')
    w.mtimes[HANDOFF] = at + 5000
    // the turn ends; the old copy's check never runs (the reload comes first)
    await $.turn.complete({ answer: 'done', durationMs: 1000, isAborted: false, turnId: 't2', reason: 'answer' })
    await reload($)
    await w.clock.settle()
    expect(w.out.commands).toEqual(['clear'])
  })

  test('two copies of the module after a hot reload (T146) both schedule the handoff check: one clear, not two', async ($, on) => {
    // one $.state for both copies: the test keeps it, answering the kit's copy through its hooks and this file's directly
    const kept = new Map<string, { value: unknown; version: number }>()
    const name = (e: { plugin: string; key: string }) => e.plugin + '/' + e.key
    const get = async (e: { plugin: string; key: string }) => kept.get(name(e)) ?? { value: undefined, version: 0 }
    const set = async (e: { plugin: string; key: string }, value: unknown, o: { ifVersion?: number } = {}) => {
      const now = await get(e)
      if (o.ifVersion !== undefined && o.ifVersion !== now.version) return { isSet: false, version: now.version }
      kept.set(name(e), { value: structuredClone(value), version: now.version + 1 })
      return { isSet: true, version: now.version + 1 }
    }
    on('state.get', (async (_$: unknown, e: any) => ({ value: await get(e) })) as never)
    on('state.set', (async (_$: unknown, e: any) => ({ value: await set(e, e.value, { ifVersion: e.ifVersion }) })) as never)
    const w = world(on)
    // its clock: the kit's mock clock reads the time; a wait of its own, run after the kit's copy has settled
    const waits: (() => void)[] = []
    const clock = { now: async () => w.clock.now(), after: (_ms: number, fn: () => void) => { waits.push(fn); return { cancel: () => {} } } }
    const wrote: string[] = []
    // and the world's files, as the world's hooks answer the kit's copy. Its /clear doesn't reach the world's
    // command.run, so what it writes to the restart record shows whether it went on: a copy that acts records 'restarting'
    const fs = {
      read: async (f: string) => { if (!(f in w.files)) throw new Error('ENOENT ' + f); return w.files[f]! },
      write: async (f: string, text: string) => { wrote.push(f); w.files[f] = text },
      stat: async (f: string) => {
        if (f in w.mtimes) return { kind: 'file', size: 1, mtimeMs: w.mtimes[f]!, isLink: false }
        if (!(f in w.files)) throw new Error('ENOENT ' + f)
        return { kind: 'file', size: 1, mtimeMs: at, isLink: false }
      },
      list: async () => [],
    }
    const nouns: Record<string, unknown> = { state: { get, set: (r: any, v: unknown, o?: any) => set(r, v, o) }, clock, fs }
    const $b = new Proxy($ as any, { get: (t, k) => (typeof k === 'string' && k in nouns ? nouns[k] : t[k]) })
    await start($)
    w.press(at)
    await w.tick(2)
    await turnStart($, w, PROMPT, 't2')
    w.mtimes[HANDOFF] = at + 5000
    // the old copy (the kit's) schedules its check as the turn ends; the new copy (this file's), loading before that
    // check runs, finds the turn over in $.state and schedules its own
    await $.turn.complete({ answer: 'done', durationMs: 1000, isAborted: false, turnId: 't2', reason: 'answer' })
    const st = (f: string) => '/state/' + f
    const paths = {
      name: 'proj', project: PROJECT, bell: BELL, queue: DATA + 'decisions.json', work: DATA + 'team-status.json',
      releases: DATA + 'releases.json', questionAnswers: DATA + 'question-answers.json', inbox: DATA + 'inbox', handoff: HANDOFF,
      restart: RESTART, tags: PROJECT + '/.git/refs/tags', offset: st('bell-offset.json'), rung: st('bell-rung.json'),
      cleared: st('bell-cleared.json'), rungAt: st('bell-rung-at.json'), digest: st('bell-digest.json'), pending: st('bell-pending.json'),
      bin: '/home/x/.local/share/ringmaster/current/bin/ringmaster', timeout: '/home/x/.local/share/ringmaster/current/core/timeout.mjs', running: st('doorbell.json'), version: null, live: false,
      limits: '/core/settings/context-limits.json', rel: (f: string) => (f.startsWith(PROJECT + '/') ? f.slice(PROJECT.length + 1) : f),
    } satisfies Paths
    await restartResume($b, paths)
    expect(waits.length).toBe(1)
    await w.clock.settle()
    for (const fn of waits.splice(0)) fn()
    // this copy's check goes on its own clock and files, which the kit's settle doesn't wait for: give it turns
    for (let i = 0; i < 20; i++) await w.clock.settle()
    expect(w.out.commands).toEqual(['clear'])
    // the old copy took the check (the claim in $.state) and cleared; the new one stood back: no step of its own
    expect(kept.get('ringmaster-doorbell/restartCheck')?.value).toEqual({ at: iso(at) })
    expect(wrote).toEqual([])
  })

  test('a handoff turn that leaves PM-HANDOFF.md as it was stops the restart; nothing is cleared', async ($, on) => {
    const w = world(on)
    await start($)
    w.press(at)
    await w.tick(2)
    expect(w.rec().step).toBe('handoff')
    await turnStart($, w, PROMPT, 't2')
    await turnEnd($, w, 't2')
    expect(w.out.commands).toEqual([])
    expect(w.rec()).toMatchObject({ step: 'stopped', why: "The PM's turn ended without updating .ringmaster/PM-HANDOFF.md, so it wasn't cleared" })
  })

  test('another turn first (a bell prompt, the designer typing) is not the handoff turn', async ($, on) => {
    const w = world(on)
    await start($)
    w.press(at)
    await w.tick(2)
    await turnStart($, w, 'the designer typed this', 't2')
    await turnEnd($, w, 't2')
    expect(w.rec().step).toBe('handoff')
    await turnStart($, w, PROMPT, 't3')
    w.mtimes[HANDOFF] = at + 9000
    await turnEnd($, w, 't3')
    expect(w.rec().step).toBe('done')
  })

  test('a handoff turn past 5 minutes stops it, and the PM is not cleared when it ends late', async ($, on) => {
    const w = world(on)
    await start($)
    w.press(at)
    await w.tick(2)
    await turnStart($, w, PROMPT, 't2')
    await w.clock.advance(5 * 60_000 + 2000)
    await w.clock.settle()
    expect(w.rec()).toMatchObject({ step: 'stopped', why: "The handoff turn took over 5 minutes, so the PM wasn't cleared" })
    w.mtimes[HANDOFF] = at + 400_000
    await turnEnd($, w, 't2')
    expect(w.out.commands).toEqual([])
    expect(w.rec().step).toBe('stopped')
  })

  test('a refused /clear stops it and says why', async ($, on) => {
    const w = world(on, { refuseClear: true })
    await start($)
    w.press(at)
    await w.tick(2)
    await turnStart($, w, PROMPT, 't2')
    w.mtimes[HANDOFF] = at + 5000
    await turnEnd($, w, 't2')
    expect(w.out.commands).toEqual(['clear'])
    expect(w.rec().step).toBe('stopped')
    expect(w.rec().why).toMatch(/^Claude Code refused the \/clear: /)
  })

  test('a press older than a minute is not carried out; the record beats while a step runs', async ($, on) => {
    const w = world(on)
    await start($)
    w.press(at - 120_000)
    await w.tick()
    expect(w.rec()).toMatchObject({ step: 'stopped', why: "The PM's doorbell didn't pick the restart up within a minute" })
    expect(w.out.prompts).toEqual([])
    await turnStart($, w, 'long work')
    w.press(at + 1000)
    await w.tick(2)
    const first = w.rec().updated
    await w.tick(25)
    expect(w.rec().step).toBe('waiting')
    expect(Date.parse(w.rec().updated)).toBeGreaterThan(Date.parse(first))
  })

  test('no compaction while a restart runs, even past 400k', async ($, on) => {
    const w = world(on)
    await start($)
    await turnStart($, w, 'work')
    w.press(at)
    await w.tick(2)
    await turnEnd($, w)
    expect(w.out.compacts).toBe(0)
  })

  test('done only once the fresh session has started; no fresh session within 2 minutes stops it', async ($, on) => {
    const w = world(on, { noFresh: true })
    await start($)
    w.press(at)
    await w.tick(2)
    await turnStart($, w, PROMPT, 't2')
    w.mtimes[HANDOFF] = at + 5000
    await turnEnd($, w, 't2')
    expect(w.out.commands).toEqual(['clear'])
    expect(w.rec().step).toBe('restarting')
    await w.clock.advance(2 * 60_000 + 2000)
    await w.clock.settle()
    expect(w.rec()).toMatchObject({ step: 'stopped', why: 'The /clear ran but no fresh session started within 2 minutes' })
  })

  test('the fresh session after the /clear ends it, done', async ($, on) => {
    const w = world(on, { noFresh: true })
    await start($)
    w.press(at)
    await w.tick(2)
    await turnStart($, w, PROMPT, 't2')
    w.mtimes[HANDOFF] = at + 5000
    await turnEnd($, w, 't2')
    expect(w.rec().step).toBe('restarting')
    // a startup or compact SessionStart is not the fresh session
    await $.classic.SessionStart({ source: 'compact' })
    await w.clock.settle()
    expect(w.rec().step).toBe('restarting')
    await $.classic.SessionStart({ source: 'clear' })
    await w.clock.settle()
    expect(w.rec().step).toBe('done')
  })

  test('a PM in a turn for over 5 minutes stops it before the handoff', async ($, on) => {
    const w = world(on)
    await start($)
    await turnStart($, w, 'long work')
    w.press(at)
    await w.tick(2)
    expect(w.rec().step).toBe('waiting')
    await w.clock.advance(5 * 60_000 + 2000)
    await w.clock.settle()
    expect(w.rec()).toMatchObject({ step: 'stopped', why: "The PM stayed in a turn for over 5 minutes, so it wasn't cleared" })
    await turnEnd($, w)
    await w.tick(2)
    expect(w.out.prompts).toEqual([])
  })

  test('a member\'s question that came during the handoff turn stops it before the /clear', async ($, on) => {
    const w = world(on)
    w.files[DATA + 'team-status.json'] = JSON.stringify({ people: [{ who: 'eng3', now: 'T9' }] })
    w.files[DATA + 'inbox/eng3.jsonl'] = JSON.stringify({ at: iso(at - 3600_000), kind: 'progress', text: 'step 1' }) + '\n'
    on('fs.list', (async (_$: unknown, e: { path: string }) => ({ value: Object.keys(w.files).filter(f => f.startsWith(e.path + '/')).map(f => ({ name: f.slice(e.path.length + 1), kind: 'file', size: 1, mtimeMs: at, isLink: false })) })) as never)
    await start($)
    w.press(at)
    await w.tick(2)
    await turnStart($, w, PROMPT, 't2')
    w.files[DATA + 'inbox/eng3.jsonl'] += JSON.stringify({ at: iso(at + 2000), kind: 'question', text: 'which branch?' }) + '\n'
    w.mtimes[HANDOFF] = at + 5000
    await turnEnd($, w, 't2')
    expect(w.out.commands).toEqual([])
    expect(w.rec()).toMatchObject({ step: 'stopped', why: "eng3 asked the PM a question with no answer yet, so the PM wasn't cleared: it answers first, then Restart" })
  })

  test('a board question (T49) rung during a restart waits for the fresh session', async ($, on) => {
    const w = world(on, { noFresh: true })
    await start($)
    await turnStart($, w, 'work')
    w.press(at)
    await w.tick(2)
    w.files[BELL] = JSON.stringify({ at: 't', kind: 'question', id: 'Q1', text: 'why is eng3 idle?' }) + '\n'
    await w.tick(3)
    expect(w.out.prompts).toEqual([])
    await turnEnd($, w)
    await w.tick()
    expect(w.out.prompts).toEqual([PROMPT])
    await turnStart($, w, PROMPT, 't2')
    w.mtimes[HANDOFF] = at + 5000
    await turnEnd($, w, 't2')
    await $.classic.SessionStart({ source: 'clear' })
    await w.clock.settle()
    await w.tick(2)
    expect(w.out.prompts.length).toBe(2)
    expect(w.out.prompts[1]).toContain('why is eng3 idle?')
  })

  test('the 20 s heartbeat never puts restarting back over done, even when the fresh session lands on a beat', async ($, on) => {
    const w = world(on, { noFresh: true })
    await start($)
    w.press(at)
    await w.tick(2)
    await turnStart($, w, PROMPT, 't2')
    w.mtimes[HANDOFF] = at + 5000
    await turnEnd($, w, 't2')
    expect(w.rec().step).toBe('restarting')
    // up to the beat, then the beat's tick and the fresh session together
    await w.clock.advance(18_000)
    await w.clock.settle()
    await Promise.all([w.clock.advance(1000), $.classic.SessionStart({ source: 'clear' }), w.clock.advance(1000)])
    await w.clock.settle()
    expect(w.rec().step).toBe('done')
    // and no beat after it either
    await w.tick(45)
    expect(w.rec().step).toBe('done')
  })

  // The two races, held in place with deferreds so they happen every time (each fails on 5fc244f).
  test('race: a heartbeat whose write is still landing when the fresh session ends it doesn\'t put restarting back over done', async ($, on) => {
    const w = world(on, { noFresh: true })
    await start($)
    w.press(at)
    await w.tick(2)
    await turnStart($, w, PROMPT, 't2')
    w.mtimes[HANDOFF] = at + 5000
    await turnEnd($, w, 't2')
    expect(w.rec().step).toBe('restarting')
    await w.tick(19)
    // the next tick's heartbeat goes out; its write is held
    const gate = deferred()
    w.hold.write = gate
    await w.tick()
    expect(w.hold.write).toBeNull()
    // the fresh session ends the restart while the heartbeat's write is still out
    const fresh = $.classic.SessionStart({ source: 'clear' })
    await w.clock.settle()
    gate.release()
    await fresh
    await w.clock.settle()
    expect(w.rec().step).toBe('done')
  })

  test('race: a heartbeat held on the clock when the handoff turn ends doesn\'t write handoff back over restarting', async ($, on) => {
    const w = world(on, { noFresh: true })
    await start($)
    w.press(at)
    await w.tick(2)
    expect(w.rec().step).toBe('handoff')
    await turnStart($, w, PROMPT, 't2')
    await w.tick(18)
    // the next tick: its own clock read goes through, the heartbeat's is held
    const gate = deferred()
    w.hold.now = { skip: 1, gate }
    await w.tick()
    expect(w.hold.now).toBeNull()
    // the handoff turn ends meanwhile: restarting, then the /clear
    w.mtimes[HANDOFF] = at + 5000
    const ended = turnEnd($, w, 't2')
    await w.clock.settle()
    gate.release()
    await ended
    await w.clock.settle()
    expect(w.rec().step).toBe('restarting')
    expect(w.out.commands).toEqual(['clear'])
    // so the fresh session is heard, and the run ends
    await $.classic.SessionStart({ source: 'clear' })
    await w.clock.settle()
    expect(w.rec().step).toBe('done')
  })

  test('a restart never runs on: past its stops (and the 15-minute backstop) it ends, stopped', async ($, on) => {
    const w = world(on, { noFresh: true })
    await start($)
    w.press(at)
    await w.tick(2)
    await turnStart($, w, PROMPT, 't2')
    w.mtimes[HANDOFF] = at + 5000
    await turnEnd($, w, 't2')
    // here the 2-minute fresh-session stop ends it first; the 15-minute backstop is for a step whose own stop can't
    // fire (a stuck write or a lost turn end): either way the run ends and the bell comes back
    await w.clock.advance(15 * 60_000 + 2000)
    await w.clock.settle()
    expect(w.rec().step).toBe('stopped')
    await w.tick(3)
    expect(w.out.prompts.filter(t => t !== PROMPT)).toEqual([])
  })
})

