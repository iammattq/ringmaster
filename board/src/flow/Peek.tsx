import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactElement } from 'react';
import { createPortal } from 'react-dom';
import { anchorPopup, Tooltip, type Anchored, type TooltipProps } from '@levain/ui-react';
import { KanbanCard, kanbanCardOf } from '../ly1/shape/Kanban';
import { useShapeContext } from '../ly1/shape/context';
import { TrackOpenContext } from '../ly1/shape/Track';
import { holderWords } from '../../../core/board/holder.mjs';
import { ruleHold, statusLine } from '../../../core/board/status-line.mjs';
import type { BoardState } from '../../../core/types';

const look = 'w-[18rem] max-w-[calc(100vw-1rem)] bg-transparent p-0 shadow-[var(--elevation-3)]';
/** `reason` (T836): why a failed card stopped, in full, under the face, whose own line of it gives way (flow.css). T902: it is
 *  said once: not again where the holder's line is the same words, and in its place, with its age, where that line cuts a block short.
 *  T914: a team rule's hold is said in full here, with its age, in the hold's blue, in place of the face's own line of it. */
function face(state: BoardState, id: string, reason?: string) {
  const h = state.holders?.[id], same = !!reason && reason === h?.lead, whole = !same && !!h && !!reason?.startsWith(h.who + ' blocked · ');
  const rule = !!reason && reason === ruleHold(state.next.find(t => t.id === id)?.hold)?.text;
  const age = whole ? holderWords(h)!.age : rule && statusLine({ code: id }, state)?.age;
  return <div inert className="flow-peek-card" data-reason={reason ? rule ? 'rule' : whole ? 'whole' : 'also' : undefined}><KanbanCard id={id} />
    {reason && !same && <p className="flow-reason" data-rule={rule || undefined}>{reason}{age && ` · ${age}`}</p>}</div>;
}

/** T797: a card's kanban face over its chip or row, beside it and kept on screen. None while the map moves or a
 *  card is held open (T827), and none for a number no kanban column holds (a release line, the 10-member example).
 *  T836: the mouse goes through it: where a narrow window leaves no room beside the chip it covers it, and would close
 *  under the pointer and open again. */
export function Peek({ id, on, reason, placement, children }: { id: string; on: boolean; reason?: string; placement: TooltipProps['placement']; children: ReactElement }) {
  const { state } = useShapeContext();
  const { pinned } = useContext(CardsContext);
  const card = on && !pinned && kanbanCardOf(state, id) ? face(state, id, reason) : null;
  return <Tooltip content={card} placement={placement} sideOffset={8} data-flow-peek={id} className={look + ' pointer-events-none'}>{children}</Tooltip>;
}

/** What a click, a tap or a key on one of the map's cards does (T801, T827, T828): it holds the card's face open, and one
 *  on the face opens the card's details. Flow has one, its chips share it. */
export interface Cards {
  /** The card whose face is held open. */
  pinned?: string;
  unpin: () => void;
  /** Holds a card's face open, or puts it away when it is already. False for a number no kanban column holds, which
   *  opens nothing. */
  show: (id: string, event: Event) => boolean;
  /** A chip's handlers, only where chips show (`on`); a drag's release never gets here (camera.ts tapped). */
  chip: (id: string, on: boolean) => { onClick?: (e: MouseEvent) => void; onKeyDown?: (e: KeyboardEvent) => void };
}
export const CardsContext = createContext<Cards>({ unpin: () => {}, show: () => false, chip: () => ({}) });

export function useCards(): Cards {
  const { state } = useShapeContext();
  const [pinned, setPinned] = useState<string>();
  const unpin = useCallback(() => setPinned(undefined), []);
  // any click but one that opens its details puts the face away, on its own card too: that one must not bring it back
  const closing = useRef<{ id: string; event: Event }>(undefined);
  useEffect(() => {
    if (!pinned) return;
    const click = (event: Event) => {
      if ((event.target as Element).closest('[data-flow-pinned][role=button]')) return;
      closing.current = { id: pinned, event };
      setPinned(undefined);
    };
    // before the map's own Escape, which goes Home
    const key = (e: globalThis.KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setPinned(undefined); } };
    document.addEventListener('click', click, true);
    document.addEventListener('keydown', key, true);
    return () => { document.removeEventListener('click', click, true); document.removeEventListener('keydown', key, true); };
  }, [pinned]);
  const show = (id: string, event: Event) => {
    if (!kanbanCardOf(state, id)) return false;
    const was = closing.current?.event === event ? closing.current.id : pinned;
    setPinned(was === id ? undefined : id);
    return true;
  };
  return { pinned, unpin, show, chip: (id, on) => !on || !kanbanCardOf(state, id) ? {} : {
    onClick: e => { e.stopPropagation(); show(id, e.nativeEvent); },
    onKeyDown: e => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      e.preventDefault(); e.stopPropagation();
      if (!e.repeat) show(id, e.nativeEvent);
    },
  } };
}

/** T827, T828: a card's kanban face held open by a tap, under `at` (its car or chip), itself the button for the card's
 *  details where the board has any. A drag, a pinch or a wheel on it is the map's (`grab`, camera.ts). It goes once its
 *  card has another `place` on the map. */
export function Pinned({ id, reason, place, at, grab }: { id: string; reason?: string; place: string; at: () => Element | undefined; grab: (face: HTMLElement) => void }) {
  const { state, open } = useShapeContext();
  const { opens } = useContext(TrackOpenContext);
  const { unpin } = useContext(CardsContext), first = useRef(place);
  const box = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<Anchored>();
  const [, resized] = useState(0);
  useEffect(() => {
    const again = () => resized(n => n + 1);
    window.addEventListener('resize', again);
    return () => window.removeEventListener('resize', again);
  }, []);
  useLayoutEffect(() => { if (place !== first.current) unpin(); }, [place, unpin]);
  // every render: a board push can change the card's face, and its size
  useLayoutEffect(() => {
    const el = at(), { offsetWidth: width, offsetHeight: height } = box.current!;
    const next = el && anchorPopup(el as HTMLElement, { width, height }, { placement: 'bottom', sideOffset: 8 });
    setPos(was => was && next && was.left === next.left && was.top === next.top ? was : next);
  });
  useLayoutEffect(() => {
    const face = box.current!;
    grab(face);
    // the keyboard's focus goes back to the chip, and there again once a dialog the face opened has closed
    return () => { if (document.activeElement === face && face.matches(':focus-visible')) (at() as SVGElement | undefined)?.focus({ preventScroll: true }); };
  }, []);
  const seen = !!pos;
  useEffect(() => { if (seen && at()?.matches(':focus-visible')) box.current!.focus({ preventScroll: true }); }, [seen]);
  const details = opens({ kind: 'card', id }) ? () => { unpin(); open({ kind: 'card', id }, true); } : undefined;
  const button = details && {
    role: 'button', tabIndex: 0, 'aria-label': `${id}: ${kanbanCardOf(state, id)?.card.text}.${reason ? ` ${reason}.` : ''} Open its details`,
    onClick: details,
    onKeyDown: (e: KeyboardEvent) => { if (!e.repeat && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); details(); } },
  };
  return createPortal(<div ref={box} role="tooltip" {...button} data-flow-pinned={id}
    className={'fixed z-[60] touch-none rounded-[var(--radius-lg)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-border-focus)] ' + (details ? 'cursor-pointer ' : '') + look}
    style={{ left: pos?.left ?? 0, top: pos?.top ?? 0, visibility: pos ? undefined : 'hidden' }}>{face(state, id, reason)}</div>, document.body);
}
