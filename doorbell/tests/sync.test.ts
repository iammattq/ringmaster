import { describe, expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

// T124: a harness sync swaps HARNESS/current to a new release (and, before T124, its prune could remove the release
// this doorbell was loaded from). The bell must keep ringing through it: nothing it reads or writes to ring lives in its
// own release folder or depends on where `current` points. What actually unloaded the hooks at 11:05:44 was the prune
// removing the folder (bin/ringmaster, test/sync-prune.test.ts); this guards the doorbell's side.
const PROJECT = '/p/proj'
const DATA = PROJECT + '/.ringmaster/'
const BELL = DATA + 'bell.jsonl'
const HARNESS = '/h'
const at = Date.parse('2026-11-24T11:05:00Z')
const enc = new TextEncoder(), dec = new TextDecoder()

function world(on: On) {
  const files: Record<string, string> = {
    [PROJECT + '/.ringmaster/config.json']: JSON.stringify({ name: 'proj' }),
    [BELL]: '',
  }
  // every path the doorbell touches after the swap, to check none is outside the project and its state folder
  const after = { on: false, paths: [] as string[] }
  const seen = (p: string) => { if (after.on) after.paths.push(p) }
  const prompts: string[] = []
  on('fs.read', async (_$, e) => {
    seen(e.path)
    if (!(e.path in files)) throw new Error('ENOENT ' + e.path)
    const o = e as { offset?: number; length?: number }
    if (o?.offset === undefined && o?.length === undefined) return { value: files[e.path]! }
    const b = enc.encode(files[e.path]!), from = o.offset ?? 0
    return { value: dec.decode(b.slice(from, o.length === undefined ? undefined : from + o.length)) }
  })
  on('fs.write', async (_$, e) => { seen(e.path); files[e.path] = e.text; return { value: undefined } })
  on('fs.stat', async (_$, e) => {
    seen(e.path)
    if (!(e.path in files)) throw new Error('ENOENT ' + e.path)
    return { value: { kind: 'file', size: enc.encode(files[e.path]!).length, mtimeMs: at, isLink: false } }
  })
  on('session.cwd', async () => ({ value: PROJECT }) as never)
  on('session.start', (async (_$: unknown, e: unknown) => e) as never)
  on('prompt.submit', (async (_$: unknown, e: { text: string }) => { prompts.push(e.text); return { text: e.text } }) as never)
  mock.env(on, { RINGMASTER_PM: '1', RINGMASTER_PROJECT: PROJECT, RINGMASTER_STATE: '/state', RINGMASTER_HARNESS: HARNESS, HOME: '/home/x' })
  const clock = mock.clock(on, { now: at })
  mock.store(on)
  const append = (...lines: object[]) => { files[BELL] = (files[BELL] ?? '') + lines.map(l => JSON.stringify(l) + '\n').join('') }
  const tick = async (n = 1) => { for (let i = 0; i < n; i++) { await clock.advance(1000); await clock.settle() } }
  /** The sync: every harness file the doorbell might have read is gone (the old release removed, current repointed). */
  const sync = () => { for (const f of Object.keys(files)) if (f.startsWith(HARNESS + '/')) delete files[f]; after.on = true }
  return { files, prompts, append, tick, sync, after }
}
const start = async ($: any) => { await $.session.start({ source: 'startup', sessionId: 's1', cwd: PROJECT } as never) }
const ans = (id: string, text: string) => ({ at: '2026-11-24T11:05:30Z', kind: 'answer', id, text })

describe('the doorbell through a harness sync', () => {
  test('an answer written while current is swapped rings within its normal interval (the next one-second poll)', async ($, on) => {
    const w = world(on)
    await start($)
    await w.tick()
    w.append(ans('D-T100m', 'Merge'))
    await w.tick()
    expect(w.prompts.length).toBe(1)
    // the 11:05 morning: a merge's sync swaps current, then the designer answers the next item
    w.sync()
    w.append(ans('L-T118', 'Good'))
    await w.tick()
    expect(w.prompts.length).toBe(2)
    expect(w.prompts[1]).toContain('The designer answered L-T118 on the board: "Good"')
    // and again a minute later, with nothing re-armed
    w.append(ans('L-T93', 'Good'))
    await w.tick(60)
    expect(w.prompts.length).toBe(3)
  })

  test('after the swap, ringing touches only the project and its state folder: nothing in its release or through current', async ($, on) => {
    const w = world(on)
    await start($)
    await w.tick()
    w.sync()
    w.append(ans('D-T88m', 'Merge'), { at: 't', kind: 'member', who: 'eng2', said: 'question', text: 'which icon?' })
    await w.tick(3)
    expect(w.prompts.length).toBe(1)
    expect(w.after.paths.length).toBeGreaterThan(0)
    // and root's list of the designer's keys (T803), which no sync moves
    expect(w.after.paths.filter(p => !p.startsWith(PROJECT + '/') && !p.startsWith('/state/') && p !== '/etc/ringmaster/press-keys.json')).toEqual([])
  })
})
