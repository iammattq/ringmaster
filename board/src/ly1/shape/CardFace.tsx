// A card's face, by the card's number: what the Flow map shows over a chip, on hover or held open by a tap (flow/Peek.tsx).
// It is a picture of the card, inert: nothing on it presses.
// One layout for every stage (faces.tsx FaceLayout): the status glyph and the card's number, its idea's chip or "quick
// task" and its planned version; the title; one status line (T510's own words, never an invented one). Once someone has
// the card, a second line says who and for how long (T570: the server's state.holders, core/board/holder.mjs), red past
// its usual time.
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { RelativeTime } from '@levain/ui-react';
import { Eye } from 'lucide-react';
import type { BoardState, DoneGroup, DoneLine } from '../../../../core/types';
import { holderWords } from '../../../../core/board/holder.mjs';
import { nextUp } from '../../model';
import { day } from '../../time';
import { CardLine, FaceLayout, JOIN, StartedFace, StatusLine, TicketFace, useStatusLine, type Agent } from '../faces';
import { StatusIcon } from '../status';
import { useShapeContext } from './context';
import { IdeaChip } from './IdeaChip';
import './card-face.css';

/** The members in progress (not the PM), which only Board.tsx can tell a card's face. */
export const AgentsContext = createContext<Agent[]>([]);

/** A card's planned version (T44). */
const versionOf = (state: Pick<BoardState, 'releases'>, id?: string) => (id ? state.releases?.targets[id] : undefined);

/** The cards being built: taken from the queue, not yet at a review stage (state.inReview holds those). */
export const building = (state: BoardState) => {
  const review = new Set((state.inReview ?? []).map(c => c.id));
  return (state.progress?.started ?? []).filter(c => !review.has(c.id)).map(c => ({ ...c, who: state.progress?.stages?.[c.id]?.who }));
};

/** A taken card nobody has been on for 30 min (T784, core/board/progress.mjs): Not started. */
const isNobody = (state: Pick<BoardState, 'progress'>, id: string) => !!state.progress?.stages?.[id]?.nobody;

/** Whether a look or decide names a card: core/board/progress.mjs namesCode's rule (its id or title, or its branch
 *  carries the code), kept here because that module reads files and the page can't load it. */
export const namesCard = (it: { id?: string; title?: string; branch?: string }, code: string) =>
  new RegExp(String.raw`(^|[^A-Za-z0-9])${code}(?![A-Za-z0-9])`).test([it.id, it.title].filter(Boolean).join(' '))
  || (!!it.branch && it.branch.toLowerCase().split(/[/_-]/).includes(code.toLowerCase()));
/** A done card's line (`completed.lines`): its stats and its dialog's key. */
export const doneLine = (state: Pick<BoardState, 'completed'>, c: { id?: string; text: string }): DoneLine =>
  state.completed.lines.find(l => l.text === c.text) ?? (c.id ? state.completed.lines.find(l => l.id === c.id) : undefined) ?? { text: c.text, ...(c.id ? { id: c.id } : {}), release: null, by: 'none' };
/** "Merged Dec 6": a done card's line. Its day is the card's own (S1's `at`) or, until the state carries one, the end of
 *  its stats (its done, or its last round at the merge); a card with neither says "Merged". */
export const mergedLine = (c: { at?: string }, line: DoneLine) => { const at = c.at ?? line.stats?.to; return at ? `Merged ${day(at)}` : 'Merged'; };

/* ---------------- who has the card now (T570) ---------------- */

/** A card's holder as its line reads now (core/board/holder.mjs holderWords on state.holders): its age counts on with
 *  the clock, and it turns red when it passes its usual time. Null when the card has none. */
export function useHolder(code: string | undefined, state: Pick<BoardState, 'holders'>) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = window.setInterval(() => setNow(Date.now()), 30_000); return () => window.clearInterval(t); }, []);
  const h = code ? state.holders?.[code] : undefined;
  return h ? { ...holderWords(h, now)!, kind: h.kind, who: h.who } : null;
}

/** The holder's words in a line's parts: keep the age with its separator as the lead wraps. */
export const HolderWords = ({ w }: { w: NonNullable<ReturnType<typeof useHolder>> }) => (
  <><span className="status-lead">{w.lead}{w.age && JOIN}</span>{w.age && <span className="status-age">{w.sep.trimStart() + w.age}</span>}</>
);

/** The card's second line (T570): who has it now and for how long ("eng2 building · 12 min", "Reviewer reading · 5 min"),
 *  red past its usual time. Nothing for a card no one holds. */
export function HolderLine({ code }: { code: string }) {
  const { state } = useShapeContext();
  const w = useHolder(code, state);
  if (!w) return null;
  return <p className="status-line face-holder" data-holder={w.kind} data-red={w.red || undefined} title={w.text}><HolderWords w={w} /></p>;
}

/** A card nobody is on (T784). */
function NobodyFace({ c }: { c: { id: string; text: string; at: string } }) {
  const { state } = useShapeContext();
  return (
    <FaceLayout status="queued" word="Not started" number={c.id} chip={<IdeaChip id={c.id} />} version={versionOf(state, c.id)} title={c.text}>
      <CardLine kind="nobody" text="Not started: taken, and nobody is on it" lead={<>Not started · taken <RelativeTime at={c.at} /> ago</>} />
    </FaceLayout>
  );
}

/** The glyph of a card in review: lucide's Eye with the glyphs' own class (their size, stroke and colours: amber while
 *  it waits on the designer). */
const ReviewGlyph = ({ you, label }: { you?: boolean; label?: string }) => (
  <Eye className="ic st" data-status={you ? 'you' : 'idle'} data-review-glyph="" aria-hidden={label ? undefined : true} aria-label={label} role={label ? 'img' : undefined} />
);

/** The amber line of a card waiting on the designer: the `you` glyph and T510's words ("Look · waiting on you · 20 min"). */
function YouLine({ id }: { id: string }) {
  const { state } = useShapeContext();
  const line = useStatusLine({ code: id }, state);
  const lead = line?.lead ?? 'Waiting on you';
  return (
    <p className="status-line face-you-line" data-status-line="you" title={line?.text ?? lead}>
      <StatusIcon status="you" decorative /><span className="status-lead">{lead}{line?.age && JOIN}</span>{line?.age && <span className="status-age">{'· ' + line.age}</span>}
    </p>
  );
}

/** The face of a card in review. */
function ReviewFace({ c }: { c: NonNullable<BoardState['inReview']>[number] }) {
  const { state } = useShapeContext();
  return (
    <FaceLayout status={c.you ? 'you' : 'idle'} icon={c.you ? undefined : <ReviewGlyph label="In review" />} number={c.id} chip={<IdeaChip id={c.id} />} version={versionOf(state, c.id)} title={c.text}>
      {c.you ? <YouLine id={c.id} /> : <StatusLine code={c.id} state={state} />}
      <HolderLine code={c.id} />
    </FaceLayout>
  );
}

/** The face of a merged card. */
function DoneFace({ c }: { c: DoneGroup['cards'][number] }) {
  const { state } = useShapeContext();
  const words = mergedLine(c, doneLine(state, c));
  return (
    <FaceLayout status="done" word="Merged" number={c.id ?? ''} chip={<IdeaChip id={c.id} />} title={c.text}>
      <CardLine lead={words} text={words} kind="merged" />
    </FaceLayout>
  );
}

/** Where a card is now, by its number: what CardFace draws for it; null for a number the board has no card for. */
export function cardOf(state: BoardState, id: string) {
  const review = state.inReview?.find(c => c.id === id);
  if (review) return { kind: 'review' as const, card: review };
  const started = building(state).find(c => c.id === id);
  if (started) return { kind: 'progress' as const, card: started };
  const queued = state.next.find(t => t.id === id);
  if (queued) return { kind: 'queued' as const, card: queued };
  const done = (state.doneGroups ?? []).flatMap(g => g.cards).find(c => c.id === id);
  if (done) return { kind: 'done' as const, card: { ...done, id } };
  return null;
}

/** A card's face, by its number (T797). Nothing for a number the board has no card for. */
export function CardFace({ id }: { id: string }) {
  const { state } = useShapeContext();
  const agents = useContext(AgentsContext);
  const of = cardOf(state, id);
  if (!of) return null;
  let face: ReactNode;
  if (of.kind === 'review') {
    face = <ReviewFace c={of.card} />;
  } else if (of.kind === 'progress') {
    const c = of.card, a = agents.find(x => x.who === c.who || x.codes.includes(c.id));
    face = !a && isNobody(state, c.id) ? <NobodyFace c={c} /> : <><StartedFace t={c} state={state} chip={<IdeaChip id={c.id} />} member={a} version={versionOf(state, c.id)} /><HolderLine code={c.id} /></>;
  } else if (of.kind === 'queued') {
    face = <TicketFace t={of.card} version={versionOf(state, of.card.id)} chip={<IdeaChip id={of.card.id} />} first={of.card.id === nextUp(state.next, state.progress?.stages)?.id} state={state} />;
  } else {
    face = <DoneFace c={of.card} />;
  }
  return <article className="card" data-id={id} data-card-preview={of.kind}>{face}</article>;
}
