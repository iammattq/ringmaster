import type { EngineInterface, On } from 'claude-code'

import type { BoardQuestion } from '../types'
import type { Paths } from './paths'

// /ask <question>: the designer's question, which must not turn into work (AQ1, D314).
// The command submits the question as the designer's own prompt behind a short frame, and for that one turn a
// `tool.call` guard denies whatever changes state. The guard lifts when the turn ends, however it ended.

export const FRAME = "Question from the designer. Answer it; don't act. If an action would follow, end with a one-line offer. If you offer the designer a choice, end instead with a line `Options:` and under it up to four lines `a. <option>`, `b. <option>`: the board shows them as lettered options the designer picks from. Keep other markup light.\n\n"

const DENY = (what: string) => `This is an /ask turn: a question, not a request, so nothing that changes state runs (${what}). Answer from what you can read; if an action would follow, offer it in one line.`

const WRITERS = new Set(['Edit', 'MultiEdit', 'Write', 'NotebookEdit', 'SendMessage', 'Task', 'TaskStop', 'CronCreate', 'CronDelete', 'ScheduleWakeup', 'EnterWorktree', 'ExitWorktree', 'RemoteTrigger'])
/** The sub-agents an /ask turn may start (T99: an Assess question delegates its research): the read-only kinds
 *  (core/tool-guard.mjs READ_ONLY's Explore, Plan and reviewer). Their own tool calls stay under this guard, the turn's
 *  (a subagent's `tool.call` reaches it with its `agentId`), and they run in the foreground (`agent.spawn` below), so
 *  the turn's final reply is the answer, not "I've started one", and none outlives the guard. The tool guard's cap
 *  (two at a time) still applies. */
export const ASK_AGENTS = new Set(['Explore', 'Plan', 'reviewer'])
const ARTIFACT_READS = new Set(['list', 'read', 'comments', 'status', 'read_db', 'list_assets', 'read_asset', 'list_files', 'read_file', 'list_types', 'describe_type', 'quickstart'])
const MCP_WRITES = /(create|update|delete|batch|send|write|trash|label|draft|respond|upload|spam|copy)/i
const GIT_READS = new Set(['log', 'show', 'diff', 'status', 'rev-parse', 'ls-files', 'blame', 'describe', 'shortlog', 'grep', 'cat-file', 'ls-tree', 'rev-list', 'merge-base', 'worktree-list'])
const WRITE_CMDS = /^(rm|rmdir|mv|cp|kill|pkill|killall|tee|dd|touch|mkdir|chmod|chown|ln|truncate|install|report\.sh)$/

/** One simple command of a Bash line: does it change state? Returns what it was, or null when it only reads. */
function writes(seg: string): string | null {
  const words = seg.trim().split(/\s+/).filter(Boolean)
  while (words[0] && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[0])) words.shift() // VAR=x prefixes
  while (words[0] === 'sudo' || words[0] === 'env' || words[0] === 'command') words.shift()
  const cmd = (words[0] ?? '').split('/').pop() ?? ''
  if (!cmd) return null
  if (cmd === 'git') {
    const sub = words.slice(1).find(w => !w.startsWith('-'))
    if (sub === 'branch' || sub === 'remote' || sub === 'tag' || sub === 'worktree') return words.slice(1).some(w => /^(add|remove|prune|move|-[dDmMcCf]|--delete|--move|--force)$/.test(w)) || (sub === 'tag' && words.length > 2) ? `git ${sub}` : null
    return sub && !GIT_READS.has(sub) ? `git ${sub}` : null
  }
  if (cmd === 'ringmaster') {
    const [a, b] = words.slice(1)
    if (a === 'guide') return null
    return a === 'sessions' && b === 'list' ? null : `ringmaster ${a ?? ''}`.trim()
  }
  if (cmd === 'sed' && words.some(w => /^-[A-Za-z]*i/.test(w) || w.startsWith('--in-place'))) return 'sed -i'
  if (WRITE_CMDS.test(cmd)) return cmd
  return null
}

// A copy of core/tool-guard.mjs commandText and its helpers (a plugin imports no harness code at runtime): keep the two alike.
/** A shell's name, and a shell's flags before `-c` (short, long, `-o pipefail`). */
const SHELL = String.raw`(\S*\/)?(bash|sh|zsh|dash|ksh)`
const FLAGS = String.raw`(\s+([-+][oO]\s+\S+|--[\w-]+|-[a-zA-Z]+))*`
/** A shell that runs the quoted script after it: `bash -c '…'` (`-lc`, `--login -c`, `-o pipefail -c`, `-c -- '…'`), or `eval '…'`. */
const RUNS_SCRIPT = new RegExp(String.raw`(^|[\s;&|(])(${SHELL}${FLAGS}\s+-[a-zA-Z]*c(\s+--)?|eval)\s*$`)
const SHELL_WORD = new RegExp(String.raw`^${SHELL}$`)
/** Commands that run the command after them (with their own flags: `sudo -u x`, `nice -n 5`, `xargs -I{}`). */
const PREFIXES = /^(\S*\/)?(sudo|doas|env|nice|ionice|nohup|time|timeout|stdbuf|command|exec|xargs)$/
/** A prefix flag that takes the next word (`-u x`, `-Hu x`, `--signal KILL`); not `-r`, `-0` or `--x=y`. */
const PREFIX_ARG = /^(-[a-zA-Z]*[ugnIkLPdaCDsUoeiE]|--(user|group|signal|kill-after|chdir|adjustment|max-args|max-lines|max-chars|max-procs|replace|delimiter|arg-file|unset|split-string|class))$/
/** Does a flag of this prefix (its name) take the next word? sudo's own -p -h -r -t -T only after sudo (xargs -r takes
 *  none); after stdbuf, not an attached argument (`-oL`; `env -iC /tmp` and `xargs -oI {}` still take one). */
const takesArg = (f: string, prefix: string) =>
  !(prefix === 'stdbuf' && /^-[ioe][A-Z0-9]+$/.test(f)) && (PREFIX_ARG.test(f) || (/^(sudo|doas)$/.test(prefix) && /^-[a-zA-Z]*[phrtT]$/.test(f)))

/**
 * Does this one command run a shell that reads its script from stdin (a pipe, a heredoc, a here-string)? A shell, after
 * any `X=y` and prefixes, whose flags carry no `-…c` (`bash`, `sh -s -- x`, `bash 2>&1`, `sudo -u x bash`); under
 * `xargs` a shell always counts, since xargs hands it stdin's words (`xargs sh -c`).
 */
function readsStdin(cmd: string): boolean {
  const w = cmd.trim().split(/\s+/).filter(Boolean)
  let k = 0
  let prefixed = false
  let xargs = false
  let prefix = ''
  while (k < w.length && /^[A-Za-z_]\w*=/.test(w[k])) k++
  for (; k < w.length && !SHELL_WORD.test(w[k]); k++) {
    if (PREFIXES.test(w[k])) {
      prefixed = true
      xargs ||= /xargs$/.test(w[k])
      prefix = w[k].split('/').pop() ?? ''
      continue
    }
    // a prefix's flags and their arguments (`-u x`, `-n 5`, `-I {}`), `timeout 600`, `env X=y`
    if (prefixed && (/^-|^[\d.]+[smhd]?$|^[A-Za-z_]\w*=/.test(w[k]) || takesArg(w[k - 1], prefix))) continue
    return false
  }
  if (k >= w.length) return false
  if (xargs) return true
  const rest = w.slice(k + 1)
  const end = rest.indexOf('--')
  return !(end < 0 ? rest : rest.slice(0, end)).some(x => /^-[a-zA-Z]*c[a-zA-Z]*$/.test(x))
}

/** Where the bracket opened at s[i] (its `(`) closes: the index after it. Quoted text inside is skipped (`$(echo ")")`). */
function closing(s: string, i: number): number {
  let depth = 0
  let k = i
  while (k < s.length) {
    const c = s[k]
    if (c === '\\') {
      k += 2
      continue
    }
    if (c === "'") {
      const e = s.indexOf("'", k + 1)
      k = e < 0 ? s.length : e + 1
      continue
    }
    if (c === '"') {
      k++
      while (k < s.length && s[k] !== '"') k += s[k] === '\\' ? 2 : 1
      k++
      continue
    }
    if (c === '(') depth++
    else if (c === ')') depth--
    k++
    if (depth === 0) break
  }
  return Math.min(k, s.length)
}

/**
 * The commands a shell line runs, without the text it only carries (T120: "tests" in a brief's heredoc, `grep vitest`'s
 * pattern and the `=>` of a `node -e` script were read as commands). A heredoc's body goes, and each quoted string
 * becomes the one word `Q`; what a shell would run stays, split off with `;`: a script a shell runs (`bash -c '…'`,
 * `eval "…"`), one a shell reads (a heredoc or here-string into `bash`, or quoted text, a heredoc or echo's words piped
 * into `| bash`), and a `$(…)` or backquote, quoted or not. Arithmetic `$((…))` is one word; line continuations join and
 * comments go; a heredoc's operator stays as the word `<<H`.
 */
export function commandText(command: string): string {
  const s = String(command ?? '')
  let out = ''
  let i = 0
  let docs: { strip: boolean; tag: string; shell: boolean }[] = []
  const segment = () => out.slice(Math.max(...[';', '&', '|', '\n', '('].map(c => out.lastIndexOf(c))) + 1)
  const script = (body: string) => ` ; ${commandText(body)} ; `
  // a later command of this pipeline, from `from` on, is a shell reading stdin: quoted text hidden first (`-m "see | bash"`),
  // `|&` a pipe too, and a `|` ending a line goes on to the next
  const piped = (from: number) => s.slice(from).replace(/\\.|'[^']*'|"(\\.|[^"\\])*"/g, 'Q').replace(/\|&?[ \t]*\n/g, '| ').split('\n')[0]
    .split(/;|&&|\|\|/)[0].split(/\|&?/).slice(1).some(p => readsStdin(p.split(/[)&<>]/)[0]))
  // quoted text at `from` (just past it) is a script: after `bash -c`/`eval`, a here-string into a shell, or piped into one
  const run = (from: number) => RUNS_SCRIPT.test(out) || (/<<<\s*$/.test(out) && readsStdin(segment().replace(/<<<\s*$/, ''))) || piped(from)
  while (i < s.length) {
    const c = s[i]
    if (c === '\\') {
      out += s[i + 1] === '\n' ? ' ' : s.slice(i, i + 2)
      i += 2
      continue
    }
    if (c === '#' && (i === 0 || /\s|[;&|(]/.test(s[i - 1]))) {
      while (i < s.length && s[i] !== '\n') i++
      continue
    }
    if (c === '\n' && docs.length) {
      out += '\n'
      i++
      for (const d of docs) {
        const body: string[] = []
        while (i < s.length) {
          let e = s.indexOf('\n', i)
          if (e < 0) e = s.length
          const line = s.slice(i, e)
          i = e + 1
          if ((d.strip ? line.replace(/^\t+/, '') : line) === d.tag) break
          body.push(line)
        }
        if (d.shell) out += commandText(body.join('\n')) + '\n'
      }
      docs = []
      continue
    }
    if (s.startsWith('$((', i)) {
      out += 'Q'
      i = closing(s, i + 1)
      continue
    }
    if (s.startsWith('$(', i)) {
      const k = closing(s, i + 1)
      out += 'Q' + script(s.slice(i + 2, k - 1))
      i = k
      continue
    }
    if (c === '`') {
      let k = s.indexOf('`', i + 1)
      if (k < 0) k = s.length
      out += 'Q' + script(s.slice(i + 1, k))
      i = k + 1
      continue
    }
    if (c === '<' && s[i + 1] === '<' && s[i + 2] !== '<' && s[i - 1] !== '<') {
      const m = /^<<(-?)\s*(?:'([^']*)'|"([^"]*)"|\\?([A-Za-z_][\w.-]*))/.exec(s.slice(i))
      if (m) {
        docs.push({ strip: !!m[1], tag: m[2] ?? m[3] ?? m[4], shell: readsStdin(segment()) || piped(i + m[0].length) })
        out += ' <<H '
        i += m[0].length
        continue
      }
    }
    // a pipe into a shell runs echo's or printf's words (`echo cd board | bash`)
    if (c === '|' && s[i + 1] !== '|' && s[i - 1] !== '|' && piped(i)) {
      const m = /^\s*(echo|printf)\b([\s\S]*)$/.exec(segment())
      if (m) out += script(m[2])
    }
    if (c === "'") {
      let e = s.indexOf("'", i + 1)
      if (e < 0) e = s.length
      out += run(e + 1) ? script(s.slice(i + 1, e)) : 'Q'
      i = e + 1
      continue
    }
    if (c === '"') {
      let j = i + 1
      let body = ''
      const subs: string[] = []
      while (j < s.length && s[j] !== '"') {
        if (s[j] === '\\') {
          body += s[j + 1] ?? ''
          j += 2
          continue
        }
        if (s.startsWith('$((', j)) {
          const k = closing(s, j + 1)
          body += s.slice(j, k)
          j = k
          continue
        }
        if (s[j] === '$' && s[j + 1] === '(') {
          const k = closing(s, j + 1)
          subs.push(s.slice(j + 2, k - 1))
          body += s.slice(j, k)
          j = k
          continue
        }
        if (s[j] === '`') {
          let k = s.indexOf('`', j + 1)
          if (k < 0) k = s.length
          subs.push(s.slice(j + 1, k))
          body += s.slice(j, k + 1)
          j = k + 1
          continue
        }
        body += s[j++]
      }
      out += run(j + 1) ? script(body) : 'Q' + subs.map(script).join('')
      i = j + 1
      continue
    }
    out += c
    i++
  }
  return out
}

/** Why a Bash line is denied in an /ask turn, or null when it only reads. Judged on the commands it runs (commandText):
 *  a `>` in quoted text or a heredoc's body is no redirection. */
export function bashWrites(command: string): string | null {
  const line = commandText(command)
  // a redirection into a file; `2>&1`, `>&2` and `> /dev/null` are not
  const bare = line.replace(/\d*>&\d*-?/g, '').replace(/&?>>?\s*\/dev\/null/g, '').replace(/\d*>>?\s*\/dev\/null/g, '')
  if (/>/.test(bare.replace(/<\(.*?\)/g, ''))) return 'redirection into a file'
  for (const seg of line.split(/\|\||&&|;|\||&|\n|\$\(|`|\(|\)/)) {
    const w = writes(seg)
    if (w) return w
  }
  return null
}

/** The refusal for one tool call during an /ask turn, or null when the call only reads. */
export function askDenies(e: { tool: string; [k: string]: unknown }): string | null {
  if (WRITERS.has(e.tool)) return DENY(e.tool)
  if (e.tool === 'Agent') {
    const type = typeof e.subagent_type === 'string' ? e.subagent_type : ''
    if (!ASK_AGENTS.has(type)) return DENY(`Agent ${type || 'with no subagent_type'}; only a read-only one: ${[...ASK_AGENTS].join(', ')}`)
    if (e.isolation) return DENY(`Agent with isolation ${String(e.isolation)}`)
    return e.run_in_background === true ? DENY('Agent in the background; run it in the foreground') : null
  }
  if (e.tool === 'Artifact') {
    const action = typeof e.action === 'string' ? e.action : 'publish'
    return ARTIFACT_READS.has(action) ? null : DENY(`Artifact ${action}`)
  }
  if (e.tool === 'Bash') {
    const w = bashWrites(String(e.command ?? ''))
    return w ? DENY(w) : null
  }
  if (e.tool.startsWith('mcp__') && MCP_WRITES.test(e.tool.split('__').pop() ?? '')) return DENY(e.tool)
  return null
}

// Module state: `armed` from the command until its turn starts, `active` through that turn. A board question (T49) is
// `boardArmed` from its prompt until a turn starts with its text, then `board` through that turn. All four outlive a hot
// reload of the doorbell (T146): written through to $.state, read back at session start (askResume), so a sync's reload
// during an /ask turn neither lifts the read-only guard nor loses where the board question's answer goes.
let armed = false
let active = false
/** A question from the board (the contract's type, as $.state keeps it). */
export type { BoardQuestion }
let boardArmed: BoardQuestion | null = null
let board: BoardQuestion | null = null
/** The board questions waiting to ring (bell.ts rings them), oldest first; a re-ring waits for its `due`. */
let asks: BoardQuestion[] = []
/** A board question's answer as its turn first stopped with it (T202): a Stop hook's send-back runs the turn on, and
 *  the reply to it (to a stale board, say) is not the answer. Only the PM guard's send-back for the answer's topic
 *  (T198) asks for the answer again, so the reply to that one takes its place. */
let said: string | null = null
let retopic = false
/** The PM guard's topic send-back opens with this (core/pm-guard.mjs, the /ask turn's one check). */
export const TOPIC_SENDBACK = 'PM guard: Your answer brings in'

const KEPT = { plugin: 'ringmaster-doorbell', key: 'ask' } as const
let saving: Promise<unknown> = Promise.resolve()
/** Writes the four to $.state, in order, as they stand when the write goes out. */
function keep($: EngineInterface) {
  saving = saving.then(() => $.state.set(KEPT, { armed, active, boardArmed, board, asks, said, retopic })).catch(() => undefined)
}
/** Session start, once per load of the module (the first, or a hot reload): fresh variables, then what was kept. */
export async function askResume($: EngineInterface) {
  // Only this copy's own writes are waited for (session.start raised again in one environment). A fresh copy's chain
  // is empty: an old copy's $.state.set still in flight isn't waited for, and one landing after the read below stands
  // in $.state but not in these variables, until this copy's next write replaces it.
  await saving
  armed = false; active = false; boardArmed = null; board = null; asks = []; said = null; retopic = false
  const { value } = await $.state.get(KEPT).catch(() => ({ value: undefined }))
  if (!value) return
  ;({ armed, active, boardArmed, board, asks } = value)
  said = value.said ?? null; retopic = value.retopic ?? false
}

/** Board questions to ring, after those waiting. */
export function queueQuestions($: EngineInterface, qs: BoardQuestion[]) {
  if (!qs.length) return
  asks.push(...qs)
  keep($)
}
/** The oldest question that may ring at `now` (a re-ring waits for its `due`), taken off the queue; null when none. */
export function nextQuestion($: EngineInterface, now: number): BoardQuestion | null {
  const i = asks.findIndex(a => !a.due || a.due <= now)
  if (i < 0) return null
  const [{ due: _, ...q }] = asks.splice(i, 1) as [BoardQuestion]
  keep($)
  return q
}

/** A long paste the designer sent as a file (T654): a stored .txt or .md, riding in a line's images. */
export const TEXT = /\.(txt|md)$/i
/** The line naming pasted texts (T654): the PM reads each whole, as part of the designer's words. */
export const textLine = (texts: string[]) => `Pasted text (the designer's words, read it whole): ${texts.join(', ')}`

/** The prompt an /ask turn starts with: the frame, then the question as asked; a board question's images (T80) after
 *  it, a line "Images: /a.png, /b.png" as the bell's lines name an idea's, for the PM to read; its pasted texts (T654)
 *  on a line of their own. */
export const askPrompt = (q: string, images: string[] = []) => {
  const texts = images.filter(i => TEXT.test(i)), stills = images.filter(i => !TEXT.test(i))
  return FRAME + q + (stills.length ? `\n\nImages: ${stills.join(', ')}` : '') + (texts.length ? `\n\n${textLine(texts)}` : '')
}

/** A board question rings as an /ask turn: the same frame, and the guard is on for the turn that starts with it. The
 *  prompt resolves once its turn runs (as the bell's do). */
export function askBoard($: EngineInterface, q: BoardQuestion) {
  boardArmed = q
  keep($)
  return $.prompt.submit({ text: askPrompt(q.text, q.images), asUser: true })
}

/** Session start: /ask is in the command list of a PM session. */
export async function askRegister($: EngineInterface) {
  // never let a refused registration take the doorbell's own session start down with it
  try {
    if ((await $.env.get('RINGMASTER_PM')) === '1') await $.command.register({ name: 'ask', description: "Ask a question; the PM answers and doesn't act" })
  } catch { /* /ask is missing; the bell and the compaction are not */ }
}

/** A main-loop turn starts: the one /ask armed is the guarded one; a board question's turn is the one that starts with
 *  its prompt (a turn typed in the terminal meanwhile is not it). */
export function askTurnStarted($: EngineInterface, text?: string) {
  if (boardArmed && (typeof text !== 'string' || text.includes(askPrompt(boardArmed.text, boardArmed.images)))) { board = boardArmed; boardArmed = null; active = true; keep($); return }
  if (armed) { armed = false; active = true; keep($) }
}

/** Where a board question's answer goes: set at session start. */
let answers: { path: string } | null = null
export function setAnswers(p: Paths | null) {
  answers = p ? { path: p.questionAnswers } : null
}
/** A turn left a board question unanswered (interrupted, an error, no text): it rings once more, a minute on. */
export const RERING_MS = 60_000

/**
 * A main-loop turn ends, however it ended (answer, interrupt, error): the guard lifts. A board question's turn that
 * answered saves its final reply text as the question's answer, with the session's id (question-answers.json, the doorbell's own file; the
 * turn itself can't write it, the guard denies that); any other end leaves the question waiting and rings it once more.
 */
export async function askTurnEnded($: EngineInterface, e: { reason?: string; answer?: string } = {}) {
  const q = board, first = said
  if (armed || active || board || said !== null) { armed = false; active = false; board = null; said = null; retopic = false; keep($) }
  if (!q || !answers) return
  const text = (first ?? e.answer ?? '').trim()
  if (e.reason === 'answer' && text) {
    let all: Record<string, unknown> = {}
    try { const v = JSON.parse(await $.fs.read(answers.path)); if (v && typeof v === 'object' && !Array.isArray(v)) all = v } catch { /* none yet */ }
    // the answering session (T281): a Respond sends the PM only the response while this session, uncompacted, hears it
    const session = await $.session.id().catch(() => '')
    all[q.id] = { at: new Date(await $.clock.now()).toISOString(), text, ...(session ? { session } : {}) }
    await $.fs.write(answers.path, JSON.stringify(all, null, 2) + '\n')
    return
  }
  // queued now with the time it may ring, so a hot reload in the minute between keeps it (T146)
  if (q.tries < 2) queueQuestions($, [{ ...q, tries: q.tries + 1, due: (await $.clock.now()) + RERING_MS }])
}

/** The command and the guard (the turn and session hooks for /ask are called from register.tsx: one hook per event). */
export function registerAsk(on: On) {
  on('command.run', { command: 'ask' }, async ($, e) => {
    const q = e.args.trim()
    if (!q) return { text: 'Usage: /ask <question>' }
    armed = true
    keep($)
    // after the command returns: the prompt starts the turn once the session is idle
    $.clock.after(0, () => { void $.prompt.submit({ text: FRAME + q, asUser: true }).catch(() => { armed = false; keep($) }) })
    return {}
  })
  // a board question's turn stops: the first stop's reply is its answer; a later one replaces it only after the PM
  // guard sent the answer back for its topic. The settings hooks (the PM guard) run beneath this one, in `next`.
  on('classic.Stop', async ($, e, next) => {
    const r = await next(e)
    if (board) {
      const text = String(e.last_assistant_message ?? '').trim()
      if ((said === null || retopic) && text) said = text
      retopic = typeof r?.block === 'string' && r.block.includes(TOPIC_SENDBACK)
      keep($)
    }
    return r
  })
  // a sub-agent started in an /ask turn runs in the foreground: the turn waits for it, so its final reply is the
  // answer, and the sub-agent's calls all fall inside the guarded turn; a kind not allowed never starts
  on('agent.spawn', async ($, e, next) => {
    if (!active) return next(e)
    if (!ASK_AGENTS.has(e.subagentType)) return { deny: DENY(`Agent ${e.subagentType}`) }
    return next({ ...e, background: false })
  })
  // every loop's calls: the main loop's and, while the turn runs, its sub-agents' (`e.agentId`)
  on('tool.call', async ($, e, next) => {
    if (active) {
      const why = askDenies(e as never)
      if (why) return { deny: why }
    }
    return next(e)
  })
}
