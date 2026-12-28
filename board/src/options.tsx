// Lettered options (T238): a choice's options as an enumerated list, each a bounded row with its letter and the PM's rec
// marked, its whole text shown however long; under it a row of small letter buttons (a, b, c, d) that pick the matching
// option. The decide dialog, a look with its own options (T239) and a PM answer ending in an `Options:` block use them.
// What's sent is unchanged: a decide's or look's option is still its full text; an answer's letter sends "b. <text>" as a
// follow-up. levain has no option list or letter badge (levain-ds GAPS.md): the rows are built here from its tokens, the
// buttons and the Recommended tag are levain's.
// An answer's options are replies, not actions (T429): drawn lighter than the board's buttons (a dashed outline, no
// surface), under a "Reply with" label, and its letters are round chips beside the same label, never levain Buttons, so
// "a. Make the task" can't pass for the board's own Make a task.
// An option that says its action (T646: "Task: …", "Study: …", "Idea: …") is that action: picked, it presses the thread's
// own Make of its kind with the option, so the card is written from its words in one press; its row carries the action's
// label and icon, then "Writing the task…" and "Made into task T12", never pressable twice.
// One that says what becomes of its idea (T858: "Park: …", "Drop: …") does that, with its words as the reason, and then
// reads "Parked" or "Dropped". A saved "Decided: …" does what Done does (T1027), its words the conclusion; none is offered now.
// "Tell the PM: …" (T1107) sends the PM its words, exactly as its row shows them, once: then it reads as sent, and whether the
// PM has answered. It is never a lettered chip, which would send words it doesn't show.
import { Button, Tag } from '@levain/ui-react';
import { CircleCheck, CirclePause, CircleX, FlaskConical, Lightbulb, ListPlus, Reply, Send } from 'lucide-react';
import { recOption } from '../../core/board/rec.mjs';
import { actionOf, letterOf, parseOptions, settles } from '../../core/board/options.mjs';
import type { OptionPick } from '../../core/types';
import { kindWord } from './ly1/pageTitle';

export { letterOf };

/** An answer's option that IS the make-a-task action (T429, D-T429opt, round 4): "make the task", "make a task", "make it
 *  a task" or "make it into a task" (any case, an optional "please"), followed only by what doesn't change the task: "now",
 *  "for <a few words naming it>", a ", with …" note, end punctuation. "Make the task smaller: drop step 3", "Make the task
 *  cover X", "Make a task, but …" ask for a different task, and "Save the reference first, then make the task" for a step
 *  before it: those stay replies, so the PM hears them. */
export const asksToMakeTask = (text: string) =>
  /^\s*(?:please\s+)?make\s+(?:the|a|it\s+(?:into\s+)?a)\s+task(?:\s+now)?(?:\s+for\s+(?:[\w'’-]+\s+){0,4}?[\w'’-]+)?(?:\s+now)?(?:\s*,\s*with\s+[^,:;]{1,80}?)?\s*[.!]?\s*$/i.test(text);
/** What an option can make when picked (T646): a task, a study, or an idea saved for later. */
export type MakeKind = 'task' | 'study' | 'idea';
/** What an option can do to its idea when picked (T858). */
export type SettleKind = 'park' | 'drop' | 'decided';
export type ActKind = MakeKind | SettleKind | 'tell';
/** The thread's Makes, for a live answer's action options (T429, T646): each kind's handler is the thread's own Make of
 *  that kind (its button's), given the option picked (none for an old "Make the task" option: the card is written from the
 *  answer); `busy` the kinds being written now (a brainstorm writes one thing at a time, so all of them while any is). */
export type OptionActs = { make: Partial<Record<ActKind, (option?: string) => void>>; writing?: MakeKind
  /** one thing at a time (a brainstorm): while anything is written, every kind waits */ one?: boolean };
/** What a picked option says it does, by kind: the verb on its row, the noun once made. */
export const ACT_VERB: Record<ActKind, string> = { task: 'Make a task', study: 'Make a study', idea: 'Save for later', park: 'Park it', drop: 'Drop it', decided: 'Mark it done', tell: 'Tell the PM' };
const ACT_NOUN: Record<ActKind, string> = { task: 'Task', study: 'Study', idea: 'Idea', park: 'Park', drop: 'Drop', decided: 'Done', tell: 'Tell the PM' };
/** What a used one says (T858). */
const SETTLED: Record<SettleKind, string> = { park: 'Parked', drop: 'Dropped', decided: 'Done' };
/** What a pressed option that makes no card says: an idea's, or what was sent the PM (T1107) with whether it answered. */
const DID = (kind: ActKind | null, pick: OptionPick) => (kind === 'tell' ? (pick.answers?.length ? 'Sent to the PM' : 'Sent to the PM, not answered yet') : isSettle(kind) ? SETTLED[kind] : undefined);
const ACT_ICON = { task: ListPlus, study: FlaskConical, idea: Lightbulb, park: CirclePause, drop: CircleX, decided: CircleCheck, tell: Send } as const;
const isSettle = (k: ActKind | null): k is SettleKind => settles(k);
/** One that writes no card: it waits on none being written. */
const noCard = (k: ActKind | null) => isSettle(k) || k === 'tell';
/** An option's action and the words it shows (T646): a "Task:", "Study:" or "Idea:" option is that kind, shown without its
 *  prefix (the label says it); an old "Make the task" option (T429) is a task with no picked words; else a reply. */
/** Whether an option of kind `k` waits on what's being written: its own kind, or anything in a brainstorm. What becomes
 *  of the idea never waits (T858, T1027), nor what is sent the PM (T1107). */
const waits = (acts: OptionActs | undefined, k: ActKind) => !!acts?.writing && !noCard(k) && (!!acts.one || acts.writing === k);
/** The option's pick that made (or is making) its card (T646), if any. */
const pickOf_ = (picks: OptionPick[] | undefined, o: string) => picks?.find(p => p.option === o);
export function optionAct(o: string): { kind: ActKind | null; words: string; option?: string } {
  const a = actionOf(o);
  if (a.kind) return { kind: a.kind, words: a.words, option: o };
  return { kind: asksToMakeTask(o) ? 'task' : null, words: o };
}
/** An answer's letter as its follow-up: "b. Drop it". */
export const optionReply = (options: string[], i: number) => `${letterOf(i)}. ${options[i]}`;
/** The option the rec names (the ledger's rule, so the board marks the one the ledger counts as "with"), or null. */
export const recOf = (rec: string | undefined, options: string[]): string | null => (rec ? recOption(rec, options) : null);

/** A PM answer's `Options:` block (core/board/options.mjs, shared with the server's brainstorm pick, T406). */
export { parseOptions };

/**
 * The options as rows: the letter in a round badge, the whole text beside it (it wraps, never cut off), the rec's row
 * tagged Recommended, a picked one drawn in the primary colour. With `onPick` each row is a button that picks its option;
 * without, it's read only and has no box, so it can't pass for one to press (T933). An option that makes a card (T646:
 * "Task:", "Study:", "Idea:") shows its words under its action's label; with `acts` holding its kind's Make it's a button that presses it, and once picked it says what it
 * made ("Made into task T12") or that it's being written, never pressable again.
 */
export function OptionList({ options, rec, picked, onPick, label = 'Options', reply, acts, picks, show }: { options: string[]; rec?: string; picked?: string | null; onPick?: (o: string) => void; label?: string
  /** an answer's options (T429): replies, drawn lighter (dashed, no surface) and named "Reply with option a" */ reply?: boolean
  /** a live answer's Makes (T429, T646): an option of a kind it holds presses that Make, marked as the action */ acts?: OptionActs
  /** this answer's options picked to make a card (T646) */ picks?: OptionPick[]
  /** only these rows, each keeping its own letter */ show?: (o: string) => boolean }) {
  const named = recOf(rec, options);
  return (
    <ol aria-label={label} className="m-0 flex list-none flex-col gap-2xs p-0" data-option-list>
      {options.map((o, i) => {
        if (show && !show(o)) return null;
        // only an answer's list (acts or picks given) reads the action: a decide's or a look's options are their whole text
        const act = acts || picks ? optionAct(o) : { kind: null, words: o, option: undefined }, kind = act.kind, pick = pickOf_(picks, o);
        const handler = kind && !pick ? acts?.make[kind] : undefined;
        // the action's cue: shown for a pressable one, a picked one, and a prefixed one read only
        const cue = kind && (handler || pick || act.option) ? kind : null;
        const off = !!handler && waits(acts, kind!);
        const did = pick && DID(kind, pick);
        const on = o === picked || !!pick?.card || !!did || (!!pick?.run && !pick.writing), isRec = o === named, makes = !!handler, lit = on || makes || !!pick;
        const Icon = cue ? ACT_ICON[cue] : null;
        const inner = (
          <>
            <span aria-hidden className={'type-label-compact inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full border font-medium ' + (on ? 'border-[var(--color-primary)] bg-[var(--color-primary)] text-[var(--color-text-on-primary)]' : 'border-[var(--color-border-emphasis)] text-[var(--color-text-default)]')} data-option-letter={letterOf(i)}>{letterOf(i)}</span>
            {/* the text takes the row's whole width; the rec's tag goes under it, so a phone's row stays readable */}
            <span className="flex min-w-0 flex-1 flex-col items-start gap-2xs pt-[2px] text-left">
              {/* the cue (T429, T646): what pressing does, said before the words; muted on a list that's read only */}
              {cue && Icon && <span className={'type-label-compact inline-flex items-center gap-3xs font-medium ' + (handler || pick ? 'text-[var(--color-primary)]' : 'text-[var(--color-text-muted)]')} data-option-makes={cue} data-option-makes-task={cue === 'task' || undefined}>
                <Icon aria-hidden size={14} strokeWidth={2} className="shrink-0" />
                {did ?? (pick?.run ? `Study ${pick.writing ? 'being made' : 'made'}` : noCard(cue) ? (off ? `Writing the ${kindWord(acts!.writing!)}…` : handler ? ACT_VERB[cue] : ACT_NOUN[cue]) : pick?.card ? `Made into ${kindWord(cue)} ${pick.card}` : pick?.writing ? `Writing the ${kindWord(cue)}…` : off ? `Writing the ${kindWord(acts!.writing!)}…` : handler ? ACT_VERB[cue] : ACT_NOUN[cue])}
              </span>}
              <span className={'type-body-sm text-[var(--color-text-default)] [overflow-wrap:anywhere]' + (kind === 'tell' ? ' whitespace-pre-wrap' : '')}>{act.option ? act.words : o}</span>
              {isRec && <Tag size="sm" variant="muted">Recommended</Tag>}
            </span>
          </>
        );
        const box = 'flex w-full items-start gap-xs rounded-[var(--radius-md)] border px-sm py-xs '
          + (lit ? 'border-[var(--color-primary)] bg-[color-mix(in_srgb,var(--color-primary)_10%,transparent)]'
            : !(onPick && !pick) ? 'border-transparent bg-transparent'
            : reply ? 'border-dashed border-[var(--color-border-emphasis)] bg-transparent' : 'border-[var(--color-border-default)] bg-[var(--color-surface-elevated)]');
        return (
          <li key={o} data-option-row={letterOf(i)} data-rec={isRec || undefined} data-picked={on || undefined} data-makes-task={(makes && kind === 'task') || undefined} data-makes={handler ? kind : undefined} data-pick={pick ? (did ? kind : pick.card ?? (pick.run && !pick.writing ? 'made' : 'writing')) : undefined}>
            {makes
              ? <button type="button" className={box + ' cursor-pointer hover:bg-[var(--color-state-hover)] disabled:cursor-default disabled:opacity-70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-border-focus)]'} aria-label={`${ACT_VERB[kind!]} (option ${letterOf(i)}): ${act.words}`} disabled={off} onClick={() => handler!(act.option)}>{inner}</button>
              : onPick && !pick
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
 *  thread's last answer while it takes a response, dashed under a "Reply with" label (T429); read only, no box, otherwise.
 *  An option that makes a card (T646) presses the thread's Make of its kind instead, in its own rows above the label. */
export function AnswerOptions({ options, respond, acts, picks }: { options: string[]; respond?: (text: string) => unknown
  /** the thread's Makes (T429, T646): an option of a kind held presses it instead of replying */ acts?: OptionActs
  /** this answer's options picked to make a card (T646) */ picks?: OptionPick[] }) {
  // no respond, an older answer's list or a shut chat's, is plain lines: a box means one you can still press (T933). The last
  // answer (the only one given `acts`) still tells the PM (T1107): the server takes that from a chat put away too
  const tell = acts?.make.tell;
  if (!respond) return <OptionList options={options} acts={tell && { make: { tell } }} picks={picks ?? []} />;
  const pick = (o: string) => void respond(optionReply(options, options.indexOf(o)));
  // an action row: one its kind's Make takes, or one already picked
  const makes = (o: string) => { const k = optionAct(o).kind; return !!k && (!!acts?.make[k] || !!pickOf_(picks, o)); };
  const replies = options.filter(o => !makes(o));
  // the action rows (D-T429opt, round 4; T646) sit apart, above the "Reply with" label, which covers only the replies
  return (
    <div className="space-y-xs">
      {replies.length < options.length && <OptionList options={options} acts={acts} picks={picks} label="Make" show={makes} />}
      {replies.length > 0 && <div className="space-y-2xs" data-reply-options><ReplyLabel>Reply with one of these</ReplyLabel>
        <OptionList options={options} reply label="Reply with" onPick={pick} show={o => !makes(o)} /></div>}
    </div>
  );
}
/** The last answer's letters, in the thread's foot by its actions: "Reply with" and a round chip per letter (T429: not a
 *  Button, so they don't read as the actions beside them), each sending "b. <text>" (Respond). A letter whose option makes
 *  a card (D-T429opt, T646) presses the thread's Make of its kind instead: drawn solid in the primary colour, with its
 *  kind's icon, named for its action ("Make a task (option a): …"); off once it made its card (T1053: `picks`). One that
 *  tells the PM (T1107) has none: it is pressed where its words are. */
export function AnswerLetters({ options, respond, acts, picks }: { options: string[]; respond: (text: string) => unknown; acts?: OptionActs
  /** this answer's options picked to make a card */ picks?: OptionPick[] }) {
  const chip = 'type-label-compact inline-flex h-10 min-w-10 cursor-pointer items-center justify-center gap-3xs rounded-full border font-medium hover:bg-[var(--color-state-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-border-focus)] ';
  if (options.every(o => optionAct(o).kind === 'tell')) return null;
  return (
    <div className="flex flex-wrap items-center gap-xs" data-reply-letters>
      <ReplyLabel>Reply with</ReplyLabel>
      <div role="group" aria-label="Reply with an option" className="flex flex-wrap gap-2xs" data-letter-buttons>
        {options.map((o, i) => {
          const act = optionAct(o), handler = act.kind ? acts?.make[act.kind] : undefined;
          if (act.kind === 'tell') return null;
          if (!handler) return <button key={o} type="button" title={o} aria-label={`Reply with option ${letterOf(i)}: ${o}`} data-letter={letterOf(i)}
            className={chip + 'w-10 border-dashed border-[var(--color-border-emphasis)] bg-transparent text-[var(--color-text-default)]'}
            onClick={() => void respond(optionReply(options, i))}>{letterOf(i)}</button>;
          const Icon = ACT_ICON[act.kind!], card = pickOf_(picks, o)?.card, does = card ? `Made into ${kindWord(act.kind!)} ${card}` : ACT_VERB[act.kind!];
          return <button key={o} type="button" title={act.option ? `${does}: ${act.words}` : o} aria-label={`${does} (option ${letterOf(i)}): ${act.words}`} data-letter={letterOf(i)}
            data-letter-makes={act.kind} data-letter-makes-task={act.kind === 'task' || undefined} disabled={!!card || waits(acts, act.kind!)} onClick={() => handler(act.option)}
            className={chip + 'border-[var(--color-primary)] bg-[color-mix(in_srgb,var(--color-primary)_10%,transparent)] px-sm text-[var(--color-primary)] disabled:cursor-default disabled:opacity-70'}>
            <Icon aria-hidden size={14} strokeWidth={2} className="shrink-0" />{letterOf(i)}</button>;
        })}
      </div>
    </div>
  );
}
