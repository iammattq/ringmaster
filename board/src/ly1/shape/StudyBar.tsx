// A study's bar in its chat's foot (T541, D-T541homes2 (b); D-T399c: a study's actions move to the idea's chat): what
// it is (its note, its round), then one row: Go ahead, Needs work and Drop on an open study (T406), New task and New
// brainstorm on any study (T400). Go ahead and Needs work open their box above the row (Needs work's words with
// images, Go ahead's optional), Send sends it; Drop opens Park's No (ParkDialog, drop), which sends the study's own
// Drop. Go ahead then offers New task, as the old board did. New task opens the + window's Task tab, New brainstorm
// the chat's New, each with the study named and linked in its draft (studyText).
import { Button, TextArea } from '@levain/ui-react';
import { useState } from 'react';
import type { BoardState, Idea, Study } from '../../../../core/types';
import { studyText } from '../AddMenu';
import { studyState } from '../faces';
import { fits, ImageField } from '../TodoDialog';
import { useShapeContext } from './context';
import { studyName } from './ParkDialog';

export type StudyOutcome = 'needs-work' | 'go';
const OUTCOMES: { value: StudyOutcome; label: string; box: string; send: string }[] = [
  { value: 'go', label: 'Go ahead', box: 'Your words, if any (they go in decided.md)', send: 'Go ahead' },
  { value: 'needs-work', label: 'Needs work', box: 'What needs work (it goes to the team; the page is redone at the same address)', send: 'Send' },
];

/** The study an idea is, where the board lists it: open, decided or archived. */
export function studyOf(state: BoardState, idea: Idea): { study: Study; open: boolean } | null {
  const name = studyName(idea.id);
  const open = (state.studies ?? []).find(x => x.name === name);
  if (open) return { study: open, open: true };
  const shut = [...(state.studiesDecided ?? []), ...(state.studiesArchived ?? [])].find(x => x.name === name);
  return shut ? { study: shut, open: false } : null;
}

/** The bar's line: the idea's (its note while open; went ahead or dropped once decided), and the round it is in. */
export function studyLine(idea: Idea, study?: Study): string {
  const base = idea.state === 'parked' ? (idea.reason && idea.reason !== 'study' ? `Study: ${idea.reason}` : 'An open study')
    : idea.dropped ? `Dropped: ${idea.reason ?? 'no reason given'}` : study?.decided?.how === 'go' ? studyState({ decided: study.decided }) : idea.reason ? `Done: ${idea.reason}` : 'Done';
  return study?.round ? `${base} · Round ${study.round}` : base;
}

export function StudyBar({ idea, drop }: { idea: Idea; drop: () => void }) {
  const { state, m, newIdea, newTask } = useShapeContext();
  const found = studyOf(state, idea);
  const [open, setOpen] = useState<StudyOutcome | null>(null);
  const [words, setWords] = useState<Record<StudyOutcome, string>>({ 'needs-work': '', go: '' });
  const [images, setImages] = useState<string[]>([]);
  const [busy, setBusy] = useState(false), [sending, setSending] = useState(false);
  const st = found?.study, live = !!found?.open && idea.state === 'parked';
  const o = OUTCOMES.find(x => x.value === open);
  const text = open ? words[open].trim() : '';
  const can = !!st && !!open && (open === 'go' || !!text) && fits(text) && !busy && !sending;
  const line = (s: Study) => studyText(s.title, s.url);
  const send = async () => {
    if (!st || !open || !can) return;
    setSending(true);
    const ok = open === 'go' ? await m.studyGo(st.name, text) : await m.studyNeedsWork(st.name, text, images);
    setSending(false);
    if (!ok) return;
    setWords(w => ({ ...w, [open]: '' }));
    if (open === 'needs-work') setImages([]);
    setOpen(null);
    // Go ahead offers New task with the study linked (the + window, prefilled: closing it makes nothing)
    if (open === 'go') newTask(line(st));
  };
  return (
    <div className="chat-rest chat-study" data-chat-rest={idea.state} data-chat-study={studyName(idea.id)}>
      <p className="type-body-sm m-0 min-w-0 [overflow-wrap:anywhere]" data-study-line>{studyLine(idea, st)}</p>
      {o && live && (
        <div className="chat-study-box" data-study-box={o.value}>
          <TextArea id={`study-${o.value}-${idea.id}`} label={o.box} rows={2} value={words[o.value]}
            onChange={e => setWords(w => ({ ...w, [o.value]: e.target.value }))}
            onKeyDown={e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void send(); } }}
            error={fits(words[o.value]) ? undefined : `This is ${text.length.toLocaleString('en-CA')} characters; the most is 2,000.`} />
          {o.value === 'needs-work' && <ImageField images={images} onImages={setImages} onBusy={setBusy} holds="An answer" />}
          <div className="flex flex-wrap items-center gap-3xs">
            <Button size="sm" variant="primary" disabled={!can} onClick={() => void send()} data-study-send={o.value}>{o.send}</Button>
            <Button size="sm" variant="ghost" onClick={() => setOpen(null)}>Cancel</Button>
          </div>
        </div>
      )}
      {st && (
        <div className="chat-tools" role="group" aria-label={`${st.title}: actions`} data-study-actions>
          {live && OUTCOMES.map(b => (
            <Button key={b.value} size="sm" variant={open === b.value ? 'primary' : 'outline'} aria-expanded={open === b.value}
              onClick={() => setOpen(v => (v === b.value ? null : b.value))} data-study-outcome={b.value}>{b.label}</Button>
          ))}
          {live && <Button size="sm" variant="outline" onClick={drop} data-study-outcome="drop">Drop</Button>}
          <Button size="sm" variant="outline" onClick={() => newTask(line(st))} data-study-make="task">New task</Button>
          <Button size="sm" variant="outline" onClick={() => newIdea(line(st))} data-study-make="brainstorm">New brainstorm</Button>
        </div>
      )}
    </div>
  );
}
