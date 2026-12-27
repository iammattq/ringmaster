import type { EngineInterface } from 'claude-code'

import type { Bell } from '../../core/types'
import { askBoard, nextQuestion, queueQuestions, TEXT, textLine } from './ask'
import type { Paths } from './paths'
import { pmIdle } from './compact'
import { addDigest, checkinDue, claimDigest, holdActs, markRung, readRec, routines, runPending, settleDigest, unsigned, type Queue } from './routine'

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
// - Except a card queued again soon after a cancel (T441): the designer's last press is Queue, so it rings, saying so,
//   and a cancel already undone by the time it rings reads as undone.
// - A member's question or blocker rings once the PM is idle, or with other lines that ring sooner (T1066): a prompt sent
//   mid-turn waits for the turn's end anyway, and by then the PM has often answered, as its check-in or inbox showed it.
//   One already answered goes in the digest, by the member's inbox (answered); any doubt there and it rings.
// - A plain card-chat note (T452, card-note) is the PM's copy of what went to the builder: a digest phrase, no wake. A
//   scope change rings (the PM updates the brief), and so does a note on a card whose done is in the PM's review (the
//   note came to the PM: Needs work from the card chat).
// - A question line (T49) never joins the others' prompt: each rings alone, as an /ask turn (ask.ts, askBoard), after
//   the poll's other lines, one at a time like every prompt here.

const short = (t: string) => '"' + (t.length > 70 ? t.slice(0, 69) + '…' : t) + '"'
/** The images a line carries, for the PM to open: a line "Images: /a.png, /b.png" after it (nothing when none). A screen
 *  recording rides in the same list (T229): it gets a line of its own, "Recording: /a.mov", with the command that cuts
 *  it into frames, which the PM runs to find the glitch's frames before briefing the fix. A long paste kept as a file
 *  (T654) gets its own line too, "Pasted text (…): /a.txt". */
/** A path quoted for the shell, so a copied command survives a space or a quote in it. */
const sh = (p: string) => `'${p.replace(/'/g, `'\\''`)}'`
const images = (b: { images?: unknown }) => {
  const l = Array.isArray(b.images) ? b.images.filter((i): i is string => typeof i === 'string') : []
  const recordings = l.filter(i => /\.(mp4|mov|webm)$/i.test(i)), texts = l.filter(i => TEXT.test(i))
  const stills = l.filter(i => !recordings.includes(i) && !texts.includes(i))
  return (stills.length ? `\nImages: ${stills.join(', ')}` : '')
    + recordings.map(r => `\nRecording: ${r} (cut it into frames and find the glitch's before briefing: ringmaster frames ${sh(r)})`).join('')
    + (texts.length ? `\n${textLine(texts)}` : '')
}
const whose = (w: string) => (w === 'PM' ? 'you (your queue)' : w)

/** What the PM needs to act on an answer without opening the files: the item's title and the PM's rec (decisions.json). */
export type ItemInfo = { title?: string; rec?: string; look?: boolean; studyLink?: string }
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
  const action = info?.studyLink !== undefined && /^Good(?:$|: )/.test(said)
    ? `Study ${info.studyLink}. Good alone authorizes no implementation. Read the full answer and images first. Check the queue and ledger for ${id}. Honor an explicit next step and reuse any existing decision. Otherwise ask once on the board with ringmaster ask (no branch) whether to make a task, save an idea or leave it there. Only the chosen step is authorized. Once posted or handled,`
    : 'Act on it, then'
  return `The designer answered ${id}${what ? ` (${what})` : ''} on the board: "${said}"${more}.${ended} ${action} clear it with ringmaster answer ${id}.${seen}`
}

/** The digest phrase for an alarm the designer answered "Not now" (T221): it doesn't wake the PM, it rides in the next
 *  digest line. 2 of v0.14.0's 93 PM turns were only these acks. */
export function dismissPhrase(id: string, text: string): string {
  return `the designer answered "Not now" to the alarm ${id} (${short(text)}), hidden until it clears and comes back: don't raise it till then`
}

type CardNote = Extract<Bell, { kind: 'card-note' }>
const went = (b: CardNote) => {
  const who = b.member ?? 'its builder'
  return b.delivered === 'sent' ? `sent it to ${who}` : b.delivered === 'held' ? `it is held for ${who} (the designer's Wake, or your next send-back on its branch, delivers it)` : b.delivered === 'card' ? 'it is kept on the card (no builder yet): put it in the brief' : 'it came to you'
}
/** Whether a card-chat note rings (T452): a scope change, or one sent to the PM; a plain note goes in the digest. */
export const cardNoteRings = (b: CardNote) => b.scope === true || b.delivered === 'pm'
/** The digest phrase for a plain card-chat note (T452). */
export function cardNotePhrase(b: CardNote): string {
  return `the designer sent a note in ${b.id}'s card chat (${went(b)}): ${short(b.text)}`
}
/** The ringing line for a card-chat note (T452): a scope change, or a note on work in the PM's review. */
function cardNoteLine(b: CardNote): string {
  if (b.delivered === 'pm') return `Needs work from the card chat: the designer sent a note on ${b.id}, whose done ${b.member ? `(${b.member}'s) ` : ''}is in your review: "${b.text.trim()}".${b.scope ? ' It changes the brief: update it.' : ''} Fold it into the review: send it back with ringmaster reply --back --why designer${b.member ? ` ${b.member}` : ''} "<what to fix>", or say why not.`
  return `The designer changed ${b.id}'s scope in its card chat and ${went(b)}: "${b.text.trim()}". Update the brief.`
}

/** Needs work on a study (T406): the study, its card and address, the round it goes back for, the designer's words, what
 *  to do, and the images on T396's "Images:" line. Nothing is on the queue for it, so nothing is cleared. */
function studyLine(b: Extract<Bell, { kind: 'study' }>): string {
  const card = b.card ? `${b.card}, ` : ''
  const redo = b.card ? `Resume ${b.card}'s member with --back --why designer if its conversation is recorded, else re-brief ${b.card}` : 'Brief the study\'s next round'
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
function nextPickNote(b: { agent?: 'claude' | 'agy' | 'codex'; model?: string; effort?: string }): string {
  const EFF: Record<string, string> = { low: 'Low', medium: 'Medium', high: 'High', xhigh: 'XHigh', max: 'Max' }
  const eff = b.effort ? (EFF[b.effort] ?? b.effort) : ''
  if (b.agent === 'codex') {
    // T645: a Codex member (core/codex-member.mjs); the label as the board's card face shows it
    const label = !b.model ? 'Codex' : `Codex · ${b.model === 'gpt-6.3-astra' ? 'Astra 6.3' : b.model}`
    const env = ['AGENT=codex', ...(b.model ? [`MODEL=${b.model}`] : []), ...(b.effort ? [`EFFORT=${b.effort}`] : [])].join(' ')
    return ` (${eff ? `${label} · ${eff}` : label} / ${env})`
  }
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

/** A bell line as handled() leaves it (T441): `again` on a cancel the designer has undone by the time it rings (its card
 *  queued again), and on a queued line for a card cancelled within CANCEL_MS; `took` when that card is taken. */
export type Line = Bell & { again?: boolean; took?: boolean; /** Why it isn't the designer's own approval (T803, routine.ts unsigned). */ unsigned?: string }

/** What the PM reads for an approval the designer didn't sign (T803): an agent could have written it. */
const unsignedLine = (b: Line & { unsigned: string }) => b.kind === 'answer'
  ? `An answer to ${b.id} came without the designer's signature: ${short(b.text)} (${b.unsigned}). Don't act on it: it isn't their approval. Post the question again for them to press on the board.`
  : b.kind === 'confirm' ? `A line says the designer confirmed approvals with their key (${short(b.text)}), but no touch of theirs is behind it (${b.unsigned}). Nothing was confirmed: don't act on it.`
  : `A card was queued with a worker pick the designer didn't sign (${b.unsigned}). Don't use the pick: ${short(b.kind === 'next' ? b.text : '')}.`

/** What the PM reads for one bell line. Never starts with an item id ("D12: …" would read as an answer typed in the box). */
export function lineFor(b: Line, items: Record<string, ItemInfo> = {}, agy: Set<string> | Map<string, string> = new Set()): string {
  const k = b as { kind: string; text?: unknown; id?: unknown }
  if (b.unsigned) return unsignedLine({ ...b, unsigned: b.unsigned })
  switch (b.kind) {
    case 'answer':
      return b.text.trim()
        ? answerLine(b.id, b.text, items[b.id], typeof b.withdrew === 'string' ? b.withdrew : undefined, b.images)
        : `The designer withdrew their answer to ${b.id} on the board.`
    case 'next': return b.again && b.id
      ? `The designer queued ${b.id} again after cancelling it: their last press is Queue. If you already took it, it stays taken; don't act on the earlier cancel. Queued${nextPickNote(b)}: ${b.text}${images(b)}`
      : 'Queued by the designer' + nextPickNote(b) + ': ' + b.text + images(b)
    case 'start': return 'Start todo: ' + b.text + images(b)
    case 'cancel': return b.again && b.id
      ? `The designer cancelled ${b.id} (${short(b.text)}) for ${whose(b.whose)} and then queued it again: it stands queued${b.took ? ' (you have taken it: it stays taken)' : ''}. Don't act on the cancel.`
      : `Designer cancelled ${short(b.text)} for ${whose(b.whose)}: it is back on their to-do list.`
    case 'edit': return `Designer edited their to-do ${b.id}: "${b.text.trim()}".${images(b)}`
    case 'member': {
      // the reply alone reaches the member (T965 refuses a second copy by SendMessage; T1036), and on Antigravity or Codex
      // (T645) resumes its run (T239)
      if (agy instanceof Map && agy.get(b.who) === 'codex') {
        return `${b.who} ${b.said === 'blocked' ? 'is blocked' : 'asks'}: "${b.text.trim()}". ringmaster reply ${b.who} "<answer>" resumes Codex. ringmaster reply --ack ${b.who} closes this without a run. If you already took the work, use ringmaster reply --end ${b.who} "<why>".`
      }
      const send = agy.has(b.who) ? ` (it runs on Antigravity: the reply alone resumes it)` : ' (it says if anything more is needed)'
      return b.said === 'blocked'
        ? `${b.who} is blocked: "${b.text.trim()}". Unblock them, then answer with ringmaster reply ${b.who} "<answer>"${send}.`
        : `${b.who} asks: "${b.text.trim()}". Answer with ringmaster reply ${b.who} "<answer>"${send}.`
    }
    case 'nudge': return `The designer nudged ${b.id}: start it next, as soon as a member is free, and post when it starts or why it can't yet.`
    case 'confirm': return `The designer confirmed with their key: ${b.text}. What was refused for want of a signature on them can go again.`
    case 'release-prep': return `The designer asked you to prep the next release from the board's warning (${short(b.text)}): ${b.version}, ${b.count} ${b.count === 1 ? 'feature or fix' : 'features and fixes'}. See ringmaster guide release. Run ringmaster release plan, then if needed ringmaster release ready <v> for the version, so it reads ready in the Flow map's Release details, where Release… is the designer's go; if it can't be readied yet, tell the designer why.`
    case 'release-go': return `The designer said go on ${b.version} from the board's release dialog (Release, confirmed): ${b.count} ${b.count === 1 ? 'feature or fix' : 'features and fixes'}${b.planned ? ` (planned as ${b.planned})` : ''}.${b.moved?.length ? ` ${b.moved.join(', ')} hadn't landed and moved on to ${b.to ?? 'the next version'}.` : ''} See ringmaster guide release. It is ready in the plan: run its tag command, then ringmaster release tagged ${b.version}; the dialog says Releasing until then.\n${b.command}`
    case 'deploy-go': return `The designer said deploy ${b.version} from the board (confirmed). See ringmaster guide release. Run its command (below): it deploys the tag from a worktree and marks ${b.version} deployed or deploy-failed itself. If it fails, tell the designer why.\n${b.command}`
    case 'worker-harness':
    case 'held-merge': return b.text.trim()
    case 'run-verify-failed': return `The designer's Done on a run item didn't check out: ${b.text.trim()}. The step most likely didn't happen: look, then ask again or do it another way.`
    case 'study': return studyLine(b)
    // Drop, Park, Proceed (T1028): what to do about it is in the words, codes and all, so none of them are cut
    case 'idea': if (typeof k.text === 'string' && k.text.trim()) return k.text.trim(); break
    case 'card-note': return cardNoteLine(b)
    case 'concept': return `The designer saved a concept from ${b.question} on the board, as knowledge/${b.slug}.md (${b.where}). Run ringmaster concept save ${b.project} ${b.slug}: it writes the text they saved (concepts.json, draft ${b.id})${b.where === 'public' ? ` on the branch knowledge/${b.slug}, opens its PR and merges it once the checks pass (one concept file: no suite, D-T508save). Save is their go to merge that one file: no merge ask. If it refuses, or leaves the merge for later, say so to the designer.` : ' and commits it. If it refuses, say so to the designer.'}`
    case 'dismiss': return `The designer answered "Not now" to the board's alarm ${b.id} (${short(b.text)}): it stays hidden for this down spell and shows again only if it clears and comes back. Don't raise it again until then.`
  }
  // a kind a newer board writes and this doorbell doesn't know: said plainly, never dropped
  const what = [typeof k.id === 'string' ? k.id : '', typeof k.text === 'string' ? short(k.text) : ''].filter(Boolean).join(' ')
  return `The designer did something on the board (${String(k.kind)}${what ? ': ' + what : ''}).`
}

/** How long a rung cancel makes its card's next "queued" line ring rather than go to the digest (T441). */
export const CANCEL_MS = 10 * 60_000
// The cards whose cancel this doorbell has rung, with when (T441). Module state only: a reload (a fresh load of the
// module) forgets them, and a re-queue after one then reads as it did before T441.
const cancelled = new Map<string, number>()

/** Whether the PM answered a member's question or blocker after it was asked (T1066), by the member's inbox (`text`, its
 *  JSON lines; core/report.sh writes the ask there just before the bell's line). An answer is what closes the ask on the
 *  board too (core/board/asks.mjs latestLine, which a hooks module can't load: test/t1066-pm-slips.test.ts holds the two
 *  together): not a harness notice nor a card-chat note. False, so it rings, whenever that isn't certain: no such ask,
 *  a broken line or a time missing, or more than one ask since the PM's last answer, as one answer may not be to both. */
export function answered(text: string, b: Extract<Bell, { kind: 'member' }>): boolean {
  type InboxLine = { at?: unknown; kind?: unknown; text?: unknown; notice?: unknown; cardNote?: unknown; by?: unknown } | null
  const lines = text.split('\n').filter(l => l.trim()).map((l): InboxLine => { try { return JSON.parse(l) as InboxLine } catch { return null } })
  const time = (l: InboxLine | undefined) => (typeof l?.at === 'string' ? Date.parse(l.at) : NaN), rang = Date.parse(b.at)
  const closes = (l: InboxLine) => l !== null && (l.kind === 'answer' || l.kind === 'ack') && !l.notice && !l.cardNote && l.by !== 'harness'
  const ask = lines.map(l => l?.kind === b.said && l?.text === b.text && time(l) <= rang).lastIndexOf(true)
  const answer = ask < 0 ? -1 : lines.findIndex((l, i) => i > ask && closes(l))
  if (answer < 0 || !(time(lines[answer]) > rang)) return false
  const since = lines.slice(lines.slice(0, ask).map(closes).lastIndexOf(true) + 1, answer)
  return since.every(l => Number.isFinite(time(l))) && since.filter(l => l?.kind === 'question' || l?.kind === 'blocked').length === 1
}

/** The lines among `bells` the PM has already dealt with by the time they would ring (T223: 4 of v0.15.0's 25 PM turns
 *  were empty wakes), each with its digest phrase: a release go for a version releases.json says is tagged (a second
 *  press), and a "queued" line for a card that is taken (taken.json), or held or given a category in next.json. The
 *  board queues a card with neither, so either means the PM got to it first (a category set on the board meanwhile
 *  reads the same; the phrase still tells the PM). A line with no card number rings as before.
 *  T1066: a member's question or blocker the PM has answered since (answered, by the member's inbox).
 *  T441: a card cancelled (a cancel line rung) within CANCEL_MS and queued again rings, marked `again`, whatever the PM
 *  did with it; a cancel whose card is back in next.json or taken.json by now rings marked `again` (undone). */
export async function handled($: EngineInterface, p: Paths, bells: Bell[]): Promise<{ rest: Line[]; phrases: string[] }> {
  const goes = bells.some(b => b.kind === 'release-go'), queued = bells.some(b => (b.kind === 'next' || b.kind === 'cancel') && b.id)
  const inboxes = new Map<string, string>()
  for (const b of bells) {
    if (b.kind === 'member' && /^[\w-]+$/.test(b.who) && !inboxes.has(b.who)) inboxes.set(b.who, await $.fs.read(`${p.inbox}/${b.who}.jsonl`).catch(() => ''))
  }
  if (!goes && !queued && !inboxes.size) return { rest: bells, phrases: [] }
  const now = await $.clock.now()
  for (const [id, t] of cancelled) if (now - t >= CANCEL_MS) cancelled.delete(id)
  const list = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : [])
  const tagged = new Set(goes ? list<{ version?: unknown; status?: unknown }>(await readRec($, p.releases, [])).filter(v => v?.status === 'tagged').map(v => v.version) : [])
  const next = queued ? list<{ id?: unknown; hold?: unknown; category?: unknown; categoryBy?: unknown }>(await readRec($, p.next, [])) : []
  const taken = new Set(queued ? list<{ id?: unknown }>(await readRec($, p.taken, [])).map(t => t?.id) : [])
  const rest: Line[] = [], phrases: string[] = []
  for (const b of bells) {
    if (b.kind === 'release-go' && tagged.has(b.version)) { phrases.push(`the designer said go on ${b.version} again, already tagged: nothing to do`); continue }
    if (b.kind === 'member' && answered(inboxes.get(b.who) ?? '', b)) {
      phrases.push(`${b.who} ${b.said === 'blocked' ? 'was blocked' : 'asked'} (${short(b.text)}), already answered: nothing to do`)
      continue
    }
    if (b.kind === 'cancel' && b.id) {
      cancelled.set(b.id, now)
      const took = taken.has(b.id)
      if (took || next.some(x => x?.id === b.id)) { rest.push({ ...b, again: true, took }); continue }
    }
    if (b.kind === 'next' && b.id && cancelled.has(b.id)) { rest.push({ ...b, again: true }); continue }
    if (b.kind === 'next' && b.id) {
      const card = next.find(x => x?.id === b.id)
      // a Make a study card (T406) is queued with its category (research), and a card the board queues (T465) with its
      // guess (categoryBy: 'board'): only the PM's own category, or the designer's later pick, says it saw it
      const how = taken.has(b.id) ? 'taken' : card?.hold ? 'held' : card?.category && card.categoryBy !== 'board' && !(b.study && card.category === 'research') ? 'classified' : ''
      if (how) { phrases.push(`the designer queued ${b.id} (${short(b.text)}), already ${how}`); continue }
    }
    rest.push(b)
  }
  return { rest, phrases }
}

/** The prompt for the lines read in one poll: one line as it is, several as a list. `extra`: lines of the harness's own
 *  (a routine answer's command that stopped, T85), after the bells'. */
export function promptFor(bells: Line[], items: Record<string, ItemInfo> = {}, extra: string[] = [], agy: Set<string> | Map<string, string> = new Set(), asks: string[] = []): string {
  // The rung record covers later polls. Collapse identical study deliveries within this poll too.
  const seen = new Set<string>()
  const lines = bells.flatMap(b => {
    if (b.kind === 'answer' && items[b.id]?.studyLink !== undefined && /^Good(?:$|: )/.test(b.text.trim())) {
      const key = JSON.stringify([b.id, b.text, b.images])
      if (seen.has(key)) return []
      seen.add(key)
    }
    return [lineFor(b, items, agy)]
  })
  lines.push(...extra)
  const head = bells.some(b => b.kind === 'member') ? 'New for you:' : 'The designer, on the board:'
  const list = (h: string, l: string[]) => (l.length <= 1 ? l[0] ?? '' : h + '\n' + l.map(x => '- ' + x.replace(/\n/g, '\n  ')).join('\n'))
  // the asker's asks (T444) are the asker's, not the designer's: never filed under the board's head, they come after it
  // on their own lines (several alone, as the PM's news)
  return [list(head, lines), list('New for you:', asks)].filter(Boolean).join('\n\n')
}

/** The bell lines in a chunk of complete lines. A line of a kind this doorbell doesn't know is kept (lineFor says it
 *  plainly); one that isn't a bell at all (no kind, or a broken line) is skipped. */
export function parse(chunk: string): Bell[] {
  const out: Bell[] = []
  for (const line of chunk.split('\n')) {
    if (!line.trim()) continue
    try {
      const b = JSON.parse(line) as Bell
      const known = ['answer', 'next', 'start', 'cancel', 'edit', 'dismiss', 'member', 'nudge', 'question', 'release-prep', 'release-go', 'deploy-go', 'worker-harness', 'held-merge', 'study', 'run-verify-failed', 'card-note', 'concept', 'confirm'].includes(b?.kind)
      const ok = b?.kind === 'member' ? typeof b.who === 'string' && typeof b.text === 'string'
        : b?.kind === 'study' ? typeof b.name === 'string' && typeof b.text === 'string' && typeof b.url === 'string'
        : b?.kind === 'concept' ? typeof b.slug === 'string' && typeof b.project === 'string' && typeof b.text === 'string'
        : (!['answer', 'edit', 'dismiss', 'nudge', 'question', 'run-verify-failed', 'card-note'].includes(b?.kind) || typeof (b as { id?: unknown }).id === 'string') && typeof (b as { text?: unknown }).text === 'string'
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
/** The members' lines read and not rung yet (T1066): they wait for the PM to be idle. Kept in the offset's own file, so
 *  the write that moves past a line keeps it, and a reload or a restart rings it. */
let held: Bell[] = []

/** The offset, and the lines held with it. */
async function load($: EngineInterface, p: Paths): Promise<number | null> {
  try {
    const rec = JSON.parse(await $.fs.read(p.offset)) as { offset?: number; held?: unknown }
    held = Array.isArray(rec.held) ? parse(rec.held.map(b => JSON.stringify(b)).join('\n')) : []
    const n = Number(rec.offset)
    return Number.isFinite(n) && n >= 0 ? n : null
  } catch { return null }
}
async function save($: EngineInterface, p: Paths, n: number) {
  await $.fs.write(p.offset, JSON.stringify({ offset: n, ...(held.length ? { held } : {}) }) + '\n')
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
// The asker's asks of the PM (T444, D-askerring): the asker (core/asker.mjs) appends {at, kind: "ask", id, thread, text}
// to asker-asks.jsonl and waits up to ASK_WAIT_MS for a {kind: "reply"} line. An open ask rings the PM on the doorbell's
// first poll with the PM idle, as a line of the harness's own, instead of waiting for the 10-minute check-in. A hooks
// module can't load core/asker.mjs (runtime-load.test.ts), so openAsks is read here the same way. Each ask rung is kept
// in the rung record (bell-rung.json) under askKey, "ask <id> <at>", with its text, so it rings once, across polls, a
// reload and a restart; the check-in (core/checkin.mjs) leaves out an ask it finds there.
/** core/asker.mjs ASK_WAIT_MS: an ask older than this is closed (the asker answered without it). */
export const ASK_WAIT_MS = 30 * 60_000
export type Ask = { at: string; kind: 'ask' | 'reply'; id: string; thread?: string; text: string }
/** An ask's key in the rung record (core/checkin.mjs reads the same key). */
export const askKey = (a: Pick<Ask, 'id' | 'at'>) => `ask ${a.id} ${a.at}`
/** The asks with no reply yet, oldest first (core/asker.mjs openAsks). */
export async function openAsks($: EngineInterface, p: Paths, now: number): Promise<Ask[]> {
  if (!p.asks) return []
  let text = ''
  try { text = await $.fs.read(p.asks) } catch { return [] }
  const all: Ask[] = []
  for (const l of text.split('\n')) {
    if (!l.trim()) continue
    try {
      const a = JSON.parse(l) as Ask
      if (a && typeof a.id === 'string' && typeof a.at === 'string' && typeof a.text === 'string') all.push(a)
    } catch { /* a broken line: skipped */ }
  }
  return all.filter(a => a.kind === 'ask' && now - Date.parse(a.at) < ASK_WAIT_MS
    && !all.some(r => r.kind === 'reply' && r.id === a.id && Date.parse(r.at) >= Date.parse(a.at)))
}
/** What the PM reads for an open ask: in plain words, never starting with the id. A card chat's ask (T451: its id is
 *  the card's) names the card; a board question's, the question. */
export function askLine(a: Ask): string {
  const what = /^Q\d+$/.test(a.id) ? `the designer's question ${a.id}` : `the designer's message in the chat on ${a.id}`
  const t = a.text.trim()
  return `The asker needs you to answer ${what}: ${t}${/[.?!]$/.test(t) ? '' : '.'} Reply with ringmaster reply asker ${a.id} "<answer>".`
}
/** The open asks not rung yet, as lines to ring, each marked rung (`keys`: unmarked again if the prompt is refused). */
export async function freshAsks($: EngineInterface, p: Paths): Promise<{ lines: string[]; keys: string[] }> {
  const open = await openAsks($, p, await $.clock.now())
  if (!open.length) return { lines: [], keys: [] }
  const rung = await readRec<Rung>($, p.rung, {})
  const fresh = open.filter(a => !(askKey(a) in rung) && a.text.trim())
  await markRung($, p, fresh.map(a => [askKey(a), a.text.trim()] as [string, string]))
  return { lines: fresh.map(askLine), keys: fresh.map(askKey) }
}

/** The title and rec of each queue item an answer names, and whether it's a look, from decisions.json (`q`). */
function itemsFor(q: Record<string, unknown>, bells: Bell[]): Record<string, ItemInfo> {
  const ids = new Set(bells.filter(b => b.kind === 'answer').map(b => (b as { id: string }).id))
  if (!ids.size) return {}
  const out: Record<string, ItemInfo> = {}
  for (const list of ['decide', 'look', 'run']) {
    for (const it of Array.isArray(q[list]) ? (q[list] as Record<string, unknown>[]) : []) {
      if (typeof it?.id !== 'string' || !ids.has(it.id)) continue
      const look = list === 'look'
      out[it.id] = {
        title: flat(it.title) || flat(it.q) || flat(it.what), rec: flat(it.rec), look,
        ...(look && it.study === true && !it.for ? { studyLink: flat(it.link) || it.id } : {}),
      }
    }
  }
  return out
}

/** The members whose last run is headless, on Antigravity or Codex (sessions.json's `last`, T235, T645), by agent;
 *  read only when a member line rings. */
async function agyMembers($: EngineInterface, p: Paths, bells: Bell[]): Promise<Map<string, string>> {
  if (!p.sessions || !bells.some(b => b.kind === 'member')) return new Map()
  const last = (await readRec<{ last?: Record<string, { agent?: unknown }> }>($, p.sessions, {})).last ?? {}
  return new Map(Object.keys(last).filter(k => last[k]?.agent === 'agy' || last[k]?.agent === 'codex').map(k => [k, String(last[k]?.agent)]))
}

/** Session start, once per load of the module (the first, or a hot reload, T146): the variables as a fresh load has
 *  them. The offset is read from its file again; the board questions waiting are ask.ts's, kept there. A prompt in flight
 *  at the reload (`out`) isn't kept: the old copy may never settle it, and a flag left set would stop the bell for good,
 *  so at worst one more prompt queues behind it. */
export function bellResume() { offset = null; out = false; busy = false; held = []; cancelled.clear() }

/** The complete lines written past the offset since the last look (the offset saved before anything rings), without the
 *  members': those join `held`. */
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
  const lines = parse(chunk)
  held.push(...lines.filter(b => b.kind === 'member'))
  await save($, p, offset)
  return lines.filter(b => b.kind !== 'member')
}

/** The members' lines that didn't go out after all, held again (T1066). A failed write leaves them in memory: the next
 *  poll rings them or writes them. */
async function giveBack($: EngineInterface, p: Paths, lines: Line[]) {
  const members = lines.filter(b => b.kind === 'member')
  if (!members.length || offset === null) return
  held.unshift(...members)
  await save($, p, offset).catch(() => undefined)
}

/** One look at bell.jsonl; at most one prompt goes out at a time. */
export async function pollBell($: EngineInterface, p: Paths) {
  if (busy || out) return
  busy = true
  let waking: Line[] = []
  try {
    const bells = await freshAnswers($, p, await readNew($, p))
    queueQuestions($, bells.flatMap(b => (b.kind === 'question' ? [{ id: b.id, text: b.text, ...(b.images?.length ? { images: b.images } : {}), tries: 1 }] : [])))
    // the routine answers (T85): held in bell-pending.json and acted on while the PM is idle, the PM told in the digest;
    // the rest are marked rung now and ring
    const queue = bells.some(b => b.kind === 'answer') ? await readRec<Record<string, unknown>>($, p.queue, {}) : {}
    // an approval the designer didn't sign (T803) is never routine: it rings, saying what it is
    const heard = bells.filter(b => b.kind !== 'question'), why = await unsigned($, p, heard)
    const { acts, rest } = routines(heard.filter((_, i) => !why[i]), queue as Queue)
    const left: Line[] = heard.flatMap((b, i) => (why[i] ? [{ ...b, unsigned: why[i] }] : rest.includes(b) ? [b] : []))
    await holdActs($, p, acts)
    await markRung($, p, left.flatMap(b => (b.kind === 'answer' ? [[b.id, b.text.trim()] as [string, string]] : [])))
    // an alarm's "Not now" (T221): the board has hidden it already, so it asks nothing of the PM: one digest phrase, no wake
    await addDigest($, p, left.flatMap(b => (b.kind === 'dismiss' ? [dismissPhrase(b.id, b.text)] : [])))
    // a plain card-chat note (T452): the PM's copy only, one digest phrase, no wake
    const quiet = (b: Bell) => b.kind === 'dismiss' || (b.kind === 'card-note' && !cardNoteRings(b))
    await addDigest($, p, left.flatMap(b => (b.kind === 'card-note' && !cardNoteRings(b) ? [cardNotePhrase(b)] : [])))
    // a line the PM has already dealt with (T223): a digest phrase, no wake
    const fresh = await handled($, p, left.filter(b => !quiet(b)))
    await addDigest($, p, fresh.phrases)
    waking = [...fresh.rest]
    // the members' lines held (T1066): once the PM is idle, or with what rings now
    if (held.length && (pmIdle() || waking.length)) {
      const members = await handled($, p, held), kept = held
      held = []
      // no offset: the bell resumed meanwhile, and the file still has them. When either write fails they wait for the
      // next poll, and what else rings now goes without them
      const saved = await (offset === null ? Promise.resolve() : save($, p, offset))
        .then(() => addDigest($, p, members.phrases)).then(() => true, () => false)
      if (saved) waking.unshift(...members.rest)
      else await giveBack($, p, kept)
    }
    // an open ask of the asker's (T444) rings here too, on the first idle poll: never mid-turn, as a routine act
    const ring = pmIdle() ? await runPending($, p) : []
    const asks = pmIdle() ? await freshAsks($, p) : { lines: [], keys: [] }
    // the check-in timer rings only when nothing else does this poll (it comes on a later one), and is worked out only
    // while the PM is idle (T362): mid-turn its stamps are the turn before's, so the item the PM was handling right then
    // rang the moment it stopped. A check-in due meanwhile runs on the first idle poll
    const prompt = promptFor(waking, itemsFor(queue, waking), ring, await agyMembers($, p, waking), asks.lines) || (pmIdle() ? await checkinDue($, p) : '')
    if (prompt) {
      const d = await claimDigest($, p)
      out = true
      // a refused prompt: its digest phrases and members' lines given back, and its asks unmarked, so they ring on a later
      // poll. The call rejects, or resolves with the reason as `drop` (a Stop stands, a hook's block)
      const refused = async () => { await Promise.all([settleDigest($, p, d, false), giveBack($, p, waking), markRung($, p, asks.keys.map(k => [k, ''] as [string, string]))]) }
      void $.prompt.submit({ text: d.line ? `${prompt}\n\n${d.line}` : prompt, asUser: true })
        .then(r => (r.drop === undefined ? settleDigest($, p, d, true) : refused()), refused)
        .finally(() => { out = false })
      return
    }
    const q = nextQuestion($, await $.clock.now())
    if (!q) return
    out = true
    void askBoard($, q).catch(() => undefined).finally(() => { out = false })
  } catch (err) {
    // a read or write failed before the prompt went out
    await giveBack($, p, waking)
    throw err
  } finally { busy = false }
}
