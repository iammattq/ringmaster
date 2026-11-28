import { describe, expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

import { reload } from './reload'

// A question asked on the board (T49): its bell line rings as an /ask turn (the frame, the guard), and the turn's final
// reply is saved as its answer in question-answers.json; a turn that doesn't answer leaves it waiting and rings once more.
const PROJECT = '/p/proj'
const DATA = PROJECT + '/.ringmaster/'
const BELL = DATA + 'bell.jsonl'
const ANSWERS = DATA + 'question-answers.json'
const at = Date.parse('2026-11-23T12:00:00Z')
const enc = new TextEncoder(), dec = new TextDecoder()

function world(on: On, o: { session?: string } = { session: 's1' }) {
  const files: Record<string, string> = {
    [PROJECT + '/.ringmaster/config.json']: JSON.stringify({ name: 'proj' }),
    [BELL]: '',
    '/state/bell-offset.json': JSON.stringify({ offset: 0 }),
  }
  const out = { prompts: [] as string[] }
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
  on('session.cwd', async () => ({ value: PROJECT }) as never)
  // the answering session's id (T281), or none to be had
  on('session.id', (async () => { if (!o.session) throw new Error('no id'); return { value: o.session } }) as never)
  on('session.start', (async (_$: unknown, e: unknown) => e) as never)
  on('command.register', (async (_$: unknown, e: { name: string }) => ({ value: { command: e.name } })) as never)
  on('prompt.submit', (async (_$: unknown, e: { text: string }) => { out.prompts.push(e.text); return { text: e.text } }) as never)
  on('tool.call', (async () => ({ result: {} })) as never)
  on('turn.start', async (_$, e) => ({ turnId: e.turnId }))
  on('turn.complete', async (_$, e) => ({ text: e.answer }))
  on('session.receive', async (_$, e) => ({ text: e.text }))
  on('session.end', async (_$, e) => ({ sessionId: e.sessionId }))
  // the compaction's look at the session after an answered turn: nothing to compact
  on('session.usage', async () => ({ value: { startedAt: at, context: { tokens: 1000, window: 1_000_000, percent: 0 } } }) as never)
  mock.env(on, { RINGMASTER_PM: '1', RINGMASTER_PROJECT: PROJECT, RINGMASTER_STATE: '/state', HOME: '/home/x' })
  const clock = mock.clock(on, { now: at })
  mock.store(on)
  const append = (...lines: object[]) => { files[BELL] += lines.map(l => JSON.stringify(l) + '\n').join('') }
  const tick = async (n = 1) => { for (let i = 0; i < n; i++) { await clock.advance(1000); await clock.settle() } }
  return { files, out, clock, append, tick }
}
type W = ReturnType<typeof world>
const start = async ($: any, w: W) => { await $.session.start({ source: 'startup', sessionId: 's1', cwd: PROJECT } as never); await w.clock.settle() }
const begin = async ($: any, w: W, text: string, id = 't1') => { await $.turn.start({ text, turnId: id }); await w.clock.settle() }
const end = async ($: any, w: W, reason: string, answer: string, id = 't1') => { await $.turn.complete({ answer, durationMs: 1, isAborted: reason === 'aborted', turnId: id, reason }); await w.clock.settle() }
const call = async ($: any, input: object) => $.tool.call(input as never) as Promise<{ deny?: string }>
const question = (id: string, text: string) => ({ v: 1, at: '2026-11-23T12:00:01Z', kind: 'question', id, text })
const EDIT = { tool: 'Edit', file_path: '/a', old_string: 'a', new_string: 'b' }

describe('a question from the board', () => {
  test('rings alone as an /ask turn: the frame, then the question', async ($, on) => {
    const w = world(on)
    await start($, w)
    w.append({ v: 1, at: 'x', kind: 'next', text: 'tidy the tray' }, question('Q3', 'why is eng3 idle?'))
    await w.tick(3)
    expect(w.out.prompts).toEqual(['Queued by the designer: tidy the tray', "Question from the designer. Answer it; don't act. If an action would follow, end with a one-line offer. If you offer the designer a choice, end instead with a line `Options:` and under it up to four lines `a. <option>`, `b. <option>`: the board shows them as lettered options the designer picks from. Keep other markup light.\n\nwhy is eng3 idle?"])
  })

  test('a question with images names their absolute paths after it (T80), guarded and saved as any; a re-ring keeps them', async ($, on) => {
    const w = world(on)
    await start($, w)
    const images = [DATA + 'attachments/a.png', DATA + 'attachments/b.jpg']
    w.append({ ...question('Q3', 'what is this?'), images })
    await w.tick(2)
    expect(w.out.prompts).toEqual([`Question from the designer. Answer it; don't act. If an action would follow, end with a one-line offer. If you offer the designer a choice, end instead with a line \`Options:\` and under it up to four lines \`a. <option>\`, \`b. <option>\`: the board shows them as lettered options the designer picks from. Keep other markup light.\n\nwhat is this?\n\nImages: ${images.join(', ')}`])
    await begin($, w, w.out.prompts[0]!)
    expect((await call($, EDIT)).deny).toContain('/ask turn')
    await end($, w, 'aborted', '')
    await w.tick(62)
    expect(w.out.prompts[1]).toBe(w.out.prompts[0])
    await begin($, w, w.out.prompts[1]!, 't2')
    await end($, w, 'answer', 'A screenshot of the rim.', 't2')
    expect(JSON.parse(w.files[ANSWERS]!).Q3.text).toBe('A screenshot of the rim.')
  })

  test('the guard is on for its turn, and only that turn', async ($, on) => {
    const w = world(on)
    await start($, w)
    w.append(question('Q3', 'why is eng3 idle?'))
    await w.tick(2)
    // a turn the designer typed in the terminal before the question's started is not guarded
    await begin($, w, 'merge eng2', 't0')
    expect((await call($, EDIT)).deny).toBeUndefined()
    await end($, w, 'answer', 'merged', 't0')
    await begin($, w, w.out.prompts[0]!)
    expect((await call($, EDIT)).deny).toContain('/ask turn')
    expect((await call($, { tool: 'Bash', command: 'git commit -m x' })).deny).toContain('/ask turn')
    expect((await call($, { tool: 'Read', file_path: '/a' })).deny).toBeUndefined()
    await end($, w, 'answer', 'Because it is.')
    await begin($, w, 'next thing', 't2')
    expect((await call($, EDIT)).deny).toBeUndefined()
  })

  test('a hot reload during its turn (T146) keeps the guard on and still saves the answer', async ($, on) => {
    const w = world(on)
    await start($, w)
    w.append(question('Q3', 'why is eng3 idle?'))
    await w.tick(2)
    await begin($, w, w.out.prompts[0]!)
    await reload($)
    expect((await call($, EDIT)).deny).toContain('/ask turn')
    await end($, w, 'answer', 'Because it is.')
    expect(JSON.parse(w.files[ANSWERS]!).Q3.text).toBe('Because it is.')
    await begin($, w, 'next thing', 't2')
    expect((await call($, EDIT)).deny).toBeUndefined()
  })

  test("the turn's final reply is saved as the answer", async ($, on) => {
    const w = world(on)
    await start($, w)
    w.files[ANSWERS] = JSON.stringify({ Q1: { at: 'x', text: 'old' } })
    w.append(question('Q3', 'why is eng3 idle?'))
    await w.tick(2)
    await begin($, w, w.out.prompts[0]!)
    await end($, w, 'answer', '  eng3 is **waiting** on D12.\n\nAnswer it and they go on.  ')
    expect(JSON.parse(w.files[ANSWERS]!)).toEqual({
      Q1: { at: 'x', text: 'old' },
      Q3: { at: '2026-11-23T12:00:02.000Z', text: 'eng3 is **waiting** on D12.\n\nAnswer it and they go on.', session: 's1' },
    })
  })

  test("an answer saved when the session's id can't be had has none (T281: Respond then sends the whole thread)", async ($, on) => {
    const w = world(on, {})
    await start($, w)
    w.append(question('Q3', 'why is eng3 idle?'))
    await w.tick(2)
    await begin($, w, w.out.prompts[0]!)
    await end($, w, 'answer', 'Because it is.')
    expect(JSON.parse(w.files[ANSWERS]!)).toEqual({ Q3: { at: '2026-11-23T12:00:02.000Z', text: 'Because it is.' } })
  })

  // T202: Q234's answer was lost. The PM guard sent the turn back (a stale board), and the reply to that ("I've left
  // the board as it is") was saved in its place. The first stop's reply is the answer; only the guard's topic send-back
  // (T198) asks for it again.
  test("a Stop hook's send-back doesn't replace the answer; the reply to a topic send-back does", async ($, on) => {
    const w = world(on)
    let block: string | undefined
    on('classic.Stop', (async () => (block ? { block } : {})) as never)
    const stop = async (active: boolean, said: string) => { await $.classic.Stop({ hook_event_name: 'Stop', stop_hook_active: active, last_assistant_message: said } as never); await w.clock.settle() }
    await start($, w)
    w.append(question('Q3', 'why is the bar negative?'))
    await w.tick(2)
    await begin($, w, w.out.prompts[0]!)
    block = 'PM guard: The board (private/team-status.json) was last updated 26 min ago: …'
    await stop(false, 'It shows light made minus light wanted.')
    block = undefined
    await stop(true, "I've left the board as it is.")
    await end($, w, 'answer', "I've left the board as it is.")
    expect(JSON.parse(w.files[ANSWERS]!).Q3.text).toBe('It shows light made minus light wanted.')
    w.append(question('Q4', 'was the benchmark done?'))
    await w.tick(2)
    await begin($, w, w.out.prompts[1]!, 't2')
    block = 'PM guard: Your answer brings in "Separately", which the question didn\'t ask about. …'
    await stop(false, 'Yes, it ran. Separately, T90 merged.')
    block = undefined
    await stop(true, 'Yes, it ran.')
    await end($, w, 'answer', 'Yes, it ran.', 't2')
    expect(JSON.parse(w.files[ANSWERS]!).Q4.text).toBe('Yes, it ran.')
  })

  test('an interrupted turn leaves it waiting and rings it once more, a minute on; a second interrupt rings no more', async ($, on) => {
    const w = world(on)
    await start($, w)
    w.append(question('Q3', 'why is eng3 idle?'))
    await w.tick(2)
    expect(w.out.prompts).toHaveLength(1)
    await begin($, w, w.out.prompts[0]!)
    await end($, w, 'aborted', 'eng3 is')
    expect(w.files[ANSWERS]).toBeUndefined()
    // the guard lifted with the turn
    expect((await call($, EDIT)).deny).toBeUndefined()
    await w.tick(30)
    expect(w.out.prompts).toHaveLength(1)
    await w.tick(32)
    expect(w.out.prompts).toHaveLength(2)
    expect(w.out.prompts[1]).toBe(w.out.prompts[0])
    await begin($, w, w.out.prompts[1]!, 't2')
    expect((await call($, EDIT)).deny).toContain('/ask turn')
    await end($, w, 'error', '', 't2')
    await w.tick(120)
    expect(w.out.prompts).toHaveLength(2)
    expect(w.files[ANSWERS]).toBeUndefined()
  })

  test('a hot reload (T146) keeps the questions waiting and a re-ring\'s minute', async ($, on) => {
    const w = world(on)
    await start($, w)
    w.append(question('Q3', 'first?'), question('Q4', 'second?'))
    await w.tick(1)
    expect(w.out.prompts).toHaveLength(1)
    await begin($, w, w.out.prompts[0]!)
    await end($, w, 'aborted', '')
    // Q4 waits behind the ringing one, Q3 waits its minute to ring again: a sync reloads the doorbell
    await reload($)
    await w.tick(1)
    expect(w.out.prompts[1]).toContain('second?')
    await begin($, w, w.out.prompts[1]!, 't2')
    await end($, w, 'answer', 'two', 't2')
    await reload($)
    await w.tick(30)
    expect(w.out.prompts).toHaveLength(2)
    await w.tick(32)
    expect(w.out.prompts).toHaveLength(3)
    expect(w.out.prompts[2]).toBe(w.out.prompts[0])
  })

  test('two questions ring one at a time, each answered as its own', async ($, on) => {
    const w = world(on)
    await start($, w)
    w.append(question('Q3', 'first?'), question('Q4', 'second?'))
    await w.tick(1)
    expect(w.out.prompts).toHaveLength(1)
    await begin($, w, w.out.prompts[0]!)
    await end($, w, 'answer', 'one')
    await w.tick(1)
    expect(w.out.prompts[1]).toContain('second?')
    await begin($, w, w.out.prompts[1]!, 't2')
    await end($, w, 'answer', 'two', 't2')
    const a = JSON.parse(w.files[ANSWERS]!)
    expect([a.Q3.text, a.Q4.text]).toEqual(['one', 'two'])
  })
})

// T105: a response (followUp) and a Make an idea turn (makeIdea) are questions: the board builds their text (the thread
// before the response; the ask for an idea), the doorbell rings it as any question and saves the reply under its id
// (the board makes a Make an idea reply into the idea, a Make a task reply into the queued task, T251). Nothing here
// tells them apart.
describe('a response and a Make an idea turn (T105)', () => {
  test('ring with the text the board built, guarded, the reply saved as their answer', async ($, on) => {
    const w = world(on)
    await start($, w)
    const thread = 'Follow-up on Q3. The thread so far, oldest first:\n\nQ3, the designer asked: why?\nYour answer: Because.\n\nThe designer now responds: and the rest?'
    const idea = "Make an idea from Q3: write one To do idea from your last answer in this thread, in the designer's voice, one to three sentences. Reply with only the idea's text."
    w.append({ ...question('Q4', thread), followUp: 'Q3' })
    await w.tick(2)
    expect(w.out.prompts).toEqual([`Question from the designer. Answer it; don't act. If an action would follow, end with a one-line offer. If you offer the designer a choice, end instead with a line \`Options:\` and under it up to four lines \`a. <option>\`, \`b. <option>\`: the board shows them as lettered options the designer picks from. Keep other markup light.\n\n${thread}`])
    await begin($, w, w.out.prompts[0]!)
    expect((await call($, EDIT)).deny).toContain('/ask turn')
    await end($, w, 'answer', 'The rest is cached.')
    w.append({ ...question('Q5', idea), makeIdea: 'Q3' })
    await w.tick(2)
    expect(w.out.prompts[1]).toContain(idea)
    await begin($, w, w.out.prompts[1]!, 't2')
    expect((await call($, EDIT)).deny).toContain('/ask turn')
    await end($, w, 'answer', 'Cache the fixture index.', 't2')
    const a = JSON.parse(w.files[ANSWERS]!)
    expect([a.Q4.text, a.Q5.text]).toEqual(['The rest is cached.', 'Cache the fixture index.'])
  })
  // T251: a Make a task turn (makeTask) is the same: rung as any question, its reply saved under its id (the board
  // queues it as the task)
  test('a Make a task turn rings with the text the board built, its reply saved as its answer', async ($, on) => {
    const w = world(on)
    await start($, w)
    const task = "Make a task from Q3: write one task from your last answer in this thread, in the designer's voice, one to three sentences. Reply with only the task's text."
    w.append({ ...question('Q6', task), makeTask: 'Q3' })
    await w.tick(2)
    expect(w.out.prompts[0]).toContain(task)
    await begin($, w, w.out.prompts[0]!)
    expect((await call($, EDIT)).deny).toContain('/ask turn')
    await end($, w, 'answer', 'Split the fixture into four parts.')
    expect(JSON.parse(w.files[ANSWERS]!).Q6.text).toBe('Split the fixture into four parts.')
  })
})
