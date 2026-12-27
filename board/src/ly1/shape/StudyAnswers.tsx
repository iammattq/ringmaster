// A study's answers (T1030): Open, Approve, Refine and Discard, the same wherever the study shows. One list at the top of an
// idea's chat has all its studies; one whose look is open is in the thread too, where it was asked, and in For you.
// Approve settles that study and starts nothing. Refine opens its box first, since it needs words, and words already in the box
// go with an Approve as its notes. Discard asks first (T1028) and leaves the idea. A look's own option, pressed in its
// dialog, opens the box with its words (T933). Once answered, a row says so with Change, until the PM has started on it
// (T867: `locked`). A study with no chat has Proceed too, the one way to build until its first message starts a chat.
import './prototype.css';
import { Button, TextArea } from '@levain/ui-react';
import { ChevronDown } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { BoardQuestion, BoardState, DiscoveryRun, Idea, IdeaStudy, Prototype, Verdict } from '../../../../core/types';
import { buildWords, VERDICTS } from '../../../../core/board/idea-extras.mjs';
import { useDraft } from '../../update';
import { fits, ImageField } from '../TodoDialog';
import { carryIn, prototypeThere, type Carried } from './arriving';
import { useShapeContext } from './context';
import { BuildGuide, guideWaits, listedGuide } from './BuildGuide';
import { DropConfirm } from './DropConfirm';
import { bringTo } from './Highlights';
import { isLive, kindLine, newestOf, standsAt } from './Making';
import { openStudy, studyOf } from './PrototypeCard';

/** A study as its row shows it. `takes`: Approve and Refine, on its look or, with none up, by its name. `drops`: Discard. */
export type StudyRow = {
  name: string; title: string; url?: string; look?: string; given?: Prototype['verdict']; build?: Prototype['build']
  /** Settled some other way than the verdict above it: approved before a later one, or by Go ahead on its own card. */
  settled?: true; making?: true; takes: boolean; drops: boolean
  /** Refine alone: another round of one that is approved, or on an idea that is Done (T1030). */ again?: true
  /** The newest round of one a discovery worker makes (T1042). */ run?: DiscoveryRun
}

const protosOf = (idea: Idea) => [...(idea.prototypes ?? []), ...(idea.prototype ? [idea.prototype] : [])];

/** An idea's studies as rows: those with a look first, the rest in their own order. */
export function studyRows(state: BoardState, idea: Idea): StudyRow[] {
  const protos = protosOf(idea), own = idea.from === 'study' ? openStudy(state, idea) ?? (idea.prototype ? null : studyOf(state, idea)?.study ?? null) : null;
  const names = [...new Set([...(idea.studies ?? []).map(s => s.name), ...protos.map(p => p.study), ...(own ? [own.name] : [])])];
  const over = !!idea.dropped || idea.state === 'done', q = (state.questions ?? []).find(x => x.id === idea.id);
  const rows = names.flatMap((name): StudyRow[] => {
    const s: IdeaStudy | undefined = idea.studies?.find(x => x.name === name), p = protos.find(x => x.study === name);
    const open = (state.studies ?? []).find(x => x.name === name), shut = (state.studiesDecided ?? []).find(x => x.name === name);
    // a worker's page (T1042): once the round a Refine asked for has ended, come or stopped, the page is there to answer again
    const run = newestOf(q, name), busy = !!s?.making || isLive(run);
    const past = !!run && !isLive(run) && p?.verdict?.how === 'refine' && Date.parse(run.endedAt ?? run.at) > Date.parse(p.verdict.at);
    const given = p?.look || past ? undefined : p?.verdict;
    if (!given && !p?.look && shut?.decided?.how === 'drop') return []; // gone already, its card says so
    // one answered has Change; a Refine the PM has started on (`locked`) is there to answer again by its name
    const takes = !!p?.look || (!!open && !over && !busy && (!given || (given.how === 'refine' && !!given.locked)));
    const again = !takes && !p?.look && !idea.dropped && !busy && (given ? given.how === 'approve' || given.how === 'proceed' : true) && (shut?.decided?.how === 'go' || (!!open && over));
    // one with a task of its own, or the study the idea itself is while anything on it has one, isn't discarded
    const work = !!s?.tasks?.length || (p?.look && !p.alone && !!idea.tasks?.length) || (idea.id === `study:${name}` && !!idea.tasks?.length);
    return [{
      name, title: p?.title ?? s?.title ?? own?.title ?? name, ...(p?.url ?? s?.url ?? open?.url ?? own?.url ? { url: p?.url ?? s?.url ?? open?.url ?? own?.url } : {}),
      ...(p?.look ? { look: p.look } : {}), ...(given ? { given } : {}), ...(p?.build ? { build: p.build } : {}),
      ...(!given && !p?.look && shut?.decided?.how === 'go' ? { settled: true as const } : {}), ...(s?.making ? { making: true as const } : {}), takes, drops: !work && !over, ...(again ? { again: true as const } : {}), ...(run ? { run } : {}),
    }];
  });
  return [...rows.filter(r => r.look), ...rows.filter(r => !r.look)];
}

const refusal = (error?: string) => (error?.trim() ? `${error.trim().replace(/[.\s]+$/, '')}. Nothing changed.` : 'The board didn’t take it. Nothing changed: try again.');

/** One study: its name, how it stands and its buttons. `proceeds`: it has Proceed too (a study with no chat). `carried`: words
 *  an option of its look brought (the look's dialog), a new object each time. `titled`: false in the look's own dialog, where its name and Open stand over it. */
export function StudyAnswer({ idea, row: r, project, proceeds, carried, titled = true, onAnswered }: {
  idea: Idea; row: StudyRow; project: string; proceeds?: boolean; carried?: Carried; titled?: boolean; onAnswered?: () => void
}) {
  const { m } = useShapeContext();
  const id = useId(), card = useRef<HTMLDivElement>(null);
  const [asking, setAsking] = useState(false);
  const [words, setWords, clearWords] = useDraft(project, `${idea.id}#refine-${r.name}`);
  const [images, setImages] = useState<string[]>([]);
  const [refining, setRefining] = useState(false), [brought, setBrought] = useState(false);
  const [uploading, setUploading] = useState(false), [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // the focus stays off the box for words an option brought, and goes to it for Needs work, which brings none
  useEffect(() => {
    if (!carried) return;
    setWords(carryIn(words, carried)); setBrought(!!carried.words); setAsking(false); setRefining(true);
    if (!carried.words) card.current?.querySelector<HTMLElement>('[data-refine] textarea')?.focus({ preventScroll: true }); // open already
  }, [carried]); // eslint-disable-line react-hooks/exhaustive-deps
  // the box closes with an image still on its way: its field is gone, so it never says it's done
  const boxOpen = (r.takes || !!r.again) && refining;
  useEffect(() => { if (!boxOpen) setUploading(false); }, [boxOpen]);
  const text = refining ? words.trim() : '', given = r.given;

  const tell = async (send: () => Promise<{ ok: boolean; error?: string }>) => {
    if (sending) return false;
    // its buttons are off, or gone, from here: focus waits on the row, and goes back to a box that was refused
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
    // the box's words go only while it's open, and only what went is cleared: a closed box keeps its own
    const noted = refining;
    if (await tell(() => m.giveVerdict(idea.id, r.look ? { look: r.look } : { study: r.name }, how, noted ? text : '', noted ? images : []))) {
      if (noted) { clearWords(); setImages([]); }
      setRefining(false);
      onAnswered?.();
    }
  };
  const canRefine = !!text && fits(words) && !uploading && !sending, off = sending || uploading || !fits(text);
  const run = r.run, live = isLive(run);
  const stands = live ? standsAt(run!) : given ? (given.how === 'approve' ? 'Approved' : VERDICTS[given.how]) : r.settled ? 'Approved' : r.making ? (r.url ? 'Next round being made' : 'Being made') : run?.state === 'stopped' ? standsAt(run) : '';
  const because = given ? given.words : !live && !r.settled && run?.state === 'stopped' ? run.why : '';

  return (
    <div ref={card} className="study-answer" data-prototype-card={r.name} data-no-look={!r.look && !given ? '' : undefined} tabIndex={-1}>
      {titled && <p className="type-body-sm study-name">{r.title}</p>}
      {stands && <p className="type-body-sm study-stands" data-verdict-given={given?.how ?? (r.settled ? 'approve' : undefined)}><strong>{stands}</strong>{because ? <span>{because}</span> : null}</p>}
      {run?.note && !live && <p className="type-body-sm study-note" data-made-note>{run.note}</p>}
      {run && <p className="type-body-sm proto-quiet" data-made-kind={run.kind}>{kindLine(run)}</p>}
      {given && r.build && <p className="type-body-sm proto-quiet" data-proto-build>{buildWords(r.build)}</p>}
      {given?.locked && <p className="type-body-sm proto-quiet" data-verdict-locked>{given.locked}</p>}
      {!asking && (
        <div className="study-acts" role="group" aria-label={r.title}>
          {r.url && titled && <a className="proto-link" href={r.url} target="_blank" rel="noreferrer" data-study-open>Open</a>}
          {r.takes && <Button size="sm" variant={r.look ? 'primary' : 'outline'} disabled={off} onClick={() => void give('approve')} data-verdict="approve">Approve</Button>}
          {(r.takes || r.again) && <Button size="sm" variant="outline" disabled={sending || uploading} aria-expanded={refining} onClick={() => { setBrought(false); setRefining(v => !v); }} data-verdict="refine">Refine</Button>}
          {proceeds && r.look && <Button size="sm" variant="outline" disabled={off} onClick={() => void give('proceed')} data-verdict="proceed">Proceed</Button>}
          {given && !given.older && !given.locked && !given.reviewed && <Button size="sm" variant="outline" disabled={sending} onClick={() => void tell(() => m.changeVerdict(idea.id))} data-verdict-change>Change</Button>}
          {r.drops && <Button size="sm" variant="outline" disabled={sending} onClick={() => { setRefining(false); setAsking(true); }} data-verdict="drop">Discard</Button>}
        </div>
      )}
      {asking && <DropConfirm target={{ id: idea.id, study: r.name }} close={() => setAsking(false)} />}
      {boxOpen && (
        <div className="proto-refine" data-refine data-paste-focused>
          <TextArea id={`refine-${id}`} label="What to change" rows={2} autoFocus={!brought} value={words} onChange={e => setWords(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); if (canRefine) void give('refine'); } }}
            error={fits(words) ? undefined : `This is ${words.trim().length.toLocaleString('en-CA')} characters; the most is 2,000.`} />
          <ImageField images={images} onImages={setImages} onBusy={setUploading} holds="A verdict" />
          <Button size="sm" variant="primary" disabled={!canRefine} onClick={() => void give('refine')} data-refine-send>Send</Button>
        </div>
      )}
      {error && <p className="type-body-sm chat-refused" role="alert" data-verdict-refused>{error}</p>}
    </div>
  );
}

/** The list at the top of the chat: its newest build guide, and every study on the idea. Shut, it says how many there are and how many wait; open from the
 *  start on a study with no chat, whose page this is. For you's look leads here, to its row (T872). */
export function AnswerList({ idea, q }: { idea: Idea; q?: BoardQuestion }) {
  const { state } = useShapeContext();
  const chat = !!q, guide = listedGuide(q), rows = studyRows(state, idea), waits = rows.filter(r => r.look).length + (guideWaits(q) ? 1 : 0);
  const [open, setOpen] = useState(!chat), [to, setTo] = useState<{ name: string } | null>(null);
  const box = useRef<HTMLElement>(null), id = useId();
  const looks = rows.flatMap(r => (r.look ? [r.look] : [])).join(' '), lead = idea.prototype?.look ?? '';
  const byLook = useMemo(() => new Map(protosOf(idea).flatMap(p => (p.look ? [[p.look, p.study] as const] : []))), [looks]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const go = (name?: string) => () => { if (name) { setOpen(true); setTo({ name }); } };
    const undo = [prototypeThere(idea.id, go(byLook.get(lead)), { lead: true, look: lead || undefined }), ...[...byLook].filter(([l]) => l !== lead).map(([l, name]) => prototypeThere(idea.id, go(name), { look: l }))];
    return () => undo.forEach(f => f());
  }, [idea.id, lead, byLook]);
  // a few frames, since the chat lands and the phone's strip pages as the idea opens
  useEffect(() => {
    if (!to) return;
    let frames = 12, on = true;
    const go = () => {
      const el = box.current?.querySelector<HTMLElement>(`[data-prototype-card="${to.name.replace(/["\\]/g, '\\$&')}"]`), pane = el?.closest<HTMLElement>('[data-pane=chat]');
      if (!on || !el || !pane) return;
      // the list scrolls in itself on desktop; on the phone the page does
      if (pane.dataset.phone) bringTo(el, pane); else el.scrollIntoView?.({ block: 'nearest' });
      if (frames-- > 0) requestAnimationFrame(go); else el.focus({ preventScroll: true });
    };
    requestAnimationFrame(go);
    return () => { on = false; };
  }, [to]);
  if (!rows.length && !guide) return null;
  const has = [guide ? '1 build guide' : '', rows.length ? (rows.length === 1 ? '1 study' : `${rows.length} studies`) : ''].filter(Boolean).join(', ');
  return (
    <section ref={box} className="answer-list" aria-label="To answer on this idea" data-answer-list={open ? 'open' : 'shut'}>
      <button type="button" className="answer-head type-body-sm" aria-expanded={open} aria-controls={id} onClick={() => setOpen(v => !v)} data-answer-toggle>
        <span><strong>{has}</strong>{waits ? <span className="answer-waits">{waits} to answer</span> : null}</span>
        <ChevronDown size={16} aria-hidden />
      </button>
      {open && <ul id={id}>{q && guide && <li key="guide"><BuildGuide idea={idea} q={q} on={guide.on} row /></li>}{rows.map(r => <li key={r.name}><StudyAnswer idea={idea} row={r} project={state.project.name} proceeds={!chat} /></li>)}</ul>}
    </section>
  );
}
