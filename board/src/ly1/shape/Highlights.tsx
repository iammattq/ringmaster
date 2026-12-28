// Keeping lines of an idea's chat, and going to a place in it (T870). Words selected in a message open levain's Menu where
// the selection ends (a mouse, or Shift and the arrows), or its SelectionBar in the reply box's place on a touch screen,
// where the phone's own Copy menu sits beside the words. Kept lines are the idea's (T864, idea-keep and idea-unkeep), so
// another device has them. They are tinted with the browser's own highlights, which leave the message's Markdown as it is;
// a highlight can't take focus, so each line is a button in its message too, seen only while it has the keyboard's focus.
import { Button, Menu, Outline, Popover, SelectionBar, TextInput } from '@levain/ui-react';
import { Bookmark, BookmarkX, MessageSquareQuote, MessageSquareText, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent as PressEvent, type ReactNode, type RefObject } from 'react';
import type { BoardQuestion, Idea, KeptLine } from '../../../../core/types';
import type { Message } from '../QuestionThread';
import { turnsOf } from '../../../../core/board/unread.mjs';
import { useShapeContext } from './context';
import { openSideThread, takesTalk } from './SideThread';
import { closes } from '../../windows';

/** Room over a place the chat is taken to, so it doesn't sit against the pane's edge. */
const OVER = 16;

/** Takes the chat to `row` (a message's, or a part of one's): at the top of the pane, or of the page under the pinned pills
 *  on the phone. */
export function bringTo(row: { getBoundingClientRect(): DOMRect }, pane: HTMLElement, over = OVER) {
  const top = row.getBoundingClientRect().top, box = pane.querySelector<HTMLElement>('[data-chat-scroll]');
  if (pane.dataset.phone) {
    const pills = document.querySelector<HTMLElement>('[data-pills]');
    window.scrollTo({ top: window.scrollY + top - over - (pills?.getBoundingClientRect().bottom ?? 0), behavior: 'instant' as ScrollBehavior });
  } else if (box) box.scrollTop += top - box.getBoundingClientRect().top - over;
}

type Box = { getBoundingClientRect(): DOMRect };
/** What is picked in the chat: words selected in one message, or a kept line (`line`), and where its menu opens. */
type Picked = { on: string; by: KeptLine['by']; text: string; line?: string; at: Box; /** from the line's own button, which stays in sight under its menu */ button?: true };

const paneOf = () => document.querySelector<HTMLElement>('[data-pane=chat]');
const bare = (t: string) => t.replace(/\s+/g, '');
const flat = (t: string) => t.replace(/\s+/g, ' ').trim();
/** The turn a message belongs to, and whose words it holds: how a kept line names it. */
const placeOf = (key: string): Pick<KeptLine, 'on' | 'by'> => ({ on: key.replace(/-answer$/, ''), by: key.endsWith('-answer') ? 'answer' : 'you' });
const keyOfLine = (k: Pick<KeptLine, 'on' | 'by'>) => k.on + (k.by === 'answer' ? '-answer' : '');
const rowOf = (pane: ParentNode, key: string) => pane.querySelector<HTMLElement>(`[data-message-id="${key}"]`);
/** A message's words, under its line saying who and when. */
const wordsOf = (row: Element | null | undefined) => row?.querySelector<HTMLElement>('article > :last-child') ?? null;

/** Where `text` stands in `words`, spacing aside: its paragraphs have none between them, and a kept line's is one space. */
function rangeOf(words: HTMLElement, text: string): Range | null {
  const want = bare(text), walk = document.createTreeWalker(words, NodeFilter.SHOW_TEXT);
  let all = '';
  const at: [Text, number][] = [];
  for (let n = walk.nextNode() as Text | null; n; n = walk.nextNode() as Text | null)
    for (const { index } of n.data.matchAll(/\S/g)) { all += n.data[index]; at.push([n, index]); }
  const i = want ? all.indexOf(want) : -1;
  if (i < 0) return null;
  const range = document.createRange(), [first, from] = at[i]!, [last, to] = at[i + want.length - 1]!;
  range.setStart(first, from); range.setEnd(last, to + 1);
  return range;
}

/** The line a range ends on: what its menu opens under. Read afresh each time, so the menu follows a scroll. */
const endOf = (r: Range): Box => ({ getBoundingClientRect: () => [...r.getClientRects()].filter(x => x.width).at(-1) ?? r.getBoundingClientRect() });

/** What is selected, kept to one message: a selection that runs on stops where its first message does. */
function selected(kept: KeptLine[]): Picked | null {
  const s = getSelection(), pane = paneOf();
  if (!s?.rangeCount || s.isCollapsed || !pane) return null;
  const all = s.getRangeAt(0), whole = s.toString();
  const inOf = (w: HTMLElement) => {
    const r = all.cloneRange();
    if (!w.contains(r.startContainer)) r.setStart(w, 0);
    if (!w.contains(r.endContainer)) r.setEnd(w, w.childNodes.length);
    // the Knowledge rule under a message isn't its words (T874)
    const rule = w.querySelector('[data-from-rule]');
    if (rule && r.comparePoint(rule.parentNode!, [...rule.parentNode!.childNodes].indexOf(rule)) <= 0) r.setEndBefore(rule);
    return r;
  };
  // the first message it holds words of: one can start at the very end of the message before
  // (a message still coming in isn't on the board yet, so nothing of it can be kept)
  const row = [...pane.querySelectorAll<HTMLElement>('[data-message-id]:not([data-thread-waiting], [data-told])')].find(r => { const w = wordsOf(r); return !!w && all.intersectsNode(w) && !!inOf(w).toString().trim(); });
  if (!row) return null;
  const range = inOf(wordsOf(row)!), inside = range.toString();
  // the selection's own text has the breaks between paragraphs; the range's has none
  const text = flat(bare(whole) === bare(inside) ? whole : inside), place = placeOf(row.dataset.messageId!);
  return { ...place, text, line: kept.find(k => k.on === place.on && k.by === place.by && bare(k.text) === bare(text))?.id, at: endOf(range) };
}

/** Tints `ranges` (levain's highlight colour, chat.css) until the function it returns is called. */
function tint(ranges: Range[], name: 'rm-kept' | 'rm-rule' = 'rm-kept') {
  if (typeof CSS === 'undefined' || !('highlights' in CSS)) return () => {};
  CSS.highlights.set(name, new Highlight(...ranges));
  return () => { CSS.highlights.delete(name); };
}

const isTouch = () => typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;

/** A rule picked in a Knowledge document (T874): its name, its words, where its menu opens, and the rule itself (`all`), which
 *  its box opens under. `tapped`: the whole rule was tapped, so there is no selection it goes with. */
export type RulePick = { rule: string; words: string; at: Box; all: Box; tapped?: boolean };
const ruleOf = (words: HTMLElement) => ({ rule: words.closest<HTMLElement>('[data-doc-rule]')!.dataset.docRule!, words: flat(words.textContent ?? ''), all: words });

/** The first rule in `page` the selection holds words of. */
function selectedRule(page: HTMLElement | null): RulePick | null {
  const s = getSelection();
  if (!s?.rangeCount || s.isCollapsed || !page) return null;
  for (const words of page.querySelectorAll<HTMLElement>('[data-rule-words]')) {
    const range = s.getRangeAt(0).cloneRange();
    if (!range.intersectsNode(words)) continue;
    if (!words.contains(range.startContainer)) range.setStart(words, 0);
    if (!words.contains(range.endContainer)) range.setEnd(words, words.childNodes.length);
    const end = endOf(range);
    // under the whole rule, where the selection ends
    if (range.toString().trim()) return { ...ruleOf(words), at: { getBoundingClientRect: () => { const x = end.getBoundingClientRect(), all = words.getBoundingClientRect(); return new DOMRect(x.left, all.top, x.width, all.height); } } };
  }
  return null;
}

/**
 * Picking a rule of the document in `page` (T874): words selected in it, or on a touch screen a tap on it (again lets it
 * go). What is sent is always the whole rule (T873), so the whole rule is tinted, as is `marked`, the one a link opened.
 * `writing`: a box is open about it, and on a touch screen nothing else takes its place. `press`: the page's own click
 * handler, there for iOS too, which sends no click from words nothing listens on. `hold`: a press on the bar, which may
 * clear the selection first.
 */
export function useRulePick(page: RefObject<HTMLElement | null>, { writing, marked, unmark }: { writing: boolean; marked: string | null; unmark: () => void }) {
  const [touch] = useState(isTouch);
  const [pick, setPick] = useState<RulePick | null>(null);
  const held = useRef(false), now = useRef({ writing, unmark });
  now.current = { writing, unmark };
  const take = (p: RulePick) => { held.current = false; now.current.unmark(); setPick(p); };
  const drop = () => { held.current = false; setPick(null); getSelection()?.removeAllRanges(); };

  useLayoutEffect(() => {
    const words = [...page.current?.querySelectorAll<HTMLElement>('[data-rule-words]') ?? []].filter(w => [pick?.rule, marked].includes(ruleOf(w).rule));
    return tint(words.map(w => { const r = document.createRange(); r.selectNodeContents(w); return r; }), 'rm-rule');
  });

  const taking = useRef(take); taking.current = take;
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined, began = false, grew = false;
    const inPage = (t: EventTarget | null) => t instanceof Node && !!page.current?.contains(t);
    const read = () => { const p = selectedRule(page.current); if (p) taking.current(p); return !!p; };
    // read as useKeeping reads the chat: a mouse as its button comes up, Shift and the arrows as Shift does
    const down = (e: PointerEvent) => { began = e.button === 0 && inPage(e.target); };
    const up = () => { if (began) timer = setTimeout(read); began = false; };
    const keying = (e: KeyboardEvent) => { if (e.shiftKey && /^(Arrow|Home|End|Page)/.test(e.key)) grew = true; };
    const keyed = (e: KeyboardEvent) => { if (e.key !== 'Shift') return; if (grew && inPage(getSelection()?.anchorNode ?? null)) read(); grew = false; };
    // touch: once it settles; cleared, what it picked goes, but not a rule that was tapped
    const changed = () => {
      clearTimeout(timer);
      timer = setTimeout(() => { if (now.current.writing) return; if (!read() && !held.current) setPick(p => (p?.tapped ? p : null)); }, 300);
    };
    if (touch) document.addEventListener('selectionchange', changed);
    else { document.addEventListener('pointerdown', down, true); document.addEventListener('pointerup', up); document.addEventListener('keydown', keying, true); document.addEventListener('keyup', keyed); }
    return () => {
      clearTimeout(timer);
      document.removeEventListener('selectionchange', changed);
      document.removeEventListener('pointerdown', down, true); document.removeEventListener('pointerup', up); document.removeEventListener('keydown', keying, true); document.removeEventListener('keyup', keyed);
    };
  }, [touch, page]);

  const press = (e: PressEvent) => {
    const at = e.target as Element, s = getSelection();
    if (at.closest('a, button') || (s && !s.isCollapsed)) return;
    now.current.unmark();
    if (!touch || now.current.writing) return;
    const words = at.closest('[data-doc-rule]')?.querySelector<HTMLElement>('[data-rule-words]');
    if (!words || ruleOf(words).rule === pick?.rule) drop();
    else take({ ...ruleOf(words), at: words, tapped: true });
  };
  return { touch, pick, drop, press, hold: () => { held.current = true; } };
}

/** The note that goes with a line: one field and Keep. */
function NoteForm({ start, keep, cancel }: { start: string; keep: (note: string) => void; cancel?: () => void }) {
  const [note, setNote] = useState(start), box = useRef<HTMLFormElement>(null);
  useEffect(() => { box.current?.querySelector('input')?.focus({ preventScroll: true }); }, []);
  return (
    <form ref={box} className="chat-note" data-keep-note onSubmit={e => { e.preventDefault(); keep(flat(note)); }}
      onKeyDown={cancel && (e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cancel(); } })}>
      <div className="min-w-0 flex-1"><TextInput label="A note on this line" hideLabel placeholder="A note on this line" maxLength={300} autoComplete="off" value={note} onChange={e => setNote(e.target.value)} /></div>
      <Button type="submit" variant="primary">Keep</Button>
      {cancel && <Button type="button" variant="ghost" onClick={cancel}>Cancel</Button>}
    </form>
  );
}

/**
 * Keeping lines of `idea`'s chat. `line(m)`: message `m`'s kept lines as buttons, for its row. `foot(el)`: the pane's foot,
 * given over to the bar or the note while something is picked by touch; what was there stays mounted, a half-written reply
 * with it. `layer`: the menu and the note's panel. `can`: the idea has a chat the board can keep from.
 */
export function useKeeping(idea: Idea, can: boolean) {
  const { state, m } = useShapeContext();
  const kept = idea.kept ?? [];
  const [touch] = useState(isTouch);
  const [pick, setPick] = useState<Picked | null>(null), [noting, setNoting] = useState(false);
  // a note the board refused, given back to its field
  const [again, setAgain] = useState('');
  const [refused, setRefused] = useState('');
  const lines = useRef(kept); lines.current = kept;
  const now = useRef(pick); now.current = pick;
  const places = useRef<{ line: KeptLine; range: Range }[]>([]);
  // a press on the bar may clear the selection first: what was picked waits for it
  const held = useRef(false);
  // where focus goes as the menu closes: what had it before, or the message of a line just removed
  const back = useRef<HTMLElement | null>(null);
  const take = (p: Picked) => { back.current = document.activeElement as HTMLElement | null; setRefused(''); setAgain(''); setNoting(false); setPick(p); };
  const messageOf = (p: Picked) => rowOf(paneOf() ?? document, keyOfLine(p))?.querySelector<HTMLElement>('article') ?? null;
  const drop = () => {
    // the bar goes, and what was pressed in it: the focus goes to the message (the menu gives its own back)
    if (touch && pick) messageOf(pick)?.focus({ preventScroll: true });
    held.current = false; setNoting(false); setPick(null); getSelection()?.removeAllRanges();
  };

  useLayoutEffect(() => {
    const pane = paneOf();
    if (!pane) return;
    const find = (k: Pick<KeptLine, 'on' | 'by' | 'text'>) => { const w = wordsOf(rowOf(pane, keyOfLine(k))); return w && rangeOf(w, k.text); };
    places.current = lines.current.flatMap(line => { const range = find(line); return range ? [{ line, range }] : []; });
    const picked = pick && find(pick);
    return tint([...places.current.map(p => p.range), ...(picked ? [picked] : [])]);
  });

  const taking = useRef(take); taking.current = take;
  // a note being written on a touch screen: nothing pressed or selected in the chat takes its place, only Keep and Cancel
  const writing = useRef(false); writing.current = touch && !!pick && noting;
  useEffect(() => {
    if (!can) return;
    let timer: ReturnType<typeof setTimeout> | undefined, began = false, grew = false;
    const inChat = (t: EventTarget | null) => t instanceof Element && !!t.closest('[data-pane=chat] .chat-transcript');
    const read = () => { const p = selected(lines.current); if (p) taking.current(p); return !!p; };
    // a mouse: read as its button comes up, which may be outside the chat, once the press has cleared an older selection
    const down = (e: PointerEvent) => { began = e.button === 0 && inChat(e.target); };
    const up = () => { if (began) timer = setTimeout(read); began = false; };
    // Shift and the arrows: read as Shift comes up, and only when they moved something, or a menu closed with Escape would be back
    const keying = (e: KeyboardEvent) => { if (e.shiftKey && /^(Arrow|Home|End|Page)/.test(e.key)) grew = true; };
    const keyed = (e: KeyboardEvent) => { if (e.key !== 'Shift') return; if (grew && inChat(getSelection()?.anchorNode?.parentElement ?? null)) read(); grew = false; };
    // touch: a selection has no end to wait for, so it is read once it settles
    const changed = () => {
      clearTimeout(timer);
      timer = setTimeout(() => { if (writing.current) return; if (read()) held.current = false; else if (!held.current) setPick(p => (p && !p.line ? null : p)); }, 300);
    };
    // a press on a kept line picks it; where two overlap, the shorter, which can't be pressed anywhere else
    const press = (e: MouseEvent) => {
      if (writing.current || !inChat(e.target) || (e.target as Element).closest('a, button, input, textarea') || !getSelection()?.isCollapsed) return;
      const hit = [...places.current].sort((a, b) => a.line.text.length - b.line.text.length)
        .find(p => [...p.range.getClientRects()].some(r => e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top - 2 && e.clientY <= r.bottom + 2));
      if (hit) taking.current({ on: hit.line.on, by: hit.line.by, text: hit.line.text, line: hit.line.id, at: endOf(hit.range) });
      else if (touch) setPick(null);
    };
    document.addEventListener('click', press);
    if (touch) document.addEventListener('selectionchange', changed);
    else { document.addEventListener('pointerdown', down, true); document.addEventListener('pointerup', up); document.addEventListener('keydown', keying, true); document.addEventListener('keyup', keyed); }
    return () => {
      clearTimeout(timer);
      document.removeEventListener('click', press); document.removeEventListener('selectionchange', changed);
      document.removeEventListener('pointerdown', down, true); document.removeEventListener('pointerup', up); document.removeEventListener('keydown', keying, true); document.removeEventListener('keyup', keyed);
    };
  }, [can, touch]);

  // the board's refusal, in its own words, over the reply box
  const tell = async (went: Promise<{ ok: boolean; error?: string }>) => { const r = await went; setRefused(r.ok === false ? r.error ?? '' : ''); return r.ok !== false; };
  const keep = async (note = '') => {
    if (!pick) return;
    const p = pick, went = tell(m.keepLine(idea.id, { on: p.on, by: p.by, text: p.text, ...(note ? { note } : {}) }));
    drop();
    // refused: the words and the note come back, unless something else is picked by then
    if (!(await went) && note && !now.current) { setAgain(note); setNoting(true); setPick(p); }
  };
  const remove = () => {
    if (pick?.line) {
      back.current = messageOf(pick);
      void tell(m.unkeepLine(idea.id, pick.line));
    }
    drop();
  };
  // a side thread on the picked words (T872): opened, and made by its first message; not on an idea that takes none
  const talks = takesTalk(idea);
  const aside = () => {
    if (!pick) return;
    const { on, by, text } = pick, before = (state.questions.find(x => x.id === idea.id)?.sides ?? []).map(s => s.id);
    drop();
    // once the menu has given the focus back, so the thread's reply box takes it
    requestAnimationFrame(() => openSideThread({ idea: idea.id, on, by, line: text, before }));
  };
  const row = (Icon: typeof Bookmark, words: string) => <span className="flex items-center gap-2xs"><Icon size={14} aria-hidden />{words}</span>;
  // what the menu last held, for its way out
  const was = useRef(false);
  if (pick) was.current = !!pick.line;

  return {
    line: (msg: Message): ReactNode => kept.filter(k => keyOfLine(k) === msg.key).map(k => (
      <button key={k.id} type="button" className="chat-kept type-caption" aria-haspopup="menu" aria-expanded={!!pick?.button && pick.line === k.id} data-kept={k.id}
        onClick={e => take({ on: k.on, by: k.by, text: k.text, line: k.id, at: e.currentTarget, button: true })}>
        Kept: “{k.text}”{k.note ? ` · ${k.note}` : ''}
      </button>
    )),
    foot: (el: ReactNode): ReactNode => (
      <>
        <p role="status" className="chat-refused type-caption" data-keep-refused={refused ? '' : undefined}>{refused}</p>
        <div hidden={touch && !!pick}>{el}</div>
        {touch && pick && (
          <div onPointerDown={() => { held.current = true; }}>
            {noting ? <NoteForm start={again} keep={keep} cancel={drop} /> : (
              <SelectionBar open label="The words you picked" onClose={drop} actions={pick.line
                ? [{ label: 'Remove', icon: BookmarkX, onClick: remove }]
                : [{ label: 'Keep', icon: Bookmark, onClick: () => void keep() }, { label: 'Add a note', icon: MessageSquareText, onClick: () => setNoting(true) },
                  ...(talks ? [{ label: 'Side thread', icon: MessageSquareQuote, onClick: aside }] : [])]} />
            )}
          </div>
        )}
      </>
    ),
    layer: !touch && (
      <>
        <Menu label="The words you picked" anchor={pick?.at ?? null} open={!!pick && !noting} returnFocus={back}
          // (choosing a note closes the menu too, and its words stay picked)
          onOpenChange={on => { if (!on) setNoting(n => { if (!n) setPick(null); return n; }); }}
          onSelect={v => { if (v === 'note') setNoting(true); else if (v === 'remove') remove(); else if (v === 'side') aside(); else void keep(); }}
          items={was.current ? [{ value: 'remove', label: row(BookmarkX, 'Remove') }]
            : [{ value: 'keep', label: row(Bookmark, 'Keep this line') }, { value: 'note', label: row(MessageSquareText, 'Keep with a note') },
              ...(talks ? [{ value: 'side', label: row(MessageSquareQuote, 'Start a side thread') }] : [])]} />
        <Popover label="Keep with a note" anchor={pick?.at ?? null} open={!!pick && noting} onOpenChange={closes('highlight', on => { if (!on) drop(); })} returnFocus={back} className="w-80">
          <NoteForm start={again} keep={keep} />
        </Popover>
      </>
    ),
  };
}

/** A place in the chat This idea leads to: a message, or a kept line in it. `whole` (the search, T1031): the message from its
 *  start, when `text` is in sight from there. */
export type Place = { key: string; text?: string; whole?: boolean };
let goTo: ((p: Place) => void) | null = null;
/** The chat on screen takes the jumps This idea's topics and lines ask for: they are beside each other, or the panel is over
 *  the chat, never one in the other. */
export function useJumps(go: (p: Place) => void) {
  const now = useRef(go); now.current = go;
  useEffect(() => { const mine = (p: Place) => now.current(p); goTo = mine; return () => { if (goTo === mine) goTo = null; }; }, []);
}

// a place asked for in an idea's chat from outside it (T1031, the list's search), and the chats on screen that take it
let asked: { id: string; place: Place } | null = null;
const chats = new Map<string, Set<(p: Place) => void>>();
/** Take the designer to `place` in idea `id`'s chat, now or as soon as it is on screen: the press opens it, so not much later. */
export function openAt(id: string, place: Place) {
  const mark = asked = { id, place };
  setTimeout(() => { if (asked === mark) asked = null; }, 1500);
  for (const go of chats.get(id) ?? []) go(place);
}
/** The place idea `id` is opening at, where its chat lands and not on its newest message. */
export const opensAt = (id?: string) => (asked && asked.id === id ? asked.place : null);
/** Idea `id`'s chat is on screen and takes what openAt asks of it. */
export function useOpenAt(id: string, go: (p: Place) => void) {
  const now = useRef(go); now.current = go;
  useEffect(() => {
    const mine = (p: Place) => now.current(p), all = chats.get(id) ?? new Set();
    chats.set(id, all.add(mine));
    if (asked?.id === id) mine(asked.place);
    return () => { all.delete(mine); };
  }, [id]);
}

/** Asks the chat on screen for `p`, from beside it: the list at its top (T1030). */
export const jumpTo = (p: Place) => goTo?.(p);

/** Takes the chat to `p`, its message drawn by now, and the keyboard's focus with it. */
export function showPlace(p: Place) {
  const pane = paneOf(), row = pane && rowOf(pane, p.key), words = p.text ? wordsOf(row) : null;
  if (!pane || !row) return;
  // the phone's page is the list's until the chat is in view, which then lands here itself (IdeaChat's Frame)
  if (pane.dataset.phone && !document.documentElement.hasAttribute('data-chat-in-view')) return;
  const range = words && rangeOf(words, p.text!), near = !!range && !!p.whole && range.getBoundingClientRect().top - row.getBoundingClientRect().top < window.innerHeight / 2;
  const go = () => bringTo((!near && range) || row, pane);
  go();
  // the phone's page is as tall as levain's strip, which hears of the older messages a frame after they are drawn: until
  // then the page stops short of a place far down it
  let frames = pane.dataset.phone ? 10 : 0;
  const again = () => { if (frames-- > 0 && row.isConnected) { go(); requestAnimationFrame(again); } };
  requestAnimationFrame(again);
  row.querySelector<HTMLElement>('article')?.focus({ preventScroll: true });
}

/** The topic being read: the last whose message starts above the pane's upper third, or above its foot at the chat's end,
 *  where a short one can't come up any further; with none that high, the first in sight (a folded chat's newest). */
function useReading(keys: string[]) {
  const [at, setAt] = useState(-1), all = keys.join(' ');
  useEffect(() => {
    let frame = 0;
    const look = () => {
      frame = 0;
      const pane = paneOf(), box = pane?.querySelector<HTMLElement>('[data-chat-scroll]');
      if (!pane || !box) return;
      const page = !!pane.dataset.phone, view = page ? { top: 0, height: innerHeight } : box.getBoundingClientRect();
      const ended = !page && box.scrollTop > 0 && box.scrollHeight - box.scrollTop - box.clientHeight < 2;
      const line = view.top + view.height * (ended ? 1 : 1 / 3);
      const above = (y: number) => (k: string) => { const r = rowOf(pane, k); return !!r && r.getBoundingClientRect().top <= y; };
      const ks = all.split(' '), i = ks.findLastIndex(above(line));
      setAt(i < 0 ? ks.findIndex(above(view.top + view.height)) : i);
    };
    const soon = () => { frame ||= requestAnimationFrame(look); };
    look();
    document.addEventListener('scroll', soon, { capture: true, passive: true });
    return () => { cancelAnimationFrame(frame); document.removeEventListener('scroll', soon, true); };
  }, [all]);
  return at;
}

/** A kept line in This idea: its words take the chat to it, its note under them, and Remove beside. */
function KeptCard({ line, go, remove }: { line: KeptLine; go: () => void; remove: (e: HTMLElement) => void }) {
  return (
    <div className="kept-card type-body-sm" data-kept-card={line.id}>
      <button type="button" className="kept-go" onClick={go}>
        <span className="kept-words">{line.text}</span>
        {line.note && <span className="kept-note type-caption">{line.note}</span>}
      </button>
      <button type="button" className="kept-remove" aria-label={`Remove the kept line: ${line.text}`} data-kept-remove={line.id} onClick={e => remove(e.currentTarget)}><X size={14} aria-hidden /></button>
    </div>
  );
}

/** What This idea says of the chat's places (T870): its topics, each with the lines kept there; the lines alone when it has
 *  no topics yet; null with neither. */
export function usePlaces(idea: Idea, q?: BoardQuestion): { id: 'topics' | 'kept'; name: string; body: ReactNode } | null {
  const { m, setAbout, pickIdea } = useShapeContext();
  const [refused, setRefused] = useState('');
  const turns = q ? turnsOf(q) : [];
  const turnOf = (on: string) => turns.findIndex(t => t.id === on);
  const topics = (idea.summary?.topics ?? []).filter(t => turnOf(t.on) >= 0);
  const reading = useReading(topics.map(t => t.on));
  // in the chat's order: the turn, then whose words, then where in them
  const rank = (k: KeptLine) => {
    const n = turnOf(k.on), said = k.by === 'answer' ? turns[n]?.answer?.text : turns[n]?.text;
    return [n, k.by === 'answer' ? 1 : 0, bare(said ?? '').indexOf(bare(k.text))] as const;
  };
  const lines = (idea.kept ?? []).map(k => ({ k, r: rank(k) })).sort((a, b) => a.r[0] - b.r[0] || a.r[1] - b.r[1] || a.r[2] - b.r[2]).map(x => x.k);
  const go = (p: Place) => {
    if (!document.querySelector('[data-side-panel=dialog]')) return goTo?.(p);
    // over the chat (the phone, a narrow window): shut first, so its giving the focus back comes before the jump
    setAbout(false);
    pickIdea(idea.id);
    requestAnimationFrame(() => goTo?.(p));
  };
  // the next line's Remove takes the focus, or the panel's first control when that was the last
  const remove = (line: KeptLine, el: HTMLElement) => {
    const panel = el.closest<HTMLElement>('[data-side-panel]'), all = [...(panel?.querySelectorAll<HTMLElement>('[data-kept-remove]') ?? [])], n = all.indexOf(el);
    (all[n + 1] ?? all[n - 1] ?? panel?.querySelector<HTMLElement>('[data-outline] button') ?? panel?.querySelector('button'))?.focus({ preventScroll: true });
    void m.unkeepLine(idea.id, line.id).then(r => setRefused(r.ok === false ? r.error ?? '' : ''));
  };
  const why = <p role="status" className="chat-refused type-caption" data-unkeep-refused={refused ? '' : undefined}>{refused}</p>;
  const cards = (of: KeptLine[]) => of.length > 0 && (
    <div className="kept-cards">{of.map(k => <KeptCard key={k.id} line={k} go={() => go({ key: keyOfLine(k), text: k.text })} remove={el => remove(k, el)} />)}</div>
  );
  if (!topics.length) return lines.length ? { id: 'kept', name: 'Highlights', body: <>{cards(lines)}{why}</> } : null;
  // the topic a line was said in: the last to start by its turn (the first, for one said before any)
  const topicOf = (k: KeptLine) => Math.max(0, topics.findLastIndex(t => turnOf(t.on) <= turnOf(k.on)));
  return { id: 'topics', name: 'Topics', body: (
    <><Outline label="Topics" current={reading < 0 ? undefined : String(reading)} onSelect={i => go({ key: topics[+i]!.on })}
      items={topics.map((t, i) => ({ id: String(i), label: t.title, content: cards(lines.filter(k => topicOf(k) === i)) || undefined }))} />{why}</>
  ) };
}
