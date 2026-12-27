// What was said about an idea outside its chat (T1030): on its cards, its looks and decides, and its studies. Rows in the
// chat, in time order, each saying where, with Open to that place. Read from the server once the chat is open, and again
// when something on the idea changes: nothing of it is on the board's state, so opening a chat waits on none of it.
//  - A card opens its own sheet, where its chat is; a study opens its page.
//  - An answered look or decide has left For you, so it opens here: what was asked, the answer whole, what the PM
//    recommended, and the way to the card it was about.
import { Button, Prose, StatusCardDialog } from '@levain/ui-react';
import { useContext, useEffect, useMemo, useState } from 'react';
import type { BoardState, Idea, IdeaOpen, SaidElsewhere } from '../../../../core/types';
import { saidOn } from '../../api';
import { DialogBody } from '../../dialog';
import { MarkdownBlocks, plainText } from '../../markdown';
import { closes } from '../../windows';
import { Time } from '../QuestionThread';
import { StatusLabel } from '../status';
import { Thumbs } from '../TodoDialog';
import { TrackOpenContext } from './Track';

const NONE: SaidElsewhere[] = [];

/** What was said about `idea` elsewhere, oldest first; none until it is read, or when it can't be (the chat then has its events, as ever). */
export function useSaid(idea: Idea, chats: BoardState['cardChats']): SaidElsewhere[] {
  const [rows, setRows] = useState(NONE);
  // a line on one of its cards, an answer, a verdict
  const stamp = useMemo(() => JSON.stringify([idea.cards.map(c => chats?.[c]?.n ?? 0), idea.events, idea.studies]), [idea, chats]);
  useEffect(() => {
    let gone = false;
    saidOn(idea.id).then(r => { if (!gone) setRows(r); }, () => {});
    return () => { gone = true; };
  }, [idea.id, stamp]);
  return rows;
}

/** The most of a line shown before More, and the most lines of a run before the rest are folded. */
const SHORT = 280, RUN = 3;
const WHERE = { card: 'On the card', look: 'On the look', decide: 'Answering', study: 'On the study' };
const WHO = { you: 'You', agent: 'The card’s agent', pm: 'The PM' };

function Line({ r }: { r: SaidElsewhere }) {
  const [whole, setWhole] = useState(false);
  const words = plainText(r.text), long = words.length > SHORT;
  return (
    <div className="said-line type-body-sm" data-said-who={r.who}>
      <p className="m-0"><strong>{WHO[r.who]}</strong> <Time at={r.at} /></p>
      {whole ? <Prose size="sm"><MarkdownBlocks text={r.text} prose /></Prose> : <p className="m-0">{long ? `${words.slice(0, SHORT).trimEnd()}…` : words}</p>}
      {long && <button type="button" className="text-action chat-open" aria-expanded={whole} onClick={() => setWhole(!whole)} data-said-more>{whole ? 'Less' : 'More'}</button>}
      <Thumbs images={r.images} />
    </div>
  );
}

/** A run of lines said in one place. */
export function Said({ rows, open }: { rows: SaidElsewhere[]; open: (t: IdeaOpen, plain?: boolean) => void }) {
  const { opens } = useContext(TrackOpenContext);
  const [all, setAll] = useState(false), [asked, setAsked] = useState(false);
  const r = rows[0]!, item = r.place === 'look' || r.place === 'decide', name = `${r.id}${r.title ? ` · ${r.title}` : ''}`;
  const fold = !all && rows.length > RUN ? rows.length - (RUN - 1) : 0;
  const go = r.place === 'card' ? (opens({ kind: 'card', id: r.id }) ? () => open({ kind: 'card', id: r.id }, true) : null) : item ? () => setAsked(true) : null;
  return (
    <div className="chat-said" data-said={r.place} data-said-id={r.id}>
      <div className="said-head">
        <p className="type-caption m-0">{WHERE[r.place]} {r.place === 'study' ? r.title || r.id : name}</p>
        {go && <button type="button" className="text-action chat-open" aria-label={`Open ${name}`} onClick={go} data-said-open>Open</button>}
        {r.place === 'study' && r.url && <a className="text-action chat-open" href={r.url} target="_blank" rel="noreferrer" aria-label={`Open the study ${r.title || r.id}`} data-said-open>Open</a>}
      </div>
      {fold > 0 && <button type="button" className="text-action chat-open" onClick={() => setAll(true)} data-said-all>Show {fold} earlier</button>}
      {rows.slice(fold).map((x, i) => <Line key={fold + i} r={x} />)}
      {item && <SaidDialog r={r} rows={rows} shown={asked} onClose={() => setAsked(false)} card={r.card && opens({ kind: 'card', id: r.card }) ? () => { setAsked(false); open({ kind: 'card', id: r.card! }, true); } : undefined} />}
    </div>
  );
}

/** An answered look or decide: what was asked and what the designer said. */
function SaidDialog({ r, rows, shown, onClose, card }: { r: SaidElsewhere; rows: SaidElsewhere[]; shown: boolean; onClose: () => void; card?: () => void }) {
  return (
    <StatusCardDialog id={`said-${r.id}-plain`} open={shown} onClose={closes('said', onClose)} number={r.id}
      kind={{ label: <StatusLabel status="done">{r.place === 'look' ? 'Look' : 'Decide'}</StatusLabel> }} title={r.title || r.id}>
      <DialogBody data-said-dialog={r.id}>
        {rows.map((x, i) => (
          <section key={i} className="space-y-3xs">
            <p className="type-label m-0">You answered <Time at={x.at} /></p>
            <p className="type-body-sm m-0 whitespace-pre-wrap [overflow-wrap:anywhere]">{x.text}</p>
            <Thumbs images={x.images} />
          </section>
        ))}
        {r.rec && <section className="space-y-3xs"><p className="type-label m-0">The PM recommended</p><p className="type-body-sm m-0 text-[var(--color-text-muted)]">{r.rec}</p></section>}
        {card && <p className="m-0"><Button size="sm" variant="outline" onClick={card} data-said-card>Open {r.card}</Button></p>}
      </DialogBody>
    </StatusCardDialog>
  );
}
