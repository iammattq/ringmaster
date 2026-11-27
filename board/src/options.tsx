// Lettered options (T238): a choice's options as an enumerated list, each a bounded row with its letter and the PM's rec
// marked, its whole text shown however long; under it a row of small letter buttons (a, b, c, d) that pick the matching
// option. The decide dialog, a look with its own options (T239) and a PM answer ending in an `Options:` block use them.
// What's sent is unchanged: a decide's or look's option is still its full text; an answer's letter sends "b. <text>" as a
// follow-up. levain has no option list or letter badge (levain-ds GAPS.md): the rows are built here from its tokens, the
// buttons and the Recommended tag are levain's.
import { Button, Tag } from '@levain/ui-react';
import { recOption } from '../../core/board/rec.mjs';

/** An option's letter: a, b, c… */
export const letterOf = (i: number) => String.fromCharCode(97 + i);
/** An answer's letter as its follow-up: "b. Drop it". */
export const optionReply = (options: string[], i: number) => `${letterOf(i)}. ${options[i]}`;
/** The option the rec names (the ledger's rule, so the board marks the one the ledger counts as "with"), or null. */
export const recOf = (rec: string | undefined, options: string[]): string | null => (rec ? recOption(rec, options) : null);

/** The head of the block: "Options:" on a line of its own, bold or not. */
const HEAD = /^\s*(?:\*\*|__)?options:(?:\*\*|__)?\s*$/i;
const LINE = /^\s*([a-d])[.)]\s+(\S.*?)\s*$/i;
const MAX = 4;

/**
 * A PM answer's `Options:` block: the last "Options:" line, then up to four lines lettered in order (`a. <text>`, `b.
 * <text>`; `a)` and capitals read too; blank lines skipped). `body` is the text above the head; `after` what follows the
 * lettered lines from the first one that isn't the next letter (it stays as text). No lettered line under the head, or
 * no head: no options, and `body` is the whole answer.
 */
export function parseOptions(text: string): { body: string; options: string[]; after: string } {
  const lines = text.split('\n');
  let at = -1;
  for (let i = lines.length - 1; i >= 0; i--) if (HEAD.test(lines[i]!)) { at = i; break; }
  const none = { body: text, options: [], after: '' };
  if (at < 0) return none;
  const options: string[] = [];
  let i = at + 1;
  for (; i < lines.length && options.length < MAX; i++) {
    const l = lines[i]!;
    if (!l.trim()) continue;
    const m = LINE.exec(l);
    if (!m || m[1]!.toLowerCase() !== letterOf(options.length)) break;
    options.push(m[2]!);
  }
  if (!options.length) return none;
  return { body: lines.slice(0, at).join('\n').trimEnd(), options, after: lines.slice(i).join('\n').trim() };
}

/**
 * The options as rows: the letter in a round badge, the whole text beside it (it wraps, never cut off), the rec's row
 * tagged Recommended, a picked one drawn in the primary colour. With `onPick` each row is a button that picks its option;
 * without, it's read only.
 */
export function OptionList({ options, rec, picked, onPick, label = 'Options' }: { options: string[]; rec?: string; picked?: string | null; onPick?: (o: string) => void; label?: string }) {
  const named = recOf(rec, options);
  return (
    <ol aria-label={label} className="m-0 flex list-none flex-col gap-2xs p-0" data-option-list>
      {options.map((o, i) => {
        const on = o === picked, isRec = o === named;
        const inner = (
          <>
            <span aria-hidden className={'type-label-compact inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full border font-medium ' + (on ? 'border-[var(--color-primary)] bg-[var(--color-primary)] text-[var(--color-text-on-primary)]' : 'border-[var(--color-border-emphasis)] text-[var(--color-text-default)]')} data-option-letter={letterOf(i)}>{letterOf(i)}</span>
            {/* the text takes the row's whole width; the rec's tag goes under it, so a phone's row stays readable */}
            <span className="flex min-w-0 flex-1 flex-col items-start gap-2xs pt-[2px] text-left">
              <span className="type-body-sm text-[var(--color-text-default)] [overflow-wrap:anywhere]">{o}</span>
              {isRec && <Tag size="sm" variant="muted">Recommended</Tag>}
            </span>
          </>
        );
        const box = 'flex w-full items-start gap-xs rounded-[var(--radius-md)] border px-sm py-xs '
          + (on ? 'border-[var(--color-primary)] bg-[color-mix(in_srgb,var(--color-primary)_10%,transparent)]' : 'border-[var(--color-border-default)] bg-[var(--color-surface-elevated)]');
        return (
          <li key={o} data-option-row={letterOf(i)} data-rec={isRec || undefined} data-picked={on || undefined}>
            {onPick
              ? <button type="button" className={box + ' cursor-pointer hover:bg-[var(--color-state-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-border-focus)]'} aria-label={`Option ${letterOf(i)}: ${o}`} aria-pressed={picked === undefined ? undefined : on} onClick={() => onPick(o)}>{inner}</button>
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

/** A PM answer's options in the Questions thread: the list, its rows sending "b. <text>" as a follow-up (Respond) on the
 *  thread's last answer while it takes a response; read only otherwise. */
export function AnswerOptions({ options, respond }: { options: string[]; respond?: (text: string) => unknown }) {
  return <OptionList options={options} onPick={respond && (o => void respond(optionReply(options, options.indexOf(o))))} />;
}
/** The last answer's letter buttons, in the thread's foot by its actions: each sends "b. <text>" (Respond). */
export function AnswerLetters({ options, respond }: { options: string[]; respond: (text: string) => unknown }) {
  return <LetterButtons options={options} onPick={o => void respond(optionReply(options, options.indexOf(o)))} label="Answer with an option" />;
}
