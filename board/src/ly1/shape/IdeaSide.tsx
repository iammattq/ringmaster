// "This idea" (T868; the seven stages in it until then, T539): what the idea in view started from, its chat's topics and
// the lines kept from it, each leading to its place there (T870), its conclusion, and
// what came of it: its concept, reviews, studies, cards and releases, each a row that opens what it names. Shut until
// its button in the chat's head is pressed; levain's SidePanel, beside the chat from 1024 px up and over the page below
// it (T866). A side thread open on the idea takes its place there (T872). Only the parts the idea has are shown; core/board/ideas.mjs words every row (`track`).
import { useContext, useEffect, type ReactNode } from 'react';
import { useReducedMotion } from 'framer-motion';
import { Prose, SidePanel } from '@levain/ui-react';
import type { BoardQuestion, BoardState, Idea, IdeaItem } from '../../../../core/types';
import { Guard, maybeThrow } from '../../boundary';
import { MarkdownBlocks } from '../../markdown';
import { useShapeContext } from './context';
import { usePlaces } from './Highlights';
import { answererOf } from './IdeaChat';
import { studyOf } from './PrototypeCard';
import { closeSide, useSidePanel } from './SideThread';
import { ABOUT, Item, liveItem, stageItems, TrackBadge, TrackOpenContext } from './Track';
import './track.css';

/** A Done idea's `reason` that says how it was put away, in the board's words (core/board/ideas.mjs), and concludes nothing. */
const PUT_AWAY = new Set(['archived', 'done in Ask', 'asked before questions were features', 'its cards are done', 'built and reviewed']);

/** What the idea concluded: its chat's own conclusion, else a Done one's reason. A dropped one's reason is the note's. */
export function conclusionOf(idea: Pick<Idea, 'state' | 'dropped' | 'reason'>, q?: Pick<BoardQuestion, 'conclusion'>): string {
  const own = q?.conclusion?.text.trim();
  if (own) return own;
  return idea.state === 'done' && !idea.dropped && idea.reason && !PUT_AWAY.has(idea.reason) ? idea.reason : '';
}

/** The cards of a chat that are studies: its own and its responses' `studies`, and an Ask question's one `study`. */
const studyCards = (q?: BoardQuestion) => new Set([q, ...(q?.thread ?? [])].flatMap(t => [...(t?.studies ?? []), ...(t?.study ? [t.study] : [])]));

/**
 * The rows under each part. A card is on the track once a stage it has reached, so its rows are kept together, in the
 * order the idea's cards were made; the one that only says it was made goes when another says the same and more.
 */
export function partsOf(idea: Idea, q?: BoardQuestion) {
  const at = (s: Parameters<typeof stageItems>[1]) => idea.track[s] ?? [];
  const code = (x: IdeaItem) => /^T\d+/.exec(x.text)?.[0] ?? (x.open?.kind === 'card' ? x.open.id : '');
  const rank = (x: IdeaItem) => { const i = idea.cards.indexOf(code(x)); return i < 0 ? idea.cards.length : i; };
  const all = [...at('Cards'), ...at('Build'), ...at('In review'), ...at('Done').filter(x => x.open?.kind !== 'release')];
  const cards = all
    .filter(x => x.line || !all.some(y => y !== x && y.text === x.text && y.open?.kind === x.open?.kind && y.open?.id === x.open?.id))
    .sort((a, b) => rank(a) - rank(b));
  const studies = studyCards(q);
  return {
    concept: at('Concept'), reviews: at('Review'),
    studies: cards.filter(x => studies.has(code(x))), cards: cards.filter(x => !studies.has(code(x))),
    releases: at('Done').filter(x => x.open?.kind === 'release'),
  };
}

/** The study pages that are this idea's: the one it began as, and those its cards wrote. */
const pagesOf = (state: BoardState, idea: Idea) => {
  const own = idea.from === 'study' ? studyOf(state, idea)?.study : undefined;
  const all = [...(own ? [own] : []), ...[...(state.studies ?? []), ...(state.studiesDecided ?? []), ...(state.studiesArchived ?? [])].filter(s => s.card && idea.cards.includes(s.card))];
  return all.filter((s, i) => all.findIndex(x => x.name === s.name) === i);
};

const Part = ({ id, name, children }: { id: string; name: string; children: ReactNode }) => (
  <section className="about-part" data-idea-part={id} aria-label={name}><h3 className="type-caption m-0 font-semibold text-[var(--color-text-default)]">{name}</h3>{children}</section>
);

function Parts({ idea }: { idea: Idea }) {
  const { state, open, pickIdea, setAbout } = useShapeContext();
  const { opened, keyOf, opens } = useContext(TrackOpenContext);
  const reduce = useReducedMotion();
  maybeThrow('track');
  const q = state.questions.find(x => x.id === idea.id);
  const began = (q?.text ?? (idea.from === 'todo' ? state.todo?.find(t => t.id === idea.id)?.text : undefined) ?? idea.title).trim();
  const conclusion = conclusionOf(idea, q), parts = partsOf(idea, q), pages = pagesOf(state, idea), places = usePlaces(idea, q);
  // back to the chat (T866): the panel closes on the idea's chat at its newest message (the phone pages to Chat:
  // pickIdea), the page to the pane's end and the pane's own box to the thread's end (T619)
  const toChat = () => {
    setAbout(false);
    pickIdea(idea.id);
    requestAnimationFrame(() => {
      const behavior = reduce ? 'auto' : 'smooth';
      document.querySelector('[data-pane="chat"]')?.lastElementChild?.scrollIntoView({ block: 'end', behavior });
      const box = document.querySelector<HTMLElement>('[data-pane="chat"]:not([data-phone]) [data-chat-scroll]');
      box?.scrollTo({ top: box.scrollHeight, behavior });
    });
  };
  // one row for each dialog grows into it: a card with two rows has one dialog
  const morphs = new Set<string>();
  let n = 0;
  const rows = (items: IdeaItem[]) => items.map(x => liveItem(x, state.questions)).map((x, k) => {
    const key = x.open ? keyOf(x.open) : undefined, morph = key && !morphs.has(key) ? key : undefined;
    if (morph) morphs.add(morph);
    return <Item key={`${k}-${x.text}`} item={x} i={n++} morph={morph} open={!!morph && opened === morph} onOpen={x.open && opens(x.open) ? () => open(x.open!) : undefined} />;
  });
  return (
    <div className="about" data-idea={idea.id} data-idea-state={idea.state}>
      <Part id="started" name="What you started from">
        <p className="about-words type-body-sm">{began}</p>
        {idea.messages > 0 && stageItems(idea, 'Talk').map(x => <Item key="chat" item={x} i={n++} open={false} onOpen={toChat} />)}
      </Part>
      {places && <Part id={places.id} name={places.name}>{places.body}</Part>}
      {conclusion && <Part id="conclusion" name="Conclusion"><Prose size="sm"><MarkdownBlocks text={conclusion} prose /></Prose></Part>}
      {!!parts.concept.length && <Part id="concept" name="Concept">{rows(parts.concept)}</Part>}
      {!!parts.reviews.length && <Part id="reviews" name="Reviews">{rows(parts.reviews)}</Part>}
      {!!(parts.studies.length + pages.length) && (
        <Part id="studies" name="Studies">
          {rows(parts.studies)}
          {pages.map(s => <a key={s.name} className="ask-row track-item" data-idea-item="" data-study-page={s.name} href={s.url} target="_blank" rel="noreferrer" title={s.title}><span className="track-words">{s.title}</span><span className="track-live">open page</span></a>)}
        </Part>
      )}
      {!!parts.cards.length && <Part id="cards" name="Cards">{rows(parts.cards)}</Part>}
      {!!parts.releases.length && <Part id="releases" name="Releases">{rows(parts.releases)}</Part>}
    </div>
  );
}

export function ThisIdea() {
  const { state, idea, about, setAbout } = useShapeContext();
  const q = idea ? state.questions.find(x => x.id === idea.id) : undefined;
  // one thing at a time: the side thread, and what was there before it once it closes
  const side = useSidePanel(idea, q, answererOf(q));
  // closing gives the focus back to the button that opened it (levain's); after another pick that button is gone with
  // its chat, so the new chat's own takes it
  useEffect(() => {
    if (!about && document.activeElement?.closest('[data-side-panel]')) document.querySelector<HTMLElement>('[data-this-idea]')?.focus({ preventScroll: true });
  }, [about]);
  return (
    <SidePanel open={(about || !!side) && !!idea} onClose={side ? closeSide : () => setAbout(false)} title={side ? 'Side thread' : ABOUT} footer={side?.footer} className="rm-this-idea">
      {side ? side.body : <><TrackBadge />{idea && <Guard where={ABOUT} reset={idea}><Parts idea={idea} /></Guard>}</>}
    </SidePanel>
  );
}
