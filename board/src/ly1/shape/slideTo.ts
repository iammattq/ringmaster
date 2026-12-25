// T953: a press that opens an idea's chat on the phone slides the strip to Chat, and sees that it gets there. levain's
// ColumnStrip slides once, when its `current` changes, which isn't enough after a swipe back to the list: the swipe's own
// snap can still be pending, and it pulls the strip back to the list as the slide ends. And a slide the browser drops
// leaves `current` saying Chat with the list on screen, so no later press changes it and every card is dead.

/** The strip has come to rest after this long (ms) without a scroll: past levain's own settle (120). */
export const SLIDE_QUIET = 200;
/** How many times a slide that ended elsewhere is started again. */
export const SLIDE_TRIES = 3;
/** What takes over. `touchmove` is the finger already swiping when the slide starts (a new idea landing). Not `wheel`: a
 *  trackpad's leftover momentum after a swipe back would end the follow just when it's needed. */
const TAKES_OVER = ['pointerdown', 'touchmove', 'keydown'];

/** Slides `strip` to the column `key` and, each time it comes to rest elsewhere, slides it again, until a finger or a key
 *  takes over. Returns what stops it. */
export function slideTo(strip: HTMLElement, key: string, behavior: ScrollBehavior): () => void {
  const page = strip.querySelector<HTMLElement>(`[data-column="${key}"]`);
  if (!page) return () => {};
  const left = () => [...page.parentElement!.children].indexOf(page) * strip.clientWidth;
  const there = () => Math.abs(strip.scrollLeft - left()) <= 1;
  const go = () => { if (!there()) strip.scrollTo({ left: left(), behavior }); };
  let tries = 0, quiet = 0;
  const wait = () => { window.clearTimeout(quiet); quiet = window.setTimeout(rest, SLIDE_QUIET); };
  const stop = () => {
    window.clearTimeout(quiet);
    strip.removeEventListener('scroll', wait);
    for (const t of TAKES_OVER) window.removeEventListener(t, stop, true);
  };
  const rest = () => {
    if (!strip.isConnected || there() || tries++ >= SLIDE_TRIES) return stop();
    wait();
    go();
  };
  strip.addEventListener('scroll', wait, { passive: true });
  for (const t of TAKES_OVER) window.addEventListener(t, stop, { capture: true, passive: true });
  wait();
  go();
  return stop;
}
