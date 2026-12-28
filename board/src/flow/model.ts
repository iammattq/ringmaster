import { laneRoom, maxLanes, type Which } from './layout';
import { signalFor, type Signal } from './signals';
import type { BoardState, DeployState, Holder, Todo, Wait } from '../../../core/types';
import { releaseLine } from '../release-lists';
import { day } from '../time';
import { USUAL } from '../../../core/board/usual.mjs';
import { LIMIT, limitHit } from '../../../core/board/holder.mjs';
import { ruleHold } from '../../../core/board/status-line.mjs';
import { fixedAt, stationWait, WAITING } from '../../../core/board/now-line.mjs';
import type { StateWithNow } from '../../../core/board/now-line';

export type History = {
  backs: { at: string; why: string | null; notice: string | null }[]
  queue: { at: string; state: string }[]
  queuedAt?: string
  rounds: { at: string; outcome: string; queuedAt: string | null; started: string | null; roundAt: string | null; culprit: boolean; runs: { step: string; secs: number; verdict: string }[] }[]
};
export type Feed = { cards: Record<string, History>; last: { at: string; outcome: string } | null };
export type Card = {
  id: string; title: string; wait: string; member?: string; age: number; history?: History;
  context?: Signal; version?: string | null; failed?: boolean; held?: boolean;
  /** T834: its clock on its lane, Building to Landing CI; none: it waits at the lane's start */
  ride?: Ride;
  /** a done line that names no card (T800): a row with its words, no chip and no number */
  plain?: boolean;
  /** T815: who has it, over its chip in Building to Landing CI: PM while the PM does, no one while it waits on you,
   *  else its member */
  who?: string;
  /** T1064: that it stopped, in a word or two: its status in its station's list, `reason` being the whole of it */
  stop?: string;
  /** T836: why a failed card stopped, in full; its `age` counts from then. T847: or which cards it waits for */
  reason?: string;
  /** T847: the cards its hold waits for (`--after`): it is red with a line to each one still on its way (Trains.tsx WaitLines).
   *  It hasn't failed, so its station keeps its tone. A hold on anything else has none. */
  waitsOn?: string[];
  /** T914: a team rule holds it (core/board/status-line.mjs ruleHold), and `reason` says which: its chip, line and reason
   *  are the hold's blue, never red. The limit on harness cards waits for no one card, so it has no `waitsOn`. */
  rule?: boolean;
  /** T852: reviewed and built outside the pool: its session has it, so Review's word, time and tone leave it out */
  outside?: boolean;
  /** T942: built outside the pool, at any stage: it keeps its look from before T942 (Trains.tsx) */
  outsider?: boolean;
  /** T1089: taken from the queue and still at Queued, so not ready to start: no one is on it (T784), or it is taken `up` */
  taken?: 'nobody' | 'up' | 'paused';
  /** T1091: a card in Building that someone is working on (atWork): its train surges */
  working?: boolean;
  /** T942: how far its member has got, "step 2 of 5": once a step is reported, and only where its brief lists its steps */
  steps?: string;
};
/** T834: what places a card on its lane: when it came there (ms), the stage's usual minutes, and the least it has already
 *  shown (`carry`). T1100: in Building, the steps its brief lists: how many are reported, of how many, and since when (ms). */
export type Ride = { since: number; usual: number; floor?: number; steps?: { done: number; of: number; at: number } };
/** T1089: a caption on the map, its parts on as few lines as hold them: Queued's can have five, and a line of the phone's ends
 *  at the PM's stop. */
export const captionLines = (caption: string, most = 33) => caption.split(' · ').reduce<string[]>((lines, part) => {
  const last = lines.at(-1), longer = last + ' · ' + part;
  return last !== undefined && longer.length <= most ? [...lines.slice(0, -1), longer] : [...lines, part];
}, []);
/** The cards a station shows as chips, in their order. T847: in Queued, those held on a card and the queued ones they wait on
 *  come first, so a chain has its chips however long the queue is; its details keep the queue's own order. */
export function chipsOf(cards: Card[], station: number) {
  const shown = cards.filter(c => !c.plain);
  if (station) return shown;
  const waited = new Set(shown.flatMap(c => c.waitsOn ?? [])), first = (c: Card) => !!c.waitsOn || waited.has(c.id);
  return [...shown.filter(first), ...shown.filter(c => !first(c))];
}
/** T878: a station's cards on its lanes, Building to Landing CI, and how many lanes that is. On an arranged map's short line the
 *  ones past its room are `folded` into a count on the last lane: a failed card keeps its lane first, then one that waits on
 *  the PM or on you. */
export function seated(which: Which, station: number, cards: Card[]): { cards: Card[]; folded: Card[]; count: number } {
  const { most, folds } = laneRoom(which, station), count = Math.min(cards.length, most);
  if (cards.length <= most || !folds) return { cards: cards.slice(0, most), folded: [], count };
  const last = (c: Card) => c.failed ? 0 : !c.who || c.who === 'PM' ? 1 : 2;
  const first = new Set([...cards].sort((a, b) => last(a) - last(b)).slice(0, most - 1));
  return { cards: cards.filter(c => first.has(c)), folded: cards.filter(c => !first.has(c)), count };
}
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

/** T834: the share of its way a card has gone at `x` of the usual time: 85% at the usual time, slowing on the way there, then
 *  creeping to 95%, so time alone never brings it to the next station. */
const byTime = (x: number) => x <= 1 ? 1.2 * x - .35 * x * x : .85 + .1 * (1 - Math.exp(-5 * (x - 1)));
/**
 * T834: how far along its lane a card is, 0 to .95: by time. T1100: a card in Building whose brief lists its steps goes by the
 * work done: each step has a mark, evenly apart, the last one at .95. It is at the mark of the last step reported and on
 * towards the next, at the usual time's pace; it stays short of that one until it's reported.
 */
export function placeAt({ since, usual, floor = 0, steps }: Ride, now: number) {
  const gone = (from: number, minutes: number) => byTime(Math.max(0, (now - from) / 60000 / minutes) || 0);
  if (!steps) return Math.max(gone(since, usual), floor);
  const { done, of, at } = steps, mark = .95 * done / of, gap = done < of ? .95 / of : 0;
  return Math.max(mark + gap * gone(at, usual / of), Math.min(floor, mark + gap * .95));
}
/** Longer than its stage usually takes (T942), or than `times` that. */
export const overdue = ({ since, usual }: Ride, now: number, times = 1) => now - since > times * usual * 60000;

type Stops = ReturnType<typeof stations>;
/**
 * T1091: whether a card in Building is being worked on, from what the board sends. Not one that is stopped (`failed`),
 * paused, on nobody or waiting on you; nor one whose member is parked, idle with no job running, or waiting on an answer,
 * you, another project or a free PC. A member with a job running works, and so does one the watch says nothing about.
 * A card stacked on another's branch (wait kind `card`) is still its member's to build.
 * The watch looks every 5 minutes: a member its holder says is building, not red, works though the watch still reads it
 * stopped, idle or done.
 */
export function atWork(state: BoardState, { id, member, failed }: Pick<Card, 'id' | 'member' | 'failed'>) {
  const stage = state.progress.stages[id];
  const holder = state.holders?.[id];
  if (!member || failed || stage?.paused || stage?.nobody || holder?.kind === 'you') return false;
  const wait = state.waiting?.[member], worker = state.watch?.people?.[member];
  if (worker?.parked || (wait && !['pc', 'card'].includes(wait.kind))) return false;
  // the watch's word for a job that runs: one that waits for its machine, or lost its link, doesn't
  const running = !!wait?.working || !!(worker?.busy && worker.job && !worker.lost && !/^waiting/i.test(worker.job) && worker.pcJob?.state !== 'waiting');
  if (running) return true;
  // a job that lost its link leaves its words and its wait on the card: the member may have gone on without it
  if (!worker?.lost && (wait?.kind === 'pc' || worker?.job)) return false;
  // resumed by an answer, just started or sent back: the watch's word is from before, its holder's line already says building
  if (['stopped', 'idle', 'done'].includes(worker?.state ?? '') && holder?.kind === 'member' && !holder.red && holder.lead.endsWith(' building')) return true;
  return !worker || !!worker.busy || !['idle', 'silent', 'stopped', 'done', 'parked', 'at a prompt'].includes(worker.state);
}

/**
 * T834: a push never moves a card back on its lane: at the same station since the last push, it keeps at least the place it
 * had then, whatever the push changed (its clock from done to asked, the estimate), but short of a step's mark nobody has
 * reported (T1100). A send-back or another station starts over, and so does a landing round: its cards go by its own clock.
 */
export function carry(before: Stops | undefined, stops: Stops, now: number): Stops {
  return stops.map((stop, i) => i < 1 || i > 3 ? stop : { ...stop, cards: stop.cards.map(card => {
    const was = before?.[i].cards.find(c => c.id === card.id)?.ride;
    if (!was || !card.ride || (i === 1 && was.since !== card.ride.since)) return card;
    // a second send-back keeps the first one's `since`: fewer steps reported, or as many since a later time
    const old = was.steps, steps = card.ride.steps;
    if (i === 1 && old && (old.done > (steps?.done ?? 0) || (steps && old.done === steps.done && steps.at > old.at))) return card;
    return { ...card, ride: { ...card.ride, floor: placeAt(was, now) } };
  }) });
}

/** T834: Landing CI's line. A running round's step says its time left, by LandingTimer's rule (PmLog.tsx): the step's own
 *  clock against its usual time; past it, how far over. */
export function landingCaption(round: BoardState['landingProgress'], queued: number, now: number) {
  const usual = round?.stepAbout ?? 0, left = usual - (now - Date.parse(round?.stepAt ?? '')) / 1000;
  const minutes = (seconds: number) => Math.max(1, Math.round(seconds / 60));
  return [round ? 'Running' : 'Ready', usual > 0 && (left < 0 ? minutes(-left) + ' min over' : 'about ' + minutes(left) + ' min left'),
    queued + ' queued'].filter(Boolean).join(' · ');
}

const LANDING = 'Landing failed', CHECKS = 'PR checks failed';
/** T836: why a card is stopped and since when: what turns its station red. A question to the PM, a hold and a slow
 *  suite stop nothing. Nor does a landing's send-back once someone is on it, though its holder says so until the fix is
 *  reviewed: its member building again, or a done or a checks run since. T902: a member's stop is its holder's words, a
 *  block in full, never "Blocked:" before them. */
function stopped(i: number, member?: string, h?: Holder, wait?: Wait, checks?: string, f?: { at?: string; doneAt?: string }, seen?: string | null) {
  if (wait?.kind === 'blocked') { const limit = limitHit(wait.text); return { word: limit ? 'Usage limit' : 'Blocked', reason: member + (limit ? ' stopped · ' + LIMIT : ' blocked · ' + wait.text), at: wait.at ?? h?.at }; }
  if (h?.lead === 'PM · landing failed' && i !== 1 && !fixedAt(f, h.at)) return { word: LANDING, reason: LANDING, at: h.at };
  if (checks === 'failed') return { word: 'Checks failed', reason: CHECKS, at: f?.at ?? h?.at };
  if (!h?.red) return undefined;
  // red while "building": the watchdog has heard nothing from its member since `seen` (core/board/holder.mjs)
  return h.lead === h.who + ' building' ? { word: 'Gone silent', reason: h.who + ' silent', at: seen ?? undefined } : { word: 'Stopped', reason: h.lead, at: h.at };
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
  const usual = { ...USUAL, tiers: {} as Record<string, number>, ...state.estimates }, round = state.landingProgress, line = (state as StateWithNow).nowLine;
  /** What most of station `i`'s cards wait for (T1062), read where the sentence over the map is: undefined when they're at
   *  work, as is a card in Building whose question the PM has just got */
  const waitsAt = (i: number, cards: Card[]) => {
    const kind = i > 0 && i < 5 ? stationWait(cards.map(c => c.id), line) : undefined;
    return kind && kind in WAITING && !(i === 1 && kind === 'pm') ? WAITING[kind as keyof typeof WAITING] : undefined;
  };
  /** Its clock at station `i`; Landing CI's is its round's (T834), which hasn't started while it waits for the PC (T1062). */
  function rideOf(id: string, i: number, t: Partial<Todo> & { tier?: string }): Ride | undefined {
    const s = stages[id], f = facts?.[id];
    if (i === 1) return { since: Date.parse(s?.since ?? t.at ?? ''), usual: usual.tiers[t.tier ?? ''] ?? usual.building,
      steps: s?.steps ? { done: s.step ?? 0, of: s.steps, at: Date.parse(s.stepAt ?? s.since ?? t.at ?? '') } : undefined };
    if (i === 4) return round?.cards.includes(id) && line?.waits[id] !== 'pc' ? { since: Date.parse(round.at), usual: round.about ? round.about / 60 : usual.landing } : undefined;
    // with none on record (its holder's time may be the day it was taken) it waits at the lane's start, never overdue
    const since = Date.parse(f?.since ?? f?.doneAt ?? f?.at ?? f?.item?.at ?? '');
    return i === 2 || i === 3 ? { since, usual: i === 2 ? usual.review : usual.checks } : undefined;
  }
  function active(t: Partial<Todo>, fallback: number) {
    const id = t.id ?? 'Queued ' + (lists[0].length + 1);
    const s = stages[id], h = state.holders?.[id], f = facts?.[id], history = feed?.cards[id];
    const member = s?.who ?? Object.keys(members).find(m => members[m].includes(id));
    const i = fallback === 0 ? 0 : s ? ({ queued: 0, briefed: 0, building: 1, review: 2, you: 2, checks: 3, landing: 4, merged: 5 })[s.stage] : fallback;
    const at = [t.at, h?.at ?? s?.since ?? t.at, f?.doneAt ?? h?.at, f?.doneAt ?? f?.at ?? h?.at, history?.queuedAt ?? h?.at][i];
    const waiting = i === 1 && member ? state.waiting?.[member] : undefined;
    const worker = i === 1 && member ? state.watch?.people?.[member] : undefined;
    // past Building a member's block shows on the one card the server gave it (holder.mjs)
    const stop = stopped(i, member, h, waiting ?? (h?.red && member ? state.waiting?.[member] : undefined), s?.checks?.state, f, worker?.lastSeen);
    const rule = i ? null : ruleHold(t.hold); // started, it's held no more
    const waitsOn = rule ? rule.on : !i && t.hold?.after?.length ? t.hold.after : undefined;
    const context = worker?.parked || worker?.job || f?.last?.text;
    // T1089: started, but still at Queued: it isn't ready to start, whether or not someone is on it
    // the designer paused it (Pause on its card): it stays where it stands, and says so with their words
    const paused = s?.paused;
    const taken = !i && fallback ? paused ? 'paused' as const : s?.nobody ? 'nobody' as const : 'up' as const : undefined;
    const reason = [history?.queue.at(-1)?.state ?? (taken ? taken === 'paused' ? 'Paused' : taken === 'nobody' ? 'Nobody on it' : 'Taken up' : 'Ready for pickup'), f?.last?.text ?? 'Building',
      s?.stage === 'you' ? 'Waiting for you' : s?.outside ? 'With ' + s.who : 'Waiting for PM', s?.checks?.state ?? 'Checking',
      f?.running ?? f?.waiting?.on ?? 'Waiting for landing', 'Awaiting release'][i];
    // whoever has it now (core/board/holder.mjs): the server names the builder on every card, also one that waits
    const yours = h ? h.kind === 'you' : s?.stage === 'you';
    const who = i < 1 || i > 4 || yours ? undefined : h?.kind === 'pm' ? 'PM' : member;
    const outside = (i === 2 && s?.stage === 'review' && s.outside && h?.kind !== 'pm' && !stop) || undefined;
    add(i, { id, title: t.text || id, member, who, outside, age: age(stop ? stop.at : at), history, held: !!t.hold, taken,
      context: context ? signalFor(context) ?? { station:i, label:context, kind:worker?.lost || worker?.limit ? 'Stop' : worker?.parked ? 'Wait' : 'Info' } : undefined,
      ride: rideOf(id, i, t), outsider: s?.outside || undefined,
      steps: i === 1 && s?.step && s.steps ? `step ${s.step} of ${s.steps}` : undefined,
      working: i === 1 && atWork(state, { id, member, failed: !!stop }) || undefined,
      wait: paused ? 'Paused: ' + paused.why : t.hold?.reason || waiting?.text || h?.lead || reason, failed: !!stop, stop: stop?.word, waitsOn, rule: !!rule || undefined, reason: stop?.reason ?? rule?.text ?? (waitsOn && 'Waits for ' + waitsOn.join(', ')) });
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
  const row = (i: number, raw: string, id: string | undefined, version: string | null, wait: string, at?: string | null, failed?: boolean) => {
    if (SUMMARY.test(raw)) return;
    const code = id ?? codeOf(raw);
    const card: Card = { id: code ?? 'Line ' + ++plain, plain: !code || undefined, title: releaseLine(raw).text, version,
      history: code ? feed?.cards[code] : undefined, age: age(at ?? undefined), wait, failed };
    rows[i].push(card);
    add(i, card);
  };
  const { deploy, next, later, waiting, live } = versionsOf(state);
  for (const g of state.doneGroups ?? []) if (g.status === 'none') for (const t of g.cards) row(5, t.text, t.id, null, 'Awaiting release', t.at);
  for (const g of next ? [next, ...later] : []) for (const t of g.cards) row(g === next ? 6 : 5, t.text, t.id, g.version, 'Planned for ' + g.version, t.at);
  for (const t of waiting) for (const l of t.lines) row(7, l.text, undefined, t.tag,
    'Tagged ' + t.tag + (deploy ? ' · to deploy' : ''), t.date, !!t.deploy?.deployFailed);
  if (live) for (const l of live.lines) row(8, l.text, undefined, live.tag, 'Deployed ' + live.tag + ' · ' + day(live.deploy!.deployedAt!), live.deploy!.deployedAt);
  const failed = waiting.find(t => t.deploy?.deployFailed); // not always the newest: one tagged since hasn't been tried
  const paused = state.landing?.startsWith('Landing paused');
  return lists.map((cards, i) => {
    // a card a later version already holds waits for that version: it makes Ready no bottleneck
    const longest = (of: Card[]) => Math.max(-Infinity, ...of.filter(c => !c.outside && (i !== 5 || !c.version)).map(c => c.age).filter(Number.isFinite));
    // T836: a station a card stopped counts from that card's stop, and draws it even past its lanes
    const bad = i < 5 ? cards.filter(c => c.failed) : [], well = cards.filter(c => !bad.includes(c));
    if (bad.length && cards.length > maxLanes(true)) cards = [...bad, ...well];
    const oldest = longest(bad.length ? bad : cards);
    const stop = (i === 4 && paused) || (i === 7 && !!failed) || cards.some(c => c.failed);
    // the tone of its cards that didn't fail; a paused landing stops them all
    const rest = i === 4 && paused ? 'stop' : i !== 1 && longest(well) > limits[i] ? 'late' : 'good';
    const cause = (bad.find(c => c.age === oldest) ?? bad[0])?.reason; // the card its time is from
    const broke = cause === LANDING || cause === CHECKS ? 'Failed' : 'Blocked';
    // the last four hold versions, which can have no cards of their own
    const listed = i < 5 ? cards : [...cards.filter(c => !rows[i].some(r => r.id === c.id)), ...rows[i]]; // a member's card just merged has no line yet
    const held = [later[0], next, waiting[0], live][i - 5] ?? listed.length;
    const tone = stop ? 'stop' : oldest > limits[i] ? 'late' : held ? 'good' : 'idle';
    const holds = cards.filter(c => c.held);
    const frozen = holds.filter(c => /freeze/i.test(c.wait)).length;
    const open = cards.filter(c => !c.held), nobody = open.filter(c => c.taken === 'nobody').length, up = open.filter(c => c.taken === 'up').length, stood = open.filter(c => c.taken === 'paused').length;
    const queue = ([[open.length - nobody - up - stood, 'ready'], [nobody, 'nobody on it'], [up, 'taken up'], [stood, 'paused'], [holds.length - frozen, 'held'], [frozen, 'frozen']] as const)
      .filter(([n]) => n).map(([n, words]) => n + ' ' + words).join(' · ');
    const waits = waitsAt(i, cards);
    const word = [queue, stop ? broke : waits ?? 'In progress', stop ? broke : waits ?? (line ? (cards.some(c => line.waits[c.id] === 'pm') ? WAITING.pm : 'Reviewed') : cards.some(c => /^waiting (on|for) you\b/i.test(c.wait)) ? 'Waiting for you' : cards.every(c => c.outside) ? 'Reviewed' : 'Waiting for PM'),
      stop ? broke : waits ?? 'Checking', paused || stop || waits ? (paused ? 'Paused' : stop ? broke : waits) + ' · ' + cards.length + ' queued' : landingCaption(state.landingProgress, cards.length, now),
      listed.some(c => !c.version) || !later[0] ? 'Landed' : later[0].version + ' · planned', next ? next.version + ' · next' : '',
      failed ? failed.tag + ' · failed' : waiting[0] ? waiting[0].tag + (deploy ? ' · to deploy' : ' · tagged') : '',
      live ? 'Deployed ' + day(live.deploy!.deployedAt!) : deploy ? 'Not deployed yet' : 'Not recorded'][i];
    // its time counts from when the oldest card came, or was done: it's no time waited for the PC, nor for anyone in Building
    const timed = !waits || stop || (i !== 1 && [WAITING.you, WAITING.pm, WAITING.pmLate].includes(waits));
    const caption = !held && ![4, 8].includes(i) ? 'Idle' : [1, 2, 3, 5].includes(i) && timed && elapsed(oldest) ? word + ' · ' + elapsed(oldest) : word;
    // Deploy counts versions and Prod names the one it holds; with no deploy command that isn't recorded
    const count = i === 7 ? waiting.length : i === 8 ? live?.tag ?? (deploy ? '–' : '?') : listed.length;
    return { name: names[i], cards, rows: listed, tone, rest, caption, count: String(count) };
  });
}

/** T836: the stopped cards an opened dialog must explain: `ids` that are red on the map, but not the one whose reason is
 *  the block its member's own box already gives. */
export function stoppedCards(state: BoardState, ids: string[], now = Date.now()) {
  const said = (c: Card) => c.reason !== LANDING && c.reason !== CHECKS && state.waiting?.[c.member ?? '']?.kind === 'blocked';
  return stations(state, undefined, now).flatMap(s => s.cards).filter(c => ids.includes(c.id) && c.failed && c.reason && !said(c));
}
