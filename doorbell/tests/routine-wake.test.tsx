import { describe, expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

// T128 (D-routineWake): a routine merge or answer the doorbell runs itself rings the PM, the digest line as the prompt,
// when the PM waits on it: (a) a release is at go (the first untagged version in releases.json is ready or releasing), or
// (b) an item it answers is marked "wake": true. A version ready without go (its Cut waiting) stays quiet. Otherwise it stays quiet, in the digest only (T85).
const PROJECT = '/p/proj'
const DATA = PROJECT + '/.ringmaster/'
const BELL = DATA + 'bell.jsonl'
const RELEASES = DATA + 'releases.json'
const at = Date.parse('2026-11-22T12:00:30Z')
const enc = new TextEncoder(), dec = new TextDecoder()
type Result = { exitCode: number; stdout: string; stderr: string }

function world(on: On, queue: object, files0: Record<string, string> = {}, results: (argv: string[]) => Result = argv =>
  ({ exitCode: 0, stdout: argv[6] === 'merge' ? `merge: ${argv[7]} merged into main at abc` : '', stderr: '' })) {
  const files: Record<string, string> = {
    [PROJECT + '/.ringmaster/config.json']: JSON.stringify({ name: 'proj' }),
    [DATA + 'decisions.json']: JSON.stringify(queue),
    [BELL]: '',
    ...files0,
  }
  const out = { prompts: [] as string[], runs: [] as string[][] }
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
    return { value: { ...results([...e.argv]), isStdoutTruncated: false, isStderrTruncated: false } }
  }) as never)
  on('session.cwd', async () => ({ value: PROJECT }) as never)
  on('session.start', (async (_$: unknown, e: unknown) => e) as never)
  on('turn.start', async (_$, e) => ({ turnId: e.turnId }))
  on('turn.complete', async (_$, e) => ({ text: e.answer }))
  on('prompt.submit', (async (_$: unknown, e: { text: string }) => { out.prompts.push(e.text); return { text: e.text } }) as never)
  mock.env(on, { RINGMASTER_PM: '1', RINGMASTER_PROJECT: PROJECT, RINGMASTER_STATE: '/state', HOME: '/home/x' })
  const clock = mock.clock(on, { now: at })
  mock.store(on)
  const append = (...lines: object[]) => { files[BELL] = files[BELL] + lines.map(l => JSON.stringify(l) + '\n').join('') }
  const tick = async (n = 1) => { for (let i = 0; i < n; i++) { await clock.advance(1000); await clock.settle() } }
  return { files, out, append, tick }
}
const start = async ($: any) => { await $.session.start({ source: 'startup', sessionId: 's1', cwd: PROJECT } as never) }
const ans = (id: string, text: string) => ({ at: 't', kind: 'answer', id, text })
const merges = (w: { out: { runs: string[][] } }) => w.out.runs.filter(r => r[6] === 'merge' || r[6] === 'answer').map(r => r.slice(6, 8).join(' '))

const QUEUE = {
  decide: [
    { id: 'D1', title: 'Merge T76', q: 'Merge?', rec: 'Merge', branch: 'feature/t76-x', head: 'abc1234567' },
    { id: 'D2', title: 'Merge the bump', q: 'Merge?', rec: 'Merge', branch: 'release/v0.7.0', head: 'abc1234567', wake: true },
    { id: 'D4', title: 'The tray (T78)', q: 'Merge?', options: ['Merge', 'Not yet'] },
  ],
  look: [
    { id: 'L2', what: 'a study', wake: true },
    { id: 'L3', what: 'the tray', branch: 'feature/t78-tray', verifiedAt: '1231231231', for: 'D4', wake: true },
  ],
  run: [
    { id: 'R-login', title: 'Log in', what: 'gh auth login', commands: ['gh auth login'], routine: true, wake: true },
    { id: 'R-quiet', title: 'Quiet', what: 'x', commands: ['x'], routine: true },
  ],
}
const plan = (...v: object[]) => ({ [RELEASES]: JSON.stringify(v) })

describe('routine answers the PM waits on ring it', () => {
  test('a plain routine merge stays quiet: digest only, even with a release planned or already tagged', async ($, on) => {
    const w = world(on, QUEUE, plan({ version: 'v0.6.0', items: [], status: 'tagged' }, { version: 'v0.7.0', items: ['T1'], status: 'planned' }))
    await start($)
    await w.tick()
    w.append(ans('D1', 'Merge'), ans('R-quiet', 'Done'))
    await w.tick(3)
    expect(merges(w)).toEqual(['merge feature/t76-x', 'answer R-quiet'])
    expect(w.out.prompts).toEqual([])
    expect(JSON.parse(w.files['/state/bell-digest.json']!).map((x: { text: string }) => x.text)).toEqual(['merged feature/t76-x (D1 Merge)', 'cleared R-quiet (R-quiet Done)'])
  })

  test('no releases.json at all: quiet', async ($, on) => {
    const w = world(on, QUEUE)
    await start($)
    await w.tick()
    w.append(ans('D1', 'Merge'))
    await w.tick(3)
    expect(merges(w)).toEqual(['merge feature/t76-x'])
    expect(w.out.prompts).toEqual([])
  })

  test('(a) a release the designer said go on: the merge rings, the digest line as its prompt, and the digest empties', async ($, on) => {
    const w = world(on, QUEUE, plan({ version: 'v0.6.0', items: [], status: 'tagged' }, { version: 'v0.7.0', items: ['T1'], status: 'ready', go: '2026-11-22T11:00:00Z' }))
    await start($)
    await w.tick()
    w.append(ans('D1', 'Merge'))
    await w.tick(3)
    expect(w.out.prompts).toEqual(['The harness went through on a routine answer while you were idle; it rings you because v0.7.0 is releasing (the designer said go). What it did is below.\n\nThe harness, since your last turn: merged feature/t76-x (D1 Merge).'])
    expect(JSON.parse(w.files['/state/bell-digest.json']!)).toEqual([])
  })

  test('a version ready without go (its Cut waiting on the designer) stays quiet', async ($, on) => {
    const w = world(on, QUEUE, plan({ version: 'v0.7.0', items: ['T1'], status: 'ready', at: '2026-11-20T10:00:00Z' }))
    await start($)
    await w.tick()
    w.append(ans('R-quiet', 'Done'), ans('D1', 'Merge'))
    await w.tick(3)
    expect(merges(w)).toEqual(['answer R-quiet', 'merge feature/t76-x'])
    expect(w.out.prompts).toEqual([])
  })

  test('(b) an item marked wake rings: a merge decide, a look without a branch, a routine run item, all in one prompt', async ($, on) => {
    const w = world(on, QUEUE)
    await start($)
    await w.tick()
    w.append(ans('D2', 'Merge'), ans('L2', 'Good'), ans('R-login', 'Done'))
    await w.tick(3)
    expect(merges(w)).toEqual(['merge release/v0.7.0', 'answer L2', 'answer R-login'])
    expect(w.out.prompts).toEqual(['The harness went through on a routine answer while you were idle; it rings you because you marked D2, L2, R-login as ones you wait on. What it did is below.\n\nThe harness, since your last turn: merged release/v0.7.0 (D2 Merge); cleared L2 (L2 Good); cleared R-login (R-login Done).'])
  })

  test('(b) wake on a paired look rings for its decide\'s merge', async ($, on) => {
    const w = world(on, QUEUE)
    await start($)
    await w.tick()
    w.append(ans('L3', 'Good'), ans('D4', 'Merge'))
    await w.tick(3)
    expect(merges(w)).toEqual(['merge feature/t78-tray'])
    expect(w.out.prompts.length).toBe(1)
    expect(w.out.prompts[0]).toContain('it rings you because you marked L3 as one you wait on.')
  })

  test('(b) a wake act held while the PM was busy rings when it runs; one with wake that fails rings only its stop line', async ($, on) => {
    const held = [{ act: { kind: 'clear', id: 'L2', answers: [['L2', 'Good']], wake: ['L2'] }, at: '2026-11-22T11:59:00Z' }]
    const w = world(on, QUEUE, { '/state/bell-pending.json': JSON.stringify(held), '/state/bell-offset.json': JSON.stringify({ offset: 0 }) },
      () => ({ exitCode: 1, stdout: '', stderr: 'answer: L2 changed' }))
    await start($)
    await w.tick(2)
    expect(w.out.prompts.length).toBe(1)
    expect(w.out.prompts[0]).toContain('the harness ran ringmaster answer L2 and it stopped')
    expect(w.out.prompts[0]).not.toContain('rings you because')
  })
  test('(b) an act held before the review, with wake: true, rings naming every id it answered', async ($, on) => {
    const held = [{ act: { kind: 'clear', id: 'L2', answers: [['L2', 'Good']], wake: true }, at: '2026-11-22T11:59:00Z' }]
    const w = world(on, QUEUE, { '/state/bell-pending.json': JSON.stringify(held), '/state/bell-offset.json': JSON.stringify({ offset: 0 }) })
    await start($)
    await w.tick(2)
    expect(w.out.prompts.length).toBe(1)
    expect(w.out.prompts[0]).toContain('it rings you because you marked L2 as one you wait on.')
  })
})
