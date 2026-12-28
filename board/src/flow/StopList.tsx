// A stop's cards in its details on the Flow map: Queued's first (T1051, a plain list since T1059), every stop's since T1064. One
// under the other, each with its number, its time, a short title and one status, and nothing else. A press opens the card's
// own window (Board.tsx), which has the rest.
import { Tag } from '@levain/ui-react';
import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { StateWithTitles } from '../../../core/board/card-titles';
import type { StateWithNow, Waits } from '../../../core/board/now-line';
import type { BoardState, QueueCard } from '../../../core/types';
import { ruleHold } from '../../../core/board/status-line.mjs';
import { DEMO } from '../api';
import { namesCard } from '../ly1/shape/CardFace';
import { pillOf } from './ReleaseCount';
import { afterGone } from '../stack/unread';
import { useShapeContext } from '../ly1/shape/context';
import { TrackOpenContext } from '../ly1/shape/Track';
import { releaseLine } from '../release-lists';
import { day } from '../time';
import { SignalLine, historySignals } from './Signal';
import { codeOf, elapsed, names, stations, versionsOf, type Card, type History } from './model';

/** The start of a card's own words, on one line and without its number, cut at a word; a card with none says so. */
export function startOf(text: string | undefined, most = 90) {
  const line = (text ?? '').split('\n').map(l => l.replace(/\s+/g, ' ').trim()).find(Boolean)?.replace(/^[A-Z]{1,4}\d+[a-z]?:\s*/, '') ?? '';
  if (line.length <= most) return line || 'No title yet';
  const at = line.lastIndexOf(' ', most);
  return tidy(line.slice(0, at > 0 ? at : most));
}
const tidy = (words: string) => words.replace(/[\s,;:.(–—-]+$/, '') + '…';

type Waited = { name: string; variant: 'muted' | 'info' | 'success' | 'caution' | 'error'; said: string };
type Status = { words?: string; tags: Waited[]; more: Waited[]; said: string };
/** How far a card waited for has come, least first. A stage that isn't here is not started, and neither is a card still in
 *  the queue, where the map has it too: an open question about it or an earlier round's done gives it a later stage. */
const WAY = [['building', 'being built'], ['review', 'in review'], ['checks', 'in its PR checks'], ['you', 'waiting for you'], ['landing', 'landing']] as const;
type Known = Pick<BoardState, 'next' | 'progress' | 'releases' | 'completed' | 'queue' | 'answers'>;
/** Any open ask makes a card's stage `you`, a question in the middle of its work too. True when the ask follows finished work:
 *  a look, a decide about its branch (a merge, a review's round), or anything asked after its done (`since`: the server
 *  leaves it out once the card has a pull request, so it can't stand alone for a merge). */
const builtFor = ({ progress, queue, answers }: Known, id: string) => !!progress.facts?.[id]?.since
  || [...queue.look ?? [], ...(queue.decide ?? []).filter(d => d.branch)].some(it => !(it.id in (answers ?? {})) && namesCard(it, id));
/** What a card waits for (core/board/pool-why.mjs queueCards): its words, then a tag for each thing, two at most and the
 *  rest in `more`. The cards furthest from done come first: they decide when it can start. `said` is all of it. */
export function waitOf(state: Known, { on, cards = [], version = '' }: QueueCard['wait']): Status {
  const plain = { next: 'Starts next', ready: 'Ready' }[on as string];
  if (plain) return { words: plain, tags: [], more: [], said: plain };
  const own = { you: 'Waits for you', place: 'Waits its turn', other: 'On hold' }[on as string];
  if (own) return { tags: [{ name: own, variant: on === 'you' ? 'caution' : 'muted', said: own }], more: [], said: own };
  const all = on === 'version' ? [versionOf(state, version)] : cards.map(id => {
    const s = state.progress?.stages[id], queued = state.next.some(t => t.id === id);
    const at = s?.stage !== 'you' || builtFor(state, id) ? s?.stage : s.who ? 'building' : 'queued', way = queued ? -1 : WAY.findIndex(([stage]) => stage === at);
    const said = way >= 0 ? WAY[way]![1] : !s && !queued ? 'not on the board' : s?.nobody ? 'not started, nobody on it' : 'not started';
    return { name: id, variant: way < 0 ? 'muted' as const : way ? 'success' as const : 'info' as const, said: `${id}, ${said}`, way };
  }).sort((a, b) => a.way - b.way).map(({ way: _, ...tag }) => tag);
  return { words: 'Waits for', tags: all.slice(0, 2), more: all.slice(2), said: 'Waits for ' + sayAll(all) };
}
const sayAll = (all: Waited[]) => all.map(t => t.said).join('; ');
function versionOf({ releases, completed }: Pick<BoardState, 'releases' | 'completed'>, name: string): Waited {
  const full = /^v\d+\.\d+$/.test(name) ? name + '.0' : name; // a hold may leave the last number out
  const out = completed?.releases?.some(r => r.tag === full), ready = pillOf(releases?.versions.find(v => v.version === full), false).status === 'ready';
  return { name, variant: out || ready ? 'success' : 'muted', said: `${name}, ${out ? 'released' : ready ? 'ready to release' : 'not ready to release'}` };
}

/** Why a card waits its turn, for its window: null unless the limit on Ringmaster's own cards holds it. */
export function turnOf(hold: Parameters<typeof ruleHold>[0]) {
  const most = /^(\S+) Ringmaster cards run at once$/.exec(ruleHold(hold)?.why ?? '')?.[1];
  return most ? { what: 'Waits its turn', why: `up to ${most} cards that change Ringmaster itself are built at once` } : null;
}

/** A queued card's four things (its time in one unit, as Prod's: a phone's card has no room for two). */
export function closedCard(state: BoardState, card: Card) {
  const known = state.queueCards?.[card.id], hold = state.next.find(t => t.id === card.id)?.hold;
  const wait = known?.wait ?? { on: hold ? 'other' as const : 'ready' as const };
  // taken, and no one on it (T784): the map has it here, but it isn't ready for anyone
  const nobody = state.progress?.stages?.[card.id]?.nobody && { words: 'Nobody on it', tags: [], more: [], said: 'Not started: taken, and nobody is on it' };
  // taken, with someone on it or no time to say no one is: not ready to start either, as the caption has it (T1089)
  const up = card.taken === 'up' && say('Taken up');
  const paused = card.taken === 'paused' && say('Paused');
  return { id: card.id, time: elapsed(card.age).split(' ')[0]!, title: known?.title || startOf(card.title === card.id ? '' : card.title), wait: paused || nobody || up || waitOf(state, wait) };
}

const say = (words = ''): Status => ({ words, tags: [], more: [], said: words });
const flag = (name: string, variant: Waited['variant']): Status => ({ tags: [{ name, variant, said: name }], more: [], said: name });
/** What a card waits for past Queued, in Queued's words: the kinds the sentence over the map counts (now-line.mjs), so the
 *  two can't disagree. */
const HELD: Partial<Record<Waits, Status>> = {
  you: flag('Waits for you', 'caution'), pc: flag('Waits for the PC', 'muted'), checks: flag('Waits for checks', 'muted'),
  pmLate: flag('Waits for the PM', 'muted'), other: flag('On hold', 'muted'), stop: flag('Stopped', 'error'), limit: flag('Usage limit', 'error'),
};
/** A card's one status from Building to Landing CI: that it stopped, what it waits for, else what is happening to it. None in
 *  the last four, where the version's head says it. */
export function statusOf(state: BoardState, card: Card, station: number): Status {
  const line = (state as StateWithNow).nowLine, waits = line?.waits, kind = waits?.[card.id];
  if (station > 4) return say();
  if (card.stop) return flag(card.stop, 'error');
  // a question the PM has just got is work going on, as the station has it (model.ts waitsAt)
  if (station === 1) return HELD[kind!] ?? say(card.steps?.replace(/^s/, 'S'));
  // nothing can land: a card that waits for that (core/suite.mjs), or that is ready and has no wait of its own, says why
  const on = state.progress.facts?.[card.id]?.waiting?.on;
  if (station === 4 && line?.landing && (on === 'paused' || on === 'main' || (kind === 'checks' && on !== 'checks'))) return flag(line.landing === 'paused' ? 'Landing paused' : 'Waits for a fix', 'muted');
  if (!kind || HELD[kind]) return HELD[kind!] ?? say();
  if (kind === 'pm') return say('Being reviewed');
  if (station === 2) return say('Reviewed'); // at work in Review: with the session that built it (T852)
  if (station === 3) return say('Checks running');
  const round = state.landingProgress?.cards ?? [];
  if (round.includes(card.id)) return say('Landing now');
  // of those that wait only for their turn, the first in the queue's own order
  return say(line!.turns?.find(id => waits![id] === 'work' && !round.includes(id)) === card.id ? 'Next to land' : '');
}

/** A card's four things at any stop but Queued: a landed line has its own words when its number isn't its alone
 *  (core/board/card-titles.mjs), and no number when it names no card. */
function openCard(state: BoardState, card: Card, station: number) {
  const titles = (state as StateWithTitles).cardTitles, title = card.plain ? '' : titles?.[card.version === undefined ? 'now' : 'landed'][card.id];
  return { id: card.plain ? '' : card.id, time: elapsed(card.age).split(' ')[0]!, title: title || startOf(card.title === card.id ? '' : card.title), wait: statusOf(state, card, station) };
}

/** Words on as many lines as they have room for, dropped whole from the end: never cut inside one, unless it is one word
 *  longer than all of them. */
function Fitted({ text }: { text: string }) {
  const at = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const el = at.current!;
    const fit = () => {
      const fits = (s: string) => { el.textContent = s; return el.scrollHeight <= el.clientHeight + 1; };
      if (fits(text) || !el.clientWidth) return;
      const most = (n: number, cut: (n: number) => string) => { let lo = 0, hi = n; while (lo < hi) { const mid = Math.ceil((lo + hi) / 2); if (fits(cut(mid))) lo = mid; else hi = mid - 1; } fits(cut(lo)); return lo; };
      const words = text.split(' ');
      if (!most(words.length - 1, n => (n ? tidy(words.slice(0, n).join(' ')) : tidy(words[0]!)))) most(words[0]!.length, n => tidy(words[0]!.slice(0, n)));
    };
    fit();
    const sized = new ResizeObserver(fit);
    sized.observe(el);
    return () => sized.disconnect();
  }, [text]);
  return <span ref={at} className="queue-title" />;
}

/** One of them, its words on a mouse's rest too. A grey one has an outline, inside it: levain's is 1.03:1 on a card in light. */
const LINE = ' shadow-[inset_0_0_0_1px_var(--color-border-default)]';
const Wait = ({ name, variant, said }: Waited) => <span title={said}><Tag size="sm" variant={variant} className={'shrink-0' + (variant === 'muted' ? LINE : '')}>{name}</Tag></span>;

/** A card's press opens its window: nothing where the board has none. A landed line (`line`, its words, in `version`) always has one. The
 *  row is focused by hand: Safari gives a pressed button none, and the window gives the focus back to what had it. */
function useRowPress() {
  const { open } = useShapeContext(), { opens } = useContext(TrackOpenContext);
  return (id: string, line?: string, version?: string | null) => line !== undefined || opens({ kind: 'card', id }) ? (row: HTMLElement) => { row.focus({ preventScroll: true }); open({ kind: 'card', id, line, version }, true); } : undefined;
}

/** `of`: whose cards they are, where a stop has more lists than one. `lead`: the first of them, which takes the focus. */
export function StopList({ state, station, cards, of, lead = true }: { state: BoardState; station: number; cards: Card[]; of?: string; lead?: boolean }) {
  const press = useRowPress();
  const list = useRef<HTMLElement>(null), keys = cards.map(c => c.id);
  const focus = (id?: string) => list.current?.querySelector<HTMLElement>(`[data-row="${id}"]`)?.focus({ preventScroll: true });
  // opened from the map (its panel is in it) or from nowhere, the keys go on from the first card: never from where the designer types
  useLayoutEffect(() => { const now = document.activeElement; if (lead && (!now || now === document.body || now.closest('.flow-map'))) focus(keys[0]); }, []);
  // the focused card gone from its stop: the one after it has the focus, once the window it opened has closed
  const held = useRef<HTMLElement | null>(null), was = useRef<string[]>([]);
  useLayoutEffect(() => {
    const gone = held.current;
    if (gone && !gone.isConnected) {
      if (document.activeElement?.closest('[role="dialog"]')) return;
      held.current = null;
      if (document.activeElement === document.body) focus(afterGone(was.current, gone.dataset.row!, keys));
    }
    was.current = keys;
  });
  return <section ref={list} className="queue-list" aria-label={`${of ?? names[station]} cards`} onFocus={e => { held.current = e.target; }}>
    {cards.map((card, i) => {
      const c = station ? openCard(state, card, station) : closedCard(state, card), { words, tags, more, said } = c.wait;
      // a version can have two lines of one card
      return <button key={keys.indexOf(card.id) === i ? card.id : card.id + ' ' + i} type="button" data-row={card.id} className="queue-card" data-waits={!!words && !!tags.length || undefined}
        aria-label={`${c.id && c.id + ', '}${c.title}${said && '. ' + said}`} onClick={e => press(card.id, card.version === undefined ? undefined : card.title, card.version)?.(e.currentTarget)}>
        {(c.id || c.time || said) && <span className="queue-line">{c.id && <b>{c.id}</b>}{c.time && <span className="queue-time">{c.time}</span>}{words && <span className="queue-words">{words}</span>}
          {!!tags.length && <span className="queue-tags">
            {tags.map(t => <Wait key={t.name} {...t} />)}
            {!!more.length && <Wait name={'+' + more.length} variant="muted" said={sayAll(more)} />}
          </span>}</span>}
        <Fitted text={c.title} />
      </button>;
    })}
  </section>;
}

const kept = (h?: History): h is History => !!h && !!(h.queue.length || h.backs.length || h.rounds.length);
/** What a card has been through, in its window: what its queue did with it, its returns and its landings. Read as it opens.
 *  `named`: with its number, in a window with more cards than one. `without`: the stations its project doesn't use (T1105). */
export function CardHistory({ id, project, named, without }: { id: string; project: string; named?: boolean; without?: number[] }) {
  const [history, setHistory] = useState<History | 'none'>();
  useEffect(() => {
    if (DEMO) return;
    const gone = new AbortController();
    fetch('/api/flow?' + new URLSearchParams({ project, id }), { signal: gone.signal })
      .then(r => (r.ok ? r.json() : Promise.reject())).then(d => setHistory(d.cards[id]), () => { if (!gone.signal.aborted) setHistory('none'); });
    return () => gone.abort();
  }, [id, project]);
  if (history === 'none') return <p className="type-body-sm text-[var(--color-text-muted)]">History unavailable</p>;
  return kept(history) && <div className="card-history"><details data-history>
    <summary>{named && id + ' · '}History · {history.backs.length} {history.backs.length === 1 ? 'return' : 'returns'}</summary>
    {historySignals(history, without).map((signal, j) => <SignalLine key={j} {...signal} />)}
  </details></div>;
}

/** What a card's row leaves out (T1064), in its window: where it is and since when, who has it, what goes on or what it waits
 *  for in full, the last thing said of it, and the whole request. `member`: a member's window, which has who and the last
 *  thing said, and isn't headed by the request; a card's own is. Its stop is over it (faces.tsx WaitBox, StoppedBox). */
export function CardNow({ state, id, member }: { state: BoardState; id: string; member?: boolean }) {
  const all = stations(state), at = all.findIndex(s => s.cards.some(c => c.id === id)), c = all[at]?.cards.find(c => c.id === id);
  if (!c || at < 1 || at > 4) return null;
  const { said } = statusOf(state, c, at), time = elapsed(c.age), last = c.context?.label;
  const rows = ([
    [id, [names[at], said, time].filter(Boolean).join(' · ')],
    ['With', !member && c.member],
    // its stop's words, or what the first line has said ("eng1 building"), need no second one
    ['Now', !c.reason?.includes(c.wait) && ![names[at], said, `${c.member} ${names[at]!.toLowerCase()}`].includes(c.wait) && c.wait],
    ['Latest', !member && last !== c.wait && last],
    ['Request', member && c.title !== id && c.title],
  ] as const).filter(([, words]) => words);
  return <dl className="rm-details" data-card-now={id}>{rows.map(([k, words]) => <div key={k} className="contents"><dt>{k}</dt><dd className="whitespace-pre-wrap">{words}</dd></div>)}</dl>;
}

/** The version a landed line is in, or is planned for, and what came of it. */
export function landedIn(state: BoardState, raw: string, release?: string | null) {
  const { live, waiting, past } = versionsOf(state), tag = release && [live, ...waiting, ...past].find(t => t?.tag === release);
  if (tag) return tag.deploy?.deployedAt ? `In ${tag.tag}, deployed ${day(tag.deploy.deployedAt)}` : `In ${tag.tag}${tag.date ? ', tagged ' + day(tag.date) : ''}`;
  const words = releaseLine(raw).text, code = codeOf(raw);
  // its words first, in every group: a number can have a line in two
  const has = (is: (c: { id?: string; text: string }) => boolean) => state.doneGroups?.find(g => g.cards.some(is));
  const group = has(c => releaseLine(c.text).text === words) ?? (code ? has(c => c.id === code) : undefined);
  return group && (group.version ? 'Planned for ' + group.version : 'Not in a release yet');
}
