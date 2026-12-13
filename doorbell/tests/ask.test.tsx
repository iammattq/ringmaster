import { describe, expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

import { askPrompt, bashWrites } from '../hooks/ask'
import { reload } from './reload'

// /ask <question>: the question goes in behind a short frame, and for that turn only, anything that changes state is denied (AQ1).
const PROJECT = '/p/proj'

function world(on: On) {
  const out = { prompts: [] as string[], commands: [] as string[] }
  on('fs.read', async (_$, e) => {
    if (e.path === PROJECT + '/.ringmaster/config.json') return { value: JSON.stringify({ name: 'proj' }) }
    throw new Error('ENOENT ' + e.path)
  })
  on('fs.write', async () => ({ value: undefined }))
  on('fs.stat', async () => { throw new Error('ENOENT') })
  on('session.cwd', async () => ({ value: PROJECT }) as never)
  on('command.register', (async (_$: unknown, e: { name: string }) => { out.commands.push(e.name); return { value: { command: e.name } } }) as never)
  on('prompt.submit', (async (_$: unknown, e: { text: string }) => { out.prompts.push(e.text); return { text: e.text } }) as never)
  on('tool.call', (async () => ({ result: {} })) as never)
  on('turn.start', async (_$, e) => ({ turnId: e.turnId }))
  on('turn.complete', async (_$, e) => ({ text: e.answer }))
  on('session.receive', async (_$, e) => ({ text: e.text }))
  on('session.end', async (_$, e) => ({ sessionId: e.sessionId }))
  on('session.start', (async (_$: unknown, e: unknown) => e) as never)
  mock.env(on, { RINGMASTER_PM: '1', RINGMASTER_PROJECT: PROJECT, RINGMASTER_STATE: '/state', HOME: '/home/x' })
  const clock = mock.clock(on, { now: Date.parse('2026-11-23T12:00:00Z') })
  mock.store(on)
  return { out, clock }
}

const start = async ($: any, w: ReturnType<typeof world>) => { await $.session.start({ source: 'startup', sessionId: 's1', cwd: PROJECT } as never); await w.clock.settle() }
const ask = async ($: any, w: ReturnType<typeof world>, q = 'why is eng3 idle?') => { await $.command.run({ command: 'ask', args: q }); await w.clock.settle() }
const begin = async ($: any, w: ReturnType<typeof world>, id = 't1') => { await $.turn.start({ text: 'x', turnId: id }); await w.clock.settle() }
const end = async ($: any, w: ReturnType<typeof world>, reason = 'answer', id = 't1') => { await $.turn.complete({ answer: 'ok', durationMs: 1, isAborted: reason !== 'answer', turnId: id, reason }); await w.clock.settle() }
const call = async ($: any, input: object) => $.tool.call(input as never) as Promise<{ deny?: string }>

describe('/ask', () => {
  test('it is in the command list and submits the question behind the frame', async ($, on) => {
    const w = world(on)
    await start($, w)
    expect(w.out.commands).toContain('ask')
    await ask($, w)
    expect(w.out.prompts.length).toBe(1)
    expect(w.out.prompts[0]).toContain("Answer it; don't act")
    expect(w.out.prompts[0]).toContain('why is eng3 idle?')
  })

  test('an empty /ask submits nothing', async ($, on) => {
    const w = world(on)
    await start($, w)
    await ask($, w, '  ')
    expect(w.out.prompts).toEqual([])
  })

  test('during the turn a read is allowed and an Edit denied', async ($, on) => {
    const w = world(on)
    await start($, w); await ask($, w); await begin($, w)
    expect((await call($, { tool: 'Read', file_path: '/p/proj/README.md' })).deny).toBeUndefined()
    const r = await call($, { tool: 'Edit', file_path: '/p/proj/a.ts', old_string: 'a', new_string: 'b' })
    expect(r.deny).toContain('/ask turn')
  })

  test('a hot reload (T146) between /ask and its turn, and again in the turn, keeps the guard for that turn only', async ($, on) => {
    const w = world(on)
    await start($, w); await ask($, w)
    await reload($)
    await begin($, w)
    await reload($)
    expect((await call($, { tool: 'Edit', file_path: '/p/proj/a.ts', old_string: 'a', new_string: 'b' })).deny).toContain('/ask turn')
    await end($, w)
    await begin($, w, 't2')
    expect((await call($, { tool: 'Edit', file_path: '/p/proj/a.ts', old_string: 'a', new_string: 'b' })).deny).toBeUndefined()
  })

  test('Bash: git log allowed, git commit denied; ringmaster status denied, sessions list allowed', async ($, on) => {
    const w = world(on)
    await start($, w); await ask($, w); await begin($, w)
    expect((await call($, { tool: 'Bash', command: 'git log --oneline | head -5' })).deny).toBeUndefined()
    expect((await call($, { tool: 'Bash', command: 'git commit -m x' })).deny).toContain('/ask turn')
    expect((await call($, { tool: 'Bash', command: 'ringmaster status' })).deny).toContain('/ask turn')
    expect((await call($, { tool: 'Bash', command: 'ringmaster sessions list' })).deny).toBeUndefined()
  })

  test('other writers: SendMessage, Agent, Artifact publish; Artifact read is allowed', async ($, on) => {
    const w = world(on)
    await start($, w); await ask($, w); await begin($, w)
    for (const t of [{ tool: 'SendMessage', to: 'eng1', message: 'hi' }, { tool: 'Agent', prompt: 'x', description: 'x' }, { tool: 'Write', file_path: '/a', content: '' }, { tool: 'Artifact', file_path: '/a.html' }, { tool: 'Artifact', action: 'write_db' }]) {
      expect((await call($, t)).deny, JSON.stringify(t)).toContain('/ask turn')
    }
    expect((await call($, { tool: 'Artifact', action: 'read', url: 'u' })).deny).toBeUndefined()
  })

  test('Agent (T99): a read-only kind (Explore, Plan, reviewer) may start; any other kind, none, or an isolated one is denied', async ($, on) => {
    const w = world(on)
    await start($, w); await ask($, w); await begin($, w)
    for (const type of ['Explore', 'Plan', 'reviewer']) expect((await call($, { tool: 'Agent', prompt: 'x', description: 'x', subagent_type: type })).deny, type).toBeUndefined()
    for (const type of ['general-purpose', 'fork', 'claude', '']) expect((await call($, { tool: 'Agent', prompt: 'x', description: 'x', subagent_type: type })).deny, type).toContain('/ask turn')
    expect((await call($, { tool: 'Agent', prompt: 'x', description: 'x' })).deny).toContain('with no subagent_type')
    expect((await call($, { tool: 'Agent', prompt: 'x', description: 'x', subagent_type: 'Explore', isolation: 'worktree' })).deny).toContain('/ask turn')
    expect((await call($, { tool: 'Agent', prompt: 'x', description: 'x', subagent_type: 'Explore', run_in_background: true })).deny).toContain('in the background')
    expect((await call($, { tool: 'Agent', prompt: 'x', description: 'x', subagent_type: 'Plan', run_in_background: false })).deny).toBeUndefined()
    expect((await call($, { tool: 'Task', prompt: 'x', description: 'x', subagent_type: 'Explore' })).deny).toContain('/ask turn')
  })

  test("a sub-agent's own calls in the /ask turn are under the guard (T99): its writes denied, its reads allowed", async ($, on) => {
    const w = world(on)
    await start($, w); await ask($, w); await begin($, w)
    const sub = (input: object) => call($, { ...input, agentId: 'a1' })
    for (const t of [{ tool: 'Bash', command: 'git commit -am x' }, { tool: 'Bash', command: 'echo x > a.ts' }, { tool: 'Bash', command: 'rm -rf src' },
      { tool: 'Write', file_path: '/p/proj/a.ts', content: 'x' }, { tool: 'Edit', file_path: '/p/proj/a.ts', old_string: 'a', new_string: 'b' }, { tool: 'Agent', prompt: 'x', description: 'x', subagent_type: 'general-purpose' }]) {
      expect((await sub(t)).deny, JSON.stringify(t)).toContain('/ask turn')
    }
    expect((await sub({ tool: 'Bash', command: 'grep -rn foo src | head' })).deny).toBeUndefined()
    expect((await sub({ tool: 'Read', file_path: '/p/proj/README.md' })).deny).toBeUndefined()
  })

  test('a sub-agent started in the /ask turn runs in the foreground; a kind not allowed never starts; outside the turn, nothing changes (T99)', async ($, on) => {
    const w = world(on)
    const spawned: { subagentType: string; background: boolean }[] = []
    on('agent.spawn', (async (_$: unknown, e: { subagentType: string; background: boolean }) => { spawned.push(e); return { model: 'm', agentId: 'a' + spawned.length } }) as never)
    const spawn = (subagentType: string) => ($ as any).agent.spawn({ tool_use_id: 't', prompt: 'look', description: 'look', subagentType, background: true } as never) as Promise<{ deny?: string; agentId?: string }>
    await start($, w)
    await spawn('general-purpose')
    expect(spawned.at(-1)).toMatchObject({ subagentType: 'general-purpose', background: true })
    await ask($, w); await begin($, w)
    expect((await spawn('Explore')).deny).toBeUndefined()
    expect(spawned.at(-1)).toMatchObject({ subagentType: 'Explore', background: false })
    expect((await spawn('general-purpose')).deny).toContain('/ask turn')
    expect(spawned.length).toBe(2)
    await end($, w)
    await spawn('Plan')
    expect(spawned.at(-1)).toMatchObject({ subagentType: 'Plan', background: true })
  })

  test('the guard is gone on the next turn', async ($, on) => {
    const w = world(on)
    await start($, w); await ask($, w); await begin($, w)
    await end($, w)
    await begin($, w, 't2')
    expect((await call($, { tool: 'Edit', file_path: '/a', old_string: 'a', new_string: 'b' })).deny).toBeUndefined()
    expect((await call($, { tool: 'Bash', command: 'git commit -m x' })).deny).toBeUndefined()
  })

  test('the guard is gone after an interrupted turn', async ($, on) => {
    const w = world(on)
    await start($, w); await ask($, w); await begin($, w)
    await end($, w, 'interrupt')
    expect((await call($, { tool: 'Edit', file_path: '/a', old_string: 'a', new_string: 'b' })).deny).toBeUndefined()
    await begin($, w, 't2')
    expect((await call($, { tool: 'Bash', command: 'rm x' })).deny).toBeUndefined()
  })

  test('a plain turn without /ask is never guarded', async ($, on) => {
    const w = world(on)
    await start($, w); await begin($, w)
    expect((await call($, { tool: 'Edit', file_path: '/a', old_string: 'a', new_string: 'b' })).deny).toBeUndefined()
  })
})

const READS = ['ls -la', 'cat a.md', 'grep -rn foo core', 'git status', 'git diff HEAD~1', 'git show abc', 'git branch', 'ringmaster sessions list', 'ringmaster guide board', 'ls 2>&1 | head', 'echo x > /dev/null', 'sed -n 1,5p a']
const WRITES = [
  'git commit -m x', 'git push', 'git merge a', 'git checkout b', 'git rebase main', 'git branch -D a',
  'ringmaster team eng1', 'ringmaster close eng1', 'ringmaster answer D1 a', 'ringmaster reply x', 'ringmaster new-task X',
  'report.sh progress x', '/h/core/report.sh done x', 'kill 123', 'rm -rf x', 'mv a b', 'cp a b', 'echo x > f', 'cat a >> f', 'sed -i s/a/b/ f',
  'ls && git commit -m x', 'FOO=1 rm x',
]
describe('bash guard', () => {
  test('reads pass', () => { for (const c of READS) expect(bashWrites(c), c).toBeNull() })
  test('writes are caught', () => { for (const c of WRITES) expect(bashWrites(c), c).not.toBeNull() })
})

describe('a board question\'s attachments', () => {
  test('its images on one line, a long paste kept as a file (T654) on its own, to read whole', () => {
    expect(askPrompt('read this', ['/d/attachments/a.png', '/d/attachments/r.txt'])).toMatch(/read this\n\nImages: \/d\/attachments\/a\.png\n\nPasted text \(the designer's words, read it whole\): \/d\/attachments\/r\.txt$/)
    expect(askPrompt('only text', ['/d/attachments/r.md'])).not.toContain('Images:')
  })
})
