// The project switcher (LY4, D254): the project's name in the bar is a button; a tap or Enter grows a menu out of it,
// anchored under it, with every registered project (the current one checked) and each one's working or idle ring (T38) and alert marks: T76's blue burst while it waits on you (T95,
// D-T95), the In progress head's red mark while blocked. A pick shows that board in place through
// `?project=<name>` (api.ts pickProject); nothing is remembered.
//
// The motion is levain's (tokens/motion.ts): one surface, always there, lies under the button's label and changes
// shape into the menu (recipe.morph, "a button into its menu": a layout animation, so no box fades in beside the
// button); its rows follow once there's room (contentIn, one `stagger` apart). Closing runs it backwards and quicker:
// the rows leave (contentOut) as the shape starts collapsing to the button (recipe.collapse), and it melts into it.
// The list is a layout child, so framer undoes the surface's scale on it: the rows never stretch with the shape; while
// leaving, it keeps its size (board.css) and the collapsing surface clips it.
// Reduce Motion: the menu fades in and out where it is; nothing moves.
// Only an open or a close runs the layout animation (layoutDependency, T623): never a view switch under the sticky bar.
// levain has no Popover or Menu surface: this one is the board's own (a design-system gap).
// Just before the name, the other projects' mark (T76, others.ts; L-T76: left of the name): an empty circle when nothing happens there, the ring turning
// when a member works in one, a blue dot bursting into a little sun every 4 s while one has something for you. It sits
// outside the switcher's box (the menu's shape still grows from the name alone) and a tap on it opens the menu too.
import { duration, ease, recipe, stagger } from '@levain/tokens';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { Check, ChevronDown, Plus } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import type { Project } from '../../../core/types';
import { pickProject } from '../api';
import { othersOf, type OthersState } from '../others';
import { StatusIcon } from './status';
import { closes } from '../windows';

const s = (ms: number) => ms / 1000;
/** The menu's corner, in px: a number, so the layout animation keeps it round while the shape is stretched. */
const RADIUS = 10;

/** The other projects' mark: 16 units, the status glyphs' family. Its rays draw outward from the dot (board.css). */
const RAYS = Array.from({ length: 8 }, (_, i) => {
  const a = (i * Math.PI) / 4, c = Math.cos(a), sn = Math.sin(a), r = (n: number) => +n.toFixed(2);
  return `M${r(8 + 5.25 * c)} ${r(8 + 5.25 * sn)} L${r(8 + 8.25 * c)} ${r(8 + 8.25 * sn)}`;
});
const OthersGlyph = ({ state }: { state: OthersState }) => (
  <svg className={'ic others-glyph' + (state === 'working' ? ' rm-ring' : '')} data-state={state === 'working' ? 'active' : state} viewBox="0 0 16 16" aria-hidden>
    {state === 'idle' && <circle cx="8" cy="8" r="5" />}
    {state === 'working' && <circle cx="8" cy="8" r="6" pathLength="100" />}
    {state === 'waiting' && <>
      <circle className="fill dot" cx="8" cy="8" r="3.5" />
      {RAYS.map(d => <path key={d} className="ray" d={d} pathLength="1" />)}
    </>}
  </svg>
);

/** What a project's marks say, for assistive technology: "1 waiting on you, 2 blocked". */
const marksLabel = (p: Project) => [p.waiting ? `${p.waiting} waiting on you` : '', p.blocked ? `${p.blocked} blocked` : ''].filter(Boolean).join(', ');

/** A menu row's marks: a fixed slot per kind (waiting on you: Your work items not yet viewed, T252; then blocked), so
 *  each kind lines up down the rows; a row without one leaves its slot empty. Waiting on you is T76's blue burst, the mark's own glyph (T95, D-T95), so the
 *  project the mark beside the switcher points at reads the same in the menu; blocked keeps the red mark. */
export const RowMarks = ({ p }: { p: Project }) => (
  <span className="marks" {...(p.waiting || p.blocked ? { role: 'img', 'aria-label': marksLabel(p) } : { 'aria-hidden': true })}>
    <span className="slot" data-slot="you">{!!p.waiting && <OthersGlyph state="waiting" />}</span>
    <span className="slot" data-slot="blocked">{!!p.blocked && <StatusIcon status="blocked" decorative />}</span>
  </span>
);

export function Switcher({ current, projects, onAdd }: { current: string; projects: Project[]; /** Add a project (T959), the menu's last row */ onAdd?: () => void }) {
  const reduce = useReducedMotion();
  // `open`: the menu is asked for (its rows are in). `grown`: the surface has the menu's shape; with motion it ends
  // with `open` (the collapse overlaps the rows' leaving); with Reduce Motion it outlasts it by the fade.
  const [open, setOpen] = useState(false);
  const [grown, setGrown] = useState(false);
  // the room to the window's right edge, so a long name never pushes the menu off a phone
  const [room, setRoom] = useState<number>();
  const wrap = useRef<HTMLSpanElement>(null), mark = useRef<HTMLButtonElement>(null), button = useRef<HTMLButtonElement>(null), list = useRef<HTMLDivElement>(null);
  const openNow = useRef(open);
  openNow.current = open;
  const id = useId();

  // the button the menu was opened from (the name or the mark): a close gives focus back to it
  const opener = useRef<HTMLButtonElement | null>(null);
  const show = (from: HTMLButtonElement | null = button.current) => {
    opener.current = from;
    const r = wrap.current?.getBoundingClientRect();
    if (r) setRoom(Math.max(160, window.innerWidth - r.left + 12 - 8));
    setGrown(true);
    setOpen(true);
  };
  // the shape starts collapsing as the rows start leaving (overlapped: content first, but no wait between them), so
  // it's back in the button as promptly as a dialog closes into its card. Reduce Motion keeps it until the fade ends.
  // Focus goes back to the button either way; its ring only after a keyboard close. Chrome carries :focus-visible
  // across a scripted focus (a keyboard close earlier, then a pointer one, would keep it), so a pointer close marks
  // the button quiet until the next key or until it loses focus.
  const close = (by: 'key' | 'pointer' = 'key') => {
    setOpen(false);
    if (!reduce) setGrown(false);
    const b = opener.current ?? button.current;
    if (!b) return;
    if (by === 'pointer') b.dataset.quiet = ''; else delete b.dataset.quiet;
    b.focus({ preventScroll: true, ...(by === 'pointer' ? { focusVisible: false } : {}) } as FocusOptions);
  };
  const pick = (name: string, by: 'key' | 'pointer') => { if (name !== current) pickProject(name); close(by); };
  const shrink = () => { if (!openNow.current) setGrown(false); };

  // focus goes into the list as it opens: the current project's row
  useEffect(() => {
    if (open) (list.current?.querySelector<HTMLElement>('[aria-selected="true"]') ?? list.current?.querySelector<HTMLElement>('[role="option"]'))?.focus({ preventScroll: true });
  }, [open]);
  // a press anywhere else closes it
  useEffect(() => {
    if (!open) return;
    // the mark toggles the menu itself (a press on it isn't "elsewhere")
    const down = (e: PointerEvent) => { if (!wrap.current?.contains(e.target as Node) && !mark.current?.contains(e.target as Node)) closes('switcher', close)('pointer'); };
    document.addEventListener('pointerdown', down, true);
    return () => document.removeEventListener('pointerdown', down, true);
  }, [open]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (button.current) delete button.current.dataset.quiet;
    if (mark.current) delete mark.current.dataset.quiet;
    if (!open) {
      if (e.key === 'ArrowDown' && e.target === button.current) { e.preventDefault(); show(); }
      return;
    }
    const rows = [...(list.current?.querySelectorAll<HTMLElement>('.switcher-row') ?? [])], at = rows.indexOf(document.activeElement as HTMLElement), n = rows.length;
    const to = e.key === 'ArrowDown' ? (at + 1) % n : e.key === 'ArrowUp' ? (at <= 0 ? n - 1 : at - 1) : e.key === 'Home' ? 0 : e.key === 'End' ? n - 1 : -1;
    if (to >= 0 && n) { e.preventDefault(); rows[to]!.focus({ preventScroll: true }); }
    // Escape is this menu's alone; Tab leaves it, back to the button
    else if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); e.stopPropagation(); close(); }
  };

  const shown = reduce ? open : grown;
  // the morph's layout animation runs only when the menu opens or closes (T623): the bar is sticky, so a render while
  // the page's scroll changes (a view switch) would otherwise read as a move down the page and fly the surface there
  const morph = `${open}:${grown}`;
  const others = othersOf(projects, current);
  return (<>
    {others && (
      <button ref={mark} type="button" className="others" data-others={others.state} aria-label={others.label} title={others.label}
        aria-haspopup="listbox" aria-expanded={open} aria-controls={open ? id : undefined}
        onClick={e => (open ? close(e.detail ? 'pointer' : 'key') : show(mark.current))} onBlur={e => { delete e.currentTarget.dataset.quiet; }}>
        <OthersGlyph state={others.state} />
      </button>
    )}
    <span ref={wrap} className="switcher" data-open={open || undefined} onKeyDown={onKeyDown}>
      <button ref={button} type="button" aria-haspopup="listbox" aria-expanded={open} aria-controls={open ? id : undefined} title="Switch project"
        onClick={e => (open ? close(e.detail ? 'pointer' : 'key') : show())} onBlur={e => { delete e.currentTarget.dataset.quiet; }} className="switcher-button text-[12px]! leading-[20px]! font-semibold!">
        <span className="truncate">{current}</span>
        <ChevronDown aria-hidden size={14} className="chev" />
      </button>
      {/* the one surface: the button's shape at rest (unseen), the menu's when grown */}
      <motion.div data-switcher-menu data-grown={grown || undefined} className="switcher-menu" layout={!reduce} layoutDependency={morph}
        style={{ borderRadius: RADIUS, maxWidth: grown ? room : undefined }}
        initial={false} animate={{ opacity: shown ? 1 : 0 }}
        transition={reduce ? { duration: s(duration.quick), ease: ease.out } : {
          layout: open ? recipe.morph : recipe.collapse,
          // it shows at once as it starts to grow; closing, it melts into the button once the rows are gone
          opacity: grown ? recipe.contentOut : { ...recipe.quick, delay: s(duration.contentOut) },
        }}
        onAnimationComplete={() => { if (reduce) shrink(); }}>
        <AnimatePresence onExitComplete={shrink}>
          {(reduce ? grown : open) && (
            <motion.div key="list" ref={list} className="switcher-list" layout={!reduce} layoutDependency={morph}
              initial={{ opacity: 1 }} animate={{ opacity: 1 }} exit={{ opacity: 0, transition: reduce ? { duration: 0 } : recipe.contentOut }}>
              <div id={id} role="listbox" aria-label="Project" className="switcher-options">{projects.map((p, i) => (
                <motion.button key={p.name} type="button" role="option" aria-selected={p.name === current} tabIndex={-1} data-project={p.name}
                  onClick={e => pick(p.name, e.detail ? 'pointer' : 'key')} className="switcher-row text-[12px]! leading-[20px]!"
                  initial={reduce ? false : { opacity: 0, y: -4 }}
                  animate={{ opacity: 1, y: 0, transition: { ...recipe.contentIn, delay: s(duration.contentOut + i * stagger) } }}>
                  <span className="name truncate">{p.name}</span>
                  {/* working or idle (T38, D293): the board's Active ring turning, or the still ring; quiet, left of the marks */}
                  <span className="state" data-working={p.working ? '' : undefined}>
                    <StatusIcon status={p.working ? 'active' : 'idle'} label={p.working ? 'Working' : 'Idle'} />
                  </span>
                  <RowMarks p={p} />
                  <span className="check" aria-hidden>{p.name === current && <Check size={14} />}</span>
                </motion.button>
              ))}</div>
              {onAdd && (
                <motion.button key="add" type="button" tabIndex={-1} data-add-project onClick={e => { close(e.detail ? 'pointer' : 'key'); onAdd(); }} className="switcher-row switcher-add text-[12px]! leading-[20px]!"
                  initial={reduce ? false : { opacity: 0, y: -4 }}
                  animate={{ opacity: 1, y: 0, transition: { ...recipe.contentIn, delay: s(duration.contentOut + projects.length * stagger) } }}>
                  <Plus aria-hidden size={14} /><span className="name">Add a project</span>
                </motion.button>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </motion.div>
    </span>
  </>);
}
