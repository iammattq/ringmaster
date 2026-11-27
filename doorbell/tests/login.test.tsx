import { describe, expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

import { loggedOut } from '../hooks/login'

// T152: the PM's login expired on 2026-11-24 and its only reply to a wake was this text; nothing showed for 38 minutes.
// A turn that ends with it raises the board's alarm (pm-login.json in the state folder); the next normal turn clears it.
const PROJECT = '/p/proj'
const LOGIN = '/state/pm-login.json'
const EXPIRED = 'Login reached its time limit · Please run /login'
const at = Date.parse('2026-11-24T20:44:58Z')

function world(on: On) {
  const files: Record<string, string> = {
    [PROJECT + '/.ringmaster/config.json']: JSON.stringify({ name: 'proj', dataDir: 'docs' }),
  }
  const writes: string[] = []
  on('fs.read', async (_$, e) => { if (!(e.path in files)) throw new Error('ENOENT ' + e.path); return { value: files[e.path]! } })
  on('fs.write', async (_$, e) => { files[e.path] = e.text; if (e.path === LOGIN) writes.push(e.text); return { value: undefined } })
  on('fs.stat', async (_$, e) => { throw new Error('ENOENT ' + e.path) })
  on('session.usage', async () => ({ value: { startedAt: at - 3600_000, context: { tokens: 50_000, window: 1_000_000, percent: 5 } } }) as never)
  on('turn.start', async (_$, e) => ({ turnId: e.turnId }))
  on('turn.complete', async (_$, e) => ({ text: e.answer }))
  on('session.start', (async (_$: unknown, e: unknown) => e) as never)
  on('classic.SessionStart', (async () => ({})) as never)
  mock.env(on, { RINGMASTER_PM: '1', RINGMASTER_PROJECT: PROJECT, RINGMASTER_STATE: '/state', HOME: '/home/x' })
  const clock = mock.clock(on, { now: at })
  mock.store(on)
  return { files, writes, clock }
}

async function turn($: any, w: ReturnType<typeof world>, answer: string, reason = 'answer') {
  await $.turn.start({ text: 'New for you: T150 queued', turnId: 't' })
  await w.clock.settle()
  const r = await $.turn.complete({ answer, durationMs: 900, isAborted: reason === 'aborted', turnId: 't', reason })
  await w.clock.settle()
  return r
}
const alarm = (w: ReturnType<typeof world>) => (JSON.parse(w.files[LOGIN] ?? '{}') as { run?: { id: string; title: string; dismiss?: boolean } }).run

describe('the PM logged out (T152)', () => {
  test('the login-expiry reply raises the alarm, its text passed on; the next normal turn clears it', async ($, on) => {
    const w = world(on)
    await $.session.start({ source: 'startup', sessionId: 's1', cwd: PROJECT } as never)
    await w.clock.settle()
    await turn($, w, 'Merged T149.')
    expect(alarm(w)).toBeUndefined()
    expect(w.writes).toEqual([])
    const r = await turn($, w, EXPIRED, 'error')
    expect(r.text).toBe(EXPIRED)
    expect(alarm(w)).toMatchObject({ id: 'W-pm-login', title: 'PM logged out: run /login in its terminal', dismiss: false })
    // again: still raised, not rewritten
    await turn($, w, EXPIRED, 'answer')
    expect(w.writes.length).toBe(1)
    // an interrupt or another error is no normal turn: it stays
    await turn($, w, '', 'aborted')
    await turn($, w, 'API Error: 529 overloaded', 'error')
    expect(alarm(w)).toBeDefined()
    await turn($, w, 'T150 is with eng1.')
    expect(alarm(w)).toBeUndefined()
    expect(w.writes.length).toBe(2)
  })

  test('the match is loose: the "Please run /login" part, any case, any wording around it', () => {
    expect(loggedOut(EXPIRED)).toBe(true)
    expect(loggedOut('OAuth token expired. please run /login to continue')).toBe(true)
    expect(loggedOut('Invalid API key · Please run /login')).toBe(true)
    expect(loggedOut('I ran /loginfo')).toBe(false)
    expect(loggedOut('Merged; nothing to log in to')).toBe(false)
  })

  test('a long normal answer that quotes the message is no logout; one opening with "Login" still is (T152 review)', () => {
    const quoting = 'T152 landed: the doorbell now raises an alarm on the board when a PM turn ends with "' + EXPIRED + '", and the next normal turn clears it. ' + 'The report has the captures at 402 and 1440. '.repeat(2)
    expect(quoting.length).toBeGreaterThan(200)
    expect(loggedOut(quoting)).toBe(false)
    expect(loggedOut(EXPIRED + ' '.repeat(10) + 'x'.repeat(250))).toBe(true)
  })

  for (const bad of ['null', 'not json']) {
    test(`a ${bad === 'null' ? 'null' : 'corrupt'} pm-login.json reads as no alarm: the next login reply raises it, a normal turn after clears it (T152 review)`, async ($, on) => {
      const w = world(on)
      w.files[LOGIN] = bad
      await $.session.start({ source: 'startup', sessionId: 's1', cwd: PROJECT } as never)
      await w.clock.settle()
      await turn($, w, EXPIRED, 'error')
      expect(alarm(w)).toMatchObject({ id: 'W-pm-login' })
      await turn($, w, 'T150 is with eng1.')
      expect(alarm(w)).toBeUndefined()
    })
  }
})
