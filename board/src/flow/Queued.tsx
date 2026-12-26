// The Flow map's Queued details (T1051, a plain list since T1059): the queue's cards one under the other, each with its number,
// how long it has been queued, a short title and what it waits for, and nothing else. A press opens the card's own window
// (Board.tsx), which has the rest.
import { Tag } from '@levain/ui-react';
import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { BoardState, QueueCard } from '../../../core/types';
import { ruleHold } from '../../../core/board/status-line.mjs';
import { DEMO } from '../api';
import { namesCard, pillOf } from '../ly1/shape/Kanban';
import { afterGone } from '../stack/unread';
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

type Waited = { name: string; variant: 'muted' | 'info' | 'success' | 'caution'; said: string };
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
export function waitOf(state: Known, { on, cards = [], version = '' }: QueueCard['wait']): { words?: string; tags: Waited[]; more: Waited[]; said: string } {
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
  return { id: card.id, time: elapsed(card.age).split(' ')[0]!, title: known?.title || startOf(card.title === card.id ? '' : card.title), wait: waitOf(state, wait) };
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

export function Queued({ state, cards, onClose }: { state: BoardState; cards: Card[]; onClose: () => void }) {
  const { open } = useShapeContext(), { opens } = useContext(TrackOpenContext);
  const list = useRef<HTMLElement>(null), keys = cards.map(c => c.id);
  const focus = (id?: string) => list.current?.querySelector<HTMLElement>(`[data-row="${id}"]`)?.focus({ preventScroll: true });
  // opened from the map (its panel is in it) or from nowhere, the keys go on from the first card: never from where the designer types
  useLayoutEffect(() => { const now = document.activeElement; if (!now || now === document.body || now.closest('.flow-map')) focus(keys[0]); }, []);
  // the focused card gone from the queue: the one after it has the focus, once the window it opened has closed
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
  return <section ref={list} className="queue-list" aria-label="Queued cards" onFocus={e => { held.current = e.target; }}
    onKeyDown={e => { if (e.key === 'Escape' && !e.altKey && !e.ctrlKey && !e.metaKey) { e.preventDefault(); onClose(); } }}>
    {cards.map(card => {
      const c = closedCard(state, card), { words, tags, more } = c.wait, at = { kind: 'card' as const, id: c.id };
      // focused by hand: Safari gives a pressed button none, and the window gives the focus back to what had it
      return <button key={c.id} type="button" data-row={c.id} className="queue-card" data-waits={!!words && !!tags.length || undefined} aria-label={`${c.id}, ${c.title}. ${c.wait.said}`}
        onClick={e => { e.currentTarget.focus({ preventScroll: true }); if (opens(at)) open(at, true); }}>
        <span className="queue-line"><b>{c.id}</b><span className="queue-time">{c.time}</span>{words && <span className="queue-words">{words}</span>}
          {!!tags.length && <span className="queue-tags">
            {tags.map(t => <Wait key={t.name} {...t} />)}
            {!!more.length && <Wait name={'+' + more.length} variant="muted" said={sayAll(more)} />}
          </span>}</span>
        <Fitted text={c.title} />
      </button>;
    })}
  </section>;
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
