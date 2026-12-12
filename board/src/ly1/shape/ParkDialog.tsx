// Park this idea (T538): levain's StatusCardDialog (a sheet on the phone, its field above the keyboard: DialogBody's
// lift). Later (Parked), chosen to start with, No (Done, dropped), or, on an open Brainstorm, Decided (Done) (T541,
// D-T541homes2 (a), Q16: today's Close with conclusion); why, in a line (required), or the conclusion, prefilled from
// the response marked Use as conclusion; Summarize to doc first, ticked (a Brainstorm's: the concept draft then appears
// in its thread, T508); one primary button, Park, Drop or Close, off until there's a reason. A refusal's reason shows
// in a Notice, what was typed kept. Park closes the dialog; the board's state moves the idea's row and turns its chat
// read only.
// Drop (T541, D-T541homes2 (c)): the same dialog from a Parked idea's bar, No alone: a parked idea can be dropped, not
// parked again. A study's Drop is its own outcome (study-drop: decided, archived), the same words.
import { Button, Checkbox, Notice, SegmentedControl, StatusCardDialog, TextArea, TextInput } from '@levain/ui-react';
import { useState } from 'react';
import type { BoardAction, BoardState, Idea } from '../../../../core/types';
import { apply } from '../../apply.mjs';
import { DialogBody } from '../../dialog';
import { useShapeContext } from './context';

/** The longest a reason may be (core/board/actions.mjs IDEA_REASON_MAX). */
export const REASON_MAX = 200;
/** The longest a conclusion may be (core/board/questions.mjs CONCLUSION_MAX). */
export const CONCLUSION_MAX = 2000;
export type ParkHow = 'later' | 'no' | 'decided';

/** The dialog's one button: Park, Drop while No is chosen, Close while Decided is; off until there's a reason. */
export const parkButton = (how: ParkHow, reason: string) => ({ label: how === 'no' ? 'Drop' : how === 'decided' ? 'Close' : 'Park', off: !reason.trim() });

/** A study's name from its idea's id (core/board/ideas.mjs: `study:<name>`). */
export const studyName = (id: string) => (id.startsWith('study:') ? id.slice(6) : '');
/** The number a row and a chat head show: a study's id is its page's name, so it shows as Study. */
export const ideaNumber = (id: string) => (studyName(id) ? 'Study' : id);

/** The dialog's title (T576): it follows the choice, as the button does (Park, Drop, Close), and names a study a study. */
export const parkTitle = (how: ParkHow, id: string, drop = false) =>
  `${drop || how === 'no' ? 'Drop' : how === 'decided' ? 'Close' : 'Park'} this ${studyName(id) ? 'study' : 'feature'}`;

/** What Park sends for this idea: Decided is the Brainstorm's Close with conclusion; a study's No is its own Drop. */
export const parkAction = (id: string, how: ParkHow, reason: string): BoardAction =>
  how === 'decided' ? { kind: 'brainstorm-close', id, text: reason }
    : how === 'no' && studyName(id) ? { kind: 'study-drop', name: studyName(id), text: reason }
      : { kind: 'idea-park', id, how, reason };

/** Why the board would refuse this Park, by its own rules (apply.mjs, the server's): null when it would take it. */
export const parkRefusal = (state: BoardState, id: string, how: ParkHow, reason: string): string | null =>
  apply(state, parkAction(id, how, reason)).error ?? null;

/** Whether an idea takes Decided (Done): an Active Brainstorm still open (not closed or archived). */
export const canDecide = (state: BoardState, idea: Idea) => {
  const q = idea.from === 'brainstorm' && idea.state === 'active' ? state.questions.find(x => x.id === idea.id && x.brainstorm) : undefined;
  return !!q && !q.closed && !q.archived;
};

/** A Park the board didn't take: its refusal in its own words; the general line only when it gave none (the network
 *  lost it, and the header says so). */
export const parkFailure = (error?: string): string =>
  error?.trim() ? `${error.trim().replace(/[.\s]+$/, '')}. Nothing changed.` : 'The board didn’t take it. Nothing changed: try again.';

const WORDS: Record<ParkHow, string> = {
  later: 'Parking stops work on it. Picking it up later keeps this chat; the model starts fresh from the summary.',
  no: 'Dropping says no: it goes to Done with its reason.',
  decided: 'Decided: the conclusion goes in decided.md and the feature is Done, nothing more to build.',
};

export function ParkDialog({ idea, open, onClose, drop = false }: { idea: Idea; open: boolean; onClose: () => void
  /** opened from a Parked idea's (or a study's) Drop: No alone */ drop?: boolean }) {
  const { state, m } = useShapeContext();
  const [how, setHow] = useState<ParkHow>(drop ? 'no' : 'later');
  const [reason, setReason] = useState('');
  // the conclusion starts from the response marked Use as conclusion; what's typed stays until it's sent
  const [conclusion, setConclusion] = useState<string | null>(null);
  const [summarize, setSummarize] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const q = idea.from === 'brainstorm' ? state.questions.find(x => x.id === idea.id) : undefined;
  // only a Brainstorm has a session to write the summary; a Decided one writes its conclusion instead, and a Parked
  // one was summarized when it was parked (Drop offers no box, so it sends none). A No is a drop: no model picks it up
  // from a summary, so the box is Later's alone (T558)
  const canSummarize = !!q && how === 'later' && !drop;
  const decides = !drop && canDecide(state, idea);
  const words = how === 'decided' ? conclusion ?? q?.conclusion?.text ?? '' : reason;
  const line = words.replace(/\s+/g, ' ').trim();
  const button = parkButton(how, words);
  const park = async () => {
    if (button.off || sending) return;
    const refused = parkRefusal(state, idea.id, how, line);
    if (refused) return setError(refused);
    setSending(true);
    const went = how === 'decided' ? { ok: await m.closeBrainstorm(idea.id, line) }
      : how === 'no' && studyName(idea.id) ? { ok: await m.studyDrop(studyName(idea.id), line) }
        : await m.parkIdea(idea.id, how, line, summarize && canSummarize);
    setSending(false);
    if (!went.ok) return setError(parkFailure('error' in went ? went.error : undefined));
    setError(null); setReason(''); setConclusion(null);
    onClose();
  };
  const title = parkTitle(how, idea.id, drop);
  const options = [{ value: 'later', label: 'Later (Parked)' }, { value: 'no', label: 'No (Done, dropped)' }, ...(decides ? [{ value: 'decided', label: 'Decided (Done)' }] : [])];
  return (
    <StatusCardDialog id={(drop ? 'drop-' : 'park-') + idea.id} open={open} onClose={onClose} number={ideaNumber(idea.id)} title={title} width={decides ? '34rem' : '30rem'}>
      <DialogBody className="flex flex-col gap-sm" data-park-dialog={drop ? 'drop' : 'park'} aria-label={title}>
        <p className="type-body-sm m-0" data-park-words={how}>{WORDS[how]}</p>
        {!drop && (
          <SegmentedControl id={'park-how-' + idea.id} aria-label={decides ? 'Park it for later, say no, or say it’s decided' : 'Park it for later, or say no'} size="sm" fullWidth value={how}
            onChange={v => { setHow(v === 'no' || v === 'decided' ? v : 'later'); setError(null); }}
            options={options} data-park-how="" />
        )}
        {how === 'decided'
          ? <TextArea id={'park-conclusion-' + idea.id} label="The conclusion (it goes in decided.md)" rows={3} required value={words}
              onChange={e => { setConclusion(e.target.value); setError(null); }}
              onKeyDown={e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void park(); } }}
              error={line.length > CONCLUSION_MAX ? `A conclusion is at most ${CONCLUSION_MAX.toLocaleString('en-CA')} characters (this one is ${line.length.toLocaleString('en-CA')})` : undefined}
              data-park-conclusion="" />
          : <TextInput id={'park-why-' + idea.id} label="Why, in a line" placeholder={how === 'no' ? 'e.g. too slow to read' : 'e.g. waits for netcode / too slow to read'} required autoComplete="off" maxLength={REASON_MAX}
              value={reason} onChange={e => { setReason(e.target.value); setError(null); }}
              onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); void park(); } }} data-park-why="" />}
        {canSummarize && <Checkbox id={'park-summarize-' + idea.id} checked={summarize} onChange={setSummarize} label="Summarize to doc first (recommended)" data-park-summarize="" />}
        {how !== 'decided' && !drop && <p className="type-body-sm m-0 text-[var(--color-text-muted)]">Cards from this feature still in Queued leave Queued with it. Cards in progress finish.</p>}
        {error && <Notice tone="error" role="alert" data-park-refused="">{error}</Notice>}
      </DialogBody>
      <div data-dialog-actions className="flex flex-wrap items-center gap-3xs">
        <Button size="md" variant="primary" disabled={button.off || sending} onClick={() => void park()} data-park-go={how}>{button.label}</Button>
      </div>
    </StatusCardDialog>
  );
}
