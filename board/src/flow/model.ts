import { maxLanes } from './layout';
import { signalFor, type Signal } from './signals';
import type { BoardState, DeployState, Holder, Todo, Wait } from '../../../core/types';
import { releaseLine } from '../release-lists';
import { day } from '../time';

export type History = {
  backs: { at: string; why: string | null; notice: string | null }[]
  queue: { at: string; state: string }[]
  queuedAt?: string
  rounds: { at: string; outcome: string; queuedAt: string | null; started: string | null; roundAt: string | null; culprit: boolean; runs: { step: string; secs: number; verdict: string }[] }[]
};
export type Feed = { cards: Record<string, History>; last: { at: string; outcome: string } | null };
export type Card = {
  id: string; title: string; wait: string; member?: string; age: number; history?: History;
  context?: Signal; version?: string | null; failed?: boolean; progress?: number; held?: boolean;
  /** a done line that names no card (T800): a row with its words, no chip and no number */
  plain?: boolean;
  /** T815: who has it, over its chip in Building to Landing CI: PM while the PM does, no one while it waits on you,
   *  else its member */
  who?: string;
  /** T836: why a failed card stopped, in full; its `age` counts from then */
  reason?: string;
};
export const names = ['Queued', 'Building', 'Review', 'PR checks', 'Landing CI', 'Ready', 'Release', 'Deploy', 'Prod'];

/** A version's summary line, "v0.36.0 released: mixers and pool glow": the version's heading, never one of its cards. */
const SUMMARY = /^v\d+(?:\.\d+)*\S*\s+released\b[:\s-]*/i;
/** The card a done line merged: its final bracket's first card code (core/board/progress.mjs finalCodes). */
export function codeOf(text: string) {
  const m = /\(([^()]*)\)[\s.]*$/.exec(text);
  return [...(m?.[1] ?? '').matchAll(/\b([A-Z]{1,4}\d+[a-z]?)\b/g)].map(x => x[1]).find(c => !/^[DFQ]\d+$/.test(c));
}
export type Tag = { tag: string; date: string | null; heading?: string; lines: { id?: string; text: string }[]; deploy?: DeployState };
/**
 * T824: a version's way from planned to production, from what the board already sends (completed, releases): `next`, the
 * one to cut (Release); `later`, the planned ones after it (Ready); `waiting`, the tags newer than the deployed one and
 * not deployed themselves, newest first (Deploy); `live`, the version deployed last (Prod); `past`, the other tags
 * (Prod's panel), one a newer version was deployed over among them. A project with no deploy command records no deploys:
 * its newest tag waits and no version is live.
 * Each tag's summary line is its heading and the rest its lines (T800).
 */
export function versionsOf(state: BoardState) {
  const deploy = state.releases?.deploy ?? null;
  const lines = state.completed?.lines ?? [];
  const tags: Tag[] = (state.completed?.releases ?? []).map(r => {
    const own = lines.filter(l => l.release === r.tag);
    const summary = own.find(l => SUMMARY.test(l.text));
    const heading = summary?.text.replace(SUMMARY, '').trim();
    return { tag: r.tag, date: r.date, lines: own.filter(l => l !== summary),
      ...(heading ? { heading: heading[0].toUpperCase() + heading.slice(1) } : {}),
      ...(deploy?.versions[r.tag] ? { deploy: deploy.versions[r.tag] } : {}) };
  });
  const [next, ...later] = (state.doneGroups ?? []).filter(g => g.status === 'planned');
  const when = (t?: Tag) => Date.parse(t?.deploy?.deployedAt ?? '') || 0;
  const live = tags.reduce<Tag | undefined>((best, t) => when(t) > when(best) ? t : best, undefined);
  const waiting = deploy ? tags.slice(0, live ? tags.indexOf(live) : undefined).filter(t => !when(t)) : tags.slice(0, 1);
  return { deploy, next, later, waiting, live, past: tags.filter(t => t !== live && !waiting.includes(t)) };
}
// T783's Dec 12 p90 minutes. Review and checks share one interval.
const limits = [80.1, 30.6, 33.4, 33.4, 8.9, 137.7];
export function elapsed(n: number) {
  if (!Number.isFinite(n)) return '';
  if (n < 1) return Math.floor(n * 60) + 's';
  if (n < 60) return Math.floor(n) + 'm';
  if (n < 1440) return Math.floor(n / 60) + 'h ' + Math.floor(n % 60) + 'm';
  return Math.floor(n / 1440) + 'd ' + Math.floor(n / 60 % 24) + 'h';
}

/** T809: how far along the Building line a card sits. Its start until the member's first step report, then
 *  step / steps (a brief with no `## Steps` list: step / (step + 1), each report a move right), held short of the far
 *  end until the member reports done and the card leaves Building. Never its age: that pinned cards at the end. */
export function building(step?: number, steps?: number) {
  if (!step) return 0;
  return Math.min(.9, steps ? step / steps : step / (step + 1));
}

/** T836: why a card is stopped and since when: what turns its station red. A question to the PM, a hold and a slow
 *  suite stop nothing. Nor does a landing's send-back once someone is on it, though its holder says so until the fix is
 *  reviewed: its member building again, or a done or a checks run since. */
function stopped(i: number, h?: Holder, wait?: Wait, checks?: string, f?: { at?: string; doneAt?: string }, seen?: string | null) {
  if (wait?.kind === 'blocked') return { reason: 'Blocked: ' + wait.text, at: wait.at ?? h?.at };
  if (h?.lead === 'PM · landing failed' && i !== 1 && ![f?.doneAt, f?.at].some(t => Date.parse(t ?? '') > Date.parse(h.at ?? ''))) return { reason: 'Landing failed', at: h.at };
  if (checks === 'failed') return { reason: 'PR checks failed', at: f?.at ?? h?.at };
  if (!h?.red) return undefined;
  // red while "building": the watchdog has heard nothing from its member since `seen` (core/board/holder.mjs)
  return h.lead.endsWith(' building') ? { reason: `Blocked: ${h.who} silent`, at: seen ?? undefined } : { reason: 'Blocked: ' + h.lead, at: h.at };
}

export function stations(state: BoardState, feed?: Feed, now = Date.now()) {
  const lists = names.map((): Card[] => []);
  const seen = new Set<string>();
  const age = (at?: string) => Math.max(0, (now - Date.parse(at ?? '')) / 60000);
  const { stages, facts, members, started } = state.progress;
  const add = (i: number, card: Card) => {
    if (seen.has(card.id)) return;
    seen.add(card.id);
    lists[i].push(card);
  };
  function active(t: Partial<Todo>, fallback: number) {
    const id = t.id ?? 'Queued ' + (lists[0].length + 1);
    const s = stages[id], h = state.holders?.[id], f = facts?.[id], history = feed?.cards[id];
    const member = s?.who ?? Object.keys(members).find(m => members[m].includes(id));
    const i = fallback === 0 ? 0 : s ? ({ queued: 0, briefed: 0, building: 1, review: 2, you: 2, checks: 3, landing: 4, merged: 5 })[s.stage] : fallback;
    const at = [t.at, h?.at ?? s?.since ?? t.at, f?.doneAt ?? h?.at, f?.doneAt ?? f?.at ?? h?.at, history?.queuedAt ?? h?.at][i];
    const waiting = i === 1 && member ? state.waiting?.[member] : undefined;
    const worker = i === 1 && member ? state.watch?.people?.[member] : undefined;
    // past Building a member's block shows on the one card the server gave it (holder.mjs)
    const stop = stopped(i, h, waiting ?? (h?.red && member ? state.waiting?.[member] : undefined), s?.checks?.state, f, worker?.lastSeen);
    const context = worker?.parked || worker?.job || f?.last?.text;
    const reason = [history?.queue.at(-1)?.state ?? 'Ready for pickup', f?.last?.text ?? 'Building',
      s?.stage === 'you' ? 'Waiting for you' : 'Waiting for PM', s?.checks?.state ?? 'Checking',
      f?.running ?? f?.waiting?.on ?? 'Waiting for landing', 'Awaiting release'][i];
    // whoever has it now (core/board/holder.mjs): the server names the builder on every card, also one that waits
    const yours = h ? h.kind === 'you' : s?.stage === 'you';
    const who = i < 1 || i > 4 || yours ? undefined : h?.kind === 'pm' ? 'PM' : member;
    add(i, { id, title: t.text || id, member, who, age: age(stop ? stop.at : at), history, held: !!t.hold,
      context: context ? signalFor(context) ?? { station:i, label:context, kind:worker?.lost || worker?.limit ? 'Stop' : worker?.parked ? 'Wait' : 'Info' } : undefined,
      progress: i === 1 ? building(s?.step, s?.steps) : undefined,
      wait: t.hold?.reason || waiting?.text || h?.lead || reason, failed: !!stop, reason: stop?.reason });
  }
  state.next.forEach(t => active(t, 0));
  started.forEach(t => active(t, 1));
  state.inReview?.forEach(t => active(t, 2));
  // Stages also contains closed and finished cards with stale reviews.
  // Only an active assignment or the runner can add a missing board row.
  for (const id of Object.values(members).flat()) {
    if (!seen.has(id) && stages[id]?.stage === 'building') active({ id }, 1);
  }
  for (const id of state.landingProgress?.cards ?? []) {
    if (!seen.has(id)) active({ id }, 4);
  }
  // T824: landed lines no version holds and the versions after the next; the next; the tags to deploy; the one deployed
  let plain = 0;
  // each version's panel lists all its lines: a card two versions name has a row in both, and one chip
  const rows = names.map((): Card[] => []);
  const line = (i: number, raw: string, id: string | undefined, version: string | null, wait: string, at?: string | null, failed?: boolean) => {
    if (SUMMARY.test(raw)) return;
    const code = id ?? codeOf(raw);
    const card: Card = { id: code ?? 'Line ' + ++plain, plain: !code || undefined, title: releaseLine(raw).text, version,
      history: code ? feed?.cards[code] : undefined, age: age(at ?? undefined), wait, failed };
    rows[i].push(card);
    add(i, card);
  };
  const { deploy, next, later, waiting, live } = versionsOf(state);
  for (const g of state.doneGroups ?? []) if (g.status === 'none') for (const t of g.cards) line(5, t.text, t.id, null, 'Awaiting release', t.at);
  for (const g of next ? [next, ...later] : []) for (const t of g.cards) line(g === next ? 6 : 5, t.text, t.id, g.version, 'Planned for ' + g.version, t.at);
  for (const t of waiting) for (const l of t.lines) line(7, l.text, undefined, t.tag,
    'Tagged ' + t.tag + (deploy ? ' · to deploy' : ''), t.date, !!t.deploy?.deployFailed);
  if (live) for (const l of live.lines) line(8, l.text, undefined, live.tag, 'Deployed ' + live.tag + ' · ' + day(live.deploy!.deployedAt!), live.deploy!.deployedAt);
  const failed = waiting.find(t => t.deploy?.deployFailed); // not always the newest: one tagged since hasn't been tried
  const paused = state.landing?.startsWith('Landing paused');
  return lists.map((cards, i) => {
    // a card a later version already holds waits for that version: it makes Ready no bottleneck
    const longest = (of: Card[]) => Math.max(-Infinity, ...of.filter(c => i !== 5 || !c.version).map(c => c.age).filter(Number.isFinite));
    // T836: a station a card stopped counts from that card's stop, and draws it even past its lanes
    const bad = i < 5 ? cards.filter(c => c.failed) : [], well = cards.filter(c => !bad.includes(c));
    if (bad.length && cards.length > maxLanes(true)) cards = [...bad, ...well];
    const oldest = longest(bad.length ? bad : cards);
    const stop = (i === 4 && paused) || (i === 7 && !!failed) || cards.some(c => c.failed);
    // the tone of its cards that didn't fail; a paused landing stops them all
    const rest = i === 4 && paused ? 'stop' : i !== 1 && longest(well) > limits[i] ? 'late' : 'good';
    const broke = (bad.find(c => c.age === oldest) ?? bad[0])?.reason!.startsWith('Blocked') ? 'Blocked' : 'Failed'; // the card its time is from
    // the last four hold versions, which can have no cards of their own
    const listed = i < 5 ? cards : [...cards.filter(c => !rows[i].some(r => r.id === c.id)), ...rows[i]]; // a member's card just merged has no line yet
    const held = [later[0], next, waiting[0], live][i - 5] ?? listed.length;
    const tone = stop ? 'stop' : oldest > limits[i] ? 'late' : held ? 'good' : 'idle';
    const holds = cards.filter(c => c.held);
    const frozen = holds.filter(c => /freeze/i.test(c.wait)).length;
    const queue = [frozen && frozen + ' frozen', holds.length > frozen && (holds.length - frozen) + ' held',
      cards.length > holds.length && (cards.length - holds.length) + ' ready'].filter(Boolean).join(' · ');
    const word = [queue, stop ? broke : 'In progress', stop ? broke : cards.some(c => /\byou\b/i.test(c.wait)) ? 'Waiting for you' : 'Waiting for PM',
      stop ? broke : 'Checking', (paused ? 'Paused' : stop ? broke : state.landingProgress ? 'Running' : 'Ready') + ' · ' + cards.length + ' queued',
      listed.some(c => !c.version) || !later[0] ? 'Landed' : later[0].version + ' · planned', next ? next.version + ' · next' : '',
      failed ? failed.tag + ' · failed' : waiting[0] ? waiting[0].tag + (deploy ? ' · to deploy' : ' · tagged') : '',
      live ? 'Deployed ' + day(live.deploy!.deployedAt!) : deploy ? 'Not deployed yet' : 'Not recorded'][i];
    const caption = !held && ![4, 8].includes(i) ? 'Idle' : [1, 2, 3, 5].includes(i) && elapsed(oldest) ? word + ' · ' + elapsed(oldest) : word;
    // Deploy counts versions and Prod names the one it holds; with no deploy command that isn't recorded
    const count = i === 7 ? waiting.length : i === 8 ? live?.tag ?? (deploy ? '–' : '?') : listed.length;
    return { name: names[i], cards, rows: listed, tone, rest, caption, count: String(count) };
  });
}

/** T836: the stopped cards an opened dialog must explain: `ids` that are red on the map, but not the one whose reason is
 *  the block its member's own box already gives. */
export function stoppedCards(state: BoardState, ids: string[], now = Date.now()) {
  const said = new Set(Object.values(state.waiting ?? {}).flatMap(w => w?.kind === 'blocked' ? ['Blocked: ' + w.text] : []));
  return stations(state, undefined, now).flatMap(s => s.cards).filter(c => ids.includes(c.id) && c.reason && !said.has(c.reason));
}

// A labelled capacity comparison, isolated from live counts and transfers.
export function compareTen(stops: ReturnType<typeof stations>) {
  return stops.map((s,i) => {
    if (![1,3,4].includes(i)) return s;
    // T836: a failed card past the tenth still shows
    const from = s.cards.length > 10 ? [...s.cards.filter(c => c.failed), ...s.cards.filter(c => !c.failed)] : s.cards;
    const cards = Array.from({ length: 10 }, (_,j): Card => {
      const source = from.length ? from[j % from.length] : undefined;
      return { id: 'S' + (j+1), title: source?.title ?? 'Example assignment ' + (j+1),
        member: i === 1 ? 'eng' + (j+1) : undefined, who: 'eng' + (j+1),
        wait: source?.wait ?? (i === 4 ? 'Waiting for landing' : i === 1 ? 'Building' : 'Checking'),
        age: source?.age ?? (j+1), failed: source?.failed, reason: source?.reason, progress: i === 1 ? source?.progress : undefined };
    });
    return { ...s, tone: s.tone === 'idle' ? 'good' : s.tone, cards, count: '10',
      caption: i === 1 ? '10 members' : i === 3 ? 'Checking' : '10 queued' };
  });
}
