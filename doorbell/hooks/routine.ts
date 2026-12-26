import type { EngineInterface, On } from 'claude-code'

import type { Bell } from '../../core/types'
import type { Paths } from './paths'

// The routine answers (T85): an answer that needs no judgement is acted on by the doorbell itself, with the harness's own
// commands, and the PM isn't woken; it hears on its next turn, in one digest line.
//
//   "Merge" on a merge decide (one with a recorded branch: its own, or its paired look's, whose "Good" comes in the same
//           batch; never a review send-back's, marked sendBack, T485), or "Good" on a look with a `branch` and no `for`      ringmaster merge <branch> <id> --expect …
//   "Good" on a non-study look with no `branch` and no `for`                         ringmaster answer <id> --expect Good
//   "Done" on a run item marked `"routine": true` (D-T85run)               ringmaster answer <id> --expect Done
//
// Exact words only (the board's buttons): notes ("Good: tighter rim"), Needs work, any other option, own words, a withdrawn
// answer, an id not on the queue, a paired look without its decide and a run item not marked routine all ring as before.
// So does an answer that carries images (T396): a bare "Good" with a screenshot says something the words don't.
//
// - An act waits in STATE/bell-pending.json until the PM is idle (no main-loop turn running), then runs; a restart runs
//   what was left there. Its answers are marked rung only once it has finished or rung.
// - Commands run by argument vector ($.process.run: no shell, so an answer's words never reach one), through the current
//   harness's bin/ringmaster (whose flock keeps a merge or answer by hand from overlapping), under core/timeout.mjs
//   (timeout(1) in node, T269), which kills the whole process group. --expect makes the command refuse when the
//   designer has changed the answer since.
// - A command that fails rings the PM with its last step and its stop line, the answer left for the PM.
// - An act that goes through rings the PM too (T128, D-routineWake), the digest line as its prompt, when the PM waits on
//   it: a release is at go (the designer said go: a version releasing in releases.json), or an item it went through on is marked
//   `"wake": true` (ringmaster ask, looks add, a run item). Any other stays quiet, in the digest only.

type Item = Record<string, unknown> & { id: string }
export type Queue = { decide?: Item[]; look?: Item[]; run?: Item[] }
/** `wake`: the ids it answers that are marked `"wake": true` (T128): the PM waits on them. */
export type Act =
  | { kind: 'merge'; branch: string; id: string; answers: [string, string][]; wake?: string[] }
  | { kind: 'clear'; id: string; answers: [string, string][]; wake?: string[] }

const str = (v: unknown) => (typeof v === 'string' ? v : '')
const list = (q: Queue, k: keyof Queue) => (Array.isArray(q[k]) ? (q[k] as Item[]).filter(i => typeof i?.id === 'string') : [])

export async function readRec<T>($: EngineInterface, f: string, empty: T): Promise<T> {
  try { return JSON.parse(await $.fs.read(f)) as T } catch { return empty }
}

/** The designer's registered keys (core/press-sign.mjs KEYS_FILE, T803); with no such file nothing is signed or checked. */
export const KEYS_FILE = '/etc/ringmaster/press-keys.json'
/** Whether a stat's rejection says the file isn't there. The engine rejects ENOENT; the tests' has no files at all and says so. */
export const noFile = (e: unknown) => /ENOENT|no such file|no implementation for fs\.stat/i.test(`${(e as { code?: unknown })?.code ?? ''} ${(e as { message?: unknown })?.message ?? e}`)
/** Why each of a poll's lines isn't the designer's own approval, '' for one that is, or that approves nothing (T803):
 *  `ringmaster press-check` says it, as a hooks module can't load core/press-sign.mjs. When it can't be asked, no answer
 *  is taken as signed: none is routine, and each rings saying so. */
export async function unsigned($: EngineInterface, p: Paths, bells: Bell[]): Promise<string[]> {
  const none = bells.map(() => ''), asked = (b: Bell) => (b.kind === 'answer' && !!b.text.trim()) || (b.kind === 'next' && !!(b.agent || b.model)) || b.kind === 'confirm'
  if (!bells.some(asked)) return none
  // only root can take the file away, and `ringmaster merge` and `answer` check again themselves. A stat that fails any
  // other way says nothing of the file, so the lines are asked about; so is a confirm, which can't be without a key
  const file = await $.fs.stat(KEYS_FILE).then(() => true, e => !noFile(e))
  if (!file && !bells.some(b => b.kind === 'confirm')) return none
  const lines = bells.filter(asked)
  let why: unknown
  try {
    const r = await $.process.run(['node', p.timeout, '-k', '5', '20', p.bin, 'press-check', JSON.stringify(lines)], { cwd: p.project, timeoutMs: 30_000 })
    if (r.exitCode === 0) why = JSON.parse(r.stdout)
  } catch { /* said below */ }
  const said = Array.isArray(why) && why.length === lines.length && why.every(w => typeof w === 'string') ? (why as string[]) : lines.map(() => "the check of the designer's signature didn't run")
  return bells.map(b => (asked(b) ? said[lines.indexOf(b)]! : ''))
}

/** The routine answers among a poll's bell lines, and the lines left to ring. */
export function routines(bells: Bell[], q: Queue): { acts: Act[]; rest: Bell[] } {
  const said = new Map<string, string>()
  // an answer with images (T396) is never routine: it stands as no word here, so it (and a pair it's in) rings
  for (const b of bells) if (b.kind === 'answer') said.set(b.id, b.images?.length ? '' : b.text.trim())
  const decides = list(q, 'decide'), looks = list(q, 'look'), runs = list(q, 'run')
  const acts: Act[] = [], done = new Set<string>()
  const wake = (...items: (Item | undefined)[]) => {
    const ids = items.flatMap(i => (i?.wake === true ? [i.id] : []))
    return ids.length ? { wake: ids } : {}
  }
  for (const [id, text] of said) {
    if (done.has(id)) continue
    const decide = decides.find(d => d.id === id), look = looks.find(l => l.id === id), run = runs.find(r => r.id === id)
    if (decide && text === 'Merge' && decide.sendBack !== true) { // a review send-back (T485) never merges, even on own words
      const pair = looks.find(l => l.for === id)
      if (pair && said.get(pair.id) !== 'Good') continue
      const branch = str(decide.branch) && str(decide.head) ? str(decide.branch) : pair && str(pair.branch) && str(pair.verifiedAt) ? str(pair.branch) : ''
      if (!branch) continue
      acts.push({ kind: 'merge', branch, id, answers: [...(pair ? [[pair.id, 'Good'] as [string, string]] : []), [id, text]], ...wake(pair, decide) })
      done.add(id); if (pair) done.add(pair.id)
    } else if (look && !look.for && look.study !== true && text === 'Good') {
      acts.push(str(look.branch) ? { kind: 'merge', branch: str(look.branch), id, answers: [[id, text]], ...wake(look) } : { kind: 'clear', id, answers: [[id, text]], ...wake(look) })
      done.add(id)
    } else if (run && text === 'Done' && run.routine === true && !/^(R-cut-|W-)/.test(id)) {
      acts.push({ kind: 'clear', id, answers: [[id, text]], ...wake(run) })
      done.add(id)
    }
  }
  return { acts, rest: bells.filter(b => !(b.kind === 'answer' && done.has(b.id))) }
}

// Records, read and written one at a time (the poll and the prompt.submit hook run interleaved).
let chain: Promise<unknown> = Promise.resolve()
function locked<T>(f: () => Promise<T>): Promise<T> {
  const r = chain.then(f, f)
  chain = r.catch(() => undefined)
  return r
}

const KEEP = 500
type Rung = Record<string, string>
/** Records answers as rung ([id, text]; an empty text, a withdrawal, forgets the id), with when (bell-rung-at.json). */
export function markRung($: EngineInterface, p: Paths, answers: [string, string][]) {
  if (!answers.length) return Promise.resolve()
  return locked(async () => {
    const rung = await readRec<Rung>($, p.rung, {}), at = await readRec<Rung>($, p.rungAt, {})
    const now = new Date(await $.clock.now()).toISOString()
    for (const [id, text] of answers) {
      delete rung[id]; delete at[id]
      if (text) { rung[id] = text; at[id] = now }
    }
    const keys = Object.keys(rung)
    for (const k of keys.slice(0, Math.max(0, keys.length - KEEP))) delete rung[k]
    for (const k of Object.keys(at)) if (!(k in rung)) delete at[k]
    await $.fs.write(p.rung, JSON.stringify(rung) + '\n')
    await $.fs.write(p.rungAt, JSON.stringify(at) + '\n')
  })
}

type Held = { act: Act; at: string }
/** Puts acts in bell-pending.json, to run once the PM is idle. */
export function holdActs($: EngineInterface, p: Paths, acts: Act[]) {
  if (!acts.length) return Promise.resolve()
  return locked(async () => {
    const at = new Date(await $.clock.now()).toISOString()
    const held = await readRec<Held[]>($, p.pending, [])
    await $.fs.write(p.pending, JSON.stringify([...(Array.isArray(held) ? held : []), ...acts.map(act => ({ act, at }))]) + '\n')
  })
}

/** A release at go (T128): the first version in releases.json not yet tagged, when the designer said go on it (ready
 *  with `go`); else ''. A version ready without go waits on the designer's Cut, maybe for days: it stays quiet. */
export async function releaseAtGo($: EngineInterface, p: Paths): Promise<string> {
  const plan = await readRec<{ version?: unknown; status?: unknown; go?: unknown }[]>($, p.releases, [])
  const v = (Array.isArray(plan) ? plan : []).find(x => x && x.status !== 'tagged')
  if (!v || v.status !== 'ready' || !v.go || typeof v.version !== 'string') return ''
  return `${v.version} is releasing (the designer said go)`
}

/** Runs every held act, oldest first, each taken off the list once it has finished or rung. Returns the ring lines: a
 *  command that stopped, and one line when an act the PM waits on went through (T128; the digest line follows it). */
export async function runPending($: EngineInterface, p: Paths): Promise<string[]> {
  const ring: string[] = [], waited: string[] = []
  let release: string | null = null
  for (;;) {
    const held = await locked(() => readRec<Held[]>($, p.pending, []))
    const next = Array.isArray(held) ? held[0] : undefined
    if (!next) break
    const r = await runAct($, p, next.act)
    if (r.digest) {
      await addDigest($, p, [r.digest])
      // an act held before T128's review may carry `wake: true`: every id it answered
      const w = next.act.wake as unknown
      const ids = Array.isArray(w) ? w.filter((x): x is string => typeof x === 'string') : w === true ? next.act.answers.map(([id]) => id) : []
      if (ids.length) waited.push(...ids)
      else release ??= await releaseAtGo($, p)
    }
    if (r.ring) ring.push(r.ring)
    await markRung($, p, next.act.answers)
    await locked(async () => {
      const now = await readRec<Held[]>($, p.pending, [])
      await $.fs.write(p.pending, JSON.stringify((Array.isArray(now) ? now : []).filter(h => JSON.stringify(h) !== JSON.stringify(next))) + '\n')
    })
  }
  const why = [...(waited.length ? [`you marked ${waited.join(', ')} as ${waited.length === 1 ? 'one' : 'ones'} you wait on`] : []), ...(release ? [release] : [])]
  if (why.length) ring.push(`The harness went through on a routine answer while you were idle; it rings you because ${why.join(', and ')}. What it did is below.`)
  return ring
}

const said = (a: Act) => a.answers.map(([id, t]) => `${id} ${t}`).join(', ')
const STEP = /^(guard|merge|answer|done|now|release|sync|rebase|close): /
export const MERGE_SECS = 280, ANSWER_SECS = 60

/** One act: its digest phrase when it went through, else the line to ring the PM with. */
export async function runAct($: EngineInterface, p: Paths, a: Act): Promise<{ digest?: string; ring?: string }> {
  const secs = a.kind === 'merge' ? MERGE_SECS : ANSWER_SECS
  const words = a.kind === 'merge'
    ? ['merge', a.branch, a.id, '--expect', a.answers[a.answers.length - 1]![1], ...(a.answers.length > 1 ? ['--look-expect', a.answers[0]![1]] : [])]
    : ['answer', a.id, '--expect', a.answers[0]![1]]
  const shown = a.kind === 'merge' ? `ringmaster merge ${a.branch} ${a.id}` : `ringmaster answer ${a.id}`
  let r: { exitCode: number; stdout: string; stderr: string }
  try { r = await $.process.run(['node', p.timeout, '-k', '10', String(secs), p.bin, ...words], { cwd: p.project, timeoutMs: (secs + 20) * 1000 }) }
  catch (e) { r = { exitCode: 124, stdout: '', stderr: e instanceof Error ? e.message : String(e) } }
  const outLines = r.stdout.split('\n').map(l => l.trim()).filter(Boolean)
  if (r.exitCode === 0) {
    if (a.kind === 'clear') return { digest: `cleared ${a.id} (${said(a)})` }
    // the landing queue (T517): the go queued it; it lands with the cards beside it once the whole suite passes
    if (a.kind === 'merge' && outLines.some(l => l.startsWith('queue: '))) return { digest: `queued ${a.branch} to land (${said(a)}): it lands on main by itself once the whole suite passes; a failure rings for a send-back` }
    // an idle member whose branch now conflicts hears only through the PM's SendMessage (merge names it)
    const idle = outLines.filter(l => l.startsWith('rebase: ') && l.includes('SendMessage')).map(l => l.slice(8))
    return { digest: `merged ${a.branch} (${said(a)})${idle.length ? `; ${idle.join('; ')}` : ''}` }
  }
  const errLines = r.stderr.split('\n').map(l => l.trim()).filter(Boolean)
  const timedOut = r.exitCode === 124 || r.exitCode === 137
  const stop = errLines.find(l => /stopped at|Error/.test(l)) ?? errLines[0] ?? ''
  const why = timedOut ? `timed out after ${secs} s (killed)${stop ? `: ${stop}` : ''}`
    : r.exitCode === 75 ? `waited 120 s for the merge lock (a merge or answer by hand still running?)`
    : `stopped: ${stop || `exit ${r.exitCode}`}`
  const last = outLines.filter(l => STEP.test(l)).pop()
  const ids = a.answers.map(([id]) => id).join(' and ')
  let advice: string
  if (a.kind === 'clear') advice = `Act on it, then clear ${ids} with ringmaster answer.`
  else if (outLines.some(l => /^merge: .* merged into main/.test(l))) advice = `The merge stands on main: finish the rest by hand (what merge didn't get to after "${last}").`
  else advice = `Nothing was merged: act on it, then merge again (${shown}) or clear ${ids} with ringmaster answer.`
  return { ring: `The designer answered ${said(a)}; the harness ran ${shown} and it ${why}${last && a.kind === 'merge' ? ` (last step: ${last})` : ''}. ${advice}` }
}

// The digest: what the harness did alone since the PM's last turn, in STATE/bell-digest.json ([{ id, text }]), so a
// restart keeps it. The PM's next turn carries it once: in the doorbell's own next prompt, or as context on any other
// prompt (typed, a member's message, a timer) through the prompt.submit hook below. A prompt claims the phrases it
// carries; they leave the file only once its submit has gone through (a failed one gives them back).
type Phrase = { id: string; text: string }
let serial = 0
const claimed = new Set<string>()
async function readDigest($: EngineInterface, p: Paths): Promise<Phrase[]> {
  const l = await readRec<unknown[]>($, p.digest, [])
  return (Array.isArray(l) ? l : []).flatMap((x, i) => typeof x === 'string' ? [{ id: `s${i}`, text: x }]
    : x && typeof (x as Phrase).text === 'string' && typeof (x as Phrase).id === 'string' ? [x as Phrase] : [])
}
export function addDigest($: EngineInterface, p: Paths, phrases: string[]) {
  if (!phrases.length) return Promise.resolve()
  return locked(async () => {
    const now = await $.clock.now()
    const l = [...(await readDigest($, p)), ...phrases.map(text => ({ id: `${now}-${++serial}`, text }))].slice(-50)
    await $.fs.write(p.digest, JSON.stringify(l) + '\n')
  })
}
export type Claim = { line: string; ids: string[] }
/** The digest line for one prompt ('' when nothing is unclaimed), its phrases claimed. */
export function claimDigest($: EngineInterface, p: Paths): Promise<Claim> {
  return locked(async () => {
    const l = (await readDigest($, p)).filter(x => !claimed.has(x.id))
    for (const x of l) claimed.add(x.id)
    return { line: l.length ? `The harness, since your last turn: ${l.map(x => x.text).join('; ')}.` : '', ids: l.map(x => x.id) }
  })
}
/** After the prompt's submit: its phrases leave the file (went through) or are given back (failed). */
export function settleDigest($: EngineInterface, p: Paths, c: Claim, ok: boolean) {
  if (!c.ids.length) return Promise.resolve()
  return locked(async () => {
    for (const id of c.ids) claimed.delete(id)
    if (!ok) return
    const gone = new Set(c.ids)
    await $.fs.write(p.digest, JSON.stringify((await readDigest($, p)).filter(x => !gone.has(x.id))) + '\n')
  })
}

let paths: Paths | null = null
export function setRoutinePaths(p: Paths | null) { paths = p }

export function registerRoutine(on: On) {
  // any prompt but this plugin's own (bell.ts puts the digest in those itself) and a slash command's
  on('prompt.submit', async ($, e, next) => {
    const p = paths
    if (!p || e.command) return next(e)
    const c = await claimDigest($, p).catch((): Claim => ({ line: '', ids: [] }))
    if (!c.line) return next(e)
    try {
      const r = await next({ ...e, context: [...(e.context ?? []), c.line] })
      await settleDigest($, p, c, !('drop' in r)).catch(() => undefined)
      return r
    } catch (err) {
      await settleDigest($, p, c, false).catch(() => undefined)
      throw err
    }
  })
}

// The check-in timer (T85): `ringmaster checkin --ring` at 4, 14, 24… past the hour, from the doorbell; it prints only
// when the delta has a done, a question, a blocker, a rebase, an alarm or an answer not rung, and only then is the PM
// woken. A failing check-in rings once, and again only after one has worked.
// A check-in asked for now (core/pr.mjs's checks watcher writes STATE/checkin-kick.json when a PR's checks end) runs on
// the first idle poll after its `at` changes, the timer's slots as they were. A kick already there at the start is old news.
const SLOT = 10 * 60_000, AT = 4 * 60_000
/** The next check-in time after `now` (ms). */
export const nextCheckin = (now: number) => Math.floor((now - AT) / SLOT) * SLOT + AT + SLOT
let due: number | null = null
/** The kick's `at` last seen ('' for none). */
let kicked = ''
async function kickAt($: EngineInterface, p: Paths): Promise<string> {
  const at = (await readRec<{ at?: unknown }>($, p.kick, {}))?.at
  return typeof at === 'string' ? at : ''
}
/** A failing check-in has rung: kept in $.state so a hot reload of the doorbell (T146) doesn't ring it again. */
let failing = false
const KEPT = { plugin: 'ringmaster-doorbell', key: 'routine' } as const
let saving: Promise<unknown> = Promise.resolve()
function setFailing($: EngineInterface, v: boolean) {
  if (failing === v) return
  failing = v
  saving = saving.then(() => $.state.set(KEPT, { failing: v })).catch(() => undefined)
}
/** Session start, once per load of the module (the first, or a hot reload): the variables as a fresh load has them, then
 *  the kept `failing`. The next check-in is recomputed (at most one slot later). Digest phrases claimed by a prompt in
 *  flight at the reload aren't kept: the old copy may never settle them, so at worst a phrase is carried twice. */
export async function routineResume($: EngineInterface) {
  // Only this copy's own writes are waited for (session.start raised again in one environment). A fresh copy's chain
  // is empty: an old copy's $.state.set still in flight isn't waited for, and one landing after the read below stands
  // in $.state but not in these variables, until this copy's next write replaces it.
  await saving
  due = null; kicked = ''; failing = false; claimed.clear()
  const { value } = await $.state.get(KEPT).catch(() => ({ value: undefined }))
  if (value) failing = value.failing
}
/** The check-in prompt when one is due and its delta rings, else ''. */
export async function checkinDue($: EngineInterface, p: Paths): Promise<string> {
  const now = await $.clock.now()
  const kick = await kickAt($, p)
  if (due === null) { due = nextCheckin(now); kicked = kick; return '' }
  if (now < due && kick === kicked) return ''
  // asked for early, the next slot stays as it was (nextCheckin(now) is `due` again)
  due = nextCheckin(now); kicked = kick
  let out = '', failed = ''
  try {
    const r = await $.process.run(['node', p.timeout, '-k', '5', '50', p.bin, 'checkin', '--ring'], { cwd: p.project, timeoutMs: 60_000 })
    if (r.exitCode === 0) out = r.stdout.trim()
    else failed = r.exitCode === 124 ? 'timed out after 50 s' : r.stderr.trim().split('\n')[0] || `exit ${r.exitCode}`
  } catch (e) { failed = e instanceof Error ? e.message : String(e) }
  if (failed) {
    if (failing) return ''
    setFailing($, true)
    return `The harness's check-in (ringmaster checkin --ring, every 10 minutes) failed: ${failed}. Run ringmaster checkin yourself to see what changed; this won't ring again until a check-in works.`
  }
  setFailing($, false)
  if (!out) return ''
  // its first line names what's new (T362), the prompt's own first line; the rest is what changed
  const lines = out.split('\n'), fresh = lines[0]!.startsWith('new: ') ? lines.shift()! : ''
  return `Check-in${fresh ? `, ${fresh}` : ''} (what changed since the last one that woke you):\n${lines.map(l => '- ' + l).join('\n')}`
}
