import type { EngineInterface } from 'claude-code'

import type { Bell } from '../../core/types'
import { askBoard, nextQuestion, queueQuestions } from './ask'
import type { Paths } from './paths'
import { pmIdle } from './compact'
import { addDigest, checkinDue, claimDigest, holdActs, markRung, readRec, routines, runPending, settleDigest, type Queue } from './routine'

// The doorbell: the board appends one JSON line to bell.jsonl for each thing the designer does that the PM must hear of,
// and a member's report.sh one for each question or blocker (core/types.d.ts, `Bell`). Once a second the doorbell reads the complete lines past its offset and wakes the PM with
// them in one prompt, `asUser`, as if the designer had typed it.
//
// - A plugin's prompt runs as a turn of its own once the session is idle; the call resolves only then (CO1a step 1). So
//   the poll never waits on it: one prompt is out at a time, and what the board writes meanwhile goes in the next one.
// - The offset is saved before the prompt goes out, so a line rings once, even across a reload or a PM restart (lines
//   written while the PM was off ring when it starts). The first start ever begins at the file's end.
// - An offset past the file's end (the board started a fresh file) reads from the start.
// - A line still being written (no newline yet) waits for the next poll.
// - An alarm's "Not now" (dismiss, T221) never wakes the PM: it goes in the digest, which the PM's next turn carries.
// - Nor does a line the PM has already dealt with (T223, handled): a release go for a version releases.json has tagged,
//   or a "queued" line for a card the PM has taken, held or classified by the time it would ring. Each goes in the digest.
// - A question line (T49) never joins the others' prompt: each rings alone, as an /ask turn (ask.ts, askBoard), after
//   the poll's other lines, one at a time like every prompt here.

const short = (t: string) => '"' + (t.length > 70 ? t.slice(0, 69) + '…' : t) + '"'
/** The images a line carries, for the PM to open: a line "Images: /a.png, /b.png" after it (nothing when none). A screen
 *  recording rides in the same list (T229): it gets a line of its own, "Recording: /a.mov", with the command that cuts
 *  it into frames, which the PM runs to find the glitch's frames before briefing the fix. */
/** A path quoted for the shell, so a copied command survives a space or a quote in it. */
const sh = (p: string) => `'${p.replace(/'/g, `'\\''`)}'`
const images = (b: { images?: unknown }) => {
  const l = Array.isArray(b.images) ? b.images.filter((i): i is string => typeof i === 'string') : []
  const recordings = l.filter(i => /\.(mp4|mov|webm)$/i.test(i)), stills = l.filter(i => !recordings.includes(i))
  return (stills.length ? `\nImages: ${stills.join(', ')}` : '')
    + recordings.map(r => `\nRecording: ${r} (cut it into frames and find the glitch's before briefing: ringmaster frames ${sh(r)})`).join('')
}
const whose = (w: string) => (w === 'PM' ? 'you (your queue)' : w)

/** What the PM needs to act on an answer without opening the files: the item's title and the PM's rec (decisions.json). */
export type ItemInfo = { title?: string; rec?: string; look?: boolean }
/** The longest an answer's line may run (its text, title and rec) before it is cut and the files are named. */
export const ANSWER_MAX = 400
const flat = (t: unknown) => (typeof t === 'string' ? t.replace(/\s+/g, ' ').trim() : '')

/** The answer line: the designer's words (their notes ride in the text, "Merge: after the switcher"), the item's title and
 *  the PM's rec, so the PM acts without reading decisions-answers.json and decisions.json; cut past ANSWER_MAX. The images
 *  sent with it (T396: the bell's `images`, absolute paths) follow on a line of their own, "Images: <path>, …", whole. */
function answerLine(id: string, text: string, info?: ItemInfo, withdrew?: string, sent?: unknown): string {
  const title = flat(info?.title), rec = flat(info?.rec)
  const about = [title && `"${title}"`, rec && `your rec: ${rec}`].filter(Boolean).join('; ')
  // an answer from before T396 (T382: a look's Needs work) has them as its text's last line: read the same. Only a look's
  // answer carried them: on any other, a last line reading "Images:" is the designer's own words
  const pics = info?.look ? /\nImages: ([^\n]+)$/.exec(text.trim()) : null
  const shots = images({ images: Array.isArray(sent) && sent.length ? sent : pics ? pics[1].split(', ') : [] })
  let said = (pics ? text.trim().slice(0, pics.index) : text).trim(), what = about
  const cut = said.length + what.length > ANSWER_MAX
  if (cut) {
    // the answer keeps the larger share; the title and rec what's left (at least 80 characters)
    what = what.length > Math.max(80, ANSWER_MAX - said.length) ? what.slice(0, Math.max(80, ANSWER_MAX - said.length) - 1) + '…' : what
    if (said.length + what.length > ANSWER_MAX) said = said.slice(0, Math.max(40, ANSWER_MAX - what.length) - 1) + '…'
  }
  const more = cut ? ` (cut: the whole answer is in decisions-answers.json, the item in decisions.json)` : ''
  // Needs work on a paired look ended the pair (T325): its decide came off the queue with it, so the PM doesn't ask it
  const ended = withdrew ? ` Its decide ${withdrew} was withdrawn with it (Needs work ends the pair): don't ask it again.` : ''
  const seen = shots ? ' Open the images below before acting on it.' + shots : ''
  return `The designer answered ${id}${what ? ` (${what})` : ''} on the board: "${said}"${more}.${ended} Act on it, then clear it with ringmaster answer ${id}.${seen}`
}

/** The digest phrase for an alarm the designer answered "Not now" (T221): it doesn't wake the PM, it rides in the next
 *  digest line. 2 of v0.14.0's 93 PM turns were only these acks. */
export function dismissPhrase(id: string, text: string): string {
  return `the designer answered "Not now" to the alarm ${id} (${short(text)}), hidden until it clears and comes back: don't raise it till then`
}

/** Needs work on a study (T406): the study, its card and address, the round it goes back for, the designer's words, what
 *  to do, and the images on T396's "Images:" line. Nothing is on the queue for it, so nothing is cleared. */
function studyLine(b: Extract<Bell, { kind: 'study' }>): string {
  const card = b.card ? `${b.card}, ` : ''
  const redo = b.card ? `Resume ${b.card}'s member with --back if its conversation is recorded, else re-brief ${b.card}` : 'Brief the study\'s next round'
  // a project study (T400) lives in its project's folder: the board copies it to the same address when opened, so
  // publishing it by hand would make a second copy
  const where = b.source
    ? `, and redo it in ${b.source} (the board republishes it at the same address when it's opened: don't run ringmaster previews publish)`
    : `, and republish it at the same address (ringmaster previews publish ${b.name} <folder>)`
  const shots = images(b)
  const seen = shots ? ' Open the images below before acting on it.' + shots : ''
  return `The designer sent the study "${b.title || b.name}" (${card}${b.url}) back for round ${b.round} on the board: "${b.text.trim()}". ${redo}${where}. Nothing to clear: it isn't on the queue.${seen}`
}

/** Formats a queued card's non-default agent/model/effort pick for the PM's bell line (T407, T408). */
function nextPickNote(b: { agent?: 'agy'; model?: string; effort?: string }): string {
  const EFF: Record<string, string> = { low: 'Low', medium: 'Medium', high: 'High', xhigh: 'XHigh', max: 'Max' }
  const eff = b.effort ? (EFF[b.effort] ?? b.effort) : ''
  if (b.agent === 'agy') {
    const label = !b.model || b.model === 'gemini-4-neon'
      ? 'Gemini'
      : b.model === 'gemini-pro-orchestrator-neon' ? 'Orchestrator (Neon)'
      : b.model === 'gemini-pro-orchestrator' ? 'Orchestrator (Carbon)'
      : b.model === 'gemini-pro-orchestrator-argon' ? 'Orchestrator (Argon)'
      : b.model.split('-').map(w => (w ? w[0].toUpperCase() + w.slice(1) : w)).join(' ')
    const desc = eff ? `${label} · ${eff}` : label
    const env = [
      'AGENT=agy',
      ...(b.model ? [`MODEL=${b.model}`] : []),
      ...(b.effort ? [`EFFORT=${b.effort}`] : []),
    ].join(' ')
    return ` (${desc} / ${env})`
  }
  if (!b.model && !b.effort) return ''
  const label = b.model
    ? (/^(opus|sonnet|haiku|fable)$/i.test(b.model) ? b.model[0].toUpperCase() + b.model.slice(1).toLowerCase() : b.model)
    : 'Claude'
  const desc = eff ? `${label} · ${eff}` : label
  const env = [
    ...(b.model ? [`MODEL=${b.model}`] : []),
    ...(b.effort ? [`EFFORT=${b.effort}`] : []),
  ].join(' ')
  return ` (${desc} / ${env})`
}

/** What the PM reads for one bell line. Never starts with an item id ("D12: …" would read as an answer typed in the box). */
export function lineFor(b: Bell, items: Record<string, ItemInfo> = {}, agy: Set<string> = new Set()): string {
  const k = b as { kind: string; text?: unknown; id?: unknown }
  switch (b.kind) {
    case 'answer':
      return b.text.trim()
        ? answerLine(b.id, b.text, items[b.id], typeof b.withdrew === 'string' ? b.withdrew : undefined, b.images)
        : `The designer withdrew their answer to ${b.id} on the board.`
    case 'next': return 'Queued by the designer' + nextPickNote(b) + ': ' + b.text + images(b)
    case 'start': return 'Start todo: ' + b.text + images(b)
    case 'cancel': return `Designer cancelled ${short(b.text)} for ${whose(b.whose)}: it is back on their to-do list.`
    case 'move': return b.list === 'todo'
      ? `Designer reordered their to-do list: ${short(b.text)} now sits ${b.how === 'up' ? 'above' : 'below'} ${short(b.other)}.`
      : `Designer moved ${short(b.text)} ${b.how === 'up' ? 'above' : 'below'} ${short(b.other)} for ${whose(b.whose)}.`
    case 'edit': return `Designer edited their to-do ${b.id}: "${b.text.trim()}".${images(b)}`
    case 'member': {
      // a member on Antigravity has no SendMessage: the reply alone resumes its run (T239)
      const send = agy.has(b.who) ? ' (it runs on Antigravity: the reply alone resumes it)' : ' and send it with SendMessage too'
      return b.said === 'blocked'
        ? `${b.who} is blocked: "${b.text.trim()}". Unblock them, then answer with ringmaster reply ${b.who} "<answer>"${send}.`
        : `${b.who} asks: "${b.text.trim()}". Answer with ringmaster reply ${b.who} "<answer>"${send}.`
    }
    case 'nudge': return `The designer nudged ${b.id}: start it next, as soon as a member is free, and post when it starts or why it can't yet.`
    case 'release-prep': return `The designer asked you to prep the next release from the board's warning (${short(b.text)}): ${b.version}, ${b.count} ${b.count === 1 ? 'feature or fix' : 'features and fixes'}. See ringmaster guide release. Run ringmaster release plan, then if needed ringmaster release ready <v> for the version, so "Cut <v>" lands in Your work with its notes; if it can't be readied yet, tell the designer why.`
    case 'release-go': return `The designer said go on ${b.version} from the board's release dialog (Release, confirmed): ${b.count} ${b.count === 1 ? 'feature or fix' : 'features and fixes'}${b.planned ? ` (planned as ${b.planned})` : ''}.${b.moved?.length ? ` ${b.moved.join(', ')} hadn't landed and moved on to ${b.to ?? 'the next version'}.` : ''} See ringmaster guide release. It is ready in the plan: run its tag command, then ringmaster release tagged ${b.version}; the dialog says Releasing until then.\n${b.command}`
    case 'deploy-go': return `The designer said deploy ${b.version} from the board (confirmed). See ringmaster guide release. Run its command (below): it deploys the tag from a worktree and marks ${b.version} deployed or deploy-failed itself. If it fails, tell the designer why.\n${b.command}`
    case 'held-merge': return b.text.trim()
    case 'study': return studyLine(b)
    case 'dismiss': return `The designer answered "Not now" to the board's alarm ${b.id} (${short(b.text)}): it stays hidden for this down spell and shows again only if it clears and comes back. Don't raise it again until then.`
  }
  // a kind a newer board writes and this doorbell doesn't know: said plainly, never dropped
  const what = [typeof k.id === 'string' ? k.id : '', typeof k.text === 'string' ? short(k.text) : ''].filter(Boolean).join(' ')
  return `The designer did something on the board (${String(k.kind)}${what ? ': ' + what : ''}).`
}

/** The lines among `bells` the PM has already dealt with by the time they would ring (T223: 4 of v0.15.0's 25 PM turns
 *  were empty wakes), each with its digest phrase: a release go for a version releases.json says is tagged (a second
 *  press), and a "queued" line for a card that is taken (taken.json), or held or given a category in next.json. The
 *  board queues a card with neither, so either means the PM got to it first (a category set on the board meanwhile
 *  reads the same; the phrase still tells the PM). A line with no card number rings as before. */
export async function handled($: EngineInterface, p: Paths, bells: Bell[]): Promise<{ rest: Bell[]; phrases: string[] }> {
  const goes = bells.some(b => b.kind === 'release-go'), queued = bells.some(b => b.kind === 'next' && b.id)
  if (!goes && !queued) return { rest: bells, phrases: [] }
  const list = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : [])
  const tagged = new Set(goes ? list<{ version?: unknown; status?: unknown }>(await readRec($, p.releases, [])).filter(v => v?.status === 'tagged').map(v => v.version) : [])
  const next = queued ? list<{ id?: unknown; hold?: unknown; category?: unknown }>(await readRec($, p.next, [])) : []
  const taken = new Set(queued ? list<{ id?: unknown }>(await readRec($, p.taken, [])).map(t => t?.id) : [])
  const rest: Bell[] = [], phrases: string[] = []
  for (const b of bells) {
    if (b.kind === 'release-go' && tagged.has(b.version)) { phrases.push(`the designer said go on ${b.version} again, already tagged: nothing to do`); continue }
    if (b.kind === 'next' && b.id) {
      const card = next.find(x => x?.id === b.id)
      // a Make a study card (T406) is queued with its category (research): only the PM's own category says it saw it
      const how = taken.has(b.id) ? 'taken' : card?.hold ? 'held' : card?.category && !(b.study && card.category === 'research') ? 'classified' : ''
      if (how) { phrases.push(`the designer queued ${b.id} (${short(b.text)}), already ${how}`); continue }
    }
    rest.push(b)
  }
  return { rest, phrases }
}

/** The prompt for the lines read in one poll: one line as it is, several as a list. `extra`: lines of the harness's own
 *  (a routine answer's command that stopped, T85), after the bells'. */
export function promptFor(bells: Bell[], items: Record<string, ItemInfo> = {}, extra: string[] = [], agy: Set<string> = new Set()): string {
  const lines = [...bells.map(b => lineFor(b, items, agy)), ...extra]
  if (lines.length <= 1) return lines[0] ?? ''
  const head = bells.some(b => b.kind === 'member') ? 'New for you:' : 'The designer, on the board:'
  return head + '\n' + lines.map(l => '- ' + l.replace(/\n/g, '\n  ')).join('\n')
}

/** The bell lines in a chunk of complete lines. A line of a kind this doorbell doesn't know is kept (lineFor says it
 *  plainly); one that isn't a bell at all (no kind, or a broken line) is skipped. */
export function parse(chunk: string): Bell[] {
  const out: Bell[] = []
  for (const line of chunk.split('\n')) {
    if (!line.trim()) continue
    try {
      const b = JSON.parse(line) as Bell
      const known = ['answer', 'next', 'start', 'cancel', 'move', 'edit', 'dismiss', 'member', 'nudge', 'question', 'release-prep', 'release-go', 'deploy-go', 'held-merge', 'study'].includes(b?.kind)
      const ok = b?.kind === 'member' ? typeof b.who === 'string' && typeof b.text === 'string'
        : b?.kind === 'study' ? typeof b.name === 'string' && typeof b.text === 'string' && typeof b.url === 'string'
        : (!['answer', 'edit', 'dismiss', 'nudge', 'question', 'release-prep'].includes(b?.kind) || typeof (b as { id?: unknown }).id === 'string') && typeof (b as { text?: unknown }).text === 'string'
      if (b && typeof b.kind === 'string' && (!known || ok)) out.push(b)
    } catch { /* a broken line: skipped, never rung */ }
  }
  return out
}

/** Bytes in a string, as the file counts them. */
const bytes = (s: string) => new TextEncoder().encode(s).length

/** Reads 4 MiB at most a poll; a longer backlog rings over several polls. */
const MAX = 4 << 20

// Module state: one PM per session.
let offset: number | null = null
let out = false
let busy = false

async function load($: EngineInterface, p: Paths): Promise<number | null> {
  try { const n = Number((JSON.parse(await $.fs.read(p.offset)) as { offset?: number }).offset); return Number.isFinite(n) && n >= 0 ? n : null } catch { return null }
}
async function save($: EngineInterface, p: Paths, n: number) {
  await $.fs.write(p.offset, JSON.stringify({ offset: n }) + '\n')
}

// Answers already handled (T65): the ids this doorbell has rung, with the text it rang (rung.json, its own), and the ids
// `ringmaster answer` has cleared (cleared.json, answer.mjs's). An answer rings once: never again with the same text,
// and never once its id is cleared. A changed answer (new text, not yet cleared) rings, as it is new to the PM. Each record
// keeps its newest KEEP ids. A routine answer (T85) waiting in bell-pending.json counts as handled too; it is marked rung
// only once its act has finished or rung (routine.ts). When each was rung is kept beside (rungAt), for the Stop guard.
type Rung = Record<string, string>
/** The answer lines not handled yet (nothing written). */
export async function freshAnswers($: EngineInterface, p: Paths, bells: Bell[]): Promise<Bell[]> {
  if (!bells.some(b => b.kind === 'answer')) return bells
  const rung = await readRec<Rung>($, p.rung, {})
  const cleared = new Set(await readRec<string[]>($, p.cleared, []))
  const pending = new Map<string, string>()
  for (const e of await readRec<{ act?: { answers?: [string, string][] } }[]>($, p.pending, [])) for (const [id, t] of e?.act?.answers ?? []) pending.set(id, t)
  return bells.filter(b => {
    if (b.kind !== 'answer') return true
    const text = b.text.trim()
    if (!text) return !cleared.has(b.id)
    return !(cleared.has(b.id) || rung[b.id] === text || pending.get(b.id) === text)
  })
}
/** The title and rec of each queue item an answer names, and whether it's a look, from decisions.json (`q`). */
function itemsFor(q: Record<string, unknown>, bells: Bell[]): Record<string, ItemInfo> {
  const ids = new Set(bells.filter(b => b.kind === 'answer').map(b => (b as { id: string }).id))
  if (!ids.size) return {}
  const out: Record<string, ItemInfo> = {}
  for (const list of ['decide', 'look', 'run']) {
    for (const it of Array.isArray(q[list]) ? (q[list] as Record<string, unknown>[]) : []) {
      if (typeof it?.id === 'string' && ids.has(it.id)) out[it.id] = { title: flat(it.title) || flat(it.q) || flat(it.what), rec: flat(it.rec), look: list === 'look' }
    }
  }
  return out
}

/** The members a member line names whose last run is on Antigravity (sessions.json's `last`, T235); read only when one rings. */
async function agyMembers($: EngineInterface, p: Paths, bells: Bell[]): Promise<Set<string>> {
  if (!p.sessions || !bells.some(b => b.kind === 'member')) return new Set()
  const last = (await readRec<{ last?: Record<string, { agent?: unknown }> }>($, p.sessions, {})).last ?? {}
  return new Set(Object.keys(last).filter(k => last[k]?.agent === 'agy'))
}

/** Session start, once per load of the module (the first, or a hot reload, T146): the variables as a fresh load has
 *  them. The offset is read from its file again; the board questions waiting are ask.ts's, kept there. A prompt in flight
 *  at the reload (`out`) isn't kept: the old copy may never settle it, and a flag left set would stop the bell for good,
 *  so at worst one more prompt queues behind it. */
export function bellResume() { offset = null; out = false; busy = false }

/** The complete lines written past the offset since the last look (the offset saved before anything rings). */
async function readNew($: EngineInterface, p: Paths): Promise<Bell[]> {
  const st = await $.fs.stat(p.bell).catch(() => null)
  const size = st && st.kind === 'file' ? st.size : 0
  if (offset === null) offset = await load($, p)
  if (offset === null) { offset = size; await save($, p, offset); return [] }
  if (offset > size) offset = 0
  if (offset === size) return []
  const text = await $.fs.read(p.bell, { offset, length: Math.min(size - offset, MAX) })
  const cut = text.lastIndexOf('\n')
  if (cut < 0) return []
  const chunk = text.slice(0, cut + 1)
  offset += bytes(chunk)
  await save($, p, offset)
  return parse(chunk)
}

/** One look at bell.jsonl; at most one prompt goes out at a time. */
export async function pollBell($: EngineInterface, p: Paths) {
  if (busy || out) return
  busy = true
  try {
    const bells = await freshAnswers($, p, await readNew($, p))
    queueQuestions($, bells.flatMap(b => (b.kind === 'question' ? [{ id: b.id, text: b.text, ...(b.images?.length ? { images: b.images } : {}), tries: 1 }] : [])))
    // the routine answers (T85): held in bell-pending.json and acted on while the PM is idle, the PM told in the digest;
    // the rest are marked rung now and ring
    const queue = bells.some(b => b.kind === 'answer') ? await readRec<Record<string, unknown>>($, p.queue, {}) : {}
    const { acts, rest: left } = routines(bells.filter(b => b.kind !== 'question'), queue as Queue)
    await holdActs($, p, acts)
    await markRung($, p, left.flatMap(b => (b.kind === 'answer' ? [[b.id, b.text.trim()] as [string, string]] : [])))
    // an alarm's "Not now" (T221): the board has hidden it already, so it asks nothing of the PM: one digest phrase, no wake
    await addDigest($, p, left.flatMap(b => (b.kind === 'dismiss' ? [dismissPhrase(b.id, b.text)] : [])))
    // a line the PM has already dealt with (T223): a digest phrase, no wake
    const { rest: waking, phrases } = await handled($, p, left.filter(b => b.kind !== 'dismiss'))
    await addDigest($, p, phrases)
    const ring = pmIdle() ? await runPending($, p) : []
    // the check-in timer rings only when nothing else does this poll (it comes on a later one), and is worked out only
    // while the PM is idle (T362): mid-turn its stamps are the turn before's, so the item the PM was handling right then
    // rang the moment it stopped. A check-in due meanwhile runs on the first idle poll
    const prompt = promptFor(waking, itemsFor(queue, waking), ring, await agyMembers($, p, waking)) || (pmIdle() ? await checkinDue($, p) : '')
    if (prompt) {
      const d = await claimDigest($, p)
      out = true
      void $.prompt.submit({ text: d.line ? `${prompt}\n\n${d.line}` : prompt, asUser: true })
        .then(() => settleDigest($, p, d, true), () => settleDigest($, p, d, false)).finally(() => { out = false })
      return
    }
    const q = nextQuestion($, await $.clock.now())
    if (!q) return
    out = true
    void askBoard($, q).catch(() => undefined).finally(() => { out = false })
  } finally { busy = false }
}
