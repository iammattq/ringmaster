// The board's only link to the data: GET /api/state, the /api/live websocket, POST /api/action (core/types.d.ts).
// The page never writes files; every change is an action the server applies, rings the doorbell for, and answers with
// the new state.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ActionReply, AddRefusal, BoardAction, BoardState, CardChatLine, CardChatReply, CardHistoryEntry, ComputersReply, DevicesReply, DoneLine, DropAsk, FeedbackQuote, FeedbackReply, FeedbackReport, FindCardsReply, FoundChat, Hello, JoinLineReply, LandedReply, Live, LiveMessage, MetricsSnapshot, MonthReply, PmVitals, Releases, Run, SaidElsewhere, SaidElsewhereReply, Sign, StoryReply, UploadReply } from '../../core/types';
/** One of the release samples (e2e/fixture/releases.mjs): the lines it adds, their numbers, the plan. */
type ReleaseSample = { done: string[]; lines: DoneLine[]; ids: Record<string, string>; releases: Releases };
import type { Added, AddFolder, BrowseReply, FoldersReply, GitHubDone, GitHubLook, GitHubPress, GitHubRefusal, Saved, SaveList, SavePress, SaveRefusal } from '../../core/setup/folders';
import { apply, pmAnswer } from './apply.mjs';
import { shiftToNow } from './shift';
import { localDay, sampleMonth, shiftMonth } from './metrics/month-data';
import { shiftLanded } from './metrics/landed-data';
import { sampleIdeas, sampleLanded, sampleMetrics, sampleVersions } from './sample-data';
import { oneCard } from '../../core/board/onecard.mjs';
import { ACTION_TIMEOUT_MS, keepLive, LOAD_TIMEOUT_MS, lostLine, passDelta, PRESS_AGAIN_MS, PRESS_RETRY, retryAfter, type Lost } from './connection';
import { dropTasks, dropWords } from '../../core/board/drop-words.mjs';
import { silenceUntil } from '../../core/board/silence.mjs';
import { unsignedFor, withTouch } from './passkey';
import type { TrayGuard } from './stack/tray';
import { START_OFFLINE, START_UNHEARD } from './vitals';

/** The preview build (`pnpm build:demo`): a frozen snapshot, no server, actions applied in memory and lost on reload. */
export const DEMO = import.meta.env.MODE === 'demo' || import.meta.env.MODE === 'sample';
/** The preview on the committed sample project, bundled (`pnpm build:sample`): the designer's look while it's built. */
export const SAMPLE = import.meta.env.MODE === 'sample';

/** The sample project (e2e/fixture), its times moved to now and its images as bundled assets; `?project=sample-site`
 *  is its second, smaller project, so the preview's switcher has somewhere to go. */
async function sampleState(name: string): Promise<BoardState> {
  const raw = (name === 'sample-site' ? await import('../e2e/fixture/state-site.json') : await import('../e2e/fixture/state.json')).default as unknown as BoardState & { recordedAt: string };
  const shot = (await import('../e2e/fixture/screenshot.jpg')).default, target = (await import('../e2e/fixture/target.jpg')).default;
  const shift = Date.now() - Date.parse(raw.recordedAt);
  const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
  const DAY = /^\d{4}-\d{2}-\d{2}$/;
  // a task's price table date (T40) is a fact, not a time to move
  const moved = (v: unknown): unknown => (typeof v === 'string' && ISO.test(v) ? new Date(Date.parse(v) + shift).toISOString() : typeof v === 'string' && DAY.test(v) ? new Date(Date.parse(v + 'T12:00:00Z') + shift).toISOString().slice(0, 10) : Array.isArray(v) ? v.map(moved) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === 'pricesAt' ? x : moved(x)])) : v);
  const s = moved(raw) as BoardState;
  // ?empty: nothing waiting on the designer (Your work's empty state)
  if (new URLSearchParams(location.search).has('empty')) { s.queue = { ...s.queue, decide: [], look: [], run: [] }; s.watch = { ...s.watch, runs: [] }; s.questions = []; }
  // ?context: the PM's context warning (T45) first in Your work, as the watchdog's alarms are
  if (name !== 'sample-site' && new URLSearchParams(location.search).has('context')) {
    s.watch = { ...s.watch!, runs: [{ id: 'W-pm-context', title: 'PM context over 300k', what: "The PM's context is over 300k tokens, which makes every turn slow and costly. Press Restart PM in the PM's vitals at the top of the board: the PM brings its handoff (.ringmaster/PM-HANDOFF.md) up to date and a fresh conversation starts from it.", note: '/compact instead keeps this conversation, with a summary in place of its history.', commands: ['/compact'], context: 328_000, auto: 'pm-guard' }, ...(s.watch?.runs ?? [])] };
  }
  // ?slots: heavy jobs holding slots (T121): eng3's suite on the PC 40 minutes, eng2's bench on the laptop 2h10
  if (name !== 'sample-site' && new URLSearchParams(location.search).has('slots')) {
    const minsAgo = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
    s.watch = { ...s.watch!, slots: [{ pid: 4101, label: 't52-suite', kind: 'suite', machine: 'pc', since: minsAgo(40), member: 'eng3' }, { pid: 4102, label: 'perf-bench', kind: 'bench', machine: 'laptop', since: minsAgo(130), member: 'eng2' }] };
  }
  // ?codex: Codex runs on cards (T195): eng1's B3 has used 1 of 3; ?codex=limit: the usage limit holds too (eng3's B6 hit it), resetting in 2 hours
  if (name !== 'sample-site' && new URLSearchParams(location.search).has('codex')) {
    const limit = new URLSearchParams(location.search).get('codex') === 'limit';
    s.watch = { ...s.watch!, codex: { cards: { B3: { used: 1, budget: 3 }, B6: { used: 0, budget: 3 } }, ...(limit ? { limit: { resetsAt: new Date(Date.now() + 120 * 60_000).toISOString(), card: 'B6' } } : {}) } };
  }
  // ?pair: a visual decision too, its look pinned over its decide (T36; e2e/fixture/pair.json)
  if (name !== 'sample-site' && new URLSearchParams(location.search).has('pair')) {
    const pair = (await import('../e2e/fixture/pair.json')).default as unknown as Pick<BoardState['queue'], 'decide' | 'look'>;
    s.queue = { ...s.queue, decide: [...s.queue.decide, ...pair.decide], look: [...s.queue.look, ...pair.look] };
  }
  // the release plan (T44, e2e/fixture/releases.mjs); ?unreleased=12, 22 or 23: more lines landed, and the release count's caution (T635);
  // ?unreleased=15: the designer's T87 screenshot, fifteen long lines in v0.4.0, ready (its box reads ready; no Cut item in Your work since T636)
  if (name !== 'sample-site') {
    const fx = (await import('../e2e/fixture/releases.json')).default as unknown as { base: Releases } & Record<'12' | '15' | '22' | '23', ReleaseSample>;
    const more = new URLSearchParams(location.search).get('unreleased');
    const x = more === '12' || more === '15' || more === '22' || more === '23' ? fx[more] : null;
    // ?unreleased=fixes: only fixes unreleased (a patch); =none: nothing unreleased (T34)
    const fxs = fx as unknown as Record<string, Releases>;
    s.releases = x ? x.releases : more === 'fixes' || more === 'none' ? fxs[more]! : fx.base;
    if (x) {
      s.work = { ...s.work, done: [...x.done, ...(s.work.done ?? [])] };
      s.ids = { ...s.ids, done: { ...s.ids.done, ...x.ids } };
      s.completed = { ...s.completed, lines: [...x.lines, ...s.completed.lines], stats: { ...s.completed.stats, unreleased: s.completed.stats.unreleased + x.lines.length, total: s.completed.stats.total + x.lines.length } };
    }
    // the release groups (T541; the server's are core/board/ideas.mjs ideasOf's): the first planned version and the lines no
    // version holds, from the sample's plan, so the preview's map has cards there
    const planned = s.releases.versions[0], loose = s.releases.lines.filter(l => !l.version);
    const group = (version: string | null, status: 'planned' | 'none', ls: Releases['lines']) => ({ version, status, cards: ls.map(l => ({ text: l.text })), count: ls.length });
    s.doneGroups = [...(planned ? [group(planned.version, 'planned', planned.lines)] : []), ...(loose.length ? [group(null, 'none', loose)] : [])];
  }
  // ?chats: the card chats (T453; e2e/fixture/card-chats.json): their briefs on the state, their threads from cardChat
  if (name !== 'sample-site' && new URLSearchParams(location.search).has('chats')) {
    s.cardChats = (await import('../e2e/fixture/card-chats.json')).default.briefs as unknown as BoardState['cardChats'];
  }
  // ?permission: a member's permission prompt (HF6; e2e/fixture/permission.json) first among the run items
  if (name !== 'sample-site' && new URLSearchParams(location.search).has('permission')) {
    const ask = (await import('../e2e/fixture/permission.json')).default as unknown as Run;
    s.queue = { ...s.queue, run: [ask, ...(s.queue.run ?? [])] };
  }
  // ?questions: the designer's questions (T49; e2e/fixture/questions.json): Q3 answered, its Answer in Your work; Q4 waiting
  // ?questions=t80: those two with images (T80)
  // ?questions=t69 (T69; e2e/fixture/questions-t69.json): Q67's long answer with a table, Q3's short one, Q68 waiting,
  // and Q1 and Q2 in the archive (Q1 made into an idea)
  if (name !== 'sample-site' && new URLSearchParams(location.search).has('questions')) {
    const t69 = new URLSearchParams(location.search).get('questions') === 't69';
    const q = (t69 ? await import('../e2e/fixture/questions-t69.json') : await import('../e2e/fixture/questions.json')).default as unknown as Pick<BoardState, 'questions'>;
    s.questions = moved(q.questions) as BoardState['questions'];
    s.ids = { ...s.ids, last: { ...s.ids.last, Q: Math.max(s.ids.last.Q, t69 ? 68 : 4) } };
    // ?questions=t80 (T80): T49's two with images: Q3 (answered) the screenshot and the target, Q4 (waiting) the screenshot
    if (new URLSearchParams(location.search).get('questions') === 't80') {
      s.questions = s.questions.map(x => (x.id === 'Q3' ? { ...x, images: [shot, target] } : x.id === 'Q4' ? { ...x, images: [shot] } : x));
    }
  }
  // ?assess (T99; e2e/fixture/assess.json): Assess on the ideas: T4 assessed (Q5 answered, its Assessed link and its answer
  // in Your work), T10 a new idea mid-assessment (Q6, Assessing…), T5 not yet, for pressing Assess
  if (name !== 'sample-site' && new URLSearchParams(location.search).has('assess')) {
    const fx = moved((await import('../e2e/fixture/assess.json')).default) as unknown as Pick<BoardState, 'todo' | 'questions'>;
    s.todo = [...s.todo, ...fx.todo];
    s.questions = [...(s.questions ?? []), ...fx.questions];
    s.ids = { ...s.ids, last: { ...s.ids.last, T: Math.max(s.ids.last.T, 10), Q: Math.max(s.ids.last.Q, 6) } };
  }
  // ?long (T87): a long decide, a long run and a long look-and-decide pair first in Your work, for the dialogs' fit
  if (name !== 'sample-site' && new URLSearchParams(location.search).has('long')) {
    const para = (n: number) => Array.from({ length: n }, (_, i) => `Paragraph ${i + 1}: the settings page groups its sections by how often they're used, so the ones touched every week sit at the top and the rest fold away under a quiet heading that remembers whether it was open.`).join('\n\n');
    s.queue = {
      ...s.queue,
      // a long pair too (T54's stack): L91 `for` D91
      look: [{ id: 'L91', title: 'Settings, grouped by use: the build', what: para(6), for: 'D91', screenshot: 'screenshot.jpg', target: 'target.jpg', sample: true } as BoardState['queue']['look'][number], ...s.queue.look],
      decide: [{ id: 'D91', title: 'Ship the grouped settings?', q: para(12), options: ['Ship it', 'Not yet'], sample: true } as BoardState['queue']['decide'][number], { id: 'D90', title: 'Settings: group by use, or keep the A to Z order?', q: para(9), rec: 'Group by use', options: ['Group by use', 'Keep A to Z', 'Both, with a switch', 'Not yet'], sample: true } as BoardState['queue']['decide'][number], ...s.queue.decide],
      run: [{ id: 'R90', title: 'Rebuild the search index on staging', what: para(3), note: para(4), commands: Array.from({ length: 6 }, (_, i) => `pnpm --filter @sample/search run reindex --env staging --shard ${i + 1} --batch 5000 --verbose --log /var/log/sample/reindex-${i + 1}.log`), sample: true } as Run, ...(s.queue.run ?? [])],
    };
    s.watch = { ...s.watch, runs: [] };
  }
  // the Metrics tab (T182): ringmaster's own release snapshots, v0.1.0–v0.11.0 as backfilled (e2e/fixture/metrics.json:
  // versions, counts and card codes only; T605: the latest's two waits on you are v0.39.1's, recounted from the board's
  // answer times, as the newest release a backfill can't give)
  // T576: renamed and dated as the sample's own tags (sample-data.ts), so Shipping and Latest release name one release
  if (name !== 'sample-site') s.metrics = sampleMetrics((await import('../e2e/fixture/metrics.json')).default as unknown as NonNullable<BoardState['metrics']>, s.completed.releases);
  // ?bare: no ideas and no cards (the lists' and the map's empty states)
  if (name !== 'sample-site' && new URLSearchParams(location.search).has('bare')) {
    s.todo = []; s.next = []; s.work = { ...s.work, people: [] }; if (s.progress) s.progress = { ...s.progress, started: [] };
  }
  // ?origin: two merge decides and a look paired with one (T73; e2e/fixture/origin.json), each with the designer's cards it
  // answers (D16 a bundle of two), as core/board/origins.mjs finds them; B5's card carries a screenshot
  if (name !== 'sample-site' && new URLSearchParams(location.search).has('origin')) {
    const o = moved((await import('../e2e/fixture/origin.json')).default) as unknown as Pick<BoardState['queue'], 'decide' | 'look'> & { origins: NonNullable<BoardState['origins']> };
    s.queue = { ...s.queue, decide: [...o.decide, ...s.queue.decide], look: [...o.look, ...s.queue.look] };
    s.watch = { ...s.watch, runs: [] }; // the merges lead Your work, no alarm ahead of them
    s.origins = Object.fromEntries(Object.entries(o.origins).map(([id, list]) => [id, list.map(x => (x.images ? { ...x, images: x.images.map(i => (i === 'screenshot.jpg' ? shot : i)) } : x))]));
  }
  // ?projects=3: a third registered project, so the open switcher reaches down over Your work's head (T71)
  if (new URLSearchParams(location.search).get('projects') === '3') s.projects = [...s.projects, { ...s.projects[1]!, name: 'sample-lab', root: '/fixture-lab', waiting: 0 }];
  // ?others=idle|working|waiting: what the other projects are doing, for the mark beside the switcher (T76)
  const others = new URLSearchParams(location.search).get('others');
  if (others === 'idle' || others === 'working' || others === 'waiting') {
    s.projects = s.projects.map(p => p.name === s.project.name ? p : { ...p, working: others === 'working', waiting: others === 'waiting' ? 1 : 0, blocked: 0 });
  }
  // ?held: every Queued card held (T74): Queued is the folded row, a hairline and the held cards, as on a busy day
  if (name !== 'sample-site' && new URLSearchParams(location.search).has('held')) {
    s.next = s.next.map(t => t.hold ? t : { ...t, hold: { reason: 'waiting on the started work', at: new Date().toISOString() } });
  }
  // ?waits: held cards that name what they wait for (T116): T6 after B3 (in progress) and B2 (merged), T9 after T7
  // (queued), T8 an old hold with no `after`
  if (name !== 'sample-site' && new URLSearchParams(location.search).has('waits')) {
    const at = new Date().toISOString();
    const holds: Record<string, NonNullable<BoardState['next'][number]['hold']>> = {
      T6: { reason: 'after B3 and B2, same list', at, after: ['B3', 'B2'] },
      T9: { reason: 'after T7, same search box', at, after: ['T7'] },
      T8: { reason: "waiting on the designer's copy for the empty state", at },
    };
    s.next = s.next.map(t => (t.id && holds[t.id] ? { ...t, hold: holds[t.id] } : t));
  }
  // ?notices=<doorbell version>: the bell's notices (T75): the PM on an older doorbell (that version, so a check can
  // change it), the harness sync failing, the PM silent for 2 hours, so four with the preview's own (3 and "+1 more",
  // T77); and 7 builds running (no card)
  const notices = new URLSearchParams(location.search).get('notices');
  if (notices !== null) {
    s.doorbell = { version: 'old-' + (notices || '1'), current: 'new', behind: true };
    s.sync = { ...s.sync, ok: false, error: 'git fetch failed' };
    s.watch = { runs: [], ...s.watch, builds: 7 };
    s.work = { ...s.work, updated: new Date(Date.now() - 2 * 3600_000).toISOString() };
  }
  // the sample's ideas (T576, sample-data.ts): the Ideas pane isn't empty; none under ?bare
  if (name !== 'sample-site' && !new URLSearchParams(location.search).has('bare')) {
    const x = moved(sampleIdeas()) as ReturnType<typeof sampleIdeas>;
    s.ideas = [...x.ideas, ...(s.ideas ?? [])];
    s.questions = [...(s.questions ?? []), ...x.questions];
    s.cardIdea = { ...x.cardIdea, ...s.cardIdea };
    s.ids = { ...s.ids, last: { ...s.ids.last, Q: Math.max(s.ids.last.Q, 25) } };
  }
  for (const l of s.queue.look) { if (l.screenshot === 'screenshot.jpg') l.screenshot = shot; if (l.target === 'target.jpg') l.target = target; delete l.link; }
  // the fixture is the server's state as recorded: it takes the server's last step too (T127, core/board/state.mjs)
  return oneCard(s) as BoardState;
}

/** The sample project's live pulse (the preview has no server): each member's worktree and session, so the map
 *  shows what a live board does. */
function sampleLive(name: string): Live {
  const now = Math.round(Date.now() / 1000), m = 60;
  if (name === 'sample-site') return { at: now, trees: {}, pm: samplePm({ state: 'idle', since: Date.now() - 23 * 60_000, tokens: 96_000, cost: 1.12 }), sessions: { PM: { tokens: 96_000, at: now - 40 }, web1: { tokens: 58_000, at: now - 15 * m }, web2: { tokens: 22_000, at: now - 6 } } };
  const tree = (branch: string, subject: string, commit: number, edited: number, dirty: number) => ({ branch, subject, commitAt: now - commit * m, editedAt: now - edited * m, dirty });
  return {
    at: now,
    trees: {
      '~/sample-app-team/eng1': tree('feat/settings', 'Settings: sections collapse and remember their state', 12, 1, 3),
      '~/sample-app-team/eng2': tree('perf/search', 'Search: index the large fixture', 95, 52, 0),
      '~/sample-app-team/eng3': tree('feat/onboarding', 'Onboarding: second pass on the copy', 30, 8, 1),
      '~/sample-app-team/eng4': tree('feat/billing-empty', 'Billing: empty invoice list', 20, 3, 2),
      '~/sample-app-team/eng5': tree('docs/webhooks', 'Webhooks: the event list', 6, 1, 1),
    },
    pm: samplePm({ state: 'working', since: Date.now() - 4 * 60_000 - 12_000, tokens: 188_000, cost: 3.2 }),
    sessions: { PM: { tokens: 412_000, at: now - 10 }, eng1: { tokens: 84_000, at: now - 5 }, eng2: { tokens: 151_000, at: now - 50 * m }, eng3: { tokens: 37_000, at: now - 8 * m }, eng4: { tokens: 29_000, at: now - 6 * m }, eng5: { tokens: 46_000, at: now - 20 } },
  };
}

/** The sample PM's vitals (T31), or another reading for the captures and checks: `?pm=working|idle|waiting|stuck|amber|red|unpriced|none`.
 *  With ?context (the context warning, T47) and no ?pm, the PM is at the warning's 328k. T50: `?compactions=<n>`, and
 *  `?restart=waiting|handoff|restarting|done|stopped` for a restart at that step; T172: `ending|opening`, Restart anyway's. */
function samplePm(dflt: PmVitals): PmVitals | null {
  const pm = samplePmReading(dflt);
  if (!pm) return pm;
  const q = new URLSearchParams(location.search), n = Number(q.get('compactions')), step = q.get('restart');
  const at = new Date(Date.now() - 20_000).toISOString(), updated = new Date().toISOString();
  return {
    ...pm,
    ...(n > 0 ? { compactions: n } : {}),
    ...(step && ['waiting', 'handoff', 'restarting', 'done', 'stopped', 'ending', 'opening'].includes(step)
      ? { restart: { at, updated, step: step as NonNullable<PmVitals['restart']>['step'], ...(step === 'stopped' ? { why: "The handoff turn took over 5 minutes, so the PM wasn't cleared" } : {}), ...(step === 'ending' || step === 'opening' ? { forced: true as const } : {}) } }
      : {}),
  };
}
function samplePmReading(dflt: PmVitals): PmVitals | null {
  const t = Date.now(), q = new URLSearchParams(location.search), want = q.get('pm');
  if (!want && q.has('context')) return { ...dflt, tokens: 328_000 };
  const pms: Record<string, PmVitals | null> = {
    working: { state: 'working', since: t - 4 * 60_000 - 12_000, tokens: 188_000, cost: 3.2 },
    idle: { state: 'idle', since: t - 23 * 60_000, tokens: 142_000, cost: 2.75 },
    waiting: { state: 'waiting', since: t - 38_000, tokens: 188_000, cost: 3.41 },
    // T172: 7 minutes at a question dialog, offered Restart anyway
    stuck: { state: 'waiting', since: t - 7 * 60_000, tokens: 188_000, cost: 3.41, stuck: { why: 'prompt', since: t - 7 * 60_000, what: 'a question: "Deploy which build to the site?"', dialog: true, handoffAt: t - 95 * 60_000 } },
    amber: { state: 'working', since: t - 11 * 60_000, tokens: 272_000, cost: 9.87 },
    red: { state: 'working', since: t - 2 * 3600_000 - 6 * 60_000, tokens: 540_000, cost: 148.3 },
    unpriced: { state: 'working', since: t - 4 * 60_000 - 12_000, tokens: 188_000, cost: null },
    none: null,
  };
  return want && want in pms ? pms[want]! : dflt;
}
/** The preview's stand-in for a pulse carrying new vitals (a check's hook: `rm-sample-pm`, its detail the vitals). */
export const SAMPLE_PM = 'rm-sample-pm';
/** The preview's stand-in for a done line landing in the cut on offer (a check's hook: `rm-sample-landed`, its detail the line). */
export const SAMPLE_LANDED = 'rm-sample-landed';
/** The preview's stand-in for the PM's reply on a question's thread (T105; a check's hook: `rm-sample-answer`, its detail
 *  `{ id, text }`): it answers the thread's waiting response, or becomes the idea Make an idea asked for (apply.mjs pmAnswer). */
export const SAMPLE_ANSWER = 'rm-sample-answer';

/** The project the address names. */
const addressed = () => new URLSearchParams(location.search).get('project') ?? '';
/** The project the page shows: the address once a switch has gone through, not while it's being asked (T62), so an
 *  action, an upload or an image from the board on screen always goes to that board's project. */
let shown = typeof location === 'undefined' ? '' : addressed();
/** The project shown (T525: Metrics asks done to main again on a switch). */
export const project = () => shown;
const qFor = (name: string) => (name ? `?project=${encodeURIComponent(name)}` : '');
const q = () => qFor(shown);
const PICKED = 'rm-project';
/** T260: the name of the server's own default project, once the page has shown it at an address without ?project=
 *  (Back or Forward can only reach a bare address in a page first opened at one, so the page has seen it by then). */
let defaultName: string | null = null;
/** The project an address names, by name: a bare address ('') is the default project, when the page knows its name. */
export const named = (want: string, bareName: string | null) => want || bareName || '';
/** The project shown, by name, at the bare address too: the approvals tray's key (T1011), one tray however it was opened. */
export const boardName = (at = shown) => named(at, defaultName);
/** The project a press goes to, read once for all its tries (T908): at a bare address the one whose board is on screen, by
 *  name, since the server that takes over may have another default. */
const pressTo = (screen: BoardState | null, at = shown) => qFor(at === shown ? named(at, screen?.project.name ?? null) : named(at, defaultName));
/** Whether two addresses show the same project (the bare address and the default's own name are one). */
export const sameProject = (a: string, b: string, bareName: string | null) => named(a, bareName) === named(b, bareName);
/** Shows another project's board in place: the address takes `?project=<name>` (the Back button returns), the data
 *  reloads, the page stays. Only the address says which project: nothing is remembered (D254). */
export function pickProject(name: string) {
  const u = new URL(location.href);
  u.searchParams.set('project', name);
  history.pushState(null, '', u);
  window.dispatchEvent(new Event(PICKED));
}

/**
 * Whether a reply is a board the page can show (T62). An error reply ({ ok: false, error }: a project the server
 * doesn't know, another origin, a second "updating") is not: stored as the state, the board threw on its first list and
 * the page went blank. The page keeps the board it shows and says the error instead.
 */
export function isState(v: unknown): v is BoardState {
  const s = v as BoardState | null;
  return !!s && typeof s === 'object' && !!s.project && typeof s.project.name === 'string'
    && !!s.queue && Array.isArray(s.queue.decide) && Array.isArray(s.queue.look)
    && Array.isArray(s.todo) && Array.isArray(s.next) && !!s.work && Array.isArray(s.work.people);
}
/** What this Ringmaster is (T955, GET /api/hello), asked when it has no board to show; null from a server before the
 *  route. Rejects when none answers (a proxy's own page is no answer either). */
async function askHello(): Promise<Hello | null> {
  const h = await (await fetch('/api/hello', { signal: timeout(LOAD_TIMEOUT_MS) })).json() as Hello | null;
  return h && Array.isArray(h.projects) && typeof h.computer === 'string' ? h : null;
}
/** The folders the board's computer could add as a project (T959, T1058, GET /api/repos), or why they can't be had. */
export async function askRepos(): Promise<FoldersReply | { ok: false; error: string }> {
  try {
    const r = await (await fetch('/api/repos', { signal: timeout(LOAD_TIMEOUT_MS) })).json() as FoldersReply | { ok: false; error?: string } | null;
    if (r?.ok && Array.isArray(r.repos)) return { ...r, folders: r.folders ?? [] };
    return { ok: false, error: (r && !r.ok && r.error) || 'The board server can’t list the folders' };
  } catch { return { ok: false, error: 'The board server isn’t answering' }; }
}
/** A press on the Add a project screen: only an open board has the live key, and the welcome needs none. */
const addPress = (at: string, body: object, ms: number) => {
  const key = liveKeys[shown];
  return fetch(at, { method: 'POST', headers: { 'content-type': 'application/json', ...(key ? { 'x-board-key': key } : {}) }, body: JSON.stringify(body), signal: timeout(ms) });
};
/** One about a project just added (T1069). The first one's page was the welcome, which gets its key a moment after there is a
 *  project; and a page that slept, or whose board restarted, has an old one until it's back. Refused until then, and nothing done, so it's sent again with the new key. */
const addedPress = async (at: string, body: object) => {
  const had = liveKeys[shown], r = await addPress(at, body, SAVE_TIMEOUT_MS);
  if (r.status !== 403) return r;
  await newKey(shown, had);
  return addPress(at, body, SAVE_TIMEOUT_MS);
};
/** The folders in `at` (T1058; left out: where projects are kept), or why they can't be shown. */
export async function askFolders(at?: string): Promise<BrowseReply | { ok: false; error: string }> {
  try {
    const r = await (await fetch('/api/folders' + (at === undefined ? '' : `?at=${encodeURIComponent(at)}`), { signal: timeout(LOAD_TIMEOUT_MS) })).json() as BrowseReply | { ok: false; error?: string } | null;
    if (r?.ok && Array.isArray(r.folders)) return r;
    return { ok: false, error: (r && !r.ok && r.error) || 'The board server can’t show that folder' };
  } catch { return { ok: false, error: 'The board server isn’t answering' }; }
}
/** Has the board look for projects in `at` from now on (T1058): "" or why it doesn't. */
export async function lookIn(at: string): Promise<string> {
  try {
    const r = await (await addPress('/api/folders', { at }, LOAD_TIMEOUT_MS)).json() as { ok: boolean; error?: string } | null;
    return r?.ok ? '' : r?.error || 'That didn’t go. Try again';
  } catch { return 'The board server isn’t answering'; }
}
/** Adds one of those, or a new one, as a project (T959); `project` is its name on the board, and `commit` the command that tells
 *  other computers where it runs (T961). A repo with commands of its own is refused with them first (T975). Sent once: a lost
 *  reply may have been a yes. */
export async function addProject(ask: AddFolder): Promise<Added | AddRefusal> {
  const { folder } = ask;
  flying++;
  try {
    const r = await addPress('/api/add-project', ask, ADD_TIMEOUT_MS);
    const v = await r.json() as Partial<Omit<Added, 'ok'> & Omit<AddRefusal, 'ok'>> & { ok: boolean } | null;
    return v?.ok && typeof v.project === 'string' ? { ok: true, project: v.project, warning: v.warning, commit: v.commit, files: v.files, github: v.github }
      : { ok: false, error: v?.error || `${folder} couldn’t be added`, ...(v?.agree && v.commands?.length && { commands: v.commands, agree: v.agree }) };
  } catch { return { ok: false, error: `No reply from the board server. Check whether ${folder} is set up now, and try again if it isn’t` }; }
  finally { flying--; }
}
/** What is in an added project's folder and not saved in Git (T1069), or with that list's `seen`, saves it. */
export async function saveFiles(ask: SavePress): Promise<SaveList | Saved | SaveRefusal> {
  flying++;
  try {
    const v = await (await addedPress('/api/save-files', ask)).json() as SaveList | Saved | SaveRefusal | null;
    return v?.ok ? v : { ok: false, error: v?.error || 'The board couldn’t do that. Try again', ...(v?.command && { command: v.command }) };
  } catch { return { ok: false, error: ask.seen === undefined ? 'The board server isn’t answering' : 'No reply from the board server, so your files may be saved. Try again: only what isn’t saved goes in' }; }
  finally { flying--; }
}
/** What putting an added project on GitHub would do (T1069), or with the repo's name and what that showed, does it. */
export async function putOnGitHub(ask: GitHubPress): Promise<GitHubLook | GitHubDone | GitHubRefusal> {
  flying++;
  try {
    const v = await (await addedPress('/api/github', ask)).json() as GitHubLook | GitHubDone | GitHubRefusal | null;
    return v?.ok ? v : { ...v, ok: false, error: v?.error || 'The board couldn’t do that. Try again' };
  } catch { return { ok: false, error: ask.head === undefined ? 'The board server isn’t answering' : 'No reply from the board server, so it may be on GitHub. Try again: it won’t be put there twice' }; }
  finally { flying--; }
}
/** The phones approved to open this board (T957), or why they can't be had; with `remove`, once that one is removed. */
export async function askDevices(remove?: string): Promise<DevicesReply | { ok: false; error: string }> {
  try {
    const signal = timeout(LOAD_TIMEOUT_MS);
    const r = await (await (remove === undefined ? fetch('/api/devices', { signal })
      : fetch('/api/devices/remove', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: remove }), signal }))).json() as DevicesReply | { ok: false; error?: string } | null;
    if (r?.ok && Array.isArray(r.devices)) return r;
    return { ok: false, error: (r && !r.ok && r.error) || 'The board server can’t list the phones' };
  } catch { return { ok: false, error: 'The board server isn’t answering' }; }
}
/** The computers that run jobs, and what adding one needs (T991), or why they can't be had. */
export async function askComputers(): Promise<ComputersReply | { ok: false; error: string }> {
  try {
    const r = await (await fetch('/api/computers', { signal: timeout(LOAD_TIMEOUT_MS) })).json() as ComputersReply | { ok: false; error?: string } | null;
    if (r?.ok && Array.isArray(r.computers) && Array.isArray(r.checks)) return r;
    return { ok: false, error: (r && !r.ok && r.error) || 'The board server can’t list the computers' };
  } catch { return { ok: false, error: 'The board server isn’t answering' }; }
}
/** Tries an added computer out again, says how many jobs it runs at once (T988), or removes it (T989): "" or why it couldn't. */
export async function tellComputer(what: 'check' | 'settings' | 'remove', body: object): Promise<string> {
  try {
    const r = await (await fetch(`/api/computers/${what}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: timeout(LOAD_TIMEOUT_MS) })).json() as { ok: boolean; error?: string } | null;
    return r?.ok ? '' : r?.error || 'The board couldn’t save that';
  } catch { return 'The board server isn’t answering'; }
}
/** The line to paste on a new computer (T991). The server looks its script up online first, so it can take a while. */
export async function askJoinLine(system: 'linux' | 'mac'): Promise<JoinLineReply> {
  try {
    const r = await (await fetch(`/api/computers?line=${system}`, { signal: timeout(LINE_TIMEOUT_MS) })).json() as JoinLineReply | null;
    if (r && (r.ok ? typeof r.line === 'string' : typeof r.error === 'string')) return r;
  } catch { /* said below */ }
  return { ok: false, error: 'The board server isn’t answering' };
}
/** A little longer than the server gives `ringmaster join-line` (core/board/computers.mjs). */
const LINE_TIMEOUT_MS = 180_000;
/** T957: a phone that was removed has its open page cut off: the page the board gives it now takes this one's place. */
async function leaveIfRemoved() {
  const r = await fetch('/api/version', { signal: timeout(LOAD_TIMEOUT_MS) }).catch(() => null);
  if (r?.status === 403 && (await r.json().catch(() => null) as { unpaired?: boolean } | null)?.unpaired) location.reload();
}
/** Longer than the server gives an add: up to eleven commands, one after another, 60 s each (core/setup/projects.mjs). */
const ADD_TIMEOUT_MS = 670_000;
/** Longer than the server gives a save, or an upload to GitHub (core/setup/save.mjs). */
const SAVE_TIMEOUT_MS = 16 * 60_000;
/** The first load's rejection while there's no board yet but the server answers: asked again, and no error. */
const NOT_YET = 'no board yet';
/** The server's refusal of a project it doesn't have (core/board/server.mjs, after its `pick`). */
const UNKNOWN = 'no such project';
/** What the page says for a reply that isn't a board. */
const notABoard = (v: unknown) => (v && typeof v === 'object' && typeof (v as { error?: unknown }).error === 'string' ? (v as { error: string }).error : "The board server's reply wasn't a board");

/** Actions and uploads on their way to the server, page-wide: the update reload waits for them (update.ts, T62). */
let flying = 0;
/** The key the server sent this page over its live socket (T566), the latest socket's of each project shown ('' for the
 *  default one); sent with each action, the only proof the server takes that New task's model, or an answer (T885), is the
 *  designer's own. Never stored: a reload gets a new one. */
const liveKeys: Record<string, string> = {};
/** How long an action waits for a new key (T885): a silent socket noticed (SILENT_MS), a retry and the open. */
const KEY_WAIT_MS = 12_000;
/** Waits until the socket brings a key for `at` other than `dead`, KEY_WAIT_MS have gone or the page is going: whether it
 *  is, when the action has to leave now. Hidden counts as going, as for a held press (hold.ts): a phone may say no more. */
const newKey = (at: string, dead: string | undefined) => new Promise<boolean>(done => {
  const end = (going: boolean) => { clearInterval(look); window.removeEventListener('pagehide', leave); document.removeEventListener('visibilitychange', hidden); done(going); };
  const hidden = () => { if (document.visibilityState === 'hidden') end(true); };
  const leave = () => end(true), until = Date.now() + KEY_WAIT_MS;
  const look = setInterval(() => { if ((liveKeys[at] && liveKeys[at] !== dead) || Date.now() >= until) end(false); }, 100);
  window.addEventListener('pagehide', leave);
  document.addEventListener('visibilitychange', hidden);
  hidden();
});
export const inFlight = () => flying > 0;
/** A signal that aborts a request after `ms` (T173: a request on a dropped link can hang for minutes). */
const timeout = (ms: number): AbortSignal | undefined => (typeof AbortSignal !== 'undefined' && 'timeout' in AbortSignal ? AbortSignal.timeout(ms) : undefined);
/** How an action went: `error`, the board's refusal; `held` (T1011), it needs the designer's key, so the tray has it, or says why it couldn't take it. */
export type Told = { ok: boolean; error?: string; held?: boolean };
/** What to do when an action needs the key (T1011): `hold` takes it into the tray of `at`, its project, and no touch is asked;
 *  `guard` is the tray's own check round the touch it asks (passkey.ts withTouch). Neither: asked at once. */
export type TouchHow = { hold?: (s: Sign, at: string) => void; guard?: TrayGuard };
/** The stack's held presses (T804) send through the board's own actions (model.tsx answer, dismissQuestion…), not a
 *  second copy of them: `told(fn, away)` runs `fn`, and the one action it starts at once goes with keepalive when `away`
 *  (the page is hidden or unloading, so the request outlives it); what comes back is how it went, the board's refusal
 *  in its own words. An action never starts inside `fn`: it didn't go. */
let telling: { away: boolean; at?: string; result?: Promise<Told> } | null = null;
/** `at`: the project shown when the press was made (`project()`), so a press held across a switch goes to its own board. */
export function told(fn: () => unknown, away = false, at?: string): Promise<Told> {
  const t: NonNullable<typeof telling> = { away, at };
  telling = t;
  try { fn(); } finally { telling = null; }
  return t.result ?? Promise.resolve({ ok: false });
}
/** Whether an answer needs a touch of the designer's key (T803): asked at the press, and nothing is done. False when it can't be asked: the press finds out as it goes. */
export async function needsTouch(a: BoardAction, at?: string): Promise<boolean> {
  if (DEMO) return false;
  try {
    const r = await fetch('/api/touch' + (at ? `?project=${encodeURIComponent(at)}` : ''), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(a), signal: timeout(ACTION_TIMEOUT_MS) });
    return r.ok && ((await r.json()) as { touch?: boolean }).touch === true;
  } catch { return false; }
}
/** The browser says there's no network: an action fails at once instead of hanging. */
const offlineNow = () => typeof navigator !== 'undefined' && navigator.onLine === false;

/** A press's own ID (T908), the same on every try: the server applies it once, however often it arrives. */
const pressId = () => ({ 'x-board-press': crypto.randomUUID() });
/** Sends a press until a board has answered it in full (T908): nothing listens for a moment while one version hands over to
 *  the next. For PRESS_AGAIN_MS from the first failure it is tried again when nothing took the request, the connection
 *  went before the whole reply was in, or a proxy says the board is away; not when the browser is
 *  offline, nor after a timeout, whose request may still be running, nor for a reply that isn't a board's. What it ends
 *  with is the last try's. The page doesn't reload meanwhile (inFlight). */
async function reach<T>(once: () => Promise<Response>): Promise<{ status: number; reply: T }> {
  let until = 0;
  flying++;
  try {
    for (let n = 1; ; n++) {
      const wait = retryAfter(n, PRESS_RETRY);
      const last = () => Date.now() + wait > (until ||= Date.now() + PRESS_AGAIN_MS);
      try {
        const r = await once();
        if (![502, 503, 504].includes(r.status) || last()) return { status: r.status, reply: (await r.json()) as T };
      } catch (e) {
        if (['TimeoutError', 'SyntaxError'].includes((e as { name?: string } | null)?.name ?? '') || offlineNow() || last()) throw e;
      }
      await new Promise(res => setTimeout(res, wait));
    }
  } finally {
    flying--;
  }
}

export type Board = {
  state: BoardState | null;
  /** This Ringmaster has no projects (T955): what it is, for the welcome screen, until its first project's board arrives. */
  hello: Hello | null;
  /** At the welcome: why the first project's board isn't here though the server answers; null when nothing is wrong. */
  unopened: string | null;
  live: Live | null;
  /** The live socket is open (updates arrive by themselves). */
  connected: boolean;
  /** The harness version the page was loaded under (UP1: when the server's changes, the page reloads at a quiet moment). */
  loaded: string | null;
  error: string | null;
  /** An action the network lost (T173): what it was and that it didn't go through; the header says it until dismissed
   *  or the next action goes through. */
  lost: string | null;
  dismissLost: () => void;
  /** Posts an action. `optimistic` changes the shown state at once (a card queued is in Queued before the reply); the server's
   *  reply replaces it either way, so a refused action snaps back; `revert` takes the change back by itself when a
   *  failure leaves no state to replace it (T319). */
  act: (a: BoardAction, optimistic?: (s: BoardState) => BoardState, revert?: (s: BoardState) => BoardState) => Promise<boolean>;
  /** `act`, saying why the board refused (`error`; none when the network lost it) */
  tell: (a: BoardAction, optimistic?: (s: BoardState) => BoardState, revert?: (s: BoardState) => BoardState, how?: TouchHow) => Promise<Told>;
  /** `at`'s state read from the server now, shown too when it's the board on screen; null when it couldn't be had (T804). */
  fresh: (at: string) => Promise<BoardState | null>;
  /** Restart PM (T50): "" when the board took it, else why not, said where it was pressed (no notice). */
  restartPm: () => Promise<string>;
  /** Restart anyway (T172): "" when the board took it, else why not. */
  restartPmForce: () => Promise<string>;
  /** Start the PM (T954): "" when the board took it, else why not. */
  startPm: () => Promise<string>;
  /** Switch PM harness/model/effort (`pm-harness` action): "" when the board took it, else why not. */
  switchPmHarness: (pick: { harness: 'claude' | 'agy' | 'codex'; model?: string; effort?: 'low' | 'medium' | 'high' | 'xhigh' | 'max'; restart?: boolean }) => Promise<string>;
  /** Silence (T187): `key`'s repeat alerts stop for an hour, four, until 08:00, or start again (off); the item stays.
   *  "" when the board took it, else why not. */
  silence: (key: string, choice: Silence) => Promise<string>;
  /** Your work items the designer has viewed (T252): told to the server quietly (no ring, no error said; a lost one is told
   *  again once the page loads afresh). The preview keeps them on `window.__viewed`, for the checks. */
  view: (ids: string[]) => void;
  /** T260: the project a switch is on its way to, from the pick (the switcher, the phone menu, a notification's tap,
   *  Back/Forward) until its board is the state, or null; a refused switch drops it (the board shown stays). Back or
   *  Forward to an address without ?project= names the server's default project by the name it had when the page
   *  showed it there (`named`). */
  switching: string | null;
};
export type Silence = '1h' | '4h' | 'tomorrow' | 'off';

export function useBoard(): Board {
  const [state, setState] = useState<BoardState | null>(null);
  const [live, setLive] = useState<Live | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [connected, setConnected] = useState(false);
  const [lost, setLost] = useState<string | null>(null);
  const [loaded, setLoaded] = useState<string | null>(null);
  const [hello, setHello] = useState<Hello | null>(null);
  const [unopened, setUnopened] = useState<string | null>(null);
  // the reply the welcome first showed on: the page runs that version, whatever serves its first board later
  const welcomed = useRef<Hello | null>(null);
  // A whole-board reply can undo a second click just like a socket push (T715). Hold the
  // newest snapshot until the last optimistic action settles. Replaying the changes instead
  // could apply a move or add an option pick twice if the server already included it.
  const snapshots = useRef({ pending: 0, at: '', held: null as BoardState | null });
  const receive = useCallback((s: BoardState) => {
    const batch = snapshots.current;
    // readState stamps each snapshot in ISO order. HTTP and the socket can arrive out of order.
    // Comparing timestamps assumes the server clock never steps back.
    if (s.at < batch.at) return;
    batch.at = s.at;
    if (batch.pending) batch.held = s;
    else setState(s);
  }, []);
  const current = useRef<BoardState | null>(null);
  current.current = state;
  // the project in the address: a pick in the switcher (pickProject) or the Back button changes it, and the data
  // below loads again; the board shown stays until the other's state arrives
  const [name, setName] = useState(addressed);
  const nameRef = useRef(name);
  nameRef.current = name;
  // a switch asks for the other project's state first (T62): a board, and the switch goes ahead with it; a refusal (a
  // project the server doesn't know) leaves the project shown as it is, its address and its socket, with a note
  const prefetched = useRef<{ name: string; state: BoardState } | null>(null);
  // the note a refused switch left; the next state the socket brings clears it (and only it)
  const refused = useRef<string | null>(null);
  const loads = useRef(0);
  // T260: the project picked, until its board arrives (the effect below clears it) or the switch is refused
  const [target, setTarget] = useState<string | null>(null);
  useEffect(() => {
    let asked = 0;
    const back = (why: string) => {
      setTarget(null);
      const u = new URL(location.href);
      if (nameRef.current) u.searchParams.set('project', nameRef.current); else u.searchParams.delete('project');
      history.replaceState(null, '', u);
      refused.current = why;
      setError(why);
    };
    const on = () => {
      const want = addressed();
      // back to the project shown (a second pick before the first arrived): the first's reply is dropped
      if (sameProject(want, nameRef.current, defaultName)) { asked++; setTarget(null); return; }
      setTarget(named(want, defaultName));
      if (DEMO) { setName(want); return; }
      const mine = ++asked;
      fetch('/api/state' + qFor(want)).then(r => r.json()).then((s: unknown) => {
        if (mine !== asked) return;
        if (isState(s)) { prefetched.current = { name: want, state: s }; setName(want); } else back(notABoard(s));
      }).catch(e => { if (mine === asked) back(String(e)); });
    };
    window.addEventListener('popstate', on);
    window.addEventListener(PICKED, on);
    return () => { window.removeEventListener('popstate', on); window.removeEventListener(PICKED, on); };
  }, []);

  useEffect(() => {
    const load = ++loads.current;
    snapshots.current = { pending: 0, at: '', held: null };
    shown = name;
    let stop = false;
    if (DEMO) {
      const onPm = (e: Event) => setLive(l => (l ? { ...l, at: Math.round(Date.now() / 1000), pm: (e as CustomEvent<PmVitals | null>).detail } : l));
      // a check's stand-in for a merge landing (T87): one more line in the cut on offer
      const onLanded = (e: Event) => setState(s => {
        const c = s?.releases?.cut, text = (e as CustomEvent<string>).detail;
        if (!s || !s.releases || !c) return s;
        const line = { text, kind: 'feature' as const, version: c.planned };
        return { ...s, releases: { ...s.releases, cut: { ...c, lines: [line, ...c.lines] }, versions: s.releases.versions.map(v => (v.version === c.planned ? { ...v, lines: [line, ...v.lines] } : v)) } };
      });
      const onAnswer = (e: Event) => setState(s => { const d = (e as CustomEvent<{ id: string; text: string }>).detail; return (s && pmAnswer(s, d.id, d.text)) ?? s; });
      if (SAMPLE) { window.addEventListener(SAMPLE_PM, onPm); window.addEventListener(SAMPLE_LANDED, onLanded); window.addEventListener(SAMPLE_ANSWER, onAnswer); }
      (SAMPLE ? sampleState(name) : fetch('demo/state.json').then(r => r.json()).then((s: BoardState) => shiftToNow(s)))
        .then(s => { if (stop) return; if (!name) defaultName = s.project.name; setLive(SAMPLE ? sampleLive(name) : null); setState(s); setTarget(null); setConnected(true); }).catch(e => setError(String(e)));
      return () => { stop = true; window.removeEventListener(SAMPLE_PM, onPm); window.removeEventListener(SAMPLE_LANDED, onLanded); window.removeEventListener(SAMPLE_ANSWER, onAnswer); };
    }
    // T173: on a bad link the board shown stays; keepLive asks again for the first load and the socket (connection.ts)
    let version = '';
    const onMessage = (data: unknown) => {
      let m: LiveMessage;
      try { m = JSON.parse(String(data)) as LiveMessage; } catch { return; }
      if (m.type === 'state' && isState(m.state)) {
        receive(m.state);
        // a bare address shows another project once a server with another default takes over (T908)
        if (!name) defaultName = m.state.project.name;
        if (!snapshots.current.pending && refused.current) { const note = refused.current; refused.current = null; setError(e => (e === note ? null : e)); }
      }
      if (m.type === 'pulse') setLive(m.live);
      // this page's key (T566): sent with each action, so New task's model is taken as the designer's pick
      if (m.type === 'key') liveKeys[name] = m.key;
      // a card host's reply as it streams (T453): to the open card chat, never into the state
      passDelta(m, window);
    };
    /** The first board: kept, and the socket can start; false for a reply that isn't one (the error says why). */
    const first = (s: unknown) => {
      if (stop) return false;
      // not a board (an unknown project on a fresh page): the error says why
      if (!isState(s)) { setError(notABoard(s)); return false; }
      // the first load keeps nothing; a switch drops the other project's pulse with its state, and the last note
      if (load > 1) { setLive(null); setError(null); }
      receive(s);
      setTarget(null);
      if (!name) defaultName = s.project.name;
      version = (welcomed.current ? welcomed.current.version : s.version) ?? '';
      welcomed.current = null;
      setHello(null);
      setUnopened(null);
      setLoaded(version || null);
      return true;
    };
    /** The first load: a board, or (T955) with no projects the welcome screen, asked again until the first one is there. */
    const ask = async () => {
      const r = await fetch('/api/state' + qFor(name), { signal: timeout(LOAD_TIMEOUT_MS) });
      // at the welcome, a reply that isn't JSON (a board that can't be built) is no board: the check says if the server's there
      const s: unknown = await r.json().catch(e => { if (!welcomed.current) throw e; return null; });
      if (stop || isState(s)) return first(s);
      // the check unanswered: whether there are projects isn't known, so it's asked again
      const h = await askHello().catch(e => { throw welcomed.current ? e : notABoard(s); });
      if (stop) return false;
      if (h && !h.projects.length) {
        if (!welcomed.current) { welcomed.current = h; setLoaded(h.version); }
        setHello(h);
        setUnopened(null);
        setError(null);
        throw NOT_YET;
      }
      const has = !!h && (!name || h.projects.some(p => p.name === name));
      // the project came between the two requests
      if (has && notABoard(s) === UNKNOWN) { setError(null); throw NOT_YET; }
      // not the welcome's to answer: the reply says why, as it did before
      if (!welcomed.current) return first(s);
      // the first project came, and the address names another: its board, at the bare address. What else it names (an item
      // to open, an idea, a document) is the other project's too, and IDs repeat: only how the page looks stays
      if (h && !has) {
        const u = new URL(location.href);
        for (const k of [...u.searchParams.keys()]) if (!['mode', 'theme', 'debug'].includes(k)) u.searchParams.delete(k);
        history.replaceState(null, '', u);
        setName('');
        return false;
      }
      // the server answers, the project's board doesn't open: said in the server's own words
      setUnopened(notABoard(s));
      setError(null);
      throw NOT_YET;
    };
    // a switch has the state already (the check above); the first load asks, and asks again until it has one
    const ready = prefetched.current?.name === name ? prefetched.current.state : null;
    prefetched.current = null;
    if (ready && !first(ready)) return () => { stop = true; };
    const end = keepLive({
      load: ready ? null : ask,
      // ?v= tells the server which version this page runs, so `ringmaster doctor` can list open pages
      open: () => new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/live${qFor(name)}${qFor(name) ? '&' : '?'}v=${encodeURIComponent(version)}`),
      onMessage,
      onConnected: up => { if (up) setError(null); else void leaveIfRemoved(); setConnected(up); },
      onLoadError: e => { if (e !== NOT_YET) setError(String(e)); },
      win: window,
      doc: document,
    });
    return () => { stop = true; end(); };
  }, [name, receive]);

  /** An action, and why it didn't go: `error` is the board's refusal in its own words; none when the network lost it
   *  (the header says that). */
  const send = async (a: BoardAction, away: boolean, optimistic?: (s: BoardState) => BoardState, revert?: (s: BoardState) => BoardState, at = shown, how: TouchHow = {}): Promise<Told> => {
    if (DEMO) {
      // the preview: the same rules as the server, in memory
      void optimistic;
      if (!current.current) return { ok: false };
      const r = apply(current.current, a), next = r.state;
      if (!next) { setError(r.error ?? 'refused'); return { ok: false, error: r.error ?? 'refused' }; }
      current.current = next;
      setState(next);
      return { ok: true };
    }
    // no network: said at once, nothing changed on screen, the text kept by the caller (T173)
    if (offlineNow()) { setLost(lostLine(a, 'offline')); return { ok: false }; }
    // the optimistic change, remembered so a lost action can take it back (the item it answered comes back to Your work)
    const undo: { before: BoardState | null; after: BoardState | null } = { before: null, after: null };
    if (optimistic) setState(s => { if (!s) return s; if (s !== undo.before) { undo.before = s; undo.after = optimistic(s); } return undo.after; });
    const load = loads.current;
    const batch = snapshots.current;
    if (optimistic) batch.pending++;
    flying++;
    try {
      const id = pressId(), to = pressTo(current.current, at);
      const without = away ? 'away' : how.hold || how.guard ? null : unsignedFor(a); // the tray's goes through its checks first (withTouch)
      let body: object = without ? { ...a, unsigned: without } : a;
      // the key is read at each try: a new server's socket brings a new one
      const post = (waits: boolean, going: boolean) => reach<ActionReply>(() => fetch('/api/action' + to, { method: 'POST', headers: { 'content-type': 'application/json', ...id, ...(liveKeys[at] ? { 'x-board-key': liveKeys[at] } : {}), ...(waits ? { 'x-board-key-wait': '1' } : {}) }, body: JSON.stringify(body), signal: timeout(ACTION_TIMEOUT_MS), ...(going ? { keepalive: true } : {}) }));
      // T885: with a key that died with its socket (a dropped link, a restarted server) the server does nothing and says 409;
      // the action goes again with the new socket's key. Never asked for by a page that is going, or for a project no
      // longer shown: no new key would come
      const key = liveKeys[at];
      let r = await post(!away && at === shown, away);
      if (r.status === 409) r = await post(false, await newKey(at, key));
      // T1011: one that approves something waits in the tray; the board did nothing with it yet, so what it changed here goes back
      const sign = r.status === 428 && how.hold ? (r.reply as { sign?: Sign }).sign : undefined;
      if (sign && how.hold) {
        const { before, after } = undo;
        if (load === loads.current) setState(s => (s && revert ? revert(s) : s === after && before ? before : s));
        how.hold(sign, at);
        return { ok: false, held: true };
      }
      // T803: a press that approves something goes again with the designer's touch
      const sent = await withTouch(a, r, signed => { body = signed; return post(false, false); }, how.guard);
      if ('r' in sent) r = sent.r;
      else { r = { status: 400, reply: { ok: false, error: sent.error } as ActionReply }; if (!revert && undo.after) setState(s => (s === undo.after ? undo.before : s)); }
      const { reply } = r;
      // a reply that lands after a switch belongs to the project left behind
      if (load !== loads.current) return { ok: reply.ok === true };
      // a refusal without a state (another origin, a second "updating"): `revert` takes back what this action changed (T319)
      if (isState(reply.state)) receive(reply.state);
      else if (!reply.ok && revert) setState(s => (s ? revert(s) : s));
      // the tray says why its own didn't go
      if (!reply.ok && how.guard) return { ok: false, error: reply.error ?? notABoard(reply) };
      if (!reply.ok) setError(revert && !isState(reply.state) ? `${(reply.error ?? notABoard(reply)).replace(/[.\s]+$/, '')}. ${a.kind === 'idea-model' ? "The model wasn't changed: pick it again." : "Your answer didn't go: send it again."}` : reply.error ?? notABoard(reply));
      else setLost(null);
      return reply.ok === true ? { ok: true } : { ok: false, error: reply.error ?? notABoard(reply) };
    } catch (e) {
      // the network lost it (or a proxy answered with its own page): the change is taken back and the header says so
      if (load === loads.current) {
        const why: Lost = (e as { name?: string } | null)?.name === 'TimeoutError' ? 'timeout' : 'offline';
        const { before, after } = undo;
        // `revert` takes back just what this action changed, whatever else moved meanwhile (T319)
        if (revert) setState(s => (s ? revert(s) : s));
        else if (after) setState(s => (s === after ? before : s));
        setLost(lostLine(a, why));
      }
      return { ok: false };
    } finally {
      if (optimistic && --batch.pending === 0 && batch.held && batch === snapshots.current) {
        setState(batch.held);
        batch.held = null;
      }
      flying--;
    }
  };
  const tell = useCallback((a: BoardAction, optimistic?: (s: BoardState) => BoardState, revert?: (s: BoardState) => BoardState, how?: TouchHow): Promise<Told> => {
    // inside told() (T804): this one action is its, keepalive when the page is going
    const t = telling;
    telling = null;
    // a held press whose board was switched away from: to its own project, and nothing changed on the board shown
    const elsewhere = t?.at !== undefined && t.at !== shown;
    const result = elsewhere ? send(a, t.away, undefined, undefined, t.at, how) : send(a, t?.away ?? false, optimistic, revert, shown, how);
    if (t) t.result = result;
    return result;
  }, [receive]); // eslint-disable-line react-hooks/exhaustive-deps -- `send` reads refs and setters only, as tell did
  const act = useCallback(async (a: BoardAction, optimistic?: (s: BoardState) => BoardState, revert?: (s: BoardState) => BoardState) => (await tell(a, optimistic, revert)).ok, [tell]);

  /** Restart PM (T50), Restart anyway (T172) or Start the PM (T954): "" when the board took it, else why not. */
  const restartAction = useCallback(async (kind: 'restart' | 'pm-restart-force' | 'pm-start'): Promise<string> => {
    if (DEMO) return kind === 'restart' ? sampleRestart(setLive) : kind === 'pm-start' ? sampleStart(setLive) : sampleForce(setLive);
    if (kind === 'pm-start' && offlineNow()) return START_OFFLINE; // nothing is sent
    const load = loads.current;
    try {
      const id = pressId(), to = pressTo(current.current), at = shown, start = kind === 'pm-start';
      // Start the PM opens an agent's window, so it carries the page's key, and waits for a new one as `send` does (T885)
      const post = (waits: boolean) => reach<ActionReply>(() => fetch('/api/action' + to, { method: 'POST', headers: { 'content-type': 'application/json', ...id, ...(start && liveKeys[at] ? { 'x-board-key': liveKeys[at] } : {}), ...(waits ? { 'x-board-key-wait': '1' } : {}) }, body: JSON.stringify({ kind } satisfies BoardAction), ...(start ? { signal: timeout(ACTION_TIMEOUT_MS) } : {}) }));
      const key = liveKeys[at];
      let r = await post(start);
      if (r.status === 409) { await newKey(at, key); r = await post(false); }
      const { reply } = r;
      if (load === loads.current && isState(reply.state)) receive(reply.state);
      return reply.ok ? '' : reply.error;
    } catch (e) { return kind === 'pm-start' ? START_UNHEARD : String(e); } // no reply, or none that reads: it may have been taken
  }, [receive]);
  const restartPm = useCallback(() => restartAction('restart'), [restartAction]);
  const restartPmForce = useCallback(() => restartAction('pm-restart-force'), [restartAction]);
  const startPm = useCallback(() => restartAction('pm-start'), [restartAction]);
  const switchPmHarness = useCallback(async (pick: { harness: 'claude' | 'agy' | 'codex'; model?: string; effort?: 'low' | 'medium' | 'high' | 'xhigh' | 'max'; restart?: boolean }): Promise<string> => {
    const body = { kind: 'pm-harness', ...pick } satisfies BoardAction;
    if (DEMO) {
      if (!current.current) return 'no board state';
      const r = apply(current.current, body) as { state?: BoardState; error?: string };
      if (!r.state) return r.error ?? 'refused';
      current.current = r.state;
      setState(r.state);
      return '';
    }
    const load = loads.current;
    try {
      const id = pressId(), to = pressTo(current.current);
      const { reply } = await reach<ActionReply>(() => fetch('/api/action' + to, { method: 'POST', headers: { 'content-type': 'application/json', ...id }, body: JSON.stringify(body) }));
      if (load === loads.current && isState(reply.state)) receive(reply.state);
      return reply.ok ? '' : reply.error;
    } catch (e) { return String(e); }
  }, [receive]);

  const dismissLost = useCallback(() => setLost(null), []);
  const silence = useCallback(async (key: string, choice: Silence): Promise<string> => {
    if (DEMO) {
      // the preview: kept in memory, as the server keeps it in the state folder
      const until = choice === 'off' ? null : silenceUntil(choice);
      setState(s => { if (!s) return s; const { [key]: _, ...rest } = s.silences ?? {}; return { ...s, silences: until ? { ...rest, [key]: new Date(until).toISOString() } : rest }; });
      return '';
    }
    try {
      // silencing twice is silencing once, so it goes again with no ID
      const to = pressTo(current.current);
      const { reply } = await reach<{ ok: boolean; error?: string; until?: string | null }>(() => fetch('/api/silence' + to, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key, for: choice }), signal: timeout(ACTION_TIMEOUT_MS) }));
      if (!reply.ok) return reply.error ?? 'refused';
      // the push with the new state follows; until then the reply's time shows
      setState(s => { if (!s) return s; const { [key]: _, ...rest } = s.silences ?? {}; return { ...s, silences: reply.until ? { ...rest, [key]: reply.until } : rest }; });
      return '';
    } catch (e) { return String(e); }
  }, []);

  const view = useCallback((ids: string[]) => {
    if (DEMO) { const w = window as { __viewed?: string[] }; w.__viewed = [...(w.__viewed ?? []), ...ids]; return; }
    void fetch('/api/action' + q(), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'viewed', ids } satisfies BoardAction), signal: timeout(ACTION_TIMEOUT_MS) }).catch(() => {});
  }, []);

  const fresh = useCallback(async (at: string) => {
    const load = loads.current;
    try {
      const s: unknown = await (await fetch('/api/state' + qFor(at), { signal: timeout(LOAD_TIMEOUT_MS) })).json();
      if (!isState(s)) return null;
      if (load === loads.current && at === shown) receive(s);
      return s;
    } catch { return null; }
  }, [receive]);

  return { state, hello, unopened, live, connected, loaded, error, lost, dismissLost, act, tell, fresh, restartPm, restartPmForce, startPm, switchPmHarness, silence, view, switching: target };
}

/** The preview's Restart PM (no server, no PM): `?restartrefuse` refuses as a member's open question would; else the
 *  steps play out over a few seconds, ending in a fresh session (small context, no compactions). */
function sampleRestart(setLive: (f: (l: Live | null) => Live | null) => void): Promise<string> {
  if (new URLSearchParams(location.search).has('restartrefuse')) return Promise.resolve('eng3 asked the PM a question 4m ago with no answer yet: the PM answers first, then Restart');
  const at = new Date().toISOString();
  const step = (s: NonNullable<PmVitals['restart']>['step'], fresh = false) => setLive(l => (l?.pm ? { ...l, at: Math.round(Date.now() / 1000), pm: { ...l.pm, ...(fresh ? { tokens: 31_000, compactions: 0, state: 'idle' as const, since: Date.now() } : {}), restart: { at, updated: new Date().toISOString(), step: s } } } : l));
  step('waiting');
  const plan: [number, () => void][] = [[1500, () => step('handoff')], [4500, () => step('restarting')], [6000, () => step('done', true)]];
  for (const [ms, f] of plan) setTimeout(f, ms);
  return Promise.resolve('');
}

/** The preview's Restart anyway (T172): the board's steps over a few seconds (ending, then no PM while the window opens),
 *  ending in a fresh session; `?restartrefuse` refuses as a pid that isn't the PM's would. */
function sampleForce(setLive: (f: (l: Live | null) => Live | null) => void): Promise<string> {
  if (new URLSearchParams(location.search).has('restartrefuse')) return Promise.resolve("pid 4242 doesn't look like the PM's Claude (claude --name pm-sample-app in ~/Projects/sample-app), so the board won't end it: end it in its window");
  const at = new Date().toISOString();
  const step = (s: NonNullable<PmVitals['restart']>['step'], pm: Partial<PmVitals> = {}) => setLive(l => (l?.pm ? { ...l, at: Math.round(Date.now() / 1000), pm: { ...l.pm, stuck: undefined, ...pm, restart: { at, updated: new Date().toISOString(), step: s, forced: true } } } : l));
  step('ending');
  const plan: [number, () => void][] = [
    [1500, () => step('opening', { state: 'down', since: Date.parse(at), tokens: null, cost: null })],
    [5000, () => step('done', { state: 'idle', since: Date.now(), tokens: 24_000, cost: 0.04, compactions: 0 })],
  ];
  for (const [ms, f] of plan) setTimeout(f, ms);
  return Promise.resolve('');
}

/** The preview's Start the PM (T954; `?pm=none` has none running): the window, then a PM; `?startrefuse` refuses as a
 *  machine with no terminal would. */
function sampleStart(setLive: (f: (l: Live | null) => Live | null) => void): Promise<string> {
  if (new URLSearchParams(location.search).has('startrefuse')) return Promise.resolve("The machine config has no terminal, so the board can't open the PM's window: run ringmaster pm in the project's folder");
  const at = new Date().toISOString();
  const step = (s: NonNullable<PmVitals['restart']>['step'], pm: Partial<PmVitals> = {}, unit?: string) => setLive(l => (l ? { ...l, at: Math.round(Date.now() / 1000), pm: { state: 'down', since: Date.parse(at), tokens: null, cost: null, ...pm, restart: { at, updated: new Date().toISOString(), step: s, forced: true, start: true, ...(unit ? { unit } : {}) } } } : l));
  step('opening');
  setTimeout(() => step('opening', {}, 'sample-app-pm-1'), 1500);
  setTimeout(() => step('done', { state: 'working', since: Date.now(), tokens: 24_000, cost: 0.04 }), 6000);
  return Promise.resolve('');
}

/** An image the page can show: an http(s) URL as is, a local path or file:// URL through the server. */
export function imageSrc(pathOrUrl: string) {
  if (/^https?:\/\//.test(pathOrUrl)) return pathOrUrl;
  if (DEMO) return pathOrUrl; // the preview's snapshot points its images at files beside the page
  const p = pathOrUrl.replace(/^file:\/\//, '');
  return `/api/file?${project() ? `project=${encodeURIComponent(project())}&` : ''}path=${encodeURIComponent(p)}`;
}
/** A saved concept (T508): knowledge/<slug>.md as the board serves it (core/board/server.mjs /api/knowledge). */
export const knowledgeUrl = (slug: string) => `/api/knowledge?${project() ? `project=${encodeURIComponent(project())}&` : ''}slug=${encodeURIComponent(slug)}`;
export const isImage = (s?: string) => !!s && /\.(png|jpe?g|webp|gif|avif)$/i.test(s);

/** A to-do's images (D257): what the board takes, as the server checks it (core/board/actions.mjs IMAGE). */
export const IMAGE = { most: 4, bytes: 5 * 1024 * 1024, types: ['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml'] };
/** A to-do's screen recordings (T229), within the same 4 (core/board/actions.mjs RECORDING): MP4, MOV or WebM, 30 MB. */
export const RECORDING = { bytes: 30 * 1024 * 1024, types: ['video/mp4', 'video/quicktime', 'video/webm'] };
/** A long paste kept as a file (T654, core/board/actions.mjs TEXT): a paste over 1,500 characters or 30 lines becomes a
 *  .txt attachment beside the images (in their 4), 1 MB at most; it never counts toward the box's cap. */
export const TEXT = { chars: 1500, lines: 30, bytes: 1024 * 1024 };
/** Whether a paste goes as a file rather than into the box (T654). */
export const pastesAsFile = (t: string) => t.length > TEXT.chars || t.split('\n').length > TEXT.lines;
/** A stored path (or its attachment URL, whose path= comes last) is a pasted text's (T654), or the preview's blob: URL
 *  marked #text. */
export const isText = (s?: string) => !!s && (/\.(txt|md)$/i.test(s.split('#')[0]) || /^blob:.*#text$/.test(s));
/** A recording's type by its name, for a file the browser gives no type (a .mov on some desktops). */
const VIDEO_EXT: Record<string, string> = { mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm' };
/** The type a file is sent as: its own, or a recording's by its name when the browser gives none. */
export function typeOf(f: Blob): string {
  if (f.type) return f.type;
  const ext = (f as File).name?.split('.').pop()?.toLowerCase() ?? '';
  return VIDEO_EXT[ext] ?? '';
}
/** A to-do's attachment is a recording (T229): a stored path ending .mp4, .mov or .webm, or the preview's blob: URL
 *  marked #recording. */
// a path, or the attachment URL that ends in one (its path= comes last)
export const isRecording = (s?: string) => !!s && (/\.(mp4|mov|webm)$/i.test(s.split('#')[0]) || /^blob:.*#recording$/.test(s));
const mb = (n: number) => `${(n / 1024 / 1024).toFixed(1).replace(/\.0$/, '')} MB`;
/** Why a file can't be a to-do's image (or, with `recordings`, its recording, T229), by its type and size, before it is
 *  sent (the server checks its bytes too: an SVG's content, T200). The page shows an SVG only through <img>, which never
 *  runs its script. */
export function refusal(f: Blob, recordings = false): string {
  const type = typeOf(f);
  if (recordings && RECORDING.types.includes(type)) return f.size > RECORDING.bytes ? `That recording is ${mb(f.size)}; the most is 30 MB` : '';
  const takes = recordings ? 'images can be PNG, JPEG, WebP or SVG; recordings MP4, MOV or WebM' : 'images can be PNG, JPEG, WebP or SVG';
  if (type === 'image/gif') return `That's a GIF: ${takes}`;
  if (!recordings && type.startsWith('video/')) return 'A question takes images only, not recordings';
  if (!IMAGE.types.includes(type)) return `That isn't ${recordings ? 'an image or a recording' : 'an image'}: ${takes}`;
  if (f.size > IMAGE.bytes) return `That image is ${mb(f.size)}; the most is 5 MB`;
  return '';
}
/** Sends a to-do's image (or, with `recordings`, a recording, T229) to the server, which keeps it; its path, for the to-do's `images`. The preview keeps it in
 *  the page (a blob: URL, gone on reload). */
export async function upload(f: Blob, recordings = false): Promise<UploadReply> {
  const no = refusal(f, recordings);
  if (no) return { ok: false, error: no };
  const type = typeOf(f), recording = RECORDING.types.includes(type);
  if (DEMO) return { ok: true, image: URL.createObjectURL(f) + (recording ? '#recording' : '') };
  flying++;
  try {
    const r = await fetch('/api/upload' + q(), { method: 'POST', headers: { 'content-type': type }, body: f });
    return (await r.json()) as UploadReply;
  } catch (e) {
    return { ok: false, error: `The ${recording ? 'recording' : 'image'} didn't reach the board (${String(e)})` };
  } finally {
    flying--;
  }
}
/** Sends a long paste (T654) to the server, which keeps it as a .txt; its path, for the item's `images`. */
export async function uploadText(text: string): Promise<UploadReply> {
  const f = new Blob([text], { type: 'text/plain' });
  if (f.size > TEXT.bytes) return { ok: false, error: `That text is ${mb(f.size)}; the most is 1 MB` };
  if (DEMO) return { ok: true, image: URL.createObjectURL(f) + '#text' };
  flying++;
  try {
    const r = await fetch('/api/upload' + q(), { method: 'POST', headers: { 'content-type': 'text/plain; charset=utf-8' }, body: f });
    return (await r.json()) as UploadReply;
  } catch (e) {
    return { ok: false, error: `The text didn't reach the board (${String(e)})` };
  } finally {
    flying--;
  }
}
/** Where the page shows a to-do's image from. */
export function attachmentSrc(image: string) {
  if (DEMO || /^(blob:|data:|https?:)/.test(image)) return image; // the preview's, kept in the page or bundled
  return `/api/attachment?${project() ? `project=${encodeURIComponent(project())}&` : ''}path=${encodeURIComponent(image)}`;
}

/** A hidden member's screen (T289: Watch): its tmux pane's lines with their ANSI colours, `cols` wide. */
export type Screen = { ok: true; text: string; cols: number | null; at: string; attach?: string; ssh?: Ssh | null } | { ok: false; error: string };
/** Whether the laptop takes SSH (T618, on the PM's screen only; null until the server's first read lands). */
export type Ssh = { on: boolean; via: 'tailscale' | 'sshd' | null; user: string; host: string };
/** One read gives up after SCREEN_TIMEOUT_MS (or when `signal` aborts), so a hung request never stops Watch's refresh. */
export const SCREEN_TIMEOUT_MS = 5000;
export async function screenOf(member: string, signal?: AbortSignal): Promise<Screen> {
  const ctl = new AbortController(), stop = () => ctl.abort();
  const timer = setTimeout(stop, SCREEN_TIMEOUT_MS);
  if (signal?.aborted) stop(); else signal?.addEventListener('abort', stop, { once: true });
  try {
    const r = await fetch(`/api/screen?${project() ? `project=${encodeURIComponent(project())}&` : ''}member=${encodeURIComponent(member)}`, { signal: ctl.signal });
    return await (r.json() as Promise<Screen>);
  } finally { clearTimeout(timer); signal?.removeEventListener('abort', stop); }
}
/** Open terminal (T289): a terminal window on the laptop attached to the member's tmux session; the server refuses
 *  any request that isn't from the laptop itself. */
export async function openTerminal(member: string): Promise<{ ok: boolean; error?: string }> {
  const r = await fetch(`/api/terminal?${project() ? `project=${encodeURIComponent(project())}&` : ''}member=${encodeURIComponent(member)}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}', signal: timeout(ACTION_TIMEOUT_MS) });
  return r.json() as Promise<{ ok: boolean; error?: string }>;
}
/** The board is open on the laptop itself (not the phone through tailscale serve): Open terminal shows. Not [::1]: the
 *  server listens on 127.0.0.1 only. */
export const onLaptop = () => ['localhost', '127.0.0.1'].includes(location.hostname);

/** The Month screen's days (T471, GET /api/month): the 30 local days ending on `end`, worked out on the server from the
 *  daily rows; or (T495) the calendar `month` (YYYY-MM). Asked once a page load for each `end` or month; a failed ask
 *  is asked again at the next open. The preview build has the sample's (e2e/fixture/month-t471.json), moved to end
 *  today, or on the month's last day. */
const months = new Map<string, Promise<MonthReply>>();
export function monthOf(end: string, month?: string): Promise<MonthReply> {
  const key = month ?? end;
  const had = months.get(key);
  if (had) return had;
  const asked: Promise<MonthReply> = DEMO
    ? import('../e2e/fixture/month-t471.json').then(m => {
      const sample = m.default as unknown as MonthReply;
      return month ? sampleMonth(sample, month, end) : shiftMonth(sample, end);
    })
    : fetch(`/api/month?${month ? `month=${encodeURIComponent(month)}` : `end=${encodeURIComponent(end)}`}`, { signal: timeout(LOAD_TIMEOUT_MS) }).then(r => {
      if (!r.ok) throw new Error(`the board answered ${r.status}`);
      return r.json() as Promise<MonthReply>;
    });
  asked.catch(() => months.delete(key));
  months.set(key, asked);
  return asked;
}

/** Done to main for the project open (T525, GET /api/landed): its days for Month's window (the 30 ending `end`, or the
 *  calendar `month`) and its releases. Asked once a page load for each project and window; a failed ask is asked again
 *  at the next open. The preview build has the sample's (e2e/fixture/landed-t525.json), moved to end today. */
const landeds = new Map<string, Promise<LandedReply>>();
export function landedOf(end = localDay(), month?: string): Promise<LandedReply> {
  const key = `${project()}|${month ?? end}`;
  const had = landeds.get(key);
  if (had) return had;
  const asked: Promise<LandedReply> = DEMO
    ? import('../e2e/fixture/landed-t525.json').then(async m => {
      const r = shiftLanded(m.default as unknown as LandedReply, end);
      if (!SAMPLE) return r;
      // the sample's releases, as its Metrics names them (T576, sample-data.ts)
      const [snaps, st] = await Promise.all([import('../e2e/fixture/metrics.json'), import('../e2e/fixture/state.json')]);
      return sampleLanded(r, sampleVersions(snaps.default as unknown as MetricsSnapshot[], (st.default as unknown as BoardState).completed.releases));
    })
    : fetch(`/api/landed?${project() ? `project=${encodeURIComponent(project())}&` : ''}${month ? `month=${encodeURIComponent(month)}` : `end=${encodeURIComponent(end)}`}`, { signal: timeout(LOAD_TIMEOUT_MS) }).then(r => {
      if (!r.ok) throw new Error(`the board answered ${r.status}`);
      return r.json() as Promise<LandedReply>;
    });
  asked.catch(() => landeds.delete(key));
  landeds.set(key, asked);
  return asked;
}

/** What a Drop would delete now (T1028, GET /api/idea-drop), or why it can't be dropped. The preview says it of its own state. */
export async function askDrop(state: BoardState, id: string, study?: string): Promise<DropAsk | { ok: false; error: string }> {
  if (DEMO) {
    const i = (state.ideas ?? []).find(x => x.id === id), one = i?.studies?.find(s => s.name === study);
    if (!i) return { ok: false, error: `no idea ${id} on this board` };
    const whole = !one || i.id === `study:${one.name}` || (i.studies!.length === 1 && i.cards.every(c => c === one.card || one.cards?.includes(c)));
    const tasks = (whole ? i.tasks : one!.tasks) ?? [], studies = whole ? i.studies ?? [] : [one!];
    if (tasks.length) return { ok: false, error: dropTasks({ id, whole, study, tasks }) };
    const l = { id, whole, ...(one ? { study: one.name } : {}), chat: i.from === 'brainstorm' || i.from === 'question', studies, aside: whole ? (i.shelved ?? []).map(c => c.id) : [],
      notes: whole ? state.todo.flatMap(t => (t.id && i.cards.includes(t.id) ? [t.id] : [])) : one!.notes ?? [], items: studies.flatMap(s => (s.look ? [s.look] : [])), under: whole ? [] : i.studies!.filter(s => s.of === one!.name), kept: [], asks: [] };
    return { ok: true, id, whole, key: 'sample', ...dropWords(l) };
  }
  const p = project();
  try {
    const r = await fetch(`/api/idea-drop?${p ? `project=${encodeURIComponent(p)}&` : ''}id=${encodeURIComponent(id)}${study ? `&study=${encodeURIComponent(study)}` : ''}`, { signal: timeout(LOAD_TIMEOUT_MS) });
    return (await r.json()) as DropAsk | { ok: false; error: string };
  } catch { return { ok: false, error: 'The board couldn’t say what goes with it: check that it’s running, then try again' }; }
}

/** A card's chat (T453, GET /api/card-chat, T451): its lines, oldest first, and its history (T503). Rejects on a refusal or a lost link (the
 *  chat says so and keeps what it had). The preview has the sample's (e2e/fixture/card-chats.json). */
export async function cardChat(id: string): Promise<CardThread> {
  if (DEMO) {
    const all = (await import('../e2e/fixture/card-chats.json')).default as unknown as { lines: Record<string, CardChatLine[]>; history?: Record<string, CardHistoryEntry[]> };
    return { lines: all.lines[id] ?? [], history: all.history?.[id] ?? [] };
  }
  const p = project();
  const r = await fetch(`/api/card-chat?${p ? `project=${encodeURIComponent(p)}&` : ''}id=${encodeURIComponent(id)}`, { signal: timeout(LOAD_TIMEOUT_MS) });
  const reply = (await r.json()) as CardChatReply;
  if (!reply.ok) throw new Error(reply.error);
  return { lines: Array.isArray(reply.lines) ? reply.lines : [], history: Array.isArray(reply.history) ? reply.history : [] };
}
/** What was said about an idea outside its chat (T1030, GET /api/said-elsewhere), oldest first. Rejects on a refusal or a lost
 *  link. The preview has none. */
export async function saidOn(id: string): Promise<SaidElsewhere[]> {
  if (DEMO) return [];
  const p = project();
  const r = await fetch(`/api/said-elsewhere?${p ? `project=${encodeURIComponent(p)}&` : ''}id=${encodeURIComponent(id)}`, { signal: timeout(LOAD_TIMEOUT_MS) });
  const reply = (await r.json()) as SaidElsewhereReply;
  if (!reply.ok) throw new Error(reply.error);
  return Array.isArray(reply.rows) ? reply.rows : [];
}
/** The cards and cards' chats a search finds (T1031, GET /api/find-cards): their words aren't on the board's state. */
export async function cardsSaid(query: string): Promise<{ tasks: { id: string; title: string }[]; chats: FoundChat[] }> {
  if (DEMO) return { tasks: [], chats: [] };
  const p = project();
  const r = await fetch(`/api/find-cards?${p ? `project=${encodeURIComponent(p)}&` : ''}q=${encodeURIComponent(query)}`, { signal: timeout(LOAD_TIMEOUT_MS) });
  const reply = (await r.json()) as FindCardsReply;
  if (!reply.ok) throw new Error(reply.error);
  return { tasks: reply.tasks ?? [], chats: reply.chats ?? [] };
}
/** A card's story (T570, GET /api/story, core/board/holder.mjs cardStory): its lines, newest first. Rejects on a
 *  refusal or a lost link (Watch says so and keeps what it had). The preview has none. */
export async function storyOf(id: string, activity = false) {
  if (DEMO) return { lines: [], activity: [] };
  const p = project();
  const r = await fetch(`/api/story?${p ? `project=${encodeURIComponent(p)}&` : ''}id=${encodeURIComponent(id)}${activity ? '&activity=1' : ''}`, { signal: timeout(LOAD_TIMEOUT_MS) });
  const reply = (await r.json()) as StoryReply;
  if (!reply.ok) throw new Error(reply.error);
  return { lines: Array.isArray(reply.lines) ? reply.lines : [], activity: Array.isArray(reply.activity) ? reply.activity : [] };
}
/** This page's key (T566) once the live socket has brought it, or '' after 3 s without one: a page's first read is
 *  often ahead of its socket, and the feedback routes keep why a report is held, and its words, for the key. */
async function pageKey(): Promise<string> {
  for (let i = 0; !liveKeys[shown] && i < 30; i++) await new Promise(res => setTimeout(res, 100));
  return liveKeys[shown] ?? '';
}
async function feedbackGet<T>(route: string, id?: string): Promise<T> {
  const p = project(), q = new URLSearchParams({ ...(p ? { project: p } : {}), ...(id ? { id } : {}) }), key = await pageKey();
  const r = await fetch(`/api/${route}?${q}`, { headers: key ? { 'x-board-key': key } : {}, signal: timeout(LOAD_TIMEOUT_MS) });
  const reply = (await r.json()) as (T & { ok: true }) | { ok: false; error?: string };
  if (!reply.ok) throw new Error(reply.error ?? 'The board server refused');
  return reply;
}
/** The feedback intake (T820, GET /api/feedback): each report's checked fields, none of its words. Rejects on a refusal
 *  or a lost link. The preview has none. */
export const feedbackReports = async (): Promise<FeedbackReport[]> => (DEMO ? [] : (await feedbackGet<FeedbackReply>('feedback')).reports);
/** One report's own words (GET /api/feedback-quote): asked for only when the designer opens the quote, and kept nowhere. */
export const feedbackQuote = (id: string): Promise<FeedbackQuote> => feedbackGet<FeedbackQuote>('feedback-quote', id);
/** A card's thread and its history (T503): what cardChat brings. */
export type CardThread = { lines: CardChatLine[]; history: CardHistoryEntry[] };
