// A look's concepts (T509, core/concepts.mjs lookConcepts): the card's brief names the concepts it touches; the look
// shows each one's change on the branch beside the code's pictures, or the member's "unchanged: <why>". A change to
// design intent (what the game does, not how) is called out at the top of the look, so it is never merged silently.
// T539 (the designer, 2026-12-06): a concept's change is plain words, "Was" and "Now", never a diff: no + or -, no
// monospace, no red and green. The concept is a chip that opens the doc over the look (the new shape's concept dialog).
import { useContext } from 'react';
import { FileText } from 'lucide-react';
import { Notice } from '@levain/ui-react';
import type { LookConcept } from '../../core/types';
import { Markdown } from './markdown';
import { ShapeContext } from './ly1/shape/context';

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

/** One change to a concept, in its own words: what it said (`was`), what it says (`now`); only `now` is new words,
 *  only `was` removed ones. */
export type Change = { was?: string; now?: string };

/**
 * A concept file's diff as its changes, one for each hunk: the hunk's removed lines joined are Was, its added lines Now.
 * Left out: the file headers and the `@@` lines; the lines of the `## Changes` section (the PM writes those at merge:
 * from that heading, in the hunk or named on its `@@` line, to the next `## ` heading); the frontmatter at the file's
 * top (between its two `---` lines: not the concept's words), unless the diff is `whole`: core/concepts.mjs has seen
 * to the header, so a `---` line there is the concept's own. A hunk with nothing left gives no change.
 */
/** A side's lines as words: a file's hard-wrapped paragraph is one run (a line that carries a paragraph on joins with
 *  a space); a blank line, a list item, a heading or a table row starts its own line. */
const OWN = /^\s*([-*+] |\d+[.)] |#|\||>)/;
function flow(lines: string[]): string {
  let out = '', prev = '';
  for (const l of lines) {
    const t = l.trim();
    out += !out ? t : t && prev && !OWN.test(l) && !/^(#|\|)/.test(prev) ? ' ' + t : '\n' + t;
    prev = t;
  }
  return out.trim();
}
const CHANGES = /^##\s+Changes\s*$/;
export function wasNow(diff: string, whole = false): Change[] {
  const out: Change[] = [];
  let was: string[] = [], now: string[] = [], inHunk = false, wasChanges = false, nowChanges = false, front = false, first = false;
  const close = () => {
    const w = flow(was), n = flow(now);
    if (w || n) out.push({ ...(w ? { was: w } : {}), ...(n ? { now: n } : {}) });
    was = []; now = [];
  };
  for (const raw of diff.replace(/\n$/, '').split('\n')) {
    const at = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@ ?(.*)$/.exec(raw);
    if (at) {
      close();
      inHunk = true; front = false;
      wasChanges = nowChanges = CHANGES.test(at[3]!);
      // a hunk at the file's first line may open on the frontmatter
      first = !whole && Number(at[1]) <= 1 && Number(at[2]) <= 1;
      continue;
    }
    // in a hunk each of the file's lines opens with a space, + or -, so "--- x" there is words taken out, not a file's name
    if (/^diff --git /.test(raw)) inHunk = false;
    if (!inHunk || raw.startsWith('\\')) continue;
    const sign = raw[0], text = raw.slice(1);
    if (first && text.trim() !== '') {
      first = false;
      if (text.trim() === '---') { front = true; continue; }
    }
    if (front) { if (text.trim() === '---' && sign !== '-') front = false; continue; }
    // each side has its own sections: a heading taken out ends Changes in what was, one added in what is
    if (/^##\s/.test(text)) {
      const its = CHANGES.test(text);
      if (sign !== '+') wasChanges = its;
      if (sign !== '-') nowChanges = its;
      if (its) continue;
    }
    if (sign === '-' && !wasChanges) was.push(text); else if (sign === '+' && !nowChanges) now.push(text);
  }
  close();
  return out;
}

function Words({ caption, text }: { caption: string; text: string }) {
  return (
    <div data-change={caption.toLowerCase()} className="space-y-3xs">
      <p className="type-caption m-0 font-semibold text-[var(--color-text-muted)]">{caption}</p>
      <div className="type-body-sm"><Markdown text={text} /></div>
    </div>
  );
}

/** The concept's name: in the new shape a chip that opens the doc over the look; on today's board its name alone. */
function ConceptName({ file }: { file: string }) {
  const shape = useContext(ShapeContext);
  if (!shape) return <strong>{name(file)}</strong>;
  return (
    <span className="meta concept-chip">
      <button type="button" className="cat" data-concept-open={file} title={`Open ${file}`} aria-label={`${name(file)}: open the concept`} onClick={() => shape.open({ kind: 'concept', id: file })}>
        <FileText aria-hidden size={11} strokeWidth={2} style={{ display: 'inline', verticalAlign: '-1px', marginRight: 3 }} />{name(file)}
      </button>
    </span>
  );
}

/** The look's concepts, after its what: each one's chip and its state in words, and under an updated one each change
 *  as Was and Now. */
export function LookConcepts({ concepts }: { concepts?: LookConcept[] }) {
  if (!concepts?.length) return null;
  return (
    <section aria-label="Concepts" data-concepts="" className="space-y-xs">
      <h4 className="type-label m-0">Concepts</h4>
      {concepts.map(c => {
        const changes = c.diff ? wasNow(c.diff, c.whole) : [], cut = /\n… \(cut: /.test(c.diff ?? '');
        return (
          <div key={c.file} data-concept={c.status} className="space-y-2xs">
            <p className="type-body-sm m-0 flex flex-wrap items-baseline gap-2xs">
              <ConceptName file={c.file} />
              <span className={c.status === 'not updated' ? 'text-[var(--rm-amber)]' : 'text-[var(--color-text-muted)]'} data-concept-state>{STATUS[c.status]}{c.words ? `: ${c.words}` : ''}</span>
            </p>
            {c.changesEdited && <p className="type-caption m-0 text-[var(--rm-amber)]">The branch edited its Changes section; the PM writes those lines at merge.</p>}
            {changes.map((x, i) => (
              <div key={i} data-concept-change="" className="space-y-2xs border-l-2 border-[var(--color-border-subtle)] pl-sm">
                {x.was && <Words caption={x.now ? 'Was' : 'Removed'} text={x.was} />}
                {x.now && <Words caption={x.was ? 'Now' : 'New'} text={x.now} />}
              </div>
            ))}
            {cut && <p className="type-caption m-0 text-[var(--rm-amber)]" data-concept-cut>This change is too long to show in full: the rest is on the branch.</p>}
            {c.diff && !changes.length && !c.changesEdited && !cut && <p className="type-caption m-0 text-[var(--color-text-muted)]" data-concept-header>Only its header lines changed.</p>}
          </div>
        );
      })}
    </section>
  );
}
