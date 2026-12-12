// Lettered options (T238): a choice's options as an enumerated list, each a bounded row with its letter and the PM's rec
// marked, its whole text shown however long; under it a row of small letter buttons (a, b, c, d) that pick the matching
// option. The decide dialog, a look with its own options (T239) and a PM answer ending in an `Options:` block use them.
// What's sent is unchanged: a decide's or look's option is still its full text; an answer's letter sends "b. <text>" as a
// follow-up. levain has no option list or letter badge (levain-ds GAPS.md): the rows are built here from its tokens, the
// buttons and the Recommended tag are levain's.
// An answer's options are replies, not actions (T429): drawn lighter than the board's buttons (a dashed outline, no
// surface), under a "Reply with" label, and its letters are round chips beside the same label, never levain Buttons, so
// "a. Make the task" can't pass for the board's own Make a task.
import { Button, Tag } from '@levain/ui-react';
import { ListPlus, Reply } from 'lucide-react';
import { recOption } from '../../core/board/rec.mjs';
import { letterOf, parseOptions } from '../../core/board/options.mjs';
import { kindWord } from './ly1/pageTitle';

export { letterOf };

/** An answer's option that IS the make-a-task action (T429, D-T429opt, round 4): "make the task", "make a task", "make it
 *  a task" or "make it into a task" (any case, an optional "please"), followed only by what doesn't change the task: "now",
 *  "for <a few words naming it>", a ", with …" note, end punctuation. "Make the task smaller: drop step 3", "Make the task
 *  cover X", "Make a task, but …" ask for a different task, and "Save the reference first, then make the task" for a step
 *  before it: those stay replies, so the PM hears them. */
export const asksToMakeTask = (text: string) =>
  /^\s*(?:please\s+)?make\s+(?:the|a|it\s+(?:into\s+)?a)\s+task(?:\s+now)?(?:\s+for\s+(?:[\w'’-]+\s+){0,4}?[\w'’-]+)?(?:\s+now)?(?:\s*,\s*with\s+[^,:;]{1,80}?)?\s*[.!]?\s*$/i.test(text);
/** The thread's Make a task, for a live answer's task option: `make` is the button's own handler, `writing` what the
 *  thread is writing now (a brainstorm writes one thing at a time, so its option waits on any of them). */
export type TaskOption = { make: () => void; writing?: 'idea' | 'task' | 'study' };
/** An answer's letter as its follow-up: "b. Drop it". */
export const optionReply = (options: string[], i: number) => `${letterOf(i)}. ${options[i]}`;
/** The option the rec names (the ledger's rule, so the board marks the one the ledger counts as "with"), or null. */
export const recOf = (rec: string | undefined, options: string[]): string | null => (rec ? recOption(rec, options) : null);

/** A PM answer's `Options:` block (core/board/options.mjs, shared with the server's brainstorm pick, T406). */
export { parseOptions };

/**
 * The options as rows: the letter in a round badge, the whole text beside it (it wraps, never cut off), the rec's row
 * tagged Recommended, a picked one drawn in the primary colour. With `onPick` each row is a button that picks its option;
 * without, it's read only.
 */
export function OptionList({ options, rec, picked, onPick, label = 'Options', reply, task, show }: { options: string[]; rec?: string; picked?: string | null; onPick?: (o: string) => void; label?: string
  /** an answer's options (T429): replies, drawn lighter (dashed, no surface) and named "Reply with option a" */ reply?: boolean
  /** a live answer's Make a task (T429, D-T429opt): an option that asks to make a task presses it, marked as the action */ task?: TaskOption
  /** only these rows, each keeping its own letter */ show?: (o: string) => boolean }) {
  const named = recOf(rec, options);
  return (
    <ol aria-label={label} className="m-0 flex list-none flex-col gap-2xs p-0" data-option-list>
      {options.map((o, i) => {
        if (show && !show(o)) return null;
        const on = o === picked, isRec = o === named, makes = !!task && asksToMakeTask(o);
        const inner = (
          <>
            <span aria-hidden className={'type-label-compact inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full border font-medium ' + (on ? 'border-[var(--color-primary)] bg-[var(--color-primary)] text-[var(--color-text-on-primary)]' : 'border-[var(--color-border-emphasis)] text-[var(--color-text-default)]')} data-option-letter={letterOf(i)}>{letterOf(i)}</span>
            {/* the text takes the row's whole width; the rec's tag goes under it, so a phone's row stays readable */}
            <span className="flex min-w-0 flex-1 flex-col items-start gap-2xs pt-[2px] text-left">
              <span className="type-body-sm text-[var(--color-text-default)] [overflow-wrap:anywhere]">{o}</span>
              {isRec && <Tag size="sm" variant="muted">Recommended</Tag>}
              {/* the cue: this option is the board's Make a task, not a reply */}
              {makes && <span className="type-label-compact inline-flex items-center gap-3xs font-medium text-[var(--color-primary)]" data-option-makes-task>
                <ListPlus aria-hidden size={14} strokeWidth={2} className="shrink-0" />{task!.writing ? `Writing the ${kindWord(task!.writing)}…` : 'Make a task'}
              </span>}
            </span>
          </>
        );
        const box = 'flex w-full items-start gap-xs rounded-[var(--radius-md)] border px-sm py-xs '
          + (on || makes ? 'border-[var(--color-primary)] bg-[color-mix(in_srgb,var(--color-primary)_10%,transparent)]'
            : reply ? 'border-dashed border-[var(--color-border-emphasis)] bg-transparent' : 'border-[var(--color-border-default)] bg-[var(--color-surface-elevated)]');
        return (
          <li key={o} data-option-row={letterOf(i)} data-rec={isRec || undefined} data-picked={on || undefined} data-makes-task={makes || undefined}>
            {makes
              ? <button type="button" className={box + ' cursor-pointer hover:bg-[var(--color-state-hover)] disabled:cursor-default disabled:opacity-70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-border-focus)]'} aria-label={`Make a task (option ${letterOf(i)}): ${o}`} disabled={!!task!.writing} onClick={task!.make}>{inner}</button>
              : onPick
              ? <button type="button" className={box + ' cursor-pointer hover:bg-[var(--color-state-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-border-focus)]'} aria-label={`${reply ? 'Reply with option' : 'Option'} ${letterOf(i)}: ${o}`} aria-pressed={picked === undefined ? undefined : on} onClick={() => onPick(o)}>{inner}</button>
              : <div className={box}>{inner}</div>}
          </li>
        );
      })}
    </ol>
  );
}

/** A row of small letter buttons, one per option, each picking its option's full text. The rec's is primary; with
 *  `picked` (held until Send, the pair's step) the picked one shows active and says so. */
export function LetterButtons({ options, rec, picked, onPick, label }: { options: string[]; rec?: string; picked?: string | null; onPick: (o: string) => void; label: string }) {
  const named = recOf(rec, options);
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-2xs" data-letter-buttons>
      {options.map((o, i) => (
        <Button key={o} size="sm" variant={picked === undefined && o === named ? 'primary' : 'outline'} active={picked !== undefined && o === picked}
          aria-pressed={picked === undefined ? undefined : o === picked} aria-label={`Option ${letterOf(i)}: ${o}`} title={o} data-letter={letterOf(i)}
          className="min-w-[2.75rem] justify-center" onClick={() => onPick(o)}>{letterOf(i)}</Button>
      ))}
    </div>
  );
}

/** "Reply with": the label over an answer's live options and beside its letters (T429), saying they send a reply. */
const ReplyLabel = ({ children }: { children: string }) => (
  <span className="type-caption inline-flex items-center gap-3xs text-[var(--color-text-muted)]" data-reply-label>
    <Reply aria-hidden size={14} strokeWidth={2} className="shrink-0" />{children}
  </span>
);

/** A PM answer's options in the Questions thread: the list, its rows sending "b. <text>" as a follow-up (Respond) on the
 *  thread's last answer while it takes a response, dashed under a "Reply with" label (T429); read only, solid, otherwise. */
export function AnswerOptions({ options, respond, task }: { options: string[]; respond?: (text: string) => unknown
  /** the thread's Make a task (T429, D-T429opt): an option asking to make a task presses it instead of replying */ task?: TaskOption }) {
  // an older answer's list (no respond) keeps the solid read-only rows: dashed means a reply you can still send
  if (!respond) return <OptionList options={options} />;
  const pick = (o: string) => void respond(optionReply(options, options.indexOf(o)));
  const makes = (o: string) => !!task && asksToMakeTask(o);
  const replies = options.filter(o => !makes(o));
  // the action row (D-T429opt, round 4) sits apart, above the "Reply with" label, which covers only the replies
  return (
    <div className="space-y-xs">
      {replies.length < options.length && <OptionList options={options} task={task} label="Make a task" show={makes} />}
      {replies.length > 0 && <div className="space-y-2xs" data-reply-options><ReplyLabel>Reply with one of these</ReplyLabel>
        <OptionList options={options} reply label="Reply with" onPick={pick} show={o => !makes(o)} /></div>}
    </div>
  );
}
/** The last answer's letters, in the thread's foot by its actions: "Reply with" and a round chip per letter (T429: not a
 *  Button, so they don't read as the actions beside them), each sending "b. <text>" (Respond). A letter whose option asks
 *  to make a task (D-T429opt) presses the thread's Make a task instead: drawn solid in the primary colour, with its icon. */
export function AnswerLetters({ options, respond, task }: { options: string[]; respond: (text: string) => unknown; task?: TaskOption }) {
  const chip = 'type-label-compact inline-flex h-10 min-w-10 cursor-pointer items-center justify-center gap-3xs rounded-full border font-medium hover:bg-[var(--color-state-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-border-focus)] ';
  return (
    <div className="flex flex-wrap items-center gap-xs" data-reply-letters>
      <ReplyLabel>Reply with</ReplyLabel>
      <div role="group" aria-label="Reply with an option" className="flex flex-wrap gap-2xs" data-letter-buttons>
        {options.map((o, i) => task && asksToMakeTask(o)
          ? <button key={o} type="button" title={o} aria-label={`Make a task (option ${letterOf(i)}): ${o}`} data-letter={letterOf(i)} data-letter-makes-task
              disabled={!!task.writing} onClick={task.make}
              className={chip + 'border-[var(--color-primary)] bg-[color-mix(in_srgb,var(--color-primary)_10%,transparent)] px-sm text-[var(--color-primary)] disabled:cursor-default disabled:opacity-70'}>
              <ListPlus aria-hidden size={14} strokeWidth={2} className="shrink-0" />{letterOf(i)}</button>
          : <button key={o} type="button" title={o} aria-label={`Reply with option ${letterOf(i)}: ${o}`} data-letter={letterOf(i)}
              className={chip + 'w-10 border-dashed border-[var(--color-border-emphasis)] bg-transparent text-[var(--color-text-default)]'}
              onClick={() => void respond(optionReply(options, i))}>{letterOf(i)}</button>)}
      </div>
    </div>
  );
}
