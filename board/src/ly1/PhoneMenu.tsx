// The phone's header brand (T112, D-T112): on load the logo and "Ringmaster" show for about a second, then slide out
// to the left, and once they've gone the menu icon fades in where they were (the two never overlap); the header then reads menu icon | project picker. The slide is D228's
// large arrival (its length, eased out with no overshoot), an instant swap under Reduce Motion, and runs once per page
// load: a remount (a tab change, a narrow-wide-narrow resize) starts on the menu icon.
// The icon opens the menu (T149, T206, T237): a panel over the whole header bar (T237), on its ground (--rm-menu-bg,
// board.css), holding the bar's own row (an X where the menu button was, the logo with the word), a divider, then
// everything the bar holds and the rest: Projects (a sub menu of the projects, with a way back), Product (T653, T871: back to
// the last of its views; with no switch on Knowledge or Metrics it is the phone's way back), Knowledge (T871), Metrics (T182), Usage (the bar's ring), Notifications (the bar's bell), Theme and Version in the small type.
// It drops down from the screen's top edge, full width (T240), and its rows cascade in from the left (T226); the bar's
// row (the X, its divider, the logo) stays at the menu button's spot above it and only fades (T620), the X turning from
// the three lines as it opens (T240). The menu closes on the X, a tap on the dim, Escape or a swipe up, and the phone closes it
// on Product, Knowledge, Metrics and a picked project; focus goes back to the icon.
import { duration, ease, instant, motion as motionFor, recipe } from '@levain/tokens';
import { AnimatePresence, animate, motion, useDragControls, useIsPresent, useMotionValue, useReducedMotion, type PanInfo, type TargetAndTransition, type Variants } from 'framer-motion';
import { Check, ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import type { Project } from '../../../core/types';
import { openAddProject } from '../add-project/AddProject';
import { openSettings } from '../settings/Settings';
import { DEMO, pickProject } from '../api';
import { Logo } from './faces';
import { StatusIcon } from './status';
import { PRODUCT, VIEW_NAMES } from './pageTitle';
import { RowMarks } from './Switcher';
import { Wordmark } from './Wordmark';
import { versionTap } from '../phone/Debug';
import { closes } from '../windows';

/** How long the logo shows after the board loads, before it slides away. */
export const LOGO_HOLD = 1000;
/** D228's large arrival without the spring: the arrival's length on springOut (no overshoot). */
export const SLIDE = { duration: duration.arrival / 1000, ease: ease.springOut } as const;

/** Whether the slide has played in this page load (module state: it outlives a remount, not a reload). */
export const slide = { done: false };

export function PhoneBrand({ picker, menuOpen = false, onMenu }: { picker: ReactNode; menuOpen?: boolean; onMenu?: () => void }) {
  const reduce = useReducedMotion();
  const [logo, setLogo] = useState(!slide.done);
  // the menu icon shows only once the logo has gone, so the two never overlap mid-slide
  const [cleared, setCleared] = useState(slide.done);
  useEffect(() => {
    if (!logo) return;
    const t = setTimeout(() => { slide.done = true; setLogo(false); }, LOGO_HOLD);
    return () => clearTimeout(t);
  }, [logo]);
  const t = motionFor(SLIDE, reduce);
  return (
    <span data-phone-brand={logo ? 'logo' : 'menu'} className="inline-flex min-w-0 items-center gap-2xs">
      {/* popLayout takes the leaving logo out of the row at once, so the picker moves left as it slides; the menu icon
          fades in once it has gone (contentIn) */}
      <AnimatePresence initial={false} mode="popLayout" onExitComplete={() => setCleared(true)}>
        {logo ? (
          <motion.span key="logo" exit={{ x: '-120%', opacity: 0 }} transition={t} className="inline-flex shrink-0 items-center gap-2xs">
            <Logo /> <Wordmark />
          </motion.span>
        ) : (
          // a 44 px target, its icon on the header's 16 px edge and 16 px from the divider
          // it takes focus as it's tapped (a tap on iOS focuses nothing), so the drawer gives focus back to it on close
          <motion.button key="menu" type="button" data-menu-button aria-label="Menu" aria-haspopup="dialog" aria-expanded={menuOpen} onClick={e => { e.currentTarget.focus(); onMenu?.(); }}
            initial={cleared ? false : { opacity: 0 }} animate={{ opacity: cleared ? 1 : 0 }} transition={motionFor('contentIn', reduce)}
            className="-mx-xs grid size-11 shrink-0 place-items-center rounded-full text-[var(--color-text-default)]">
            <MenuIcon open={menuOpen} />
          </motion.button>
        )}
      </AnimatePresence>
      {/* it moves only for the logo's slide (T623): the header is sticky, so any other render while the page's scroll
          changes (a view switch) would read as the picker's move down the page and fly it there */}
      <motion.span layout="position" layoutDependency={logo} transition={t} data-phone-picker className="inline-flex min-w-0 items-center gap-2xs">
        <span aria-hidden className="mx-2xs h-5 w-px shrink-0 bg-[var(--color-border-subtle)]" />
        {picker}
      </motion.span>
    </span>
  );
}

/** The panel's timing (T226, kept by T240's drop): open on recipe.morph (460 ms on levain's spring, its slight overshoot
 *  the "elastic"), closed on recipe.collapse (260 ms, no overshoot). The menu icon turns in the same time. */
export const PANEL_IN = recipe.morph;
export const PANEL_OUT = recipe.collapse;

/** The three lines: lucide's Menu at 20 px (lines 4→20 at y 6, 12, 18 in its 24 grid, stroke 2, round caps), so the closed
 *  icon is today's to the pixel. Opening, in the panel's time: the middle line fades out and the top and bottom ones
 *  move to the middle and turn ±45° about their centres into an X; closing, the reverse. Under Reduce Motion it swaps. */
export function MenuIcon({ open, size = 20 }: { open: boolean; size?: number }) {
  const reduce = useReducedMotion();
  const t = motionFor(open ? PANEL_IN : PANEL_OUT, reduce);
  // the middle line goes in the first half of the turn and comes back in the second, so the X never shows three strokes
  const mid = motionFor({ duration: t.duration / 2, ease: ease.out, delay: open ? 0 : t.duration / 2 }, reduce);
  // fill-box: each line turns about its own centre (12, its y), moved onto the middle first
  const line = { originX: '50%', originY: '50%', transformBox: 'fill-box' } as const;
  return (
    <svg data-menu-icon={open ? 'x' : 'lines'} aria-hidden width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <motion.line x1="4" x2="20" y1="12" y2="12" initial={false} animate={{ opacity: open ? 0 : 1 }} transition={mid} />
      <motion.line x1="4" x2="20" y1="6" y2="6" style={line} initial={false} animate={open ? { y: 6, rotate: 45 } : { y: 0, rotate: 0 }} transition={t} />
      <motion.line x1="4" x2="20" y1="18" y2="18" style={line} initial={false} animate={open ? { y: -6, rotate: -45 } : { y: 0, rotate: 0 }} transition={t} />
    </svg>
  );
}

/** The menu's two lists (T237): the menu, and the projects (the Projects row's sub menu). */
export type MenuView = 'main' | 'projects';

type MenuProps = {
  /** ringmaster's release version from the state (T108's `state.release`, e.g. "v0.8.0"), null with no tag */
  release?: string | null;
  /** the board's light/dark toggle */
  themeButton: ReactNode;
  /** Product (T653): the phone goes back to the last of its views and closes the menu */
  onBoard: () => void;
  /** opens In-market (T820); absent on a board with no feedback, and then so is its row */
  onMarket?: () => void;
  /** Knowledge (T871): the phone shows the documents and closes the menu */
  onKnowledge: () => void;
  /** Metrics (T182): the phone shows the Metrics view and closes the menu */
  onMetrics: () => void;
  /** T237: the registered projects and the board's own, for the Projects row and its sub menu */
  projects: Project[]; current: string;
  /** T237: the bar's usage ring and bell, moved into the menu while it's open (Spot) */
  usage: ReactNode; bell: ReactNode;
};

const row = 'flex min-h-11 w-full items-center justify-between gap-sm';

/** The menu's X (T237, T240): the header's menu icon, drawn again above the menu at the button's spot, its three lines
 *  turning into the X as the menu opens and back as it closes (MenuIcon, in the panel's time). */
function CloseIcon() {
  const present = useIsPresent();
  const [turned, setTurned] = useState(false);
  useEffect(() => setTurned(true), []);
  return <MenuIcon open={present && turned} />;
}

/** The bar's own row in the menu (T237, T240, T620): the X where the menu button is, a divider as the header's, the logo
 *  with the word. It's drawn above the panel at the menu button's spot (PhoneMenu), so it never drops or cascades: it
 *  fades in place (TOP). The X is the button's 44 px with the button's own -xs on its right, so the divider and the logo
 *  sit where they would in the header's row. */
export function MenuTop({ onClose }: { onClose: () => void }) {
  return (
    <>
      <button type="button" data-menu-close aria-label="Close menu" onClick={e => { e.stopPropagation(); onClose(); }}
        className="-mr-xs grid size-11 shrink-0 place-items-center rounded-full text-[var(--color-text-default)]"><CloseIcon /></button>
      <span aria-hidden className="mx-2xs h-5 w-px shrink-0 bg-[var(--color-border-subtle)]" />
      <span className="inline-flex items-center gap-2xs"><Logo /> <Wordmark /></span>
    </>
  );
}

/** The menu's rows, top to bottom (D-T112, T153, T182, T237). The bar's own row's place (T237; the row itself, MenuTop,
 *  is drawn above the panel, T620), then a
 *  subtle divider (T151: 1 px of border-subtle, the drawer's row gap above and below it). The menu: Projects (the
 *  current project; with more than one it opens the projects), Product (T653: back to the last of its views, whose switch
 *  above the pills Knowledge and Metrics don't show), Knowledge (T871), Metrics, Usage (the bar's ring), Notifications (the bar's bell), Theme, Version. The projects: a way back, then every
 *  project as the bar's switcher lists them (its working ring, its marks, the current one checked). Each row 44 px or
 *  more. Version is the small type a card's meta uses, its value muted. */
export function MenuRows({ release, themeButton, onBoard, onMarket, onKnowledge, onMetrics, projects, current, usage, bell, view, onView, onPick, onAdd, onSettings, variants }: MenuProps & {
  /** which list shows (T237): the menu or the projects */
  view: MenuView; onView: (view: MenuView) => void;
  /** a project tapped in the projects list */
  onPick: (name: string) => void;
  /** Add a project (T959), the projects list's last row; with it one project has the list too */
  onAdd?: () => void;
  /** Settings (T957), the last row but the version */
  onSettings?: () => void;
  /** each row's part in the panel's cascade (T206, T226: ROW); none under Reduce Motion */
  variants?: Variants;
}) {
  // plain elements unless they cascade: no motion props reach a row that doesn't move
  const Div = (variants ? motion.div : 'div') as typeof motion.div;
  const Button = (variants ? motion.button : 'button') as typeof motion.button;
  // its step in the cascade (custom), top first; the divider goes with the bar's row above it
  const v = (step: number) => (variants ? { variants, custom: step, initial: 'hidden', animate: 'shown', exit: 'gone' } : {});
  // the bar's row's place (T620): the row itself (MenuTop) is drawn above the panel, still while it drops; the divider
  // under it rides the panel, out of the cascade
  const top = <div key="top" data-menu-row="top" aria-hidden className="h-[52px] shrink-0" />;
  const divider = <div key="divider" data-menu-divider aria-hidden className="h-px w-full shrink-0 bg-[var(--color-border-subtle)]" />;
  if (view === 'projects') return (
    <>
      {top}{divider}
      <Button {...v(1)} key="back" data-menu-row="back" type="button" aria-label="Back to the menu" onClick={() => onView('main')}
        className={'type-body text-left !justify-start ' + row}><ChevronLeft aria-hidden size={18} className="-ml-3xs shrink-0" /><span>Projects</span></Button>
      {projects.map((p, i) => (
        <Button {...v(i + 2)} key={p.name} data-menu-project={p.name} type="button" aria-current={p.name === current || undefined} onClick={() => onPick(p.name)}
          className={'type-body text-left ' + row}>
          <span className="min-w-0 flex-1 truncate">{p.name}</span>
          <span className="inline-flex shrink-0 items-center gap-2xs">
            <StatusIcon status={p.working ? 'active' : 'idle'} label={p.working ? 'Working' : 'Idle'} />
            <RowMarks p={p} />
            <span className="grid size-4 place-items-center" aria-hidden>{p.name === current && <Check size={16} />}</span>
          </span>
        </Button>
      ))}
      {onAdd && <Button {...v(projects.length + 2)} key="add" data-menu-row="add-project" type="button" onClick={onAdd} className={'type-body text-left !justify-start ' + row}><Plus aria-hidden size={18} className="shrink-0" /><span>Add a project</span></Button>}
    </>
  );
  const name = <span className="min-w-0 truncate text-[var(--color-text-muted)]">{current}</span>;
  const k = onMarket ? 1 : 0; // In-market's row (T820) moves the rows under it a step on
  return (
    <>
      {top}{divider}
      {projects.length > 1 || onAdd
        ? <Button {...v(1)} key="projects" data-menu-row="projects" type="button" aria-label={`Projects: ${current}`} onClick={() => onView('projects')} className={'type-body text-left ' + row}>
            <span className="shrink-0">Projects</span><span className="inline-flex min-w-0 items-center gap-3xs">{name}<ChevronRight aria-hidden size={18} className="shrink-0 text-[var(--color-text-muted)]" /></span>
          </Button>
        : <Div {...v(1)} key="projects" data-menu-row="projects" className={'type-body ' + row}><span className="shrink-0">Project</span>{name}</Div>}
      <Button {...v(2)} key="board" data-menu-row="board" type="button" onClick={onBoard} className={'type-body text-left ' + row}><span>{PRODUCT}</span></Button>
      {onMarket && <Button {...v(3)} key="market" data-menu-row="market" type="button" onClick={onMarket} className={'type-body text-left ' + row}><span>{VIEW_NAMES.market}</span></Button>}
      <Button {...v(3 + k)} key="knowledge" data-menu-row="knowledge" type="button" onClick={onKnowledge} className={'type-body text-left ' + row}><span>{VIEW_NAMES.knowledge}</span></Button>
      <Button {...v(4 + k)} key="metrics" data-menu-row="metrics" type="button" onClick={onMetrics} className={'type-body text-left ' + row}><span>Metrics</span></Button>
      {/* the bar's ring and bell (T237), on the right as Theme's toggle; with no usage records the row isn't shown (board.css) */}
      <Div {...v(5 + k)} key="usage" data-menu-row="usage" className={row}><span className="type-body">Usage</span>{usage}</Div>
      <Div {...v(6 + k)} key="notify" data-menu-row="notify" className={row}><span className="type-body">Notifications</span>{bell}</Div>
      <Div {...v(7 + k)} key="theme" data-menu-row="theme" className={row}><span className="type-body">Theme</span>{themeButton}</Div>
      {onSettings && <Button {...v(8 + k)} key="settings" data-menu-row="settings" type="button" onClick={onSettings} className={'type-body text-left ' + row}><span>Settings</span></Button>}
      {/* T227: five taps within 3 s turn the debug readout on or off (phone/Debug.tsx), for the Home Screen app */}
      <Div {...v(8 + k + (onSettings ? 1 : 0))} key="version" data-menu-row="version" onClick={versionTap} className={row}>
        <span className="type-caption">Version</span>
        <span className="type-caption tabular-nums text-[var(--color-text-muted)]">{release ?? 'No release yet'}</span>
      </Div>
    </>
  );
}

/** A box for one live element that moves between places (T237): the bar's ring and bell are rendered once, through a
 *  portal into this box, and the box is moved into whichever Spot holds it (the header's, or the menu's while it's
 *  open), so there's never a second copy (a second bell would keep its own notices and undo the other's dismissals; a
 *  second ring would poll again and show late). `display: contents`, so the box adds nothing to the layout. */
export function useSpot() {
  const [el] = useState(() => {
    // no DOM (a server render, a test's stand-in document): nothing to move, the bar renders without them
    if (typeof document === 'undefined' || typeof document.createElement !== 'function') return null;
    const box = document.createElement('span');
    box.style.display = 'contents';
    return box;
  });
  return el;
}

/** Where a useSpot box sits: it takes the box when it mounts, and again whenever `on` turns true (the header's takes
 *  it back as the menu closes). */
export function Spot({ el, on = true }: { el: HTMLElement | null; on?: boolean }) {
  const at = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    if (on && el && at.current && el.parentNode !== at.current) at.current.appendChild(el);
  }, [el, on]);
  return <span ref={at} data-spot className="contents" />;
}

/** A swipe up on the panel closes it past a quarter of its height, or on an upward flick (levain's sheet thresholds,
 *  SHEET_CLOSE, which the package doesn't export). */
export const closesMenu = (offsetY: number, velocityY: number, height: number) => -offsetY > height * 0.25 || -velocityY > 500;

/** What never starts the swipe: a press on a control stays a click (levain's INTERACTIVE). */
const INTERACTIVE = 'button, a, input, textarea, select, [role="button"], [contenteditable="true"]';
const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** A box on the overlay: the menu button's, where the X is drawn above the panel (T240). */
export type Box = { left: number; top: number; width: number; height: number };
/** The menu's geometry, measured as it opens: `x` the menu button's box (the X's), `height` the panel's (as tall as its
 *  rows, capped at the screen). */
export type MenuGeo = { x: Box; height: number };

/** The menu button's box on the overlay (the overlay is the whole screen, so the button's own box). */
export const buttonBox = (header: HTMLElement | null | undefined): Box => {
  const r = header?.querySelector('[data-menu-button]')?.getBoundingClientRect();
  return { left: r?.left ?? 0, top: r?.top ?? 0, width: r?.width ?? 44, height: r?.height ?? 44 };
};

/**
 * The phone's menu (T206, D-T206read, T226, T237): a panel as tall as its rows, over the whole header bar (T237), the
 * board dimming below it (levain's darker backdrop, D-T149m). Its ground is --rm-menu-bg (board.css); in dark it has no
 * shadow (levain's dark --elevation-3 is a light glow round it, T237). It drops down from the screen's top edge, full
 * width, on levain's spring (T240: no longer grown from the menu button's corner), the rows following once it has room.
 * Its first row is the bar's own, drawn above the panel at the menu button's spot (T240's X, T620's whole row), so it
 * stays in place (fading in and out) and the X in reach as the panel drops or a swipe moves it. Closes on the X, a tap on the dim, a row that navigates,
 * a picked project, Escape or a swipe up; focus goes back to the button. Tab keeps to the X and the panel. The page under it doesn't scroll. The Projects row swaps the rows for the projects (T237), a way back on top.
 * Built here: levain's Drawer has only a left side, runs the screen's height over everything and can't stagger its
 * children, and its focus hook isn't exported (a levain gap, T206's report); levain's Popover grows from its trigger but
 * has no backdrop and sizes to its content, not the screen's width (T226's report).
 */
export function PhoneMenu({ open, onClose, under, ...rows }: MenuProps & {
  open: boolean; onClose: () => void;
  /** the header: the menu button the X is drawn over is in it */
  under: RefObject<HTMLElement | null>;
}) {
  const reduce = useReducedMotion();
  const overlay = useRef<HTMLDivElement>(null), panel = useRef<HTMLDivElement>(null), inner = useRef<HTMLDivElement>(null);
  const y = useMotionValue(0);
  const controls = useDragControls();
  const [geo, setGeo] = useState<MenuGeo>();
  const [scrolls, setScrolls] = useState(false);
  const [view, setView] = useState<MenuView>('main');
  const viewed = useRef(view);
  useLayoutEffect(() => {
    // the sub menu resets as the menu opens, not as it closes: closing from it, the leaving panel keeps its rows (T237 review)
    if (!open) { setGeo(undefined); return; }
    viewed.current = 'main'; // opening on the main rows moves no focus: useMenuFocus places it
    setView('main');
    y.jump(0); // a swipe closed it last time: it went out from where the finger left it, it opens in place
    const measure = () => {
      const p = panel.current, rows = inner.current;
      if (!p || !rows) return;
      // as tall as its rows (capped at the screen, where they scroll), plus the panel's bottom border
      const height = Math.min(rows.scrollHeight, window.innerHeight) + (p.offsetHeight - p.clientHeight);
      setScrolls(rows.scrollHeight > window.innerHeight + 1);
      setGeo({ x: buttonBox(under.current), height });
    };
    measure();
    // the page stays put under it (as levain's Drawer)
    const body = document.body, was = body.style.overflow;
    body.style.overflow = 'hidden';
    const unfollow = followEdge(under.current, measure);
    const rowsResize = typeof ResizeObserver !== 'undefined' && inner.current ? new ResizeObserver(measure) : null;
    if (inner.current) rowsResize?.observe(inner.current);
    return () => { body.style.overflow = was; unfollow(); rowsResize?.disconnect(); };
  }, [open, under, y]);
  useMenuFocus(open, panel, overlay, onClose);
  // the sub menu (T237): focus goes to the current project as it opens, back to the Projects row as it closes
  useEffect(() => {
    if (viewed.current === view) return;
    viewed.current = view;
    if (!open) return; // a close returns focus to the menu button (useMenuFocus); never pull it back to a leaving row
    const p = panel.current;
    (view === 'projects' ? p?.querySelector<HTMLElement>('[data-menu-project][aria-current]') : p?.querySelector<HTMLElement>('[data-menu-row="projects"]'))?.focus({ preventScroll: true });
  }, [view, open]);
  if (typeof document === 'undefined') return null;

  // the panel clips while its shape moves (the rows are revealed by it) and lets the ring's and the bell's pop-overs out
  // once it's still (they open under their row, past the panel's edge when it's short); a scrolling list still clips
  const clip = (on: boolean) => { const p = panel.current; if (p) p.style.overflow = on || scrolls ? 'hidden' : 'visible'; };
  const mo = menuMotion(!!reduce, geo?.height);
  const x = geo?.x ?? buttonBox(under.current);
  return createPortal(
    <AnimatePresence>
      {open && (
        // the whole screen (T237: over the header bar too); the dialog holds the X and the panel (T240)
        <div key="menu" ref={overlay} role="dialog" aria-label="Menu" data-menu-overlay className="fixed inset-0 z-40 overflow-hidden" onClick={closes('phone-menu', onClose)}>
          <motion.div aria-hidden data-menu-dim className="absolute inset-0 bg-[var(--color-surface-inverted)]/30 dark:bg-[var(--color-surface-0)]/50" {...mo.dim} />
          {/* the drop (T240): the panel slides down from above the screen's top edge, full width, no scale; closing, back
              up. Its ground runs on above it, so the spring's overshoot never opens a gap under the status bar */}
          <motion.div data-menu-drop {...mo.drop} onAnimationStart={() => clip(true)} onAnimationComplete={() => clip(false)}
            className="absolute inset-x-0 top-0 before:absolute before:inset-x-0 before:bottom-full before:h-24 before:bg-[var(--rm-menu-bg)]">
            <motion.div ref={panel} id="phone-menu" tabIndex={-1} data-menu-panel {...mo.panel}
              onAnimationStart={() => clip(true)} onAnimationComplete={() => clip(false)}
              drag={reduce ? false : 'y'} dragControls={controls} dragListener={false} dragMomentum={false}
              dragConstraints={{ bottom: 0 }} dragElastic={{ top: 1, bottom: 0 }}
              onPointerDown={e => { if (!(e.target as Element).closest?.(INTERACTIVE)) controls.start(e); }}
              onDragEnd={(_, info: PanInfo) => {
                if (closesMenu(info.offset.y, info.velocity.y, panel.current?.offsetHeight ?? 0)) onClose();
                else animate(y, 0, recipe.shift);
              }}
              style={reduce ? undefined : { y }} onClick={e => e.stopPropagation()}
              className="relative w-full touch-pan-x touch-pinch-zoom overflow-hidden rounded-b-[var(--radius-2xl)] border-b border-[var(--color-border-subtle)] bg-[var(--rm-menu-bg)] shadow-[var(--elevation-3)] outline-none dark:border-[var(--color-border-default)] dark:shadow-none">
              {/* the rows start under the status bar's strip, as the header does */}
              {/* touch-action stops at the nearest scroll container, which this box is: while its rows fit it keeps the panel's
                  touch-pan-x, so a vertical pan is the swipe (not the browser's, which would cancel it); when they overflow
                  the screen, a vertical pan scrolls them instead (T226 review) */}
              <div ref={inner} data-menu-rows className={'flex flex-col gap-sm px-sm pb-md pt-[var(--rm-top)]' + (scrolls ? ' overflow-y-auto overscroll-contain' : ' touch-pan-x touch-pinch-zoom')}
                style={{ maxHeight: '100dvh' }}>
                <MenuRows {...rows} variants={mo.row} view={view} onView={setView}
                  onPick={name => { if (name !== rows.current) pickProject(name); onClose(); }}
                  onAdd={DEMO ? undefined : () => { onClose(); openAddProject(); }} onSettings={DEMO ? undefined : () => { onClose(); openSettings(); }} />
              </div>
            </motion.div>
          </motion.div>
          {/* the bar's row (T240, T620): the X (the menu button turning into it), its divider and the logo, above the menu at
              the button's own spot, still while the menu drops and swipes, fading in and out in place (TOP). A tap on
              it stays in the menu; a swipe from it moves the panel, as from the panel's own rows */}
          <motion.div data-menu-top {...mo.top} style={{ left: x.left, top: x.top, height: x.height }} onClick={e => e.stopPropagation()}
            onPointerDown={e => { if (!reduce && !(e.target as Element).closest?.(INTERACTIVE)) controls.start(e); }}
            className="absolute z-10 flex touch-pan-x touch-pinch-zoom items-center gap-2xs">
            <MenuTop onClose={onClose} />
          </motion.div>
        </div>
      )}
    </AnimatePresence>,
    document.body,
  );
}

/** Calls measure whenever the menu's geometry may move while it's open: the window resizes, or the header itself does
 *  (a notice appears in it or goes, Board.tsx). Returns the cleanup. */
export function followEdge(header: HTMLElement | null, measure: () => void) {
  window.addEventListener('resize', measure);
  const seen = header && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
  if (header) seen?.observe(header);
  return () => { window.removeEventListener('resize', measure); seen?.disconnect(); };
}

/** The gap between rows on open (T226): two frames at 30 fps (66.7 ms; four at 60). levain's own stagger (28 ms) is under
 *  one frame at 30 fps (an iPhone in Low Power Mode), so neighbouring rows started in the same frame there and the
 *  cascade read as one fade. Two whole frames keep each row a visible step behind the one above at 30 fps, and an even
 *  beat at 30 and 60 fps alike (three staggers, 84 ms, alternated two frames and three, and dragged the last row out). */
export const ROW_GAP = 2000 / 30;
/** How far a row travels into place, from the left: the panel's side padding (16 px, its px-sm), so each row sets out
 *  from the panel's own edge. levain has no distance token (its menu row's 4 px drop doesn't read at a phone's size). */
export const ROW_SLIDE = -16;
/** When the row at step i starts on open, in s: the pop-over's wait for room (contentOut, 90 ms), then ROW_GAP apart. */
export const rowDelay = (i: number) => (duration.contentOut + i * ROW_GAP) / 1000;
/** Each row (T226): in, it fades in and slides into place from the left on contentIn (220 ms, eased out), at its step's
 *  delay (top first); out, all together on contentOut (90 ms), fading where it is, from wherever it had got to. */
export const ROW: Variants = {
  hidden: { opacity: 0, x: ROW_SLIDE },
  shown: (i: number) => ({ opacity: 1, x: 0, transition: { ...recipe.contentIn, delay: rowDelay(i) } }),
  gone: { opacity: 0, transition: recipe.contentOut },
};

/** The bar's row (T620): it fades in on contentOut (90 ms, eased out), with the panel's own opacity, so it's whole as
 *  the panel's ground comes up to full over the header's picker; closing, it fades out on contentOut where it is, as
 *  the rows do, while the panel slides up under it. */
export const TOP_IN = recipe.contentOut;
export const TOP_OUT = recipe.contentOut;

type Parts = { initial: Record<string, number | string>; animate: TargetAndTransition; exit: TargetAndTransition };

/**
 * The menu's motion (T226, T240): the drop, the panel's height, the dim and the rows' part. Opening, the panel drops from
 * just above the screen's top edge (its own height up, y -100%) into place, full width, on recipe.morph, coming up to
 * full strength on contentOut; no scale, no corner (T240). The rows follow (ROW). Closing, the rows fade together
 * (contentOut) as the panel slides back up at once on recipe.collapse, fading out once they're gone (quick, after
 * contentOut). Nothing waits, so a close mid-open turns back from wherever it had got to. Once measured, the panel's
 * height follows its rows on the morph (the Projects list swaps them). The dim fades in on the arrival's opacity and
 * out with the collapse. Under Reduce Motion a plain fade (levain's arrival opacity in, contentOut out), the panel in
 * place, the rows still.
 */
export function menuMotion(reduce: boolean, height?: number): { drop: Parts; panel: { animate?: TargetAndTransition }; dim: Parts; top: Parts; row?: Variants } {
  const sized = height === undefined ? {} : { animate: { height, transition: reduce ? instant : PANEL_IN } };
  if (reduce) {
    const fade: Parts = { initial: { opacity: 0 }, animate: { opacity: 1, transition: recipe.fadeIn }, exit: { opacity: 0, transition: recipe.contentOut } };
    return { drop: fade, panel: sized, dim: fade, top: fade };
  }
  const up = { y: '-100%', opacity: 0 };
  const quickAfter = { ...recipe.quick, delay: duration.contentOut / 1000 };
  return {
    drop: {
      initial: up,
      animate: { y: '0%', opacity: 1, transition: { default: PANEL_IN, opacity: recipe.contentOut } },
      exit: { ...up, transition: { default: PANEL_OUT, opacity: quickAfter } },
    },
    panel: sized,
    dim: { initial: { opacity: 0 }, animate: { opacity: 1, transition: recipe.fadeIn }, exit: { opacity: 0, transition: PANEL_OUT } },
    top: { initial: { opacity: 0 }, animate: { opacity: 1, transition: TOP_IN }, exit: { opacity: 0, transition: TOP_OUT } },
    row: ROW,
  };
}

/**
 * levain's useDialogFocus, as far as the menu needs it (the hook isn't exported): focus moves into the panel as it
 * opens, Tab and Shift+Tab wrap through the menu's controls, its X first (T240: the X is above the panel, in the overlay;
 * the header's button is under it), Escape closes (unless something
 * inside claimed it), and focus goes back to what had it (the button, which takes focus as it's tapped) on close.
 */
function useMenuFocus(open: boolean, panel: RefObject<HTMLElement | null>, root: RefObject<HTMLElement | null>, onClose: () => void) {
  const close = useRef(onClose);
  useLayoutEffect(() => { close.current = onClose; });
  useEffect(() => {
    if (!open) return;
    const before = document.activeElement as HTMLElement | null;
    panel.current?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (e.defaultPrevented) return;
        e.preventDefault();
        close.current();
        return;
      }
      const all = root.current;
      if (e.key !== 'Tab' || !all) return;
      const ring = [...all.querySelectorAll<HTMLElement>(FOCUSABLE)];
      const at = ring.indexOf(document.activeElement as HTMLElement);
      const next = at < 0 ? (e.shiftKey ? ring.length - 1 : 0) : (at + (e.shiftKey ? -1 : 1) + ring.length) % ring.length;
      e.preventDefault();
      ring[next]?.focus();
    };
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('keydown', key);
      if (before?.isConnected) before.focus();
    };
  }, [open, panel, root]);
}
