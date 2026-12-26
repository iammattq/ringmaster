import type { EngineInterface, Register } from 'claude-code'

// The mailbox (T101, D-replyIdle): a mod with no panel, loaded into each team member's session by `ringmaster team`
// (core/team.sh, --plugin-dir). `ringmaster reply` only records the PM's answer in the member's inbox
// (<data>/inbox/<name>.jsonl); a working member's hook (core/member-notes.mjs) shows it on its next tool call or at its
// turn's end, but an idle member runs no hook until it's woken. So while the member is idle, this looks at its inbox
// every few seconds and, when an answer line it hasn't been shown is there, submits it as the member's next prompt.
//
// It shares member-notes.mjs's count of what was shown (STATE/member-notes/<name>.json, { session, n }), so a line shows
// once, by whichever gets there first: the hook while a turn runs, this between turns. A count from another session is
// the hook's to start (a fresh task's brief supersedes what came before), so this waits for it. Never in the PM's session.

export const POLL_MS = 3000

type Paths = { inbox: string; mark: string; beat: string; rel: string; cwd: string; who: string; registry: string }

const join = (...parts: string[]) => parts.join('/').replace(/\/+/g, '/')
const trim = (p: string) => p.replace(/\/+$/, '')
function resolve(base: string, p: string): string {
  if (p.startsWith('/')) return trim(p)
  const out = trim(base).split('/')
  for (const s of p.split('/')) {
    if (s === '' || s === '.') continue
    if (s === '..') out.pop()
    else out.push(s)
  }
  return out.join('/') || '/'
}

/** The member's inbox and the shown count, or null when this isn't a member's session. */
export async function findPaths($: EngineInterface): Promise<Paths | null> {
  if ((await $.env.get('RINGMASTER_PM')) === '1') return null
  const project = trim((await $.env.get('RINGMASTER_PROJECT')) ?? '')
  if (!project) return null
  const cwd = trim(await $.session.cwd())
  if (cwd === project) return null
  // the member's name is its worktree's folder (as report.sh and member-notes.mjs), REPORT_NAME overriding
  const who = (await $.env.get('REPORT_NAME')) || cwd.split('/').pop() || ''
  if (!/^[\w.-]+$/.test(who)) return null
  let config: { name?: string; dataDir?: string } = {}
  try { config = JSON.parse(await $.fs.read(join(project, '.ringmaster/config.json'))) } catch { /* the defaults */ }
  const name = config.name || project.split('/').pop() || 'project'
  const dataDir = config.dataDir || '.ringmaster'
  const home = (await $.env.get('HOME')) ?? ''
  const state = trim((await $.env.get('RINGMASTER_STATE')) || join(home, '.local/state/ringmaster', name))
  return {
    inbox: join(resolve(project, dataDir), 'inbox', `${who}.jsonl`),
    mark: join(state, 'member-notes', `${who}.json`),
    beat: join(state, 'mailbox', `${who}.json`),
    rel: join(dataDir, 'inbox', `${who}.jsonl`),
    cwd, who,
    registry: join(state, 'sessions.json'),
  }
}

type Line = { at?: string; kind?: string; text?: unknown; notice?: string; back?: boolean; stop?: boolean; supersedes?: unknown; branch?: string; cardNote?: boolean }

/** The branch the session is on, read from its worktree's HEAD (a mod runs no git): a worktree's .git is a file naming
 *  its git dir. On a detached HEAD (mid-rebase), the branch ringmaster team last opened the member on (the registry, as
 *  core/member-notes.mjs falls back to). '' when neither says. */
export async function branchOf($: EngineInterface, p: Paths): Promise<string> {
  try {
    let gitDir = join(p.cwd, '.git')
    try { const f = (await $.fs.read(gitDir)).trim(); if (f.startsWith('gitdir: ')) gitDir = resolve(p.cwd, f.slice(8).trim()) } catch { /* a folder */ }
    const head = (await $.fs.read(join(gitDir, 'HEAD'))).trim()
    if (head.startsWith('ref: refs/heads/')) return head.slice(16)
  } catch { /* not a checkout */ }
  try { return (JSON.parse(await $.fs.read(p.registry)) as { last?: Record<string, { branch?: string }> }).last?.[p.who]?.branch ?? '' } catch { return '' }
}

const freshStart = (l: Line | null) => l?.kind === 'progress' && typeof l.text === 'string' && /^\S+ started$/.test(l.text)
/** Whether the stop at `i` is on the card on `branch` (core/stop-relay.mjs onCardAt, for a tagged stop: every stop
 *  since T433 has its branch): on that branch, with no fresh start of it (or an untagged one) after it. */
function stopOnCard(all: (Line | null)[], i: number, branch: string): boolean {
  const s = all[i]!
  if (!branch || !s.branch) return true
  return s.branch === branch && !all.slice(i + 1).some(l => freshStart(l) && (!l!.branch || l!.branch === branch))
}

/** The prompt for the answer lines the member hasn't been shown, and the count to record; null when there are none. */
export async function unseen($: EngineInterface, p: Paths, session: string): Promise<{ text: string; n: number } | null> {
  let mark: { session?: string; n?: number } | null = null
  try { mark = JSON.parse(await $.fs.read(p.mark)) } catch { return null }
  if (!mark || mark.session !== session || typeof mark.n !== 'number') return null
  let lines: string[] = []
  try { lines = (await $.fs.read(p.inbox)).split('\n').filter(Boolean) } catch { return null }
  if (lines.length <= mark.n) return null
  const all = lines.map(l => { try { return JSON.parse(l) as Line } catch { return null } })
  // a stop shows only in a session on its card (T433), as member-notes.mjs does: one for another card waits for that
  // card's next session start, whose note gives it. Other lines show wherever the member is.
  const n0 = mark.n
  const branch = all.some((l, i) => i >= n0 && l?.stop) ? await branchOf($, p) : ''
  const fresh = all.slice(mark.n).filter((l, k): l is Line => l?.kind === 'answer' && typeof l.text === 'string' && (!l.stop || stopOnCard(all, n0 + k, branch)))
  if (!fresh.length) return { text: '', n: lines.length }
  // T433: the labels core/member-notes.mjs gives (core/stop-relay.mjs label; a mod imports nothing). The void set is
  // every stop's supersedes across the whole inbox, every branch, unlike member-notes' (its session's branch only): a
  // mod runs no git to learn the branch, and needs none, since a stop's list names only its own card's lines
  // (core/reply.mjs), each by its time. A line another card's stop voided is void wherever it shows.
  const voided = new Set(all.flatMap(l => (l?.stop && Array.isArray(l.supersedes) ? l.supersedes : [])))
  const label = (l: Line) => (l.at && voided.has(l.at)) ? "Void, superseded by the designer's stop"
    : l.stop ? 'The designer stops you (their words, relayed unchanged)' : l.notice === 'rebase' || l.notice === 'base' ? 'From the harness' : l.back ? 'The PM sends your work back' : l.cardNote ? 'From the designer\'s card chat' : 'The PM answers'
  const said = fresh.map(l => `- ${label(l)}: ${l.text}`).join('\n')
  // a card-chat note or Wake (T452) is the designer's, not the PM's: the header says so when one is among them
  const from = fresh.every(l => l.cardNote) ? "From the designer's card chat (ringmaster reply)" : fresh.some(l => l.cardNote) ? 'From the PM and the designer\'s card chat (ringmaster reply)' : 'From the PM (ringmaster reply)'
  return { text: `${from}, new in your inbox (${p.rel}):\n${said}\nAct on it.`, n: lines.length }
}

type Idle = { running: boolean; out: boolean; busy: boolean }

/** The heartbeat `ringmaster reply` reads (core/reply.mjs): this session has a mailbox, live as of `at`. A member started
 *  before the mailbox has none, so reply still prints the SendMessage line for it. */
export async function beat($: EngineInterface, p: Paths, error?: string) {
  const session = await $.session.id()
  await $.fs.write(p.beat, JSON.stringify({ session, at: new Date(await $.clock.now()).toISOString(), ...(error ? { error } : {}) }) + '\n')
}

/** One look at the inbox, between turns only: unseen answers go in as the member's next prompt, framed as the plugin's
 *  message (never as the designer's words: any shell on the machine can append to an inbox). The shown count moves only
 *  once the prompt has entered; a refused or failed submit leaves it, so the next look tries again. */
export async function poll($: EngineInterface, p: Paths, st: Idle) {
  if (st.running || st.out || st.busy) return
  st.busy = true
  try {
    const session = await $.session.id()
    const u = await unseen($, p, session)
    if (!u) return
    if (!u.text) {
      await $.fs.write(p.mark, JSON.stringify({ session, n: u.n }, null, 2) + '\n')
      return
    }
    if (st.running) return
    st.out = true
    try {
      const r = await $.prompt.submit({ text: u.text })
      if (r.drop !== undefined) throw new Error(`prompt dropped: ${r.drop}`)
      await $.fs.write(p.mark, JSON.stringify({ session, n: u.n }, null, 2) + '\n')
    } finally { st.out = false }
  } finally { st.busy = false }
}

export const register: Register = on => {
  const st: Idle = { running: false, out: false, busy: false }
  let ticking = false
  // the last error logged: a submit refused at every look (3 s) is logged once, until its text changes or a look succeeds
  let logged = ''
  on('session.start', async ($, e, next) => {
    const r = await next(e)
    const p = await findPaths($)
    if (p && !ticking) {
      ticking = true
      await beat($, p).catch(() => undefined)
      $.clock.every(POLL_MS, () => {
        void poll($, p, st).then(() => { logged = ''; return beat($, p) }, (err: unknown) => {
          const msg = err instanceof Error ? err.message : String(err)
          if (msg !== logged) $.ui.log(`mailbox: ${msg}`)
          logged = msg
          return beat($, p, msg)
        }).catch(() => undefined)
      })
    }
    return r
  })
  on('turn.start', async ($, e, next) => {
    if (!e.agentId) st.running = true
    return next(e)
  })
  on('turn.complete', async ($, e, next) => {
    const r = await next(e)
    if (!e.agentId) st.running = false
    return r
  })
}
