// The kanban (T540, T506 step two, S5): Project view's four columns, Queued, In progress, In review and Done by
// release, each in the board's own column container (D245) with the board's head; the heads are the legend, so there is
// no outer "Project" pane and no "Queued → In progress → …" line (the prototype's grey box needed the words).
//
// One card face in all four (faces.tsx KanbanFace): the status glyph and the card's number, its idea's chip or "quick
// fix" and its planned version (its category is in its dialog); the title; one status line (T510's own words, never an invented one).
// From In progress on, a second line under it says who has the card now and for how long (T570, HolderLine: the
// server's state.holders, core/board/holder.mjs), red past its usual time; a tap on it opens Watch on the card.
//   Queued       today's sections and order (New, Briefed, the held ones last) and today's drag on a computer: Board.tsx
//                builds it (its cards, its dialogs and its drag are there) and hands it over in KanbanParts.
//   In progress  the PM's strip, without the landing line; then one card per card being built (Q7: a member on two
//                cards is two cards), the exceptions first; a tap opens the member's dialog. Last, under "Taken, nobody
//                on it", the cards taken over 30 min ago that no one has started (T784), not counted as in progress.
//   In review    the landing queue's line (Q8), then every card past its member's done and not merged
//                (state.inReview), the ones waiting on the designer first, amber, their line a button that opens the
//                look or decide itself.
//   Done         state.doneGroups: each planned version (its count; Release… on the first: the one the Release dialog
//                cuts; past 10 unreleased lines its count amber with the caution, T635), the
//                lines no version holds, the last shipped version (folded; its notes; Deploy), "Older releases".
// Shape.tsx (S2's) calls kanbanColumns(state) and draws each column on the grid or the phone's strip; what Board.tsx
// alone can build reaches the columns through KanbanParts, a context Board.tsx provides round the shape.
import { createContext, useContext, useEffect, useId, useState, type ComponentType, type ReactNode } from 'react';
import { Button, morphId, RelativeTime, Tooltip } from '@levain/ui-react';
import { Eye } from 'lucide-react';
import type { BoardState, DoneGroup, DoneLine, InReviewCard, Releases } from '../../../../core/types';
import { holderWords } from '../../../../core/board/holder.mjs';
import { WorkerList } from './WorkerList';
import { macDown } from '../../../../core/board/release-words.mjs';
import { knowledgeUrl } from '../../api';
import { Guard, maybeThrow } from '../../boundary';
import { DoneLineDialog, lineKey, type CompletedChat } from '../../DoneLine';
import type { Item } from '../../items';
import { DeployActions, GREEN } from '../../Release';
import { day } from '../../time';
import { Chevron, Collapse, useCollapsed, type ColumnSpec } from '../columns';
import { agentOf, CardLine, JOIN, KanbanFace, StartedFace, StatusLine, TicketFace, useStatusLine, type Agent } from '../faces';
import { LandingLine } from '../PmLog';
import { StatusIcon } from '../status';
import { ThinkingMark } from '../ThinkingMark';
import { useShapeContext } from './context';
import { IdeaChip } from './IdeaChip';
import './kanban.css';

/** What Board.tsx's tappable card takes (its TapCard: the arrival, the tap, the morph into its dialog). */
export type TapCardProps = { id: string; i: number; morph?: string; open: boolean; onOpen: () => void; label: string; children: ReactNode };

/** What only Board.tsx can build, handed to the kanban's columns (Shape.tsx is S2's and passes none of it on). */
export interface KanbanParts {
  /** Queued's body as today's board builds it: its sections, its cards (the kanban's face) and its drag */
  queued: ReactNode
  /** the PM's strip, without the landing queue's line (it is In review's) */
  strip: ReactNode
  /** the members in progress (not the PM), the exceptions first, and the one whose dialog is open */
  agents: Agent[]
  openAgent: string | null
  /** …opened from this card of theirs, whose stop it then explains too (T836, T828) */
  setOpenAgent: (who: string, card?: string) => void
  /** Watch, for a member running hidden */
  watch: (who: string) => (() => void) | undefined
  /** Watch on a card (T570): its member's screen while it works on it, else the card's story */
  watchCard: (code: string) => void
  /** a card's planned version */
  target: (id?: string) => string | undefined
  /** In progress's head: the pool's gear and the exceptions' marks */
  poolButton: ReactNode
  marks: ReactNode
  /** a done card's chat (T453) */
  chat: CompletedChat
  TapCard: ComponentType<TapCardProps>
}
export const KanbanPartsContext = createContext<KanbanParts | null>(null);
function useParts(): KanbanParts {
  const v = useContext(KanbanPartsContext);
  if (!v) throw new Error('the kanban outside its parts (Board.tsx provides KanbanPartsContext)');
  return v;
}

export const EMPTY = {
  queued: 'Nothing queued. The + adds a quick task.',
  progress: "Nobody's on anything.",
  review: 'Nothing in review.',
  /** Done, with nothing merged since the last release (`latest`), or ever */
  done: (latest?: string | null) => (latest ? `Nothing merged since ${latest}.` : 'Nothing merged yet.'),
};
const Empty = ({ children }: { children: ReactNode }) => <p data-empty-line="" className="type-caption py-xs text-[var(--color-text-muted)]">{children}</p>;

/* ---------------- which column a card is in ---------------- */

/** The cards being built: taken from the queue, not yet at a review stage (state.inReview holds those). */
export const building = (state: BoardState) => {
  const review = new Set((state.inReview ?? []).map(c => c.id));
  return (state.progress?.started ?? []).filter(c => !review.has(c.id)).map(c => ({ ...c, who: state.progress?.stages?.[c.id]?.who }));
};

/** A taken card nobody has been on for 30 min (T784, core/board/progress.mjs): Not started, under its own heading. */
const isNobody = (state: Pick<BoardState, 'progress'>, id: string) => !!state.progress?.stages?.[id]?.nobody;

/** In review's cards, the ones waiting on the designer first; each group in the state's order. */
export const reviewOrder = (state: Pick<BoardState, 'inReview'>): InReviewCard[] => {
  const list = state.inReview ?? [];
  return [...list.filter(c => c.you), ...list.filter(c => !c.you)];
};

/** The merged cards not released yet: every planned version's and the ones no version holds (Done's head). */
export const unreleased = (state: Pick<BoardState, 'doneGroups'>) => (state.doneGroups ?? []).filter(g => g.status !== 'shipped').reduce((n, g) => n + g.count, 0);

export type ProgressCard =
  | { kind: 'card'; key: string; card: ReturnType<typeof building>[number]; a?: Agent; /** its member's first card: the one its dialog grows from */ first: boolean }
  | { kind: 'member'; key: string; a: Agent };
/**
 * In progress's cards (Q7): one for each card being built, in its member's place (`agents` come exceptions first:
 * waiting on you, blocked, silent), a member on two cards being two; then the started cards no member here carries.
 * A member with no card being built and none in review (a helper with no card, a task with no number) keeps a card of
 * its own, so nobody at work leaves the board.
 */
export function progressCards(state: BoardState, agents: Agent[]): ProgressCard[] {
  const work = building(state), review = new Set((state.inReview ?? []).map(c => c.id)), taken = new Set<string>();
  const out: ProgressCard[] = [];
  for (const a of agents) {
    const mine = work.filter(c => !taken.has(c.id) && (c.who === a.who || a.codes.includes(c.id)));
    mine.forEach((card, n) => { taken.add(card.id); out.push({ kind: 'card', key: card.id, card, a, first: n === 0 }); });
    if (!mine.length && !a.codes.some(c => review.has(c))) out.push({ kind: 'member', key: a.who, a });
  }
  for (const card of work) if (!taken.has(card.id)) out.push({ kind: 'card', key: card.id, card, first: false });
  return out;
}

/** Whether a look or decide names a card: core/board/progress.mjs namesCode's rule (its id or title, or its branch
 *  carries the code), kept here because that module reads files and the page can't load it. */
export const namesCard = (it: { id?: string; title?: string; branch?: string }, code: string) =>
  new RegExp(String.raw`(^|[^A-Za-z0-9])${code}(?![A-Za-z0-9])`).test([it.id, it.title].filter(Boolean).join(' '))
  || (!!it.branch && it.branch.toLowerCase().split(/[/_-]/).includes(code.toLowerCase()));
/** The look or decide a card waits on, of Your work's open items; a decide before a look, as the status line names it. */
export function waitsOn(items: Item[], code: string): { kind: 'look' | 'decide'; id: string } | undefined {
  const of = (kind: 'decide' | 'look') => items.find(it => it.kind === kind && namesCard((it.kind === 'look' ? it.l : it.kind === 'decide' ? it.d : {}) as { id?: string; title?: string; branch?: string }, code));
  const it = of('decide') ?? of('look');
  return it && (it.kind === 'look' || it.kind === 'decide') ? { kind: it.kind, id: it.id } : undefined;
}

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

/** The card's second line (T570): who has it now and for how long ("eng2 building · 12 min", "PM reviewing · 5 min"),
 *  red past its usual time; a button that opens Watch on the card. Nothing for a card no one holds. */
export function HolderLine({ code }: { code: string }) {
  const { state } = useShapeContext();
  const { watchCard } = useParts();
  const w = useHolder(code, state);
  if (!w) return null;
  return (
    <button type="button" className="status-line kb-holder" data-holder={w.kind} data-red={w.red || undefined} title={`${w.text}: watch ${code}`}
      aria-label={`${w.text}${w.red ? ', past its usual time' : ''}. Watch ${code}`} onClick={e => { e.stopPropagation(); watchCard(code); }}>
      <HolderWords w={w} />
    </button>
  );
}

/* ---------------- the columns' bodies ---------------- */

/** A column's body: its own Guard, so one that throws leaves the other three (`?throw=kanban-<title>` forces it). */
function Body({ title, children }: { title: string; children: ReactNode }) {
  const { state } = useShapeContext();
  return <Guard where={title} reset={state}><Thrower id={'kanban-' + title} />{children}</Guard>;
}
function Thrower({ id }: { id: string }) { maybeThrow(id); return null; }
const cardsBox = 'flex flex-col gap-md';

function Queued() {
  return <>{useParts().queued}</>;
}

/** A card nobody is on (T784): the column's, and the Flow preview's (KanbanCard). */
function NobodyFace({ c }: { c: { id: string; text: string; at: string } }) {
  const { target } = useParts();
  return (
    <KanbanFace status="queued" word="Not started" number={c.id} chip={<IdeaChip id={c.id} />} version={target(c.id)} title={c.text}>
      <CardLine kind="nobody" text="Not started: taken, and nobody is on it" lead={<>Not started · taken <RelativeTime at={c.at} /> ago</>} />
    </KanbanFace>
  );
}

function InProgress() {
  const { state, open } = useShapeContext();
  const { strip, agents, openAgent, setOpenAgent, watch, watchCard, target, TapCard } = useParts();
  const headId = useId();
  const all = progressCards(state, agents);
  const waits = (c: ProgressCard) => c.kind === 'card' && !c.a && isNobody(state, c.card.id);
  const cards = all.filter(c => !waits(c)), nobody = all.flatMap(c => (c.kind === 'card' && waits(c) ? [c.card] : []));
  return (
    <>
      <WorkerList state={state} />
      {/* in a quarter-width column the strip's head (its state, its cost, the harness, Watch) takes two lines: kanban.css */}
      <div className="kb-strip" data-kanban-strip="">{strip}</div>
      {cards.map((c, i) => {
        // (faces.tsx's AloneCard, with the holder's line); T828: a tap opens the card's own small dialog
        if (c.kind === 'card' && !c.a) return (
          <div key={c.key} data-alone={c.card.id}>
            <TapCard id={c.card.id} i={i} open={false} onOpen={() => open({ kind: 'card', id: c.card.id })} label={`${c.card.id}: ${c.card.text}`}>
              <StartedFace t={c.card} state={state} chip={<IdeaChip id={c.card.id} />} version={target(c.card.id)} /><HolderLine code={c.card.id} />
            </TapCard>
          </div>
        );
        const a = c.a!, who = a.who, onWatch = watch(who);
        // its member's dialog grows from the member's first card; a second card of the same member opens it plainly
        return (
          <TapCard key={c.key} id={c.kind === 'card' ? c.card.id : who} i={i} morph={c.kind === 'member' || c.first ? morphId('agent-' + who) : undefined} open={openAgent === who}
            onOpen={() => setOpenAgent(who, c.kind === 'card' ? c.card.id : undefined)} label={c.kind === 'card' ? `${c.card.id}, ${who}: ${c.card.text}` : `${who}: ${a.title}`}>
            {c.kind === 'card'
              // a hidden member's eye opens Watch on the card (its screen while it works on it, T570)
              ? <><StartedFace t={c.card} state={state} chip={<IdeaChip id={c.card.id} />} member={{ a, onWatch: onWatch && (() => watchCard(c.card.id)) }} version={target(c.card.id)} /><HolderLine code={c.card.id} /></>
              : <StartedFace t={{ id: [who, ...a.codes].join(' · '), text: a.title }} state={state} chip={null} member={{ a, onWatch }} version={a.version} />}
          </TapCard>
        );
      })}
      {cards.length === 0 && !state.poolSlots?.busy && <Empty>{EMPTY.progress}</Empty>}
      {nobody.length > 0 && (
        // Queued's hairline and label (columns.tsx QueuedSections)
        <section className="border-t border-[var(--color-border-subtle)] pt-md" aria-labelledby={headId} data-nobody="">
          <h3 id={headId} className="type-caption m-0 pb-2xs text-[var(--color-text-muted)]">Taken, nobody on it</h3>
          <div className={cardsBox}>
            {nobody.map((c, i) => (
              <div key={c.id} data-alone={c.id}>
                <TapCard id={c.id} i={cards.length + i} open={false} onOpen={() => open({ kind: 'card', id: c.id })} label={`${c.id}, not started: ${c.text}`}>
                  <NobodyFace c={c} />
                </TapCard>
              </div>
            ))}
          </div>
        </section>
      )}
    </>
  );
}
/** In progress's exception marks, on its head and its pill (they are Board's, of the live members). */
const Marks = () => <>{useParts().marks}</>;
const Pool = () => <><span data-worker-count="" />{useParts().poolButton}</>;

/** In review's glyph, on its head, its pill and its cards: lucide's Eye, as the PM strip's Reviewing icon, with the
 *  glyphs' class (their size, stroke and colours: amber while it waits on the designer). */
export const ReviewGlyph = ({ you, label }: { you?: boolean; label?: string }) => (
  <Eye className="ic st" data-status={you ? 'you' : 'idle'} data-review-glyph="" aria-hidden={label ? undefined : true} aria-label={label} role={label ? 'img' : undefined} />
);

/** The amber line of a card waiting on the designer: the `you` glyph and T510's words ("Look · waiting on you · 20
 *  min"), a button that opens the look or decide itself; plain (still amber) when Your work has no such item. */
function YouLine({ id }: { id: string }) {
  const { state, m, open } = useShapeContext();
  const line = useStatusLine({ code: id }, state);
  const item = waitsOn(m.items, id);
  const lead = line?.lead ?? 'Waiting on you', text = line?.text ?? lead;
  const inside = <><StatusIcon status="you" decorative /><span className="status-lead">{lead}{line?.age && JOIN}</span>{line?.age && <span className="status-age">{'· ' + line.age}</span>}</>;
  return item
    ? <button type="button" className="status-line kb-you-line" data-you-line={item.kind} data-status-line="you" title={text} onClick={e => { e.stopPropagation(); open(item); }}>{inside}</button>
    : <p className="status-line kb-you-line" data-you-line="" data-status-line="you" title={text}>{inside}</p>;
}

/** An In review card's face: the column's, and the Flow preview's (KanbanCard). */
function ReviewFace({ c }: { c: NonNullable<BoardState['inReview']>[number] }) {
  const { state } = useShapeContext();
  const { target } = useParts();
  return (
    <KanbanFace status={c.you ? 'you' : 'idle'} icon={c.you ? undefined : <ReviewGlyph label="In review" />} number={c.id} chip={<IdeaChip id={c.id} />} version={target(c.id)} title={c.text}>
      {c.you ? <YouLine id={c.id} /> : <StatusLine code={c.id} state={state} />}
      <HolderLine code={c.id} />
    </KanbanFace>
  );
}

function InReview() {
  const { state, open } = useShapeContext();
  const { TapCard } = useParts();
  const cards = reviewOrder(state);
  return (
    <>
      {/* the landing queue's line (Q8): its PM-strip look, the strip's well round it */}
      {state.landing && <section className="pm-log" aria-label="Landing queue" data-landing-strip=""><LandingLine landing={state.landing} progress={state.landingProgress} /></section>}
      {cards.map((c, i) => (
        <div key={c.id} className={c.you ? 'kb-you' : undefined} data-review-card={c.id} data-you={c.you || undefined}>
          <TapCard id={c.id} i={i} open={false} onOpen={() => open({ kind: 'card', id: c.id })} label={`${c.id}: ${c.text}${c.you ? ', waiting on you' : ''}`}>
            <ReviewFace c={c} />
          </TapCard>
        </div>
      ))}
      {cards.length === 0 && <Empty>{EMPTY.review}</Empty>}
    </>
  );
}

/** A done card's key: its line's (Completed's lineKey), its group, and its place among the group's lines of the same
 *  key. Two merged lines can carry one card number (a card and its later fix), in one release or two. */
export const doneKey = (state: BoardState, g: DoneGroup, i: number): string => {
  const k = (c: DoneGroup['cards'][number]) => lineKey(doneLine(state, c)), mine = k(g.cards[i]!);
  const n = g.cards.slice(0, i).filter(c => k(c) === mine).length;
  return `${mine}@${g.version ?? 'none'}${n ? '#' + n : ''}`;
};

/** A Done card's face: the column's, and the Flow preview's (KanbanCard). */
function DoneFace({ c }: { c: DoneGroup['cards'][number] }) {
  const { state } = useShapeContext();
  const words = mergedLine(c, doneLine(state, c));
  return (
    <KanbanFace status="done" word="Merged" number={c.id ?? ''} chip={<IdeaChip id={c.id} />} title={c.text}>
      <CardLine lead={words} text={words} kind="merged" />
    </KanbanFace>
  );
}

/** A Done group's cards: each the kanban's face with "Merged Dec 6"; a tap opens the done line's dialog. */
function DoneCards({ g, opened, onOpen }: { g: DoneGroup; opened: string | null; onOpen: (key: string) => void }) {
  const { state } = useShapeContext();
  const { TapCard } = useParts();
  return (
    <div className={cardsBox} role="list" aria-label={`${g.version ?? 'Not in a release yet'}: merged cards`}>
      {g.cards.map((c, i) => {
        const key = doneKey(state, g, i);
        return (
          <div key={key} role="listitem">
            <TapCard id={key} i={i} morph={morphId(key)} open={opened === key} onOpen={() => onOpen(key)} label={`${c.id ?? 'Done'}: ${c.text}`}>
              <DoneFace c={c} />
            </TapCard>
          </div>
        );
      })}
      {g.count > g.cards.length && <p className="type-caption text-[var(--color-text-muted)]" data-done-more="">and {g.count - g.cards.length} more</p>}
    </div>
  );
}

const cardsWord = (n: number) => `${n} ${n === 1 ? 'card' : 'cards'}`;

/**
 * The release caution (T635; once Your work's W-release warning): past 10 unreleased lines the box's count turns amber
 * with the warning glyph beside it, a button whose levain Tooltip carries the warning's words (hover, keyboard focus,
 * and a tap on the phone: `toggle`).
 */
function Caution({ what }: { what: string }) {
  return (
    <Tooltip content={what} toggle data-release-caution-tip="">
      <button type="button" className="kb-caution kb-tap" aria-label={`Release warning: ${what}`} data-release-caution="">
        <StatusIcon status="warning" decorative />
      </button>
    </Tooltip>
  );
}

/** The caution's words for a box: the warning's, plus the box's own number when it holds fewer than the unreleased
 *  lines the warning counts (a plan needn't hold every merged card; the rest wait in "Not in a release yet"), unless
 *  the words already name it (the plans and held wordings: "v0.37.0 (2 of them)", "v0.37.0 open (2 of them)"). */
export function cautionWords(what: string, g: DoneGroup, unreleased: number | undefined): string {
  if (unreleased === undefined || g.count === unreleased) return what;
  if (g.version && new RegExp(`${g.version.replace(/\./g, '\\.')}[^.]*\\(${g.count} of them\\)`).test(what)) return what;
  return `${what} ${g.version ? `${g.version} holds ${g.count} of them.` : `${g.count} of them aren't in a release yet.`}`;
}

type Planned = Releases['versions'][number];
/** A version's pill (T636, the Cut card's job since it left Your work): "planned"; "ready" once the PM readied it and
 *  its Mac check passed (or it has none); "Mac check" with the thinking mark while that runs, "Mac check failed" or
 *  "Mac check lost" when it went down (the PM fixes it before any tag; `title` says so); "releasing" with the thinking mark once the
 *  designer said go. `status` is the group's data-release-status. */
export function pillOf(v: Planned | undefined, releasing: boolean): { status: string; label: string; title?: string; busy?: boolean } {
  if (releasing) return { status: 'releasing', label: 'releasing', busy: true };
  if (v?.status !== 'ready') return { status: 'planned', label: 'planned' };
  if (v.mac?.state === 'running') return { status: 'mac-check', label: 'Mac check', title: 'Its Mac check is running', busy: true };
  if (macDown(v)) return { status: 'mac-' + v.mac!.state, label: `Mac check ${v.mac!.state}`, title: `Its Mac check ${v.mac!.state === 'failed' ? 'failed' : 'was lost'}: the PM fixes it before the tag` };
  return { status: 'ready', label: 'ready' };
}

/**
 * One of Done's groups: a 1 px dashed subtle edge and the card's radius. A planned version: its number, its pill
 * (pillOf: planned, ready, its Mac check, releasing), Release… on the first one (green, at the group's right edge on the
 * same line, T626, T629; the Release dialog, the designer's go since T636 took the Cut card off Your work; off while
 * releasing or with nothing landed to cut), then its merged cards. The lines no version holds: "Not in a release yet", no pill, no
 * button. The last shipped version: "shipped Dec 4", "6 cards · release notes" (a link when its notes exist), its cards
 * behind the board's chevron, folded to start with, and Deploy (its confirm, its failed state).
 */
function Group({ g, cut, caution, opened, onOpen }: { g: DoneGroup; cut: boolean; caution?: Releases['warning']; opened: string | null; onOpen: (key: string) => void }) {
  const { state, m, open } = useShapeContext();
  const [shut, toggle] = useCollapsed('done-shipped', true);
  const name = g.version ?? 'Not in a release yet';
  const pv = g.status === 'planned' ? state.releases?.versions.find(v => v.version === g.version) : undefined;
  const releasing = g.status === 'planned' && !!(pv?.go ?? (cut ? state.releases?.cut?.go : undefined));
  const pill = g.status === 'planned' ? pillOf(pv, releasing) : null;
  const id = 'done-group-' + (g.version ?? 'none').replace(/[^A-Za-z0-9]/g, '-');
  return (
    <section className="kb-group" data-release={g.version ?? 'none'} data-release-status={pill?.status ?? g.status} aria-label={name}>
      <header className="kb-group-head">
        <h3 className="kb-group-name">{name}</h3>
        {pill && <span className="kb-pill" data-release-pill="" title={pill.title}>{pill.busy && <ThinkingMark />}{pill.label}</span>}
        {g.status === 'shipped' && <span className="kb-pill" data-release-pill="">shipped{g.at ? ` ${day(g.at)}` : ''}</span>}
        {g.status === 'shipped' && g.cards.length > 0 && <span className="ml-auto"><Chevron name={`${name}'s cards`} collapsed={shut} onToggle={toggle} controls={id} /></span>}
        {g.status === 'planned' && cut && <span className="ml-auto" data-release-slot=""><Button size="sm" variant="primary" className={`kb-tap ${GREEN}`} data-release-open="" disabled={releasing || !m.cut} onClick={() => open({ kind: 'release', id: g.version! })}>Release…</Button></span>}
      </header>
      {/* the count of a version not shipped yet (T635), on its own line as the shipped box's (the head stays T629's), amber
          with the caution past 10 unreleased lines */}
      {(g.status === 'planned' || caution) && (
        <p className="kb-group-line kb-count" data-release-count="" {...(caution ? { 'data-caution': '' } : {})}>
          {cardsWord(g.count)}{caution && <Caution what={cautionWords(caution.what, g, state.releases?.count)} />}
        </p>
      )}
      {g.status === 'shipped' && (
        <>
          <p className="kb-group-line" data-release-count="">
            {cardsWord(g.count)}{g.notes && <> · <a className="kb-link kb-tap" href={knowledgeUrl(g.notes)} target="_blank" rel="noreferrer" data-release-notes="">release notes</a></>}
          </p>
          <DeployActions version={g.version!} deploy={state.releases?.deploy ?? null} onDeploy={m.deployGo} />
          {g.cards.length > 0 && <Collapse id={id} collapsed={shut}><DoneCards g={g} opened={opened} onOpen={onOpen} /></Collapse>}
        </>
      )}
      {g.status !== 'shipped' && (g.cards.length ? <DoneCards g={g} opened={opened} onOpen={onOpen} /> : <p className="kb-group-line" data-empty-line="">Nothing merged for it yet.</p>)}
    </section>
  );
}

function Done() {
  const { state } = useShapeContext();
  const { chat } = useParts();
  // what isn't released yet first (each planned version, then the lines no version holds), the last shipped version after
  const all = state.doneGroups ?? [], groups = [...all.filter(g => g.status !== 'shipped'), ...all.filter(g => g.status === 'shipped')];
  const [opened, setOpened] = useState<string | null>(null);
  // the dialog's line stays shown while it collapses back
  const [shown, setShown] = useState<string | null>(null);
  const openLine = (key: string) => { setOpened(key); setShown(key); };
  const card = shown ? groups.flatMap(g => g.cards.map((c, i) => [doneKey(state, g, i), c] as const)).find(([k]) => k === shown)?.[1] : undefined;
  const line = card && doneLine(state, card);
  const firstPlanned = groups.find(g => g.status === 'planned');
  // the release caution (T635) goes on the version Release… cuts, else on the lines no version holds
  const warned = state.releases?.warning ? firstPlanned ?? groups.find(g => g.status !== 'shipped') : undefined;
  // the release notes' index is written with each version's notes (T536): it exists once any shown version has notes
  const index = groups.some(g => g.notes);
  return (
    <>
      {!groups.some(g => g.status !== 'shipped') && <Empty>{EMPTY.done(state.releases?.latest ?? groups.find(g => g.status === 'shipped')?.version)}</Empty>}
      {groups.map(g => <Group key={g.version ?? 'none'} g={g} cut={g === firstPlanned} caution={g === warned ? state.releases!.warning : undefined} opened={opened} onOpen={openLine} />)}
      {groups.some(g => g.status === 'shipped') && (
        <p className="kb-group-line kb-older" data-older="">
          {index ? <a className="kb-link kb-tap" href={knowledgeUrl('releases/index')} target="_blank" rel="noreferrer">Older releases</a> : 'Older releases'}
        </p>
      )}
      {/* its id is the card's own key, so the card morphs into it and back */}
      {line && shown && <DoneLineDialog id={shown} line={line} open={opened === shown} onClose={() => setOpened(null)} chat={chat} />}
    </>
  );
}

/** The column a card is drawn in, by its number: what KanbanCard draws for it; null when no column holds it. */
export function kanbanCardOf(state: BoardState, id: string) {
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

/** One card as its kanban column draws it (T797: the Flow map's hover preview), by its number: the same face and
 *  lines, without the column's tap, morph or drag. Nothing when no column holds it. */
export function KanbanCard({ id }: { id: string }) {
  const { state, m } = useShapeContext();
  const { agents, target } = useParts();
  const of = kanbanCardOf(state, id);
  if (!of) return null;
  let face: ReactNode;
  if (of.kind === 'review') {
    face = <ReviewFace c={of.card} />;
  } else if (of.kind === 'progress') {
    const c = of.card, a = agents.find(x => x.who === c.who || x.codes.includes(c.id));
    face = !a && isNobody(state, c.id) ? <NobodyFace c={c} /> : <><StartedFace t={c} state={state} chip={<IdeaChip id={c.id} />} member={a && { a }} version={target(c.id)} /><HolderLine code={c.id} /></>;
  } else if (of.kind === 'queued') {
    face = <TicketFace t={of.card} version={target(of.card.id)} chip={<IdeaChip id={of.card.id} />} first={of.card.id === m.ready[0]?.id} state={state} />;
  } else {
    face = <DoneFace c={of.card} />;
  }
  return <article className="card" data-id={id} data-card-preview={of.kind}>{face}</article>;
}

/**
 * The kanban's columns, for the desktop grid and the phone's strip alike: each one's title, glyph, count and body. The
 * heads' numbers are the state's own: Queued's cards; In progress's busy workers over the pool ("3 / 8", with the
 * pool's gear and the exceptions' marks); In review's cards, amber while one waits on the designer; Done's merged
 * cards not released yet.
 */
export function kanbanColumns(state: BoardState): (ColumnSpec & { body: ReactNode })[] {
  const review = state.inReview ?? [], work = building(state).filter(c => !isNobody(state, c.id)), you = review.some(c => c.you);
  // the ring turns while a member on a card being built is active (the watchdog's word; the cards' own rings also read
  // the live pulse)
  const who = new Set(work.map(c => c.who));
  const active = state.work.people.some(p => p.now && who.has(p.who.split(' ')[0]) && agentOf(p, state, null).ring === 'active');
  // Null is a failed probe. Older snapshots omit poolSlots altogether.
  const unavailable = state.poolSlots === null;
  const pool = state.pool ?? 4;
  const marks = <>{unavailable && <span className="kb-pool-unavailable" aria-label="Worker count unavailable">— / {pool}</span>}<Marks /></>;
  const body = (title: string, inside: ReactNode) => <Body title={title}>{inside}</Body>;
  return [
    { title: 'Queued', glyph: 'queued', count: state.next.length, body: body('Queued', <Queued />) },
    { title: 'In progress', glyph: active ? 'active' : 'idle', count: unavailable ? 0 : state.poolSlots?.busy ?? work.length,
      hideCount: unavailable || !!state.poolSlots?.rows, pool, marks, action: <Pool />, body: body('In progress', <InProgress />) },
    { title: 'In review', glyph: you ? 'you' : 'idle', count: review.length, you, body: body('In review', <InReview />) },
    { title: 'Done', glyph: 'done', count: unreleased(state), body: body('Done', <Done />) },
  ];
}
