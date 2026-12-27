// A build guide in an idea's chat (T1030): what the designer wants built, written by the agent when it was asked for. It
// stands in the answer it is a part of, whole, with its buttons under it, and as one row in the list at the top. The newest
// one has Queue, which hands it to the PM as the go for its cards, once; then the row says so, with those cards as they
// go. Refine is a message in the chat, so the agent writes the next one in its answer. Discard takes its words out for
// good, of one not queued. One written after another was queued says it has changed since.
import './prototype.css';
import { Button, Prose, TextArea } from '@levain/ui-react';
import { useContext, useId, useRef, useState } from 'react';
import type { BoardQuestion, Idea } from '../../../../core/types';
import { guidesOf, guideText, newestGuide } from '../../../../core/board/guide.mjs';
import { buildWords } from '../../../../core/board/idea-extras.mjs';
import { MarkdownBlocks } from '../../markdown';
import { useDraft } from '../../update';
import { fits } from '../TodoDialog';
import { useShapeContext } from './context';
import { jumpTo } from './Highlights';
import { partsOf } from './IdeaSide';
import { Item, TrackOpenContext } from './Track';

const refusal = (error?: string) => (error?.trim() ? `${error.trim().replace(/[.\s]+$/, '')}. Nothing changed.` : 'The board didn’t take it. Nothing changed: try again.');
/** What a Refine sends, as the chat shows it. */
export const refineWords = (title: string, words: string) => `On the build guide “${title}”: ${words}`;

/** The guide the list at the top has: the newest not discarded, or undefined. */
export const listedGuide = (q?: BoardQuestion) => (q ? newestGuide(q) : undefined);
/** Whether it waits on the designer: not queued as it is. */
export const guideWaits = (q?: BoardQuestion) => { const g = listedGuide(q); return !!g && !g.queued; };

/** The guide of turn `on`. `row`: in the list, where its words are one press away, not shown. */
export function BuildGuide({ idea, q, on, row = false }: { idea: Idea; q: BoardQuestion; on: string; row?: boolean }) {
  const { state, m, open } = useShapeContext();
  const { opens } = useContext(TrackOpenContext);
  const id = useId(), card = useRef<HTMLDivElement>(null);
  const [words, setWords, clearWords] = useDraft(state.project.name, `${idea.id}#refine-guide`);
  const [refining, setRefining] = useState(false), [sending, setSending] = useState(false), [error, setError] = useState<string | null>(null);
  const all = guidesOf(q), g = all.find(x => x.on === on), answer = [q, ...(q.thread ?? [])].find(t => t.id === on)?.answer;
  if (!g || !answer) return null;
  if (g.discarded) return <p className="type-body-sm proto-quiet" data-guide-discarded>The build guide “{g.title}” was discarded.</p>;
  const newest = newestGuide(q)?.on === on, before = all.some(x => x.queued && x.on !== on), over = !!idea.dropped && idea.state === 'done';
  // the cards are the last queued one's: they stay on it once a newer guide is written, and on that one's row, the only one the list has
  const last = all.findLast(x => x.queued)?.on, build = last === on || (row && newest && !g.queued && last) ? idea.guideBuild : undefined;
  // by number, so one keeps its place when it starts
  const code = (x: { text: string; open?: { kind: string; id: string } }) => /^T\d+/.exec(x.text)?.[0] ?? (x.open?.kind === 'card' ? x.open.id : ''), order = (x: { text: string }) => Number(code(x).slice(1)) || 0;
  const cards = build?.cards.length ? partsOf(idea, q).cards.filter(x => build.cards.includes(code(x))).sort((a, b) => order(a) - order(b)) : [];
  const stands = g.queued ? 'Queued' : !newest ? 'Replaced by a newer guide' : before ? 'Changed since it was queued' : '';
  const text = words.trim(), message = refineWords(g.title, text), canSend = !!text && fits(message) && !sending;

  const tell = async (send: () => Promise<{ ok: boolean; error?: string }>) => {
    if (sending) return;
    // the button pressed goes: focus waits on the card
    if (card.current?.contains(document.activeElement)) card.current.focus({ preventScroll: true });
    setSending(true); setError(null);
    const went = await send();
    setSending(false);
    if (!went.ok) setError(refusal(went.error));
  };
  const refine = async () => {
    if (!canSend) return;
    setSending(true); setError(null);
    const went = await m.respond(q.id, message);
    setSending(false);
    if (went) { clearWords(); setRefining(false); } else setError(refusal());
  };

  // the answer it is in is prose: its words stay so, the rest is `not-prose` part by part, since that on the whole would take its words too
  return (
    <div ref={card} className="study-answer build-guide" data-build-guide={on} data-guide-row={row || undefined} tabIndex={-1}>
      {row ? <p className="type-body-sm study-name">{g.title}</p> : <Prose size="sm"><MarkdownBlocks text={guideText(answer)} prose /></Prose>}
      {stands && <p className="type-body-sm study-stands not-prose" data-guide-stands><strong>{stands}</strong>{build ? <span data-guide-build>{g.queued ? '' : 'The one queued: '}{buildWords(build)}</span> : null}</p>}
      {!!cards.length && <div className="guide-cards not-prose" data-guide-cards>{cards.map((x, i) => <Item key={x.text} item={x} i={i} open={false} onOpen={x.open && opens(x.open) ? () => open(x.open!) : undefined} />)}</div>}
      {!over && (
        <div className="study-acts not-prose" role="group" aria-label={g.title}>
          {row && <Button size="sm" variant="outline" onClick={() => jumpTo({ key: `${on}-answer` })} data-guide-read>Read</Button>}
          {newest && !g.queued && <Button size="sm" variant="primary" disabled={sending} onClick={() => void tell(() => m.queueGuide(idea.id, on, g.digest ?? ''))} data-guide-queue>Queue</Button>}
          {newest && <Button size="sm" variant="outline" disabled={sending} aria-expanded={refining} onClick={() => setRefining(v => !v)} data-guide-refine>Refine</Button>}
          {!g.queued && <Button size="sm" variant="outline" disabled={sending} onClick={() => void tell(() => m.discardGuide(idea.id, on, g.digest ?? ''))} data-guide-discard>Discard</Button>}
        </div>
      )}
      {refining && newest && !over && (
        <div className="proto-refine not-prose" data-refine data-paste-focused>
          <TextArea id={`refine-${id}`} label="What to change" rows={2} autoFocus value={words} onChange={e => setWords(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void refine(); } }}
            error={fits(message) ? undefined : `This is ${message.length.toLocaleString('en-CA')} characters; the most is 2,000.`} />
          <Button size="sm" variant="primary" disabled={!canSend} onClick={() => void refine()} data-refine-send>Send</Button>
        </div>
      )}
      {error && <p className="type-body-sm chat-refused not-prose" role="alert" data-guide-refused>{error}</p>}
    </div>
  );
}
