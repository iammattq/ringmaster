import type { KeyboardEvent, MouseEvent, ReactElement } from 'react';
import { Tooltip, type TooltipProps } from '@levain/ui-react';
import { KanbanCard, kanbanCardOf } from '../ly1/shape/Kanban';
import { useShapeContext } from '../ly1/shape/context';

/** T797: a card's kanban face over its chip or row, beside it and kept on screen. None while the map moves, and none
 *  for a number no kanban column holds (a release line, the 10-member example). T836: the mouse goes through it: where a
 *  narrow window leaves no room beside the chip it covers it, and would close under the pointer and open again. */
export function Peek({ id, on, reason, placement, children }: { id: string; on: boolean; /** T836: why a failed card stopped, in full, under the face, whose own blocked line gives way (flow.css) */ reason?: string; placement: TooltipProps['placement']; children: ReactElement }) {
  const { state } = useShapeContext();
  const card = on && kanbanCardOf(state, id) ? <div inert className="flow-peek-card" data-reason={!!reason || undefined}><KanbanCard id={id} />{reason && <p className="flow-reason">{reason}</p>}</div> : null;
  return <Tooltip content={card} placement={placement} sideOffset={8} data-flow-peek={id}
    className="w-[18rem] max-w-[calc(100vw-1rem)] bg-transparent p-0 shadow-[var(--elevation-3)] pointer-events-none">{children}</Tooltip>;
}

/** T801: a chip's click, tap or Enter opens its card, the kanban's own dialog; never the station's zoom under it. Only
 *  where chips show (`on`); a drag's release never gets here (camera.ts tapped). */
export function useChipOpen() {
  const { open, state } = useShapeContext();
  // a number no kanban column holds (an older release's line) has no dialog: its chip opens nothing, as on the kanban
  return (id: string, on: boolean) => !on || !kanbanCardOf(state, id) ? {} : ({
    onClick: (e: MouseEvent) => { e.stopPropagation(); open({ kind: 'card', id }, true); },
    onKeyDown: (e: KeyboardEvent) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      e.preventDefault(); e.stopPropagation(); open({ kind: 'card', id }, true);
    },
  });
}
