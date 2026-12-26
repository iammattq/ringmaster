import { describe, expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

// T101 (D-replyIdle): a reply recorded just after a member's turn ended reaches it without a PM SendMessage. The mailbox
// looks at the member's inbox between turns and submits an unseen answer as its next prompt; never during a turn, never
// twice (the shown count it shares with core/member-notes.mjs), never in the PM's session.
const PROJECT = '/p/proj'
const WT = '/p/team/eng3'
const INBOX = PROJECT + '/.ringmaster/inbox/eng3.jsonl'
const MARK = '/state/member-notes/eng3.json'
const BEAT = '/state/mailbox/eng3.json'
const at = Date.parse('2026-11-24T12:00:00Z')

function world(on: On, env: Record<string, string> = {}) {
  const files: Record<string, string> = {
    [PROJECT + '/.ringmaster/config.json']: JSON.stringify({ name: 'proj' }),
    [INBOX]: JSON.stringify({ kind: 'progress', text: 'T87 step 1' }) + '\n',
    [MARK]: JSON.stringify({ session: 's1', n: 1 }),
  }
  const out = { prompts: [] as string[], asUser: [] as unknown[], fail: '' as '' | 'throw' | 'drop', logs: [] as string[] }
  const w0 = { onRead: undefined as undefined | (() => Promise<void>) }
  on('fs.read', async (_$, e) => {
    if (!(e.path in files)) throw new Error('ENOENT ' + e.path)
    if (e.path === INBOX && w0.onRead) { const f = w0.onRead; w0.onRead = undefined; await f() }
    return { value: files[e.path]! }
  })
  on('fs.write', async (_$, e) => { files[e.path] = e.text; return { value: undefined } })
  on('ui.log', (async (_$: unknown, e: unknown) => { out.logs.push(typeof e === 'string' ? e : String((e as { text?: string }).text ?? (e as unknown[])[0] ?? JSON.stringify(e))); return { value: undefined } }) as never)
  on('session.cwd', async () => ({ value: WT }) as never)
  on('session.id', async () => ({ value: 's1' }) as never)
  on('session.start', (async (_$: unknown, e: unknown) => e) as never)
  on('turn.start', async (_$, e) => ({ turnId: e.turnId }))
  on('turn.complete', async (_$, e) => ({ text: e.answer }))
  on('prompt.submit', (async (_$: unknown, e: { text: string; asUser?: boolean }) => {
    out.prompts.push(e.text); out.asUser.push((e as { origin?: { asUser?: boolean } }).origin?.asUser)
    if (out.fail === 'throw') throw new Error('no')
    if (out.fail === 'drop') return { drop: 'busy' }
    return { text: e.text }
  }) as never)
  mock.env(on, { RINGMASTER_PROJECT: PROJECT, RINGMASTER_STATE: '/state', HOME: '/home/x', ...env })
  const clock = mock.clock(on, { now: at })
  mock.store(on)
  const reply = (text: string) => { files[INBOX] += JSON.stringify({ at: 't', kind: 'answer', text }) + '\n' }
  const tick = async (n = 1) => { for (let i = 0; i < n; i++) { await clock.advance(3000); await clock.settle() } }
  return Object.assign(w0, { files, out, clock, reply, tick })
}
const start = async ($: any) => { await $.session.start({ source: 'startup', sessionId: 's1', cwd: WT } as never) }
const begin = async ($: any, w: { clock: { settle: () => Promise<void> } }) => { await $.turn.start({ text: 'x', turnId: 't1' }); await w.clock.settle() }
const end = async ($: any, w: { clock: { settle: () => Promise<void> } }) => { await $.turn.complete({ answer: 'ok', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' }); await w.clock.settle() }

describe('the mailbox', () => {
  test('a reply recorded just after the member\'s turn ended goes in as its next prompt, once', async ($, on) => {
    const w = world(on)
    await start($)
    await begin($, w)
    await end($, w)
    w.reply('Good, merge it')
    await w.tick()
    expect(w.out.prompts).toEqual(['From the PM (ringmaster reply), new in your inbox (.ringmaster/inbox/eng3.jsonl):\n- The PM answers: Good, merge it\nAct on it.'])
    // framed as the plugin's message, never as the designer's own words: any shell can append to an inbox
    expect(w.out.asUser).toEqual([undefined])
    expect(JSON.parse(w.files[MARK]!)).toEqual({ session: 's1', n: 2 })
    await w.tick(3)
    expect(w.out.prompts.length).toBe(1)
  })

  test('a card-chat note reads as the designer\'s, not the PM\'s, in the header too (T452)', async ($, on) => {
    const w = world(on)
    await start($)
    await begin($, w)
    await end($, w)
    w.files[INBOX] += JSON.stringify({ at: 'n', kind: 'answer', text: 'thicker', cardNote: true, branch: 't1-a' }) + '\n'
    await w.tick()
    expect(w.out.prompts).toEqual(["From the designer's card chat (ringmaster reply), new in your inbox (.ringmaster/inbox/eng3.jsonl):\n- From the designer's card chat: thicker\nAct on it."])
    await begin($, w)
    w.reply('Good')
    w.files[INBOX] += JSON.stringify({ at: 'w', kind: 'answer', text: 'and cream', cardNote: true, wake: true, branch: 't1-a' }) + '\n'
    await end($, w)
    await w.tick()
    expect(w.out.prompts[1]).toBe("From the PM and the designer's card chat (ringmaster reply), new in your inbox (.ringmaster/inbox/eng3.jsonl):\n- The PM answers: Good\n- From the designer's card chat: and cream\nAct on it.")
  })

  test('a stop shows as the designer\'s words, and a line it voided as void (T433), as member-notes labels them', async ($, on) => {
    const w = world(on)
    await start($)
    const add = (l: object) => { w.files[INBOX] += JSON.stringify(l) + '\n' }
    add({ at: 'a1', kind: 'answer', text: "Don't republish" })
    add({ at: 'a2', kind: 'answer', stop: true, said: 'stop now', supersedes: ['a1'], text: 'stop now\n\nCommit and stop; do nothing else.' })
    await w.tick()
    expect(w.out.prompts).toEqual(["From the PM (ringmaster reply), new in your inbox (.ringmaster/inbox/eng3.jsonl):\n- Void, superseded by the designer's stop: Don't republish\n- The designer stops you (their words, relayed unchanged): stop now\n\nCommit and stop; do nothing else.\nAct on it."])
  })

  test('a line about the branch a card is built on reads as the harness\'s, as main\'s conflict notice does (T1037)', async ($, on) => {
    const w = world(on)
    await start($)
    for (const notice of ['rebase', 'base']) w.files[INBOX] += JSON.stringify({ at: notice, kind: 'answer', notice, text: `about ${notice}` }) + '\n'
    await w.tick()
    expect(w.out.prompts[0]).toContain('- From the harness: about rebase\n- From the harness: about base\n')
  })

  test('a stop for another card waits for that card (T433): the branch from the worktree\'s HEAD, else the registry', async ($, on) => {
    const w = world(on)
    w.files[WT + '/.git'] = 'gitdir: /p/proj/.git/worktrees/eng3\n'
    w.files['/p/proj/.git/worktrees/eng3/HEAD'] = 'ref: refs/heads/t250-c\n'
    await start($)
    const add = (l: object) => { w.files[INBOX] += JSON.stringify(l) + '\n' }
    add({ at: 'a1', kind: 'answer', branch: 't262-b', stop: true, said: 'stop B', supersedes: [], text: 'stop B\n\nCommit and stop; do nothing else.' })
    add({ at: 'a2', kind: 'answer', branch: 't250-c', text: 'carry on with C' })
    await w.tick()
    expect(w.out.prompts).toEqual(['From the PM (ringmaster reply), new in your inbox (.ringmaster/inbox/eng3.jsonl):\n- The PM answers: carry on with C\nAct on it.'])
    // detached mid-rebase: the registry's branch, here B, so B's next stop shows
    w.files['/p/proj/.git/worktrees/eng3/HEAD'] = '0123abcd\n'
    w.files['/state/sessions.json'] = JSON.stringify({ last: { eng3: { branch: 't262-b' } } })
    add({ at: 'a3', kind: 'answer', branch: 't262-b', stop: true, said: 'stop B again', supersedes: [], text: 'stop B again\n\nCommit and stop; do nothing else.' })
    await w.tick()
    expect(w.out.prompts.at(-1)).toContain('The designer stops you (their words, relayed unchanged): stop B again')
  })

  test('during a turn it waits: the member\'s own hook shows it there', async ($, on) => {
    const w = world(on)
    await start($)
    await begin($, w)
    w.reply('Yes')
    await w.tick(3)
    expect(w.out.prompts).toEqual([])
    expect(JSON.parse(w.files[MARK]!)).toEqual({ session: 's1', n: 1 })
  })

  test('a count from another session is the hook\'s to start: nothing goes in', async ($, on) => {
    const w = world(on)
    w.files[MARK] = JSON.stringify({ session: 'old', n: 0 })
    await start($)
    w.reply('Yes')
    await w.tick(3)
    expect(w.out.prompts).toEqual([])
    expect(JSON.parse(w.files[MARK]!)).toEqual({ session: 'old', n: 0 })
    // once the hook starts this session's count, the next answer goes in
    w.files[MARK] = JSON.stringify({ session: 's1', n: 2 })
    w.reply('And merge')
    await w.tick()
    expect(w.out.prompts).toEqual(['From the PM (ringmaster reply), new in your inbox (.ringmaster/inbox/eng3.jsonl):\n- The PM answers: And merge\nAct on it.'])
  })

  test('never in the PM\'s session: no prompt, no heartbeat', async ($, on) => {
    const w = world(on, { RINGMASTER_PM: '1' })
    await start($)
    w.reply('Yes')
    await w.tick(3)
    expect(w.out.prompts).toEqual([])
    expect(w.files[BEAT]).toBeUndefined()
  })

  test('a heartbeat for ringmaster reply, every look, with the session id', async ($, on) => {
    const w = world(on)
    await start($)
    expect(JSON.parse(w.files[BEAT]!)).toEqual({ session: 's1', at: new Date(at).toISOString() })
    await w.tick()
    expect(JSON.parse(w.files[BEAT]!)).toEqual({ session: 's1', at: new Date(at + 3000).toISOString() })
  })

  test('a submit that fails or is dropped leaves the count, so the next look tries again; the error is in the heartbeat', async ($, on) => {
    const w = world(on)
    await start($)
    w.out.fail = 'throw'
    w.reply('Yes')
    await w.tick()
    expect(JSON.parse(w.files[MARK]!)).toEqual({ session: 's1', n: 1 })
    expect(JSON.parse(w.files[BEAT]!).error).toBeTruthy()
    expect(w.out.logs.at(-1)).toMatch(/^mailbox: /)
    w.out.fail = 'drop'
    await w.tick(3)
    expect(JSON.parse(w.files[MARK]!)).toEqual({ session: 's1', n: 1 })
    expect(JSON.parse(w.files[BEAT]!).error).toMatch(/dropped/)
    // the same refusal at every look is logged once, not every 3 s
    expect(w.out.logs.filter(l => /dropped/.test(l)).length).toBe(1)
    expect(w.out.logs.length).toBe(2)
    w.out.fail = ''
    await w.tick()
    expect(w.out.prompts.length).toBe(5)
    expect(JSON.parse(w.files[MARK]!)).toEqual({ session: 's1', n: 2 })
    expect(JSON.parse(w.files[BEAT]!).error).toBeUndefined()
  })

  test('a turn that starts while the look reads the inbox: nothing goes in, the count stays', async ($, on) => {
    const w = world(on)
    await start($)
    w.reply('Yes')
    w.onRead = async () => { await $.turn.start({ text: 'x', turnId: 't2' }) }
    await w.tick()
    expect(w.out.prompts).toEqual([])
    expect(JSON.parse(w.files[MARK]!)).toEqual({ session: 's1', n: 1 })
  })
})
