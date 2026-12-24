// What was sent from a rule of a Knowledge document (T874; T873 makes them): a task, a question or an idea carries its
// rule's Passage at the end of its text, for the agents who read it. The board takes it off once, as its state comes in
// (`lifted`), so every card and chat shows what the designer typed, and `FromRule` shows the rule with the way back to it.
import { useEffect, useRef, type MouseEvent } from 'react';
import type { BoardState, Idea, Todo } from '../../core/types';
import { Markdown } from './markdown';
import { answerWaits } from './stack/waiting';

/** A rule: its document's slug and its bold name (core/knowledge-docs.mjs). */
export type RuleAt = { doc: string; rule: string };
/** `subject` and `words`: the document's name and the rule as it was when this was sent; `project`, the board's (`lifted`). */
export type Passage = RuleAt & { subject?: string; words?: string; project?: string };
/** A card or question that may have come from a rule (core/types has no `passage`). */
type Made = { text: string; passage?: Passage };
export const passageOf = (x: object | undefined): Passage | undefined => (x as Made | undefined)?.passage;

/** The passage as core/knowledge-docs.mjs passageText writes it, at the end of a text: a card once taken has nothing else. */
const PASSAGE = /(?:^|\n\n)From the rule ([a-z0-9-]+) in “([^\n]*)” \(knowledge\/documents\/([^\n/]+?)\.md, [^\n]*\):\n“([^\n]*)”$/;
export function readPassage(text: string): { typed: string; passage: Passage } | null {
  const t = text.trimEnd(), x = PASSAGE.exec(t);
  return x && { typed: t.slice(0, x.index).trimEnd(), passage: { rule: x[1]!, subject: x[2]!, doc: x[3]!, words: x[4]! } };
}
function lift<T extends { text: string }>(x: T, project: string): T {
  const read = readPassage(x.text ?? ''), passage = passageOf(x) ?? read?.passage;
  return passage ? { ...x, text: read?.typed || x.text, passage: { ...read?.passage, ...passage, project } } : x;
}
/** The board's state with each passage beside its text, not in it. */
export function lifted(s: BoardState): BoardState {
  const all = <T extends { text: string }>(xs: T[]) => xs.map(x => lift(x, s.project.name));
  return {
    ...s, todo: all(s.todo), next: all(s.next),
    ...(s.questions ? { questions: all(s.questions) } : {}),
    ...(s.progress?.started ? { progress: { ...s.progress, started: all(s.progress.started) } } : {}),
  };
}

export type SentKind = 'task' | 'ask' | 'idea';
/** One thing sent from a rule, and where it is now. `answered`: a question with its answer. */
export type Sent = RuleAt & { id: string; kind: SentKind; text: string; at: string; where: string; answered?: boolean };
const ideaAt = (i: Idea | undefined) => (!i ? 'In Ideas' : i.dropped ? 'Dropped' : { active: 'Active in Ideas', parked: 'Parked in Ideas', done: 'Done' }[i.state]);

/** What was sent from document `doc`, oldest first, from a `lifted` state: what is still on the board (a card that has
 *  landed keeps no word of its rule). */
export function sentFrom(state: BoardState, doc: string): Sent[] {
  const out = new Map<string, Sent>();
  const add = (x: { id?: string; text: string; at: string }, kind: SentKind, where: string, answered?: boolean) => {
    const p = passageOf(x);
    if (x.id && p?.doc === doc && !out.has(x.id)) out.set(x.id, { doc, rule: p.rule, id: x.id, kind, text: x.text, at: x.at, where, ...(answered ? { answered } : {}) });
  };
  for (const q of state.questions ?? []) {
    if (q.brainstorm) add(q, 'idea', ideaAt(state.ideas?.find(i => i.id === q.id)));
    else add(q, 'ask', !q.answer ? 'The answer is on its way to For you' : answerWaits(q) ? 'Answered in For you' : 'Answered', !!q.answer);
  }
  for (const t of state.next) add(t, 'task', 'Queued in Build and Deploy');
  for (const t of state.todo as Todo[]) add(t, 'task', 'Parked in Ideas');
  const review = new Set((state.inReview ?? []).map(c => c.id));
  for (const t of state.progress?.started ?? []) add(t, 'task', review.has(t.id) ? 'In review in Build and Deploy' : state.progress?.stages?.[t.id]?.nobody ? 'Not started in Build and Deploy' : 'In progress in Build and Deploy');
  return [...out.values()].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

/* ---------------- the way back to the rule ---------------- */

/** The rule an address opens the reader at (`?tab=knowledge&doc=…&rule=…`, core's ruleLink); a document alone opens at its top. */
export function ruleIn(search: string): { doc: string; rule: string | null } | null {
  const q = new URLSearchParams(search), doc = q.get('doc');
  return q.get('tab') === 'knowledge' && doc ? { doc, rule: q.get('rule') } : null;
}
const OPEN = 'rm-rule';
/** Hears a press on a rule's link: the board closes what is over the page, and Shape opens the reader there. */
export function useRuleRequests(onOpen: (at: RuleAt) => void) {
  const now = useRef(onOpen);
  now.current = onOpen;
  useEffect(() => {
    const asked = (e: Event) => now.current((e as CustomEvent<RuleAt>).detail);
    window.addEventListener(OPEN, asked);
    return () => window.removeEventListener(OPEN, asked);
  }, []);
}

/** The rule something was sent from, and its link; nothing for anything else. */
export function FromRule({ of }: { of: object | undefined }) {
  const p = passageOf(of);
  if (!p) return null;
  const href = `/?${new URLSearchParams({ project: p.project ?? '', tab: 'knowledge', doc: p.doc, rule: p.rule })}`;
  const open = (e: MouseEvent) => {
    // a new tab or window is the browser's own
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    window.dispatchEvent(new CustomEvent<RuleAt>(OPEN, { detail: { doc: p.doc, rule: p.rule } }));
  };
  return (
    <div className="rm-from-rule" data-from-rule={p.rule}>
      {p.words && <Markdown text={p.words} className="type-body-sm" />}
      <a href={href} className="text-action" onClick={open}>Open the rule in {p.subject || p.doc}</a>
    </div>
  );
}
