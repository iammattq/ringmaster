// What a click or tap outside a window does (T1052): one rule, for every window the board opens. A window that only
// informs closes; one that needs a response stays, whatever is pressed around it, and closes by its ✕, Escape, its own
// buttons or, on a phone, the sheet pulled down. Every window is named here with its kind, so a new one has to choose
// (test/t1052-click-outside.test.ts fails for one that hasn't).
//
// levain's windows only ask to close (onClose, onOpenChange(false)) and don't say why, so `closes` reads the event under
// way: a click or a press outside every window is an outside press; the ✕, a button, Escape and a drag are not.

/** `responds`: an outside press does nothing. `informs`: it closes. `box`: it closes while nothing is typed or attached. */
export type WindowKind = 'responds' | 'informs' | 'box';

export const WINDOWS = {
  // needs a response
  decide: 'responds', look: 'responds', run: 'responds', pair: 'responds',
  alarm: 'responds', release: 'responds', restart: 'responds', add: 'responds', approvals: 'responds', raise: 'responds',
  // informs, with a box to type in
  note: 'box', member: 'box', card: 'box', ticket: 'box', done: 'box', question: 'box', answer: 'box',
  highlight: 'box', rule: 'box',
  // informs
  'gone-item': 'informs', 'alarm-cleared': 'informs', shipped: 'informs', review: 'informs', concept: 'informs', metric: 'informs', session: 'informs',
  document: 'informs', image: 'informs', clip: 'informs', preview: 'informs', pm: 'informs', 'pm-harness': 'informs', workers: 'informs',
  'model-effort': 'informs', ideas: 'informs', more: 'informs', head: 'informs', switcher: 'informs', 'phone-menu': 'informs',
  'for-you': 'informs', said: 'informs',
} as const satisfies Record<string, WindowKind>;
export type WindowName = keyof typeof WINDOWS;

/** A window's own panel: a press in one is inside a window (the list levain's FabMenu keeps, less the backdrops, and the
 *  approvals list). */
const PANEL = '[role="dialog"], [role="menu"], [role="listbox"], [data-popover], [data-image-viewer], [data-tray]';
const BACKDROP = '[data-sheet-overlay], [data-drawer-overlay]';
const FIELD = 'textarea, [contenteditable="true"], input:not([type]), input[type="text"], input[type="search"], input[type="url"], input[type="email"], input[type="number"]';
const ATTACHED = '[data-image-field] ul[aria-label="Images"]';

/** Whether the event under way is a press outside every window's panel (a backdrop is outside). A click on the button
 *  that opened a window is that window's own: its press was never taken for one outside. */
export function outsidePress(e: Event | undefined = window.event): e is MouseEvent {
  return !!e && (e.type === 'click' || e.type === 'pointerdown') && e.target instanceof Element && !e.target.closest(PANEL)
    && !(e.type === 'click' && e.target.closest('[aria-expanded="true"]'));
}

/** Whether words are typed or an image is attached in `root`, in a field that would lose them (`data-saves-itself`: one
 *  whose words are kept as its window closes). */
export function holdsWords(root: ParentNode) {
  const counts = (el: Element) => !el.closest('[inert], [aria-hidden="true"], [data-saves-itself]');
  return [...root.querySelectorAll<HTMLElement>(FIELD)].some(f => counts(f) && !!('value' in f ? String(f.value) : f.textContent ?? '').trim())
    || [...root.querySelectorAll(ATTACHED)].some(counts);
}

/** What an outside press is about: the window on the pressed backdrop, else (a popover: no backdrop) the popovers open. */
function panels(e: Event): ParentNode[] {
  const target = e.target as Element, sheet = target.closest(BACKDROP);
  if (e.type === 'click') return [sheet ?? target];
  return [...document.querySelectorAll('[data-popover]')];
}

const NEXT = ['pointerdown', 'pointercancel', 'keydown'] as const;
const REST = ['mousedown', 'touchstart', 'pointerup', 'mouseup', 'touchend', 'click', 'auxclick'] as const;
/** The rest of a press that a window declined, kept from what is under it: a window with no backdrop would let it through. */
export function swallow(e: Event) {
  const stop = (x: Event) => {
    // (a finger's own events keep their default, so a swipe beside the window still scrolls the page)
    if (x.cancelable && !x.type.startsWith('touch')) x.preventDefault();
    x.stopPropagation();
    // the click ends the press; a press with none (it moved, or the browser made none) ends a moment after it lifts
    if (x.type === 'click' || x.type === 'auxclick') end(); else if (x.type === 'pointerup') late = window.setTimeout(end, 500);
  };
  let late = 0;
  const end = () => { window.clearTimeout(late); for (const t of REST) document.removeEventListener(t, stop, true); for (const t of NEXT) window.removeEventListener(t, end, true); };
  if (e.cancelable) e.preventDefault();
  e.stopPropagation();
  for (const t of REST) document.addEventListener(t, stop, { capture: true, passive: false });
  // on the window, which the press under way is past: only the next press or key gets here
  for (const t of NEXT) window.addEventListener(t, end, true);
}

/** Whether window `name` stays open under the event under way; an outside press it declines goes no further. */
export function stays(name: WindowName, e: Event | undefined = window.event) {
  const kind: WindowKind = WINDOWS[name];
  // a pointerdown only ever asks from a window's own watch for a press outside it, so it is one wherever it landed; a
  // click can be the ✕'s
  if (kind === 'informs' || !e || !(e.type === 'pointerdown' ? e.target instanceof Element : outsidePress(e))) return false;
  if (kind === 'box' && !panels(e).some(holdsWords)) return false;
  // a press in another window, or on its backdrop, is that window's to answer
  const target = e.target as Element;
  if (e.type === 'pointerdown' && outsidePress(e) && !target.closest(BACKDROP) && !target.querySelector(':scope > [role="dialog"][aria-modal="true"]')) swallow(e);
  return true;
}

/** Window `name`'s onClose or onOpenChange, by its kind: an outside press it doesn't close for never reaches `fn`. */
export function closes<A extends unknown[]>(name: WindowName, fn: (...a: A) => void) {
  return (...a: A) => { if (a[0] === true || !stays(name)) fn(...a); };
}
