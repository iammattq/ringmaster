// The Flow map's Queued details (T1051): the queue as a fan of low cards, each with its number, how long it has been queued,
// a short title and one short status, and nothing else. A press opens the card's own window (Board.tsx), which has the rest.
import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { BoardState, QueueCard } from '../../../core/types';
import { ruleHold } from '../../../core/board/status-line.mjs';
import { DEMO } from '../api';
import { FanStack } from '../stack/CardStack';
import { useShapeContext } from '../ly1/shape/context';
import { TrackOpenContext } from '../ly1/shape/Track';
import { SignalLine, historySignals } from './Signal';
import { elapsed, type Card, type History } from './model';

/** The start of a card's own words, on one line and without its number, cut at a word; a card with none says so. */
export function startOf(text: string | undefined, most = 90) {
  const line = (text ?? '').split('\n').map(l => l.replace(/\s+/g, ' ').trim()).find(Boolean)?.replace(/^[A-Z]{1,4}\d+[a-z]?:\s*/, '') ?? '';
  if (line.length <= most) return line || 'No title yet';
  const at = line.lastIndexOf(' ', most);
  return tidy(line.slice(0, at > 0 ? at : most));
}
const tidy = (words: string) => words.replace(/[\s,;:.(–—-]+$/, '') + '…';

/** What a card waits for, in a few words (core/board/pool-why.mjs queueCards). */
export function statusOf({ on, cards = [], version }: QueueCard['wait']) {
  if (on === 'cards') return cards.length === 1 ? 'Waits for ' + cards[0] : `Waits for ${cards.length} cards`;
  return { next: 'Starts next', ready: 'Ready', you: 'Waits for you', version: 'Waits for ' + version, place: 'Waits its turn', other: 'On hold' }[on];
}

/** Why a card waits its turn, for its window: null unless the limit on Ringmaster's own cards holds it. */
export function turnOf(hold: Parameters<typeof ruleHold>[0]) {
  const most = /^(\S+) Ringmaster cards run at once$/.exec(ruleHold(hold)?.why ?? '')?.[1];
  return most ? { what: 'Waits its turn', why: `up to ${most} cards that change Ringmaster itself are built at once` } : null;
}

/** A queued card's four things (its time in one unit, as Prod's: a phone's card has no room for two), and whether the designer can clear what it waits for. */
export function closedCard(state: BoardState, card: Card) {
  const known = state.queueCards?.[card.id], hold = state.next.find(t => t.id === card.id)?.hold;
  const wait = known?.wait ?? { on: hold ? 'other' as const : 'ready' as const };
  return { id: card.id, time: elapsed(card.age).split(' ')[0]!, title: known?.title || startOf(card.title === card.id ? '' : card.title), status: statusOf(wait), you: wait.on === 'you' };
}
type Closed = ReturnType<typeof closedCard>;

/** Words on as many lines as they have room for, dropped whole from the end: never cut inside one, unless it is one word
 *  longer than all of them. */
function Fitted({ text, front }: { text: string; front: boolean }) {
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
  }, [text, front]); // the front one has two lines, one behind it one (flow.css)
  return <span ref={at} className="low-title" />;
}

const Face = ({ c, front }: { c: Closed; front: boolean }) => <>
  <span className="low-line"><b>{c.id}</b><span className="low-time">{c.time}</span><span className="low-status" data-you={c.you || undefined}>{c.status}</span></span>
  <Fitted text={c.title} front={front} />
</>;

export function Queued({ state, cards, onClose }: { state: BoardState; cards: Card[]; onClose: () => void }) {
  const { open } = useShapeContext(), { opens } = useContext(TrackOpenContext);
  const closed = cards.map(c => closedCard(state, c));
  return <FanStack label="Queued cards" items={closed} getKey={c => c.id} nameOf={c => [c.id, c.title, c.status].join(', ')}
    start={cards.find(c => state.queueCards?.[c.id]?.wait.on === 'next')?.id} onClose={onClose}
    onOpen={id => { if (opens({ kind: 'card', id })) open({ kind: 'card', id }, true); }} renderItem={(c, front) => <Face c={c} front={front} />} />;
}

const kept = (h?: History): h is History => !!h && !!(h.queue.length || h.backs.length || h.rounds.length);
/** What a card has been through: what its queue did with it, its returns and its landings. */
export const HistoryFold = ({ history }: { history?: History }) => kept(history) && <details data-history>
  <summary>History · {history.backs.length} {history.backs.length === 1 ? 'return' : 'returns'}</summary>
  {historySignals(history).map((signal, j) => <SignalLine key={j} {...signal} />)}
</details>;

/** The same in the queued card's window, which any view opens: read as it opens. */
export function CardHistory({ id, project }: { id: string; project: string }) {
  const [history, setHistory] = useState<History | 'none'>();
  useEffect(() => {
    if (DEMO) return;
    const gone = new AbortController();
    fetch('/api/flow?' + new URLSearchParams({ project, id }), { signal: gone.signal })
      .then(r => (r.ok ? r.json() : Promise.reject())).then(d => setHistory(d.cards[id]), () => { if (!gone.signal.aborted) setHistory('none'); });
    return () => gone.abort();
  }, [id, project]);
  if (history === 'none') return <p className="type-body-sm text-[var(--color-text-muted)]">History unavailable</p>;
  return kept(history) && <div className="card-history"><HistoryFold history={history} /></div>;
}
