// A Knowledge document's reader (T871): its rules in plain text by group, then its open questions, with a contents list
// that marks the section in view. On a wide window the contents list is beside the text (levain's Outline); narrower, and
// on a phone, it is behind Read | Contents. On a computer the text scrolls inside the panel, on a phone the page does.
import { Button, Notice, Outline, Tabs } from '@levain/ui-react';
import { motion as motionFor } from '@levain/tokens';
import { motion, useReducedMotion } from 'framer-motion';
import { ChevronLeft, X } from 'lucide-react';
import { useLayoutEffect, useRef, useState, useSyncExternalStore, type RefObject } from 'react';
import { Markdown } from './markdown';

/** A document as the board serves it: the part the reader uses (core/knowledge-docs.mjs has it all). */
export interface KnowledgeDoc {
  slug: string; subject: string; draft: boolean; intro: string
  /** what is wrong with its file, when it can't be read; "" else */
  error: string
  groups: { name: string; note: string }[]
  rules: { name: string; group: string; text: string; ends: string
    /** the decisions it rests on: none for a rule nobody decided, which comes from the code */
    from: { id: string }[]
    /** its new wording, decided and not live yet */
    next?: { wording: string } }[]
  open: { title: string; text: string }[]
}

export const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
const muted = 'text-[var(--color-text-muted)]';
const fullDay = (d: string) => new Date(d + 'T12:00:00').toLocaleDateString('en-CA', { day: 'numeric', month: 'long', year: 'numeric' });

/** The window is wide enough for the documents, the text and the contents list side by side. */
const WIDE = '(min-width: 1180px)';
const useWide = () => useSyncExternalStore(on => { const q = matchMedia(WIDE); q.addEventListener('change', on); return () => q.removeEventListener('change', on); }, () => matchMedia(WIDE).matches);

type Section = { id: string; title: string; note: string; rules: KnowledgeDoc['rules']; open: KnowledgeDoc['open'] };
/** The text's sections in the document's order: the rules above any group, each group, what is open. */
function sectionsOf(d: KnowledgeDoc): Section[] {
  const names = [...new Set(['', ...d.groups.map(g => g.name)])];
  const groups = names.map((name, i) => ({ id: `group-${i}`, title: name || 'Rules', note: d.groups.find(g => g.name === name)?.note ?? '', rules: d.rules.filter(r => r.group === name), open: [] }));
  return [...groups.filter(s => s.rules.length || s.note), ...(d.open.length ? [{ id: 'open', title: 'Open questions', note: '', rules: [], open: d.open }] : [])];
}

function Rule({ r }: { r: KnowledgeDoc['rules'][number] }) {
  return (
    <li data-doc-rule={r.name}>
      <Markdown text={r.text} />
      {r.next && <p data-rule-next className={'type-body-sm ' + muted}>Decided, not live yet: {r.next.wording}</p>}
      {r.ends && <p className={'type-body-sm ' + muted}>Ends {fullDay(r.ends)}</p>}
      {!r.from.length && <p data-rule-code className={'type-body-sm ' + muted}>From the code, not decided by you</p>}
    </li>
  );
}

export function DocView({ doc, phone, pressed, at, onClose }: {
  doc: KnowledgeDoc; phone: boolean
  /** just opened by a press: it fades in and its name takes the focus */ pressed: boolean
  /** how far down it you are, kept by Shape */ at: RefObject<number>
  onClose: () => void
}) {
  const reduce = useReducedMotion(), wide = useWide();
  const sections = sectionsOf(doc), listed = sections.length > 1;
  const [tab, setTab] = useState<'read' | 'contents'>('read');
  const reading = wide || tab === 'read';
  const [here, setHere] = useState<string | undefined>(sections[0]?.id);
  const head = useRef<HTMLElement>(null), name = useRef<HTMLHeadingElement>(null), page = useRef<HTMLDivElement>(null);
  // the section pressed under Contents, to go to once the text is back; and one gone to, marked until you scroll yourself
  const goal = useRef<string | null>(null), held = useRef(false);

  // the phone's page scrolls under the board's bar and the reader's own head, both pinned; else the panel's text does
  const covered = () => (phone ? (parseFloat(getComputedStyle(head.current!).top) || 0) + head.current!.offsetHeight : page.current!.getBoundingClientRect().top);
  const scrolled = () => (phone ? window.scrollY : page.current!.scrollTop);
  const scrollTo = (top: number, behavior: ScrollBehavior = 'instant') => (phone ? window : page.current!).scrollTo({ top, behavior });
  const headings = () => [...page.current!.querySelectorAll<HTMLElement>('[data-doc-section]')];
  /** Marks the section you are in: the last whose heading is in the top third, or the last of all at the end. */
  const mark = () => {
    if (held.current || !listed) return;
    const top = covered(), [view, all] = phone ? [window.innerHeight - top, document.documentElement.scrollHeight] : [page.current!.clientHeight, page.current!.scrollHeight];
    const y = scrolled(), end = y > 0 && y + (phone ? window.innerHeight : view) >= all - 1;
    const heads = headings(), last = end ? heads.at(-1) : y > 0 ? heads.findLast(h => h.getBoundingClientRect().top <= top + view / 3) : undefined;
    setHere((last ?? heads[0])?.dataset.docSection);
  };
  const go = (id: string) => {
    const h = headings().find(x => x.dataset.docSection === id);
    if (!h) return;
    held.current = true;
    setHere(id);
    scrollTo(scrolled() + h.getBoundingClientRect().top - covered() - 16, wide && !phone && !reduce ? 'smooth' : 'instant');
    h.focus({ preventScroll: true });
  };
  const select = (id: string) => { if (reading) go(id); else { goal.current = id; setTab('read'); } };

  useLayoutEffect(() => { if (pressed) name.current?.focus({ preventScroll: true }); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    if (!reading) { if (phone) scrollTo(0); return; }
    if (!page.current) return;
    scrollTo(at.current);
    if (goal.current) go(goal.current);
    goal.current = null;
    mark();
    const el: HTMLElement | Window = phone ? window : page.current;
    const on = () => { at.current = scrolled(); mark(); }, free = () => { held.current = false; };
    const yours = ['wheel', 'touchmove', 'keydown', 'pointerdown'];
    el.addEventListener('scroll', on, { passive: true });
    for (const e of yours) el.addEventListener(e, free, { passive: true });
    return () => { el.removeEventListener('scroll', on); for (const e of yours) el.removeEventListener(e, free); };
  }, [reading, phone, wide]); // eslint-disable-line react-hooks/exhaustive-deps

  const decisions = new Set(doc.rules.flatMap(r => r.from.map(d => d.id))).size;
  const outline = <Outline label="Contents" items={sections.map(s => ({ id: s.id, label: s.title }))} current={here} onSelect={select} />;
  const close = <Button size="sm" variant="ghost" iconOnly Icon={X} data-doc-close aria-label={`Close ${doc.subject}`} onClick={onClose} />;
  return (
    <motion.section aria-label={doc.subject} data-doc-reader={doc.slug} data-phone={phone || undefined} className="rm-doc"
      onKeyDown={e => { if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); onClose(); } }}
      initial={pressed ? { opacity: 0 } : false} animate={{ opacity: 1 }} transition={motionFor('contentIn', reduce)}>
      <header ref={head} className="rm-doc-head">
        <div className="flex items-center gap-2xs">
          {phone && <Button size="md" variant="ghost" iconOnly Icon={ChevronLeft} data-doc-back aria-label="Back to the documents" className="-ml-xs" onClick={onClose} />}
          <h2 ref={name} tabIndex={-1} className="min-w-0 flex-1">{doc.subject}</h2>
          {!phone && close}
        </div>
        {listed && !wide && (
          <div data-doc-tabs="" className="pt-2xs"><Tabs fill={phone} size="sm" label={doc.subject} tabs={[{ value: 'read', label: 'Read' }, { value: 'contents', label: 'Contents' }]} value={tab} onChange={v => setTab(v as 'read' | 'contents')} /></div>
        )}
      </header>
      <div className="rm-doc-body" data-wide={(wide && listed) || undefined}>
        {reading ? (
          <div ref={page} className="rm-doc-page" {...(phone ? {} : { role: 'region', 'aria-label': 'Document', tabIndex: 0 })}>
            <div className="rm-doc-text">
              {doc.intro && <Markdown text={doc.intro} />}
              {doc.error
                ? <Notice tone="caution">This document can’t be read. What is wrong with its file: {doc.error}.</Notice>
                : <p className={'type-body-sm ' + muted}>{doc.draft && 'A draft, not in force yet. '}{plural(doc.rules.length, 'rule')}{decisions > 0 && `, from ${decisions} of your decisions`}.</p>}
              {sections.map(s => (
                <section key={s.id} aria-label={s.title} className="rm-doc-section">
                  <h3 data-doc-section={s.id} tabIndex={-1}>{s.title}</h3>
                  {s.note && <Markdown text={s.note} className={'type-body-sm ' + muted} />}
                  {s.rules.length > 0 && <ul>{s.rules.map(r => <Rule key={r.name} r={r} />)}</ul>}
                  {s.open.length > 0 && <ul>{s.open.map((o, i) => <li key={i}><Markdown text={o.title ? `**${o.title}** ${o.text}` : o.text} /></li>)}</ul>}
                </section>
              ))}
            </div>
          </div>
        ) : <div className="rm-doc-contents">{outline}</div>}
        {wide && listed && <aside aria-label="This document" className="rm-doc-contents"><h3 className={'type-caption m-0 font-medium! ' + muted}>Contents</h3>{outline}</aside>}
      </div>
    </motion.section>
  );
}
