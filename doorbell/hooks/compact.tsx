import type { EngineInterface, On } from 'claude-code'

import type { Queue, Work } from '../../core/types'
import type { CompactSnap } from '../types'
import type { Paths } from './paths'

// The PM compacts itself at finishing points.
//
// A finishing point is read from two files, compared between the start and the end of one PM turn, so the PM writes
// nothing new for it:
//   - the board (team-status.json): the PM's `now` changed or was cleared, or `done` gained a line;
//   - the project's .git/refs/tags: its mtime moved (`git tag`, as a release makes, writes a loose ref there).
// At the end of a turn that answered normally, at a finishing point, with no member's message arrived during the turn
// and the context at the threshold or more: compact. The threshold (core/settings/context-limits.json, beside
// pm-guard's caps; T142, D-review080): `compactAt` (120k) until the session's first compaction, then `compactAfter`
// (80k) past its floor, the context where the last compaction left it, so the room after each is the same (never below
// `compactAt`). From `compactForce` (170k) nothing is waited for: the next turn that answers normally ends in a
// compaction, a member's message during it or not. `compactBy` (400k) stays as the hard cap. Else nothing. It never
// suggests a /clear (D255).
// The floor is read after each compaction (SessionStart's "compact", whoever compacted): the lower of the context at
// the next turn's start and at its end (the start's reading can still be the old context's). A /clear or a new session
// forgets it.
// Nothing is added to the PM's context: the turn's answer is passed on.

/** A restart from the board is running (restart.ts): no compaction meanwhile, the /clear is coming. */
let paused: () => boolean = () => false
export function setPaused(f: () => boolean) { paused = f }

/** This session's paths (null until session start has found them, or when it isn't a Ringmaster PM: then this is off). */
let P: Paths | null = null
export function setPaths(p: Paths | null) { P = p }

/** What a turn's start and end are compared on. */
type Snap = { work: Work | null; tags: number; at: number }

const isPm = (who: string) => (who.split(' ')[0] ?? who) === 'PM'

function parseWork(text: string): Work | null {
  try {
    const j = JSON.parse(text) as Partial<Work>
    return { updated: j.updated, people: Array.isArray(j.people) ? j.people : [], done: Array.isArray(j.done) ? j.done : [] }
  } catch { return null }
}

async function snap($: EngineInterface, p: Paths): Promise<Snap> {
  const [text, stat, at] = await Promise.all([$.fs.read(p.work).catch(() => ''), $.fs.stat(p.tags).catch(() => null), $.clock.now()])
  return { work: text ? parseWork(text) : null, tags: stat?.mtimeMs ?? 0, at }
}

/** The PM finished something during the turn: its `now` moved or cleared, a Done line was added, or a tag appeared. */
export function finished(a: Snap, b: Snap): boolean {
  if (b.tags > 0 && a.tags > 0 && b.tags !== a.tags) return true
  if (!a.work || !b.work) return false
  const now = (w: Work) => w.people.find(p => isPm(p.who))?.now?.trim() ?? ''
  const done = (w: Work) => w.done ?? []
  return now(a.work) !== now(b.work) || done(b.work).length > done(a.work).length || (done(b.work)[0] ?? '') !== (done(a.work)[0] ?? '')
}

/** The summary keeps what is in flight, what the designer has been asked, and the PM's check-in timers. */
export function instructions(w: Work | null, q: Queue | null, p: Paths): string {
  const flight = (w?.people ?? []).filter(p => (p.now ?? '').trim() || p.next?.length)
    .map(p => `- ${p.who}: now ${p.now?.trim() || '(nothing)'}${p.next?.length ? '; next: ' + p.next.join(' | ') : ''}`)
  const asks = q ? [...(q.decide ?? []).map(d => `${d.id} (decide) ${d.title ?? d.q}`), ...(q.look ?? []).map(x => `${x.id} (look) ${x.title ?? x.what}`), ...(q.run ?? []).map(x => `${x.id} (run) ${x.title ?? x.what}`)] : []
  return [
    `You are the PM of the ${p.name} team, compacted automatically at a finishing point. Keep, exactly:`,
    '1. Every item in flight: who is on what, their queue, the branches and commit hashes named, and what each waits on.',
    `2. Every open ask on the designer's board (decide, look and run items in ${p.rel(p.queue)}), and any answer not yet acted on.`,
    '3. Every check-in timer you set (CronCreate jobs, ScheduleWakeup wake-ups): its id, when it fires and what it checks.',
    '4. Promises made to the designer and not yet kept, and what the designer decided this session.',
    'Drop finished work beyond a one-line record, tool output, and file contents that can be read again.',
    flight.length ? `In flight per ${p.rel(p.work)}:\n` + flight.join('\n') : '',
    q ? (asks.length ? 'Open board asks: ' + asks.join('; ') : 'No open board asks.') : '',
  ].filter(Boolean).join('\n')
}

// Module state. Nothing runs on the turn's own path: each hook notes what it must and schedules the rest with
// `$.clock.after(0)`, so a turn ends as fast with this as without it. `seq` counts main-loop turns, so work scheduled at
// one turn's end gives up once another has started. All four outlive a hot reload of the doorbell (T146): each change
// is written through to $.state and session.start reads them back (compactResume), so a sync's reload mid-turn neither
// loses the turn's finishing point nor makes pmIdle() say the PM is idle while it works.
let start: Snap | null = null
let heard = false
let seq = 0
let running = false
/** Where the last compaction left the context (null: none yet this session); `measuring` until the turn after it ends. */
let floor: number | null = null
let measuring = false
/** The context at the start of the first turn after a compaction (null: not read). */
let startTokens: number | null = null

const KEPT = { plugin: 'ringmaster-doorbell', key: 'compact' } as const
let saving: Promise<unknown> = Promise.resolve()
/** Writes the four to $.state, in order, as they stand when the write goes out. */
function keep($: EngineInterface) {
  saving = saving.then(() => $.state.set(KEPT, { start: start as CompactSnap | null, heard, seq, running, floor, measuring, startTokens })).catch(() => undefined)
}
/** Session start, once per load of the module (the first, or a hot reload): fresh variables, then what was kept. */
export async function compactResume($: EngineInterface) {
  // Only this copy's own writes are waited for (session.start raised again in one environment). A fresh copy's chain
  // is empty: an old copy's $.state.set still in flight isn't waited for, and one landing after the read below stands
  // in $.state but not in these variables, until this copy's next write replaces it.
  await saving
  start = null; heard = false; seq = 0; running = false; floor = null; measuring = false; startTokens = null
  const { value } = await $.state.get(KEPT).catch(() => ({ value: undefined }))
  if (!value) return
  start = value.start as Snap | null
  heard = value.heard
  seq = value.seq
  running = value.running
  floor = value.floor ?? null
  measuring = value.measuring ?? false
  startTokens = value.startTokens ?? null
}

/** SessionStart as the settings hooks pass it: after a compaction the floor is read again; a /clear or a new session
 *  starts over at `compactAt`. */
export function compactSessionStarted($: EngineInterface, source: string | undefined) {
  if (source === 'compact') { measuring = true; startTokens = null }
  else if (source === 'clear' || source === 'startup') { floor = null; measuring = false; startTokens = null }
  else return
  keep($)
}

const tokensOf = (u: { context: { tokens?: number; percent?: number; window: number } }) =>
  u.context.tokens ?? ((u.context.percent ?? 0) * u.context.window) / 100
/** Whether no main-loop turn is running (the doorbell's routine answers wait for it, T85). */
export const pmIdle = () => !running

/** A main-loop turn starts: note the files a finishing point is read from. */
export function turnStarted($: EngineInterface) {
  const mine = ++seq
  running = true
  heard = false
  start = null
  keep($)
  $.clock.after(0, () => {
    void (async () => {
      if (!P) return
      const [a, u] = await Promise.all([snap($, P), measuring ? $.session.usage().catch(() => null) : null])
      if (seq !== mine) return
      start = a
      if (measuring && u) startTokens = tokensOf(u)
      keep($)
    })()
  })
}

/** A main-loop turn ended (its answer already passed on): compact or do nothing, once the turn is over. */
export function turnEnded($: EngineInterface, reason: string) {
  const a = start
  start = null
  running = false
  keep($)
  if (!a || reason !== 'answer' || !P) return
  const p = P
  const mine = seq, wasHeard = heard
  $.clock.after(0, () => { void check($, p, a, mine, wasHeard) })
}

type Limits = { at: number; after?: number; force?: number; by: number }

/** The thresholds (NaN when unreadable or missing: that one is off). */
async function limits($: EngineInterface, p: Paths): Promise<Limits> {
  try {
    const l = JSON.parse(await $.fs.read(p.limits)) as { compactAt?: number; compactAfter?: number; compactForce?: number; compactBy?: number }
    return { at: Number(l.compactAt), after: Number(l.compactAfter), force: Number(l.compactForce), by: Number(l.compactBy) }
  } catch { return { at: NaN, after: NaN, force: NaN, by: NaN } }
}

/** Whether a turn's end compacts: anyway from `force` (and `by`), even with a member's message heard; else, with none
 *  heard, at a finishing point from `at` (no floor yet) or the larger of `at` and `floor + after`. */
export function shouldCompact(tokens: number, l: Limits, isFinish: boolean, wasHeard: boolean, floor: number | null = null): boolean {
  const from = (n: number | undefined) => Number.isFinite(n) && tokens >= (n as number)
  if (from(l.by) || from(l.force)) return true
  if (wasHeard) return false
  // never below `at`: a low floor doesn't bring compactions closer together than the first one
  const at = floor !== null && Number.isFinite(l.after) ? Math.max(l.at, floor + (l.after as number)) : l.at
  return isFinish && from(at)
}

async function check($: EngineInterface, p: Paths, a: Snap, mine: number, wasHeard: boolean) {
  if (paused()) return
  const b = await snap($, p)
  const [usage, l] = await Promise.all([$.session.usage().catch(() => null), limits($, p)])
  if (!usage) return
  const tokens = tokensOf(usage)
  if (measuring && seq === mine) {
    // the first turn after a compaction: its floor
    floor = startTokens === null ? tokens : Math.min(startTokens, tokens)
    measuring = false; startTokens = null
    keep($)
  }
  // a finishing point, unless a member's message arrived during the turn (it starts another); past `force`, any turn's end
  if (!shouldCompact(tokens, l, finished(a, b), wasHeard, floor)) return
  const q = await $.fs.read(p.queue).then(t => JSON.parse(t) as Queue).catch(() => null)
  // it rejects if another turn started meanwhile; the next finishing point tries again
  if (seq !== mine) return
  const ok = await $.session.compact({ instructions: instructions(b.work, q, p) }).then(() => true, () => false)
  // SessionStart's "compact" says so too; this covers a session whose hooks don't pass it on
  if (ok) { measuring = true; startTokens = null; keep($) }
}

/** The event only this part hears: a member's message arriving. */
export function registerCompact(on: On) {
  on('session.receive', async ($, e, next) => {
    if (!e.agentId && !heard) { heard = true; keep($) }
    return next(e)
  })
}
