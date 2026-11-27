import type { EngineInterface } from 'claude-code'

import type { PmRestart } from '../../core/types'
import type { RestartRun } from '../types'
import type { Paths } from './paths'

// Restart PM from the board (T50, D327). The board writes <state>/pm-restart.json `asked` when the designer presses
// Restart (core/pm-restart.mjs); this part of the doorbell, inside the PM's session, carries it out and writes each step
// back for the board to show:
//   waiting     until the PM is between turns (no main-loop turn running), 5 minutes at most;
//   handoff     the PM is asked to bring PM-HANDOFF.md up to date, as a turn of its own; when that turn ends the handoff's
//               mtime must be newer than the press, or the restart stops; a handoff turn past 5 minutes stops it too;
//   restarting  a member's unanswered question found now stops it (the board refused the press for one; this is the
//               last look); else `/clear` is run in the session, as if typed ($.command.run): the fresh conversation
//               starts from the handoff (core/session-context.mjs on source "clear", HB1). The doorbell itself keeps
//               running: a mod loads per process, and /clear keeps the process;
//   done        once the fresh session has started (SessionStart with source "clear"); none within 2 minutes stops it;
//   stopped     with why.
// While a restart runs the bell doesn't ring and the PM isn't compacted (register.tsx, compact.tsx): what the board
// rings meanwhile reaches the fresh conversation. Every 20 s the record's `updated` is written again, so the board can
// tell a restart that stopped being carried out (a reloaded doorbell) from a slow one. The record's writes go out one at
// a time (record()); a restart that hasn't finished 15 minutes after the press ends, stopped.

export const HANDOFF_MS = 5 * 60_000
/** The longest the PM may stay in a turn before the handoff turn can start. */
export const WAIT_MS = 5 * 60_000
/** The longest from the /clear to the fresh session's start. */
export const CLEAR_MS = 2 * 60_000
/** A backstop: a restart running this long from its press ends, stopped, whatever step it is on. */
export const MAX_MS = 15 * 60_000
/** An `asked` older than this is nobody's (the board says so too: core/pm-restart.mjs, PICKUP_MS). */
export const PICKUP_MS = 60_000
const BEAT_MS = 20_000

export const handoffPrompt = (p: Paths) => `Update ${p.rel(p.handoff)} now for a restart; reply done. (Restart PM on the board: once this turn ends, this conversation is cleared and the fresh one starts from the handoff.)`

type Step = PmRestart['step']
type Run = RestartRun

// Module state: one PM per session. `run` and `inTurn` outlive a hot reload of the doorbell (T146): each change is
// written through to $.state, and session.start reads them back (restartResume), so a restart under way when a sync
// reloads the mod carries on, and a reload mid-turn doesn't start the handoff while the PM is in a turn.
let run: Run | null = null
let inTurn = false
let busy = false

const KEPT = { plugin: 'ringmaster-doorbell', key: 'restart' } as const
/** Which restart's handoff check has been taken (its `at`): a key of its own, which keep() never writes, so an old copy's
 *  write of `run` can't put a taken check back. */
const CHECK = { plugin: 'ringmaster-doorbell', key: 'restartCheck' } as const
/** Takes the handoff check of the restart begun at `at`, for this copy alone: compare-and-set on $.state, which every
 *  copy of the module shares. After a hot reload the old copy's scheduled check and the new copy's (restartResume) may
 *  both run; only the one whose claim lands goes on, so the PM is cleared once. False when another copy has it. When
 *  $.state can't be read at all, the check goes on, as before T146. */
async function claimCheck($: EngineInterface, at: string): Promise<boolean> {
  for (let i = 0; i < 5; i++) {
    let held
    try { held = await $.state.get(CHECK) } catch { return true }
    if (held.value?.at === at) return false
    const w = await $.state.set(CHECK, { at }, { ifVersion: held.version }).catch(() => null)
    if (!w) return true
    if (w.isSet) return true
  }
  return false
}
let saving: Promise<unknown> = Promise.resolve()
/** Writes `run` and `inTurn` to $.state, in order, as they stand when the write goes out. */
function keep($: EngineInterface) {
  saving = saving.then(() => $.state.set(KEPT, { run, inTurn })).catch(() => undefined)
}
/** Session start, which comes once per load of the module (the first, or a hot reload; never /clear): the module's
 *  variables as a fresh load has them, then what the copy before this one kept. */
export async function restartResume($: EngineInterface, p: Paths | null) {
  // Only this copy's own writes are waited for (session.start raised again in one environment). A fresh copy's chain
  // is empty: an old copy's $.state.set still in flight isn't waited for, and one landing after the read below stands
  // in $.state but not in these variables, until this copy's next write replaces it.
  await saving
  run = null; inTurn = false; busy = false; chain = Promise.resolve()
  const { value } = await $.state.get(KEPT).catch(() => ({ value: undefined }))
  if (!value) return
  run = value.run
  inTurn = value.inTurn
  // the handoff turn ended just before the reload: its check (scheduled by the old copy) may not have run
  if (p && run?.step === 'handoff' && run.turn === 'over') $.clock.after(0, () => { void afterHandoff($, p) })
}

/** A restart is under way: the bell and the compaction hold off. */
export const restarting = () => run !== null

/** The record's writes, one after another: a write goes out only once the one before it has landed. */
let chain: Promise<void> = Promise.resolve()

/**
 * Records `r`, the restart under way. A `step` moves it at once (what the other parts read); the write goes out in
 * turn on the chain and carries the step as it stands when it goes out, so a heartbeat (no `step`) never writes an
 * older step back. Once the restart has ended (`run` is no longer `r`) only its last word is written (`last`, from
 * end()), so nothing in flight can put a running step back over `done` or `stopped`.
 */
function record($: EngineInterface, p: Paths, r: Run, step?: Step, why?: string, last = false): Promise<void> {
  if (step) r.step = step
  keep($)
  const job = chain.then(async () => {
    if (!last && run !== r) return
    const now = await $.clock.now()
    // checked again after the wait, with nothing awaited between the check and the write going out
    if (!last && run !== r) return
    r.beat = now
    const rec: PmRestart = { at: r.at, updated: new Date(now).toISOString(), step: r.step, ...(last && why ? { why } : {}) }
    await $.fs.write(p.restart, JSON.stringify(rec) + '\n').catch(() => undefined)
  })
  chain = job.catch(() => undefined)
  return job
}

async function end($: EngineInterface, p: Paths, step: 'done' | 'stopped', why?: string) {
  const r = run
  if (!r) return
  run = null
  keep($)
  await record($, p, r, step, why, true)
}

/** A main-loop turn starts: the handoff turn is the one that starts with the handoff prompt (a bell prompt already on
 *  its way, or the designer typing, may come first). */
export function restartTurnStarted($: EngineInterface, text: string, p: Paths | null) {
  inTurn = true
  if (run?.turn === 'pending' && p && text.trim() === handoffPrompt(p)) run.turn = 'running'
  keep($)
}

/** A main-loop turn ends, however it ended: the handoff turn's end is checked once the turn is over. */
export function restartTurnEnded($: EngineInterface, p: Paths | null) {
  inTurn = false
  keep($)
  if (!p || run?.step !== 'handoff' || run.turn !== 'running') return
  run.turn = 'over'
  keep($)
  $.clock.after(0, () => { void afterHandoff($, p) })
}

/** A member's question or blocker the PM hasn't answered, as the board and the PM's guard read it (core/open-asks.mjs):
 *  the latest line of the member's inbox is a question or a blocker, and the member is on a task or asked in the last
 *  day. Its words for the board, or "" when there is none. */
export async function openAsk($: EngineInterface, p: Paths, now: number): Promise<string> {
  let onTask = new Set<string>()
  try {
    const w = JSON.parse(await $.fs.read(p.work)) as { people?: { who?: string; now?: string }[] }
    onTask = new Set((w.people ?? []).filter(x => (x.now ?? '').trim()).map(x => String(x.who).split(' ')[0]!))
  } catch { /* no board: only the last day counts */ }
  const files = await $.fs.list(p.inbox).catch(() => [])
  for (const f of files.filter(f => f.kind === 'file' && f.name.endsWith('.jsonl')).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const who = f.name.slice(0, -6)
    try {
      const line = JSON.parse((await $.fs.read(`${p.inbox}/${f.name}`)).trim().split('\n').pop() ?? '') as { kind?: string; at?: string }
      if (line.kind !== 'question' && line.kind !== 'blocked') continue
      const age = now - Date.parse(line.at ?? '')
      if (onTask.has(who) || age < 24 * 3600_000) return `${who} ${line.kind === 'blocked' ? 'is blocked' : 'asked the PM a question'} with no answer yet`
    } catch { /* a broken line: not a question */ }
  }
  return ''
}

async function afterHandoff($: EngineInterface, p: Paths) {
  const r = run
  if (!r || r.step !== 'handoff' || r.turn !== 'over') return
  // the check is taken: once only, should a reloaded copy schedule it too (restartResume); in this copy at once, then
  // across copies through $.state
  r.turn = null
  keep($)
  if (!(await claimCheck($, r.at))) return
  if (run !== r) return
  const st = await $.fs.stat(p.handoff).catch(() => null)
  if (!st || !(st.mtimeMs > r.atMs)) return end($, p, 'stopped', `The PM's turn ended without updating ${p.rel(p.handoff)}, so it wasn't cleared`)
  const now = await $.clock.now()
  const ask = await openAsk($, p, now)
  if (ask) return end($, p, 'stopped', `${ask}, so the PM wasn't cleared: it answers first, then Restart`)
  r.clearAt = now
  await record($, p, r, 'restarting')
  try {
    await $.command.run({ command: 'clear' })
  } catch (e) {
    if (run === r) await end($, p, 'stopped', `Claude Code refused the /clear: ${e instanceof Error ? e.message : String(e)}`)
  }
  // done comes with the fresh session's start (restartSessionStarted), not with the command's return
}

/** A SessionStart, as the settings hooks hear it: source "clear" while restarting is the fresh session. */
export async function restartSessionStarted($: EngineInterface, p: Paths | null, source: string | undefined) {
  if (p && source === 'clear' && run?.step === 'restarting') await end($, p, 'done')
}

/** Once a second (register.tsx): pick up a press, move on from waiting, give up on a slow handoff turn, keep the beat. */
export async function tickRestart($: EngineInterface, p: Paths) {
  if (busy) return
  busy = true
  try {
    const now = await $.clock.now()
    if (!run) {
      let rec: PmRestart | null = null
      try { rec = JSON.parse(await $.fs.read(p.restart)) as PmRestart } catch { return }
      if (rec?.step !== 'asked' || typeof rec.at !== 'string') return
      const atMs = Date.parse(rec.at)
      run = { at: rec.at, atMs, step: 'asked', waitAt: now, handoffAt: 0, clearAt: 0, turn: null, beat: 0 }
      if (!(now - atMs < PICKUP_MS)) return await end($, p, 'stopped', "The PM's doorbell didn't pick the restart up within a minute")
      await record($, p, run, 'waiting')
    }
    const r = run
    if (now - r.atMs > MAX_MS) return await end($, p, 'stopped', 'The restart ran for over 15 minutes without finishing')
    if (r.step === 'waiting' && inTurn && now - r.waitAt > WAIT_MS) return await end($, p, 'stopped', 'The PM stayed in a turn for over 5 minutes, so it wasn\'t cleared')
    if (r.step === 'waiting' && !inTurn) {
      r.handoffAt = now
      r.turn = 'pending'
      await record($, p, r, 'handoff')
      void $.prompt.submit({ text: handoffPrompt(p), asUser: true }).catch(e => end($, p, 'stopped', `The handoff prompt was refused: ${e instanceof Error ? e.message : String(e)}`))
      return
    }
    if (r.step === 'handoff' && r.turn !== 'over' && now - r.handoffAt > HANDOFF_MS) return await end($, p, 'stopped', 'The handoff turn took over 5 minutes, so the PM wasn\'t cleared')
    if (r.step === 'restarting' && r.clearAt && now - r.clearAt > CLEAR_MS) return await end($, p, 'stopped', 'The /clear ran but no fresh session started within 2 minutes')
    if (now - r.beat >= BEAT_MS) { r.beat = now; await record($, p, r) }
  } finally { busy = false }
}
