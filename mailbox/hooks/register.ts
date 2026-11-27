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

type Paths = { inbox: string; mark: string; beat: string; rel: string }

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
  }
}

type Line = { kind?: string; text?: unknown; notice?: string; back?: boolean }

/** The prompt for the answer lines the member hasn't been shown, and the count to record; null when there are none. */
export async function unseen($: EngineInterface, p: Paths, session: string): Promise<{ text: string; n: number } | null> {
  let mark: { session?: string; n?: number } | null = null
  try { mark = JSON.parse(await $.fs.read(p.mark)) } catch { return null }
  if (!mark || mark.session !== session || typeof mark.n !== 'number') return null
  let lines: string[] = []
  try { lines = (await $.fs.read(p.inbox)).split('\n').filter(Boolean) } catch { return null }
  if (lines.length <= mark.n) return null
  const fresh = lines.slice(mark.n).map(l => { try { return JSON.parse(l) as Line } catch { return null } })
    .filter((l): l is Line => l?.kind === 'answer' && typeof l.text === 'string')
  if (!fresh.length) return { text: '', n: lines.length }
  const said = fresh.map(l => `- ${l.notice === 'rebase' ? 'From the harness' : l.back ? 'The PM sends your work back' : 'The PM answers'}: ${l.text}`).join('\n')
  return { text: `From the PM (ringmaster reply), new in your inbox (${p.rel}):\n${said}\nAct on it.`, n: lines.length }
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
