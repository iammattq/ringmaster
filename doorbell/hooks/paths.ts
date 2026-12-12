import type { EngineInterface } from 'claude-code'

// Where the doorbell reads and writes, worked out once at session start from the environment `ringmaster pm` sets
// (RINGMASTER_PROJECT, RINGMASTER_STATE) and the project's .ringmaster/config.json, the way core/paths.mjs does.

export type Paths = {
  /** The project's name: the team's name in the compaction's instructions. */
  name: string
  project: string
  /** The board's files, in the data folder. */
  bell: string
  queue: string
  work: string
  /** Queued cards (next.json) and the cards taken from them (taken.json): a "queued" line for a card the PM has already
   *  taken, held or classified doesn't wake it (T223). */
  next: string
  taken: string
  /** The release plan (core/release.mjs): a version ready or releasing there makes a routine act ring (T128). */
  releases: string
  /** The board questions' answers (T49): the doorbell's own file in the data folder. */
  questionAnswers: string
  /** The asker's asks of the PM and the PM's replies (core/asker.mjs, asker-asks.jsonl): an open ask rings the PM (T444). */
  asks?: string
  /** Members' inboxes (report.sh), where a restart looks for an unanswered question before the /clear (T50). */
  inbox: string
  /** The PM's handoff, which a restart has the PM bring up to date before the /clear (T50). */
  handoff: string
  /** The board's restart record (core/pm-restart.mjs), in the state folder: the board asks, the doorbell carries it out. */
  restart: string
  /** A check-in asked for now (core/pr.mjs KICK: a PR's checks ended): { at }; a new `at` runs it on the next idle poll. */
  kick: string
  /** The project's tags folder: a release writes a loose ref there (a finishing point). */
  tags: string
  /** Where the doorbell keeps how far into bell.jsonl it has rung. */
  offset: string
  /** The answers the doorbell has rung ({id: text}) and those `ringmaster answer` cleared ([ids]): an answer rings once (T65). */
  rung: string
  cleared: string
  /** When the doorbell rang each answer ({id: ISO}), for the Stop guard's 30 minutes (T85). */
  rungAt: string
  /** The registry of member sessions (core/sessions.mjs): `last[name].agent` says a member runs on Antigravity (T239). */
  sessions?: string
  /** What the harness did alone since the PM's last turn (T85, routine.ts): [{ id, text }]. */
  digest: string
  /** The routine answers waiting for the PM to be idle (T85, routine.ts): [{ act, at }]. */
  pending: string
  /** The current harness's command (HARNESS/current/bin/ringmaster), which the doorbell runs for the routine answers and
   *  the check-in (T85): the copy in use now, not the one this session's doorbell was loaded from. */
  bin: string
  /** The current harness's core/timeout.mjs (T269: timeout(1) in node), which the routine answers and the check-in run under. */
  timeout: string
  /** The PM-logged-out alarm (T152, login.ts): { run } while the PM's turns end in "Please run /login", else {}. The
   *  board shows it as it shows the context warning (core/context-warning.mjs reads both). */
  login: string
  /** Where the doorbell says which harness version it runs, for the board and the PM's guard to compare with current. */
  running: string
  /** That version: the release the live folder was last refreshed from (its .release), the release folder it was loaded
   *  from (HARNESS/releases/<hash>/doorbell, a PM started before T146), or null from a checkout. */
  version: string | null
  /** Loaded from the live folder (HARNESS/doorbell-live, T146), which each `ringmaster sync` refreshes and Claude Code
   *  reloads: never behind while sync keeps it up to date. */
  live: boolean
  /** pm-guard's context caps and the doorbell's `compactAt`, beside the doorbell in the harness copy. */
  limits: string
  /** A path as the PM reads it: relative to the project. */
  rel: (p: string) => string
}

const join = (...parts: string[]) => parts.join('/').replace(/\/+/g, '/')
const trim = (p: string) => p.replace(/\/+$/, '')
/** `p` against `base`, for the config's relative folders ("docs", "../x"). */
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

/** The paths for this session, or null when it isn't a Ringmaster PM (no RINGMASTER_PM=1): the doorbell then stays quiet. */
export async function findPaths($: EngineInterface): Promise<Paths | null> {
  if ((await $.env.get('RINGMASTER_PM')) !== '1') return null
  const project = trim((await $.env.get('RINGMASTER_PROJECT')) || (await $.session.cwd()))
  let config: { name?: string; dataDir?: string } = {}
  try { config = JSON.parse(await $.fs.read(join(project, '.ringmaster/config.json'))) } catch { /* the defaults */ }
  const name = config.name || project.split('/').pop() || 'project'
  const data = resolve(project, config.dataDir || '.ringmaster')
  const home = (await $.env.get('HOME')) ?? ''
  const state = trim((await $.env.get('RINGMASTER_STATE')) || join(home, '.local/state/ringmaster', name))
  const harness = trim((await $.env.get('RINGMASTER_HARNESS')) || join(home, '.local/share/ringmaster'))
  const root = trim($.plugin.root)
  const fromRelease = /\/releases\/([^/]+)\/doorbell$/.exec(root)?.[1] ?? null
  // the live folder says which release it holds; sync writes it before the code files, so a reload reads the new one
  let release: string | null = null
  if (!fromRelease) try { release = (await $.fs.read(join(root, '.release'))).trim() || null } catch { /* a checkout */ }
  return {
    name, project,
    bell: join(data, 'bell.jsonl'),
    queue: join(data, 'decisions.json'),
    work: join(data, 'team-status.json'),
    next: join(data, 'next.json'),
    taken: join(data, 'taken.json'),
    releases: join(data, 'releases.json'),
    questionAnswers: join(data, 'question-answers.json'),
    asks: join(data, 'asker-asks.jsonl'),
    inbox: join(data, 'inbox'),
    handoff: join(data, 'PM-HANDOFF.md'),
    restart: join(state, 'pm-restart.json'),
    tags: join(project, '.git/refs/tags'),
    offset: join(state, 'bell-offset.json'),
    rung: join(state, 'bell-rung.json'),
    cleared: join(state, 'bell-cleared.json'),
    rungAt: join(state, 'bell-rung-at.json'),
    sessions: join(state, 'sessions.json'),
    digest: join(state, 'bell-digest.json'),
    pending: join(state, 'bell-pending.json'),
    kick: join(state, 'checkin-kick.json'),
    bin: join(harness, 'current/bin/ringmaster'),
    timeout: join(harness, 'current/core/timeout.mjs'),
    running: join(state, 'doorbell.json'),
    login: join(state, 'pm-login.json'),
    version: fromRelease ?? release,
    live: !!release,
    // beside the doorbell in a release (or a checkout); the live folder has none beside it, so the current release's
    limits: release ? join(harness, 'current/core/settings/context-limits.json') : resolve(root, '../core/settings/context-limits.json'),
    rel: p => (p.startsWith(project + '/') ? p.slice(project.length + 1) : p),
  }
}
