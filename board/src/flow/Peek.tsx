import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactElement } from 'react';
import { createPortal } from 'react-dom';
import { anchorPopup, Tooltip, type Anchored, type TooltipProps } from '@levain/ui-react';
import { KanbanCard, kanbanCardOf } from '../ly1/shape/Kanban';
import { useShapeContext } from '../ly1/shape/context';
import { TrackOpenContext } from '../ly1/shape/Track';

const look = 'w-[18rem] max-w-[calc(100vw-1rem)] bg-transparent p-0 shadow-[var(--elevation-3)]';
/** `reason` (T836): why a failed card stopped, in full, under the face, whose own blocked line gives way (flow.css). */
const face = (id: string, reason?: string) => <div inert className="flow-peek-card" data-reason={!!reason || undefined}><KanbanCard id={id} />{reason && <p className="flow-reason">{reason}</p>}</div>;

/** T797: a card's kanban face over its chip or row, beside it and kept on screen. None while the map moves or another
 *  preview is pinned (T827), and none for a number no kanban column holds (a release line, the 10-member example).
 *  T836: the mouse goes through it: where a narrow window leaves no room beside the chip it covers it, and would close
 *  under the pointer and open again. */
export function Peek({ id, on, reason, placement, children }: { id: string; on: boolean; reason?: string; placement: TooltipProps['placement']; children: ReactElement }) {
  const { state } = useShapeContext();
  const { pinned } = useContext(CardsContext);
  const card = on && !pinned && kanbanCardOf(state, id) ? face(id, reason) : null;
  return <Tooltip content={card} placement={placement} sideOffset={8} data-flow-peek={id} className={look + ' pointer-events-none'}>{children}</Tooltip>;
}

/** What a click, a tap or a key on one of the map's cards does (T801, T827): Flow has one, its chips share it. */
export interface Cards {
  /** The card whose preview is pinned. */
  pinned?: string;
  unpin: () => void;
  /** Opens a card: the kanban's own dialog, or its preview pinned where the board has no dialog for it (its member has
   *  finished). False for a number no kanban column holds, which opens nothing. */
  show: (id: string, event: Event) => boolean;
  /** A chip's handlers, only where chips show (`on`); a drag's release never gets here (camera.ts tapped). */
  chip: (id: string, on: boolean) => { onClick?: (e: MouseEvent) => void; onKeyDown?: (e: KeyboardEvent) => void };
}
export const CardsContext = createContext<Cards>({ unpin: () => {}, show: () => false, chip: () => ({}) });

export function useCards(): Cards {
  const { open, state } = useShapeContext();
  const { opens } = useContext(TrackOpenContext);
  const [pinned, setPinned] = useState<string>();
  const unpin = useCallback(() => setPinned(undefined), []);
  // any click puts the preview away, on itself and on its own card too: that one must not bring it back
  const closing = useRef<{ id: string; event: Event }>(undefined);
  useEffect(() => {
    if (!pinned) return;
    const click = (event: Event) => {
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
    if (opens({ kind: 'card', id })) { setPinned(undefined); open({ kind: 'card', id }, true); }
    else setPinned(was === id ? undefined : id);
    return true;
  };
  return { pinned, unpin, show, chip: (id, on) => !on || !kanbanCardOf(state, id) ? {} : {
    onClick: e => { e.stopPropagation(); show(id, e.nativeEvent); },
    onKeyDown: e => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      e.preventDefault(); e.stopPropagation(); show(id, e.nativeEvent);
    },
  } };
}

/** T827: a card's preview left open by a tap, under `at` (its car or chip): what a hover shows, for a finger too. It goes
 *  once its card has another `place` on the map. */
export function Pinned({ id, reason, place, at }: { id: string; reason?: string; place: string; at: () => Element | undefined }) {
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
  return createPortal(<div ref={box} role="tooltip" data-flow-pinned={id} className={'fixed z-[60] touch-none rounded-[var(--radius-lg)] ' + look}
    style={{ left: pos?.left ?? 0, top: pos?.top ?? 0, visibility: pos ? undefined : 'hidden' }}>{face(id, reason)}</div>, document.body);
}
