// A look's concepts (T509, core/concepts.mjs lookConcepts): the card's brief names the concepts it touches; the look
// shows each one's diff on the branch beside the code's pictures, or the member's "unchanged: <why>". A change to
// design intent (what the game does, not how) is called out at the top of the look, so it is never merged silently.
// levain has no diff view (a design-system gap): the diff is a scrolling pre, its added and removed lines in the
// success and error tokens.
import { Notice } from '@levain/ui-react';
import type { LookConcept } from '../../core/types';

const STATUS: Record<LookConcept['status'], string> = { updated: 'updated', unchanged: 'unchanged', proposed: 'proposed (private)', 'not updated': 'not updated' };
const name = (file: string) => file.replace(/^knowledge\//, '').replace(/\.md$/, '');

/** The design-intent call-out, for the top of the look: one line per concept whose change the member marked so. */
export function ConceptIntent({ concepts }: { concepts?: LookConcept[] }) {
  const changed = (concepts ?? []).filter(c => c.intent);
  if (!changed.length) return null;
  return (
    <Notice tone="caution" data-concept-intent="">
      Design intent changes: {changed.map((c, i) => <span key={c.file}>{i ? '; ' : ''}<strong>{name(c.file)}</strong>{c.words ? `: ${c.words}` : ''}</span>)}
    </Notice>
  );
}

/** A diff's lines, each coloured by its first character; the file headers left out. */
function Diff({ text }: { text: string }) {
  const lines = text.replace(/\n$/, '').split('\n').filter(l => !/^(diff --git|index |--- |\+\+\+ )/.test(l));
  return (
    <pre data-concept-diff="" className="m-0 overflow-x-auto rounded-[var(--radius-md)] bg-[var(--color-surface-section)] px-sm py-2xs font-mono text-[0.8125rem] leading-normal">
      {lines.map((l, i) => {
        const tone = l.startsWith('+') ? 'text-[var(--color-success-fg)]' : l.startsWith('-') ? 'text-[var(--color-error-fg)]' : l.startsWith('@@') ? 'text-[var(--color-text-faint)]' : 'text-[var(--color-text-muted)]';
        return <span key={i} className={'block whitespace-pre-wrap break-words ' + tone}>{l || ' '}</span>;
      })}
    </pre>
  );
}

/** The look's concepts, after its what: each one's name and state, the member's words, and the diff when it changed. */
export function LookConcepts({ concepts }: { concepts?: LookConcept[] }) {
  if (!concepts?.length) return null;
  return (
    <section aria-label="Concepts" data-concepts="" className="space-y-2xs">
      <h4 className="type-label m-0">Concepts</h4>
      {concepts.map(c => (
        <div key={c.file} data-concept={c.status} className="space-y-3xs">
          <p className="type-body-sm m-0">
            <strong>{name(c.file)}</strong> <span className="text-[var(--color-text-muted)]">{STATUS[c.status]}{c.words ? `: ${c.words}` : ''}</span>
          </p>
          {c.changesEdited && <p className="type-caption m-0 text-[var(--rm-amber)]">The branch edited its Changes section; the PM writes those lines at merge.</p>}
          {c.diff && <Diff text={c.diff} />}
        </div>
      ))}
    </section>
  );
}
