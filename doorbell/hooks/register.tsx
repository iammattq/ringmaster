import type { Register } from 'claude-code'

import { askRegister, askResume, askTurnEnded, askTurnStarted, registerAsk, setAnswers } from './ask'
import { bellResume, pollBell } from './bell'
import { compactResume, compactSessionStarted, registerCompact, setPaths, setPaused, turnEnded, turnStarted } from './compact'
import { loginTurnEnded } from './login'
import { findPaths, type Paths } from './paths'
import { restarting, restartResume, restartSessionStarted, restartTurnEnded, restartTurnStarted, tickRestart } from './restart'
import { registerRoutine, routineResume, setRoutinePaths } from './routine'

// The doorbell: a mod with no panel, loaded into the PM's session by `ringmaster pm`. It wakes the PM when the designer
// acts on the web board (bell.ts), compacts the PM at finishing points (compact.tsx), raises an alarm when the PM's
// login has expired (login.ts), and carries out the board's Restart PM (restart.ts), during which the bell and the
// compaction hold off. It does nothing in a session that isn't a Ringmaster PM.
export const register: Register = on => {
  let paths: Paths | null = null
  // one timer for the session's life, should session.start be heard again
  let ticking = false
  setPaused(restarting)
  on('session.start', async ($, e, next) => {
    const p = await findPaths($)
    paths = p
    setPaths(p)
    setRoutinePaths(p)
    setAnswers(p)
    // a hot reload (T146: the PM runs the doorbell from a folder each sync refreshes) starts this module over: what the
    // copy before kept in $.state comes back first, before the timer or any turn hook acts on it
    await restartResume($, p)
    await compactResume($)
    await askResume($)
    bellResume()
    await routineResume($)
    if (p) {
      // which version this session's doorbell runs, rewritten at each load: from the live folder (T146) a sync's reload
      // moves it on; from a release folder a newer doorbell reaches the PM only when it restarts, and the board and the
      // PM's guard say so (core/doorbell-check.mjs)
      await $.fs.write(p.running, JSON.stringify({ version: p.version, ...(p.live ? { live: true } : {}), at: new Date(await $.clock.now()).toISOString() }) + '\n')
      if (!ticking) {
        ticking = true
        $.clock.every(1000, () => {
          void tickRestart($, p)
          // the bell, board questions and their re-rings (T49) all go out through pollBell: none while restarting
          if (!restarting()) void pollBell($, p)
        })
      }
    }
    await askRegister($)
    return next(e)
  })
  on('turn.start', async ($, e, next) => {
    if (!e.agentId) { turnStarted($); askTurnStarted($, e.text); restartTurnStarted($, e.text ?? '', paths) }
    return next(e)
  })
  on('turn.complete', async ($, e, next) => {
    const r = await next(e)
    if (!e.agentId) { turnEnded($, e.reason); loginTurnEnded($, paths, e); await askTurnEnded($, e); restartTurnEnded($, paths) }
    return r
  })
  // the fresh session after a restart's /clear (the settings hooks' SessionStart, source "clear")
  on('classic.SessionStart', async ($, e, next) => {
    const source = (e as { source?: string }).source
    compactSessionStarted($, source)
    await restartSessionStarted($, paths, source)
    return next(e)
  })
  registerCompact(on)
  registerAsk(on)
  registerRoutine(on)
}
