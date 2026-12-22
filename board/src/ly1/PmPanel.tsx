// The PM's panel (T808): the PM's strip (PmLog.tsx's PmStrip: its vitals, the Claude picker, Watch, Restart, its last
// lines) in a panel of its own, opened from the PM's stop on the Flow map (flow/PmStop.tsx; round 2, the designer: the PM
// circle goes on the Flow canvas only, in the stations' style). In progress keeps its PM block as on main; this panel is
// the same strip, reached from the map.
//
// Desktop: one card about 380 px wide (round 3, the designer: "just have it be a card that fills the space"), inset at the
// left under the header and running down to just above the For you bar, over the board (the map doesn't move), with every
// line of the PM's log (the strip's `all`), scrolling inside itself and opening at its newest (the bottom, as in a chat; the strip's head stays in view),
// with a × to close; Escape closes it (unless a dialog over it, or a
// widget in it, claimed the key); focus moves into it as it opens and back to the stop as it closes. Not modal: the map
// stays in reach beside it, and the stop toggles it. levain's Drawer has no width, no top below a header and is
// modal (a design-system gap), so the panel is the board's own, on Drawer's motion (recipe.sheetIn / sheetOut).
// Phone (the board's narrow width): levain's BottomSheet, the same content, titled "PM" with its ✕, a drag down closes it;
// it lies over the For you bar like any sheet. In both, the strip sits straight on the card, without In progress's well (board.css).
import { BottomSheet } from '@levain/ui-react';
import { motion as motionFor } from '@levain/tokens';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { X } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, type ReactNode, type RefObject } from 'react';
import type { PmVitals } from '../../../core/types';

export const PM_PANEL_ID = 'pm-panel';

/** Whether the PM's stop pulses: the PM is working (PmVitals' state, the one its "PM working" / "PM idle" reads). */
export const pmWorking = (pm: PmVitals | null | undefined) => pm?.state === 'working';

/** Where the card slides in from and out to: its width and its inset off the left edge (board.css .pm-panel) */
const OFF = -440;

/** What opened the panel, for focus to go back to: the PM's stop (an SVG group) */
type Opener = RefObject<HTMLElement | SVGElement | null>;

/** The PM's panel round `children` (the strip): the left panel on a computer, the bottom sheet on the phone. */
export function PmPanel({ open, onClose, narrow, opener, children }: {
  open: boolean; onClose: () => void; narrow: boolean; opener: Opener; children: ReactNode
}) {
  const body = useRef<HTMLDivElement>(null);
  useNewest(body, open);
  if (narrow) {
    return (
      <BottomSheet open={open} onClose={onClose} title="PM">
        <div ref={body} id={PM_PANEL_ID} className="pm-panel-body" data-pm-panel="sheet">{children}</div>
      </BottomSheet>
    );
  }
  return <SidePanel open={open} onClose={onClose} opener={opener} body={body}>{children}</SidePanel>;
}

/** The log's newest line is its last (as in a chat): as the panel or sheet opens, scroll whatever scrolls it to the
 * bottom, the older lines a scroll up; the strip's head stays in view over them (board.css, sticky). */
function useNewest(body: RefObject<HTMLElement | null>, open: boolean) {
  useEffect(() => {
    if (!open) return;
    const id = requestAnimationFrame(() => {
      for (let el = body.current; el; el = el.parentElement) {
        if (/(auto|scroll)/.test(getComputedStyle(el).overflowY) && el.scrollHeight > el.clientHeight) { el.scrollTop = el.scrollHeight; return; }
      }
    });
    return () => cancelAnimationFrame(id);
  }, [open, body]);
}

function SidePanel({ open, onClose, opener, body, children }: { open: boolean; onClose: () => void; opener: Opener; body: RefObject<HTMLDivElement | null>; children: ReactNode }) {
  const reduce = useReducedMotion();
  const panel = useRef<HTMLElement>(null);
  const close = useRef(onClose);
  useLayoutEffect(() => { close.current = onClose; });
  // in as it opens; back to the stop as it closes, when focus was in the panel (or left with it)
  useEffect(() => {
    if (!open) return;
    const el = panel.current;
    if (el && !el.contains(document.activeElement)) el.focus();
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); close.current(); } };
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('keydown', key);
      const a = document.activeElement;
      if (!a || a === document.body || el?.contains(a)) opener.current?.focus();
    };
  }, [open, opener]);
  return (
    <AnimatePresence>
      {open && (
        <motion.aside ref={panel} id={PM_PANEL_ID} role="dialog" aria-modal="false" aria-label="PM" tabIndex={-1}
          className="pm-panel" data-pm-panel="side"
          initial={reduce ? false : { x: OFF }}
          animate={{ x: 0, transition: motionFor('sheetIn', reduce) }}
          exit={{ x: reduce ? 0 : OFF, transition: motionFor('sheetOut', reduce) }}>
          <header className="pm-panel-head">
            <h2 className="type-label m-0">PM</h2>
            {/* the sheet's ✕ (levain's DialogHead), so the panel and the phone's sheet close alike */}
            <button type="button" onClick={onClose} aria-label="Close" data-pm-panel-close=""
              className="rounded-full p-3xs text-[var(--color-text-muted)] hover:bg-[var(--color-surface-section)]"><X aria-hidden size={16} /></button>
          </header>
          <div ref={body} className="pm-panel-body">{children}</div>
        </motion.aside>
      )}
    </AnimatePresence>
  );
}
