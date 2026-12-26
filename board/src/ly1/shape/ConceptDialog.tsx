// A concept, in a dialog of its own (T539): the file as Markdown, where until now a saved concept opened as a bare link
// and a draft showed only inside its Brainstorm's thread. Opened from the track's Concept stage, the chat's event and a
// look's concept chip (ctx.open, { kind: 'concept' }; over the look, as a paired look and decide stack).
//  - Saved: knowledge/<slug>.md as the board serves it (/api/knowledge), and "Open the file", today's link.
//  - A draft not saved yet: its text under "Draft, not saved".
//  - Loading (the file being fetched, or the draft being written): the thinking mark.
//  - Missing or unreadable: a Notice saying which (a private project's concepts aren't served: the file isn't there).
import { useEffect, useState } from 'react';
import { ExternalLink, FileText } from 'lucide-react';
import { Notice, StatusCardDialog } from '@levain/ui-react';
import type { BoardConcept } from '../../../../core/types';
import { knowledgeUrl } from '../../api';
import { DialogBody } from '../../dialog';
import { Markdown } from '../../markdown';
import { conceptBody } from '../QuestionThread';
import { ThinkingMark } from '../ThinkingMark';
import { closes } from '../../windows';

/** What the dialog shows: a Brainstorm's concept (a draft, or one saved), or a saved file by its slug (a look's chip). */
export type ConceptTarget = { id: string; slug?: string; concept?: BoardConcept; /** its idea's number */ of?: string };
export const conceptKey = (id: string) => 'concept-' + id;
/** "knowledge/light-fading.md" or "light-fading.md" → "light-fading". */
export const slugOf = (file: string) => file.replace(/^knowledge\//, '').replace(/\.md$/, '');

export type ConceptFile = { state: 'loading' } | { state: 'ready'; text: string } | { state: 'missing' } | { state: 'unreadable'; why: string };
/** The saved file's text. `get` is the fetch (the tests give their own). */
export async function readConcept(slug: string, get: (url: string) => Promise<{ ok: boolean; status: number; text: () => Promise<string> }> = fetch): Promise<ConceptFile> {
  try {
    const res = await get(knowledgeUrl(slug));
    if (res.status === 404) return { state: 'missing' };
    if (!res.ok) return { state: 'unreadable', why: `the board answered ${res.status}` };
    return { state: 'ready', text: await res.text() };
  } catch (e) {
    return { state: 'unreadable', why: e instanceof Error ? e.message : String(e) };
  }
}

/** Where a concept is: being written, lost, a draft only, or saved (on main, or on a branch until it merges). */
export function conceptStage(c?: BoardConcept): 'writing' | 'lost' | 'draft' | 'saved' | 'file' {
  if (!c) return 'file';
  if (c.writing) return 'writing';
  if (c.lost) return 'lost';
  return c.save?.saved || c.save?.branch ? 'saved' : 'draft';
}

function Text({ text }: { text: string }) {
  const { type, body } = conceptBody(text);
  return (
    <div className="space-y-3xs" data-concept-text>
      {type && <p className="type-caption m-0 text-[var(--color-text-faint)]" data-concept-type={type}>{type}</p>}
      <Markdown text={body} />
    </div>
  );
}

export function ConceptDialog({ target, open, onClose, plain }: { target: ConceptTarget; open: boolean; onClose: () => void; /** opened from the chat: not grown from the track's item */ plain?: boolean }) {
  const c = target.concept, stage = conceptStage(c);
  const slug = c?.save?.slug ?? c?.slug ?? target.slug ?? '';
  const file = slug ? `knowledge/${slug}.md` : 'Concept';
  const fetches = (stage === 'saved' || stage === 'file') && !!slug;
  const [got, setGot] = useState<{ slug: string; file: ConceptFile } | null>(null);
  useEffect(() => {
    if (!open || !fetches) return;
    let live = true;
    void readConcept(slug).then(f => { if (live) setGot({ slug, file: f }); });
    return () => { live = false; };
  }, [open, fetches, slug]);
  const f: ConceptFile = fetches ? (got?.slug === slug ? got.file : { state: 'loading' }) : { state: 'missing' };
  const draft = c?.draft?.text;
  const branch = c?.save?.branch && !c.save.saved ? c.save.branch.name : undefined;
  const state = stage === 'writing' ? 'loading' : stage === 'lost' ? 'lost' : stage === 'draft' ? 'draft' : f.state;
  return (
    <StatusCardDialog id={conceptKey(target.id) + (plain ? '-plain' : '')} open={open} onClose={closes('concept', onClose)} number={target.of}
      kind={{ label: <span className="rm-status"><FileText className="ic st" aria-hidden />Concept</span> }} title={file}>
      <DialogBody data-concept-dialog={state}>
        {stage === 'writing' && <div className="flex items-center gap-xs"><ThinkingMark /><p className="type-body-sm m-0 text-[var(--color-text-muted)]">Writing the concept…</p></div>}
        {stage === 'lost' && <Notice tone="caution">The concept didn’t come back. Nothing was written.</Notice>}
        {stage === 'draft' && (
          <>
            <p className="type-label m-0" data-concept-draft>Draft, not saved</p>
            {c?.save?.error && <Notice tone="caution">Not saved: {c.save.error}</Notice>}
            {draft ? <Text text={draft} /> : <p className="type-body-sm m-0 text-[var(--color-text-muted)]">The draft has no words yet.</p>}
          </>
        )}
        {fetches && f.state === 'loading' && <div className="flex items-center gap-xs" data-concept-loading><ThinkingMark /><p className="type-body-sm m-0 text-[var(--color-text-muted)]">Reading {file}…</p></div>}
        {fetches && f.state === 'ready' && <Text text={f.text} />}
        {fetches && (f.state === 'missing' || f.state === 'unreadable') && (
          <>
            <Notice tone="caution" data-concept-missing={f.state}>
              {f.state === 'missing'
                ? branch ? `${file} is saved on branch ${branch}: it is on the board once that merges.` : `${file} isn’t there: the board found no such file in this project’s knowledge folder.`
                : `${file} couldn’t be read: ${f.why}.`}
            </Notice>
            {draft && <><p className="type-label m-0" data-concept-draft>The draft, as it was saved</p><Text text={draft} /></>}
          </>
        )}
        {fetches && f.state === 'ready' && (
          <div data-dialog-actions>
            <a href={knowledgeUrl(slug)} target="_blank" rel="noreferrer" data-concept-link
              className="type-caption inline-flex items-center gap-3xs rounded-full bg-[var(--color-surface-section)] px-2xs py-3xs text-[var(--color-text-muted)]">
              <ExternalLink size={12} aria-hidden /> Open the file
            </a>
          </div>
        )}
      </DialogBody>
    </StatusCardDialog>
  );
}
