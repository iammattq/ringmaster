import type { EngineInterface } from 'claude-code'

import type { Paths } from './paths'

// The PM logged out (T152). On 2026-11-24 the PM's only reply to a wake was "Login reached its time limit · Please run
// /login", and every prompt after it would have got the same, so nothing moved for 38 minutes. The doorbell already
// hears each of the PM's turns end, with its final text: one that says to run /login raises an alarm on the board
// (pm-login.json in the state folder, read by core/pm-login-alarm.mjs), and the next turn that answers normally clears it.
// No poll of its own: it acts only at a turn's end.

/** The login-expiry reply, matched loosely: its "Please run /login" part, whatever is around it. */
export const LOGGED_OUT = /please run \/login\b/i

/** A reply that is the login message: short (under 200 characters) or opening with "Login", so a normal answer that
 *  quotes the message doesn't raise the alarm. */
export const loggedOut = (answer: string | undefined) => {
  const a = (answer ?? '').trim()
  return (a.length < 200 || /^login\b/i.test(a)) && LOGGED_OUT.test(a)
}

/** The alarm, as a run item the board shows (an alarm-style card, no Not now: it is gone once the PM answers again). */
export const loginRun = (answer: string) => ({
  id: 'W-pm-login',
  title: 'PM logged out: run /login in its terminal',
  what: `The PM's last turn ended with "${answer.trim().slice(0, 120)}": until you run /login in the PM's terminal, every prompt (the doorbell's too) gets the same reply and nothing moves. This clears itself on the PM's next normal turn.`,
  commands: ['/login'],
  dismiss: false,
  auto: 'doorbell',
})

/** A main-loop turn ended: raise the alarm on a login-expiry reply (any reason but an interrupt), clear it on a normal
 *  answer. Off the turn's path, and it writes only when the file changes. */
export function loginTurnEnded($: EngineInterface, p: Paths | null, e: { answer: string; reason: string }) {
  if (!p || e.reason === 'aborted') return
  const out = loggedOut(e.answer)
  if (!out && e.reason !== 'answer') return
  $.clock.after(0, () => {
    void (async () => {
      // a corrupt or null file reads as no alarm, so the next turn can still raise or clear it
      const had = await $.fs.read(p.login).then(t => !!(JSON.parse(t) as { run?: unknown } | null)?.run).catch(() => false)
      if (out && !had) await $.fs.write(p.login, JSON.stringify({ run: { ...loginRun(e.answer), at: new Date(await $.clock.now()).toISOString() } }) + '\n').catch(() => undefined)
      else if (!out && had) await $.fs.write(p.login, '{}\n').catch(() => undefined)
    })()
  })
}
