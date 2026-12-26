import { describe, expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'
import { noFile } from '../hooks/routine'
import { reload } from './reload'

// T85: the routine answers are acted on by the doorbell (ringmaster merge or answer, through the current harness's bin,
// under timeout, with --expect) while the PM is idle, without waking it; it hears in one digest line on its next turn. A
// command that stops rings with its reason; anything with judgement rings as before. The check-in timer rings only when
// `checkin --ring` prints.
const PROJECT = '/p/proj'
const DATA = PROJECT + '/.ringmaster/'
const BELL = DATA + 'bell.jsonl'
const BIN = '/home/x/.local/share/ringmaster/current/bin/ringmaster'
const TIMEOUT = '/home/x/.local/share/ringmaster/current/core/timeout.mjs'
const PENDING = '/state/bell-pending.json'
const at = Date.parse('2026-11-22T12:00:30Z')
const enc = new TextEncoder(), dec = new TextDecoder()
type Run = { argv: string[]; cwd?: string }
type Result = { exitCode: number; stdout: string; stderr: string }

function world(on: On, queue: object, results: (argv: string[]) => Result = () => ({ exitCode: 0, stdout: '', stderr: '' }), files0: Record<string, string> = {}) {
  const files: Record<string, string> = {
    [PROJECT + '/.ringmaster/config.json']: JSON.stringify({ name: 'proj' }),
    [DATA + 'decisions.json']: JSON.stringify(queue),
    [BELL]: '',
    ...files0,
  }
  const out = { prompts: [] as string[], contexts: [] as (readonly string[] | undefined)[], runs: [] as Run[], fail: false }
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
  on('process.run', (async (_$: unknown, e: { argv: string[]; init?: { cwd?: string } }) => {
    out.runs.push({ argv: [...e.argv], cwd: e.init?.cwd })
    return { value: { ...results([...e.argv]), isStdoutTruncated: false, isStderrTruncated: false } }
  }) as never)
  on('session.cwd', async () => ({ value: PROJECT }) as never)
  on('session.start', (async (_$: unknown, e: unknown) => e) as never)
  on('turn.start', async (_$, e) => ({ turnId: e.turnId }))
  on('turn.complete', async (_$, e) => ({ text: e.answer }))
  on('prompt.submit', (async (_$: unknown, e: { text: string; context?: readonly string[] }) => {
    out.prompts.push(e.text); out.contexts.push(e.context)
    if (out.fail) throw new Error('no')
    return { text: e.text }
  }) as never)
  mock.env(on, { RINGMASTER_PM: '1', RINGMASTER_PROJECT: PROJECT, RINGMASTER_STATE: '/state', HOME: '/home/x' })
  const clock = mock.clock(on, { now: at })
  mock.store(on)
  const append = (...lines: object[]) => { files[BELL] = files[BELL] + lines.map(l => JSON.stringify(l) + '\n').join('') }
  const tick = async (n = 1) => { for (let i = 0; i < n; i++) { await clock.advance(1000); await clock.settle() } }
  return { files, out, clock, append, tick }
}
const start = async ($: any) => { await $.session.start({ source: 'startup', sessionId: 's1', cwd: PROJECT } as never) }
const begin = async ($: any, w: { clock: { settle: () => Promise<void> } }) => { await $.turn.start({ text: 'x', turnId: 't1' }); await w.clock.settle() }
const end = async ($: any, w: { clock: { settle: () => Promise<void> } }) => { await $.turn.complete({ answer: 'ok', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' }); await w.clock.settle() }
/** A prompt the person typed. */
const typed = (text: string) => ({ text, wait: false, origin: { kind: 'user' } }) as never
const ans = (id: string, text: string) => ({ at: 't', kind: 'answer', id, text })
/** What a run asked of bin/ringmaster ("merge feature/x D1 --expect Merge"), after `node <timeout.mjs> -k 10 <secs>`. */
const cmd = (r: Run) => (r.argv[5] === BIN && r.argv[0] === 'node' && r.argv[1] === TIMEOUT ? r.argv.slice(6).join(' ') : 'not via timeout.mjs and the current bin: ' + r.argv.join(' '))
const merged = (branch: string) => ({ exitCode: 0, stdout: `guard: ok\nmerge: ${branch} merged into main at abc\nrebase: no other member's branch conflicts with main\nclose: eng1 closed`, stderr: '' })

const QUEUE = {
  decide: [
    { id: 'D1', title: 'Merge T76', q: 'Merge?', rec: 'Merge', branch: 'feature/t76-x', head: 'abc1234567' },
    { id: 'D2', title: 'Merge T77', q: 'Merge?', rec: 'Merge' },
    { id: 'D3', title: 'Which colour?', q: '?', options: ['Blue', 'Red'] },
    { id: 'D4', title: 'The tray (T78)', q: 'Merge?', options: ['Merge', 'Not yet'] },
  ],
  look: [
    { id: 'L1', what: 'the fold row', branch: 'feature/t79-fold', verifiedAt: 'def1234567' },
    { id: 'L2', what: 'a study' },
    { id: 'L3', what: 'the tray', branch: 'feature/t78-tray', verifiedAt: '1231231231', for: 'D4' },
  ],
  run: [
    { id: 'R-login', title: 'Log in', what: 'gh auth login', commands: ['gh auth login'], routine: true },
    { id: 'R-token', title: 'A token', what: 'make one', commands: ['x'] },
    { id: 'R-cut-v0.4.0', title: 'Cut v0.4.0', what: 'tag it', commands: ['git tag'], routine: true },
  ],
}

describe("the designer's signature (T803)", () => {
  const KEYS = { '/etc/ringmaster/press-keys.json': '{}' }
  /** press-check's reply, every other command as a merge. */
  const says = (reply: Result) => (argv: string[]) => (argv.includes('press-check') ? reply : merged(argv[7]!))
  const ok = (why: string[]) => ({ exitCode: 0, stdout: JSON.stringify(why), stderr: '' })

  test('an unsigned Merge is not run: it rings as one not to act on', async ($, on) => {
    const w = world(on, QUEUE, says(ok(["it isn't signed", ''])), KEYS)
    await start($)
    await w.tick()
    w.append(ans('D1', 'Merge'), ans('L1', 'Good'))
    await w.tick(3)
    expect(w.out.runs.map(cmd).filter(c => !c.startsWith('press-check'))).toEqual(['merge feature/t79-fold L1 --expect Good'])
    expect(w.out.prompts.length).toBe(1)
    expect(w.out.prompts[0]).toContain("An answer to D1 came without the designer's signature")
    expect(w.out.prompts[0]).toContain("Don't act on it")
  })

  test('when the check cannot run no approval is routine', async ($, on) => {
    const w = world(on, QUEUE, says({ exitCode: 1, stdout: '', stderr: 'no' }), KEYS)
    await start($)
    await w.tick()
    w.append(ans('D1', 'Merge'))
    await w.tick(3)
    expect(w.out.runs.map(cmd).filter(c => !c.startsWith('press-check'))).toEqual([])
    expect(w.out.prompts[0]).toContain("the check of the designer's signature didn't run")
  })

  test('only a key file that is not there means no check: any other failure to look at it is asked about', () => {
    expect(noFile(Object.assign(new Error('ENOENT: no such file or directory, stat'), { code: 'ENOENT' }))).toBe(true)
    expect(noFile(new Error('ENOENT /etc/ringmaster/press-keys.json'))).toBe(true)
    for (const e of [Object.assign(new Error('permission denied'), { code: 'EACCES' }), new Error('EMFILE: too many open files'), new Error('aborted'), undefined]) expect(noFile(e)).toBe(false)
  })

  test('a confirm with no touch behind it says so, with no key file too', async ($, on) => {
    const w = world(on, QUEUE, says(ok(['no keys are registered'])))
    await start($)
    await w.tick()
    w.append({ kind: 'confirm', text: 'D1', press: 'x' })
    await w.tick(3)
    expect(w.out.prompts[0]).toContain('no touch of theirs is behind it (no keys are registered)')
  })

  test('with no key file nothing is asked', async ($, on) => {
    const w = world(on, QUEUE, says(ok(["it isn't signed"])))
    await start($)
    await w.tick()
    w.append(ans('D1', 'Merge'))
    await w.tick(3)
    expect(w.out.runs.map(cmd)).toEqual(['merge feature/t76-x D1 --expect Merge'])
  })
})

describe('routine answers', () => {
  test('only the ordinary branchless look clears quietly alongside a study Good', async ($, on) => {
    const w = world(on, { look: [...QUEUE.look, { id: 'L5', study: true, title: 'Compact tray', link: 'https://preview/tray/' }] })
    await start($)
    await w.tick()
    w.append(ans('L2', 'Good'), ans('L5', 'Good'))
    await w.tick(3)
    expect(w.out.runs.map(cmd)).toEqual(['answer L2 --expect Good'])
    expect(w.out.prompts.length).toBe(1)
    expect(w.out.prompts[0]).toContain('L5 ("Compact tray")')
    expect(w.out.prompts[0]).toContain('https://preview/tray/')
    expect(w.out.prompts[0]).toContain('make a task, save an idea or leave it there')
  })

  test('Merge on a merge decide and Good on a look with a branch run ringmaster merge --expect; no ring, one digest line on the next turn', async ($, on) => {
    const w = world(on, QUEUE, argv => merged(argv[7]!))
    await start($)
    await w.tick()
    w.append(ans('D1', 'Merge'), ans('L1', 'Good'))
    await w.tick(3)
    expect(w.out.runs.map(cmd)).toEqual(['merge feature/t76-x D1 --expect Merge', 'merge feature/t79-fold L1 --expect Good'])
    expect(w.out.runs.every(r => r.cwd === PROJECT && r.argv.slice(0, 5).join(' ') === `node ${TIMEOUT} -k 10 280`)).toBe(true)
    expect(w.out.prompts).toEqual([])
    expect(JSON.parse(w.files['/state/bell-rung.json']!)).toEqual({ D1: 'Merge', L1: 'Good' })
    expect(JSON.parse(w.files[PENDING]!)).toEqual([])
    // the next prompt from elsewhere (typed, a member's message) carries the digest once, as context
    await $.prompt.submit(typed('hello'))
    await $.prompt.submit(typed('again'))
    expect(w.out.contexts[0]).toEqual(['The harness, since your last turn: merged feature/t76-x (D1 Merge); merged feature/t79-fold (L1 Good).'])
    expect(w.out.contexts[1]).toBeUndefined()
  })

  test('while the PM is in a turn the act waits in bell-pending.json, unrung; it runs on the first idle poll after', async ($, on) => {
    const w = world(on, QUEUE, argv => merged(argv[7]!))
    await start($)
    await w.tick()
    await begin($, w)
    w.append(ans('D1', 'Merge'))
    await w.tick(3)
    expect(w.out.runs).toEqual([])
    expect(JSON.parse(w.files[PENDING]!)).toMatchObject([{ act: { kind: 'merge', branch: 'feature/t76-x', id: 'D1' } }])
    expect(w.files['/state/bell-rung.json']).toBeUndefined()
    // the same line again (a repeat) is already held: not held twice
    w.append(ans('D1', 'Merge'))
    await w.tick(2)
    expect(JSON.parse(w.files[PENDING]!).length).toBe(1)
    await end($, w)
    await w.tick(2)
    expect(w.out.runs.map(cmd)).toEqual(['merge feature/t76-x D1 --expect Merge'])
    expect(JSON.parse(w.files['/state/bell-rung.json']!)).toEqual({ D1: 'Merge' })
    expect(w.out.prompts).toEqual([])
  })

  test('an act left pending by a restart runs at the next start', async ($, on) => {
    const held = [{ act: { kind: 'clear', id: 'L2', answers: [['L2', 'Good']] }, at: '2026-11-22T11:59:00Z' }]
    const w = world(on, QUEUE, undefined, { [PENDING]: JSON.stringify(held), '/state/bell-offset.json': JSON.stringify({ offset: 0 }) })
    await start($)
    await w.tick(2)
    expect(w.out.runs.map(cmd)).toEqual(['answer L2 --expect Good'])
    expect(JSON.parse(w.files[PENDING]!)).toEqual([])
  })

  test('a look paired with a merge decide: Good and Merge in one batch merge once, on the decide, both expected', async ($, on) => {
    const w = world(on, QUEUE, argv => merged(argv[7]!))
    await start($)
    await w.tick()
    w.append(ans('L3', 'Good'), ans('D4', 'Merge'))
    await w.tick(3)
    expect(w.out.runs.map(cmd)).toEqual(['merge feature/t78-tray D4 --expect Merge --look-expect Good'])
    expect(w.out.prompts).toEqual([])
  })

  test('T485: an own-words Merge on a review send-back (sendBack) with a branch-carrying look merges nothing and rings; a merge decide still merges', async ($, on) => {
    const q = {
      ...QUEUE,
      decide: [...QUEUE.decide, { id: 'D-T1sb1', sendBack: true, title: 'T1: send back?', q: '?', options: ['Send it back: x', 'Merge as is, gaps listed', 'Stop'] }],
      look: [...QUEUE.look, { id: 'L-T1sb1', for: 'D-T1sb1', sendBack: true, what: 'the bell', branch: 'feature/t1-x', verifiedAt: 'aaa1234567' }],
    }
    const w = world(on, q, argv => merged(argv[7]!))
    await start($)
    await w.tick()
    w.append(ans('L-T1sb1', 'Good'), ans('D-T1sb1', 'Merge'), ans('D4', 'Merge'), ans('L3', 'Good'))
    await w.tick(3)
    expect(w.out.runs.map(cmd)).toEqual(['merge feature/t78-tray D4 --expect Merge --look-expect Good'])
    expect(w.out.prompts.join('\n')).toContain('D-T1sb1')
  })

  test('a paired look answered without its decide rings, and so does Good with Not yet', async ($, on) => {
    const w = world(on, QUEUE)
    await start($)
    await w.tick()
    w.append(ans('L3', 'Good'))
    await w.tick(3)
    w.append(ans('L3', 'Good, on second look'), ans('D4', 'Not yet'))
    await w.tick(3)
    expect(w.out.runs).toEqual([])
    expect(w.out.prompts.length).toBe(2)
    expect(w.out.prompts[0]).toContain('ringmaster answer L3.')
    expect(w.out.prompts[1]).toContain('ringmaster answer D4.')
  })

  test('Good on a look without a branch and Done on a run marked routine are cleared with ringmaster answer --expect', async ($, on) => {
    const w = world(on, QUEUE)
    await start($)
    await w.tick()
    w.append(ans('L2', 'Good'), ans('R-login', 'Done'))
    await w.tick(3)
    expect(w.out.runs.map(cmd)).toEqual(['answer L2 --expect Good', 'answer R-login --expect Done'])
    expect(w.out.runs.every(r => r.argv[4] === '60')).toBe(true)
    expect(w.out.prompts).toEqual([])
    // the doorbell's own next prompt carries the digest after its line, and empties it once the submit went through
    w.append(ans('D3', 'Blue'))
    await w.tick(3)
    expect(w.out.prompts).toEqual(['The designer answered D3 ("Which colour?") on the board: "Blue". Act on it, then clear it with ringmaster answer D3.\n\nThe harness, since your last turn: cleared L2 (L2 Good); cleared R-login (R-login Done).'])
    expect(JSON.parse(w.files['/state/bell-digest.json']!)).toEqual([])
  })

  test('a digest whose prompt fails to go in stays for the next one', async ($, on) => {
    const w = world(on, QUEUE)
    await start($)
    await w.tick()
    w.append(ans('L2', 'Good'))
    await w.tick(3)
    w.out.fail = true
    await $.prompt.submit(typed('one')).catch(() => undefined)
    w.out.fail = false
    await $.prompt.submit(typed('two'))
    expect(w.out.contexts).toEqual([['The harness, since your last turn: cleared L2 (L2 Good).'], ['The harness, since your last turn: cleared L2 (L2 Good).']])
    expect(JSON.parse(w.files['/state/bell-digest.json']!)).toEqual([])
  })

  test('a merge that stops before merging rings with its stop line and last step, and says merge again', async ($, on) => {
    const w = world(on, QUEUE, () => ({ exitCode: 1, stdout: 'guard: x\n', stderr: 'ringmaster merge stopped at merge: git merge failed, conflicts in app.txt (aborted; main is as it was)\n' }))
    await start($)
    await w.tick()
    w.append(ans('D1', 'Merge'))
    await w.tick(3)
    expect(w.out.prompts).toEqual(['The designer answered D1 Merge; the harness ran ringmaster merge feature/t76-x D1 and it stopped: ringmaster merge stopped at merge: git merge failed, conflicts in app.txt (aborted; main is as it was) (last step: guard: x). Nothing was merged: act on it, then merge again (ringmaster merge feature/t76-x D1) or clear D1 with ringmaster answer.'])
    expect(w.files['/state/bell-digest.json']).toBeUndefined()
    expect(JSON.parse(w.files['/state/bell-rung.json']!)).toEqual({ D1: 'Merge' })
  })

  test('a merge that stops after merging says the merge stands; a timeout says so', async ($, on) => {
    let n = 0
    const w = world(on, QUEUE, () => (++n === 1
      ? { exitCode: 1, stdout: 'guard: ok\nmerge: feature/t76-x merged into main at abc\nanswer: D1 recorded and cleared\n', stderr: 'ringmaster merge stopped at release: ringmaster release plan failed: x (the merge, answer and done line stand)\n' }
      : { exitCode: 124, stdout: 'guard: ok\n', stderr: '' }))
    await start($)
    await w.tick()
    w.append(ans('D1', 'Merge'))
    await w.tick(3)
    expect(w.out.prompts[0]).toBe('The designer answered D1 Merge; the harness ran ringmaster merge feature/t76-x D1 and it stopped: ringmaster merge stopped at release: ringmaster release plan failed: x (the merge, answer and done line stand) (last step: answer: D1 recorded and cleared). The merge stands on main: finish the rest by hand (what merge didn\'t get to after "answer: D1 recorded and cleared").')
    w.append(ans('L1', 'Good'))
    await w.tick(3)
    expect(w.out.prompts[1]).toBe('The designer answered L1 Good; the harness ran ringmaster merge feature/t79-fold L1 and it timed out after 280 s (killed) (last step: guard: ok). Nothing was merged: act on it, then merge again (ringmaster merge feature/t79-fold L1) or clear L1 with ringmaster answer.')
  })

  test('notes, Needs work, another option, own words, no branch, a Cut, a run not marked routine: each rings as before, nothing run', async ($, on) => {
    const w = world(on, QUEUE)
    await start($)
    await w.tick()
    w.append(ans('D1', 'Merge: after the switcher'), ans('L1', 'Needs work'), ans('L2', 'Good: tighter'), ans('D3', 'Red'),
      ans('D2', 'Merge'), ans('R-cut-v0.4.0', 'Done'), ans('R-token', 'Done'), ans('R-login', 'done, and a second one'), ans('D9', 'Merge'))
    await w.tick(3)
    expect(w.out.runs).toEqual([])
    expect(w.out.prompts.length).toBe(1)
    for (const id of ['D1', 'L1', 'L2', 'D3', 'D2', 'R-cut-v0.4.0', 'R-token', 'R-login', 'D9']) expect(w.out.prompts[0]).toContain(`ringmaster answer ${id}.`)
  })

  test('a bare Merge, Good or Done that carries images (T396) is not routine: it rings, with them, and nothing runs; a pair whose look has them rings too', async ($, on) => {
    const w = world(on, QUEUE, argv => merged(argv[7]!))
    await start($)
    await w.tick()
    const pic = ['/p/proj/.ringmaster/attachments/a-1.png']
    w.append({ ...ans('L1', 'Good'), images: pic }, { ...ans('D1', 'Merge'), images: pic }, { ...ans('L2', 'Good'), images: pic },
      { ...ans('R-login', 'Done'), images: pic }, { ...ans('L3', 'Good'), images: pic }, ans('D4', 'Merge'))
    await w.tick(3)
    expect(w.out.runs).toEqual([])
    expect(JSON.parse(w.files[PENDING] ?? '[]')).toEqual([])
    expect(w.out.prompts.length).toBe(1)
    for (const id of ['L1', 'D1', 'L2', 'R-login', 'L3', 'D4']) expect(w.out.prompts[0]).toContain(`ringmaster answer ${id}.`)
    expect(w.out.prompts[0]).toContain(`Images: ${pic[0]}`)
  })

  test('a study sent back (T406, the study bell) is never routine: it rings with its images, nothing runs, nothing waits pending', async ($, on) => {
    const w = world(on, QUEUE, argv => merged(argv[7]!))
    await start($)
    await w.tick()
    const pic = ['/p/proj/.ringmaster/attachments/a-1.png']
    w.append({ at: 't', kind: 'study', name: 'rim', title: 'Rim', text: 'Good', url: '/preview/rim/', round: 2, card: 'L1', images: pic })
    await w.tick(3)
    expect(w.out.runs).toEqual([])
    expect(JSON.parse(w.files[PENDING] ?? '[]')).toEqual([])
    expect(w.out.prompts).toHaveLength(1)
    expect(w.out.prompts[0]).toContain('The designer sent the study "Rim" (L1, /preview/rim/) back for round 2 on the board: "Good".')
    expect(w.out.prompts[0]).toContain(`Images: ${pic[0]}`)
  })

  test('a go the merge put in the landing queue goes in the digest, unrung (T517)', async ($, on) => {
    const w = world(on, QUEUE, () => ({ exitCode: 0, stdout: 'guard: feature/t76-x is at its recorded head abc1234567; D1 answered "Merge"\nqueue: T76 merge; feature/t76-x joins the landing queue (1 waiting): it lands on main with the cards beside it once the whole suite passes on them together. Nothing was merged now\n', stderr: '' }))
    await start($)
    await w.tick()
    w.append(ans('D1', 'Merge'))
    await w.tick(3)
    expect(w.out.prompts).toEqual([])
    await $.prompt.submit(typed('hi'))
    expect(w.out.contexts[0]![0]).toBe('The harness, since your last turn: queued feature/t76-x to land (D1 Merge): it lands on main by itself once the whole suite passes; a failure rings for a send-back.')
  })

  test('an idle member told to rebase by the merge is named in the digest, for the PM to SendMessage', async ($, on) => {
    const w = world(on, QUEUE, () => ({ exitCode: 0, stdout: 'merge: ok\nrebase: eng2 (feature/b) conflicts in a.txt: told in its inbox; it\'s idle, so SendMessage proj-eng2: "main moved"\nclose: x', stderr: '' }))
    await start($)
    await w.tick()
    w.append(ans('D1', 'Merge'))
    await w.tick(3)
    await $.prompt.submit(typed('hi'))
    expect(w.out.contexts[0]![0]).toBe('The harness, since your last turn: merged feature/t76-x (D1 Merge); eng2 (feature/b) conflicts in a.txt: told in its inbox; it\'s idle, so SendMessage proj-eng2: "main moved".')
  })
})

describe('the check-in timer', () => {
  test('runs checkin --ring at 4, 14, 24… past the hour; rings only when it prints; a failure rings once', { timeoutMs: 30_000 }, async ($, on) => {
    let said = '', code = 0
    const w = world(on, QUEUE, argv => ({ exitCode: code, stdout: argv.includes('--ring') ? said : '', stderr: code ? 'boom' : '' }))
    await start($)
    await w.tick()
    await w.tick(60 * 4) // 12:04:31: the first check-in, quiet
    expect(w.out.runs.map(r => r.argv.join(' '))).toEqual([`node ${TIMEOUT} -k 5 50 ${BIN} checkin --ring`])
    expect(w.out.prompts).toEqual([])
    said = 'eng2 done: T80 the thing\neng1: 2 new commits: a | b'
    await w.tick(60 * 9) // 12:13:31: not yet
    expect(w.out.runs.length).toBe(1)
    await w.tick(60)
    expect(w.out.runs.length).toBe(2)
    expect(w.out.prompts).toEqual(['Check-in (what changed since the last one that woke you):\n- eng2 done: T80 the thing\n- eng1: 2 new commits: a | b'])
    // checkin.mjs's first line (T362) heads the prompt
    said = 'new: eng3 done T354\neng3 done: T354 landed\neng1: 1 new commit: c'
    await w.tick(60 * 10)
    expect(w.out.prompts[1]).toBe('Check-in, new: eng3 done T354 (what changed since the last one that woke you):\n- eng3 done: T354 landed\n- eng1: 1 new commit: c')
    code = 1
    await w.tick(60 * 20)
    expect(w.out.runs.length).toBe(5)
    expect(w.out.prompts.length).toBe(3)
    expect(w.out.prompts[2]).toContain("The harness's check-in (ringmaster checkin --ring, every 10 minutes) failed: boom.")
  })

  test("a check-in asked for now (a PR's checks ended: checkin-kick.json) runs on the next idle poll, the slots as they were", { timeoutMs: 30_000 }, async ($, on) => {
    const KICK = '/state/checkin-kick.json', RUN = `node ${TIMEOUT} -k 5 50 ${BIN} checkin --ring`
    const line = "pr feature/t9-x: PR #7's checks passed (u): it merges on the designer's answer"
    // a kick from before the session started is old news
    const w = world(on, QUEUE, argv => ({ exitCode: 0, stdout: argv.includes('--ring') ? `new: ${line}\n${line}` : '', stderr: '' }), { [KICK]: JSON.stringify({ at: 'old' }) })
    await start($)
    await w.tick(30) // 12:01: no slot yet
    expect(w.out.runs).toEqual([])
    w.files[KICK] = JSON.stringify({ at: 'a' })
    await w.tick()
    expect(w.out.runs.map(r => r.argv.join(' '))).toEqual([RUN])
    expect(w.out.prompts).toEqual([`Check-in, new: ${line} (what changed since the last one that woke you):\n- ${line}`])
    // once per kick
    await w.tick(30)
    expect(w.out.runs.length).toBe(1)
    // mid-turn it waits for the turn's end
    await begin($, w)
    w.files[KICK] = JSON.stringify({ at: 'b' })
    await w.tick(5)
    expect(w.out.runs.length).toBe(1)
    await end($, w)
    await w.tick()
    expect(w.out.runs.length).toBe(2)
    // the 12:04 slot still runs
    await w.tick(60 * 4)
    expect(w.out.runs.length).toBe(3)
  })

  test('a check-in due while the PM is in a turn waits for its end, then runs on the first idle poll (T362)', { timeoutMs: 30_000 }, async ($, on) => {
    const w = world(on, QUEUE, argv => ({ exitCode: 0, stdout: argv.includes('--ring') ? 'new: eng3 done T354\neng3 done: T354 landed' : '', stderr: '' }))
    await start($)
    await w.tick()
    await begin($, w)
    await w.tick(60 * 5) // 12:05:31: past :04, the PM busy
    expect(w.out.runs).toEqual([])
    expect(w.out.prompts).toEqual([])
    await end($, w)
    await w.tick()
    expect(w.out.runs.map(r => r.argv.join(' '))).toEqual([`node ${TIMEOUT} -k 5 50 ${BIN} checkin --ring`])
    expect(w.out.prompts).toEqual(['Check-in, new: eng3 done T354 (what changed since the last one that woke you):\n- eng3 done: T354 landed'])
  })

  test('a hot reload (T146) keeps a failing check-in rung once: it rings again only after one has worked', { timeoutMs: 30_000 }, async ($, on) => {
    let code = 1
    const w = world(on, QUEUE, () => ({ exitCode: code, stdout: '', stderr: code ? 'boom' : '' }))
    await start($)
    await w.tick()
    await w.tick(60 * 4) // 12:04:31: fails, rings
    expect(w.out.prompts.length).toBe(1)
    await reload($)
    await w.tick()
    await w.tick(60 * 10) // 12:14:31: still failing, quiet
    expect(w.out.runs.length).toBe(2)
    expect(w.out.prompts.length).toBe(1)
    code = 0
    await w.tick(60 * 10) // works
    code = 1
    await w.tick(60 * 10) // fails again: rings
    expect(w.out.runs.length).toBe(4)
    expect(w.out.prompts.length).toBe(2)
  })
})
