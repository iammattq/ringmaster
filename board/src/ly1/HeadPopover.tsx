// A column head's small popover (MP1's worker count, T59's notifications): an icon button that opens a panel under
// it. It has the project switcher's feel (Switcher.tsx): one surface, always there, lies under the button and changes
// shape into the popover (recipe.morph, a layout animation), its content following once there's room (contentIn);
// closing runs it backwards and quicker (contentOut, then recipe.collapse). `side` is where it is anchored: "right"
// opens leftwards from a button at a column's right edge, "left" rightwards from one beside a heading. Reduce Motion:
// it fades in and out where it is. Escape, Tab past its last control (Shift+Tab before its first), or a press elsewhere
// closes it; focus goes back to the button.
// levain has no Popover surface: this one is the board's own, as the switcher's (a design-system gap).
import { duration, ease, recipe } from '@levain/tokens';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { transparentShadow } from './shadow';
import { closes } from '../windows';

const s = (ms: number) => ms / 1000;
const FOCUSABLE = 'input, button, select, textarea, a[href]';
const RADIUS = 10;

export function HeadPopover({ icon, label, title, side = 'right', menu = 'pool', onClose, children, ...data }: {
  icon: ReactNode
  /** the button's accessible name and tooltip */
  label: string
  /** the panel's accessible name */
  title: string
  side?: 'left' | 'right'
  /** names the surface for the checks: data-<menu>-menu (the worker count's is data-pool-menu) */
  menu?: string
  /** before it closes (a pending value saved) */
  onClose?: () => void
  children: ReactNode
  [k: `data-${string}`]: string | boolean | undefined
}) {
  const reduce = useReducedMotion();
  const [open, setOpen] = useState(false);
  const [grown, setGrown] = useState(false);
  // T209: its layer (z-index) is kept until the surface is fully out, not only while grown: grown drops at close, the
  // exit runs on (the pill bar must not paint over the panel meanwhile)
  const [lifted, setLifted] = useState(false);
  // T209: the elevation shadow, read off the theme as it opens and animated here (framer corrects an animated box-shadow
  // through the layout collapse; a stylesheet's one was scaled with the box, a glow brightening the whole screen on close)
  const [lift, setLift] = useState('');
  const wrap = useRef<HTMLSpanElement>(null), button = useRef<HTMLButtonElement>(null), panel = useRef<HTMLDivElement>(null);
  const openNow = useRef(open);
  openNow.current = open;
  const id = useId();

  const show = () => { setLift(getComputedStyle(wrap.current!).getPropertyValue('--elevation-3').trim()); setLifted(true); setGrown(true); setOpen(true); };
  const close = (by: 'key' | 'pointer' = 'key') => {
    onClose?.();
    setOpen(false);
    if (!reduce) setGrown(false);
    const b = button.current;
    if (!b) return;
    if (by === 'pointer') b.dataset.quiet = ''; else delete b.dataset.quiet;
    b.focus({ preventScroll: true, ...(by === 'pointer' ? { focusVisible: false } : {}) } as FocusOptions);
  };
  const shrink = () => { if (!openNow.current) setGrown(false); };
  const settle = () => { if (!openNow.current) setLifted(false); };

  // focus goes to its first control as it opens (the panel itself when it has none)
  useEffect(() => {
    if (!open) return;
    const p = panel.current;
    (p?.querySelector<HTMLElement>(FOCUSABLE) ?? p)?.focus({ preventScroll: true });
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => { if (!wrap.current?.contains(e.target as Node)) closes('head', close)('pointer'); };
    document.addEventListener('pointerdown', down, true);
    return () => document.removeEventListener('pointerdown', down, true);
  }, [open]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (button.current) delete button.current.dataset.quiet;
    if (!open) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
    else if (e.key === 'Tab') {
      // Tab moves through the panel's controls (T75: the bell's cards, their X, "+N more", the switch); past its last
      // (or Shift+Tab before its first) it leaves, closing it, back to the button
      const p = panel.current, all = p ? [...p.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(el => !el.hasAttribute('disabled')) : [];
      const at = document.activeElement, first = all[0], last = all[all.length - 1];
      const leaving = !all.length || (e.shiftKey ? at === first || at === p || at === button.current : at === last);
      if (leaving) { e.preventDefault(); close(); }
    }
  };

  const shown = reduce ? open : grown;
  return (
    <span ref={wrap} className="pool" data-side={side} data-open={open || undefined} data-lifted={lifted || undefined} onKeyDown={onKeyDown} {...data}>
      <button ref={button} type="button" aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? id : undefined} aria-label={label} title={label}
        onClick={e => (open ? close(e.detail ? 'pointer' : 'key') : show())} onBlur={e => { delete e.currentTarget.dataset.quiet; }} className="pool-button">
        {icon}
      </button>
      <motion.div {...{ [`data-${menu}-menu`]: true }} data-grown={grown || undefined} className="pool-menu" layout={!reduce}
        style={{ borderRadius: RADIUS }}
        initial={false} animate={{ opacity: shown ? 1 : 0, ...(lift ? { boxShadow: shown ? lift : transparentShadow(lift) } : {}) }}
        transition={reduce ? { duration: s(duration.quick), ease: ease.out } : {
          layout: open ? recipe.morph : recipe.collapse,
          opacity: grown ? recipe.contentOut : { ...recipe.quick, delay: s(duration.contentOut) },
          boxShadow: grown ? recipe.contentOut : { ...recipe.quick, delay: s(duration.contentOut) },
        }}
        onAnimationComplete={() => { if (reduce) shrink(); if (!shown) settle(); }}>
        <AnimatePresence onExitComplete={shrink}>
          {(reduce ? grown : open) && (
            <motion.div key="panel" ref={panel} id={id} role="dialog" aria-label={title} tabIndex={-1} className="pool-panel" layout={!reduce}
              initial={reduce ? false : { opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0, transition: { ...recipe.contentIn, delay: s(duration.contentOut) } }}
              exit={{ opacity: 0, transition: reduce ? { duration: 0 } : recipe.contentOut }}>
              {children}
            </motion.div>
          )}
        </AnimatePresence>
      </motion.div>
    </span>
  );
}
