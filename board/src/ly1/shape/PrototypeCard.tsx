// A prototype's card in its idea's chat (T872, T853 card 11): what it is, the way to its page, and the only place its
// verdict is given. Proceed, Park and Drop go in one press; Refine opens its box first, since it needs words, and words
// already in that box go with a Proceed as its notes. A look's own option, pressed in its dialog, opens that box with its
// words (T933). Once given, the card shows the verdict with Change, until the PM has started on it (T867: `locked`, its reason in place of Change).
// It is the last thing in the thread, so a chat that lands on its newest shows it. On the phone the four share one row.
//
// What a study is called and where it stands is here too (a study's idea, its rows and its chat's foot).
import './prototype.css';
import { Button, StatusCard, TextArea } from '@levain/ui-react';
import { useEffect, useRef, useState } from 'react';
import type { BoardState, Idea, IdeaStudy, Prototype, Study, Verdict } from '../../../../core/types';
import { buildWords, VERDICTS } from '../../../../core/board/idea-extras.mjs';
import { studyState } from '../faces';
import { useDraft } from '../../update';
import { studyText } from '../AddMenu';
import { fits, ImageField } from '../TodoDialog';
import { carryIn, prototypeThere, type Carried } from './arriving';
import { useShapeContext } from './context';
import { DropConfirm } from './DropConfirm';
import { bringTo } from './Highlights';

/** A study's name from its idea's id (core/board/ideas.mjs: `study:<name>`). */
export const studyName = (id: string) => (id.startsWith('study:') ? id.slice(6) : '');
/** The number a row and a chat head show: a study's id is its page's name, so it shows as Study. */
export const ideaNumber = (id: string) => (studyName(id) ? 'Study' : id);

/** The study an idea is, where the board lists it: open, decided or archived. */
export function studyOf(state: BoardState, idea: Idea): { study: Study; open: boolean } | null {
  const name = studyName(idea.id);
  const open = (state.studies ?? []).find(x => x.name === name);
  if (open) return { study: open, open: true };
  const shut = [...(state.studiesDecided ?? []), ...(state.studiesArchived ?? [])].find(x => x.name === name);
  return shut ? { study: shut, open: false } : null;
}

/** The open study an idea is, Parked or Active (its card open, or a look or decide of it waiting: T1024). Not one the
 *  designer said Proceed on (T909), nor a dropped or decided one a fix reopened. */
export function openStudy(state: BoardState, idea: Idea): Study | null {
  const found = idea.from === 'study' && (idea.state === 'parked' || (idea.state === 'active' && !idea.dropped && idea.prototype?.verdict?.how !== 'proceed')) ? studyOf(state, idea) : null;
  return found?.open ? found.study : null;
}

/** A study's line: its note while open, Parked or Active (its reason once parked by a verdict), went ahead or dropped once decided, and its round. */
export function studyLine(idea: Idea, study?: Study): string {
  const why = idea.reason && idea.reason !== 'study' ? idea.reason : '';
  const base = idea.state === 'parked' && idea.prototype?.verdict?.how === 'park' ? `Parked${why ? `: ${why}` : ''}`
    : idea.state === 'parked' || (idea.state === 'active' && !idea.dropped) ? (why ? `Study: ${why}` : 'An open study')
    : idea.dropped ? `Dropped${idea.reason ? `: ${idea.reason}` : ''}` : study?.decided?.how === 'go' ? studyState({ decided: study.decided }) : idea.reason ? `Done: ${idea.reason}` : 'Done';
  return study?.round ? `${base} · Round ${study.round}` : base;
}

const HOWS: Verdict[] = ['proceed', 'refine', 'park', 'drop'];
const refusal = (error?: string) => (error?.trim() ? `${error.trim().replace(/[.\s]+$/, '')}. Nothing changed.` : 'The board didn’t take it. Nothing changed: try again.');

/** The study an idea is while there is nothing to give a verdict on: open, with no look up and no verdict given. */
export const lookless = (state: BoardState, idea: Idea): Study | null => (idea.prototype ? null : openStudy(state, idea));

/** That study's card (T872): its page and Drop. Proceed and Refine wait for a look, and there is no Park: until a
 *  look is up the board takes an open study as Parked already, one that reads Active too (core/board/actions.mjs). */
export function OpenStudyCard({ idea, study }: { idea: Idea; study: Study }) {
  const [asking, setAsking] = useState(false);
  return (
    <div className="proto-card" data-prototype-card={study.name} data-no-look>
      <StatusCard id={`prototype-${idea.id}`} kind={{ label: 'Prototype', tone: 'muted' }} title={study.title} fillActions
        actions={asking || idea.tasks?.length ? undefined : <Button size="sm" variant="outline" onClick={() => setAsking(true)} data-study-drop>Drop</Button>}>
        <div className="proto-body">
          <a className="proto-link" href={study.url} target="_blank" rel="noreferrer">Open the prototype</a>
          {asking && <DropConfirm target={{ id: idea.id, study: study.name }} close={() => setAsking(false)} />}
        </div>
      </StatusCard>
    </div>
  );
}

/** The idea's studies with no open look (T1028), when it has more on it than one: each with its own New task, New brainstorm and
 *  Drop. One with a task has no Drop, nor has the study the idea itself is while anything on it has one; one with no page yet has nothing to start from. */
export function StudyList({ idea }: { idea: Idea }) {
  const { newTask, newIdea } = useShapeContext();
  const [asking, setAsking] = useState<string | null>(null);
  const looks = [idea.prototype, ...(idea.prototypes ?? [])].flatMap(x => (x?.look ? [x.study] : []));
  const rows = (idea.studies ?? []).filter(s => !looks.includes(s.name));
  if (!rows.length || (idea.from === 'study' && idea.studies!.length < 2)) return null;
  const start = (s: IdeaStudy, go: (text: string) => void) => go(studyText(s.title, s.url!));
  const act = (label: string, go: () => void, how: string, danger?: boolean) => <button type="button" className={'text-action study-act' + (danger ? ' rm-idea-danger' : '')} onClick={go} data-study-act={how}>{label}</button>;
  return (
    <section className="study-list" aria-label="Studies on this idea" data-study-list>
      <h3 className="type-caption study-list-head">{rows.length === 1 ? 'Study' : 'Studies'}</h3>
      <ul>
        {rows.map(s => (
          <li key={s.name} data-study-row={s.name}>
            <p className="type-body-sm study-name">{s.url ? <a className="proto-link" href={s.url} target="_blank" rel="noreferrer">{s.title}</a> : s.title}{s.making && <span className="study-making">{s.url ? 'next round being made' : 'being made'}</span>}</p>
            {asking === s.name ? <DropConfirm target={{ id: idea.id, study: s.name }} close={() => setAsking(null)} /> : (
              <div className="study-acts" role="group" aria-label={s.title}>
                {s.url && act('New task', () => start(s, newTask), 'task')}
                {s.url && act('New brainstorm', () => start(s, newIdea), 'brainstorm')}
                {!s.tasks?.length && !(idea.id === `study:${s.name}` && idea.tasks?.length) && !idea.dropped && idea.state !== 'done' && act('Drop', () => setAsking(s.name), 'drop', true)}
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** A study's card: `lead`, the newest one, which For you's look leads to unless it names another (T1028). */
export function PrototypeCard({ idea, prototype: p, project, lead = true }: { idea: Idea; prototype: Prototype; project: string; lead?: boolean }) {
  const { m } = useShapeContext();
  const [asking, setAsking] = useState(false);
  const [words, setWords, clearWords] = useDraft(project, `${idea.id}#refine-${p.study}`);
  const [images, setImages] = useState<string[]>([]);
  const [refining, setRefining] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const given = p.look ? undefined : p.verdict;
  // For you's look leads here: a few frames, since the chat lands and the phone's strip pages as the idea opens
  const card = useRef<HTMLDivElement>(null);
  // a look's own option, pressed in its dialog (T933): the box opens with its words. The focus stays off the box for them,
  // and goes to it for Needs work, which brings none
  const [brought, setBrought] = useState(false);
  const carry = useRef((_: Carried) => {});
  carry.current = c => { setWords(carryIn(words, c)); setBrought(!!c.words); setRefining(true); };
  useEffect(() => prototypeThere(idea.id, carried => {
    if (carried) carry.current(carried);
    let frames = 12;
    const go = () => {
      const el = card.current, pane = el?.closest<HTMLElement>('[data-pane=chat]');
      if (!el || !pane) return;
      bringTo(el, pane);
      if (frames-- > 0) requestAnimationFrame(go); else {
        // Needs work is for typing: its box, which the closing dialog took the focus from, or which was open already
        const box = carried?.words === '' ? el.querySelector<HTMLElement>('[data-refine] textarea') : null;
        (box ?? el).focus({ preventScroll: true });
      }
    };
    requestAnimationFrame(go);
  }, { lead, look: p.look }), [idea.id, lead, p.look]);
  // a Park or Drop closes the box, with an image still on its way: its field is gone, so it never says it's done
  const boxOpen = !!p.look && refining;
  useEffect(() => { if (!boxOpen) setUploading(false); }, [boxOpen]);
  const text = refining ? words.trim() : '';
  // a study with a task of its own, or alone on an idea with one, has no Drop; Park always parks the idea
  const own = idea.studies?.find(s => s.name === p.study), work = p.alone ? own?.tasks : idea.tasks;
  const hows = HOWS.filter(how => how !== 'drop' || !work?.length);
  const word = (how: Verdict) => (how === 'park' && p.alone ? 'Park the idea' : VERDICTS[how]);

  const tell = async (send: () => Promise<{ ok: boolean; error?: string }>) => {
    if (sending) return false;
    // its buttons are off, or gone, from here: focus waits on the card, and goes back to a box that was refused
    const from = document.activeElement, held = !!card.current?.contains(from);
    if (held) card.current?.focus({ preventScroll: true });
    setSending(true); setError(null);
    const went = await send();
    setSending(false);
    if (!went.ok) setError(refusal(went.error));
    if (!went.ok && held && document.activeElement === card.current && from?.matches('textarea, input')) (from as HTMLElement).focus({ preventScroll: true });
    return went.ok;
  };
  const give = async (how: Verdict) => {
    if (!p.look) return;
    // the box's words go only while it's open, and only what went is cleared: a closed box keeps its own
    const look = p.look, noted = refining && (how === 'refine' || how === 'proceed');
    if (await tell(() => m.giveVerdict(idea.id, look, how, noted ? text : '', noted ? images : []))) {
      if (noted) { clearWords(); setImages([]); }
      setRefining(false);
    }
  };
  const canRefine = !!text && fits(words) && !uploading && !sending;

  return (
    <div ref={card} className="proto-card" data-prototype-card={p.study} tabIndex={-1}>
      <StatusCard id={`prototype-${idea.id}${lead ? '' : `-${p.study}`}`} kind={{ label: 'Prototype', tone: given ? 'muted' : 'accent' }} title={p.title} fillActions
        actions={asking && p.look ? undefined : p.look ? hows.map(how => (
          <Button key={how} size="sm" variant={how === 'proceed' ? 'primary' : 'outline'} data-verdict={how}
            disabled={sending || (uploading && (how === 'proceed' || how === 'refine')) || (how === 'proceed' && !fits(text))} aria-expanded={how === 'refine' ? refining : undefined}
            onClick={() => { if (how === 'drop') { setRefining(false); setAsking(true); } else if (how === 'refine') { setBrought(false); setRefining(v => !v); } else void give(how); }}>{word(how)}</Button>
        )) : given && !given.older && !given.locked && !given.reviewed ? (
          <Button size="sm" variant="outline" disabled={sending} onClick={() => void tell(() => m.changeVerdict(idea.id))} data-verdict-change>Change</Button>
        ) : undefined}>
        <div className="proto-body">
          <a className="proto-link" href={p.url} target="_blank" rel="noreferrer">Open the prototype</a>
          {given && (
            <p className="type-body-sm proto-given" data-verdict-given={given.how}>
              <strong>{VERDICTS[given.how]}</strong>{given.words ? <span>{given.words}</span> : null}
            </p>
          )}
          {given && p.build && <p className="type-body-sm proto-quiet" data-proto-build>{buildWords(p.build)}</p>}
          {asking && p.look && <DropConfirm target={{ id: idea.id, study: p.study }} close={() => setAsking(false)} />}
          {given?.locked && <p className="type-body-sm proto-quiet" data-verdict-locked>{given.locked}</p>}
          {boxOpen && (
            <div className="proto-refine" data-refine data-paste-focused>
              <TextArea id={`refine-${idea.id}${lead ? '' : `-${p.study}`}`} label="What to change" rows={2} autoFocus={!brought} value={words} onChange={e => setWords(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); if (canRefine) void give('refine'); } }}
                error={fits(words) ? undefined : `This is ${words.trim().length.toLocaleString('en-CA')} characters; the most is 2,000.`} />
              <ImageField images={images} onImages={setImages} onBusy={setUploading} holds="A verdict" />
              <Button size="sm" variant="primary" disabled={!canRefine} onClick={() => void give('refine')} data-refine-send>Send</Button>
            </div>
          )}
          {error && <p className="type-body-sm chat-refused" role="alert" data-verdict-refused>{error}</p>}
        </div>
      </StatusCard>
    </div>
  );
}
