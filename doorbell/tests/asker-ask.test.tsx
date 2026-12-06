import { describe, expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'
import { reload } from './reload'
import { promptFor } from '../hooks/bell'

// T444 (D-askerring): an ask the asker passes to the PM (asker-asks.jsonl, kind "ask") rings the PM on the doorbell's
// first poll with the PM idle, instead of waiting for the 10-minute check-in; each ask once, remembered in the rung
// record (bell-rung.json, "ask <id> <at>"), across polls and a reload.
const PROJECT = '/p/proj'
const DATA = PROJECT + '/.ringmaster/'
const BELL = DATA + 'bell.jsonl'
const ASKS = DATA + 'asker-asks.jsonl'
const RUNG = '/state/bell-rung.json'
const at = Date.parse('2026-11-22T12:00:30Z')
const enc = new TextEncoder(), dec = new TextDecoder()

function world(on: On) {
  const files: Record<string, string> = { [PROJECT + '/.ringmaster/config.json']: JSON.stringify({ name: 'proj' }), [BELL]: '' }
  const out = { prompts: [] as string[], runs: [] as string[][], fail: false }
  on('fs.read', async (_$, e) => {
    if (!(e.path in files)) throw new Error('ENOENT ' + e.path)
    const o = e as { offset?: number; length?: number }
    if (o?.offset === undefined && o?.length === undefined) return { value: files[e.path]! }
    const b = enc.encode(files[e.path]!), from = o.offset ?? 0
    return { value: dec.decode(b.slice(from, o.length === undefined ? undefined : from + o.length)) }
  })
  on('fs.write', async (_$, e) => { files[e.path] = e.text; return { value: undefined } })
  on('fs.stat', async (_$, e) => {
    if (!(e.path in files)) throw new Error('ENOENT ' + e.path)
    return { value: { kind: 'file', size: enc.encode(files[e.path]!).length, mtimeMs: at, isLink: false } }
  })
  on('process.run', (async (_$: unknown, e: { argv: string[] }) => {
    out.runs.push([...e.argv])
    return { value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  }) as never)
  on('session.cwd', async () => ({ value: PROJECT }) as never)
  on('session.start', (async (_$: unknown, e: unknown) => e) as never)
  on('turn.start', async (_$, e) => ({ turnId: e.turnId }))
  on('turn.complete', async (_$, e) => ({ text: e.answer }))
  on('prompt.submit', (async (_$: unknown, e: { text: string }) => { if (out.fail) throw new Error('refused'); out.prompts.push(e.text); return { text: e.text } }) as never)
  mock.env(on, { RINGMASTER_PM: '1', RINGMASTER_PROJECT: PROJECT, RINGMASTER_STATE: '/state', HOME: '/home/x' })
  const clock = mock.clock(on, { now: at })
  mock.store(on)
  const ask = (...lines: object[]) => { files[ASKS] = (files[ASKS] ?? '') + lines.map(l => JSON.stringify(l) + '\n').join('') }
  const tick = async (n = 1) => { for (let i = 0; i < n; i++) { await clock.advance(1000); await clock.settle() } }
  return { files, out, clock, ask, tick }
}
const start = async ($: any) => { await $.session.start({ source: 'startup', sessionId: 's1', cwd: PROJECT } as never) }
const begin = async ($: any, w: { clock: { settle: () => Promise<void> } }) => { await $.turn.start({ text: 'x', turnId: 't1' }); await w.clock.settle() }
const end = async ($: any, w: { clock: { settle: () => Promise<void> } }) => { await $.turn.complete({ answer: 'ok', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' }); await w.clock.settle() }
const Q547 = { at: '2026-11-22T12:00:20Z', kind: 'ask', id: 'Q547', thread: 'Q545', text: 'Did T431 land before v0.30.0?' }
const LINE = 'The asker needs you to answer the designer\'s question Q547: Did T431 land before v0.30.0? Reply with ringmaster reply asker Q547 "<answer>".'

describe('the asker\'s asks ring the PM (T444)', () => {
  test('an open ask rings on the next idle poll, in plain words, and never again: not on later polls, nor after a reload', async ($, on) => {
    const w = world(on)
    await start($)
    await w.tick()
    w.ask(Q547)
    await w.tick()
    expect(w.out.prompts).toEqual([LINE])
    expect(JSON.parse(w.files[RUNG]!)).toEqual({ 'ask Q547 2026-11-22T12:00:20Z': Q547.text })
    await w.tick(5)
    await reload($)
    await w.tick(5)
    expect(w.out.prompts).toEqual([LINE])
  })

  test('a mid-turn PM gets it on its first idle poll, before the check-in is due', async ($, on) => {
    const w = world(on)
    await start($)
    await w.tick()
    await begin($, w)
    w.ask(Q547)
    await w.tick(30)
    expect(w.out.prompts).toEqual([])
    expect(w.files[RUNG]).toBeUndefined()
    await end($, w)
    await w.tick()
    expect(w.out.prompts).toEqual([LINE])
    // the check-in (12:04) hasn't run: the ask didn't wait for it
    expect(w.out.runs).toEqual([])
  })

  test('an ask the PM replied to, or one past the asker\'s 30 minutes, doesn\'t ring', async ($, on) => {
    const w = world(on)
    await start($)
    await w.tick()
    w.ask(Q547, { at: '2026-11-22T12:00:25Z', kind: 'reply', id: 'Q547', text: 'yes' },
      { at: '2026-11-22T11:20:00Z', kind: 'ask', id: 'Q500', thread: 'Q500', text: 'old one' })
    await w.tick(3)
    expect(w.out.prompts).toEqual([])
  })

  test('a card chat\'s ask names the card; two at once ring as one list', async ($, on) => {
    const w = world(on)
    await start($)
    await w.tick()
    w.ask(Q547, { at: '2026-11-22T12:00:21Z', kind: 'ask', id: 'T444', thread: 'T444', text: 'is eng5 still on it' })
    await w.tick()
    expect(w.out.prompts).toEqual(['New for you:\n- ' + LINE
      + '\n- The asker needs you to answer the designer\'s message in the chat on T444: is eng5 still on it. Reply with ringmaster reply asker T444 "<answer>".'])
  })

  test('a refused prompt leaves its ask unrung: it rings on a later poll', async ($, on) => {
    const w = world(on)
    await start($)
    await w.tick()
    w.out.fail = true
    w.ask(Q547)
    await w.tick()
    expect(w.out.prompts).toEqual([])
    expect(JSON.parse(w.files[RUNG] ?? '{}')).toEqual({})
    w.out.fail = false
    await w.tick()
    expect(w.out.prompts).toEqual([LINE])
    await w.tick(3)
    expect(w.out.prompts).toEqual([LINE])
  })
})

describe('promptFor with asks (T444)', () => {
  const next = (id: string, text: string) => ({ kind: 'next', id, text, at: '2026-11-22T12:00:00Z' }) as never
  test('without asks it opens as before: the harness\'s own lines alone still under the designer\'s head', () => {
    expect(promptFor([], {}, ['Start todo: y', 'Start todo: z'])).toBe('The designer, on the board:\n- Start todo: y\n- Start todo: z')
    expect(promptFor([next('T1', 'x')], {}, ['Start todo: y'])).toBe('The designer, on the board:\n- Queued by the designer: x\n- Start todo: y')
  })
  test('an ask beside the designer\'s lines gets its own line after them, not under the designer\'s head', () => {
    const board = promptFor([next('T1', 'x'), next('T2', 'w')])
    expect(board).toMatch(/^The designer, on the board:\n- /)
    expect(promptFor([next('T1', 'x'), next('T2', 'w')], {}, [], new Set(), [LINE])).toBe(board + '\n\n' + LINE)
    expect(promptFor([next('T1', 'x')], {}, [], new Set(), [LINE])).toBe(promptFor([next('T1', 'x')]) + '\n\n' + LINE)
    expect(promptFor([], {}, [], new Set(), [LINE])).toBe(LINE)
  })
})
