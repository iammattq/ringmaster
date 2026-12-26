// A Knowledge document's reader (T871): its rules in plain text by group, then its open questions, with a contents list
// that marks the section in view. On a wide window the contents list is beside the text (levain's Outline); narrower, and
// on a phone, it is behind Read | Contents. On a computer the text scrolls inside the panel, on a phone the page does.
// A rule picked here is sent on as a task, a question or an idea (T874), and what was sent is listed under its section.
import { Button, ChatInput, Menu, Notice, Outline, Popover, SelectionBar, StatusCard, Tabs } from '@levain/ui-react';
import { motion as motionFor } from '@levain/tokens';
import { motion, useReducedMotion } from 'framer-motion';
import { ChevronLeft, Lightbulb, ListPlus, MessageCircleQuestion, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type RefObject } from 'react';
import type { BoardState } from '../../core/types';
import { useKeyboardLift } from './dialog';
import { useRulePick } from './ly1/shape/Highlights';
import { Markdown } from './markdown';
import { sentFrom, type RuleAt, type Sent, type SentKind } from './passage';
import { addToDraft, useDraft } from './update';
import { closes } from './windows';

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
    <li data-doc-rule={r.name} tabIndex={-1}>
      <div data-rule-words=""><Markdown text={r.text} /></div>
      {r.next && <p data-rule-next className={'type-body-sm ' + muted}>Decided, not live yet: {r.next.wording}</p>}
      {r.ends && <p className={'type-body-sm ' + muted}>Ends {fullDay(r.ends)}</p>}
      {!r.from.length && <p data-rule-code className={'type-body-sm ' + muted}>From the code, not decided by you</p>}
    </li>
  );
}

/** What the reader sends, and where to: the board's state, the send, and going to something sent. */
export type Sending = { state: BoardState; send: (kind: SentKind, text: string, at: RuleAt) => Promise<{ ok: boolean; error?: string }>; see: (s: Sent) => void };

const KINDS = {
  task: { label: 'Task', Icon: ListPlus, asks: 'What should change?', goes: 'Goes to Queued in Build and Deploy.' },
  ask: { label: 'Ask', Icon: MessageCircleQuestion, asks: 'What do you want to know?', goes: 'The answer arrives in For you. Nothing changes.' },
  idea: { label: 'Idea', Icon: Lightbulb, asks: 'What’s on your mind?', goes: 'Starts an idea, with this rule at the top of its chat.' },
} satisfies Record<SentKind, unknown>;
const ORDER: SentKind[] = ['task', 'ask', 'idea'];

/** The words that go with a rule. A half-written line is the rule's, kept in the browser until it is sent, whichever kind. */
function SendBox({ kind, at, project, quote, send, onSent, onClose }: {
  kind: SentKind; at: RuleAt; project: string; /** the rule's words, where the box covers them */ quote?: string
  send: Sending['send']; /** `open`: the box is still here */ onSent: (open: boolean) => void; onClose?: () => void
}) {
  const draft = `rule:${at.doc}:${at.rule}`, [text, setText, clear] = useDraft(project, draft);
  // the words on their way: out of the draft at once, so a box opened again meanwhile can't send them twice
  const [going, setGoing] = useState<string | null>(null), [refused, setRefused] = useState(''), open = useRef(false);
  useEffect(() => { open.current = true; return () => { open.current = false; }; }, []);
  const box = useRef<HTMLTextAreaElement>(null), k = KINDS[kind];
  // (in the press itself, or a phone's keyboard stays down)
  useLayoutEffect(() => { box.current?.focus({ preventScroll: true }); }, []);
  const go = async () => {
    const words = text.trim();
    if (going !== null || !words) return;
    setGoing(words); setRefused(''); clear();
    const r = await send(kind, words, at);
    if (r.ok) { onSent(open.current); return; }
    // (closed meanwhile: the board's own line says it wasn't sent)
    if (!open.current) { addToDraft(project, draft, words); return; }
    setGoing(null); setText(words); setRefused(r.error || 'It couldn’t be sent. Try again.');
  };
  return (
    <div data-rule-box={kind} className="flex flex-col gap-xs">
      <div className="flex items-start gap-2xs">
        <p className={'type-body-sm m-0 min-w-0 flex-1 ' + muted}><span className="font-medium text-[var(--color-text-default)]">{k.label}.</span> {k.goes}</p>
        {onClose && <Button size="sm" variant="ghost" iconOnly Icon={X} aria-label="Never mind" className="-mt-2xs" onClick={onClose} />}
      </div>
      {quote && <p className="rm-doc-quote type-body-sm">{quote}</p>}
      <ChatInput ref={box} aria-label={k.asks} placeholder={k.asks} submitLabel={`Send the ${k.label.toLowerCase()}`} value={going ?? text}
        readOnly={going !== null} onChange={e => setText(e.target.value)} submitDisabled={going !== null} onSubmit={() => void go()} error={refused || undefined} />
    </div>
  );
}

/** Something sent, under the section of its rule: opening it goes to where it is now. */
const SentCard = ({ s, see }: { s: Sent; see: Sending['see'] }) => (
  <div data-sent={s.id}>
    <StatusCard id={'sent-' + s.id} onOpen={() => see(s)} className="rm-idea-card" title={<span className="line-clamp-2">{s.text}</span>} caption={s.where}
      markers={[{ label: KINDS[s.kind].label, icon: KINDS[s.kind].Icon }]} />
  </div>
);

export function DocView({ doc, phone, pressed, at, project, rule, onRule, sending, onClose }: {
  doc: KnowledgeDoc; phone: boolean
  /** just opened by a press: it fades in and its name takes the focus */ pressed: boolean
  /** how far down it you are, kept by Shape */ at: RefObject<number>
  project: string; /** the rule a link asked for, until it is gone to: `onRule` */ rule: string | null; onRule: () => void
  sending: Sending
  onClose: () => void
}) {
  const reduce = useReducedMotion(), wide = useWide();
  const sections = sectionsOf(doc), sent = sentFrom(sending.state, doc.slug), listed = sections.length > 1 || sent.length > 0;
  const [tab, setTab] = useState<'read' | 'contents'>('read');
  const reading = wide || tab === 'read';
  const [here, setHere] = useState<string | undefined>(sections[0]?.id);
  const head = useRef<HTMLElement>(null), name = useRef<HTMLHeadingElement>(null), page = useRef<HTMLDivElement>(null);
  // the section pressed under Contents, to go to once the text is back; and one gone to, marked until you scroll yourself
  const goal = useRef<string | null>(null), held = useRef(false);
  // the rule a link opened, tinted until the next press; `gone`: it isn't in the document any more
  const [marked, setMarked] = useState<string | null>(null), [gone, setGone] = useState(false);
  const [kind, setKind] = useState<SentKind | null>(null);
  const { touch, pick, drop, press, hold } = useRulePick(page, { writing: !!kind, marked, unmark: () => { setMarked(null); setGone(false); } });
  // what was here before the last send: the new one says where it went
  const [before, setBefore] = useState<Set<string> | null>(null);
  const got = before && sent.findLast(s => !before.has(s.id));
  useKeyboardLift();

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

  // a link's rule, after the document's own place: near the top, with the focus (once a dialog the link was in has given
  // the focus back to what opened it)
  const land = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (!rule) return;
    if (!reading) { setTab('read'); return; }
    const li = [...page.current?.querySelectorAll<HTMLElement>('[data-doc-rule]') ?? []].find(x => x.dataset.docRule === rule);
    stop(); setGone(!li); setMarked(li ? rule : null); onRule();
    if (!li) { scrollTo(0); return; }
    held.current = true;
    setHere(sections.find(s => s.rules.some(r => r.name === rule))?.id);
    scrollTo(scrolled() + li.getBoundingClientRect().top - covered() - 72);
    land.current = li;
  }, [rule, reading]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { land.current?.focus({ preventScroll: true }); land.current = null; }, [rule, reading]);
  // no text on screen, nothing picked in it
  useEffect(() => { if (!reading) stop(); }, [reading]); // eslint-disable-line react-hooks/exhaustive-deps
  const back = useRef<HTMLElement | null>(null);
  const stop = () => { setKind(null); drop(); };
  const choose = (k: string) => { setBefore(null); setKind(k as SentKind); };
  const focusRule = () => page.current?.querySelector<HTMLElement>(`[data-doc-rule="${pick?.rule}"]`)?.focus({ preventScroll: true });
  back.current = page.current;
  const onSent = (open: boolean) => { setBefore(new Set(sent.map(s => s.id))); if (!open) return; if (touch) focusRule(); stop(); };
  // beside the text its card comes into view; with no contents list there, a line says where it went, for a while
  const aside = useRef<HTMLElement>(null), gotId = got?.id;
  useEffect(() => {
    if (!gotId) return;
    aside.current?.querySelector(`[data-sent="${gotId}"]`)?.scrollIntoView({ block: 'nearest', behavior: reduce ? 'instant' : 'smooth' });
    const t = setTimeout(() => setBefore(null), 6000);
    return () => clearTimeout(t);
  }, [gotId]); // eslint-disable-line react-hooks/exhaustive-deps

  const decisions = new Set(doc.rules.flatMap(r => r.from.map(d => d.id))).size;
  const cards = (of: Sent[]) => (of.length ? <div className="rm-doc-sent">{of.map(s => <SentCard key={s.id} s={s} see={sending.see} />)}</div> : undefined);
  const lost = sent.filter(s => !doc.rules.some(r => r.name === s.rule));
  const box = pick && kind && (
    <SendBox key={pick.rule + kind} kind={kind} at={{ doc: doc.slug, rule: pick.rule }} project={project} send={sending.send} onSent={onSent}
      {...(touch ? { quote: pick.words, onClose: () => { focusRule(); stop(); } } : {})} />
  );
  const foot = touch && pick
    ? box || <div onPointerDown={hold}><SelectionBar open label="The rule you picked" onClose={() => { focusRule(); stop(); }} actions={ORDER.map(k => ({ label: KINDS[k].label, icon: KINDS[k].Icon, onClick: () => choose(k) }))} /></div>
    : got && !wide && reading && <p role="status" data-sent-note className="type-body-sm m-0 flex min-h-11 items-center justify-between gap-sm"><span>{got.where}</span><Button size="md" variant="ghost" onClick={() => sending.see(got)}>See it</Button></p>;
  // the phone's foot is as tall as what is in it, and grows with the words typed: its height is on the page for what stands
  // over it (the approvals' line, board.css), as the chat's box has its own (IdeaChat)
  const footBox = useRef<HTMLDivElement>(null), footed = phone && !!foot;
  useLayoutEffect(() => {
    const el = footBox.current, root = document.documentElement.style;
    if (!footed || !el) return;
    const say = () => root.setProperty('--rm-doc-foot-h', `${el.offsetHeight}px`);
    say();
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(say);
    ro?.observe(el, { box: 'border-box' }); // its padding too, which the keyboard changes
    return () => { ro?.disconnect(); root.removeProperty('--rm-doc-foot-h'); };
  }, [footed]);
  const outline = <><Outline label="Contents" current={here} onSelect={select}
    items={sections.map(s => ({ id: s.id, label: s.title, content: cards(sent.filter(x => s.rules.some(r => r.name === x.rule))) }))} />
    {lost.length > 0 && <div className="flex flex-col gap-3xs"><h3 className={'type-caption m-0 font-medium! ' + muted}>Rules no longer here</h3>{cards(lost)}</div>}</>;
  const close = <Button size="sm" variant="ghost" iconOnly Icon={X} data-doc-close aria-label={`Close ${doc.subject}`} onClick={onClose} />;
  return (
    <motion.section aria-label={doc.subject} data-doc-reader={doc.slug} data-phone={phone || undefined} className="rm-doc"
      // (the menu and the box are drawn outside it, and close themselves: their Escape isn't the document's)
      onKeyDown={e => { if (e.key === 'Escape' && !e.defaultPrevented && e.currentTarget.contains(e.target as Node)) { e.preventDefault(); if (pick) stop(); else onClose(); } }}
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
          <div ref={page} className="rm-doc-page" onClick={press} {...(phone ? {} : { role: 'region', 'aria-label': 'Document', tabIndex: 0 })}>
            <div className="rm-doc-text">
              {doc.intro && <Markdown text={doc.intro} />}
              {doc.error
                ? <Notice tone="caution">This document can’t be read. What is wrong with its file: {doc.error}.</Notice>
                : <p className={'type-body-sm ' + muted}>{doc.draft && 'A draft, not in force yet. '}{plural(doc.rules.length, 'rule')}{decisions > 0 && `, from ${decisions} of your decisions`}.{doc.rules.length > 0 && ` ${touch ? 'Tap a rule' : 'Select words in a rule'} to make a task, ask about it or start an idea.`}</p>}
              {gone && <Notice tone="caution">The rule this came from is no longer in this document.</Notice>}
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
        {wide && listed && <aside ref={aside} aria-label="This document" className="rm-doc-contents"><h3 className={'type-caption m-0 font-medium! ' + muted}>Contents</h3>{outline}</aside>}
      </div>
      {foot && <div ref={footBox} className="rm-doc-foot" data-phone={phone || undefined}>{foot}</div>}
      {!touch && <>
        <Menu label="The rule you picked" anchor={pick?.at ?? null} open={!!pick && !kind} returnFocus={back}
          // (choosing closes the menu too, and its rule stays picked)
          onOpenChange={on => { if (!on) setKind(k => { if (!k) drop(); return k; }); }} onSelect={choose}
          items={ORDER.map(k => { const { label, Icon } = KINDS[k]; return { value: k, label: <span className="flex items-center gap-2xs"><Icon size={14} aria-hidden />{label}</span> }; })} />
        <Popover label="About this rule" anchor={pick?.all ?? null} open={!!box} onOpenChange={closes('rule', on => { if (!on) stop(); })} returnFocus={back} className="w-96">{box}</Popover>
      </>}
    </motion.section>
  );
}
